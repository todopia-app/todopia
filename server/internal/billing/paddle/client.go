// Package paddle is billing's client of Paddle Billing (billing spec §5.5, §5.6, ADR 0064): the server-side API
// calls (a checkout's transaction, a customer-portal session, a subscription's cancel and price switch, the events
// list) and the webhook's signature check and payloads. The API key travels only in the Authorization header to the
// configured API origin; it never appears in an error.
package paddle

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	// SandboxBase and LiveBase are Paddle's API origins.
	SandboxBase = "https://sandbox-api.paddle.com"
	LiveBase    = "https://api.paddle.com"
	// timeout bounds every call on top of the caller's context.
	timeout = 15 * time.Second
	// maxBody bounds a decoded response body (an events page of 50 is well under it).
	maxBody = 8 << 20
	// eventsPerPage is the events list's page size.
	eventsPerPage = 50
)

// Client calls Paddle's API with the server key.
type Client struct {
	base, key string
	http      *http.Client
}

// New is a client of env's API ("production" = the live API, anything else the sandbox) with key. A nil c is a
// client that never follows a redirect.
func New(env, key string, c *http.Client) *Client {
	base := SandboxBase
	if env == "production" {
		base = LiveBase
	}
	return NewAt(base, key, c)
}

// NewAt is a client of the API at base (TP_PADDLE_API_BASE: a fake Paddle in tests and e2e).
func NewAt(base, key string, c *http.Client) *Client {
	if c == nil {
		c = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
	return &Client{base: base, key: key, http: c}
}

// APIError is a non-2xx answer: the status and Paddle's error code and request id (never the key, never the body's
// detail, which may echo customer data).
type APIError struct {
	Method, Path string
	Status       int
	Code         string
	RequestID    string
}

func (e *APIError) Error() string {
	return fmt.Sprintf("paddle: %s %s: status %d (%s, request %s)", e.Method, e.Path, e.Status, e.Code, e.RequestID)
}

// CustomPrice is a non-catalog price on a catalog product (the Founding Lifetime at the ladder's price).
type CustomPrice struct {
	ProductID string
	// AmountMinor is the unit price in US cents.
	AmountMinor int64
	Description string
}

// TxRequest is a checkout's transaction: one item, either the catalog PriceID or a Custom price; the account's
// CustomerID (the server's checkout always sets it); CustomData comes back on the transaction's and its
// subscription's webhooks.
type TxRequest struct {
	PriceID    string
	Custom     *CustomPrice
	CustomerID string
	CustomData map[string]string
}

type money struct {
	Amount       string `json:"amount"`
	CurrencyCode string `json:"currency_code"`
}

// quantityLimits bounds how many of a price one checkout buys: Paddle's overlay shows a stepper when they allow more
// than one.
type quantityLimits struct {
	Minimum int `json:"minimum"`
	Maximum int `json:"maximum"`
}

type nonCatalogPrice struct {
	ProductID   string         `json:"product_id"`
	Description string         `json:"description"`
	UnitPrice   money          `json:"unit_price"`
	TaxMode     string         `json:"tax_mode"`
	Quantity    quantityLimits `json:"quantity"`
}

type txItem struct {
	Quantity int              `json:"quantity"`
	PriceID  string           `json:"price_id,omitempty"`
	Price    *nonCatalogPrice `json:"price,omitempty"`
}

type txBody struct {
	Items      []txItem          `json:"items"`
	CustomerID string            `json:"customer_id,omitempty"`
	CustomData map[string]string `json:"custom_data,omitempty"`
}

// CreateTransaction creates the checkout's transaction (POST /transactions) and returns its id, which Paddle.js
// opens. A custom price is in USD with the account's tax setting (spec §5.5: the catalog's location mode) and a
// quantity of exactly 1 (Paddle's default allows up to 100, and the overlay would offer a stepper: one entitlement is
// one unit). A catalog price's limits are the catalog's (the owner sets the Pro prices to 1–1).
func (c *Client) CreateTransaction(ctx context.Context, r TxRequest) (string, error) {
	item := txItem{Quantity: 1, PriceID: r.PriceID}
	if r.Custom != nil {
		item.PriceID = ""
		item.Price = &nonCatalogPrice{
			ProductID: r.Custom.ProductID, Description: r.Custom.Description,
			UnitPrice: money{Amount: strconv.FormatInt(r.Custom.AmountMinor, 10), CurrencyCode: "USD"},
			TaxMode:   "account_setting",
			Quantity:  quantityLimits{Minimum: 1, Maximum: 1},
		}
	}
	var out struct {
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := c.do(ctx, http.MethodPost, "/transactions", txBody{Items: []txItem{item}, CustomerID: r.CustomerID, CustomData: r.CustomData}, &out); err != nil {
		return "", err
	}
	if out.Data.ID == "" {
		return "", errors.New("paddle: POST /transactions: no transaction id in the answer")
	}
	return out.Data.ID, nil
}

// PortalURL creates a customer-portal session (POST /customers/{id}/portal-sessions) for the customer and its
// subscriptions and returns the portal's overview URL (cancel, payment method, invoices).
func (c *Client) PortalURL(ctx context.Context, customerID string, subIDs []string) (string, error) {
	if subIDs == nil {
		subIDs = []string{}
	}
	var out struct {
		Data struct {
			URLs struct {
				General struct {
					Overview string `json:"overview"`
				} `json:"general"`
			} `json:"urls"`
		} `json:"data"`
	}
	path := "/customers/" + url.PathEscape(customerID) + "/portal-sessions"
	if err := c.do(ctx, http.MethodPost, path, map[string][]string{"subscription_ids": subIDs}, &out); err != nil {
		return "", err
	}
	if out.Data.URLs.General.Overview == "" {
		return "", fmt.Errorf("paddle: POST %s: no portal URL in the answer", path)
	}
	return out.Data.URLs.General.Overview, nil
}

// CustomerByEmail is Paddle's customer with the e-mail address, active or archived (GET
// /customers?email=&status=active,archived): its id ("" when none) and whether it is archived.
func (c *Client) CustomerByEmail(ctx context.Context, email string) (string, bool, error) {
	var out struct {
		Data []struct {
			ID     string `json:"id"`
			Email  string `json:"email"`
			Status string `json:"status"`
		} `json:"data"`
	}
	q := url.Values{"email": {email}, "status": {"active,archived"}}
	if err := c.do(ctx, http.MethodGet, "/customers?"+q.Encode(), nil, &out); err != nil {
		return "", false, err
	}
	id, archived := "", false
	for _, cu := range out.Data {
		if !strings.EqualFold(cu.Email, email) || cu.ID == "" {
			continue
		}
		if cu.Status != "archived" {
			return cu.ID, false, nil // an active one wins
		}
		if id == "" {
			id, archived = cu.ID, true
		}
	}
	return id, archived, nil
}

// CustomerEmail is the e-mail address of Paddle's customer (GET /customers/{id}).
func (c *Client) CustomerEmail(ctx context.Context, id string) (string, error) {
	var out struct {
		Data struct {
			Email string `json:"email"`
		} `json:"data"`
	}
	if err := c.do(ctx, http.MethodGet, "/customers/"+url.PathEscape(id), nil, &out); err != nil {
		return "", err
	}
	return strings.ToLower(strings.TrimSpace(out.Data.Email)), nil
}

// Refund asks for the full refund of a completed transaction (POST /adjustments,
// https://developer.paddle.com/api-reference/adjustments/create-adjustment; the key's permission Adjustments write). A
// live one may wait for Paddle's review: the adjustment's event says when it is approved.
func (c *Client) Refund(ctx context.Context, transactionID, reason string) error {
	return c.do(ctx, http.MethodPost, "/adjustments",
		map[string]string{"action": "refund", "type": "full", "reason": reason, "transaction_id": transactionID}, nil)
}

// ActivateCustomer unarchives Paddle's customer (PATCH /customers/{id} {"status":"active"}).
func (c *Client) ActivateCustomer(ctx context.Context, id string) error {
	return c.do(ctx, http.MethodPatch, "/customers/"+url.PathEscape(id), map[string]string{"status": "active"}, nil)
}

// CreateCustomer creates Paddle's customer for the e-mail address (POST /customers) and returns its id.
func (c *Client) CreateCustomer(ctx context.Context, email string) (string, error) {
	var out struct {
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := c.do(ctx, http.MethodPost, "/customers", map[string]string{"email": email}, &out); err != nil {
		return "", err
	}
	if out.Data.ID == "" {
		return "", errors.New("paddle: POST /customers: no customer id in the answer")
	}
	return out.Data.ID, nil
}

// CustomerFor is the id of Paddle's customer for the e-mail address: the existing one (unarchived first when
// archived), else a new one; a creation's conflict (a concurrent creation) is answered by a second lookup, never by
// parsing the error's detail.
func (c *Client) CustomerFor(ctx context.Context, email string) (string, error) {
	id, err := c.existingCustomer(ctx, email)
	if err != nil || id != "" {
		return id, err
	}
	id, err = c.CreateCustomer(ctx, email)
	var ae *APIError
	if errors.As(err, &ae) && ae.Status == http.StatusConflict {
		if id, err = c.existingCustomer(ctx, email); err == nil && id == "" {
			err = errors.New("paddle: customer conflict without a customer of that address")
		}
	}
	return id, err
}

// existingCustomer is the address's customer made active, "" when none.
func (c *Client) existingCustomer(ctx context.Context, email string) (string, error) {
	id, archived, err := c.CustomerByEmail(ctx, email)
	if err != nil || id == "" || !archived {
		return id, err
	}
	if err := c.ActivateCustomer(ctx, id); err != nil {
		return "", err
	}
	return id, nil
}

// CancelAtPeriodEnd schedules the subscription's cancel at the end of its billing period
// (POST /subscriptions/{id}/cancel, effective_from next_billing_period).
func (c *Client) CancelAtPeriodEnd(ctx context.Context, subID string) error {
	return c.do(ctx, http.MethodPost, "/subscriptions/"+url.PathEscape(subID)+"/cancel",
		map[string]string{"effective_from": "next_billing_period"}, nil)
}

// CancelNow cancels a subscription at once (POST /subscriptions/{id}/cancel, effective_from immediately): its account
// was deleted, so nothing is billed again.
func (c *Client) CancelNow(ctx context.Context, subID string) error {
	return c.do(ctx, http.MethodPost, "/subscriptions/"+url.PathEscape(subID)+"/cancel",
		map[string]string{"effective_from": "immediately"}, nil)
}

// SwitchPrice moves the subscription to the catalog price (PATCH /subscriptions/{id}), prorated immediately.
func (c *Client) SwitchPrice(ctx context.Context, subID, priceID string) error {
	type item struct {
		PriceID  string `json:"price_id"`
		Quantity int    `json:"quantity"`
	}
	body := struct {
		Items     []item `json:"items"`
		Proration string `json:"proration_billing_mode"`
	}{[]item{{priceID, 1}}, "prorated_immediately"}
	return c.do(ctx, http.MethodPatch, "/subscriptions/"+url.PathEscape(subID), body, nil)
}

// RemoveScheduledChange drops the subscription's scheduled change, such as a cancel at the period's end
// (PATCH /subscriptions/{id} {"scheduled_change": null}: "may only set to null to remove a scheduled change",
// https://developer.paddle.com/api-reference/subscriptions/update-subscription; allowed on a past_due one too).
func (c *Client) RemoveScheduledChange(ctx context.Context, subID string) error {
	return c.do(ctx, http.MethodPatch, "/subscriptions/"+url.PathEscape(subID), map[string]any{"scheduled_change": nil}, nil)
}

// ListEvents is one page of Paddle's events after the event id after ("" = from the oldest Paddle keeps), oldest
// first, and the cursor of the next page ("" = this was the last).
func (c *Client) ListEvents(ctx context.Context, after string) ([]Event, string, error) {
	v := url.Values{"order_by": {"id[ASC]"}, "per_page": {strconv.Itoa(eventsPerPage)}}
	if after != "" {
		v.Set("after", after)
	}
	var out struct {
		Data []Event `json:"data"`
		Meta struct {
			Pagination struct {
				HasMore bool `json:"has_more"`
			} `json:"pagination"`
		} `json:"meta"`
	}
	if err := c.do(ctx, http.MethodGet, "/events?"+v.Encode(), nil, &out); err != nil {
		return nil, "", err
	}
	next := ""
	if out.Meta.Pagination.HasMore && len(out.Data) > 0 {
		next = out.Data[len(out.Data)-1].ID
	}
	return out.Data, next, nil
}

// do sends one call: body (nil = none) as JSON, the answer's JSON into out (nil = ignored). Its errors name the path
// without its query (the customer lookup's holds an e-mail address): logs never show it.
func (c *Client) do(ctx context.Context, method, path string, body, out any) error {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	full := path
	if i := strings.IndexByte(path, '?'); i >= 0 {
		path = path[:i]
	}
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return fmt.Errorf("paddle: encode %s %s: %w", method, path, err)
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+full, rd)
	if err != nil {
		return fmt.Errorf("paddle: %s %s: %w", method, path, err)
	}
	req.Header.Set("Authorization", "Bearer "+c.key)
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.http.Do(req)
	if err != nil {
		// *url.Error names the URL, never a header: its query is cut.
		var ue *url.Error
		if errors.As(err, &ue) {
			if i := strings.IndexByte(ue.URL, '?'); i >= 0 {
				ue.URL = ue.URL[:i]
			}
		}
		return fmt.Errorf("paddle: %s %s: %w", method, path, err)
	}
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxBody))
	if err != nil {
		return fmt.Errorf("paddle: read %s %s: %w", method, path, err)
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		var e struct {
			Error struct {
				Code string `json:"code"`
			} `json:"error"`
			Meta struct {
				RequestID string `json:"request_id"`
			} `json:"meta"`
		}
		_ = json.Unmarshal(raw, &e) // a body that is not Paddle's error shape still gives the status
		return &APIError{Method: method, Path: path, Status: resp.StatusCode, Code: e.Error.Code, RequestID: e.Meta.RequestID}
	}
	if out == nil {
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("paddle: decode %s %s: %w", method, path, err)
	}
	return nil
}

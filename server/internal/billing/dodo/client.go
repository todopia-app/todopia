package dodo

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Dodo's API, one address per mode.
const (
	LiveBase = "https://live.dodopayments.com"
	TestBase = "https://test.dodopayments.com"

	requestTimeout = 10 * time.Second
	// tries counts the first one: a buyer waits for the answer, so there is one quick retry and no more.
	tries = 2

	pageSize = 100
	maxPages = 100
)

// Client calls Dodo's API with one key.
type Client struct {
	base, key string
	http      *http.Client
}

// New is the client at base (LiveBase, TestBase, or a fake); nil transport = the default one.
func New(base, key string, transport http.RoundTripper) *Client {
	return &Client{base: strings.TrimSuffix(base, "/"), key: key, http: &http.Client{Timeout: requestTimeout, Transport: transport,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

// APIError is an answer other than 2xx. It repeats neither the key nor the body's message, which may hold customer data.
type APIError struct {
	Method, Path string
	Status       int
	Code         string
}

func (e *APIError) Error() string {
	return fmt.Sprintf("dodo: %s %s answered %d %s", e.Method, e.Path, e.Status, e.Code)
}

// Refused reports an answer that a retry would meet again.
func Refused(err error) bool {
	var ae *APIError
	return errors.As(err, &ae) && ae.Status < 500 && ae.Status != http.StatusTooManyRequests
}

// Checkout is what is bought.
type Checkout struct {
	// ID is our own, in the metadata and as the request's idempotency key.
	ID        string
	ProductID string
	// Amount, in cents, is the price of a "pay what you want" product; 0 = the product's own. Dodo then shows no field for
	// it, and refuses one below the product's minimum (https://docs.dodopayments.com/developer-resources/dynamic-pricing-checkout).
	Amount int64
	// Email is the signed-in buyer's; "" = Dodo's form asks.
	Email string
	// Language is the page's; a form that does not speak it is in English.
	Language             string
	ReturnURL, CancelURL string
}

type checkoutBody struct {
	ProductCart []checkoutItem    `json:"product_cart"`
	Customer    *checkoutCustomer `json:"customer,omitempty"`
	// BillingCurrency is set because Dodo otherwise turns the price into the buyer's own currency and adds 4% for it: a
	// German would find €9.31 behind a button that says $9.99.
	BillingCurrency string            `json:"billing_currency"`
	Customization   map[string]any    `json:"customization"`
	FeatureFlags    map[string]any    `json:"feature_flags"`
	Metadata        map[string]string `json:"metadata"`
	ReturnURL       string            `json:"return_url"`
	CancelURL       string            `json:"cancel_url"`
}

type checkoutItem struct {
	ProductID string `json:"product_id"`
	Quantity  int    `json:"quantity"`
	Amount    int64  `json:"amount,omitempty"`
}

type checkoutCustomer struct {
	Email string `json:"email"`
}

// palette is the landing page's. It stands for light and for dark: Dodo's inline form goes by the buyer's device whatever
// "theme" says, and the window around it is light for everybody.
var palette = map[string]string{
	"bg_primary":             "#fffdfa",
	"bg_secondary":           "#fbf3ee",
	"border_primary":         "#e3d7d6",
	"border_secondary":       "#e3d7d6",
	"button_primary":         "#ffc727",
	"button_primary_hover":   "#ffd04a",
	"button_text_primary":    "#22384a",
	"button_secondary":       "#fbf3ee",
	"button_secondary_hover": "#f8ebee",
	"button_text_secondary":  "#22384a",
	"input_focus_border":     "#b4557e",
	"text_primary":           "#22384a",
	"text_secondary":         "#46596a",
	"text_placeholder":       "#6d7b88",
	"text_error":             "#a3382a",
}

// look keeps the form like the page it stands in, for everybody. What is not set, Dodo decides: it picks tabs or a list
// of methods per session, and a list hides the card fields behind one more tap; the theme would be that of another shop of
// the same business. Dodo's form takes its fonts from Google already, and knows the family only by an address of that kind.
var look = map[string]any{
	"checkout_variant":      "express",
	"payment_method_layout": "tabs",
	"theme":                 "light",
	"theme_config": map[string]any{
		"radius":           "14px",
		"font_size":        "md",
		"font_weight":      "medium",
		"font_primary_url": "https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700&display=swap",
		"light":            palette,
		"dark":             palette,
	},
}

// formLanguages are those of Dodo's form: https://docs.dodopayments.com/features/checkout.md
var formLanguages = strings.Fields("ar ca de en es fr he hr id it ja ka ko ms nl pl pt ro ru sr sv th tr zh")

// formLanguage is always said: otherwise the form follows the browser and speaks another language than the page around it.
func formLanguage(language string) string {
	if slices.Contains(formLanguages, language) {
		return language
	}
	return "en"
}

// Open opens an express checkout session (POST /checkouts) and returns its id and its address, which Dodo's script shows
// in the page.
func (c *Client) Open(ctx context.Context, r Checkout) (session, address string, err error) {
	customization := maps.Clone(look)
	customization["force_language"] = formLanguage(r.Language)
	body := checkoutBody{
		ProductCart:     []checkoutItem{{ProductID: r.ProductID, Quantity: 1, Amount: r.Amount}},
		BillingCurrency: "USD",
		Customization:   customization,
		FeatureFlags: map[string]any{"allow_currency_selection": false, "allow_discount_code": false, "allow_phone_number_collection": false,
			"allow_tax_id": false, "redirect_immediately": true, "single_page": true},
		Metadata:  map[string]string{MetadataCheckoutID: r.ID},
		ReturnURL: r.ReturnURL, CancelURL: r.CancelURL,
	}
	if r.Email != "" {
		body.Customer = &checkoutCustomer{Email: r.Email}
	}
	var out struct {
		SessionID   string `json:"session_id"`
		CheckoutURL string `json:"checkout_url"`
	}
	if err := c.call(ctx, http.MethodPost, "/checkouts", r.ID, body, &out); err != nil {
		return "", "", err
	}
	if out.SessionID == "" || out.CheckoutURL == "" {
		return "", "", errors.New("dodo: POST /checkouts answered without a session")
	}
	return out.SessionID, out.CheckoutURL, nil
}

// Payment reads one payment with its refunds and disputes (GET /payments/{id}).
func (c *Client) Payment(ctx context.Context, id string) (Payment, error) {
	var raw json.RawMessage
	if err := c.call(ctx, http.MethodGet, "/payments/"+url.PathEscape(id), "", nil, &raw); err != nil {
		return Payment{}, err
	}
	p, err := decodePayment(raw)
	if err != nil {
		return Payment{}, fmt.Errorf("dodo: decode payment: %w", err)
	}
	return p, nil
}

// Refund asks for the full refund of a payment (POST /refunds without items). The refund's event says when it went through.
func (c *Client) Refund(ctx context.Context, paymentID, reason string) error {
	var out json.RawMessage
	return c.call(ctx, http.MethodPost, "/refunds", "refund-"+paymentID, map[string]string{"payment_id": paymentID, "reason": reason}, &out)
}

// PortalURL opens a session of Dodo's customer portal (POST /customers/{id}/customer-portal/session): the customer's
// payments and invoices.
func (c *Client) PortalURL(ctx context.Context, customerID, returnURL string) (string, error) {
	var out struct {
		Link string `json:"link"`
	}
	path := "/customers/" + url.PathEscape(customerID) + "/customer-portal/session?" + url.Values{"return_url": {returnURL}}.Encode()
	if err := c.call(ctx, http.MethodPost, path, "", struct{}{}, &out); err != nil {
		return "", err
	}
	if out.Link == "" {
		return "", errors.New("dodo: the customer portal answered without a link")
	}
	return out.Link, nil
}

// Product is what a product costs at Dodo.
type Product struct {
	// Cents is the price, or a "pay what you want" product's minimum.
	Cents        int64
	Currency     string
	TaxInclusive bool
	// Discounted is any discount set on the product itself.
	Discounted bool
	// AnyAmount is a "pay what you want" product.
	AnyAmount bool
	BrandID   string
}

// Product reads a one-time product (GET /products/{id}).
func (c *Client) Product(ctx context.Context, id string) (Product, error) {
	var out struct {
		BrandID string `json:"brand_id"`
		Price   struct {
			Type         string `json:"type"`
			Price        int64  `json:"price"`
			Currency     string `json:"currency"`
			TaxInclusive bool   `json:"tax_inclusive"`
			Discount     int64  `json:"discount"`
			DiscountBPS  int64  `json:"discount_bps"`
			AnyAmount    bool   `json:"pay_what_you_want"`
		} `json:"price"`
	}
	if err := c.call(ctx, http.MethodGet, "/products/"+url.PathEscape(id), "", nil, &out); err != nil {
		return Product{}, err
	}
	p := out.Price
	if p.Type != "one_time_price" {
		return Product{}, fmt.Errorf("dodo: product %s is not a one-time purchase", id)
	}
	return Product{Cents: p.Price, Currency: p.Currency, TaxInclusive: p.TaxInclusive, Discounted: p.Discount != 0 || p.DiscountBPS != 0,
		AnyAmount: p.AnyAmount, BrandID: out.BrandID}, nil
}

// PaidSince lists the ids of the successful payments created since then, the newest first, of one brand: the business has
// other brands with payments of their own.
func (c *Client) PaidSince(ctx context.Context, brandID string, since time.Time) ([]string, error) {
	var ids []string
	for page := range maxPages {
		query := url.Values{"created_at_gte": {since.UTC().Format(time.RFC3339)}, "status": {succeeded}, "brand_id": {brandID},
			"page_size": {strconv.Itoa(pageSize)}, "page_number": {strconv.Itoa(page)}}
		var out struct {
			Items []struct {
				PaymentID string `json:"payment_id"`
			} `json:"items"`
		}
		if err := c.call(ctx, http.MethodGet, "/payments?"+query.Encode(), "", nil, &out); err != nil {
			return nil, err
		}
		for _, item := range out.Items {
			ids = append(ids, item.PaymentID)
		}
		if len(out.Items) < pageSize {
			return ids, nil
		}
	}
	return nil, fmt.Errorf("dodo: more than %d payments since %s: ask for a shorter time", maxPages*pageSize, since.Format(time.DateOnly))
}

// call sends one request and decodes the answer, with one retry when Dodo is busy or unreachable. idempotencyKey makes
// the retry of a write safe. Errors never repeat a body.
func (c *Client) call(ctx context.Context, method, path, idempotencyKey string, body, answer any) error {
	var payload []byte
	if body != nil {
		var err error
		if payload, err = json.Marshal(body); err != nil {
			return fmt.Errorf("dodo: encode request: %w", err)
		}
	}
	var err error
	for range tries {
		var retry bool
		retry, err = c.attempt(ctx, method, path, idempotencyKey, payload, answer)
		if err == nil || !retry || ctx.Err() != nil {
			return err
		}
	}
	return err
}

func (c *Client) attempt(ctx context.Context, method, path, idempotencyKey string, payload []byte, answer any) (retry bool, err error) {
	request, err := http.NewRequestWithContext(ctx, method, c.base+path, bytes.NewReader(payload))
	if err != nil {
		return false, fmt.Errorf("dodo: build request: %w", err)
	}
	request.Header.Set("Authorization", "Bearer "+c.key)
	request.Header.Set("Accept", "application/json")
	if payload != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	if idempotencyKey != "" {
		request.Header.Set("Idempotency-Key", idempotencyKey)
	}
	name := request.URL.Path

	response, err := c.http.Do(request)
	if err != nil {
		return true, fmt.Errorf("dodo: %s %s failed: %w", method, name, err)
	}
	defer func() { _ = response.Body.Close() }()
	content, err := io.ReadAll(io.LimitReader(response.Body, 8<<20))
	if err != nil {
		return true, fmt.Errorf("dodo: read answer of %s %s: %w", method, name, err)
	}
	if response.StatusCode/100 != 2 {
		var problem struct {
			Code string `json:"code"`
		}
		_ = json.Unmarshal(content, &problem) // no JSON: the status says enough
		e := &APIError{Method: method, Path: name, Status: response.StatusCode, Code: problem.Code}
		return !Refused(e), e
	}
	if err := json.Unmarshal(content, answer); err != nil {
		return false, fmt.Errorf("dodo: decode answer of %s %s: %w", method, name, err)
	}
	return false, nil
}

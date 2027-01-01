package paddle

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"testing"
)

const testKey = "pdl_sdbx_apikey_fake_for_tests"

// call is one request the fake Paddle saw.
type call struct {
	method, path, query, auth string
	body                      map[string]any
}

// fakePaddle answers every request with status and the fixture body, and records the request.
func fakePaddle(t *testing.T, status int, body []byte) (*Client, *[]call) {
	t.Helper()
	var calls []call
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		c := call{method: r.Method, path: r.URL.Path, query: r.URL.RawQuery, auth: r.Header.Get("Authorization")}
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &c.body); err != nil {
				t.Errorf("request body is not JSON: %s", raw)
			}
		}
		calls = append(calls, c)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write(body)
	}))
	t.Cleanup(srv.Close)
	return NewAt(srv.URL, testKey, nil), &calls
}

func TestNewPicksTheEnvironmentsAPI(t *testing.T) {
	if c := New("production", testKey, nil); c.base != LiveBase {
		t.Errorf("production base = %s", c.base)
	}
	if c := New("sandbox", testKey, nil); c.base != SandboxBase {
		t.Errorf("sandbox base = %s", c.base)
	}
}

func TestCreateTransactionCustomPriceBody(t *testing.T) {
	c, calls := fakePaddle(t, http.StatusCreated, fixture(t, "transaction_create_response.json"))
	id, err := c.CreateTransaction(context.Background(), TxRequest{
		Custom:     &CustomPrice{ProductID: "pro_lifetime_fake", AmountMinor: 4900, Description: "Founding Lifetime"},
		CustomData: map[string]string{"user_id": "u-1", "product": "lifetime"},
	})
	if err != nil || id != "txn_01jefgt0a1b2c3d4e5f6g7h8j9" {
		t.Fatalf("CreateTransaction = %q, %v", id, err)
	}
	got := (*calls)[0]
	if got.method != http.MethodPost || got.path != "/transactions" || got.auth != "Bearer "+testKey {
		t.Fatalf("request = %+v", got)
	}
	want := map[string]any{
		"items": []any{map[string]any{"quantity": float64(1), "price": map[string]any{
			"product_id": "pro_lifetime_fake", "description": "Founding Lifetime",
			"unit_price": map[string]any{"amount": "4900", "currency_code": "USD"}, "tax_mode": "account_setting",
			"quantity": map[string]any{"minimum": float64(1), "maximum": float64(1)},
		}}},
		"custom_data": map[string]any{"user_id": "u-1", "product": "lifetime"},
	}
	if !reflect.DeepEqual(got.body, want) {
		t.Fatalf("body = %#v\nwant %#v", got.body, want)
	}
}

func TestCreateTransactionCatalogPriceAndCustomer(t *testing.T) {
	c, calls := fakePaddle(t, http.StatusCreated, fixture(t, "transaction_create_response.json"))
	if _, err := c.CreateTransaction(context.Background(), TxRequest{PriceID: "pri_yearly_fake", CustomerID: "ctm_1",
		CustomData: map[string]string{"user_id": "u-1", "product": "pro-yearly"}}); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{
		"items":       []any{map[string]any{"quantity": float64(1), "price_id": "pri_yearly_fake"}},
		"customer_id": "ctm_1",
		"custom_data": map[string]any{"user_id": "u-1", "product": "pro-yearly"},
	}
	if got := (*calls)[0].body; !reflect.DeepEqual(got, want) {
		t.Fatalf("body = %#v\nwant %#v", got, want)
	}
}

func TestPortalURL(t *testing.T) {
	c, calls := fakePaddle(t, http.StatusCreated, fixture(t, "portal_session_response.json"))
	u, err := c.PortalURL(context.Background(), "ctm_01jefgw0a1b2c3d4e5f6g7h8j9", []string{"sub_1"})
	if err != nil || !strings.HasPrefix(u, "https://customer-portal.paddle.com/") || !strings.Contains(u, "action=overview") {
		t.Fatalf("PortalURL = %q, %v", u, err)
	}
	got := (*calls)[0]
	if got.method != http.MethodPost || got.path != "/customers/ctm_01jefgw0a1b2c3d4e5f6g7h8j9/portal-sessions" ||
		!reflect.DeepEqual(got.body, map[string]any{"subscription_ids": []any{"sub_1"}}) {
		t.Fatalf("request = %+v", got)
	}
}

func TestCancelAtPeriodEnd(t *testing.T) {
	c, calls := fakePaddle(t, http.StatusOK, []byte(`{"data":{"id":"sub_1"},"meta":{}}`))
	if err := c.CancelAtPeriodEnd(context.Background(), "sub_1"); err != nil {
		t.Fatal(err)
	}
	got := (*calls)[0]
	if got.method != http.MethodPost || got.path != "/subscriptions/sub_1/cancel" ||
		!reflect.DeepEqual(got.body, map[string]any{"effective_from": "next_billing_period"}) {
		t.Fatalf("request = %+v", got)
	}
}

func TestSwitchPrice(t *testing.T) {
	c, calls := fakePaddle(t, http.StatusOK, []byte(`{"data":{"id":"sub_1"},"meta":{}}`))
	if err := c.SwitchPrice(context.Background(), "sub_1", "pri_yearly_fake"); err != nil {
		t.Fatal(err)
	}
	got := (*calls)[0]
	want := map[string]any{"items": []any{map[string]any{"price_id": "pri_yearly_fake", "quantity": float64(1)}},
		"proration_billing_mode": "prorated_immediately"}
	if got.method != http.MethodPatch || got.path != "/subscriptions/sub_1" || !reflect.DeepEqual(got.body, want) {
		t.Fatalf("request = %+v", got)
	}
}

func TestRemoveScheduledChange(t *testing.T) {
	c, calls := fakePaddle(t, http.StatusOK, []byte(`{"data":{"id":"sub_1"},"meta":{}}`))
	if err := c.RemoveScheduledChange(context.Background(), "sub_1"); err != nil {
		t.Fatal(err)
	}
	got := (*calls)[0]
	if got.method != http.MethodPatch || got.path != "/subscriptions/sub_1" ||
		!reflect.DeepEqual(got.body, map[string]any{"scheduled_change": nil}) {
		t.Fatalf("request = %+v", got)
	}
}

func TestListEvents(t *testing.T) {
	c, calls := fakePaddle(t, http.StatusOK, fixture(t, "events_page.json"))
	evs, next, err := c.ListEvents(context.Background(), "evt_0")
	if err != nil || len(evs) != 2 || evs[0].ID != "evt_01jefh00a1b2c3d4e5f6g7h8j1" || evs[0].Type != "subscription.created" ||
		evs[1].Type != "customer.updated" || next != "evt_01jefh00a1b2c3d4e5f6g7h8j2" {
		t.Fatalf("ListEvents = %+v, %q, %v", evs, next, err)
	}
	if sub, err := evs[0].Subscription(); err != nil || sub.ID != "sub_01jefgy0a1b2c3d4e5f6g7h8j9" {
		t.Fatalf("event data = %+v, %v", sub, err)
	}
	got := (*calls)[0]
	if got.method != http.MethodGet || got.path != "/events" || !strings.Contains(got.query, "after=evt_0") || !strings.Contains(got.query, "order_by=id%5BASC%5D") {
		t.Fatalf("request = %+v", got)
	}

	c, _ = fakePaddle(t, http.StatusOK, []byte(`{"data":[],"meta":{"pagination":{"per_page":50,"next":"","has_more":false}}}`))
	if evs, next, err := c.ListEvents(context.Background(), ""); err != nil || len(evs) != 0 || next != "" {
		t.Fatalf("last page = %+v, %q, %v", evs, next, err)
	}
}

// A refusal is an *APIError with Paddle's code and request id; neither the key nor the body's detail (which may
// echo customer data) is in its text.
func TestAPIErrorKeepsSecretsOut(t *testing.T) {
	c, _ := fakePaddle(t, http.StatusNotFound, fixture(t, "error_response.json"))
	err := c.CancelAtPeriodEnd(context.Background(), "sub_1")
	var ae *APIError
	if !errors.As(err, &ae) || ae.Status != http.StatusNotFound || ae.Code != "entity_not_found" || ae.RequestID == "" {
		t.Fatalf("err = %#v", err)
	}
	if strings.Contains(err.Error(), testKey) || strings.Contains(err.Error(), "buyer@example.com") {
		t.Fatalf("error text leaks: %s", err)
	}
}

func TestCustomerFor(t *testing.T) {
	// Found by the address: no creation.
	c, calls := fakePaddle(t, http.StatusOK, []byte(`{"data":[{"id":"ctm_found","email":"buyer@example.test","status":"active"}],"meta":{"request_id":"r"}}`))
	id, err := c.CustomerFor(context.Background(), "buyer@example.test")
	if err != nil || id != "ctm_found" || len(*calls) != 1 {
		t.Fatalf("CustomerFor = %q, %v (%d calls)", id, err, len(*calls))
	}
	if got := (*calls)[0]; got.method != http.MethodGet || got.path != "/customers" || got.query != "email=buyer%40example.test&status=active%2Carchived" {
		t.Fatalf("lookup = %+v", got)
	}

	// None: created with the address.
	var seen []call
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		cl := call{method: r.Method, path: r.URL.Path, query: r.URL.RawQuery}
		_ = json.Unmarshal(raw, &cl.body)
		seen = append(seen, cl)
		if r.Method == http.MethodGet {
			_, _ = w.Write([]byte(`{"data":[],"meta":{"request_id":"r"}}`))
			return
		}
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"data":{"id":"ctm_new","email":"buyer@example.test"},"meta":{"request_id":"r"}}`))
	}))
	defer srv.Close()
	id, err = NewAt(srv.URL, testKey, nil).CustomerFor(context.Background(), "buyer@example.test")
	if err != nil || id != "ctm_new" || len(seen) != 2 || seen[1].method != http.MethodPost || seen[1].path != "/customers" ||
		!reflect.DeepEqual(seen[1].body, map[string]any{"email": "buyer@example.test"}) {
		t.Fatalf("CustomerFor = %q, %v; calls %+v", id, err, seen)
	}
}

// A creation that conflicts (another request made the customer meanwhile) is answered by a second lookup.
func TestCustomerForConflict(t *testing.T) {
	lookups := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			lookups++
			if lookups == 1 {
				_, _ = w.Write([]byte(`{"data":[]}`))
				return
			}
			_, _ = w.Write([]byte(`{"data":[{"id":"ctm_raced","email":"buyer@example.test"}]}`))
			return
		}
		w.WriteHeader(http.StatusConflict)
		_, _ = w.Write([]byte(`{"error":{"type":"request_error","code":"customer_already_exists","detail":"x"},"meta":{"request_id":"r"}}`))
	}))
	defer srv.Close()
	id, err := NewAt(srv.URL, testKey, nil).CustomerFor(context.Background(), "buyer@example.test")
	if err != nil || id != "ctm_raced" || lookups != 2 {
		t.Fatalf("CustomerFor = %q, %v (%d lookups)", id, err, lookups)
	}
}

// An archived customer of the address is unarchived and reused, not created again.
func TestCustomerForArchived(t *testing.T) {
	var seen []call
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		cl := call{method: r.Method, path: r.URL.Path, query: r.URL.RawQuery}
		_ = json.Unmarshal(raw, &cl.body)
		seen = append(seen, cl)
		if r.Method == http.MethodGet {
			_, _ = w.Write([]byte(`{"data":[{"id":"ctm_old","email":"buyer@example.test","status":"archived"}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"data":{"id":"ctm_old","status":"active"}}`))
	}))
	defer srv.Close()
	id, err := NewAt(srv.URL, testKey, nil).CustomerFor(context.Background(), "buyer@example.test")
	if err != nil || id != "ctm_old" || len(seen) != 2 {
		t.Fatalf("CustomerFor = %q, %v; calls %+v", id, err, seen)
	}
	if got := seen[1]; got.method != http.MethodPatch || got.path != "/customers/ctm_old" ||
		!reflect.DeepEqual(got.body, map[string]any{"status": "active"}) {
		t.Fatalf("unarchive = %+v", got)
	}
}

// The customer lookup's query holds the account's e-mail address: no error text, *APIError.Path or *url.Error from
// it ever carries the query, so a logged error never shows the address.
func TestErrorsNeverCarryTheQuery(t *testing.T) {
	const addr = "buyer+secret@example.com"
	c, _ := fakePaddle(t, http.StatusTooManyRequests, fixture(t, "error_response.json"))
	_, _, err := c.CustomerByEmail(context.Background(), addr)
	var ae *APIError
	if !errors.As(err, &ae) || ae.Path != "/customers" {
		t.Fatalf("err = %#v, want an APIError of path /customers", err)
	}
	for _, leak := range []string{"buyer", "email", "?"} {
		if strings.Contains(err.Error(), leak) {
			t.Fatalf("API error text shows the query (%q): %s", leak, err)
		}
	}

	// A network failure: the *url.Error names the URL without its query.
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	base := srv.URL
	srv.Close()
	_, _, err = NewAt(base, testKey, nil).CustomerByEmail(context.Background(), addr)
	if err == nil {
		t.Fatal("no error from a closed server")
	}
	var ue *url.Error
	if !errors.As(err, &ue) || strings.Contains(ue.URL, "?") {
		t.Fatalf("err = %#v, want a *url.Error without the query", err)
	}
	for _, leak := range []string{"buyer", "email="} {
		if strings.Contains(err.Error(), leak) {
			t.Fatalf("network error text shows the query (%q): %s", leak, err)
		}
	}
}

func TestCustomerEmail(t *testing.T) {
	c, calls := fakePaddle(t, http.StatusOK, []byte(`{"data":{"id":"ctm_1","email":" Ana@Example.test "},"meta":{}}`))
	if email, err := c.CustomerEmail(context.Background(), "ctm_1"); err != nil || email != "ana@example.test" {
		t.Fatalf("CustomerEmail = %q, %v", email, err)
	}
	if got := (*calls)[0]; got.method != http.MethodGet || got.path != "/customers/ctm_1" {
		t.Fatalf("request = %+v", got)
	}
}

func TestRefund(t *testing.T) {
	c, calls := fakePaddle(t, http.StatusCreated, []byte(`{"data":{"id":"adj_1"},"meta":{}}`))
	if err := c.Refund(context.Background(), "txn_1", "Paid twice"); err != nil {
		t.Fatal(err)
	}
	got := (*calls)[0]
	want := map[string]any{"action": "refund", "type": "full", "reason": "Paid twice", "transaction_id": "txn_1"}
	if got.method != http.MethodPost || got.path != "/adjustments" || !reflect.DeepEqual(got.body, want) {
		t.Fatalf("request = %+v", got)
	}
}

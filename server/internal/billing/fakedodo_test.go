//go:build integration

package billing_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"sync"

	"github.com/google/uuid"

	"todopia/server/internal/billing/dodo"
	"todopia/server/internal/platform/config"
)

// The fake catalog and secrets of Dodo: obviously fake ids.
var dodoConfig = config.Dodo{Mode: "test", APIKey: "dodo_test_fake", WebhookSecret: "whsec_YWFhYWFhYWFh", ProductChill: "pdt_chill", ProductYear: "pdt_year", ProductFull: "pdt_full"}

type dodoCheckout struct {
	Cart []struct {
		ProductID string `json:"product_id"`
		Amount    int64  `json:"amount"`
	} `json:"product_cart"`
	Customer  *struct{ Email string } `json:"customer"`
	Currency  string                  `json:"billing_currency"`
	Metadata  map[string]string       `json:"metadata"`
	ReturnURL string                  `json:"return_url"`
}

// fakeDodo is Dodo's API as the service uses it.
type fakeDodo struct {
	mu        sync.Mutex
	checkouts []dodoCheckout
	refunded  []string
	payments  map[string]map[string]any // GET /payments/{id}
	products  map[string]string         // GET /products/{id}: the price object
	failing   map[string]int            // path → how many more calls answer 500
	status    map[string]int            // path → the status of every call
}

func newFakeDodo() *fakeDodo {
	price := func(cents, more string) string {
		return `{"brand_id":"brnd_1","price":{"type":"one_time_price","price":` + cents + `,"currency":"USD","discount":0,"tax_inclusive":true` + more + `}}`
	}
	return &fakeDodo{payments: map[string]map[string]any{}, failing: map[string]int{}, status: map[string]int{},
		products: map[string]string{"pdt_chill": price("999", ""), "pdt_year": price("2900", ""), "pdt_full": price("1000", `,"pay_what_you_want":true`)}}
}

func (f *fakeDodo) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	if f.failing[r.URL.Path] > 0 {
		f.failing[r.URL.Path]--
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	if st := f.status[r.URL.Path]; st != 0 {
		w.WriteHeader(st)
		_, _ = w.Write([]byte(`{"code":"REFUSED"}`))
		return
	}
	switch {
	case r.Method == http.MethodPost && r.URL.Path == "/checkouts":
		var c dodoCheckout
		_ = json.NewDecoder(r.Body).Decode(&c)
		f.checkouts = append(f.checkouts, c)
		id := "cks_" + c.Metadata["checkout_id"]
		_, _ = w.Write([]byte(`{"session_id":"` + id + `","checkout_url":"https://test.checkout.example/session/` + id + `"}`))
	case r.Method == http.MethodPost && r.URL.Path == "/refunds":
		var b struct {
			PaymentID string `json:"payment_id"`
		}
		_ = json.NewDecoder(r.Body).Decode(&b)
		f.refunded = append(f.refunded, b.PaymentID)
		_, _ = w.Write([]byte(`{"refund_id":"ref_1","status":"pending"}`))
	case r.Method == http.MethodGet && r.URL.Path == "/payments":
		items := []map[string]string{}
		for id := range f.payments {
			items = append(items, map[string]string{"payment_id": id})
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"items": items})
	case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/payments/") && f.payments[strings.TrimPrefix(r.URL.Path, "/payments/")] != nil:
		_ = json.NewEncoder(w).Encode(f.payments[strings.TrimPrefix(r.URL.Path, "/payments/")])
	case r.Method == http.MethodGet && f.products[strings.TrimPrefix(r.URL.Path, "/products/")] != "":
		_, _ = w.Write([]byte(f.products[strings.TrimPrefix(r.URL.Path, "/products/")]))
	case strings.HasSuffix(r.URL.Path, "/customer-portal/session"):
		_, _ = w.Write([]byte(`{"link":"https://customer.example` + r.URL.Path + `"}`))
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func (f *fakeDodo) last() dodoCheckout {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.checkouts[len(f.checkouts)-1]
}

func (f *fakeDodo) refunds() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.refunded...)
}

func (f *fakeDodo) fail(path string, times int) {
	f.mu.Lock()
	f.failing[path] = times
	f.mu.Unlock()
}

// dodoPayment is Dodo's word for a paid checkout, kept for GET /payments/{id} too.
func (f *first) dodoPayment(checkout, customer, product string, amount int64) map[string]any {
	f.paddle.mu.Lock()
	email := f.paddle.emails[customer]
	f.paddle.mu.Unlock()
	p := map[string]any{"payment_id": "pay_" + checkout, "checkout_session_id": "cks_" + checkout, "status": "succeeded", "total_amount": amount, "currency": "USD",
		"created_at": f.clk.now(), "metadata": map[string]any{"checkout_id": checkout}, "product_cart": []any{map[string]any{"product_id": product, "quantity": 1}},
		"customer": map[string]any{"customer_id": customer, "email": email}, "refunds": []any{}, "disputes": []any{}}
	f.dodo.mu.Lock()
	f.dodo.payments["pay_"+checkout] = p
	f.dodo.mu.Unlock()
	return p
}

// dodoEvent is a webhook of Dodo's, signed, as a call that may be repeated.
func (f *first) dodoEvent(typ string, data any) func() error {
	f.t.Helper()
	body, err := json.Marshal(map[string]any{"type": typ, "timestamp": f.clk.now(), "business_id": "bus_1", "data": data})
	if err != nil {
		f.t.Fatal(err)
	}
	signer, err := dodo.NewSigner(dodoConfig.WebhookSecret)
	if err != nil {
		f.t.Fatal(err)
	}
	header := signer.Sign("evt_"+uuid.NewString(), f.clk.now(), body)
	return func() error { return f.svc.ReceiveDodo(f.ctx, header, body) }
}

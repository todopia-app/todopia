package dodo

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func event(eventType, data string) []byte {
	return []byte(`{"business_id":"bus_1","type":"` + eventType + `","timestamp":"2026-12-27T12:00:05.123456Z","data":` + data + `}`)
}

// paymentJSON has the shape of PaymentResponse in Dodo's API reference (version 1.128), nulls included.
const paymentJSON = `{
	"payload_type":"Payment","payment_id":"pay_1","business_id":"bus_1","brand_id":"bus_1","checkout_session_id":"cks_1",
	"total_amount":1189,"tax":190,"currency":"EUR","settlement_amount":999,"settlement_currency":"USD","settlement_tax":null,
	"status":"succeeded","created_at":"2026-12-27T12:00:00Z","updated_at":null,"subscription_id":null,"subscription_ids":[],
	"customer":{"customer_id":"cus_1","name":"Ana","email":"Ana@Example.com","phone_number":null,"metadata":{}},
	"metadata":{"checkout_id":"5b0b0c4e-2f0a-4a53-9e8f-0d4f7a3f7d11","n":1,"b":true},
	"product_cart":[{"product_id":"pdt_chill","quantity":1,"addons":[]}],
	"payment_method":"wallet","payment_method_type":"apple_pay","error_code":null,"error_message":null,"refund_status":"partial",
	"refunds":[
		{"refund_id":"ref_1","payment_id":"pay_1","business_id":"bus_1","amount":100,"currency":"EUR","is_partial":true,"status":"succeeded","created_at":"2026-12-28T08:00:00Z","reason":null},
		{"refund_id":"ref_2","payment_id":"pay_1","business_id":"bus_1","amount":null,"currency":null,"is_partial":false,"status":"pending","created_at":"2026-12-28T09:00:00Z"}],
	"disputes":[{"dispute_id":"dis_1","payment_id":"pay_1","amount":"1189","currency":"EUR","dispute_status":"dispute_won","dispute_stage":"dispute"}],
	"billing":{"country":"DE","city":null,"state":null,"street":null,"zipcode":null}}`

func TestDecodePayment(t *testing.T) {
	got, err := DecodeEvent(event("payment.succeeded", paymentJSON))
	if err != nil {
		t.Fatal(err)
	}
	p := got.Payment
	if got.Kind != Paid || got.Type != "payment.succeeded" || got.At.Second() != 5 {
		t.Errorf("event: %+v", got)
	}
	if p.ID != "pay_1" || p.SessionID != "cks_1" || p.CheckoutID != "5b0b0c4e-2f0a-4a53-9e8f-0d4f7a3f7d11" || p.Email != "ana@example.com" || p.CustomerID != "cus_1" ||
		p.Amount != 1189 || p.Currency != "EUR" || !p.Succeeded || p.CreatedAt.Hour() != 12 || len(p.Products) != 1 || p.Products[0] != "pdt_chill" || p.Units != 1 {
		t.Errorf("payment: %+v", p)
	}
	if len(p.Refunds) != 1 || p.Refunds[0].ID != "ref_1" || *p.Refunds[0].Amount != 100 || !p.Refunds[0].Partial {
		t.Errorf("only finished refunds count: %+v", p.Refunds)
	}
	if len(p.Disputes) != 1 || p.Disputes[0].Lost {
		t.Errorf("disputes: %+v", p.Disputes)
	}
}

func TestDecodeKinds(t *testing.T) {
	for _, eventType := range []string{"payment.processing", "payment.failed", "payment.cancelled", "refund.failed", "checkout_session.expired", "payout.success", "something.new"} {
		if got, err := DecodeEvent(event(eventType, paymentJSON)); err != nil || got.Kind != Ignored {
			t.Errorf("%s = %v, %v; want ignored", eventType, got.Kind, err)
		}
	}
	got, err := DecodeEvent(event("refund.succeeded", `{"payload_type":"Refund","refund_id":"ref_9","payment_id":"pay_1","amount":null,"currency":null,"is_partial":false,"status":"succeeded"}`))
	if err != nil || got.Kind != Refunded || got.Refund.ID != "ref_9" || got.Refund.PaymentID != "pay_1" || got.Refund.Amount != nil || got.Refund.Partial {
		t.Errorf("refund: %+v, %v", got, err)
	}
	for status, lost := range map[string]bool{"opened": false, "challenged": false, "expired": false, "cancelled": false, "won": false, "accepted": true, "lost": true} {
		got, err := DecodeEvent(event("dispute."+status, `{"dispute_id":"dis_1","payment_id":"pay_1","amount":"999","dispute_status":"dispute_`+status+`"}`))
		if err != nil || got.Kind != Disputed || got.Dispute.Lost != lost || got.Dispute.PaymentID != "pay_1" {
			t.Errorf("%s: %+v, %v", status, got.Dispute, err)
		}
	}
}

func TestDecodeGarbage(t *testing.T) {
	for _, body := range [][]byte{
		nil, []byte("not json"), []byte(`{"timestamp":"2026-12-27T12:00:00Z","data":{}}`), []byte(`{"type":"payment.succeeded","data":{}}`),
		event("payment.succeeded", `[]`), event("payment.succeeded", `{}`), event("refund.succeeded", `"x"`), event("refund.succeeded", `{"payment_id":"pay_1"}`),
		event("refund.succeeded", `{"refund_id":"ref_1"}`), event("dispute.lost", `[]`), event("dispute.lost", `{"payment_id":"pay_1"}`),
	} {
		if got, err := DecodeEvent(body); err == nil {
			t.Errorf("DecodeEvent(%s) = %+v", body, got)
		}
	}
}

// answer is one of Dodo's answers: a body, a torn one, or none at all.
type answer struct {
	status int
	body   io.Reader
}

// network answers requests from a list, in order, and keeps what was asked.
type network struct {
	answers  []answer
	requests []*http.Request
	bodies   []string
}

func (n *network) RoundTrip(r *http.Request) (*http.Response, error) {
	body, _ := io.ReadAll(r.Body)
	n.requests = append(n.requests, r)
	n.bodies = append(n.bodies, string(body))
	if len(n.answers) == 0 {
		return nil, errors.New("unexpected request")
	}
	next := n.answers[0]
	n.answers = n.answers[1:]
	if next.body == nil {
		return nil, errors.New("no route")
	}
	return &http.Response{StatusCode: next.status, Body: io.NopCloser(next.body)}, nil
}

func reply(status int, body string) answer { return answer{status, strings.NewReader(body)} }

var unreachable answer

type tornBody struct{}

func (tornBody) Read([]byte) (int, error) { return 0, errors.New("connection reset") }

func client(answers ...answer) (*Client, *network) {
	n := &network{answers: answers}
	return New(TestBase, "fake_key", n), n
}

const opened = `{"session_id":"cks_1","checkout_url":"https://test.checkout.dodopayments.com/session/cks_1"}`

// What is asked of Dodo: dollars for everybody, no other currency and no discount to choose, our id, and an amount only
// where the product takes one.
func TestOpen(t *testing.T) {
	c, n := client(reply(200, opened), reply(200, opened))
	session, address, err := c.Open(context.Background(), Checkout{ID: "co-1", ProductID: "pdt_full", Amount: 3901, Email: "ana@example.com", Language: "uk",
		ReturnURL: "https://chill.example/app/", CancelURL: "https://chill.example/"})
	if err != nil || session != "cks_1" || address != "https://test.checkout.dodopayments.com/session/cks_1" {
		t.Fatalf("session = %s %s, %v", session, address, err)
	}
	r := n.requests[0]
	if r.Method != "POST" || r.URL.String() != "https://test.dodopayments.com/checkouts" || r.Header.Get("Authorization") != "Bearer fake_key" || r.Header.Get("Idempotency-Key") != "co-1" {
		t.Errorf("request: %s %s", r.Method, r.URL)
	}
	var b struct {
		Cart          []map[string]any  `json:"product_cart"`
		Customer      map[string]string `json:"customer"`
		Currency      string            `json:"billing_currency"`
		Customization map[string]any    `json:"customization"`
		Flags         map[string]bool   `json:"feature_flags"`
		Metadata      map[string]string `json:"metadata"`
	}
	if err := json.Unmarshal([]byte(n.bodies[0]), &b); err != nil {
		t.Fatal(err)
	}
	if len(b.Cart) != 1 || b.Cart[0]["product_id"] != "pdt_full" || b.Cart[0]["quantity"] != 1.0 || b.Cart[0]["amount"] != 3901.0 || b.Customer["email"] != "ana@example.com" ||
		b.Currency != "USD" || b.Flags["allow_currency_selection"] || b.Flags["allow_discount_code"] || b.Metadata["checkout_id"] != "co-1" || b.Customization["force_language"] != "en" {
		t.Errorf("body: %s", n.bodies[0])
	}
	if _, _, err := c.Open(context.Background(), Checkout{ID: "co-2", ProductID: "pdt_chill", Language: "de"}); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(n.bodies[1], `"amount"`) || strings.Contains(n.bodies[1], `"customer"`) || !strings.Contains(n.bodies[1], `"force_language":"de"`) {
		t.Errorf("body without an amount and a buyer: %s", n.bodies[1])
	}
}

func TestRetries(t *testing.T) {
	for name, first := range map[string]answer{"busy": reply(503, ``), "limited": reply(429, `{}`), "unreachable": unreachable, "torn": {200, tornBody{}}} {
		c, n := client(first, reply(200, opened))
		if _, _, err := c.Open(context.Background(), Checkout{ID: "co-1"}); err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		if len(n.requests) != 2 || n.requests[1].Header.Get("Idempotency-Key") != "co-1" || n.bodies[0] != n.bodies[1] {
			t.Errorf("%s: the retry differs from the first request", name)
		}
	}
	c, n := client(unreachable, unreachable, reply(200, opened))
	if _, _, err := c.Open(context.Background(), Checkout{}); err == nil || Refused(err) || len(n.requests) != 2 {
		t.Errorf("gave up after %d requests with %v", len(n.requests), err)
	}
}

func TestRefusals(t *testing.T) {
	c, n := client(reply(401, `{"code":"UNAUTHORIZED","message":"key fake_key is wrong for ana@example.com"}`))
	_, _, err := c.Open(context.Background(), Checkout{})
	if !Refused(err) || !strings.Contains(err.Error(), "POST /checkouts answered 401 UNAUTHORIZED") || strings.Contains(err.Error(), "fake_key") || strings.Contains(err.Error(), "@") {
		t.Errorf("error = %v", err)
	}
	if len(n.requests) != 1 {
		t.Error("a refusal was retried")
	}
	for _, body := range []string{`{"session_id":"cks_1","checkout_url":null}`, `<html>`} {
		c, _ := client(reply(200, body))
		if _, _, err := c.Open(context.Background(), Checkout{}); err == nil {
			t.Errorf("accepted %s", body)
		}
	}
}

func TestPaymentRefundPortalProduct(t *testing.T) {
	ctx := context.Background()
	c, n := client(reply(200, paymentJSON), reply(200, `{"refund_id":"ref_1","status":"pending"}`), reply(200, `{"link":"https://customer.example/s"}`),
		reply(200, `{"brand_id":"brnd_1","price":{"type":"one_time_price","price":999,"currency":"USD","discount":0,"tax_inclusive":true,"pay_what_you_want":false}}`),
		reply(200, `{"price":{"type":"recurring_price","price":999,"currency":"USD"}}`), reply(404, `{"code":"NOT_FOUND"}`), reply(200, `{"payment_id":5}`))
	if p, err := c.Payment(ctx, "pay_1"); err != nil || p.ID != "pay_1" || n.requests[0].URL.Path != "/payments/pay_1" {
		t.Errorf("payment = %+v, %v", p, err)
	}
	if err := c.Refund(ctx, "pay_1", "Paid twice"); err != nil || n.requests[1].URL.Path != "/refunds" || n.bodies[1] != `{"payment_id":"pay_1","reason":"Paid twice"}` ||
		n.requests[1].Header.Get("Idempotency-Key") == "" {
		t.Errorf("refund: %v %s", err, n.bodies[1])
	}
	if link, err := c.PortalURL(ctx, "cus_1", "https://chill.example/app/"); err != nil || link != "https://customer.example/s" ||
		n.requests[2].URL.Path != "/customers/cus_1/customer-portal/session" || n.requests[2].URL.Query().Get("return_url") != "https://chill.example/app/" {
		t.Errorf("portal: %v %s", err, n.requests[2].URL)
	}
	if p, err := c.Product(ctx, "pdt_1"); err != nil || p != (Product{Cents: 999, Currency: "USD", TaxInclusive: true, BrandID: "brnd_1"}) {
		t.Errorf("product = %+v, %v", p, err)
	}
	if _, err := c.Product(ctx, "pdt_1"); err == nil {
		t.Error("accepted a subscription")
	}
	if _, err := c.Payment(ctx, "../x"); !Refused(err) {
		t.Errorf("a missing payment: %v", err)
	}
	if _, err := c.Payment(ctx, "pay_1"); err == nil {
		t.Error("accepted a broken payment")
	}
}

func TestPaidSince(t *testing.T) {
	var items []string
	for i := range pageSize {
		items = append(items, fmt.Sprintf(`{"payment_id":"pay_%d"}`, i))
	}
	full := `{"items":[` + strings.Join(items, ",") + `]}`
	c, n := client(reply(200, full), reply(200, `{"items":[{"payment_id":"last"}]}`))
	ids, err := c.PaidSince(context.Background(), "brnd_ours", time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC))
	if err != nil || len(ids) != pageSize+1 || ids[pageSize] != "last" {
		t.Fatalf("%d payments, %v", len(ids), err)
	}
	first, second := n.requests[0].URL.Query(), n.requests[1].URL.Query()
	if first.Get("brand_id") != "brnd_ours" || first.Get("created_at_gte") != "2026-12-01T00:00:00Z" || first.Get("status") != "succeeded" ||
		first.Get("page_number") != "0" || second.Get("page_number") != "1" {
		t.Errorf("queries: %v %v", first, second)
	}
	c, n = client()
	for range maxPages {
		n.answers = append(n.answers, reply(200, full))
	}
	if _, err := c.PaidSince(context.Background(), "b", time.Now()); err == nil {
		t.Error("an endless list was accepted as complete")
	}
}

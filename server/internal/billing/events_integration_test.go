//go:build integration

package billing_test

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/billing"
	"todopia/server/internal/billing/paddle"
	"todopia/server/internal/platform/config"
)

// The fake catalog (TP_PADDLE_* in tests): obviously fake ids.
var paidConfig = config.Billing{Env: "sandbox", APIKey: "pdl_sdbx_apikey_fake", WebhookSecret: "pdl_ntfset_fake",
	ClientToken: "test_fake_client_token", PriceMonthly: "pri_monthly_fake", PriceYearly: "pri_yearly_fake", PriceYearPass: "pri_pass_fake",
	LifetimeProduct: "pro_lifetime_fake", PriceChill: "pri_chill_fake", TrialDays: 14}

// paddleCall is one request the fake Paddle saw.
type paddleCall struct {
	method, path string
	body         map[string]any
}

// fakePaddle is Paddle's API as the service uses it; failCancels makes the next n cancels answer cancelStatus
// (500 when 0); customers are the existing customers by e-mail address (new ones are ctm_fake_1, ctm_fake_2, …).
type fakePaddle struct {
	mu           sync.Mutex
	calls        []paddleCall
	failCancels  int
	cancelStatus int
	customers    map[string]string
	archived     map[string]bool   // customer ids Paddle keeps archived
	emails       map[string]string // GET /customers/{id}: the addresses by customer id
	failNext     map[string]int    // "METHOD /path" → how many more calls answer 500
	created      int
	txns         int // transactions created: the first has the fixture's id, later ones a suffix (Paddle never repeats)
}

func (f *fakePaddle) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	raw, _ := io.ReadAll(r.Body)
	c := paddleCall{method: r.Method, path: r.URL.Path}
	_ = json.Unmarshal(raw, &c.body)
	f.mu.Lock()
	f.calls = append(f.calls, c)
	broken := f.failNext[r.Method+" "+r.URL.Path] > 0
	if broken {
		f.failNext[r.Method+" "+r.URL.Path]--
	}
	address, hasAddress := f.emails[strings.TrimPrefix(r.URL.Path, "/customers/")]
	fail := strings.HasSuffix(r.URL.Path, "/cancel") && f.failCancels > 0
	if fail {
		f.failCancels--
	}
	status := cmp.Or(f.cancelStatus, http.StatusInternalServerError)
	existing, found := f.customers[r.URL.Query().Get("email")]
	custStatus := "active"
	if f.archived[existing] {
		custStatus = "archived"
	}
	if r.Method == http.MethodPatch && strings.HasPrefix(r.URL.Path, "/customers/") && c.body["status"] == "active" {
		delete(f.archived, strings.TrimPrefix(r.URL.Path, "/customers/"))
	}
	txn := readFixture("transaction_create_response.json")
	if r.Method == http.MethodPost && r.URL.Path == "/transactions" {
		if f.txns++; f.txns > 1 {
			txn = bytes.Replace(txn, []byte(`"txn_01jefgt0a1b2c3d4e5f6g7h8j9"`), []byte(`"txn_01jefgt0a1b2c3d4e5f6g7h8j9_`+itoa(int64(f.txns))+`"`), 1)
		}
	}
	newID := ""
	if r.Method == http.MethodPost && r.URL.Path == "/customers" {
		f.created++
		newID = "ctm_fake_" + itoa(int64(f.created))
		if f.customers == nil {
			f.customers = map[string]string{}
		}
		email, _ := c.body["email"].(string)
		f.customers[email] = newID
	}
	f.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	switch {
	case broken:
		w.WriteHeader(http.StatusInternalServerError)
	case r.Method == http.MethodGet && hasAddress:
		_, _ = w.Write([]byte(`{"data":{"email":"` + address + `"},"meta":{"request_id":"r"}}`))
	case fail:
		w.WriteHeader(status)
		_, _ = w.Write([]byte(`{"error":{"type":"api_error","code":"refused","detail":"x"},"meta":{"request_id":"r"}}`))
	case r.Method == http.MethodGet && r.URL.Path == "/customers":
		if !found {
			_, _ = w.Write([]byte(`{"data":[],"meta":{"request_id":"r"}}`))
			return
		}
		_, _ = w.Write([]byte(`{"data":[{"id":"` + existing + `","email":"` + r.URL.Query().Get("email") + `","status":"` + custStatus + `"}],"meta":{"request_id":"r"}}`))
	case r.Method == http.MethodPost && r.URL.Path == "/customers":
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"data":{"id":"` + newID + `"},"meta":{"request_id":"r"}}`))
	case r.Method == http.MethodPost && r.URL.Path == "/transactions":
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write(txn)
	case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/portal-sessions"):
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write(readFixture("portal_session_response.json"))
	default:
		_, _ = w.Write([]byte(`{"data":{},"meta":{"request_id":"r"}}`))
	}
}

func (f *fakePaddle) seen() []paddleCall {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]paddleCall(nil), f.calls...)
}

// to is the calls of method to path.
func (f *fakePaddle) to(method, path string) []paddleCall {
	var out []paddleCall
	for _, c := range f.seen() {
		if c.method == method && c.path == path {
			out = append(out, c)
		}
	}
	return out
}

// funnelRec records the funnel's calls as "<kind> <product> <amount> <currency>".
type funnelRec struct {
	mu    sync.Mutex
	calls []string
}

func (f *funnelRec) add(s string) { f.mu.Lock(); f.calls = append(f.calls, s); f.mu.Unlock() }
func (f *funnelRec) got() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.calls...)
}
func (f *funnelRec) Checkout(_ context.Context, _ uuid.UUID, product string) error {
	f.add("checkout " + product)
	return nil
}
func (f *funnelRec) Paid(_ context.Context, _ uuid.UUID, amount int64, currency, product string) error {
	f.add("paid " + product + " " + itoa(amount) + " " + currency)
	return nil
}
func (f *funnelRec) Refunded(_ context.Context, _ uuid.UUID, amount int64, currency, product string) error {
	f.add("refunded " + product + " " + itoa(amount) + " " + currency)
	return nil
}

func itoa(n int64) string { b, _ := json.Marshal(n); return string(b) }

func readFixture(name string) []byte {
	b, err := os.ReadFile("paddle/testdata/" + name)
	if err != nil {
		panic(err)
	}
	return b
}

// paid is a billing-on env with a Paddle client on the fake and a funnel recorder.
type paid struct {
	*env
	svc    *billing.Service
	paddle *fakePaddle
	funnel *funnelRec
	logs   *bytes.Buffer
}

func newPaid(t *testing.T) *paid {
	t.Helper()
	p := &paid{env: newEnv(t), paddle: &fakePaddle{}, funnel: &funnelRec{}, logs: &bytes.Buffer{}}
	srv := httptest.NewServer(p.paddle)
	t.Cleanup(srv.Close)
	cfg := paidConfig
	cfg.APIBase = srv.URL
	p.svc = billing.New(billing.Deps{Pool: p.pool, Engine: p.eng, Now: p.clk.now, Config: &cfg,
		Paddle: billing.PaddleClient(&cfg), Funnel: p.funnel, Log: slog.New(slog.NewTextHandler(p.logs, nil))})
	return p
}

// event is a fixture's event with its placeholders filled: kv overrides the defaults (a fresh event id, the clock's
// time, the fake customer, ...).
func (p *paid) event(name string, kv ...string) paddle.Event {
	p.t.Helper()
	vals := map[string]string{
		"{{EVENT_ID}}": "evt_" + uuid.NewString(), "{{OCCURRED_AT}}": p.clk.now().Format(time.RFC3339Nano),
		"{{CUSTOMER_ID}}": "ctm_fake_1", "{{TXN_ID}}": "txn_fake_1", "{{SUB_ID}}": "sub_fake_1", "{{USER_ID}}": "",
		"{{AMOUNT}}": "4900", "{{ORIGIN}}": "web", "{{PERIOD_END}}": p.clk.now().Add(30 * day).Format(time.RFC3339Nano),
		"{{CANCELED_AT}}": p.clk.now().Format(time.RFC3339Nano), "{{ADJ_ID}}": "adj_fake_1", "{{ACTION}}": "refund",
		"{{TYPE}}": "full", "{{STATUS}}": "approved", "{{EVENT_TYPE}}": "adjustment.updated",
		// Not a placeholder: the fixtures' catalog product, replaced before the placeholders.
		"LIFETIME_PRODUCT": "pro_lifetime_fake",
	}
	for i := 0; i+1 < len(kv); i += 2 {
		vals[kv[i]] = kv[i+1]
	}
	var pairs []string
	for k, v := range vals {
		if strings.HasPrefix(k, "{{") {
			pairs = append(pairs, k, v)
		}
	}
	e, err := paddle.ParseEvent([]byte(strings.NewReplacer(pairs...).Replace(strings.ReplaceAll(string(readFixture(name)), "pro_lifetime_fake", vals["LIFETIME_PRODUCT"]))))
	if err != nil {
		p.t.Fatal(err)
	}
	return e
}

func (p *paid) process(e paddle.Event) {
	p.t.Helper()
	if err := p.svc.Process(p.ctx, e); err != nil {
		p.t.Fatalf("Process(%s %s) = %v", e.Type, e.ID, err)
	}
}

func (p *paid) sold() int {
	p.t.Helper()
	o, err := p.svc.Offer(p.ctx)
	if err != nil {
		p.t.Fatal(err)
	}
	return o.Lifetime.Founders
}

// sellLifetimes records n paid Lifetime purchases of no account (sales whose accounts were deleted count too).
func (p *paid) sellLifetimes(n int) {
	p.t.Helper()
	for range n {
		if _, err := p.pool.Exec(p.ctx, `INSERT INTO billing_purchase (paddle_transaction_id, product, amount_minor, currency, origin, status)
			VALUES ($1, 'lifetime', 4900, 'USD', 'web', 'paid')`, "txn_sold_"+uuid.NewString()); err != nil {
			p.t.Fatal(err)
		}
	}
}

func TestCreateTransactionLifetimeBody(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "first@example.test")
	s, err := p.svc.Checkout(p.ctx, user, "lifetime")
	if err != nil {
		t.Fatal(err)
	}
	if s.TransactionID != "txn_01jefgt0a1b2c3d4e5f6g7h8j9" || s.ClientToken != "test_fake_client_token" || s.Environment != "sandbox" ||
		s.Email != "first@example.test" {
		t.Fatalf("session = %+v", s)
	}
	wantLifetimeBody(t, p.paddle.to(http.MethodPost, "/transactions")[0], user, "4900", "ctm_fake_1")

	// 25 sold: the second tier's price, whatever the page showed.
	p.sellLifetimes(25)
	other, _ := p.signUp(p.svc, "second@example.test")
	if _, err := p.svc.Checkout(p.ctx, other, "lifetime"); err != nil {
		t.Fatal(err)
	}
	wantLifetimeBody(t, p.paddle.to(http.MethodPost, "/transactions")[1], other, "5900", "ctm_fake_2")
	if got := p.funnel.got(); len(got) != 2 || got[0] != "checkout lifetime" || got[1] != "checkout lifetime" {
		t.Fatalf("funnel = %v", got)
	}

	// Sold out: no transaction.
	p.sellLifetimes(500 - 25)
	third, _ := p.signUp(p.svc, "third@example.test")
	if _, err := p.svc.Checkout(p.ctx, third, "lifetime"); !errors.Is(err, billing.ErrLifetimeClosed) {
		t.Fatalf("checkout when sold out = %v, want ErrLifetimeClosed", err)
	}
	if n := len(p.paddle.to(http.MethodPost, "/transactions")); n != 2 {
		t.Fatalf("transactions = %d, want 2", n)
	}
}

func wantLifetimeBody(t *testing.T, c paddleCall, user uuid.UUID, amount, customer string) {
	t.Helper()
	if c.method != http.MethodPost || c.path != "/transactions" || c.body["customer_id"] != customer {
		t.Fatalf("call = %+v, want a transaction of the account's customer", c)
	}
	items, _ := c.body["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("items = %v", c.body["items"])
	}
	item, _ := items[0].(map[string]any)
	price, _ := item["price"].(map[string]any)
	unit, _ := price["unit_price"].(map[string]any)
	limits, _ := price["quantity"].(map[string]any)
	custom, _ := c.body["custom_data"].(map[string]any)
	// The quantity limited to 1: Paddle's default (1–100) shows the overlay's stepper, two paid for one Lifetime.
	if unit["amount"] != amount || unit["currency_code"] != "USD" || price["product_id"] != "pro_lifetime_fake" ||
		price["tax_mode"] != "account_setting" || item["quantity"] != float64(1) ||
		limits["minimum"] != float64(1) || limits["maximum"] != float64(1) ||
		custom["user_id"] != user.String() || custom["product"] != "lifetime" {
		t.Fatalf("body = %v, want lifetime at %s for %s", c.body, amount, user)
	}
}

// Spec §5.1's rows for a subscription: active → its period's end, renewing; past_due → + 3 days of grace and the
// failed payment; a scheduled cancel → no renewal; canceled → the cancel's time.
func TestSubscriptionLifecycle(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "sub@example.test")
	uid := user.String()
	start := p.clk.now().Truncate(time.Microsecond)
	periodEnd := start.Add(30 * day)
	pe := periodEnd.Format(time.RFC3339Nano)

	p.process(p.event("subscription_created.json", "{{USER_ID}}", uid, "{{PERIOD_END}}", pe))
	r, _ := p.ent(user)
	if r.Plan != "pro_monthly" || !r.AccessUntil.Time.Equal(periodEnd) || !r.Renews || r.PaymentFailed {
		t.Fatalf("active: %+v", r)
	}
	p.process(p.event("transaction_completed_subscription.json", "{{USER_ID}}", uid, "{{PERIOD_END}}", pe))

	p.clk.add(31 * day)
	p.process(p.event("subscription_past_due.json", "{{USER_ID}}", uid, "{{PERIOD_END}}", pe))
	r, _ = p.ent(user)
	if r.Plan != "pro_monthly" || !r.AccessUntil.Time.Equal(periodEnd.Add(72*time.Hour)) || !r.Renews || !r.PaymentFailed {
		t.Fatalf("past_due: %+v", r)
	}

	p.clk.add(time.Hour)
	p.process(p.event("subscription_updated_cancel_scheduled.json", "{{USER_ID}}", uid, "{{PERIOD_END}}", pe))
	r, _ = p.ent(user)
	if r.Plan != "pro_monthly" || !r.AccessUntil.Time.Equal(periodEnd) || r.Renews || r.PaymentFailed {
		t.Fatalf("cancel scheduled: %+v", r)
	}

	p.clk.add(time.Hour)
	canceledAt := p.clk.now().Truncate(time.Microsecond)
	p.process(p.event("subscription_canceled.json", "{{USER_ID}}", uid, "{{CANCELED_AT}}", canceledAt.Format(time.RFC3339Nano)))
	r, _ = p.ent(user)
	if r.Plan != "pro_monthly" || !r.AccessUntil.Time.Equal(canceledAt) || r.Renews || r.PaymentFailed {
		t.Fatalf("canceled: %+v", r)
	}

	// A renewal is recorded for the funnel as one; each transaction once.
	renewal := p.event("transaction_completed_subscription.json", "{{USER_ID}}", uid, "{{TXN_ID}}", "txn_fake_2", "{{ORIGIN}}", "subscription_recurring")
	p.process(renewal)
	p.process(p.event("transaction_completed_subscription.json", "{{USER_ID}}", uid, "{{TXN_ID}}", "txn_fake_2", "{{ORIGIN}}", "subscription_recurring"))
	if got := p.funnel.got(); len(got) != 2 || got[0] != "paid pro-monthly 599 USD" || got[1] != "paid pro-monthly-renewal 599 USD" {
		t.Fatalf("funnel = %v", got)
	}
}

func TestLifetimeRefundRevokes(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "life@example.test")
	trialEnd := p.clk.now().Truncate(time.Microsecond).Add(14 * day)
	if n := p.sold(); n != 0 {
		t.Fatalf("sold = %d", n)
	}
	p.opened("txn_fake_1", user)
	p.process(p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String()))
	if r, _ := p.ent(user); r.Plan != "lifetime" || r.AccessUntil.Valid {
		t.Fatalf("after the purchase: %+v", r)
	}
	if n := p.sold(); n != 1 {
		t.Fatalf("sold after the purchase = %d, want 1", n)
	}

	// Requested, not approved yet: nothing changes.
	p.process(p.event("adjustment_refund.json", "{{EVENT_TYPE}}", "adjustment.created", "{{STATUS}}", "pending_approval"))
	if r, _ := p.ent(user); r.Plan != "lifetime" {
		t.Fatalf("pending refund: %+v", r)
	}
	// A partial refund keeps the Lifetime.
	p.process(p.event("adjustment_refund.json", "{{ADJ_ID}}", "adj_partial", "{{TYPE}}", "partial", "{{AMOUNT}}", "1000"))
	if r, _ := p.ent(user); r.Plan != "lifetime" {
		t.Fatalf("partial refund: %+v", r)
	}
	p.process(p.event("adjustment_refund.json"))
	r, _ := p.ent(user)
	wantTrial(t, r, trialEnd)
	if n := p.sold(); n != 0 {
		t.Fatalf("sold after the refund = %d, want 0 (the seat returns)", n)
	}
	// The same approval again (another event of the adjustment): no second refund for the funnel.
	p.process(p.event("adjustment_refund.json"))
	want := []string{"paid lifetime 4900 USD", "refunded lifetime 1000 USD", "refunded lifetime 4900 USD"}
	if got := p.funnel.got(); strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("funnel = %v, want %v", got, want)
	}
}

func TestLifetimeCancelsRunningSub(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "both@example.test")
	p.process(p.event("subscription_created.json", "{{USER_ID}}", user.String()))

	// The cancel fails once: the error goes back (Paddle retries the webhook), the purchase stays recorded.
	p.paddle.failCancels = 1
	p.opened("txn_fake_life", user)
	buy := p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "{{TXN_ID}}", "txn_fake_life")
	if err := p.svc.Process(p.ctx, buy); err == nil {
		t.Fatal("Process with a failing cancel = nil, want the error")
	} else if strings.Contains(err.Error(), paidConfig.APIKey) {
		t.Fatalf("error shows the key: %v", err)
	}
	if r, _ := p.ent(user); r.Plan != "lifetime" {
		t.Fatalf("after the purchase: %+v", r)
	}
	// Paddle's retry is a duplicate: it completes the cancel and records nothing twice.
	p.process(buy)
	var cancels []string
	for _, c := range p.paddle.seen() {
		if c.method == http.MethodPost && strings.HasSuffix(c.path, "/cancel") {
			cancels = append(cancels, c.path)
			if c.body["effective_from"] != "next_billing_period" {
				t.Fatalf("cancel body = %v", c.body)
			}
		}
	}
	if len(cancels) != 2 || cancels[1] != "/subscriptions/sub_fake_1/cancel" {
		t.Fatalf("cancels = %v, want the failed one and the retry", cancels)
	}
	var scheduled bool
	if err := p.pool.QueryRow(p.ctx, "SELECT scheduled_cancel FROM billing_subscription WHERE paddle_subscription_id = 'sub_fake_1'").Scan(&scheduled); err != nil || !scheduled {
		t.Fatalf("scheduled_cancel = %v, %v", scheduled, err)
	}
	// Once scheduled, later events do not cancel again.
	p.clk.add(time.Second)
	p.process(p.event("subscription_updated_cancel_scheduled.json", "{{USER_ID}}", user.String()))
	p.process(p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "{{TXN_ID}}", "txn_fake_life"))
	n := 0
	for _, c := range p.paddle.seen() {
		if strings.HasSuffix(c.path, "/cancel") {
			n++
		}
	}
	if n != 2 {
		t.Fatalf("cancels = %d, want 2", n)
	}
	if got := p.funnel.got(); len(got) != 1 || got[0] != "paid lifetime 4900 USD" {
		t.Fatalf("funnel = %v, want one payment", got)
	}
}

func TestCheckoutRefusesLifetimeAccount(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "comp@example.test")
	if err := p.svc.GrantLifetime(p.ctx, "comp@example.test"); err != nil {
		t.Fatal(err)
	}
	for _, product := range []string{"lifetime", "year-pass"} {
		if _, err := p.svc.Checkout(p.ctx, user, product); !errors.Is(err, billing.ErrHasLifetime) {
			t.Fatalf("checkout %s = %v, want ErrHasLifetime", product, err)
		}
	}
	if _, err := p.svc.Checkout(p.ctx, user, "gold"); !errors.Is(err, billing.ErrUnknownProduct) {
		t.Fatalf("checkout gold = %v, want ErrUnknownProduct", err)
	}
	if n := len(p.paddle.seen()); n != 0 {
		t.Fatalf("Paddle calls = %d, want none", n)
	}
}

func TestCheckoutRefusesSecondSubscription(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "subbed@example.test")
	p.process(p.event("subscription_created.json", "{{USER_ID}}", user.String()))
	if _, err := p.svc.Checkout(p.ctx, user, "year-pass"); !errors.Is(err, billing.ErrHasSubscription) {
		t.Fatalf("checkout year-pass = %v, want ErrHasSubscription", err)
	}
	// A Lifetime may replace it (the subscription is cancelled when the Lifetime is paid).
	if _, err := p.svc.Checkout(p.ctx, user, "lifetime"); err != nil {
		t.Fatalf("checkout lifetime = %v", err)
	}
	// Its cancel scheduled, a year pass may follow it (it starts where the paid period ends); the customer is the account's.
	p.clk.add(time.Minute)
	p.process(p.event("subscription_updated_cancel_scheduled.json", "{{USER_ID}}", user.String()))
	if _, err := p.svc.Checkout(p.ctx, user, "year-pass"); err != nil {
		t.Fatalf("checkout after the cancel = %v", err)
	}
	last := p.paddle.seen()[len(p.paddle.seen())-1]
	items, _ := last.body["items"].([]any)
	item, _ := items[0].(map[string]any)
	if last.body["customer_id"] != "ctm_fake_1" || item["price_id"] != "pri_pass_fake" {
		t.Fatalf("body = %v", last.body)
	}
}

func TestSwitchAndPortal(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "switch@example.test")
	if _, err := p.svc.Portal(p.ctx, user); !errors.Is(err, billing.ErrNoCustomer) {
		t.Fatalf("portal before any event = %v, want ErrNoCustomer", err)
	}
	if err := p.svc.Switch(p.ctx, user, "pro-yearly"); !errors.Is(err, billing.ErrNoSubscription) {
		t.Fatalf("switch without a subscription = %v, want ErrNoSubscription", err)
	}
	// The checkout binds the account's customer; the subscription follows.
	if _, err := p.svc.Checkout(p.ctx, user, "year-pass"); err != nil {
		t.Fatal(err)
	}
	p.process(p.event("subscription_created.json", "{{USER_ID}}", user.String()))
	if err := p.svc.Switch(p.ctx, user, "pro-monthly"); !errors.Is(err, billing.ErrSamePlan) {
		t.Fatalf("switch to the same plan = %v, want ErrSamePlan", err)
	}
	if err := p.svc.Switch(p.ctx, user, "lifetime"); !errors.Is(err, billing.ErrUnknownProduct) {
		t.Fatalf("switch to lifetime = %v, want ErrUnknownProduct", err)
	}
	if err := p.svc.Switch(p.ctx, user, "pro-yearly"); err != nil {
		t.Fatal(err)
	}
	u, err := p.svc.Portal(p.ctx, user)
	if err != nil || !strings.HasPrefix(u, "https://customer-portal.paddle.com/") {
		t.Fatalf("portal = %q, %v", u, err)
	}
	sw, portal := p.paddle.to(http.MethodPatch, "/subscriptions/sub_fake_1")[0], p.paddle.to(http.MethodPost, "/customers/ctm_fake_1/portal-sessions")[0]
	items, _ := sw.body["items"].([]any)
	item, _ := items[0].(map[string]any)
	if sw.method != http.MethodPatch || sw.path != "/subscriptions/sub_fake_1" || item["price_id"] != "pri_yearly_fake" ||
		sw.body["proration_billing_mode"] != "prorated_immediately" {
		t.Fatalf("switch call = %+v", sw)
	}
	subs, _ := portal.body["subscription_ids"].([]any)
	if len(subs) != 1 || subs[0] != "sub_fake_1" {
		t.Fatalf("portal call = %+v", portal)
	}
	// Paddle refuses to update a past_due subscription: the card first.
	p.clk.add(time.Minute)
	p.process(p.event("subscription_past_due.json", "{{USER_ID}}", user.String()))
	if err := p.svc.Switch(p.ctx, user, "pro-yearly"); !errors.Is(err, billing.ErrPaymentFailed) {
		t.Fatalf("switch while past_due = %v, want ErrPaymentFailed", err)
	}
}

// Settings → Plan's cancel and resume: Paddle's calls; the subscription's events bring `renews` (billing UI polish).
func TestCancelAndResume(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "cancel@example.test")
	uid := user.String()
	if err := p.svc.Cancel(p.ctx, user); !errors.Is(err, billing.ErrNoSubscription) {
		t.Fatalf("cancel without a subscription = %v, want ErrNoSubscription", err)
	}
	if err := p.svc.Resume(p.ctx, user); !errors.Is(err, billing.ErrNoSubscription) {
		t.Fatalf("resume without a subscription = %v, want ErrNoSubscription", err)
	}
	if _, err := p.svc.Checkout(p.ctx, user, "year-pass"); err != nil {
		t.Fatal(err)
	}
	periodEnd := p.clk.now().Add(30 * day).Truncate(time.Microsecond)
	pe := periodEnd.Format(time.RFC3339Nano)
	p.process(p.event("subscription_created.json", "{{USER_ID}}", uid, "{{PERIOD_END}}", pe))
	if err := p.svc.Resume(p.ctx, user); !errors.Is(err, billing.ErrNotScheduled) {
		t.Fatalf("resume of a renewing subscription = %v, want ErrNotScheduled", err)
	}

	if err := p.svc.Cancel(p.ctx, user); err != nil {
		t.Fatal(err)
	}
	c := p.paddle.to(http.MethodPost, "/subscriptions/sub_fake_1/cancel")
	if len(c) != 1 || c[0].body["effective_from"] != "next_billing_period" {
		t.Fatalf("cancel calls = %+v, want one at the period's end", c)
	}
	// Nothing changes until Paddle's event: the webhook is the one path to the entitlement.
	if r, _ := p.ent(user); !r.Renews {
		t.Fatalf("before the event: %+v, want renewing", r)
	}
	p.clk.add(time.Minute)
	p.process(p.event("subscription_updated_cancel_scheduled.json", "{{USER_ID}}", uid, "{{PERIOD_END}}", pe))
	if r, _ := p.ent(user); r.Renews || !r.AccessUntil.Time.Equal(periodEnd) {
		t.Fatalf("cancel scheduled: %+v, want access to the period's end without renewal", r)
	}
	if err := p.svc.Cancel(p.ctx, user); !errors.Is(err, billing.ErrNoSubscription) {
		t.Fatalf("a second cancel = %v, want ErrNoSubscription", err)
	}

	if err := p.svc.Resume(p.ctx, user); err != nil {
		t.Fatal(err)
	}
	r := p.paddle.to(http.MethodPatch, "/subscriptions/sub_fake_1")
	if v, ok := r[0].body["scheduled_change"]; len(r) != 1 || !ok || v != nil || len(r[0].body) != 1 {
		t.Fatalf("resume calls = %+v, want one PATCH of scheduled_change null", r)
	}
	p.clk.add(time.Minute)
	p.process(p.event("subscription_created.json", "{{USER_ID}}", uid, "{{PERIOD_END}}", pe))
	if r, _ := p.ent(user); !r.Renews {
		t.Fatalf("resumed: %+v, want renewing", r)
	}

	// Cancelled again, then a new subscription bought from the paywall: the old one keeps its paid time and shows as
	// the plan (renews false), but resuming it would bill twice.
	p.clk.add(time.Minute)
	p.process(p.event("subscription_updated_cancel_scheduled.json", "{{USER_ID}}", uid, "{{PERIOD_END}}", pe))
	p.clk.add(time.Minute)
	p.process(p.event("subscription_created.json", "{{USER_ID}}", uid, "{{SUB_ID}}", "sub_fake_2"))
	if err := p.svc.Resume(p.ctx, user); !errors.Is(err, billing.ErrHasSubscription) {
		t.Fatalf("resume beside a renewing subscription = %v, want ErrHasSubscription", err)
	}
	if n := len(p.paddle.to(http.MethodPatch, "/subscriptions/sub_fake_1")); n != 1 {
		t.Fatalf("PATCH calls = %d, want only the first resume", n)
	}

	// A Lifetime account's subscription stays cancelled: resuming it would bill a Lifetime.
	p.clk.add(time.Minute)
	p.process(p.event("subscription_updated_cancel_scheduled.json", "{{USER_ID}}", uid, "{{PERIOD_END}}", pe))
	if err := p.svc.GrantLifetime(p.ctx, "cancel@example.test"); err != nil {
		t.Fatal(err)
	}
	if err := p.svc.Resume(p.ctx, user); !errors.Is(err, billing.ErrHasLifetime) {
		t.Fatalf("resume on a Lifetime account = %v, want ErrHasLifetime", err)
	}
}

// The offer reads the count at most once a minute.
func TestOfferCached(t *testing.T) {
	p := newPaid(t)
	if n := p.sold(); n != 0 {
		t.Fatalf("sold = %d", n)
	}
	p.sellLifetimes(3)
	if n := p.sold(); n != 0 {
		t.Fatalf("sold within the minute = %d, want the cached 0", n)
	}
	p.clk.add(61 * time.Second)
	o, err := p.svc.Offer(p.ctx)
	if err != nil {
		t.Fatal(err)
	}
	if o.Lifetime.Founders != 3 || o.Lifetime.Price != 49 || o.Lifetime.Left != 22 || o.ProMonthly != 5.99 || o.ProYearly != 48 || o.Currency != "USD" {
		t.Fatalf("offer = %+v", o)
	}
}

// The catalog's ids alone say what was bought: custom_data, which a client-side Paddle.js checkout may set to
// anything, never does.
func TestUnknownPriceGrantsNothing(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "forged@example.test")
	p.process(p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "LIFETIME_PRODUCT", "pro_other_fake",
		"{{EVENT_ID}}", "evt_forged"))
	if r, _ := p.ent(user); r.Plan != "trial" {
		t.Fatalf("plan = %s, want the trial still", r.Plan)
	}
	if n := p.count("SELECT count(*) FROM billing_purchase"); n != 0 {
		t.Fatalf("purchases = %d, want none", n)
	}
	if n := p.count("SELECT count(*) FROM billing_event WHERE event_id = 'evt_forged' AND error = 'unknown product'"); n != 1 {
		t.Fatalf("stored = %d, want the event with its reason", n)
	}
	if !strings.Contains(p.logs.String(), "level=ERROR") || !strings.Contains(p.logs.String(), "evt_forged") {
		t.Fatalf("logs = %s", p.logs.String())
	}
	// A subscription of another price with custom_data saying Pro: no subscription.
	raw := strings.ReplaceAll(string(readFixture("subscription_created.json")), "pri_monthly_fake", "pri_other_fake")
	raw = strings.NewReplacer("{{EVENT_ID}}", "evt_forged_sub", "{{OCCURRED_AT}}", p.clk.now().Format(time.RFC3339Nano),
		"{{CUSTOMER_ID}}", "ctm_x", "{{SUB_ID}}", "sub_forged", "{{TXN_ID}}", "txn_x", "{{USER_ID}}", user.String(),
		"{{PERIOD_END}}", p.clk.now().Add(30*day).Format(time.RFC3339Nano)).Replace(raw)
	e, err := paddle.ParseEvent([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	p.process(e)
	if n := p.count("SELECT count(*) FROM billing_subscription"); n != 0 {
		t.Fatalf("subscriptions = %d, want none", n)
	}
}

// The checkout passes the account's Paddle customer, found or created by the account's own address and remembered.
func TestCheckoutBindsCustomer(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "new@example.test")
	if _, err := p.svc.Checkout(p.ctx, user, "year-pass"); err != nil {
		t.Fatal(err)
	}
	if n := len(p.paddle.to(http.MethodGet, "/customers")); n != 1 {
		t.Fatalf("lookups = %d, want 1", n)
	}
	created := p.paddle.to(http.MethodPost, "/customers")
	if len(created) != 1 || created[0].body["email"] != "new@example.test" {
		t.Fatalf("created = %+v", created)
	}
	if tx := p.paddle.to(http.MethodPost, "/transactions"); tx[0].body["customer_id"] != "ctm_fake_1" {
		t.Fatalf("transaction = %v", tx[0].body)
	}
	if a, _ := p.account(user); a.PaddleCustomerID.String != "ctm_fake_1" {
		t.Fatalf("customer = %+v, want remembered", a.PaddleCustomerID)
	}
	// The next checkout uses the remembered customer: no lookup.
	if _, err := p.svc.Checkout(p.ctx, user, "year-pass"); err != nil {
		t.Fatal(err)
	}
	if n := len(p.paddle.to(http.MethodGet, "/customers")); n != 1 {
		t.Fatalf("lookups = %d, want still 1", n)
	}

	// An address Paddle knows: its customer, nothing created.
	p.paddle.customers = map[string]string{"old@example.test": "ctm_existing"}
	old, _ := p.signUp(p.svc, "old@example.test")
	if _, err := p.svc.Checkout(p.ctx, old, "lifetime"); err != nil {
		t.Fatal(err)
	}
	tx := p.paddle.to(http.MethodPost, "/transactions")
	if tx[len(tx)-1].body["customer_id"] != "ctm_existing" || len(p.paddle.to(http.MethodPost, "/customers")) != 1 {
		t.Fatalf("transaction = %v", tx[len(tx)-1].body)
	}
	if a, _ := p.account(old); a.PaddleCustomerID.String != "ctm_existing" {
		t.Fatalf("customer = %+v", a.PaddleCustomerID)
	}
}

// A webhook never binds a customer: one typed into Paddle's checkout (another person's address) must not open that
// person's portal.
func TestWebhookDoesNotRebindCustomer(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "bound@example.test")
	if _, err := p.svc.Checkout(p.ctx, user, "year-pass"); err != nil {
		t.Fatal(err)
	}
	p.process(p.event("subscription_created.json", "{{USER_ID}}", user.String(), "{{CUSTOMER_ID}}", "ctm_victim"))
	if a, _ := p.account(user); a.PaddleCustomerID.String != "ctm_fake_1" {
		t.Fatalf("customer = %+v, want ctm_fake_1 kept", a.PaddleCustomerID)
	}
	other, _ := p.signUp(p.svc, "unbound@example.test")
	p.opened("txn_2", other)
	p.process(p.event("transaction_completed_lifetime.json", "{{USER_ID}}", other.String(), "{{CUSTOMER_ID}}", "ctm_victim2", "{{TXN_ID}}", "txn_2"))
	if a, _ := p.account(other); a.PaddleCustomerID.Valid {
		t.Fatalf("customer = %+v, want none bound by a webhook", a.PaddleCustomerID)
	}
	if _, err := p.svc.Portal(p.ctx, other); !errors.Is(err, billing.ErrNoCustomer) {
		t.Fatalf("portal = %v, want ErrNoCustomer", err)
	}
}

// Paddle does not deliver in order: a full refund stored before its transaction.completed leaves the purchase
// recorded refunded, granting nothing and taking no seat.
func TestRefundBeforePurchase(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "early@example.test")
	p.process(p.event("adjustment_refund.json", "{{TXN_ID}}", "txn_early", "{{CUSTOMER_ID}}", "ctm_unknown"))
	p.clk.add(time.Second)
	p.opened("txn_early", user)
	p.process(p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "{{TXN_ID}}", "txn_early"))
	if r, _ := p.ent(user); r.Plan != "trial" {
		t.Fatalf("plan = %s, want the trial", r.Plan)
	}
	if n := p.count("SELECT count(*) FROM billing_purchase WHERE paddle_transaction_id = 'txn_early' AND status = 'refunded'"); n != 1 {
		t.Fatalf("refunded purchases = %d, want 1", n)
	}
	if n := p.sold(); n != 0 {
		t.Fatalf("sold = %d, want 0", n)
	}
	// A partial refund first does not stop the grant.
	p.process(p.event("adjustment_refund.json", "{{TXN_ID}}", "txn_partial", "{{ADJ_ID}}", "adj_p", "{{TYPE}}", "partial", "{{AMOUNT}}", "100"))
	p.opened("txn_partial", user)
	p.process(p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "{{TXN_ID}}", "txn_partial"))
	if r, _ := p.ent(user); r.Plan != "lifetime" {
		t.Fatalf("plan = %s, want lifetime", r.Plan)
	}
}

// Paddle refusing the cancel (a 4xx) will refuse a retry too: logged as an error and acknowledged.
func TestLifetimeCancelRefusedIsAcked(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "refused@example.test")
	p.process(p.event("subscription_created.json", "{{USER_ID}}", user.String()))
	p.paddle.failCancels, p.paddle.cancelStatus = 1, http.StatusBadRequest
	p.opened("txn_fake_1", user)
	p.process(p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String()))
	if r, _ := p.ent(user); r.Plan != "lifetime" {
		t.Fatalf("plan = %s", r.Plan)
	}
	if !strings.Contains(p.logs.String(), "level=ERROR") || !strings.Contains(p.logs.String(), "sub_fake_1") {
		t.Fatalf("logs = %s, want the refused cancel as an error", p.logs.String())
	}
}

// A comped Lifetime (the owner's grant) leaves a running subscription alone; only a paid one cancels it.
func TestCompDoesNotCancelSub(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "comped@example.test")
	p.process(p.event("subscription_created.json", "{{USER_ID}}", user.String()))
	if err := p.svc.GrantLifetime(p.ctx, "comped@example.test"); err != nil {
		t.Fatal(err)
	}
	p.clk.add(time.Minute)
	p.process(p.event("subscription_past_due.json", "{{USER_ID}}", user.String()))
	for _, c := range p.paddle.seen() {
		if strings.HasSuffix(c.path, "/cancel") {
			t.Fatalf("cancel called: %+v", c)
		}
	}
}

func (p *paid) count(sql string) int {
	p.t.Helper()
	var n int
	if err := p.pool.QueryRow(p.ctx, sql).Scan(&n); err != nil {
		p.t.Fatal(err)
	}
	return n
}

// A rate limit (429) on the Lifetime's subscription cancel is transient: returned, so Paddle's redelivery retries it.
func TestLifetimeCancelRateLimitedRetries(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "limited@example.test")
	p.process(p.event("subscription_created.json", "{{USER_ID}}", user.String()))
	p.paddle.failCancels, p.paddle.cancelStatus = 1, http.StatusTooManyRequests
	p.opened("txn_fake_1", user)
	buy := p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String())
	if err := p.svc.Process(p.ctx, buy); err == nil {
		t.Fatal("Process with a rate-limited cancel = nil, want the error for a retry")
	}
	p.process(buy)
	if n := len(p.paddle.to(http.MethodPost, "/subscriptions/sub_fake_1/cancel")); n != 2 {
		t.Fatalf("cancels = %d, want the limited one and the retry", n)
	}
}

// An archived Paddle customer of the address is unarchived and reused.
func TestCheckoutReusesArchivedCustomer(t *testing.T) {
	p := newPaid(t)
	p.paddle.customers = map[string]string{"back@example.test": "ctm_archived"}
	p.paddle.archived = map[string]bool{"ctm_archived": true}
	user, _ := p.signUp(p.svc, "back@example.test")
	if _, err := p.svc.Checkout(p.ctx, user, "year-pass"); err != nil {
		t.Fatal(err)
	}
	if n := len(p.paddle.to(http.MethodPatch, "/customers/ctm_archived")); n != 1 || len(p.paddle.to(http.MethodPost, "/customers")) != 0 {
		t.Fatalf("calls = %+v, want one unarchive and no creation", p.paddle.seen())
	}
	if a, _ := p.account(user); a.PaddleCustomerID.String != "ctm_archived" {
		t.Fatalf("customer = %+v", a.PaddleCustomerID)
	}
}

// A Paddle customer already bound to another of our accounts is the support's to sort out: ErrCustomerTaken, an
// error in the log with the account, no transaction.
func TestCheckoutCustomerTaken(t *testing.T) {
	p := newPaid(t)
	first, _ := p.signUp(p.svc, "first@example.test")
	if _, err := p.svc.Checkout(p.ctx, first, "year-pass"); err != nil {
		t.Fatal(err)
	}
	p.paddle.customers["second@example.test"] = "ctm_fake_1" // as if the address had moved between accounts
	second, _ := p.signUp(p.svc, "second@example.test")
	if _, err := p.svc.Checkout(p.ctx, second, "year-pass"); !errors.Is(err, billing.ErrCustomerTaken) {
		t.Fatalf("checkout = %v, want ErrCustomerTaken", err)
	}
	if n := len(p.paddle.to(http.MethodPost, "/transactions")); n != 1 {
		t.Fatalf("transactions = %d, want only the first account's", n)
	}
	if logs := p.logs.String(); !strings.Contains(logs, "level=ERROR") || !strings.Contains(logs, second.String()) {
		t.Fatalf("logs = %s, want an error naming the account", logs)
	}
}

// opened records txn as a Lifetime transaction this server opened for user (what Checkout does).
func (p *paid) opened(txn string, user uuid.UUID) {
	p.t.Helper()
	if _, err := p.pool.Exec(p.ctx, `INSERT INTO billing_lifetime_checkout (paddle_transaction_id, user_id, amount_minor, created_at)
		VALUES ($1, $2, 4900, now())`, txn, user); err != nil {
		p.t.Fatal(err)
	}
}

// Only a Lifetime transaction the server opened grants the Lifetime: Paddle.js opened by hand on any catalog price of
// the Lifetime product with the account's client token (a $49-forever route), or a transaction the server opened for
// another account, is stored, acknowledged, logged at Error and grants nothing.
func TestLifetimeOnlyFromServerOpenedTransaction(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "life@example.test")
	other, _ := p.signUp(p.svc, "other@example.test")

	p.process(p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "{{TXN_ID}}", "txn_catalog"))
	p.opened("txn_others", other)
	p.process(p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "{{TXN_ID}}", "txn_others"))
	if r, _ := p.ent(user); r.Plan != "trial" {
		t.Fatalf("plan = %q, want trial: a transaction the server did not open for the account granted it", r.Plan)
	}
	if n := p.sold(); n != 0 {
		t.Fatalf("sold = %d, want 0", n)
	}
	if n := p.count(`SELECT count(*) FROM billing_event WHERE type = 'transaction.completed' AND error = 'lifetime transaction not opened by the server'`); n != 2 {
		t.Fatalf("stored with the reason: %d, want 2", n)
	}
	if n := p.count(`SELECT count(*) FROM billing_purchase`); n != 0 {
		t.Fatalf("purchases = %d, want 0", n)
	}
	if !strings.Contains(p.logs.String(), "level=ERROR") || !strings.Contains(p.logs.String(), "lifetime transaction not opened by the server") {
		t.Fatalf("no error logged: %s", p.logs.String())
	}
	if got := p.funnel.got(); len(got) != 0 {
		t.Fatalf("funnel = %v, want nothing", got)
	}

	// The one the server opened for the account grants it.
	s, err := p.svc.Checkout(p.ctx, user, "lifetime")
	if err != nil {
		t.Fatal(err)
	}
	var amount int64
	var owner uuid.UUID
	if err := p.pool.QueryRow(p.ctx, `SELECT user_id, amount_minor FROM billing_lifetime_checkout WHERE paddle_transaction_id = $1`,
		s.TransactionID).Scan(&owner, &amount); err != nil || owner != user || amount != 4900 {
		t.Fatalf("recorded checkout: %v %d %v", owner, amount, err)
	}
	p.process(p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "{{TXN_ID}}", s.TransactionID))
	if r, _ := p.ent(user); r.Plan != "lifetime" {
		t.Fatalf("plan = %q, want lifetime", r.Plan)
	}
}

// withQuantity is e with its item's quantity set to n (the fixtures' item line is `"quantity": 1,`; the price's
// quantity limits are an object).
func withQuantity(t *testing.T, e paddle.Event, n int) paddle.Event {
	t.Helper()
	raw := string(e.Data)
	if strings.Count(raw, `"quantity": 1,`) != 1 {
		t.Fatalf("fixture %s has no single item quantity line", e.Type)
	}
	e.Data = json.RawMessage(strings.Replace(raw, `"quantity": 1,`, `"quantity": `+strconv.Itoa(n)+`,`, 1))
	return e
}

// A transaction.completed of more than one unit of its product (a catalog price whose limits allow the overlay's
// stepper) grants one entitlement, records one purchase and logs a warning once; the funnel hears the amount paid.
// Units of another item never warn.
func TestQuantityAboveOneGrantsOnce(t *testing.T) {
	p := newPaid(t)
	user, _ := p.signUp(p.svc, "two@example.test")
	p.opened("txn_two", user)
	buy := withQuantity(t, p.event("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "{{TXN_ID}}", "txn_two",
		"{{AMOUNT}}", "9800"), 2)
	p.process(buy)
	p.process(buy) // Paddle's redelivery
	if r, _ := p.ent(user); r.Plan != "lifetime" {
		t.Fatalf("plan = %q, want lifetime", r.Plan)
	}
	if n := p.count(`SELECT count(*) FROM billing_purchase`); n != 1 {
		t.Fatalf("purchases = %d, want 1", n)
	}
	if n := p.sold(); n != 1 {
		t.Fatalf("sold = %d, want 1 seat", n)
	}

	sub, _ := p.signUp(p.svc, "subtwo@example.test")
	p.process(p.event("subscription_created.json", "{{USER_ID}}", sub.String()))
	p.process(withQuantity(t, p.event("transaction_completed_subscription.json", "{{USER_ID}}", sub.String(), "{{TXN_ID}}", "txn_sub_two"), 3))
	if r, _ := p.ent(sub); r.Plan != "pro_monthly" {
		t.Fatalf("plan = %q, want pro_monthly", r.Plan)
	}
	if n := p.count(`SELECT count(*) FROM billing_purchase WHERE paddle_transaction_id = 'txn_sub_two'`); n != 1 {
		t.Fatalf("subscription purchases = %d, want 1", n)
	}

	// Another line of several units beside the Lifetime's single one: the product's own item decides, no warning.
	extra, _ := p.signUp(p.svc, "extra@example.test")
	p.opened("txn_extra", extra)
	withExtra := p.event("transaction_completed_lifetime.json", "{{USER_ID}}", extra.String(), "{{TXN_ID}}", "txn_extra")
	withExtra.Data = json.RawMessage(strings.Replace(string(withExtra.Data), `"items": [`,
		`"items": [{"price": {"id": "pri_other_fake", "product_id": "pro_other_fake"}, "quantity": 5, "proration": null},`, 1))
	p.process(withExtra)
	if r, _ := p.ent(extra); r.Plan != "lifetime" {
		t.Fatalf("plan with an extra item = %q, want lifetime", r.Plan)
	}

	logs := p.logs.String()
	if n := strings.Count(logs, "more than one unit"); n != 2 {
		t.Fatalf("warnings = %d, want one per transaction: %s", n, logs)
	}
	if !strings.Contains(logs, "level=WARN") || !strings.Contains(logs, "quantity=2") || !strings.Contains(logs, "quantity=3") {
		t.Fatalf("no warning with the quantity: %s", logs)
	}
	if got := p.funnel.got(); len(got) != 3 || got[0] != "paid lifetime 9800 USD" {
		t.Fatalf("funnel = %v", got)
	}
}

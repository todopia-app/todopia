//go:build integration

package billingapi_test

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/api/billingapi"
	"todopia/server/internal/api/router"
	"todopia/server/internal/billing"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/site"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

const (
	origin = "https://app.example"
	secret = "pdl_ntfset_fake_secret_for_tests"
)

var t0 = time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)

type logBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *logBuf) Write(p []byte) (int, error) { l.mu.Lock(); defer l.mu.Unlock(); return l.b.Write(p) }
func (l *logBuf) String() string              { l.mu.Lock(); defer l.mu.Unlock(); return l.b.String() }

// funnel counts the funnel's payments and refunds.
type funnel struct {
	mu             sync.Mutex
	paid, refunded int
}

func (*funnel) Checkout(context.Context, uuid.UUID, string) error { return nil }
func (f *funnel) Paid(context.Context, uuid.UUID, int64, string, string) error {
	f.mu.Lock()
	f.paid++
	f.mu.Unlock()
	return nil
}
func (f *funnel) Refunded(context.Context, uuid.UUID, int64, string, string) error {
	f.mu.Lock()
	f.refunded++
	f.mu.Unlock()
	return nil
}

type env struct {
	t        *testing.T
	funnel   *funnel
	ctx      context.Context
	pool     *pgxpool.Pool
	qs       *q.Queries
	eng      *engine.Engine
	svc      *billing.Service
	sessions *session.Store
	logs     *logBuf
	h        http.Handler
	first    http.Handler // the tree of a site that sells before there is an account
	second   http.Handler // the same, its till being Dodo (ADR 0113)
	now      time.Time
}

func newEnv(t *testing.T) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	e := &env{t: t, ctx: context.Background(), pool: pool, qs: q.New(pool), logs: &logBuf{}, now: t0, funnel: &funnel{}}
	clock := func() time.Time { return e.now }
	e.eng = engine.New(pool, entity.Default(entity.Options{}), nil, clock)
	var txns atomic.Int64 // transactions created: the first has the fixture's id, later ones a suffix (Paddle never repeats)
	paddleSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/transactions":
			w.WriteHeader(http.StatusCreated)
			body := fixture(t, "transaction_create_response.json")
			if n := txns.Add(1); n > 1 {
				body = bytes.Replace(body, []byte(`"txn_01jefgt0a1b2c3d4e5f6g7h8j9"`), []byte(fmt.Sprintf(`"txn_01jefgt0a1b2c3d4e5f6g7h8j9_%d"`, n)), 1)
			}
			_, _ = w.Write(body)
			return
		case r.Method == http.MethodGet && r.URL.Path == "/customers":
			_, _ = w.Write([]byte(`{"data":[],"meta":{"request_id":"r"}}`))
			return
		case r.Method == http.MethodPost && r.URL.Path == "/customers":
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"data":{"id":"ctm_fake_1"},"meta":{"request_id":"r"}}`))
			return
		case r.Method == http.MethodPost && r.URL.Path == "/customers/ctm_fake_1/portal-sessions":
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write(fixture(t, "portal_session_response.json"))
			return
		}
		_, _ = w.Write([]byte(`{"data":{},"meta":{"request_id":"r"}}`))
	}))
	t.Cleanup(paddleSrv.Close)
	cfg := &config.Billing{Env: "sandbox", APIKey: "pdl_sdbx_apikey_fake", WebhookSecret: secret, ClientToken: "test_fake_client_token",
		PriceMonthly: "pri_monthly_fake", PriceYearly: "pri_yearly_fake", PriceYearPass: "pri_pass_fake", LifetimeProduct: "pro_lifetime_fake", PriceChill: "pri_chill_fake", TrialDays: 14,
		APIBase: paddleSrv.URL}
	log := slog.New(slog.NewTextHandler(e.logs, nil))
	e.svc = billing.New(billing.Deps{Pool: pool, Engine: e.eng, Config: cfg, Now: clock, Log: log, Paddle: billing.PaddleClient(cfg), Funnel: e.funnel})
	e.sessions = session.NewStore(pool, clock)
	e.h = router.New(router.Deps{Sessions: e.sessions, Billing: &billingapi.Deps{Billing: e.svc, WebhookSecret: secret,
		PublicOrigin: origin, Log: log, Now: clock}})
	e.first = router.New(router.Deps{Sessions: e.sessions, Billing: &billingapi.Deps{Billing: e.svc, WebhookSecret: secret,
		PublicOrigin: chillOrigin, PayFirst: true, Secure: true, Log: log, Now: clock}})
	var sessions atomic.Int64
	dodoSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/checkouts" {
			_, _ = fmt.Fprintf(w, `{"session_id":"cks_%[1]d","checkout_url":"https://test.checkout.example/session/cks_%[1]d"}`, sessions.Add(1))
			return
		}
		w.WriteHeader(http.StatusInternalServerError)
	}))
	t.Cleanup(dodoSrv.Close)
	cfg.Dodo = &config.Dodo{Mode: "test", APIKey: "dodo_test_fake", WebhookSecret: dodoSecret, ProductChill: "pdt_chill", ProductYear: "pdt_year", ProductFull: "pdt_full", APIBase: dodoSrv.URL}
	second := billing.New(billing.Deps{Pool: pool, Engine: e.eng, Config: cfg, Now: clock, Log: log, Paddle: billing.PaddleClient(cfg), Dodo: billing.DodoClient(cfg.Dodo), Funnel: e.funnel})
	e.second = router.New(router.Deps{Sessions: e.sessions, Billing: &billingapi.Deps{Billing: second, WebhookSecret: secret,
		PublicOrigin: chillOrigin, Till: site.Dodo, DodoWebhook: true, PayFirst: true, Secure: true, Log: log, Now: clock}})
	return e
}

// dodoSecret is obviously fake.
const dodoSecret = "whsec_YWFhYWFhYWFh"

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func fixture(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile("../../billing/paddle/testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// newUser is an account on a trial with a session.
func (e *env) newUser() (uuid.UUID, string) {
	e.t.Helper()
	user := uuid.New()
	if _, err := e.qs.CreateUser(e.ctx, q.CreateUserParams{ID: pgu(user), Email: user.String() + "@example.test"}); err != nil {
		e.t.Fatal(err)
	}
	if _, err := e.eng.CreatePersonalWorkspace(e.ctx, user); err != nil {
		e.t.Fatal(err)
	}
	if err := e.svc.Recompute(e.ctx, user); err != nil {
		e.t.Fatal(err)
	}
	tok, err := e.sessions.Create(e.ctx, user)
	if err != nil {
		e.t.Fatal(err)
	}
	return user, tok
}

// body is a fixture with its placeholders filled (kv overrides the defaults).
func (e *env) body(name string, kv ...string) []byte {
	e.t.Helper()
	vals := map[string]string{
		"{{EVENT_ID}}": "evt_" + uuid.NewString(), "{{OCCURRED_AT}}": e.now.Format(time.RFC3339Nano),
		"{{CUSTOMER_ID}}": "ctm_fake_1", "{{TXN_ID}}": "txn_fake_1", "{{SUB_ID}}": "sub_fake_1", "{{USER_ID}}": "",
		"{{AMOUNT}}": "4900", "{{PERIOD_END}}": e.now.Add(30 * 24 * time.Hour).Format(time.RFC3339Nano),
		"{{CANCELED_AT}}": e.now.Format(time.RFC3339Nano), "{{ADJ_ID}}": "adj_fake_1", "{{ACTION}}": "refund",
		"{{TYPE}}": "full", "{{STATUS}}": "approved", "{{EVENT_TYPE}}": "adjustment.updated",
	}
	for i := 0; i+1 < len(kv); i += 2 {
		vals[kv[i]] = kv[i+1]
	}
	var pairs []string
	for k, v := range vals {
		pairs = append(pairs, k, v)
	}
	return []byte(strings.NewReplacer(pairs...).Replace(string(fixture(e.t, name))))
}

func signature(ts time.Time, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(ts.Unix(), 10) + ":"))
	mac.Write(body)
	return "ts=" + strconv.FormatInt(ts.Unix(), 10) + ";h1=" + hex.EncodeToString(mac.Sum(nil))
}

// webhook posts body as Paddle does, signed now.
func (e *env) webhook(body []byte) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.webhookSigned(body, signature(e.now, body))
}

func (e *env) webhookSigned(body []byte, sig string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, http.MethodPost, "/api/billing/paddle/webhook", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Paddle-Signature", sig)
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

func (e *env) do(method, path, body, tok, org string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, method, path, strings.NewReader(body))
	if org != "" {
		req.Header.Set("Origin", org)
	}
	if tok != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: tok})
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

func (e *env) plan(user uuid.UUID) string {
	e.t.Helper()
	r, err := e.qs.GetEntitlement(e.ctx, pgu(user))
	if err != nil {
		e.t.Fatal(err)
	}
	return r.Plan
}

func (e *env) count(sql string, args ...any) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, sql, args...).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func wantStatus(t *testing.T, rec *httptest.ResponseRecorder, status int, body string) {
	t.Helper()
	if rec.Code != status || (body != "" && strings.TrimSpace(rec.Body.String()) != body) {
		t.Fatalf("answer = %d %s, want %d %s", rec.Code, rec.Body.String(), status, body)
	}
}

// opened records txn as a Lifetime transaction the server opened for user (what the checkout does): only those grant.
func (e *env) opened(txn string, user uuid.UUID) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO billing_lifetime_checkout (paddle_transaction_id, user_id, amount_minor, created_at)
		VALUES ($1, $2, 4900, now())`, txn, user); err != nil {
		e.t.Fatal(err)
	}
}

func TestWebhookLifetimeGrants(t *testing.T) {
	e := newEnv(t)
	user, _ := e.newUser()
	if e.plan(user) != "trial" {
		t.Fatalf("plan = %s", e.plan(user))
	}
	e.opened("txn_fake_1", user)
	wantStatus(t, e.webhook(e.body("transaction_completed_lifetime.json", "{{USER_ID}}", user.String())), http.StatusOK, "")
	if p := e.plan(user); p != "lifetime" {
		t.Fatalf("plan = %s, want lifetime", p)
	}
	rec := e.do(http.MethodGet, "/api/billing/offer", "", "", "")
	wantStatus(t, rec, http.StatusOK, `{"lifetime":{"open":true,"price":49,"next":59,"left":24,"founders":1},"pass":{"usd":29},"pro":{"monthly":5.99,"yearly":48},"chill":{"usd":9.99},"currency":"USD"}`)
	if cc := rec.Header().Get("Cache-Control"); cc != "public, max-age=60" {
		t.Fatalf("offer Cache-Control = %q", cc)
	}
}

func TestWebhookDuplicateEvent(t *testing.T) {
	e := newEnv(t)
	user, _ := e.newUser()
	e.opened("txn_fake_1", user)
	body := e.body("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "{{EVENT_ID}}", "evt_dup")
	wantStatus(t, e.webhook(body), http.StatusOK, "")
	e.now = e.now.Add(time.Minute) // Paddle's retry: a new signature, the same event
	wantStatus(t, e.webhook(body), http.StatusOK, "")
	if n := e.count("SELECT count(*) FROM billing_event WHERE event_id = 'evt_dup'"); n != 1 {
		t.Fatalf("events = %d, want 1", n)
	}
	if n := e.count("SELECT count(*) FROM billing_purchase"); n != 1 {
		t.Fatalf("purchases = %d, want 1", n)
	}
	// The entitlement's CREATE (the trial) and one UPDATE (the lifetime): the redelivery wrote no change.
	if n := e.count("SELECT count(*) FROM changes WHERE entity_id = $1 AND entity = $2", user, int(pb.EntityKind_ENTITY_KIND_ENTITLEMENT)); n != 2 {
		t.Fatalf("entitlement changes = %d, want 2", n)
	}
	// A redelivered refund is not a second refund.
	refund := e.body("adjustment_refund.json", "{{EVENT_ID}}", "evt_dup_refund")
	wantStatus(t, e.webhook(refund), http.StatusOK, "")
	wantStatus(t, e.webhook(refund), http.StatusOK, "")
	if e.funnel.paid != 1 || e.funnel.refunded != 1 {
		t.Fatalf("funnel: paid %d, refunded %d; want 1 and 1", e.funnel.paid, e.funnel.refunded)
	}
}

// An event older than the one that last wrote a subscription changes nothing (Paddle does not deliver in order).
func TestWebhookOlderEventIgnored(t *testing.T) {
	e := newEnv(t)
	user, _ := e.newUser()
	uid := user.String()
	canceledAt := t0.Add(time.Hour)
	e.now = t0.Add(2 * time.Hour)
	wantStatus(t, e.webhook(e.body("subscription_canceled.json", "{{USER_ID}}", uid,
		"{{OCCURRED_AT}}", canceledAt.Format(time.RFC3339Nano), "{{CANCELED_AT}}", canceledAt.Format(time.RFC3339Nano))), http.StatusOK, "")
	wantStatus(t, e.webhook(e.body("subscription_created.json", "{{USER_ID}}", uid,
		"{{OCCURRED_AT}}", t0.Format(time.RFC3339Nano))), http.StatusOK, "")
	var status string
	if err := e.pool.QueryRow(e.ctx, "SELECT status FROM billing_subscription WHERE paddle_subscription_id = 'sub_fake_1'").Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != "canceled" {
		t.Fatalf("status = %s, want canceled (the older created event ignored)", status)
	}
	r, err := e.qs.GetEntitlement(e.ctx, pgu(user))
	if err != nil {
		t.Fatal(err)
	}
	// The trial (14 days) outlasts the canceled subscription.
	if r.Plan != "trial" || r.Renews {
		t.Fatalf("entitlement = %+v", r)
	}
	if n := e.count("SELECT count(*) FROM billing_event"); n != 2 {
		t.Fatalf("events = %d, want both stored", n)
	}
}

func TestWebhookUnknownAccountAcked(t *testing.T) {
	e := newEnv(t)
	wantStatus(t, e.webhook(e.body("transaction_completed_lifetime.json", "{{USER_ID}}", uuid.NewString(),
		"{{CUSTOMER_ID}}", "ctm_nobody", "{{EVENT_ID}}", "evt_nobody")), http.StatusOK, "")
	var note pgtype.Text
	if err := e.pool.QueryRow(e.ctx, "SELECT error FROM billing_event WHERE event_id = 'evt_nobody'").Scan(&note); err != nil {
		t.Fatal(err)
	}
	if note.String != "no known account" {
		t.Fatalf("stored error = %+v", note)
	}
	if n := e.count("SELECT count(*) FROM billing_purchase"); n != 0 {
		t.Fatalf("purchases = %d, want none", n)
	}
	if logs := e.logs.String(); !strings.Contains(logs, "level=ERROR") || !strings.Contains(logs, "evt_nobody") {
		t.Fatalf("logs = %s, want an error naming the event", logs)
	}
	// An event of a type billing ignores is stored, quietly.
	wantStatus(t, e.webhook([]byte(`{"event_id":"evt_ignored","event_type":"customer.updated","occurred_at":"2026-12-04T10:00:00Z","data":{"id":"ctm_x"}}`)), http.StatusOK, "")
	if n := e.count("SELECT count(*) FROM billing_event WHERE event_id = 'evt_ignored' AND error IS NULL"); n != 1 {
		t.Fatalf("ignored event stored = %d, want 1", n)
	}
}

func TestWebhookRefusesBadSignatures(t *testing.T) {
	e := newEnv(t)
	user, _ := e.newUser()
	body := e.body("transaction_completed_lifetime.json", "{{USER_ID}}", user.String())
	for name, sig := range map[string]string{
		"none":     "",
		"tampered": signature(e.now, append([]byte(" "), body...)),
		"stale":    signature(e.now.Add(-6*time.Minute), body),
		"garbage":  "ts=x;h1=y",
	} {
		rec := e.webhookSigned(body, sig)
		if rec.Code != http.StatusUnauthorized || strings.TrimSpace(rec.Body.String()) != `{"error":"bad_signature"}` {
			t.Fatalf("%s: answer = %d %s", name, rec.Code, rec.Body.String())
		}
	}
	if n := e.count("SELECT count(*) FROM billing_event"); n != 0 {
		t.Fatalf("events = %d, want none", n)
	}
	if strings.Contains(e.logs.String(), secret) {
		t.Fatal("the log shows the webhook secret")
	}
	// Signed but not an event: 400.
	junk := []byte(`{"hello":"world"}`)
	wantStatus(t, e.webhook(junk), http.StatusBadRequest, `{"error":"bad_event"}`)
}

func TestCheckoutRoutes(t *testing.T) {
	e := newEnv(t)
	user, tok := e.newUser()

	// Before the first checkout the account has no Paddle customer.
	wantStatus(t, e.do(http.MethodPost, "/api/billing/portal", ``, tok, origin), http.StatusConflict, `{"error":"no_customer"}`)
	// Pro is no longer sold (ADR 0088): an old cached client's request is refused, never turned into the year pass.
	wantStatus(t, e.do(http.MethodPost, "/api/billing/checkout", `{"product":"pro-yearly"}`, tok, origin), http.StatusConflict, `{"error":"plan_retired"}`)
	wantStatus(t, e.do(http.MethodPost, "/api/billing/checkout", `{"product":"pro-monthly"}`, tok, origin), http.StatusConflict, `{"error":"plan_retired"}`)
	rec := e.do(http.MethodPost, "/api/billing/checkout", `{"product":"year-pass"}`, tok, origin)
	wantStatus(t, rec, http.StatusOK, `{"transaction_id":"txn_01jefgt0a1b2c3d4e5f6g7h8j9","client_token":"test_fake_client_token","environment":"sandbox","email":"`+user.String()+`@example.test"}`)
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("Cache-Control = %q", cc)
	}
	wantStatus(t, e.do(http.MethodPost, "/api/billing/checkout", `{"product":"gold"}`, tok, origin), http.StatusBadRequest, `{"error":"bad_product"}`)
	wantStatus(t, e.do(http.MethodPost, "/api/billing/checkout", `nope`, tok, origin), http.StatusBadRequest, `{"error":"bad_request"}`)
	wantStatus(t, e.do(http.MethodPost, "/api/billing/checkout", `{"product":"year-pass"}`, "", origin), http.StatusUnauthorized, "")
	wantStatus(t, e.do(http.MethodPost, "/api/billing/checkout", `{"product":"year-pass"}`, tok, "https://evil.example"), http.StatusForbidden, `{"error":"forbidden_origin"}`)
	if rec := e.do(http.MethodPost, "/api/billing/portal", ``, tok, origin); rec.Code != http.StatusOK ||
		!strings.HasPrefix(rec.Body.String(), `{"url":"https://customer-portal.paddle.com/`) {
		t.Fatalf("portal = %d %s", rec.Code, rec.Body.String())
	}
	wantStatus(t, e.do(http.MethodPost, "/api/billing/switch", `{"product":"pro-yearly"}`, tok, origin), http.StatusConflict, `{"error":"no_subscription"}`)
	wantStatus(t, e.do(http.MethodPost, "/api/billing/cancel", ``, tok, origin), http.StatusConflict, `{"error":"no_subscription"}`)
	wantStatus(t, e.do(http.MethodPost, "/api/billing/resume", ``, tok, origin), http.StatusConflict, `{"error":"no_subscription"}`)

	// A monthly subscriber: a year pass waits for the cancel, the switch to monthly is the same plan, to yearly 204.
	wantStatus(t, e.webhook(e.body("subscription_created.json", "{{USER_ID}}", user.String())), http.StatusOK, "")
	wantStatus(t, e.do(http.MethodPost, "/api/billing/checkout", `{"product":"year-pass"}`, tok, origin), http.StatusConflict, `{"error":"has_subscription"}`)
	wantStatus(t, e.do(http.MethodPost, "/api/billing/switch", `{"product":"pro-monthly"}`, tok, origin), http.StatusConflict, `{"error":"same_plan"}`)
	wantStatus(t, e.do(http.MethodPost, "/api/billing/switch", `{"product":"pro-yearly"}`, tok, origin), http.StatusNoContent, "")
	// Cancel and resume: a session and the Origin; a renewing subscription has nothing to resume.
	wantStatus(t, e.do(http.MethodPost, "/api/billing/resume", ``, tok, origin), http.StatusConflict, `{"error":"not_scheduled"}`)
	wantStatus(t, e.do(http.MethodPost, "/api/billing/cancel", ``, "", origin), http.StatusUnauthorized, "")
	wantStatus(t, e.do(http.MethodPost, "/api/billing/cancel", ``, tok, "https://evil.example"), http.StatusForbidden, `{"error":"forbidden_origin"}`)
	wantStatus(t, e.do(http.MethodPost, "/api/billing/resume", ``, tok, "https://evil.example"), http.StatusForbidden, `{"error":"forbidden_origin"}`)
	if rec := e.do(http.MethodPost, "/api/billing/cancel", ``, tok, origin); rec.Code != http.StatusNoContent || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("cancel = %d %q", rec.Code, rec.Header().Get("Cache-Control"))
	}
	e.now = e.now.Add(time.Minute)
	wantStatus(t, e.webhook(e.body("subscription_updated_cancel_scheduled.json", "{{USER_ID}}", user.String())), http.StatusOK, "")
	wantStatus(t, e.do(http.MethodPost, "/api/billing/cancel", ``, tok, origin), http.StatusConflict, `{"error":"no_subscription"}`)
	wantStatus(t, e.do(http.MethodPost, "/api/billing/resume", ``, tok, origin), http.StatusNoContent, "")
	e.now = e.now.Add(time.Minute)
	wantStatus(t, e.webhook(e.body("subscription_created.json", "{{USER_ID}}", user.String())), http.StatusOK, "")
	e.now = e.now.Add(time.Minute)
	wantStatus(t, e.webhook(e.body("subscription_past_due.json", "{{USER_ID}}", user.String())), http.StatusOK, "")
	wantStatus(t, e.do(http.MethodPost, "/api/billing/switch", `{"product":"pro-yearly"}`, tok, origin), http.StatusConflict, `{"error":"payment_failed"}`)

	// A Lifetime account (bought through its own checkout): no checkout at all.
	rec = e.do(http.MethodPost, "/api/billing/checkout", `{"product":"lifetime"}`, tok, origin)
	var life struct {
		TransactionID string `json:"transaction_id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &life); rec.Code != http.StatusOK || err != nil || life.TransactionID == "" {
		t.Fatalf("lifetime checkout = %d %s", rec.Code, rec.Body.String())
	}
	wantStatus(t, e.webhook(e.body("transaction_completed_lifetime.json", "{{USER_ID}}", user.String(), "{{TXN_ID}}", life.TransactionID)), http.StatusOK, "")
	wantStatus(t, e.do(http.MethodPost, "/api/billing/checkout", `{"product":"lifetime"}`, tok, origin), http.StatusConflict, `{"error":"has_lifetime"}`)
}

// A Paddle customer bound to another of our accounts: 409 contact_support (the fake Paddle creates ctm_fake_1 for
// every address, so the second account's checkout meets the first's customer).
func TestCheckoutContactSupport(t *testing.T) {
	e := newEnv(t)
	_, tok := e.newUser()
	wantStatus(t, e.do(http.MethodPost, "/api/billing/checkout", `{"product":"year-pass"}`, tok, origin), http.StatusOK, "")
	second, tok2 := e.newUser()
	wantStatus(t, e.do(http.MethodPost, "/api/billing/checkout", `{"product":"year-pass"}`, tok2, origin), http.StatusConflict, `{"error":"contact_support"}`)
	if logs := e.logs.String(); !strings.Contains(logs, "level=ERROR") || !strings.Contains(logs, second.String()) {
		t.Fatalf("logs = %s, want an error naming the account", logs)
	}
}

// Billing off (self-host): /api/billing/* is not mounted.
func TestBillingOffRoutes404(t *testing.T) {
	pool := dbtest.Pool(t)
	eng := engine.New(pool, entity.Default(entity.Options{}), nil, time.Now)
	off := billing.New(billing.Deps{Pool: pool, Engine: eng})
	for name, d := range map[string]*billingapi.Deps{
		"off service": {Billing: off, WebhookSecret: secret, PublicOrigin: origin},
		"no deps":     nil,
	} {
		h := router.New(router.Deps{Billing: d})
		for _, r := range []struct{ method, path string }{
			{http.MethodGet, "/api/billing/offer"}, {http.MethodPost, "/api/billing/paddle/webhook"},
			{http.MethodPost, "/api/billing/checkout"}, {http.MethodPost, "/api/billing/portal"}, {http.MethodPost, "/api/billing/switch"},
			{http.MethodPost, "/api/billing/cancel"}, {http.MethodPost, "/api/billing/resume"},
		} {
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequestWithContext(context.Background(), r.method, r.path, strings.NewReader("{}")))
			if rec.Code != http.StatusNotFound {
				t.Fatalf("%s: %s %s = %d, want 404", name, r.method, r.path, rec.Code)
			}
		}
	}
}

// The upgrade's price is the server's (ADR 0110): the ladder's now less what Chill cost; without Chill there is none.
func TestUpgradeRoute(t *testing.T) {
	e := newEnv(t)
	user, tok := e.newUser()
	wantStatus(t, e.do(http.MethodGet, "/api/billing/upgrade", "", "", origin), http.StatusUnauthorized, `{"error":"unauthenticated"}`)
	wantStatus(t, e.do(http.MethodGet, "/api/billing/upgrade", "", tok, origin), http.StatusConflict, `{"error":"no_chill"}`)
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO billing_purchase (paddle_transaction_id, user_id, product, amount_minor, currency, origin, status)
		VALUES ('txn_chill', $1, 'chill', 999, 'USD', 'web', 'paid')`, user); err != nil {
		t.Fatal(err)
	}
	wantStatus(t, e.do(http.MethodGet, "/api/billing/upgrade", "", tok, origin), http.StatusOK, `{"open":true,"amount_minor":3901,"currency":"USD"}`)
}

//go:build integration

package billingapi_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"todopia/server/internal/billing/dodo"
	"todopia/server/internal/identity/session"
)

const chillOrigin = "https://chill.example"

func (e *env) atFirst(method, path, org string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, method, path, strings.NewReader("{}"))
	if org != "" {
		req.Header.Set("Origin", org)
	}
	for _, c := range cookies {
		req.AddCookie(c)
	}
	rec := httptest.NewRecorder()
	e.first.ServeHTTP(rec, req)
	return rec
}

// The routes of a purchase without an account (ADR 0111): only on the site that sells so, only from its own pages; the
// cookie is the browser's alone, goes to the billing routes alone and signs nobody in.
func TestPayFirstRoutes(t *testing.T) {
	t.Run("paddle", func(t *testing.T) { payFirstRoutes(t, newEnv(t), `"transaction_id":"txn_`) })
	t.Run("dodo", func(t *testing.T) {
		e := newEnv(t)
		e.first = e.second
		payFirstRoutes(t, e, `"provider":"dodo","checkout_url":"https://test.checkout.example/session/cks_1"`)
	})
}

func payFirstRoutes(t *testing.T, e *env, opened string) {
	t.Helper()
	for _, r := range [][2]string{{http.MethodPost, "/api/billing/buy"}, {http.MethodGet, "/api/billing/purchase"}, {http.MethodPost, "/api/billing/purchase/claim"}} {
		if rec := e.do(r[0], r[1], "{}", "", origin); rec.Code != http.StatusNotFound {
			t.Errorf("%s on todopia = %d, want 404", r[1], rec.Code)
		}
	}
	for _, org := range []string{"", origin, "https://evil.example"} {
		wantStatus(t, e.atFirst(http.MethodPost, "/api/billing/buy", org), http.StatusForbidden, `{"error":"forbidden_origin"}`)
	}
	wantStatus(t, e.atFirst(http.MethodGet, "/api/billing/purchase", ""), http.StatusOK, `{"email":"","state":"none"}`)

	rec := e.atFirst(http.MethodPost, "/api/billing/buy", chillOrigin)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), opened) || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("buy = %d %s", rec.Code, rec.Body)
	}
	cookies := rec.Result().Cookies() //nolint:bodyclose // a recorder's
	if len(cookies) != 1 {
		t.Fatalf("cookies = %v", cookies)
	}
	c := cookies[0]
	if c.Name != "tp_purchase" || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode || c.Path != "/api/billing" || c.Domain != "" ||
		strings.Contains(rec.Body.String(), c.Value) {
		t.Fatalf("cookie = %+v", c)
	}
	if n := e.count("SELECT count(*) FROM billing_guest_purchase WHERE encode(claim_hash, 'escape') LIKE '%' || $1 || '%'", c.Value); n != 0 {
		t.Fatal("the cookie's secret is stored")
	}
	wantStatus(t, e.atFirst(http.MethodGet, "/api/billing/purchase", "", c), http.StatusOK, `{"email":"","state":"open"}`)
	wantStatus(t, e.atFirst(http.MethodPost, "/api/billing/purchase/claim", chillOrigin, c), http.StatusUnauthorized, "")
	wantStatus(t, e.atFirst(http.MethodPost, "/api/billing/purchase/claim", chillOrigin, c, &http.Cookie{Name: session.CookieName, Value: c.Value}), http.StatusUnauthorized, "")

	// Signed in, buying is the account's own checkout: no cookie, and refused to who has it.
	user, tok := e.newUser()
	signed := &http.Cookie{Name: session.CookieName, Value: tok}
	rec = e.atFirst(http.MethodPost, "/api/billing/buy", chillOrigin, signed)
	if rec.Code != http.StatusOK || rec.Header().Get("Set-Cookie") != "" || !strings.Contains(rec.Body.String(), user.String()+"@example.test") {
		t.Fatalf("buy signed in = %d %s %v", rec.Code, rec.Body, rec.Header())
	}
	wantStatus(t, e.atFirst(http.MethodPost, "/api/billing/purchase/claim", origin, c, signed), http.StatusForbidden, `{"error":"forbidden_origin"}`)
	if _, err := e.pool.Exec(e.ctx, `UPDATE billing_guest_purchase SET status = 'waiting', amount_minor = 999, currency = 'USD', origin = 'web', paid_at = now()
		WHERE claim_hash IS NOT NULL`); err != nil {
		t.Fatal(err)
	}
	if rec := e.atFirst(http.MethodPost, "/api/billing/purchase/claim", chillOrigin, c, signed); rec.Code != http.StatusNoContent {
		t.Fatalf("claim = %d %s", rec.Code, rec.Body)
	}
	if got := e.plan(user); got != "chill" {
		t.Fatalf("plan = %s, want chill", got)
	}
	wantStatus(t, e.atFirst(http.MethodPost, "/api/billing/buy", chillOrigin, signed), http.StatusConflict, `{"error":"has_chill"}`)
}

// Dodo's webhook: only where Dodo is on, only what Dodo signed, once, and an event about somebody else's product is fine.
func TestDodoWebhook(t *testing.T) {
	e := newEnv(t)
	signer, err := dodo.NewSigner(dodoSecret)
	if err != nil {
		t.Fatal(err)
	}
	post := func(h http.Handler, header http.Header, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(e.ctx, http.MethodPost, "/api/billing/dodo/webhook", strings.NewReader(body))
		for k, v := range header {
			req.Header[k] = v
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}
	foreign := `{"type":"payment.succeeded","timestamp":"2027-01-01T00:00:00Z","data":{"payment_id":"pay_1","status":"succeeded","total_amount":1400,"currency":"USD","product_cart":[{"product_id":"pdt_other","quantity":1}],"customer":{"email":"ana@example.test"}}}`
	signed := signer.Sign("evt_1", e.now, []byte(foreign))
	if rec := post(e.h, signed, foreign); rec.Code != http.StatusNotFound {
		t.Errorf("where Dodo is off = %d, want 404", rec.Code)
	}
	wantStatus(t, post(e.second, nil, foreign), http.StatusUnauthorized, `{"error":"bad_signature"}`)
	wantStatus(t, post(e.second, signed, foreign+" "), http.StatusUnauthorized, `{"error":"bad_signature"}`)
	wantStatus(t, post(e.second, signed, foreign), http.StatusOK, `{"ok":true}`)
	nonsense := `{"type":"payment.succeeded"}`
	wantStatus(t, post(e.second, signer.Sign("evt_2", e.now, []byte(nonsense)), nonsense), http.StatusBadRequest, `{"error":"bad_event"}`)
	if strings.Contains(e.logs.String(), "example.test") {
		t.Errorf("a log names an address: %s", e.logs.String())
	}
}

// Receipts and the portal: the account's own, signed in, from our pages; the till is the one that was paid.
func TestReceiptsRoute(t *testing.T) {
	e := newEnv(t)
	user, tok := e.newUser()
	signed := &http.Cookie{Name: session.CookieName, Value: tok}
	at := func(method, path, body string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(e.ctx, method, path, strings.NewReader(body))
		req.Header.Set("Origin", chillOrigin)
		for _, c := range cookies {
			req.AddCookie(c)
		}
		rec := httptest.NewRecorder()
		e.second.ServeHTTP(rec, req)
		return rec
	}
	wantStatus(t, at(http.MethodGet, "/api/billing/receipts", ""), http.StatusUnauthorized, "")
	wantStatus(t, at(http.MethodGet, "/api/billing/receipts", "", signed), http.StatusOK, `{"tills":[]}`)
	wantStatus(t, at(http.MethodPost, "/api/billing/portal", `{"till":"dodo"}`, signed), http.StatusConflict, `{"error":"no_customer"}`)
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO billing_purchase (provider, paddle_transaction_id, user_id, product, amount_minor, currency, origin, status, created_at)
		VALUES ('paddle', 'x', $1, 'chill', 999, 'USD', 'web', 'refunded', now() - interval '1 day'), ('dodo', 'x', $1, 'chill', 999, 'USD', 'web', 'paid', now())`, user); err != nil {
		t.Fatal(err)
	}
	wantStatus(t, at(http.MethodGet, "/api/billing/receipts", "", signed), http.StatusOK, `{"tills":["dodo","paddle"]}`)
}

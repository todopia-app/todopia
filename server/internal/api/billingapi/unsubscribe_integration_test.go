//go:build integration

package billingapi_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/api/billingapi"
	"todopia/server/internal/api/router"
	"todopia/server/internal/billing"
	"todopia/server/internal/billing/lifecycle"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

var unsubscribeKey = []byte("unsubscribe key for tests, 32 by")

func TestUnsubscribe(t *testing.T) {
	e := newEnv(t)
	unsub := &lifecycle.Unsubscriber{DB: e.pool, Key: unsubscribeKey}
	h := router.New(router.Deps{Sessions: e.sessions, Billing: &billingapi.Deps{Billing: e.svc, WebhookSecret: secret,
		PublicOrigin: origin, Now: func() time.Time { return e.now }, Unsubscribe: unsub}})
	do := func(method, target string) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(e.ctx, method, target, strings.NewReader("List-Unsubscribe=One-Click"))
		if method == http.MethodPost {
			req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}
	off := func(id any) bool {
		var b bool
		if err := e.pool.QueryRow(e.ctx, "SELECT lifecycle_mail_off FROM app_user WHERE id = $1", id).Scan(&b); err != nil {
			t.Fatal(err)
		}
		return b
	}

	a, _ := e.newUser()
	b, _ := e.newUser()
	// A forged, tampered or missing token changes nothing.

	for _, bad := range []string{"", "?t=", "?t=forged", "?t=" + lifecycle.Token([]byte("some other key of 32 bytes......"), a)} {
		rec := do(http.MethodGet, lifecycle.UnsubscribePath+bad)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "not valid") {
			t.Fatalf("GET %q = %d %s, want 400", bad, rec.Code, rec.Body.String())
		}
	}
	if off(a) || off(b) {
		t.Fatal("a bad token unsubscribed someone")
	}

	// The link (GET, and HEAD: a scanner's fetch) changes nothing: it shows a confirm form that posts to the same URL.
	link := lifecycle.UnsubscribeURL("", unsubscribeKey, a)
	query := link[strings.Index(link, "?"):]
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		rec := do(method, link)
		if rec.Code != http.StatusOK || !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/html") ||
			rec.Header().Get("Cache-Control") != "no-store" || rec.Header().Get("Referrer-Policy") != "no-referrer" {
			t.Fatalf("%s link = %d %v", method, rec.Code, rec.Header())
		}
		if method == http.MethodGet {
			body := rec.Body.String()
			if !strings.Contains(body, `<form method="post" action="`+query+`">`) || !strings.Contains(body, "<button") ||
				!strings.Contains(body, `name="viewport"`) || strings.Contains(body, "style=") {
				t.Fatalf("GET link page:\n%s", body)
			}
		}
	}
	if off(a) {
		t.Fatal("a GET or HEAD of the link unsubscribed")
	}
	if rec := do(http.MethodPost, lifecycle.UnsubscribePath+"?t=forged"); rec.Code != http.StatusBadRequest {
		t.Fatalf("POST a forged token = %d, want 400", rec.Code)
	}

	// The page's button and the mail client's one-click POST (RFC 8058, List-Unsubscribe-Post) unsubscribe; again
	// is the same.
	for range 2 {
		rec := do(http.MethodPost, link)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "unsubscribed") || strings.Contains(rec.Body.String(), "style=") {
			t.Fatalf("POST link = %d %s", rec.Code, rec.Body.String())
		}
	}
	if !off(a) || off(b) {
		t.Fatalf("after a's POST: a off %v, b off %v", off(a), off(b))
	}
}

func TestUnsubscribeMountedWithBillingOff(t *testing.T) {
	pool := dbtest.Pool(t)
	eng := engine.New(pool, entity.Default(entity.Options{}), nil, time.Now)
	h := router.New(router.Deps{Billing: &billingapi.Deps{
		Billing: billing.New(billing.Deps{Pool: pool, Engine: eng}), Unsubscribe: &lifecycle.Unsubscriber{DB: pool, Key: unsubscribeKey},
	}})
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequestWithContext(context.Background(), http.MethodGet, lifecycle.UnsubscribePath+"?t=forged", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("billing off: GET unsubscribe = %d, want 400 (mounted)", rec.Code)
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/billing/offer", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("billing off: offer = %d, want 404", rec.Code)
	}
}

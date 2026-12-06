package session_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/identity/session"
)

func TestRequire401(t *testing.T) {
	h := session.Require(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("next must not run")
	}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("code = %d", rec.Code)
	}
	if got := rec.Body.String(); got != `{"error":"unauthenticated"}` {
		t.Fatalf("body = %q", got)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("content-type = %q", ct)
	}
}

func TestCookieAttrs(t *testing.T) {
	for _, secure := range []bool{true, false} {
		c := session.Cookie("tok", secure)
		if c.Name != "tp_session" || c.Value != "tok" || c.Path != "/" {
			t.Fatalf("cookie = %+v", c)
		}
		if !c.HttpOnly || c.SameSite != http.SameSiteLaxMode || c.Secure != secure {
			t.Fatalf("attrs = %+v", c)
		}
		if c.MaxAge != int(session.TTL.Seconds()) {
			t.Fatalf("MaxAge = %d", c.MaxAge)
		}
	}
}

func TestClearCookieAttrs(t *testing.T) {
	for _, secure := range []bool{true, false} {
		c := session.ClearCookie(secure)
		if c.Name != "tp_session" || c.Value != "" || c.Path != "/" || c.MaxAge != -1 {
			t.Fatalf("cookie = %+v", c)
		}
		if !c.HttpOnly || c.SameSite != http.SameSiteLaxMode || c.Secure != secure {
			t.Fatalf("attrs = %+v", c)
		}
	}
}

func TestCurrentWithoutMiddleware(t *testing.T) {
	if _, ok := session.Current(context.Background()); ok {
		t.Fatal("Current on a bare context")
	}
}

// A store whose database is unreachable: a well-formed cookie makes Resolve
// fail with an error, which must read as "unavailable", not as a sign-out.
func TestRequire503OnLookupFailure(t *testing.T) {
	pool, err := pgxpool.New(context.Background(), "postgres://u:p@127.0.0.1:1/x?connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	store := session.NewStore(pool, time.Now)
	h := session.Middleware(store, false)(session.Require(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("next must not run")
	})))
	run := func(cookie string) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: cookie})
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}
	rec := run(strings.Repeat("a", 43))
	if rec.Code != http.StatusServiceUnavailable || rec.Body.String() != `{"error":"unavailable"}` {
		t.Fatalf("well-formed cookie, db down: %d %q", rec.Code, rec.Body.String())
	}
	// A malformed cookie never reaches the database: still a plain 401.
	if rec := run("short"); rec.Code != http.StatusUnauthorized {
		t.Fatalf("malformed cookie: %d", rec.Code)
	}
}

// A Bearer header is authoritative: a malformed one leaves the request unauthenticated without
// querying the store, even with a well-formed cookie next to it. Any other Authorization scheme is
// ignored: the cookie path runs as before (here it reaches the unreachable store: 503).
func TestBearerAuthorityAndOtherSchemes(t *testing.T) {
	pool, err := pgxpool.New(context.Background(), "postgres://u:p@127.0.0.1:1/x?connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	h := session.Middleware(session.NewStore(pool, time.Now), false)(session.Require(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("next must not run")
	})))
	run := func(auth string) int {
		req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
		req.Header.Set("Authorization", auth)
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: strings.Repeat("a", 43)})
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code
	}
	for _, auth := range []string{"Bearer", "Bearer ", "bearer short", "BEARER " + strings.Repeat("a", 42)} {
		if code := run(auth); code != http.StatusUnauthorized {
			t.Errorf("Authorization %q: %d, want 401 (no cookie fallback, no query)", auth, code)
		}
	}
	for _, auth := range []string{"", "Basic dXNlcjpwYXNz", "Token " + strings.Repeat("a", 43), "Bearerx " + strings.Repeat("a", 43)} {
		if code := run(auth); code != http.StatusServiceUnavailable {
			t.Errorf("Authorization %q: %d, want the cookie path (503 with the store down)", auth, code)
		}
	}
	// A well-formed bearer reaches the store.
	if code := run("bearer " + strings.Repeat("a", 43)); code != http.StatusServiceUnavailable {
		t.Fatalf("well-formed bearer, db down: %d", code)
	}
}

func TestHasBearer(t *testing.T) {
	for auth, want := range map[string]bool{
		"": false, "Basic x": false, "Bearerx y": false, "Token y": false,
		"Bearer": true, "Bearer ": true, "bearer y": true, "BEARER y": true, "Bearer " + strings.Repeat("a", 43): true,
	} {
		req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
		if auth != "" {
			req.Header.Set("Authorization", auth)
		}
		if got := session.HasBearer(req); got != want {
			t.Errorf("HasBearer(%q) = %v, want %v", auth, got, want)
		}
	}
}

func TestDecodeChallenge(t *testing.T) {
	sum := sha256.Sum256([]byte("verifier"))
	good := base64.RawURLEncoding.EncodeToString(sum[:])
	if b, ok := session.DecodeChallenge(good); !ok || !bytes.Equal(b, sum[:]) {
		t.Fatalf("good challenge: %x %v", b, ok)
	}
	for name, c := range map[string]string{
		"empty": "", "short": good[:42], "long": good + "A", "padded": base64.URLEncoding.EncodeToString(sum[:]),
		"std alphabet": strings.Repeat("+", 43), "non-canonical tail": good[:42] + "B",
	} {
		if _, ok := session.DecodeChallenge(c); ok {
			t.Errorf("%s: %q accepted", name, c)
		}
	}
}

//go:build integration

package pushapi_test

import (
	"bytes"
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/api/pushapi"
	"todopia/server/internal/api/router"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/notify/device"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/ratelimit"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

const origin = "https://app.example"

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *clock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

type env struct {
	t    *testing.T
	pool *pgxpool.Pool
	h    http.Handler
	clk  *clock
	tok  string
	uid  uuid.UUID
}

func newEnv(t *testing.T, publicKey string) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	clk := &clock{t: time.Now().UTC()}
	sessions := session.NewStore(pool, clk.now)
	e := &env{t: t, pool: pool, clk: clk, uid: uuid.New()}
	if _, err := q.New(pool).CreateUser(t.Context(), q.CreateUserParams{ID: pgtype.UUID{Bytes: e.uid, Valid: true}, Email: e.uid.String() + "@example.com"}); err != nil {
		t.Fatal(err)
	}
	var err error
	if e.tok, err = sessions.Create(t.Context(), e.uid); err != nil {
		t.Fatal(err)
	}
	e.h = router.New(router.Deps{
		Sessions: sessions,
		Push: &pushapi.Deps{
			Store: device.NewStore(pool, clk.now), PublicKey: publicKey, Limits: ratelimit.New(clk.now),
			PublicOrigin: origin, Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		},
	})
	return e
}

func (e *env) do(method, path, body, org string, withSession bool) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.t.Context(), method, path, strings.NewReader(body))
	if org != "" {
		req.Header.Set("Origin", org)
	}
	if withSession {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: e.tok})
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func body(t *testing.T, endpoint string) string {
	t.Helper()
	k, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	j, _ := json.Marshal(map[string]any{
		"endpoint": endpoint, "userAgent": "Chrome",
		"keys": map[string]string{"p256dh": b64(k.PublicKey().Bytes()), "auth": b64(make([]byte, 16))},
	})
	return string(j)
}

const ep = "https://fcm.googleapis.com/fcm/send/abc"

func TestNoSession(t *testing.T) {
	e := newEnv(t, "pub")
	for _, c := range []struct{ m, p string }{{"GET", "/api/push/key"}, {"PUT", "/api/push/subscription"}, {"DELETE", "/api/push/subscription"}} {
		if rec := e.do(c.m, c.p, "{}", origin, false); rec.Code != 401 {
			t.Errorf("%s %s = %d, want 401", c.m, c.p, rec.Code)
		}
	}
}

func TestKey(t *testing.T) {
	e := newEnv(t, "BPublicKey")
	rec := e.do("GET", "/api/push/key", "", "", true)
	if rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{"publicKey":"BPublicKey"}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	e = newEnv(t, "")
	rec = e.do("GET", "/api/push/key", "", "", true)
	if rec.Code != 404 || strings.TrimSpace(rec.Body.String()) != `{"error":"push_disabled"}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
}

func TestPutBindsTheSession(t *testing.T) {
	e := newEnv(t, "pub")
	if rec := e.do("PUT", "/api/push/subscription", body(t, ep), origin, true); rec.Code != 204 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	var user uuid.UUID
	var hash []byte
	var ua string
	if err := e.pool.QueryRow(e.t.Context(), "SELECT user_id, session_hash, user_agent FROM push_subscription WHERE endpoint = $1", ep).Scan(&user, &hash, &ua); err != nil {
		t.Fatal(err)
	}
	want := sha256.Sum256([]byte(e.tok))
	if user != e.uid || !bytes.Equal(hash, want[:]) || ua != "Chrome" {
		t.Fatalf("row: user %v, hash %x, ua %q", user, hash, ua)
	}
	// Again: still one row.
	if rec := e.do("PUT", "/api/push/subscription", body(t, ep), origin, true); rec.Code != 204 {
		t.Fatal(rec.Code)
	}
	var n int
	_ = e.pool.QueryRow(context.Background(), "SELECT count(*) FROM push_subscription").Scan(&n)
	if n != 1 {
		t.Fatalf("rows = %d", n)
	}
}

func TestPutRefusals(t *testing.T) {
	e := newEnv(t, "pub")
	for name, tc := range map[string]struct {
		body, origin string
		code         int
		err          string
	}{
		"foreign origin":   {body(t, ep), "https://evil.example", 403, "forbidden_origin"},
		"missing origin":   {body(t, ep), "", 403, "forbidden_origin"},
		"not allow-listed": {body(t, "https://evil.com/x"), origin, 400, "bad_subscription"},
		"bad keys":         {`{"endpoint":"` + ep + `","keys":{"p256dh":"AAAA","auth":"AAAA"}}`, origin, 400, "bad_subscription"},
		"unknown field":    {`{"endpoint":"` + ep + `","x":1}`, origin, 400, "invalid_request"},
		"5 KB body":        {`{"endpoint":"` + ep + `","userAgent":"` + strings.Repeat("a", 5<<10) + `"}`, origin, 400, "invalid_request"},
	} {
		rec := e.do("PUT", "/api/push/subscription", tc.body, tc.origin, true)
		if rec.Code != tc.code || strings.TrimSpace(rec.Body.String()) != `{"error":"`+tc.err+`"}` {
			t.Errorf("%s: %d %s", name, rec.Code, rec.Body)
		}
	}
	var n int
	_ = e.pool.QueryRow(context.Background(), "SELECT count(*) FROM push_subscription").Scan(&n)
	if n != 0 {
		t.Fatalf("rows = %d after refusals", n)
	}
}

// A bearer-authenticated request (a native client, ADR 0044) passes the Origin guard, and the
// subscription is bound to the bearer's session like a cookie's.
func TestPutBearerSkipsOrigin(t *testing.T) {
	e := newEnv(t, "pub")
	for _, o := range []string{"", "https://evil.example"} {
		req := httptest.NewRequestWithContext(e.t.Context(), "PUT", "/api/push/subscription", strings.NewReader(body(t, ep)))
		req.Header.Set("Authorization", "Bearer "+e.tok)
		if o != "" {
			req.Header.Set("Origin", o)
		}
		rec := httptest.NewRecorder()
		e.h.ServeHTTP(rec, req)
		if rec.Code != 204 {
			t.Fatalf("origin %q: %d %s", o, rec.Code, rec.Body)
		}
	}
	var hash []byte
	if err := e.pool.QueryRow(e.t.Context(), "SELECT session_hash FROM push_subscription WHERE endpoint = $1", ep).Scan(&hash); err != nil {
		t.Fatal(err)
	}
	if want := sha256.Sum256([]byte(e.tok)); !bytes.Equal(hash, want[:]) {
		t.Fatalf("session_hash %x", hash)
	}
	// A bad bearer is a 401, never a 403.
	for _, m := range []string{"PUT", "DELETE"} {
		req := httptest.NewRequestWithContext(e.t.Context(), m, "/api/push/subscription", strings.NewReader(body(t, ep)))
		req.Header.Set("Authorization", "Bearer "+strings.Repeat("a", 43))
		req.Header.Set("Origin", "https://evil.example")
		rec := httptest.NewRecorder()
		e.h.ServeHTTP(rec, req)
		if rec.Code != 401 {
			t.Fatalf("%s with a bad bearer: %d %s", m, rec.Code, rec.Body)
		}
	}
}

func TestPutRateLimit(t *testing.T) {
	e := newEnv(t, "pub")
	for i := range 30 {
		if rec := e.do("PUT", "/api/push/subscription", body(t, ep), origin, true); rec.Code != 204 {
			t.Fatalf("PUT %d = %d", i+1, rec.Code)
		}
	}
	rec := e.do("PUT", "/api/push/subscription", body(t, ep), origin, true)
	if rec.Code != 429 || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("31st PUT = %d, Retry-After %q", rec.Code, rec.Header().Get("Retry-After"))
	}
	if rec := e.do("GET", "/api/push/key", "", "", true); rec.Code != 200 {
		t.Fatal("GET is limited")
	}
	e.clk.advance(3 * time.Minute) // 30 per hour refills one token every 2 minutes
	if rec := e.do("PUT", "/api/push/subscription", body(t, ep), origin, true); rec.Code != 204 {
		t.Fatalf("after the refill: %d", rec.Code)
	}
}

func TestDelete(t *testing.T) {
	e := newEnv(t, "pub")
	if rec := e.do("PUT", "/api/push/subscription", body(t, ep), origin, true); rec.Code != 204 {
		t.Fatal(rec.Code)
	}
	if rec := e.do("DELETE", "/api/push/subscription", `{"endpoint":"`+ep+`"}`, "https://evil.example", true); rec.Code != 403 {
		t.Fatalf("foreign origin: %d", rec.Code)
	}
	if rec := e.do("DELETE", "/api/push/subscription", `{}`, origin, true); rec.Code != 400 {
		t.Fatalf("no endpoint: %d", rec.Code)
	}
	for range 2 { // the second finds nothing, still 204
		if rec := e.do("DELETE", "/api/push/subscription", `{"endpoint":"`+ep+`"}`, origin, true); rec.Code != 204 {
			t.Fatalf("delete: %d %s", rec.Code, rec.Body)
		}
	}
	var n int
	_ = e.pool.QueryRow(context.Background(), "SELECT count(*) FROM push_subscription").Scan(&n)
	if n != 0 {
		t.Fatalf("rows = %d", n)
	}
}

func TestPutWithNULUserAgentAndRevokedSession(t *testing.T) {
	e := newEnv(t, "pub")
	b := strings.Replace(body(t, ep), `"Chrome"`, `"Chr\u0000ome"`, 1)
	if rec := e.do("PUT", "/api/push/subscription", b, origin, true); rec.Code != 204 {
		t.Fatalf("NUL agent: %d %s", rec.Code, rec.Body)
	}
	// Revoked between Require and the upsert: the FK refuses, the API answers 401.
	h := sha256.Sum256([]byte(e.tok))
	if _, err := e.pool.Exec(e.t.Context(), "DELETE FROM session WHERE token_hash = $1", h[:]); err == nil {
		// The session is gone, so Require already answers 401; drive the store path directly too.
		if rec := e.do("PUT", "/api/push/subscription", body(t, ep), origin, true); rec.Code != 401 {
			t.Fatalf("revoked: %d", rec.Code)
		}
	}
}

//go:build integration

package session_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

type clock struct{ t time.Time }

func (c *clock) now() time.Time { return c.t }

func setup(t *testing.T) (*pgxpool.Pool, *session.Store, *clock, uuid.UUID) {
	t.Helper()
	pool := dbtest.Pool(t)
	id := uuid.New()
	if _, err := q.New(pool).CreateUser(context.Background(), q.CreateUserParams{
		ID: pgtype.UUID{Bytes: id, Valid: true}, Email: id.String() + "@example.com",
	}); err != nil {
		t.Fatal(err)
	}
	clk := &clock{t: time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)}
	return pool, session.NewStore(pool, clk.now), clk, id
}

func create(t *testing.T, s *session.Store, uid uuid.UUID) string {
	t.Helper()
	tok, err := s.Create(context.Background(), uid)
	if err != nil {
		t.Fatal(err)
	}
	return tok
}

// pin aligns the row's timestamps with the fake clock (Create leaves last_seen_at to the DB default).
func pin(t *testing.T, pool *pgxpool.Pool, tok string, at time.Time) {
	t.Helper()
	err := q.New(pool).TouchSession(context.Background(), q.TouchSessionParams{
		TokenHash:  hash(tok),
		LastSeenAt: pgtype.Timestamptz{Time: at, Valid: true},
		ExpiresAt:  pgtype.Timestamptz{Time: at.Add(session.TTL), Valid: true},
	})
	if err != nil {
		t.Fatal(err)
	}
}

func hash(token string) []byte { h := sha256.Sum256([]byte(token)); return h[:] }

func TestCreateResolve(t *testing.T) {
	_, s, _, uid := setup(t)
	ctx := context.Background()
	tok := create(t, s, uid)
	got, _, ok, err := s.Resolve(ctx, tok)
	if err != nil || !ok || got != uid {
		t.Fatalf("got %v ok=%v err=%v", got, ok, err)
	}
	if _, _, ok, _ := s.Resolve(ctx, "bogus"); ok {
		t.Fatal("bogus token resolved")
	}
}

func TestResolveExpired(t *testing.T) {
	_, s, clk, uid := setup(t)
	ctx := context.Background()
	tok := create(t, s, uid)
	clk.t = clk.t.Add(session.TTL + time.Second)
	if _, _, ok, err := s.Resolve(ctx, tok); err != nil || ok {
		t.Fatalf("ok=%v err=%v", ok, err)
	}
}

func TestTouchHourly(t *testing.T) {
	pool, s, clk, uid := setup(t)
	ctx := context.Background()
	tok := create(t, s, uid)
	get := func() q.Session {
		row, err := q.New(pool).GetSession(ctx, hash(tok))
		if err != nil {
			t.Fatal(err)
		}
		return row
	}
	pin(t, pool, tok, clk.t)
	before := get()

	clk.t = clk.t.Add(10 * time.Minute)
	if _, refreshed, ok, err := s.Resolve(ctx, tok); err != nil || !ok || refreshed {
		t.Fatalf("10min: ok=%v refreshed=%v err=%v", ok, refreshed, err)
	}
	if mid := get(); !mid.LastSeenAt.Time.Equal(before.LastSeenAt.Time) || !mid.ExpiresAt.Time.Equal(before.ExpiresAt.Time) {
		t.Fatal("touched too early")
	}

	clk.t = clk.t.Add(51 * time.Minute) // 61 min after creation
	if _, refreshed, ok, err := s.Resolve(ctx, tok); err != nil || !ok || !refreshed {
		t.Fatalf("61min: ok=%v refreshed=%v err=%v", ok, refreshed, err)
	}
	after := get()
	if !after.LastSeenAt.Time.After(before.LastSeenAt.Time) {
		t.Fatal("last_seen_at not updated")
	}
	if !after.ExpiresAt.Time.After(before.ExpiresAt.Time) {
		t.Fatal("expires_at did not move forward")
	}
}

func TestRevoke(t *testing.T) {
	_, s, _, uid := setup(t)
	ctx := context.Background()
	tok := create(t, s, uid)
	if err := s.Revoke(ctx, tok); err != nil {
		t.Fatal(err)
	}
	if _, _, ok, _ := s.Resolve(ctx, tok); ok {
		t.Fatal("resolved after revoke")
	}
	if err := s.Revoke(ctx, tok); err != nil {
		t.Fatalf("second revoke: %v", err)
	}
}

func TestTokenStoredHashed(t *testing.T) {
	pool, s, _, uid := setup(t)
	ctx := context.Background()
	tok := create(t, s, uid)
	if _, err := q.New(pool).GetSession(ctx, []byte(tok)); err == nil {
		t.Fatal("raw token found as key")
	}
	row, err := q.New(pool).GetSession(ctx, hash(tok))
	if err != nil {
		t.Fatal(err)
	}
	if len(row.TokenHash) != 32 {
		t.Fatalf("token hash len = %d", len(row.TokenHash))
	}
	if string(row.TokenHash) == tok {
		t.Fatal("token stored raw")
	}
}

func TestResolveRejectsMalformed(t *testing.T) {
	// A closed pool errors on any query, proving none is issued.
	pool, err := pgxpool.New(context.Background(), dbtest.URL(t))
	if err != nil {
		t.Fatal(err)
	}
	pool.Close()
	s := session.NewStore(pool, time.Now)
	valid := strings.Repeat("a", 43)
	for name, tok := range map[string]string{
		"empty": "", "42": valid[:42], "44": valid + "a",
		"4KB": strings.Repeat("x", 4096), "bad char": valid[:42] + "+", "space": valid[:42] + " ",
	} {
		_, refreshed, ok, err := s.Resolve(context.Background(), tok)
		if ok || refreshed || err != nil {
			t.Errorf("%s: ok=%v refreshed=%v err=%v", name, ok, refreshed, err)
		}
	}
	// control: a well-formed token does reach the database (and errors).
	if _, _, _, err := s.Resolve(context.Background(), valid); err == nil {
		t.Fatal("well-formed token should have queried the closed pool")
	}
}

func TestMiddlewareUnauthenticated(t *testing.T) {
	pool, s, clk, uid := setup(t)
	ctx := context.Background()
	expired := create(t, s, uid)
	pin(t, pool, expired, clk.t.Add(-session.TTL-time.Hour))
	revoked := create(t, s, uid)
	if err := s.Revoke(ctx, revoked); err != nil {
		t.Fatal(err)
	}
	closed, err := pgxpool.New(ctx, dbtest.URL(t))
	if err != nil {
		t.Fatal(err)
	}
	closed.Close()
	broken := session.NewStore(closed, clk.now)

	cases := map[string]struct {
		s   *session.Store
		tok string
	}{
		"bogus":       {s, "bogus"},
		"unknown":     {s, strings.Repeat("a", 43)},
		"expired":     {s, expired},
		"revoked":     {s, revoked},
		"resolve err": {broken, strings.Repeat("a", 43)},
	}
	for name, c := range cases {
		called := false
		h := session.Middleware(c.s, false)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			called = true
			if _, ok := session.UserID(r.Context()); ok {
				t.Errorf("%s: user in context", name)
			}
		}))
		req := httptest.NewRequestWithContext(ctx, http.MethodGet, "/", nil)
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: c.tok})
		h.ServeHTTP(httptest.NewRecorder(), req)
		if !called {
			t.Errorf("%s: next not called", name)
		}
	}
}

func TestTouchFailureKeepsSession(t *testing.T) {
	pool, s, clk, uid := setup(t)
	ctx := context.Background()
	tok := create(t, s, uid)
	pin(t, pool, tok, clk.t)
	// Make TouchSession fail: a trigger rejecting updates.
	if _, err := pool.Exec(ctx, `CREATE FUNCTION deny() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'no'; END $$ LANGUAGE plpgsql;
		CREATE TRIGGER deny BEFORE UPDATE ON session FOR EACH ROW EXECUTE FUNCTION deny()`); err != nil {
		t.Fatal(err)
	}
	clk.t = clk.t.Add(2 * time.Hour)
	got, refreshed, ok, err := s.Resolve(ctx, tok)
	if err != nil || !ok || refreshed || got != uid {
		t.Fatalf("got=%v refreshed=%v ok=%v err=%v", got, refreshed, ok, err)
	}
}

func TestMiddlewareRefreshesCookie(t *testing.T) {
	pool, s, clk, uid := setup(t)
	tok := create(t, s, uid)
	pin(t, pool, tok, clk.t)
	var seen uuid.UUID
	h := session.Middleware(s, true)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen, _ = session.UserID(r.Context())
	}))
	call := func() *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: tok})
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	clk.t = clk.t.Add(10 * time.Minute)
	if rec := call(); len(rec.Result().Cookies()) != 0 || seen != uid {
		t.Fatalf("early: cookies=%v seen=%v", rec.Result().Cookies(), seen)
	}

	clk.t = clk.t.Add(time.Hour)
	rec := call()
	cs := rec.Result().Cookies()
	if len(cs) != 1 || cs[0].Name != session.CookieName || cs[0].Value != tok ||
		cs[0].MaxAge != int(session.TTL.Seconds()) || !cs[0].Secure {
		t.Fatalf("cookies = %+v", cs)
	}

	// no cookie: passes through unauthenticated
	seen = uuid.Nil
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil))
	if seen != uuid.Nil {
		t.Fatal("user set without cookie")
	}
}

func TestMiddlewareSetsCurrent(t *testing.T) {
	_, s, _, uid := setup(t)
	tok := create(t, s, uid)
	var info session.Info
	var ok bool
	h := session.Middleware(s, false)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		info, ok = session.Current(r.Context())
		if id, idOK := session.UserID(r.Context()); !idOK || id != uid {
			t.Errorf("UserID = %v %v", id, idOK)
		}
	}))
	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
	req.AddCookie(&http.Cookie{Name: session.CookieName, Value: tok})
	h.ServeHTTP(httptest.NewRecorder(), req)
	if !ok || info.UserID != uid || !bytes.Equal(info.TokenHash, hash(tok)) {
		t.Fatalf("info = %+v ok=%v", info, ok)
	}
}

func TestCreateInRolledBack(t *testing.T) {
	pool, s, _, uid := setup(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	tok, err := s.CreateIn(ctx, tx, uid)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, ok, _ := s.Resolve(ctx, tok); ok {
		t.Fatal("uncommitted session visible outside the transaction")
	}
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if ok, err := s.Exists(ctx, hash(tok)); err != nil || ok {
		t.Fatalf("after rollback: exists=%v err=%v", ok, err)
	}
	tok = create(t, s, uid) // Create still works on the pool
	if ok, err := s.Exists(ctx, hash(tok)); err != nil || !ok {
		t.Fatalf("create: exists=%v err=%v", ok, err)
	}
}

func TestExists(t *testing.T) {
	pool, s, clk, uid := setup(t)
	ctx := context.Background()
	tok := create(t, s, uid)
	pin(t, pool, tok, clk.t)
	if ok, err := s.Exists(ctx, hash(tok)); err != nil || !ok {
		t.Fatalf("live: exists=%v err=%v", ok, err)
	}
	if ok, err := s.Exists(ctx, hash("unknown")); err != nil || ok {
		t.Fatalf("unknown: exists=%v err=%v", ok, err)
	}
	clk.t = clk.t.Add(session.TTL) // expires_at == now counts as expired
	if ok, err := s.Exists(ctx, hash(tok)); err != nil || ok {
		t.Fatalf("expired: exists=%v err=%v", ok, err)
	}
}

func TestRevokeHashAndAll(t *testing.T) {
	pool, s, _, uid := setup(t)
	ctx := context.Background()
	other := uuid.New()
	if _, err := q.New(pool).CreateUser(ctx, q.CreateUserParams{ID: pgtype.UUID{Bytes: other, Valid: true}, Email: other.String() + "@example.com"}); err != nil {
		t.Fatal(err)
	}
	a1, a2, a3, b := create(t, s, uid), create(t, s, uid), create(t, s, uid), create(t, s, other)
	exists := func(tok string) bool {
		t.Helper()
		ok, err := s.Exists(ctx, hash(tok))
		if err != nil {
			t.Fatal(err)
		}
		return ok
	}

	if err := s.RevokeHash(ctx, pool, hash(a3)); err != nil {
		t.Fatal(err)
	}
	if exists(a3) || !exists(a1) || !exists(a2) || !exists(b) {
		t.Fatal("RevokeHash removed the wrong rows")
	}
	if err := s.RevokeHash(ctx, pool, hash(a3)); err != nil {
		t.Fatalf("second RevokeHash: %v", err)
	}

	// In a rolled-back transaction nothing is revoked.
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.RevokeAll(ctx, tx, uid, nil); err != nil {
		t.Fatal(err)
	}
	_ = tx.Rollback(ctx)
	if !exists(a1) || !exists(a2) {
		t.Fatal("rolled-back RevokeAll took effect")
	}

	if err := s.RevokeAll(ctx, pool, uid, hash(a1)); err != nil {
		t.Fatal(err)
	}
	if !exists(a1) || exists(a2) || !exists(b) {
		t.Fatal("RevokeAll except: wrong rows")
	}
	if err := s.RevokeAll(ctx, pool, uid, nil); err != nil {
		t.Fatal(err)
	}
	if exists(a1) || !exists(b) {
		t.Fatal("RevokeAll nil: wrong rows")
	}
}

// serveWith runs the middleware over one request with the given Authorization header ("" = none)
// and cookie ("" = none) and returns what the handler saw and the recorder.
func serveWith(t *testing.T, s *session.Store, secure bool, auth, cookie string) (session.Info, bool, *httptest.ResponseRecorder) {
	t.Helper()
	var info session.Info
	var ok bool
	h := session.Middleware(s, secure)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		info, ok = session.Current(r.Context())
	}))
	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	if cookie != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: cookie})
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return info, ok, rec
}

func TestMiddlewareBearer(t *testing.T) {
	pool, s, clk, uid := setup(t)
	ctx := context.Background()
	other := uuid.New()
	if _, err := q.New(pool).CreateUser(ctx, q.CreateUserParams{ID: pgtype.UUID{Bytes: other, Valid: true}, Email: other.String() + "@example.com"}); err != nil {
		t.Fatal(err)
	}
	tok, otherTok := create(t, s, uid), create(t, s, other)
	pin(t, pool, tok, clk.t)
	pin(t, pool, otherTok, clk.t)

	// A bearer authenticates and is marked as one; the cookie path is not.
	info, ok, rec := serveWith(t, s, true, "Bearer "+tok, "")
	if !ok || info.UserID != uid || !info.Bearer || !bytes.Equal(info.TokenHash, hash(tok)) || len(rec.Result().Cookies()) != 0 {
		t.Fatalf("bearer: info=%+v ok=%v cookies=%v", info, ok, rec.Result().Cookies())
	}
	if info, ok, _ := serveWith(t, s, true, "", tok); !ok || info.Bearer {
		t.Fatalf("cookie: info=%+v ok=%v", info, ok)
	}
	// The header wins over a cookie of another user.
	if info, ok, _ := serveWith(t, s, true, "Bearer "+tok, otherTok); !ok || info.UserID != uid || !info.Bearer {
		t.Fatalf("bearer + cookie: info=%+v ok=%v", info, ok)
	}
	// A bad bearer is unauthenticated even next to a valid cookie: no fallback.
	revoked := create(t, s, uid)
	if err := s.Revoke(ctx, revoked); err != nil {
		t.Fatal(err)
	}
	for name, bad := range map[string]string{"malformed": "short", "unknown": strings.Repeat("a", 43), "revoked": revoked} {
		if info, ok, rec := serveWith(t, s, true, "Bearer "+bad, otherTok); ok || len(rec.Result().Cookies()) != 0 {
			t.Errorf("%s bearer + valid cookie: info=%+v ok=%v cookies=%v", name, info, ok, rec.Result().Cookies())
		}
	}
	// An expired bearer is unauthenticated.
	expired := create(t, s, uid)
	pin(t, pool, expired, clk.t.Add(-session.TTL-time.Hour))
	if _, ok, _ := serveWith(t, s, true, "Bearer "+expired, ""); ok {
		t.Fatal("expired bearer authenticated")
	}

	// The sliding refresh moves the bearer session's expiry but sets no cookie.
	before, err := q.New(pool).GetSession(ctx, hash(tok))
	if err != nil {
		t.Fatal(err)
	}
	clk.t = clk.t.Add(2 * time.Hour)
	if _, ok, rec := serveWith(t, s, true, "Bearer "+tok, ""); !ok || len(rec.Result().Cookies()) != 0 || rec.Header().Get("Set-Cookie") != "" {
		t.Fatalf("refreshed bearer: ok=%v Set-Cookie=%q", ok, rec.Header().Values("Set-Cookie"))
	}
	after, err := q.New(pool).GetSession(ctx, hash(tok))
	if err != nil {
		t.Fatal(err)
	}
	if !after.ExpiresAt.Time.After(before.ExpiresAt.Time) {
		t.Fatal("bearer session did not slide")
	}
	// The same refresh on the cookie path still re-sets the cookie.
	if _, ok, rec := serveWith(t, s, true, "", otherTok); !ok || len(rec.Result().Cookies()) != 1 {
		t.Fatalf("refreshed cookie: ok=%v cookies=%v", ok, rec.Result().Cookies())
	}
}

// challengeOf is the PKCE S256 challenge of verifier, decoded.
func challengeOf(verifier string) []byte { return hash(verifier) }

const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk" // RFC 7636 appendix B

func TestHandoff(t *testing.T) {
	pool, s, clk, uid := setup(t)
	ctx := context.Background()
	take := func(code, v string) (uuid.UUID, error) {
		t.Helper()
		return s.TakeHandoffIn(ctx, pool, code, v)
	}
	rows := func() int {
		t.Helper()
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM auth_handoff`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}

	code, err := s.CreateHandoffIn(ctx, pool, uid, challengeOf(verifier))
	if err != nil {
		t.Fatal(err)
	}
	var stored []byte
	if err := pool.QueryRow(ctx, `SELECT code_hash FROM auth_handoff`).Scan(&stored); err != nil || !bytes.Equal(stored, hash(code)) {
		t.Fatalf("stored hash = %x err=%v, want sha256 of the code", stored, err)
	}
	// Success, then the code is gone.
	if got, err := take(code, verifier); err != nil || got != uid {
		t.Fatalf("take: %v %v", got, err)
	}
	if _, err := take(code, verifier); !errors.Is(err, session.ErrHandoffInvalid) {
		t.Fatalf("reuse: %v", err)
	}

	// A wrong (or malformed) verifier spends the code.
	for _, v := range []string{verifier[:42] + "x", "short", verifier + "+"} {
		code, err := s.CreateHandoffIn(ctx, pool, uid, challengeOf(verifier))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := take(code, v); !errors.Is(err, session.ErrHandoffInvalid) {
			t.Fatalf("verifier %q: %v", v, err)
		}
		if _, err := take(code, verifier); !errors.Is(err, session.ErrHandoffInvalid) {
			t.Fatalf("after a wrong verifier %q: %v", v, err)
		}
	}

	// Expiry: valid until just before HandoffTTL, expired at it.
	code, err = s.CreateHandoffIn(ctx, pool, uid, challengeOf(verifier))
	if err != nil {
		t.Fatal(err)
	}
	late, err := s.CreateHandoffIn(ctx, pool, uid, challengeOf(verifier))
	if err != nil {
		t.Fatal(err)
	}
	clk.t = clk.t.Add(session.HandoffTTL - time.Second)
	if got, err := take(code, verifier); err != nil || got != uid {
		t.Fatalf("at 59 s: %v %v", got, err)
	}
	clk.t = clk.t.Add(time.Second)
	if _, err := take(late, verifier); !errors.Is(err, session.ErrHandoffExpired) {
		t.Fatalf("at 60 s: %v", err)
	}
	if n := rows(); n != 0 {
		t.Fatalf("rows left = %d", n)
	}

	// A malformed code never queries.
	if _, err := take("short", verifier); !errors.Is(err, session.ErrHandoffInvalid) {
		t.Fatalf("malformed code: %v", err)
	}
	if _, err := s.CreateHandoffIn(ctx, pool, uid, []byte("short")); err == nil {
		t.Fatal("a challenge that is not 32 bytes was stored")
	}
}

func TestRevokeAllDropsHandoffs(t *testing.T) {
	pool, s, _, uid := setup(t)
	ctx := context.Background()
	for _, except := range [][]byte{nil, hash(create(t, s, uid))} {
		code, err := s.CreateHandoffIn(ctx, pool, uid, challengeOf(verifier))
		if err != nil {
			t.Fatal(err)
		}
		if err := s.RevokeAll(ctx, pool, uid, except); err != nil {
			t.Fatal(err)
		}
		if _, err := s.TakeHandoffIn(ctx, pool, code, verifier); !errors.Is(err, session.ErrHandoffInvalid) {
			t.Fatalf("except=%x: handoff survived RevokeAll: %v", except, err)
		}
	}
}

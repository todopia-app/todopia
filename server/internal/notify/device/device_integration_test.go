//go:build integration

package device_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/identity/session"
	"todopia/server/internal/notify/device"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/push"
)

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(time.Second) // every read is later: "least recently seen" is deterministic
	return c.t
}

type env struct {
	t     *testing.T
	ctx   context.Context
	pool  *pgxpool.Pool
	qs    *q.Queries
	store *device.Store
	sess  *session.Store
	clk   *clock
}

func newEnv(t *testing.T) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	clk := &clock{t: time.Date(2026, 11, 17, 12, 0, 0, 0, time.UTC)}
	return &env{t: t, ctx: context.Background(), pool: pool, qs: q.New(pool),
		store: device.NewStore(pool, clk.now), sess: session.NewStore(pool, clk.now), clk: clk}
}

func pg(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

// user makes a user with a personal workspace (the user a member) and one session.
func (e *env) user() (uid, ws uuid.UUID, hash []byte) {
	e.t.Helper()
	uid, ws = uuid.New(), uuid.New()
	if _, err := e.qs.CreateUser(e.ctx, q.CreateUserParams{ID: pg(uid), Email: uid.String() + "@example.com"}); err != nil {
		e.t.Fatal(err)
	}
	if _, err := e.qs.CreateWorkspace(e.ctx, q.CreateWorkspaceParams{ID: pg(ws), Name: "w", Kind: "personal", OwnerID: pg(uid)}); err != nil {
		e.t.Fatal(err)
	}
	if err := e.qs.CreateMember(e.ctx, q.CreateMemberParams{WorkspaceID: pg(ws), UserID: pg(uid), Role: "owner"}); err != nil {
		e.t.Fatal(err)
	}
	return uid, ws, e.session(uid)
}

func (e *env) session(uid uuid.UUID) []byte {
	e.t.Helper()
	tok, err := e.sess.Create(e.ctx, uid)
	if err != nil {
		e.t.Fatal(err)
	}
	h := sha256.Sum256([]byte(tok))
	return h[:]
}

func (e *env) input(name string) device.Input {
	return device.Input{Endpoint: "https://fcm.googleapis.com/fcm/send/" + name, P256dh: b64(point(e.t)), Auth: b64(make([]byte, 16)), UserAgent: "Chrome"}
}

func (e *env) count(where string, args ...any) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM push_subscription "+where, args...).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func TestRegisterReassignsByEndpoint(t *testing.T) {
	e := newEnv(t)
	a, _, ha := e.user()
	b, _, hb := e.user()
	in := e.input("same")
	if err := e.store.Register(e.ctx, a, ha, in); err != nil {
		t.Fatal(err)
	}
	if err := e.store.Register(e.ctx, b, hb, in); err != nil {
		t.Fatal(err)
	}
	if n := e.count(""); n != 1 {
		t.Fatalf("rows = %d, want 1", n)
	}
	var owner uuid.UUID
	var hash []byte
	if err := e.pool.QueryRow(e.ctx, "SELECT user_id, session_hash FROM push_subscription").Scan(&owner, &hash); err != nil {
		t.Fatal(err)
	}
	if owner != b || !bytes.Equal(hash, hb) {
		t.Fatalf("row not reassigned: user %v, session %x", owner, hash)
	}
}

func TestRegisterRefusesBad(t *testing.T) {
	e := newEnv(t)
	u, _, h := e.user()
	bad := e.input("x")
	bad.Endpoint = "https://evil.com/x"
	if err := e.store.Register(e.ctx, u, h, bad); !errors.Is(err, device.ErrBadSubscription) {
		t.Fatalf("err = %v", err)
	}
	bad = e.input("x")
	bad.Auth = "short"
	if err := e.store.Register(e.ctx, u, h, bad); !errors.Is(err, device.ErrBadSubscription) {
		t.Fatalf("err = %v", err)
	}
	if n := e.count(""); n != 0 {
		t.Fatalf("rows = %d", n)
	}
}

func TestRegisterEvictsLeastRecentlySeen(t *testing.T) {
	e := newEnv(t)
	u, _, h := e.user()
	other, _, ho := e.user()
	if err := e.store.Register(e.ctx, other, ho, e.input("other")); err != nil {
		t.Fatal(err)
	}
	for i := range 20 {
		if err := e.store.Register(e.ctx, u, h, e.input(fmt.Sprint("e", i))); err != nil {
			t.Fatal(err)
		}
	}
	// A re-register of the oldest refreshes it, so the next eviction takes the second oldest.
	if err := e.store.Register(e.ctx, u, h, device.Input{Endpoint: "https://fcm.googleapis.com/fcm/send/e0", P256dh: b64(point(t)), Auth: b64(make([]byte, 16))}); err != nil {
		t.Fatal(err)
	}
	if err := e.store.Register(e.ctx, u, h, e.input("e20")); err != nil {
		t.Fatal(err)
	}
	if n := e.count("WHERE user_id = $1", u); n != device.MaxSubscriptions {
		t.Fatalf("rows = %d, want 20", n)
	}
	if n := e.count("WHERE endpoint = $1", "https://fcm.googleapis.com/fcm/send/e1"); n != 0 {
		t.Fatal("the least recently seen (e1) was kept")
	}
	if n := e.count("WHERE endpoint = $1", "https://fcm.googleapis.com/fcm/send/e0"); n != 1 {
		t.Fatal("the refreshed e0 was evicted")
	}
	if n := e.count("WHERE user_id = $1", other); n != 1 {
		t.Fatal("another user's row was evicted")
	}
}

func TestRevoke(t *testing.T) {
	e := newEnv(t)
	a, _, ha := e.user()
	b, _, hb := e.user()
	if err := e.store.Register(e.ctx, a, ha, e.input("a")); err != nil {
		t.Fatal(err)
	}
	if err := e.store.Register(e.ctx, b, hb, e.input("b")); err != nil {
		t.Fatal(err)
	}
	if err := e.store.Revoke(e.ctx, a, "https://fcm.googleapis.com/fcm/send/unknown"); err != nil {
		t.Fatalf("unknown endpoint: %v", err)
	}
	if err := e.store.Revoke(e.ctx, a, "https://fcm.googleapis.com/fcm/send/b"); err != nil { // another user's
		t.Fatal(err)
	}
	if n := e.count(""); n != 2 {
		t.Fatalf("rows = %d, another user's endpoint was deleted", n)
	}
	if err := e.store.Revoke(e.ctx, a, "https://fcm.googleapis.com/fcm/send/a"); err != nil {
		t.Fatal(err)
	}
	if n := e.count(""); n != 1 {
		t.Fatalf("rows = %d", n)
	}
}

func TestSessionAndAccountEndsCascade(t *testing.T) {
	e := newEnv(t)
	u, _, h1 := e.user()
	h2, h3 := e.session(u), e.session(u)
	for i, h := range [][]byte{h1, h2, h3} {
		if err := e.store.Register(e.ctx, u, h, e.input(fmt.Sprint("s", i))); err != nil {
			t.Fatal(err)
		}
	}
	if err := e.sess.RevokeHash(e.ctx, e.pool, h1); err != nil {
		t.Fatal(err)
	}
	if n := e.count("WHERE user_id = $1", u); n != 2 {
		t.Fatalf("after RevokeHash: %d rows, want 2", n)
	}
	if err := e.sess.RevokeAll(e.ctx, e.pool, u, h2); err != nil {
		t.Fatal(err)
	}
	if n := e.count("WHERE session_hash = $1", h2); n != 1 || e.count("") != 1 {
		t.Fatalf("after RevokeAll(except): %d rows", e.count(""))
	}
	if err := e.qs.DeleteUserSessions(e.ctx, pg(u)); err != nil {
		t.Fatal(err)
	}
	if n := e.count(""); n != 0 {
		t.Fatalf("after DeleteUserSessions: %d rows", n)
	}
}

// Account deletion runs DeleteUserSessions then DeleteUser (identity/account); the rows are gone
// with the sessions, and DeleteUser has nothing left to trip on.
func TestAccountDeletionStatements(t *testing.T) {
	e := newEnv(t)
	uid := uuid.New()
	if _, err := e.qs.CreateUser(e.ctx, q.CreateUserParams{ID: pg(uid), Email: uid.String() + "@example.com"}); err != nil {
		t.Fatal(err)
	}
	if err := e.store.Register(e.ctx, uid, e.session(uid), e.input("gone")); err != nil {
		t.Fatal(err)
	}
	if err := e.qs.DeleteUserSessions(e.ctx, pg(uid)); err != nil {
		t.Fatal(err)
	}
	if e.count("") != 0 {
		t.Fatal("DeleteUserSessions left rows")
	}
	if err := e.qs.DeleteUser(e.ctx, pg(uid)); err != nil {
		t.Fatal(err)
	}
}

func TestForWorkspace(t *testing.T) {
	e := newEnv(t)
	a, wsA, ha := e.user()
	b, wsB, hb := e.user()
	if err := e.store.Register(e.ctx, a, ha, e.input("a1")); err != nil {
		t.Fatal(err)
	}
	if err := e.store.Register(e.ctx, a, e.session(a), e.input("a2")); err != nil {
		t.Fatal(err)
	}
	if err := e.store.Register(e.ctx, b, hb, e.input("b1")); err != nil {
		t.Fatal(err)
	}
	subs, err := e.store.ForWorkspace(e.ctx, wsA)
	if err != nil {
		t.Fatal(err)
	}
	if len(subs) != 2 || subs[0].UserID != a || subs[1].UserID != a || subs[0].Kind != "webpush" || len(subs[0].P256dh) != 65 || len(subs[0].Auth) != 16 {
		t.Fatalf("workspace A: %+v", subs)
	}
	subs, err = e.store.ForWorkspace(e.ctx, wsB)
	if err != nil || len(subs) != 1 || subs[0].UserID != b {
		t.Fatalf("workspace B: %+v, %v", subs, err)
	}
}

// stub is a Transport: it records the sends and answers per endpoint.
type stub struct {
	mu    sync.Mutex
	sent  []string
	fail  map[string]error
	delay time.Duration
	live  atomic.Int32
	peak  atomic.Int32
}

func (s *stub) Send(ctx context.Context, sub device.Subscription, _ []byte, _ push.Options) error {
	n := s.live.Add(1)
	defer s.live.Add(-1)
	for p := s.peak.Load(); n > p && !s.peak.CompareAndSwap(p, n); p = s.peak.Load() {
	}
	if s.delay > 0 {
		select {
		case <-time.After(s.delay):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sent = append(s.sent, sub.Endpoint)
	return s.fail[sub.Endpoint]
}

func logger() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

func TestRegisterWithAGoneSession(t *testing.T) {
	e := newEnv(t)
	u, _, h := e.user()
	if err := e.sess.RevokeHash(e.ctx, e.pool, h); err != nil {
		t.Fatal(err)
	}
	if err := e.store.Register(e.ctx, u, h, e.input("x")); !errors.Is(err, device.ErrNoSession) {
		t.Fatalf("err = %v, want ErrNoSession", err)
	}
}

func TestRegisterStripsNULFromTheUserAgent(t *testing.T) {
	e := newEnv(t)
	u, _, h := e.user()
	in := e.input("nul")
	in.UserAgent = "Chr\x00ome"
	if err := e.store.Register(e.ctx, u, h, in); err != nil {
		t.Fatal(err)
	}
	if n := e.count("WHERE user_agent = 'Chrome'"); n != 1 {
		t.Fatalf("rows with the stripped agent = %d", n)
	}
}

func TestForWorkspaceSkipsAnExpiredSession(t *testing.T) {
	e := newEnv(t)
	u, ws, h := e.user()
	if err := e.store.Register(e.ctx, u, h, e.input("old")); err != nil {
		t.Fatal(err)
	}
	if err := e.store.Register(e.ctx, u, e.session(u), e.input("live")); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, "UPDATE session SET expires_at = now() - interval '1 minute' WHERE token_hash = $1", h); err != nil {
		t.Fatal(err)
	}
	subs, err := e.store.ForWorkspace(e.ctx, ws)
	if err != nil || len(subs) != 1 || subs[0].Endpoint != "https://fcm.googleapis.com/fcm/send/live" {
		t.Fatalf("subs = %+v, %v", subs, err)
	}
}

func TestToWorkspace(t *testing.T) {
	e := newEnv(t)
	u, ws, h := e.user()
	for _, n := range []string{"ok", "gone", "boom"} {
		if err := e.store.Register(e.ctx, u, h, e.input(n)); err != nil {
			t.Fatal(err)
		}
	}
	ep := func(n string) string { return "https://fcm.googleapis.com/fcm/send/" + n }
	tr := &stub{fail: map[string]error{ep("gone"): push.ErrGone, ep("boom"): &push.StatusError{Code: 500}}}
	var logs bytes.Buffer
	d := &device.Deliverer{Store: e.store, Transports: map[string]device.Transport{"webpush": tr}, Log: slog.New(slog.NewTextHandler(&logs, nil))}
	if err := d.ToWorkspace(e.ctx, ws, device.Message{Payload: []byte(`{}`)}); err != nil {
		t.Fatal(err)
	}
	var boomID uuid.UUID
	if err := e.pool.QueryRow(e.ctx, "SELECT id FROM push_subscription WHERE endpoint = $1", ep("boom")).Scan(&boomID); err != nil {
		t.Fatal(err)
	}
	if out := logs.String(); !strings.Contains(out, "send failed") || !strings.Contains(out, boomID.String()) || strings.Contains(out, "fcm.googleapis.com/fcm/send/") {
		t.Fatalf("log must name the row id and never the endpoint:\n%s", out)
	}
	if len(tr.sent) != 3 {
		t.Fatalf("sent to %d, want 3", len(tr.sent))
	}
	if n := e.count("WHERE endpoint = $1", ep("gone")); n != 0 {
		t.Error("the gone subscription was kept")
	}
	if e.count("WHERE endpoint = $1", ep("boom")) != 1 || e.count("WHERE endpoint = $1", ep("ok")) != 1 {
		t.Error("a 500 or a success deleted its row")
	}
}

func TestToWorkspaceSkipsAKindWithoutTransport(t *testing.T) {
	e := newEnv(t)
	u, ws, h := e.user()
	if err := e.store.Register(e.ctx, u, h, e.input("a")); err != nil {
		t.Fatal(err)
	}
	d := &device.Deliverer{Store: e.store, Transports: map[string]device.Transport{}, Log: logger()}
	if err := d.ToWorkspace(e.ctx, ws, device.Message{Payload: []byte(`{}`)}); err != nil {
		t.Fatal(err)
	}
	if e.count("") != 1 {
		t.Error("a skipped subscription was deleted")
	}
}

func TestToWorkspaceIsConcurrentAndBounded(t *testing.T) {
	e := newEnv(t)
	u, ws, h := e.user()
	for i := range 10 {
		if err := e.store.Register(e.ctx, u, h, e.input(fmt.Sprint("c", i))); err != nil {
			t.Fatal(err)
		}
	}
	tr := &stub{delay: 100 * time.Millisecond}
	d := &device.Deliverer{Store: e.store, Transports: map[string]device.Transport{"webpush": tr}, Log: logger()}
	start := time.Now()
	if err := d.ToWorkspace(e.ctx, ws, device.Message{Payload: []byte(`{}`)}); err != nil {
		t.Fatal(err)
	}
	if took := time.Since(start); took > 600*time.Millisecond || tr.peak.Load() < 5 {
		t.Fatalf("10 sends of 100 ms took %v, peak %d: not concurrent", took, tr.peak.Load())
	}
	// A hung transport is cut at Timeout.
	hung := &stub{delay: time.Minute}
	d = &device.Deliverer{Store: e.store, Transports: map[string]device.Transport{"webpush": hung}, Log: logger(), Timeout: 50 * time.Millisecond}
	start = time.Now()
	if err := d.ToWorkspace(e.ctx, ws, device.Message{Payload: []byte(`{}`)}); err != nil {
		t.Fatal(err)
	}
	if time.Since(start) > 2*time.Second {
		t.Fatal("Timeout did not cut the sends")
	}
	if e.count("") != 10 {
		t.Error("a timed-out send deleted its row")
	}
}

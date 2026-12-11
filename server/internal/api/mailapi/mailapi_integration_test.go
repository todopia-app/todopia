//go:build integration

package mailapi_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/api/mailapi"
	"todopia/server/internal/api/router"
	"todopia/server/internal/billing/lifecycle"
	"todopia/server/internal/notify/weekly"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/mailtoken"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

var key = config.SecretKey("unsubscribe key for tests, 32 by")

// recorder is the engine's publisher: the changes a connected client's stream would receive.
type recorder struct {
	mu  sync.Mutex
	got []*pb.Change
}

func (r *recorder) Publish(_ uuid.UUID, cs []*pb.Change) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.got = append(r.got, cs...)
}
func (r *recorder) Reset(uuid.UUID) {}

func (r *recorder) settingsChanges() (n int, off bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, c := range r.got {
		if c.GetUserSettings() != nil {
			n++
			off = c.GetUserSettings().GetWeeklyReportOff()
		}
	}
	return n, off
}

type env struct {
	t    *testing.T
	ctx  context.Context
	pool *pgxpool.Pool
	pub  *recorder
	h    http.Handler
}

func newEnv(t *testing.T) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	pub := &recorder{}
	eng := engine.New(pool, entity.Default(entity.Options{}), pub, time.Now)
	h := router.New(router.Deps{Mail: &mailapi.Deps{Engine: eng, DB: pool, Key: key}})
	return &env{t: t, ctx: context.Background(), pool: pool, pub: pub, h: h}
}

func (e *env) newUser() uuid.UUID {
	e.t.Helper()
	user := uuid.New()
	if _, err := q.New(e.pool).CreateUser(e.ctx, q.CreateUserParams{ID: pgtype.UUID{Bytes: user, Valid: true}, Email: user.String() + "@example.test"}); err != nil {
		e.t.Fatal(err)
	}
	eng := engine.New(e.pool, entity.Default(entity.Options{}), nil, time.Now)
	if _, err := eng.CreatePersonalWorkspace(e.ctx, user); err != nil {
		e.t.Fatal(err)
	}
	return user
}

func (e *env) do(method, target string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, method, target, strings.NewReader("List-Unsubscribe=One-Click"))
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

func (e *env) off(user uuid.UUID) bool {
	e.t.Helper()
	var b bool
	if err := e.pool.QueryRow(e.ctx, "SELECT weekly_report_off FROM user_settings WHERE user_id = $1", user).Scan(&b); err != nil {
		e.t.Fatal(err)
	}
	return b
}

func (e *env) changes(user uuid.UUID) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM changes c JOIN workspace w ON w.id = c.workspace_id WHERE w.owner_id = $1", user).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func link(user uuid.UUID) string {
	return weekly.UnsubscribeURL("", key, user)
}

func TestWeeklyUnsubscribeGetChangesNothing(t *testing.T) {
	e := newEnv(t)
	u := e.newUser()
	before := e.changes(u)
	for _, m := range []string{http.MethodGet, http.MethodHead} {
		rec := e.do(m, link(u))
		if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s = %d %v", m, rec.Code, rec.Header())
		}
		if m == http.MethodGet && !strings.Contains(rec.Body.String(), `<form method="post"`) {
			t.Fatalf("no confirm form: %s", rec.Body.String())
		}
	}
	if e.off(u) || e.changes(u) != before {
		t.Fatal("a GET changed something")
	}
}

func TestWeeklyUnsubscribePost(t *testing.T) {
	e := newEnv(t)
	u, other := e.newUser(), e.newUser()
	rec := e.do(http.MethodPost, link(u))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "unsubscribed") {
		t.Fatalf("POST = %d %s", rec.Code, rec.Body.String())
	}
	if !e.off(u) || e.off(other) {
		t.Fatalf("off: user %v, other %v", e.off(u), e.off(other))
	}
	if n, off := e.pub.settingsChanges(); n != 1 || !off {
		t.Fatalf("the change stream got %d user_settings changes (off %v), want 1 with weekly_report_off", n, off)
	}
}

func TestWeeklyUnsubscribeTwice(t *testing.T) {
	e := newEnv(t)
	u := e.newUser()
	if rec := e.do(http.MethodPost, link(u)); rec.Code != http.StatusOK {
		t.Fatalf("first = %d", rec.Code)
	}
	before := e.changes(u)
	if rec := e.do(http.MethodPost, link(u)); rec.Code != http.StatusOK {
		t.Fatalf("second = %d", rec.Code)
	}
	if e.changes(u) != before || !e.off(u) {
		t.Fatalf("the second POST wrote a change (%d -> %d)", before, e.changes(u))
	}
}

func TestWeeklyUnsubscribeBadToken(t *testing.T) {
	e := newEnv(t)
	u := e.newUser()
	before := e.changes(u)
	good := mailtoken.Token(key, weekly.UnsubscribeDomain, u)
	// The MAC's last characters changed (a token that already ends in "AA" — 1 in 256 — gets "BA" instead).
	tampered := good[:len(good)-2] + "AA"
	if tampered == good {
		tampered = good[:len(good)-2] + "BA"
	}
	for _, bad := range []string{"", "?t=", "?t=forged", "?t=" + url.QueryEscape(tampered)} {
		for _, m := range []string{http.MethodGet, http.MethodPost} {
			rec := e.do(m, weekly.UnsubscribePath+bad)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("%s %q = %d, want 400", m, bad, rec.Code)
			}
		}
	}
	if e.off(u) || e.changes(u) != before {
		t.Fatal("a bad token changed something")
	}
}

func TestLifecycleTokenRejected(t *testing.T) {
	e := newEnv(t)
	u := e.newUser()
	before := e.changes(u)
	tok := lifecycle.Token([]byte(key), u)
	for _, m := range []string{http.MethodGet, http.MethodPost} {
		if rec := e.do(m, weekly.UnsubscribePath+"?t="+url.QueryEscape(tok)); rec.Code != http.StatusBadRequest {
			t.Fatalf("%s lifecycle token = %d, want 400", m, rec.Code)
		}
	}
	if e.off(u) || e.changes(u) != before {
		t.Fatal("a lifecycle token changed something")
	}
}

// limitedEnv is newEnv with the rate limits on.
func limitedEnv(t *testing.T) *env {
	t.Helper()
	e := newEnv(t)
	eng := engine.New(e.pool, entity.Default(entity.Options{}), e.pub, time.Now)
	e.h = router.New(router.Deps{Mail: &mailapi.Deps{Engine: eng, DB: e.pool, Key: key, Limits: ratelimit.New(time.Now)}})
	return e
}

// Gmail's one-click POSTs come from a few shared addresses: a valid token's POST is limited per token and address,
// so many users unsubscribing through one address are not refused. A GET and a bad token stay limited per address.
func TestWeeklyUnsubscribeRateLimit(t *testing.T) {
	e := limitedEnv(t)
	for i := range 31 {
		u := e.newUser()
		if rec := e.do(http.MethodPost, link(u)); rec.Code != http.StatusOK {
			t.Fatalf("valid POST %d from one address = %d, want 200", i+1, rec.Code)
		}
	}
	u := e.newUser()
	for i := range 31 {
		rec := e.do(http.MethodGet, link(u))
		if want := map[bool]int{true: http.StatusTooManyRequests, false: http.StatusOK}[i == 30]; rec.Code != want {
			t.Fatalf("GET %d from one address = %d, want %d", i+1, rec.Code, want)
		}
	}
	e = limitedEnv(t)
	for i := range 31 {
		rec := e.do(http.MethodPost, weekly.UnsubscribePath+"?t=forged")
		if want := map[bool]int{true: http.StatusTooManyRequests, false: http.StatusBadRequest}[i == 30]; rec.Code != want {
			t.Fatalf("bad-token POST %d from one address = %d, want %d", i+1, rec.Code, want)
		}
	}
}

//go:build integration

package calendarapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/api/calendarapi"
	"todopia/server/internal/api/router"
	"todopia/server/internal/calendars/connect"
	"todopia/server/internal/calendars/google"
	"todopia/server/internal/calendars/google/googletest"
	"todopia/server/internal/calendars/icloud"
	"todopia/server/internal/calendars/icloud/icloudtest"
	"todopia/server/internal/calendars/link"
	"todopia/server/internal/calendars/link/linktest"
	"todopia/server/internal/calendars/provider"
	"todopia/server/internal/calendars/syncer"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/platform/secretbox"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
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

func (c *clock) add(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

type env struct {
	host     *linktest.Server
	apple    *icloudtest.Server
	t        *testing.T
	ctx      context.Context
	pool     *pgxpool.Pool
	eng      *engine.Engine
	clk      *clock
	g        *googletest.Server
	sessions *session.Store
	svc      *connect.Service
	loop     *syncer.Loop
	h        http.Handler
	// The signed-in user, their personal workspace and session; and another user with theirs.
	user, ws   uuid.UUID
	tok        string
	other, ows uuid.UUID
	otherTok   string
}

type setup struct {
	off, limits bool
}

type option func(*setup)

// calendarsOff mounts the routes with neither the connect flow nor the loop (no key or no Google client).
func calendarsOff(s *setup) { s.off = true }

func withLimits(s *setup) { s.limits = true }

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func newEnv(t *testing.T, opts ...option) *env {
	t.Helper()
	var s setup
	for _, o := range opts {
		o(&s)
	}
	pool := dbtest.Pool(t)
	e := &env{t: t, ctx: context.Background(), pool: pool, clk: &clock{t: time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)}, g: googletest.New(t)}
	e.g.Clock = e.clk.now
	e.eng = engine.New(pool, entity.Default(entity.Options{}), nil, e.clk.now)
	e.eng.OnApply(syncer.Hook)
	e.sessions = session.NewStore(pool, e.clk.now)
	box, err := secretbox.New(map[string][]byte{"k1": bytes.Repeat([]byte{7}, 32)}, "k1")
	if err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.DiscardHandler)
	client := &google.Client{HTTP: &http.Client{Timeout: 5 * time.Second}, APIBase: e.g.URL(), TokenURL: e.g.TokenURL(), RevokeURL: e.g.RevokeURL()}
	e.host = linktest.New(t)
	links := link.New(e.host.Client())
	e.apple = icloudtest.New(t)
	cloud := icloud.New(e.apple.Transport())
	e.loop = &syncer.Loop{S: &syncer.Syncer{Pool: pool, Engine: e.eng, Box: box, Now: e.clk.now, Log: log,
		Providers: map[string]provider.Provider{"google": &google.Provider{Client: client, Now: e.clk.now}, "link": links, "icloud": cloud}}}
	e.svc = connect.New(connect.Config{
		Pool: pool, Engine: e.eng, Box: box, Jobs: e.loop, Now: e.clk.now, Log: log, Links: links, ICloud: cloud,
		ClientID: "client-id", ClientSecret: "client-secret", RedirectURL: origin + "/api/calendars/google/callback",
		AuthURL: e.g.AuthURL(), TokenURL: e.g.TokenURL(), Issuer: e.g.URL(), JWKSURL: e.g.JWKSURL(),
	})
	d := &calendarapi.Deps{Engine: e.eng, DB: pool, Now: e.clk.now, PublicOrigin: origin, Log: log}
	if !s.off {
		d.Connect, d.Jobs = e.svc, e.loop
	}
	if s.limits {
		d.Limits = ratelimit.New(e.clk.now)
	}
	e.h = router.New(router.Deps{Sessions: e.sessions, Calendars: d})
	e.user, e.ws, e.tok = e.newUser()
	e.other, e.ows, e.otherTok = e.newUser()
	return e
}

// newUser creates a user with a personal workspace and a session.
func (e *env) newUser() (user, ws uuid.UUID, tok string) {
	e.t.Helper()
	user = uuid.New()
	if _, err := q.New(e.pool).CreateUser(e.ctx, q.CreateUserParams{ID: pgu(user), Email: user.String() + "@example.test"}); err != nil {
		e.t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspace(e.ctx, user)
	if err != nil {
		e.t.Fatal(err)
	}
	if tok, err = e.sessions.Create(e.ctx, user); err != nil {
		e.t.Fatal(err)
	}
	return user, ws, tok
}

// do sends a request with the given Origin ("" = none), session token ("" = none) and headers (pairs).
func (e *env) do(method, path, org, tok string, headers ...string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, method, path, nil)
	if org != "" {
		req.Header.Set("Origin", org)
	}
	if tok != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: tok})
	}
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

// errorCode is the {"error":"…"} of a JSON answer.
func errorCode(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var body struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body %q: %v", rec.Body.String(), err)
	}
	return body.Error
}

// consent starts a connect through the route for the user's session, follows Google's consent like
// a browser and returns the callback URL Google sends the browser back to.
func (e *env) consent(ws uuid.UUID, tok string) string {
	e.t.Helper()
	rec := e.do(http.MethodGet, "/api/calendars/google/connect?ws="+ws.String(), "", tok)
	if rec.Code != http.StatusFound {
		e.t.Fatalf("connect = %d %s", rec.Code, rec.Body.String())
	}
	c := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequestWithContext(e.ctx, http.MethodGet, rec.Header().Get("Location"), nil)
	if err != nil {
		e.t.Fatal(err)
	}
	resp, err := c.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	_ = resp.Body.Close()
	back, err := url.Parse(resp.Header.Get("Location"))
	if err != nil || !strings.HasPrefix(back.String(), origin+"/api/calendars/google/callback?") {
		e.t.Fatalf("Google returned to %q", resp.Header.Get("Location"))
	}
	return back.RequestURI()
}

// connectAs runs a whole connect for the session and returns where the callback sent the browser.
func (e *env) connectAs(ws uuid.UUID, tok string) string {
	e.t.Helper()
	rec := e.do(http.MethodGet, e.consent(ws, tok), "", tok)
	if rec.Code != http.StatusFound {
		e.t.Fatalf("callback = %d %s", rec.Code, rec.Body.String())
	}
	return rec.Header().Get("Location")
}

// account is the user's one connected account in ws.
func (e *env) account(ws uuid.UUID) uuid.UUID {
	e.t.Helper()
	var id pgtype.UUID
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM calendar_account WHERE workspace_id = $1`, pgu(ws)).Scan(&id); err != nil {
		e.t.Fatal(err)
	}
	return uuid.UUID(id.Bytes)
}

// listDue is when the account's list job is due.
func (e *env) listDue(account uuid.UUID) time.Time {
	e.t.Helper()
	var due time.Time
	if err := e.pool.QueryRow(e.ctx, `SELECT due_at FROM calendar_job WHERE target_id = $1 AND kind = 'list'`, pgu(account)).Scan(&due); err != nil {
		e.t.Fatal(err)
	}
	return due
}

func TestConnectRedirects(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	rec := e.do(http.MethodGet, "/api/calendars/google/connect?ws="+e.ws.String(), "", e.tok)
	if rec.Code != http.StatusFound {
		t.Fatalf("connect = %d %s", rec.Code, rec.Body.String())
	}
	loc, err := url.Parse(rec.Header().Get("Location"))
	if err != nil || !strings.HasPrefix(loc.String(), e.g.AuthURL()+"?") {
		t.Fatalf("Location = %q", rec.Header().Get("Location"))
	}
	if got := loc.Query().Get("redirect_uri"); got != origin+"/api/calendars/google/callback" {
		t.Fatalf("redirect_uri = %q", got)
	}
	var user pgtype.UUID
	if err := e.pool.QueryRow(e.ctx, `SELECT user_id FROM calendar_connect WHERE state = $1`, loc.Query().Get("state")).Scan(&user); err != nil {
		t.Fatalf("state not stored: %v", err)
	}
	if uuid.UUID(user.Bytes) != e.user {
		t.Fatalf("state stored for %v", uuid.UUID(user.Bytes))
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("Cache-Control = %q", cc)
	}

	if rec := e.do(http.MethodGet, "/api/calendars/google/connect?ws="+e.ws.String(), "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("signed out = %d", rec.Code)
	}
	if rec := e.do(http.MethodGet, "/api/calendars/google/connect?ws="+e.ows.String(), "", e.tok); rec.Code != http.StatusForbidden || errorCode(t, rec) != "forbidden" {
		t.Fatalf("another workspace = %d %s", rec.Code, rec.Body.String())
	}
	if rec := e.do(http.MethodGet, "/api/calendars/google/connect?ws=nope", "", e.tok); rec.Code != http.StatusBadRequest || errorCode(t, rec) != "bad_workspace" {
		t.Fatalf("bad workspace = %d %s", rec.Code, rec.Body.String())
	}
}

// Every way a connect ends sends the browser back to the app with its result in the fragment.
func TestCallbackResults(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	fragment := func(r connect.Result) string { return "/app/#calendars=" + string(r) }

	if got := e.connectAs(e.ws, e.tok); got != fragment(connect.Connected) {
		t.Fatalf("connected → %q", got)
	}
	acc := e.account(e.ws)
	if due := e.listDue(acc); due.After(e.clk.now()) {
		t.Fatalf("the new account's list job is due at %v", due)
	}

	e.g.AuthError = "access_denied"
	if got := e.connectAs(e.ws, e.tok); got != fragment(connect.Denied) {
		t.Fatalf("denied → %q", got)
	}
	e.g.AuthError = "admin_policy_enforced"
	if got := e.connectAs(e.ws, e.tok); got != fragment(connect.AdminBlocked) {
		t.Fatalf("admin blocked → %q", got)
	}
	e.g.AuthError = ""

	e.g.Subject, e.g.Scopes = "google-sub-2", "openid email"
	if got := e.connectAs(e.ws, e.tok); got != fragment(connect.ScopeMissing) {
		t.Fatalf("scope missing → %q", got)
	}
	e.g.Scopes = ""

	for i := 2; i <= connect.MaxAccounts; i++ {
		e.g.Subject = fmt.Sprintf("google-sub-%d", i)
		if got := e.connectAs(e.ws, e.tok); got != fragment(connect.Connected) {
			t.Fatalf("account %d → %q", i, got)
		}
	}
	e.g.Subject = "google-sub-6"
	if got := e.connectAs(e.ws, e.tok); got != fragment(connect.Limit) {
		t.Fatalf("the sixth account → %q", got)
	}

	// A state started by another person, a state used twice and a callback without a session are expired.
	e.g.Subject = "google-sub-1"
	cb := e.consent(e.ows, e.otherTok)
	if rec := e.do(http.MethodGet, cb, "", e.tok); rec.Header().Get("Location") != fragment(connect.Expired) {
		t.Fatalf("another person's state → %d %q", rec.Code, rec.Header().Get("Location"))
	}
	if rec := e.do(http.MethodGet, cb, "", e.otherTok); rec.Header().Get("Location") != fragment(connect.Expired) {
		t.Fatalf("a used state → %d %q", rec.Code, rec.Header().Get("Location"))
	}
	cb = e.consent(e.ows, e.otherTok)
	if rec := e.do(http.MethodGet, cb, "", ""); rec.Code != http.StatusFound || rec.Header().Get("Location") != fragment(connect.Expired) {
		t.Fatalf("no session → %d %q", rec.Code, rec.Header().Get("Location"))
	}
	if rec := e.do(http.MethodGet, "/api/calendars/google/callback?state=unknown&code=x", "", e.tok); rec.Header().Get("Location") != fragment(connect.Expired) {
		t.Fatalf("an unknown state → %d %q", rec.Code, rec.Header().Get("Location"))
	}
}

// Google's push is always answered 200, whatever it carries; only a channel of ours with its token
// makes work due.
func TestNotifyAlways200(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.connectAs(e.ws, e.tok)
	acc := e.account(e.ws)
	far := e.clk.now().Add(time.Hour)
	channel, token := uuid.New(), "channel-token"
	if _, err := e.pool.Exec(e.ctx, `UPDATE calendar_account_secret SET channel_id = $1, channel_token = $2, channel_expires_at = $3 WHERE account_id = $4`,
		pgu(channel), token, far, pgu(acc)); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `UPDATE calendar_job SET due_at = $1`, far); err != nil {
		t.Fatal(err)
	}
	notify := func(headers ...string) {
		t.Helper()
		if rec := e.do(http.MethodPost, "/api/calendars/google/notify", "", "", headers...); rec.Code != http.StatusOK {
			t.Fatalf("notify %v = %d", headers, rec.Code)
		}
	}
	notify()
	notify("X-Goog-Channel-ID", "not-a-uuid", "X-Goog-Channel-Token", token, "X-Goog-Resource-State", "exists")
	notify("X-Goog-Channel-ID", uuid.NewString(), "X-Goog-Channel-Token", token, "X-Goog-Resource-State", "exists")
	notify("X-Goog-Channel-ID", channel.String(), "X-Goog-Channel-Token", "wrong", "X-Goog-Resource-State", "exists")
	notify("X-Goog-Channel-ID", channel.String(), "X-Goog-Channel-Token", token, "X-Goog-Resource-State", "sync")
	if due := e.listDue(acc); !due.Equal(far) {
		t.Fatalf("a refused push made the list due at %v", due)
	}
	notify("X-Goog-Channel-ID", channel.String(), "X-Goog-Channel-Token", token, "X-Goog-Resource-State", "exists")
	if due := e.listDue(acc); due.After(e.clk.now()) {
		t.Fatalf("the push left the list due at %v", due)
	}
}

func TestRefreshRateLimited(t *testing.T) {
	t.Parallel()
	e := newEnv(t, withLimits)
	e.connectAs(e.ws, e.tok)
	acc := e.account(e.ws)
	far := e.clk.now().Add(time.Hour)
	if _, err := e.pool.Exec(e.ctx, `UPDATE calendar_job SET due_at = $1`, far); err != nil {
		t.Fatal(err)
	}
	path := "/api/calendars/accounts/" + acc.String() + "/refresh?ws=" + e.ws.String()
	if rec := e.do(http.MethodPost, path, origin, e.tok); rec.Code != http.StatusNoContent {
		t.Fatalf("refresh = %d %s", rec.Code, rec.Body.String())
	}
	if due := e.listDue(acc); due.After(e.clk.now()) {
		t.Fatalf("refresh left the list due at %v", due)
	}
	e.clk.add(30 * time.Second)
	rec := e.do(http.MethodPost, path, origin, e.tok)
	if rec.Code != http.StatusTooManyRequests || errorCode(t, rec) != "rate_limited" || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("a second refresh within a minute = %d %s", rec.Code, rec.Body.String())
	}
	e.clk.add(31 * time.Second)
	if rec := e.do(http.MethodPost, path, origin, e.tok); rec.Code != http.StatusNoContent {
		t.Fatalf("a refresh a minute later = %d %s", rec.Code, rec.Body.String())
	}
	if rec := e.do(http.MethodPost, "/api/calendars/accounts/"+acc.String()+"/refresh?ws="+e.ows.String(), origin, e.otherTok); rec.Code != http.StatusNotFound {
		t.Fatalf("another person's refresh = %d %s", rec.Code, rec.Body.String())
	}
	if rec := e.do(http.MethodPost, "/api/calendars/accounts/nope/refresh?ws="+e.ws.String(), origin, e.tok); rec.Code != http.StatusNotFound {
		t.Fatalf("a malformed id = %d %s", rec.Code, rec.Body.String())
	}
}

func TestDisconnectForeign404(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.connectAs(e.ws, e.tok)
	acc := e.account(e.ws)
	if rec := e.do(http.MethodDelete, "/api/calendars/accounts/"+acc.String()+"?ws="+e.ows.String(), origin, e.otherTok); rec.Code != http.StatusNotFound || errorCode(t, rec) != "not_found" {
		t.Fatalf("another person's disconnect = %d %s", rec.Code, rec.Body.String())
	}
	if rec := e.do(http.MethodDelete, "/api/calendars/accounts/"+acc.String()+"?ws="+e.ws.String(), origin, e.otherTok); rec.Code != http.StatusForbidden {
		t.Fatalf("a disconnect in another person's workspace = %d %s", rec.Code, rec.Body.String())
	}
	if rec := e.do(http.MethodDelete, "/api/calendars/accounts/"+acc.String()+"?ws="+e.ws.String(), origin, e.tok); rec.Code != http.StatusNoContent {
		t.Fatalf("disconnect = %d %s", rec.Code, rec.Body.String())
	}
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM calendar_account`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("accounts left = %d (%v)", n, err)
	}
	if rec := e.do(http.MethodDelete, "/api/calendars/accounts/"+acc.String()+"?ws="+e.ws.String(), origin, e.tok); rec.Code != http.StatusNotFound {
		t.Fatalf("a second disconnect = %d %s", rec.Code, rec.Body.String())
	}
}

func TestCalendarsOff503(t *testing.T) {
	t.Parallel()
	e := newEnv(t, calendarsOff)
	acc := uuid.NewString()
	for _, r := range []struct{ method, path string }{
		{http.MethodGet, "/api/calendars/google/connect?ws=" + e.ws.String()},
		{http.MethodGet, "/api/calendars/google/callback?state=s&code=c"},
		{http.MethodPost, "/api/calendars/accounts/" + acc + "/refresh?ws=" + e.ws.String()},
		{http.MethodDelete, "/api/calendars/accounts/" + acc + "?ws=" + e.ws.String()},
	} {
		rec := e.do(r.method, r.path, origin, e.tok)
		if rec.Code != http.StatusServiceUnavailable || errorCode(t, rec) != "calendars_off" {
			t.Fatalf("%s %s = %d %s", r.method, r.path, rec.Code, rec.Body.String())
		}
	}
	if rec := e.do(http.MethodPost, "/api/calendars/google/notify", "", "", "X-Goog-Channel-ID", uuid.NewString()); rec.Code != http.StatusOK {
		t.Fatalf("notify = %d", rec.Code)
	}
}

func TestOriginCheckedOnWrites(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.connectAs(e.ws, e.tok)
	acc := e.account(e.ws).String()
	for _, r := range []struct{ method, path string }{
		{http.MethodPost, "/api/calendars/accounts/" + acc + "/refresh?ws=" + e.ws.String()},
		{http.MethodDelete, "/api/calendars/accounts/" + acc + "?ws=" + e.ws.String()},
	} {
		for _, org := range []string{"", "https://evil.example"} {
			rec := e.do(r.method, r.path, org, e.tok)
			if rec.Code != http.StatusForbidden || errorCode(t, rec) != "forbidden_origin" {
				t.Fatalf("%s %s from %q = %d %s", r.method, r.path, org, rec.Code, rec.Body.String())
			}
		}
	}
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM calendar_account`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("accounts = %d (%v)", n, err)
	}
}

// Google may answer an admin's block as access_denied with error_subtype=admin_policy_enforced: the admin's message,
// not the quiet "denied" (final review Minor 12).
func TestCallbackAdminBlockBySubtype(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.g.AuthError = "access_denied"
	cb := e.consent(e.ws, e.tok) + "&error_subtype=admin_policy_enforced"
	if rec := e.do(http.MethodGet, cb, "", e.tok); rec.Header().Get("Location") != "/app/#calendars=admin_blocked" {
		t.Fatalf("an admin's block by subtype → %d %q", rec.Code, rec.Header().Get("Location"))
	}
}

// Google's push is limited as a whole before any lookup: a flood of unknown channel ids costs no database work and
// no bucket per id, and is still answered 200 (final review Minor 4).
func TestNotifyFloodIsLimitedBeforeTheLookup(t *testing.T) {
	t.Parallel()
	e := newEnv(t, withLimits)
	e.connectAs(e.ws, e.tok)
	acc := e.account(e.ws)
	channel, token := uuid.New(), "channel-token"
	far := e.clk.now().Add(time.Hour)
	if _, err := e.pool.Exec(e.ctx, `UPDATE calendar_account_secret SET channel_id = $1, channel_token = $2, channel_expires_at = $3 WHERE account_id = $4`,
		pgu(channel), token, far, pgu(acc)); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `UPDATE calendar_job SET due_at = $1`, far); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < calendarapi.NotifyPerMinute; i++ {
		if rec := e.do(http.MethodPost, "/api/calendars/google/notify", "", "", "X-Goog-Channel-ID", uuid.NewString(), "X-Goog-Channel-Token", "x"); rec.Code != http.StatusOK {
			t.Fatalf("flood push %d = %d", i, rec.Code)
		}
	}
	// Over the minute's budget even a real channel's push is answered 200 and ignored (the safety poll covers it).
	if rec := e.do(http.MethodPost, "/api/calendars/google/notify", "", "", "X-Goog-Channel-ID", channel.String(), "X-Goog-Channel-Token", token, "X-Goog-Resource-State", "exists"); rec.Code != http.StatusOK {
		t.Fatalf("push = %d", rec.Code)
	}
	if due := e.listDue(acc); !due.Equal(far) {
		t.Fatalf("a push over the limit made the list due at %v", due)
	}
	e.clk.add(time.Minute)
	e.do(http.MethodPost, "/api/calendars/google/notify", "", "", "X-Goog-Channel-ID", channel.String(), "X-Goog-Channel-Token", token, "X-Goog-Resource-State", "exists")
	if due := e.listDue(acc); due.After(e.clk.now()) {
		t.Fatalf("a push a minute later left the list due at %v", due)
	}
}

// setAccessUntil writes the signed-in workspace's entitlement row as the billing block would: a trial ending at until,
// or (nil) a lifetime.
func (e *env) setAccessUntil(until *time.Time) {
	e.t.Helper()
	plan := "lifetime"
	if until != nil {
		plan = "trial"
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan, access_until) VALUES ($1, $2, $1, $3, $4)
		ON CONFLICT (id) DO UPDATE SET plan = EXCLUDED.plan, access_until = EXCLUDED.access_until`, e.user, e.ws, plan, until); err != nil {
		e.t.Fatal(err)
	}
}

// Without access (billing spec §5.3) a connect answers 402 payment_required before anything is stored; the payment
// brings it back.
func TestConnectNoAccess402(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	ended := e.clk.now() // access ends at access_until itself
	e.setAccessUntil(&ended)
	rec := e.do(http.MethodGet, "/api/calendars/google/connect?ws="+e.ws.String(), "", e.tok)
	if rec.Code != http.StatusPaymentRequired || errorCode(t, rec) != "payment_required" || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("connect without access = %d %s %v", rec.Code, rec.Body.String(), rec.Header())
	}
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM calendar_connect`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("calendar_connect rows = %d (%v), want none", n, err)
	}

	e.setAccessUntil(nil)
	if rec := e.do(http.MethodGet, "/api/calendars/google/connect?ws="+e.ws.String(), "", e.tok); rec.Code != http.StatusFound {
		t.Fatalf("connect after payment = %d %s", rec.Code, rec.Body.String())
	}
}

// setChill writes the workspace's entitlement at the Chill level: access without an end, the full version over (ADR 0110).
func (e *env) setChill(fullUntil time.Time) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan, full_until) VALUES ($1, $2, $1, 'chill', $3)
		ON CONFLICT (id) DO UPDATE SET plan = 'chill', access_until = NULL, full_until = EXCLUDED.full_until`, e.user, e.ws, fullUntil); err != nil {
		e.t.Fatal(err)
	}
}

// At the Chill level every way to connect a calendar answers 402 full_version before anything is stored, and so does a
// refresh; while the full version runs, they work.
func TestConnectChill402(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.setChill(e.clk.now())
	ws := "?ws=" + e.ws.String()
	for _, r := range []struct{ method, path, body string }{
		{http.MethodGet, "/api/calendars/google/connect" + ws, ""},
		{http.MethodPost, "/api/calendars/link" + ws, `{"url":"https://example.test/a.ics"}`},
		{http.MethodPost, "/api/calendars/icloud" + ws, `{"email":"a@example.test","password":"x"}`},
		{http.MethodPut, "/api/calendars/accounts/" + uuid.NewString() + "/link" + ws, `{"url":"https://example.test/a.ics"}`},
		{http.MethodPost, "/api/calendars/accounts/" + uuid.NewString() + "/refresh" + ws, ""},
	} {
		if rec := e.send(r.method, r.path, e.tok, r.body); rec.Code != http.StatusPaymentRequired || errorCode(t, rec) != "full_version" {
			t.Errorf("%s %s = %d %s, want 402 full_version", r.method, r.path, rec.Code, rec.Body.String())
		}
	}
	e.setChill(e.clk.now().Add(time.Hour))
	if rec := e.do(http.MethodGet, "/api/calendars/google/connect"+ws, "", e.tok); rec.Code != http.StatusFound {
		t.Fatalf("connect while the full version runs = %d %s", rec.Code, rec.Body.String())
	}
}

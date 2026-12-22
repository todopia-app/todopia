//go:build integration

package authapi_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/api/authapi"
	"todopia/server/internal/api/router"
	"todopia/server/internal/api/syncapi"
	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/emailcode"
	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/oauth"
	"todopia/server/internal/identity/oauth/oauthtest"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/mail"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
	"todopia/server/internal/sync/hub"
	"todopia/server/internal/sync/protocol"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

const (
	origin = "https://app.example"
	pw     = "correct horse battery"
)

// clock is the limiter's fake clock, safe for concurrent use.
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

// mailbox captures sent mail.
type mailbox struct {
	mu   sync.Mutex
	msgs []mail.Message
}

func (m *mailbox) Send(_ context.Context, msg mail.Message) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.msgs = append(m.msgs, msg)
	return nil
}

var codeRe = regexp.MustCompile(`(\d{3}) (\d{3})`)

// code returns the code of the last mail sent to to.
func (m *mailbox) code(t *testing.T, to string) string {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := len(m.msgs) - 1; i >= 0; i-- {
		if m.msgs[i].To == to {
			s := codeRe.FindStringSubmatch(m.msgs[i].Text)
			if s == nil {
				t.Fatalf("no code in mail %q", m.msgs[i].Subject)
			}
			return s[1] + s[2]
		}
	}
	t.Fatalf("no mail to %s", to)
	return ""
}

// logBuf collects the server log; tests assert it has no ERROR lines.
type logBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *logBuf) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *logBuf) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

type fx struct {
	t    *testing.T
	ctx  context.Context
	pool *pgxpool.Pool
	srv  *httptest.Server
	mail *mailbox
	clk  *clock
	fake *oauthtest.Fake
	logs *logBuf
}

// setup serves the real router (session middleware, sync and auth routes) over a fresh
// database, the real sync engine and hub, and an oauthtest fake behind "google" and "github".
// "linkedin" is not configured.
func setup(t *testing.T) *fx { t.Helper(); return setupWith(t, nil) }

// setupWith is setup with edit applied to the auth routes' Deps.
func setupWith(t *testing.T, edit func(*authapi.Deps)) *fx {
	t.Helper()
	pool := dbtest.Pool(t)
	f := &fx{t: t, ctx: context.Background(), pool: pool, mail: &mailbox{}, clk: &clock{t: time.Now()}, fake: oauthtest.New(t), logs: &logBuf{}}
	logger := slog.New(slog.NewTextHandler(f.logs, nil))
	h := hub.New(256)
	eng := engine.New(pool, entity.Default(entity.Options{}), h, time.Now).WithLogger(logger)
	sessions := session.NewStore(pool, time.Now)
	limits := ratelimit.New(f.clk.now)
	acct := account.New(account.Deps{
		Pool: pool, Sessions: sessions, Grants: grant.NewStore(pool, time.Now), Codes: emailcode.New(pool, time.Now), Mail: f.mail, Limits: limits,
		Sockets: h, CreateWorkspace: eng.CreatePersonalWorkspaceTx, Log: logger,
	})
	redirect := func(name string) string { return origin + "/api/auth/oauth/" + name + "/callback" }
	providers := map[string]oauth.Provider{
		"google": oauth.NewGoogle("google-client", "google-secret", redirect("google"), f.fake.Endpoints()),
		"github": oauth.NewGitHub("github-client", "github-secret", redirect("github"), f.fake.Endpoints()),
	}
	auth := &authapi.Deps{Account: acct, Providers: providers, Limits: limits, PublicOrigin: origin, Log: logger, StorageQuota: 1 << 30}
	if edit != nil {
		edit(auth)
	}
	f.srv = httptest.NewServer(router.New(router.Deps{
		DB: pool, Log: logger, Sessions: sessions,
		Sync: &syncapi.Deps{Engine: eng, Hub: h, Sessions: sessions, PublicOrigin: origin, Log: logger},
		Auth: auth,
	}))
	t.Cleanup(f.srv.Close)
	return f
}

// noErrors fails if the server logged at ERROR level.
func (f *fx) noErrors() {
	f.t.Helper()
	if s := f.logs.String(); strings.Contains(s, "level=ERROR") {
		f.t.Fatalf("server logged errors:\n%s", s)
	}
}

// req builds a request to the server. Non-GET requests carry our Origin; callers edit the
// headers for other cases.
func (f *fx) req(method, path, body string) *http.Request {
	f.t.Helper()
	var rd io.Reader
	if body != "" {
		rd = strings.NewReader(body)
	}
	r, err := http.NewRequestWithContext(f.ctx, method, f.srv.URL+path, rd)
	if err != nil {
		f.t.Fatal(err)
	}
	if method != http.MethodGet {
		r.Header.Set("Origin", origin)
		r.Header.Set("Content-Type", "application/json")
	}
	if strings.HasPrefix(path, "/sync/") {
		r.Header.Set(protocol.HeaderName, strconv.Itoa(int(protocol.Version)))
	}
	return r
}

// reply is a response whose body has been read and closed.
type reply struct {
	StatusCode int
	Header     http.Header
	cookies    []*http.Cookie
	what       string // "METHOD /path"
}

func (r reply) Cookies() []*http.Cookie { return r.cookies }

// do sends r without following redirects and returns the response with its body read.
func (f *fx) do(r *http.Request, cookies ...*http.Cookie) (reply, []byte) {
	f.t.Helper()
	for _, c := range cookies {
		r.AddCookie(&http.Cookie{Name: c.Name, Value: c.Value})
	}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(r)
	if err != nil {
		f.t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		f.t.Fatal(err)
	}
	return reply{resp.StatusCode, resp.Header, resp.Cookies(), r.Method + " " + r.URL.Path}, b
}

func (f *fx) call(method, path, body string, cookies ...*http.Cookie) (reply, []byte) {
	f.t.Helper()
	return f.do(f.req(method, path, body), cookies...)
}

func cookie(resp reply, name string) *http.Cookie {
	for _, c := range resp.Cookies() {
		if c.Name == name {
			return c
		}
	}
	return nil
}

// setCookieLine is the raw Set-Cookie header for name (attribute checks).
func setCookieLine(resp reply, name string) string {
	for _, l := range resp.Header.Values("Set-Cookie") {
		if strings.HasPrefix(l, name+"=") {
			return l
		}
	}
	return ""
}

func wantStatus(t *testing.T, resp reply, body []byte, status int) {
	t.Helper()
	if resp.StatusCode != status {
		t.Fatalf("%s = %d %s, want %d", resp.what, resp.StatusCode, body, status)
	}
}

func wantError(t *testing.T, resp reply, body []byte, status int, code string) {
	t.Helper()
	wantStatus(t, resp, body, status)
	if want := `{"error":"` + code + `"}`; strings.TrimSpace(string(body)) != want {
		t.Fatalf("body = %s, want %s", body, want)
	}
	if ct := resp.Header.Get("Content-Type"); ct != "application/json" {
		t.Fatalf("content-type = %q", ct)
	}
}

func js(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(b)
}

type meBody struct {
	User struct {
		ID          string   `json:"id"`
		Email       string   `json:"email"`
		HasPassword bool     `json:"hasPassword"`
		Providers   []string `json:"providers"`
	} `json:"user"`
	WorkspaceID  string   `json:"workspaceId"`
	Attachments  bool     `json:"attachments"`
	StorageQuota int64    `json:"storage_quota"`
	Calendars    []string `json:"calendars"`
}

// decodeMe checks the exact Me shape (spec §5.2) and decodes it.
func decodeMe(t *testing.T, body []byte) meBody {
	t.Helper()
	var raw map[string]any
	if err := json.Unmarshal(body, &raw); err != nil {
		t.Fatalf("me %s: %v", body, err)
	}
	keys := func(m map[string]any) []string {
		var ks []string
		for k := range m {
			ks = append(ks, k)
		}
		sort.Strings(ks)
		return ks
	}
	if got := keys(raw); !reflect.DeepEqual(got, []string{"attachments", "calendars", "storage_quota", "user", "workspaceId"}) {
		t.Fatalf("me keys = %v (%s)", got, body)
	}
	user, ok := raw["user"].(map[string]any)
	if !ok {
		t.Fatalf("me.user = %T", raw["user"])
	}
	if got := keys(user); !reflect.DeepEqual(got, []string{"email", "hasPassword", "id", "providers"}) {
		t.Fatalf("me.user keys = %v (%s)", got, body)
	}
	if _, ok := user["providers"].([]any); !ok {
		t.Fatalf("me.user.providers = %v, want an array", user["providers"])
	}
	if _, ok := user["hasPassword"].(bool); !ok {
		t.Fatalf("me.user.hasPassword = %v, want a bool", user["hasPassword"])
	}
	if _, ok := raw["attachments"].(bool); !ok {
		t.Fatalf("me.attachments = %v, want a bool", raw["attachments"])
	}
	if q, ok := raw["storage_quota"].(float64); !ok || q <= 0 {
		t.Fatalf("me.storage_quota = %v, want a positive number", raw["storage_quota"])
	}
	var me meBody
	if err := json.Unmarshal(body, &me); err != nil {
		t.Fatal(err)
	}
	return me
}

func (f *fx) count(sql string, args ...any) int {
	f.t.Helper()
	var n int
	if err := f.pool.QueryRow(f.ctx, sql, args...).Scan(&n); err != nil {
		f.t.Fatal(err)
	}
	return n
}

// signUp runs the email sign-up through the API and returns the session cookie and Me. The
// limiter clock moves on so tests can chain flows for one email.
func (f *fx) signUp(email string) (*http.Cookie, meBody) {
	f.t.Helper()
	resp, body := f.call("POST", "/api/auth/signup", js(map[string]string{"email": email, "password": pw}))
	wantStatus(f.t, resp, body, 202)
	if strings.TrimSpace(string(body)) != "{}" {
		f.t.Fatalf("signup body = %s", body)
	}
	resp, body = f.call("POST", "/api/auth/signup/verify", js(map[string]string{"email": email, "code": f.mail.code(f.t, email)}))
	wantStatus(f.t, resp, body, 200)
	c := cookie(resp, session.CookieName)
	if c == nil || c.Value == "" {
		f.t.Fatalf("no session cookie: %v", resp.Header.Values("Set-Cookie"))
	}
	f.clk.advance(2 * time.Minute)
	return c, decodeMe(f.t, body)
}

func (f *fx) me(c *http.Cookie) meBody {
	f.t.Helper()
	resp, body := f.call("GET", "/api/auth/me", "", c)
	wantStatus(f.t, resp, body, 200)
	return decodeMe(f.t, body)
}

func (f *fx) bootstrap(c *http.Cookie, ws string) (reply, *pb.Snapshot) {
	f.t.Helper()
	resp, body := f.call("GET", "/sync/bootstrap?ws="+ws, "", c)
	if resp.StatusCode != 200 {
		return resp, nil
	}
	var snap pb.Snapshot
	if err := proto.Unmarshal(body, &snap); err != nil {
		f.t.Fatal(err)
	}
	return resp, &snap
}

func TestSignUpVerifyMeAndBootstrap(t *testing.T) {
	t.Parallel()
	f := setup(t)
	resp, body := f.call("POST", "/api/auth/signup", js(map[string]string{"email": "New@Example.com", "password": pw}))
	wantStatus(t, resp, body, 202)
	if f.count(`SELECT count(*) FROM app_user`) != 0 {
		t.Fatal("a user exists before the code is confirmed")
	}

	resp, body = f.call("POST", "/api/auth/signup/verify", js(map[string]string{"email": "new@example.com", "code": f.mail.code(t, "new@example.com")}))
	wantStatus(t, resp, body, 200)
	c := cookie(resp, session.CookieName)
	if c == nil || !c.HttpOnly || c.SameSite != http.SameSiteLaxMode || c.Path != "/" || c.MaxAge <= 0 {
		t.Fatalf("session cookie = %+v", c)
	}
	if resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("cache-control = %q", resp.Header.Get("Cache-Control"))
	}
	me := decodeMe(t, body)
	if me.User.Email != "new@example.com" || !me.User.HasPassword || len(me.User.Providers) != 0 {
		t.Fatalf("me = %+v", me)
	}
	if got := f.me(c); !reflect.DeepEqual(got, me) {
		t.Fatalf("GET me = %+v, want %+v", got, me)
	}

	// The real engine wrote the personal workspace, its member row and the Inbox.
	if n := f.count(`SELECT count(*) FROM workspace w JOIN member m ON m.workspace_id = w.id
		WHERE w.id = $1 AND w.kind = 'personal' AND w.owner_id = $2 AND m.user_id = $2 AND m.role = 'owner'`, me.WorkspaceID, me.User.ID); n != 1 {
		t.Fatalf("personal workspace rows = %d", n)
	}
	if n := f.count(`SELECT count(*) FROM list WHERE workspace_id = $1 AND kind = 'inbox'`, me.WorkspaceID); n != 1 {
		t.Fatalf("inbox rows = %d", n)
	}
	if n := f.count(`SELECT count(*) FROM user_settings WHERE workspace_id = $1 AND user_id = $2`, me.WorkspaceID, me.User.ID); n != 1 {
		t.Fatalf("user_settings rows = %d", n)
	}
	resp, snap := f.bootstrap(c, me.WorkspaceID)
	if snap == nil {
		t.Fatalf("bootstrap = %d", resp.StatusCode)
	}
	if len(snap.Lists) != 1 || snap.Lists[0].Kind != pb.ListKind_LIST_KIND_INBOX || snap.SyncId != 2 ||
		len(snap.UserSettings) != 1 || snap.UserSettings[0].UserId != me.User.ID {
		t.Fatalf("snapshot = %v", snap)
	}

	// Signing in with the password gives a second session for the same account.
	resp, body = f.call("POST", "/api/auth/signin", js(map[string]string{"email": "new@example.com", "password": pw}))
	wantStatus(t, resp, body, 200)
	if c2 := cookie(resp, session.CookieName); c2 == nil || c2.Value == c.Value {
		t.Fatalf("sign-in cookie = %+v", c2)
	}
	if got := decodeMe(t, body); got.User.ID != me.User.ID {
		t.Fatalf("sign-in me = %+v", got)
	}
	f.noErrors()
}

func TestErrorCodes(t *testing.T) {
	t.Parallel()
	f := setup(t)
	c, _ := f.signUp("a@example.com")
	for i, tc := range []struct {
		name, method, path, body string
		auth                     bool
		status                   int
		code                     string
	}{
		{"me without session", "GET", "/api/auth/me", "", false, 401, "unauthenticated"},
		{"signin wrong password", "POST", "/api/auth/signin", js(map[string]string{"email": "a@example.com", "password": "wrong password"}), false, 401, "invalid_credentials"},
		{"signin bad email", "POST", "/api/auth/signin", js(map[string]string{"email": "not an email", "password": pw}), false, 400, "invalid_email"},
		{"signup weak password", "POST", "/api/auth/signup", js(map[string]string{"email": "b@example.com", "password": "short"}), false, 400, "weak_password"},
		{"verify without token", "POST", "/api/auth/signup/verify", js(map[string]string{"email": "c@example.com", "code": "123456"}), false, 400, "code_expired"},
		{"verify malformed code", "POST", "/api/auth/signup/verify", js(map[string]string{"email": "c@example.com", "code": "12"}), false, 400, "invalid_code"},
		{"unknown field", "POST", "/api/auth/signin", `{"email":"a@example.com","password":"x","extra":1}`, false, 400, "invalid_request"},
		{"malformed json", "POST", "/api/auth/signin", `{"email":`, false, 400, "invalid_request"},
		{"trailing data", "POST", "/api/auth/signin", `{"email":"a@example.com","password":"x"} {}`, false, 400, "invalid_request"},
		{"empty body", "POST", "/api/auth/signin", "", false, 400, "invalid_request"},
		{"body over 4 KB", "POST", "/api/auth/signin", js(map[string]string{"email": "a@example.com", "password": strings.Repeat("x", 4096)}), false, 400, "invalid_request"},
		{"password change without session", "POST", "/api/auth/password", js(map[string]string{"current": pw, "password": "another password"}), false, 401, "unauthenticated"},
		{"password change wrong current", "POST", "/api/auth/password", js(map[string]string{"current": "wrong password", "password": "another password"}), true, 401, "invalid_credentials"},
		{"unlink unknown provider", "DELETE", "/api/auth/identities/myspace", "", true, 404, "not_found"},
		{"oauth start invalid intent", "GET", "/api/auth/oauth/google/start?intent=other", "", false, 400, "invalid_request"},
		{"oauth start disabled provider", "GET", "/api/auth/oauth/linkedin/start?intent=signin", "", false, 404, "not_found"},
		{"oauth callback disabled provider", "GET", "/api/auth/oauth/linkedin/callback?code=x&state=y", "", false, 404, "not_found"},
		{"oauth link without session", "GET", "/api/auth/oauth/google/start?intent=link", "", false, 401, "unauthenticated"},
		{"unknown path", "GET", "/api/auth/nope", "", false, 404, "not_found"},
		{"unknown nested path", "POST", "/api/auth/signup/verify/extra", "{}", false, 404, "not_found"},
		{"wrong method on a GET route", "POST", "/api/auth/me", "", true, 405, "method_not_allowed"},
		{"wrong method on a POST route", "GET", "/api/auth/signin", "", false, 405, "method_not_allowed"},
		{"wrong method on a DELETE route", "POST", "/api/auth/identities/google", "", true, 405, "method_not_allowed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var cs []*http.Cookie
			if tc.auth {
				cs = append(cs, c)
			}
			// Each case is its own client, so no per-IP bucket is shared across the table.
			r := f.req(tc.method, tc.path, tc.body)
			r.Header.Set("X-Forwarded-For", "192.0.2."+strconv.Itoa(10+i))
			resp, body := f.do(r, cs...)
			wantError(t, resp, body, tc.status, tc.code)
		})
	}
	f.noErrors()
}

func TestOriginRequiredOnNonGET(t *testing.T) {
	t.Parallel()
	f := setup(t)
	c, _ := f.signUp("o@example.com")
	for _, tc := range []struct{ method, path, body string }{
		{"POST", "/api/auth/signin", js(map[string]string{"email": "o@example.com", "password": pw})},
		{"POST", "/api/auth/signup", js(map[string]string{"email": "p@example.com", "password": pw})},
		{"POST", "/api/auth/signout", ""},
		{"DELETE", "/api/auth/identities/google", ""},
	} {
		for _, o := range []string{"", "https://evil.example", origin + ".evil"} {
			r := f.req(tc.method, tc.path, tc.body)
			if o == "" {
				r.Header.Del("Origin")
			} else {
				r.Header.Set("Origin", o)
			}
			resp, body := f.do(r, c)
			wantError(t, resp, body, 403, "forbidden_origin")
		}
	}
	// The session survived the refused sign-out; GET needs no Origin.
	f.me(c)
}

// Ruling R3: the 11th sign-in from one IP within a minute is refused, whatever the email.
func TestSignInPerIPLimit(t *testing.T) {
	t.Parallel()
	f := setup(t)
	signIn := func(ip string, i int) (reply, []byte) {
		r := f.req("POST", "/api/auth/signin", js(map[string]string{"email": "u" + strconv.Itoa(i) + "@example.com", "password": pw}))
		r.Header.Set("X-Forwarded-For", "198.51.100.1, "+ip)
		return f.do(r)
	}
	for i := range 10 {
		resp, body := signIn("203.0.113.7", i)
		wantError(t, resp, body, 401, "invalid_credentials")
	}
	resp, body := signIn("203.0.113.7", 10)
	wantError(t, resp, body, 429, "rate_limited")
	if s, err := strconv.Atoi(resp.Header.Get("Retry-After")); err != nil || s < 1 || s > 60 {
		t.Fatalf("Retry-After = %q", resp.Header.Get("Retry-After"))
	}
	// Another client is not affected; the limit refills with time.
	resp, body = signIn("203.0.113.8", 11)
	wantError(t, resp, body, 401, "invalid_credentials")
	f.clk.advance(time.Minute)
	resp, body = signIn("203.0.113.7", 12)
	wantError(t, resp, body, 401, "invalid_credentials")

	// IPv6 clients are limited per /64: ten addresses of one /64 use up its budget.
	for i := range 10 {
		resp, body := signIn("2001:db8:5:6::"+strconv.Itoa(i+1), 20+i)
		wantError(t, resp, body, 401, "invalid_credentials")
	}
	resp, body = signIn("2001:db8:5:6:ffff::1", 30)
	wantError(t, resp, body, 429, "rate_limited")
	resp, body = signIn("2001:db8:5:7::1", 31)
	wantError(t, resp, body, 401, "invalid_credentials")
}

func TestUnmatchedAuthRoutesAnswerJSON(t *testing.T) {
	t.Parallel()
	f := setup(t)
	for _, tc := range []struct{ method, path, allow string }{
		{"POST", "/api/auth/me", "GET, HEAD"},
		{"GET", "/api/auth/signout", "POST"},
		{"GET", "/api/auth/identities/github", "DELETE"},
		{"DELETE", "/api/auth/oauth/google/callback", "GET, HEAD"},
	} {
		resp, body := f.call(tc.method, tc.path, "")
		wantError(t, resp, body, 405, "method_not_allowed")
		if got := resp.Header.Get("Allow"); got != tc.allow {
			t.Errorf("%s %s Allow = %q, want %q", tc.method, tc.path, got, tc.allow)
		}
	}
	resp, body := f.call("DELETE", "/api/auth/", "")
	wantError(t, resp, body, 404, "not_found")
	if resp.Header.Get("Allow") != "" {
		t.Fatalf("404 carries Allow %q", resp.Header.Get("Allow"))
	}
	// Routes outside /api/auth keep the mux's own answers.
	resp, _ = f.call("GET", "/nope", "")
	if resp.StatusCode != 404 || resp.Header.Get("Content-Type") == "application/json" {
		t.Fatalf("/nope = %d %q", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
}

func TestRequestAndVerifyPerIPLimits(t *testing.T) {
	t.Parallel()
	f := setup(t)
	from := func(r *http.Request, ip string) *http.Request {
		r.Header.Set("X-Forwarded-For", ip)
		return r
	}
	// Sign-up, reset and delete requests share 5 per minute per IP.
	for i := range 5 {
		resp, body := f.do(from(f.req("POST", "/api/auth/reset", js(map[string]string{"email": "r" + strconv.Itoa(i) + "@example.com"})), "192.0.2.1"))
		wantStatus(t, resp, body, 202)
	}
	resp, body := f.do(from(f.req("POST", "/api/auth/signup", js(map[string]string{"email": "s@example.com", "password": pw})), "192.0.2.1"))
	wantError(t, resp, body, 429, "rate_limited")
	if resp.Header.Get("Retry-After") == "" {
		t.Fatal("no Retry-After")
	}
	// Code verification: 20 per minute per IP.
	for range 20 {
		resp, body := f.do(from(f.req("POST", "/api/auth/reset/confirm", js(map[string]string{"email": "v@example.com", "code": "123456", "password": pw})), "192.0.2.2"))
		wantError(t, resp, body, 400, "code_expired")
	}
	resp, body = f.do(from(f.req("POST", "/api/auth/signup/verify", js(map[string]string{"email": "v@example.com", "code": "123456"})), "192.0.2.2"))
	wantError(t, resp, body, 429, "rate_limited")
}

func TestPerEmailLimitIsRateLimited(t *testing.T) {
	t.Parallel()
	f := setup(t)
	resp, body := f.call("POST", "/api/auth/reset", js(map[string]string{"email": "e@example.com"}))
	wantStatus(t, resp, body, 202)
	// The second code email to one address within a minute (account's per-email limit).
	resp, body = f.call("POST", "/api/auth/reset", js(map[string]string{"email": "e@example.com"}))
	wantError(t, resp, body, 429, "rate_limited")
	if s, err := strconv.Atoi(resp.Header.Get("Retry-After")); err != nil || s < 1 || s > 60 {
		t.Fatalf("Retry-After = %q", resp.Header.Get("Retry-After"))
	}
}

// wrongCode returns a well-formed code that does not match the stored token of (email,
// purpose); notice tokens' codes are never mailed.
func (f *fx) wrongCode(email, purpose string) string {
	f.t.Helper()
	var salt, hash []byte
	if err := f.pool.QueryRow(f.ctx, `SELECT salt, code_hash FROM email_token WHERE email = $1 AND purpose = $2`, email, purpose).Scan(&salt, &hash); err != nil {
		f.t.Fatalf("token of %s (%s): %v", email, purpose, err)
	}
	for _, c := range []string{"000000", "000001"} {
		if h := sha256.Sum256(append(append([]byte(nil), salt...), c...)); !bytes.Equal(h[:], hash) {
			return c
		}
	}
	panic("unreachable")
}

// A wrong-code verify answers the same for a free and a taken email (sign-up) and for a known
// and an unknown one (reset): it must not tell whether an account exists (final review item 1).
func TestCodeVerifyDoesNotRevealAccount(t *testing.T) {
	t.Parallel()
	f := setup(t)
	f.signUp("ada@example.com")
	type answer struct {
		status int
		body   string
	}
	verify := func(path, email, purpose string, extra map[string]string) answer {
		t.Helper()
		in := map[string]string{"email": email, "code": f.wrongCode(email, purpose)}
		for k, v := range extra {
			in[k] = v
		}
		resp, body := f.call("POST", path, js(in))
		return answer{resp.StatusCode, string(body)}
	}
	for _, email := range []string{"bob@example.com", "ada@example.com"} {
		resp, body := f.call("POST", "/api/auth/signup", js(map[string]string{"email": email, "password": pw}))
		wantStatus(t, resp, body, 202)
	}
	free := verify("/api/auth/signup/verify", "bob@example.com", "signup", nil)
	taken := verify("/api/auth/signup/verify", "ada@example.com", "signup", nil)
	if free != taken || free.status != 400 || strings.TrimSpace(free.body) != `{"error":"invalid_code"}` {
		t.Fatalf("sign-up verify: free email %+v, taken email %+v; want both 400 invalid_code", free, taken)
	}

	f.clk.advance(time.Minute) // ada's per-email code budget
	for _, email := range []string{"ada@example.com", "nobody@example.com"} {
		resp, body := f.call("POST", "/api/auth/reset", js(map[string]string{"email": email}))
		wantStatus(t, resp, body, 202)
	}
	newPw := map[string]string{"password": "brand new password"}
	known := verify("/api/auth/reset/confirm", "ada@example.com", "reset", newPw)
	unknown := verify("/api/auth/reset/confirm", "nobody@example.com", "reset", newPw)
	if known != unknown || known.status != 400 || strings.TrimSpace(known.body) != `{"error":"invalid_code"}` {
		t.Fatalf("reset confirm: known email %+v, unknown email %+v; want both 400 invalid_code", known, unknown)
	}
	f.noErrors()
}

// TestMeCalendars: Me names the calendar services the server has, an empty list without any (ADR 0084).
func TestMeCalendars(t *testing.T) {
	t.Parallel()
	for _, want := range [][]string{{"google", "link"}, {}} {
		f := setupWith(t, func(d *authapi.Deps) { d.Calendars = want })
		c, _ := f.signUp("calendars@example.com")
		resp, body := f.call("GET", "/api/auth/me", "", c)
		wantStatus(t, resp, body, 200)
		if me := decodeMe(t, body); !reflect.DeepEqual(me.Calendars, want) {
			t.Fatalf("calendars = %#v, want %#v", me.Calendars, want)
		}
	}
}

// TestMeAttachments: Me says whether attachments are on and the user's quota: the default (the trial,
// no entitlement row), the paid quota with a paid plan, or the per-user override above both (M5d A35,
// A6, billing spec §5.3).
func TestMeAttachments(t *testing.T) {
	t.Parallel()
	f := setupWith(t, func(d *authapi.Deps) { d.Attachments, d.StorageQuota, d.StoragePaidQuota = true, 1<<30, 3<<30 })
	c, _ := f.signUp("quota@example.com")
	resp, body := f.call("GET", "/api/auth/me", "", c)
	wantStatus(t, resp, body, 200)
	if me := decodeMe(t, body); !me.Attachments || me.StorageQuota != 1<<30 {
		t.Fatalf("me = %+v, want attachments and the default quota", me)
	}
	for plan, want := range map[string]int64{"trial": 1 << 30, "pro_yearly": 3 << 30, "lifetime": 3 << 30} {
		if _, err := f.pool.Exec(f.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan)
			SELECT u.id, w.id, u.id, $1 FROM app_user u JOIN workspace w ON w.owner_id = u.id WHERE u.email = 'quota@example.com'
			ON CONFLICT (id) DO UPDATE SET plan = EXCLUDED.plan`, plan); err != nil {
			t.Fatal(err)
		}
		resp, body = f.call("GET", "/api/auth/me", "", c)
		wantStatus(t, resp, body, 200)
		if me := decodeMe(t, body); me.StorageQuota != want {
			t.Fatalf("%s: me.storage_quota = %d, want %d", plan, me.StorageQuota, want)
		}
	}
	if _, err := f.pool.Exec(f.ctx, `UPDATE app_user SET storage_quota_bytes = 10737418240 WHERE email = 'quota@example.com'`); err != nil {
		t.Fatal(err)
	}
	resp, body = f.call("GET", "/api/auth/me", "", c)
	wantStatus(t, resp, body, 200)
	if me := decodeMe(t, body); me.StorageQuota != 10737418240 {
		t.Fatalf("me.storage_quota = %d, want the 10 GB override", me.StorageQuota)
	}

	off := setup(t)
	c, _ = off.signUp("off@example.com")
	resp, body = off.call("GET", "/api/auth/me", "", c)
	wantStatus(t, resp, body, 200)
	if me := decodeMe(t, body); me.Attachments || me.StorageQuota != 1<<30 {
		t.Fatalf("me without a store = %+v, want attachments false", me)
	}
	f.noErrors()
}

func TestSignOutClearsCookie(t *testing.T) {
	t.Parallel()
	f := setup(t)
	c, _ := f.signUp("out@example.com")
	resp, body := f.call("POST", "/api/auth/signout", "", c)
	wantStatus(t, resp, body, 204)
	// Immutable previews must not outlive the session on a shared computer (M5d A15).
	if got := resp.Header.Get("Clear-Site-Data"); got != `"cache"` {
		t.Fatalf("Clear-Site-Data = %q, want \"cache\"", got)
	}
	line := setCookieLine(resp, session.CookieName)
	if !strings.Contains(line, "Max-Age=0") || !strings.Contains(line, "Path=/") || !strings.Contains(line, "HttpOnly") {
		t.Fatalf("Set-Cookie = %q", line)
	}
	resp, body = f.call("GET", "/api/auth/me", "", c)
	wantError(t, resp, body, 401, "unauthenticated")
	resp, body = f.call("POST", "/api/auth/signout", "", c)
	wantError(t, resp, body, 401, "unauthenticated")
}

func TestSignOutAllAndPasswordChange(t *testing.T) {
	t.Parallel()
	f := setup(t)
	a, _ := f.signUp("all@example.com")
	signIn := func(p string) *http.Cookie {
		resp, body := f.call("POST", "/api/auth/signin", js(map[string]string{"email": "all@example.com", "password": p}))
		wantStatus(t, resp, body, 200)
		return cookie(resp, session.CookieName)
	}
	b := signIn(pw)

	// A password change keeps the current session and ends the others.
	resp, body := f.call("POST", "/api/auth/password", js(map[string]string{"current": pw, "password": "a new long password"}), a)
	wantStatus(t, resp, body, 204)
	f.me(a)
	resp, body = f.call("GET", "/api/auth/me", "", b)
	wantError(t, resp, body, 401, "unauthenticated")

	c := signIn("a new long password")
	resp, body = f.call("POST", "/api/auth/signout-all", "", a)
	wantStatus(t, resp, body, 204)
	if got := resp.Header.Get("Clear-Site-Data"); got != `"cache"` {
		t.Fatalf("signout-all Clear-Site-Data = %q", got)
	}
	if !strings.Contains(setCookieLine(resp, session.CookieName), "Max-Age=0") {
		t.Fatalf("Set-Cookie = %v", resp.Header.Values("Set-Cookie"))
	}
	for _, s := range []*http.Cookie{a, c} {
		resp, body = f.call("GET", "/api/auth/me", "", s)
		wantError(t, resp, body, 401, "unauthenticated")
	}
	f.noErrors()
}

func TestResetByCode(t *testing.T) {
	t.Parallel()
	f := setup(t)
	old, _ := f.signUp("reset@example.com")
	resp, body := f.call("POST", "/api/auth/reset", js(map[string]string{"email": "reset@example.com"}))
	wantStatus(t, resp, body, 202)
	resp, body = f.call("POST", "/api/auth/reset/confirm", js(map[string]string{"email": "reset@example.com", "code": f.mail.code(t, "reset@example.com"), "password": "brand new password"}))
	wantStatus(t, resp, body, 200)
	c := cookie(resp, session.CookieName)
	if c == nil {
		t.Fatal("no session cookie")
	}
	decodeMe(t, body)
	f.me(c)
	resp, body = f.call("GET", "/api/auth/me", "", old)
	wantError(t, resp, body, 401, "unauthenticated")
	resp, body = f.call("POST", "/api/auth/signin", js(map[string]string{"email": "reset@example.com", "password": "brand new password"}))
	wantStatus(t, resp, body, 200)
}

func TestDeleteAccount(t *testing.T) {
	t.Parallel()
	f := setup(t)
	c, me := f.signUp("del@example.com")
	other, otherMe := f.signUp("keep@example.com")
	resp, body := f.call("POST", "/api/auth/delete", "", c)
	wantStatus(t, resp, body, 202)
	code := f.mail.code(t, "del@example.com")
	wrong := "000000"
	if code == wrong {
		wrong = "111111"
	}
	resp, body = f.call("POST", "/api/auth/delete/confirm", js(map[string]string{"code": wrong}), c)
	wantError(t, resp, body, 400, "invalid_code")
	f.me(c)
	resp, body = f.call("POST", "/api/auth/delete/confirm", js(map[string]string{"code": code}), c)
	wantStatus(t, resp, body, 204)
	if !strings.Contains(setCookieLine(resp, session.CookieName), "Max-Age=0") {
		t.Fatalf("Set-Cookie = %v", resp.Header.Values("Set-Cookie"))
	}
	if n := f.count(`SELECT count(*) FROM app_user WHERE id = $1`, me.User.ID) + f.count(`SELECT count(*) FROM workspace WHERE id = $1`, me.WorkspaceID); n != 0 {
		t.Fatalf("rows left = %d", n)
	}
	resp, body = f.call("GET", "/api/auth/me", "", c)
	wantError(t, resp, body, 401, "unauthenticated")
	if got := f.me(other); got.User.ID != otherMe.User.ID {
		t.Fatalf("other user = %+v", got)
	}
	f.noErrors()
}

// TestDeleteWhilePushWaitsOnWorkspaceLock: a push that waits on the workspace row lock held
// by ConfirmDelete wakes up to a vanished workspace. It must end with a clean 404 (no 500, no
// ERROR log) and write nothing.
func TestDeleteWhilePushWaitsOnWorkspaceLock(t *testing.T) {
	t.Parallel()
	f := setup(t)
	c, me := f.signUp("race@example.com")
	resp, body := f.call("POST", "/api/auth/delete", "", c)
	wantStatus(t, resp, body, 202)
	code := f.mail.code(t, "race@example.com")
	resp, snap := f.bootstrap(c, me.WorkspaceID)
	if snap == nil || len(snap.Lists) == 0 {
		t.Fatalf("bootstrap = %d %v", resp.StatusCode, snap)
	}
	push, err := proto.Marshal(&pb.Push{WorkspaceId: me.WorkspaceID, Mutations: []*pb.Mutation{{
		ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: uuid.NewString(), Op: pb.Op_OP_CREATE,
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"list_id", "title", "status", "sort_key", "schedule_kind"}},
		Patch: &pb.Mutation_Task{Task: &pb.Task{ListId: snap.Lists[0].Id, Title: "late", Status: pb.TaskStatus_TASK_STATUS_TODO,
			SortKey: "a", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}},
	}}})
	if err != nil {
		t.Fatal(err)
	}

	// Hold the workspace lock so both the deletion and the push queue behind it, in order.
	holder, err := f.pool.Begin(f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = holder.Rollback(f.ctx) }()
	if _, err := holder.Exec(f.ctx, `SELECT 1 FROM workspace WHERE id = $1 FOR UPDATE`, me.WorkspaceID); err != nil {
		t.Fatal(err)
	}
	waiters := func() int {
		return f.count(`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)
	}

	// The goroutines never touch t: they hand their outcome (or error) back.
	type result struct {
		status int
		body   []byte
		err    error
	}
	send := func(method, path, contentType string, body []byte, headers map[string]string) result {
		r, err := http.NewRequestWithContext(f.ctx, method, f.srv.URL+path, bytes.NewReader(body))
		if err != nil {
			return result{err: err}
		}
		r.Header.Set("Content-Type", contentType)
		for k, v := range headers {
			r.Header.Set(k, v)
		}
		r.AddCookie(&http.Cookie{Name: c.Name, Value: c.Value})
		resp, err := http.DefaultClient.Do(r)
		if err != nil {
			return result{err: err}
		}
		defer func() { _ = resp.Body.Close() }()
		b, err := io.ReadAll(resp.Body)
		return result{resp.StatusCode, b, err}
	}
	deleted, pushed := make(chan result, 1), make(chan result, 1)
	go func() {
		deleted <- send("POST", "/api/auth/delete/confirm", "application/json", []byte(js(map[string]string{"code": code})), map[string]string{"Origin": origin})
	}()
	waitFor(t, "deletion to wait on the lock", func() bool { return waiters() == 1 })
	go func() {
		pushed <- send("POST", "/sync/push?ws="+me.WorkspaceID, "application/x-protobuf", push,
			map[string]string{protocol.HeaderName: strconv.Itoa(int(protocol.Version))})
	}()
	waitFor(t, "push to wait on the lock", func() bool { return waiters() == 2 })

	if err := holder.Rollback(f.ctx); err != nil {
		t.Fatal(err)
	}
	if d := <-deleted; d.err != nil || d.status != 204 {
		t.Fatalf("delete confirm = %d %s %v", d.status, d.body, d.err)
	}
	if p := <-pushed; p.err != nil || p.status != http.StatusNotFound {
		t.Fatalf("push = %d %s %v, want 404", p.status, p.body, p.err)
	}
	for _, table := range []string{"workspace WHERE id", "member WHERE workspace_id", "list WHERE workspace_id", "task WHERE workspace_id", "changes WHERE workspace_id", "applied_mutation WHERE workspace_id"} {
		if n := f.count(`SELECT count(*) FROM `+table+` = $1`, me.WorkspaceID); n != 0 {
			t.Fatalf("%s: %d rows left", table, n)
		}
	}
	if n := f.count(`SELECT count(*) FROM app_user WHERE id = $1`, me.User.ID); n != 0 {
		t.Fatal("user left")
	}
	f.noErrors()
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestProvidersListsOnlyConfigured(t *testing.T) {
	t.Parallel()
	for _, trial := range []bool{false, true} {
		f := setupWith(t, func(d *authapi.Deps) { d.Trial = trial })
		resp, body := f.call("GET", "/api/auth/providers", "")
		wantStatus(t, resp, body, 200)
		if want := fmt.Sprintf(`{"providers":["github","google"],"trial":%t}`, trial); strings.TrimSpace(string(body)) != want {
			t.Fatalf("providers = %s, want %s", body, want)
		}
	}
}

// oauthCookie is the decoded tp_oauth cookie.
type oauthCookie struct {
	P, S, V, N, I, U string
}

func decodeOAuthCookie(t *testing.T, c *http.Cookie) oauthCookie {
	t.Helper()
	raw, err := base64.RawURLEncoding.DecodeString(c.Value)
	if err != nil {
		t.Fatalf("tp_oauth not base64url: %v", err)
	}
	var m map[string]string
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("tp_oauth %s: %v", raw, err)
	}
	for k := range m {
		if !strings.Contains("psvniu", k) || len(k) != 1 {
			t.Fatalf("tp_oauth has key %q", k)
		}
	}
	return oauthCookie{m["p"], m["s"], m["v"], m["n"], m["i"], m["u"]}
}

// start calls the start endpoint and checks the 302 and the tp_oauth cookie.
func (f *fx) start(provider, intent string, cookies ...*http.Cookie) (*url.URL, *http.Cookie, oauthCookie) {
	f.t.Helper()
	resp, body := f.call("GET", "/api/auth/oauth/"+provider+"/start?intent="+intent, "", cookies...)
	wantStatus(f.t, resp, body, 302)
	loc, err := url.Parse(resp.Header.Get("Location"))
	if err != nil {
		f.t.Fatal(err)
	}
	c := cookie(resp, "tp_oauth")
	if c == nil || !c.HttpOnly || c.SameSite != http.SameSiteLaxMode || c.Path != "/api/auth/oauth" || c.MaxAge != 600 || c.Secure {
		f.t.Fatalf("tp_oauth cookie = %+v", c)
	}
	oc := decodeOAuthCookie(f.t, c)
	if oc.P != provider || oc.I != intent {
		f.t.Fatalf("tp_oauth = %+v", oc)
	}
	for _, v := range []string{oc.S, oc.V, oc.N} {
		if b, err := base64.RawURLEncoding.DecodeString(v); err != nil || len(b) != 32 {
			f.t.Fatalf("tp_oauth random value %q is not 32 bytes base64url", v)
		}
	}
	if loc.Query().Get("state") != oc.S {
		f.t.Fatalf("state %q not in %s", oc.S, loc)
	}
	return loc, c, oc
}

// authorize follows the start redirect to the fake, which approves at once and redirects to
// the callback; it returns the callback path and query on our server.
func (f *fx) authorize(loc *url.URL) string {
	f.t.Helper()
	r, err := http.NewRequestWithContext(f.ctx, "GET", loc.String(), nil)
	if err != nil {
		f.t.Fatal(err)
	}
	resp, body := f.do(r)
	wantStatus(f.t, resp, body, 302)
	cb := resp.Header.Get("Location")
	rest, ok := strings.CutPrefix(cb, origin)
	if !ok {
		f.t.Fatalf("callback %q is not on the public origin", cb)
	}
	return rest
}

// callback calls the callback and returns the redirect target and the response.
func (f *fx) callback(path string, cookies ...*http.Cookie) (string, reply) {
	f.t.Helper()
	resp, body := f.call("GET", path, "", cookies...)
	wantStatus(f.t, resp, body, 302)
	line := setCookieLine(resp, "tp_oauth")
	if !strings.Contains(line, "Max-Age=0") || !strings.Contains(line, "Path=/api/auth/oauth") {
		f.t.Fatalf("tp_oauth not cleared: %q", line)
	}
	return resp.Header.Get("Location"), resp
}

func TestOAuthSignInCreatesAccount(t *testing.T) {
	t.Parallel()
	for _, provider := range []string{"google", "github"} {
		t.Run(provider, func(t *testing.T) {
			f := setup(t)
			f.fake.Subject, f.fake.Email = "4242", "oauth@example.com"
			loc, oc, _ := f.start(provider, "signin")
			to, resp := f.callback(f.authorize(loc), oc)
			if to != "/app" {
				t.Fatalf("redirect = %q", to)
			}
			s := cookie(resp, session.CookieName)
			if s == nil || !s.HttpOnly || s.Path != "/" {
				t.Fatalf("session cookie = %+v", s)
			}
			me := f.me(s)
			if me.User.Email != "oauth@example.com" || me.User.HasPassword || !reflect.DeepEqual(me.User.Providers, []string{provider}) {
				t.Fatalf("me = %+v", me)
			}
			if _, snap := f.bootstrap(s, me.WorkspaceID); snap == nil || len(snap.Lists) != 1 || snap.Lists[0].Kind != pb.ListKind_LIST_KIND_INBOX {
				t.Fatalf("bootstrap = %v", snap)
			}
			f.noErrors()
		})
	}
}

func TestOAuthCallbackFailures(t *testing.T) {
	t.Parallel()
	f := setup(t)
	signin := "/app/signin?error="

	// Mismatched state.
	loc, oc, _ := f.start("google", "signin")
	cb := f.authorize(loc)
	u, _ := url.Parse(cb)
	q := u.Query()
	q.Set("state", "x"+q.Get("state"))
	u.RawQuery = q.Encode()
	if to, resp := f.callback(u.String(), oc); to != signin+"oauth_failed" || cookie(resp, session.CookieName) != nil {
		t.Fatalf("bad state -> %q", to)
	}

	// No cookie.
	loc, _, _ = f.start("google", "signin")
	if to, _ := f.callback(f.authorize(loc)); to != signin+"oauth_failed" {
		t.Fatalf("no cookie -> %q", to)
	}

	// A cookie of another provider.
	loc, oc, _ = f.start("github", "signin")
	cb = strings.Replace(f.authorize(loc), "/github/", "/google/", 1)
	if to, _ := f.callback(cb, oc); to != signin+"oauth_failed" {
		t.Fatalf("other provider's cookie -> %q", to)
	}

	// The user cancelled at the provider.
	_, oc, st := f.start("google", "signin")
	if to, _ := f.callback("/api/auth/oauth/google/callback?error=access_denied&state="+st.S, oc); to != signin+"oauth_cancelled" {
		t.Fatalf("access_denied -> %q", to)
	}
	_, oc, st = f.start("google", "signin")
	if to, _ := f.callback("/api/auth/oauth/google/callback?error=server_error&state="+st.S, oc); to != signin+"oauth_failed" {
		t.Fatalf("server_error -> %q", to)
	}

	// No verified email.
	f.fake.EmailVerified = false
	loc, oc, _ = f.start("google", "signin")
	if to, _ := f.callback(f.authorize(loc), oc); to != signin+"oauth_email_unverified" {
		t.Fatalf("unverified -> %q", to)
	}
	f.fake.EmailVerified = true

	// A replayed code.
	loc, oc, _ = f.start("google", "signin")
	cb = f.authorize(loc)
	if to, _ := f.callback(cb, oc); to != "/app" {
		t.Fatalf("first use -> %q", to)
	}
	if to, _ := f.callback(cb, oc); to != signin+"oauth_failed" {
		t.Fatalf("replay -> %q", to)
	}

	// The email's account already has another Google identity (R12).
	f.fake.Subject = "9999"
	loc, oc, _ = f.start("google", "signin")
	if to, _ := f.callback(f.authorize(loc), oc); to != signin+"oauth_identity_taken" {
		t.Fatalf("second google subject -> %q", to)
	}
	if n := f.count(`SELECT count(*) FROM app_user`); n != 1 {
		t.Fatalf("users = %d", n)
	}
}

func TestOAuthLink(t *testing.T) {
	t.Parallel()
	f := setup(t)
	a, aMe := f.signUp("link@example.com")
	b, _ := f.signUp("other@example.com")

	// Link without a session at the callback, and as another user, both fail.
	f.fake.Subject, f.fake.Email = "77", "whatever@example.com"
	loc, oc, st := f.start("github", "link", a)
	if st.U != aMe.User.ID {
		t.Fatalf("tp_oauth u = %q, want %q", st.U, aMe.User.ID)
	}
	if to, _ := f.callback(f.authorize(loc), oc); to != "/app?error=oauth_failed" {
		t.Fatalf("link without session -> %q", to)
	}
	loc, oc, _ = f.start("github", "link", a)
	if to, _ := f.callback(f.authorize(loc), oc, b); to != "/app?error=oauth_failed" {
		t.Fatalf("link as another user -> %q", to)
	}

	// A real link.
	loc, oc, _ = f.start("github", "link", a)
	to, resp := f.callback(f.authorize(loc), oc, a)
	if to != "/app?linked=github" {
		t.Fatalf("link -> %q", to)
	}
	if cookie(resp, session.CookieName) != nil {
		t.Fatal("link set a session cookie")
	}
	if got := f.me(a); !reflect.DeepEqual(got.User.Providers, []string{"github"}) {
		t.Fatalf("providers = %v", got.User.Providers)
	}

	// The same identity cannot be linked to b.
	loc, oc, _ = f.start("github", "link", b)
	if to, _ := f.callback(f.authorize(loc), oc, b); to != "/app?error=oauth_identity_taken" {
		t.Fatalf("taken -> %q", to)
	}
	_, oc, st = f.start("github", "link", b)
	if to, _ := f.callback("/api/auth/oauth/github/callback?error=access_denied&state="+st.S, oc, b); to != "/app?error=oauth_cancelled" {
		t.Fatalf("cancelled link -> %q", to)
	}

	// Unlink: allowed while a password remains.
	resp, body := f.call("DELETE", "/api/auth/identities/github", "", a)
	wantStatus(t, resp, body, 204)
	if got := f.me(a); len(got.User.Providers) != 0 {
		t.Fatalf("providers after unlink = %v", got.User.Providers)
	}
	f.noErrors()
}

func TestUnlinkLastMethod(t *testing.T) {
	t.Parallel()
	f := setup(t)
	f.fake.Subject, f.fake.Email = "5150", "only@example.com"
	loc, oc, _ := f.start("google", "signin")
	_, resp := f.callback(f.authorize(loc), oc)
	s := cookie(resp, session.CookieName)
	resp, body := f.call("DELETE", "/api/auth/identities/google", "", s)
	wantError(t, resp, body, 409, "last_method")
	resp, body = f.call("POST", "/api/auth/password", js(map[string]string{"current": "anything at all", "password": "a new long password"}), s)
	wantError(t, resp, body, 409, "no_password")
}

// rawOAuthCookie is the tp_oauth cookie's JSON as a map, keys unchecked.
func rawOAuthCookie(t *testing.T, c *http.Cookie) map[string]string {
	t.Helper()
	raw, err := base64.RawURLEncoding.DecodeString(c.Value)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]string
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

// startQuery calls the sign-in start with a query and returns the provider redirect and cookie.
func (f *fx) startQuery(provider, query string) (*url.URL, *http.Cookie) {
	f.t.Helper()
	resp, body := f.call("GET", "/api/auth/oauth/"+provider+"/start?intent=signin"+query, "", nil...)
	wantStatus(f.t, resp, body, 302)
	loc, err := url.Parse(resp.Header.Get("Location"))
	if err != nil {
		f.t.Fatal(err)
	}
	return loc, cookie(resp, "tp_oauth")
}

func (f *fx) signupSource(email string) (s string, set bool) {
	f.t.Helper()
	var v *string
	if err := f.pool.QueryRow(f.ctx, `SELECT signup_source FROM app_user WHERE email = $1`, email).Scan(&v); err != nil {
		f.t.Fatal(err)
	}
	if v == nil {
		return "", false
	}
	return *v, true
}

func TestEmailSignUpVerifyStoresSource(t *testing.T) {
	t.Parallel()
	f := setup(t)
	resp, body := f.call("POST", "/api/auth/signup", js(map[string]string{"email": "src@example.com", "password": pw}))
	wantStatus(t, resp, body, 202)
	resp, body = f.call("POST", "/api/auth/signup/verify", js(map[string]string{"email": "src@example.com", "code": f.mail.code(t, "src@example.com"), "source": "  a friend  "}))
	wantStatus(t, resp, body, 200)
	if s, ok := f.signupSource("src@example.com"); !ok || s != "a friend" {
		t.Fatalf("signup_source = %q, %v", s, ok)
	}
	f.noErrors()
}

func TestOAuthSourceStoredAtSignUp(t *testing.T) {
	t.Parallel()
	f := setup(t)
	f.fake.Subject, f.fake.Email = "77", "oauthsrc@example.com"
	loc, oc := f.startQuery("google", "&source="+url.QueryEscape("  Hacker News "))
	if m := rawOAuthCookie(t, oc); m["src"] != "Hacker News" {
		t.Fatalf("cookie = %v, want a trimmed src", m)
	}
	to, _ := f.callback(f.authorize(loc), oc)
	if to != "/app" {
		t.Fatalf("redirect = %q", to)
	}
	if s, ok := f.signupSource("oauthsrc@example.com"); !ok || s != "Hacker News" {
		t.Fatalf("signup_source = %q, %v", s, ok)
	}
	// Signing in again with another source changes nothing.
	loc, oc = f.startQuery("google", "&source=other")
	f.callback(f.authorize(loc), oc)
	if s, _ := f.signupSource("oauthsrc@example.com"); s != "Hacker News" {
		t.Fatalf("signup_source = %q after a second sign-in", s)
	}
	f.noErrors()
}

func TestOAuthPlanRoundTrip(t *testing.T) {
	t.Parallel()
	for _, plan := range []string{"lifetime", "year-pass", "pro-yearly", "pro-monthly", "pro"} {
		t.Run(plan, func(t *testing.T) {
			f := setup(t)
			f.fake.Subject, f.fake.Email = "88", "plan@example.com"
			loc, oc := f.startQuery("github", "&plan="+plan)
			if m := rawOAuthCookie(t, oc); m["pl"] != plan {
				t.Fatalf("cookie = %v, want pl=%s", m, plan)
			}
			if to, _ := f.callback(f.authorize(loc), oc); to != "/app?plan="+plan {
				t.Fatalf("redirect = %q, want /app?plan=%s", to, plan)
			}
		})
	}
	t.Run("unknown plan is ignored", func(t *testing.T) {
		f := setup(t)
		f.fake.Subject, f.fake.Email = "89", "plan2@example.com"
		loc, oc := f.startQuery("github", "&plan="+url.QueryEscape("evil&x=1"))
		if m := rawOAuthCookie(t, oc); m["pl"] != "" {
			t.Fatalf("cookie = %v, want no pl", m)
		}
		if to, _ := f.callback(f.authorize(loc), oc); to != "/app" {
			t.Fatalf("redirect = %q, want /app", to)
		}
	})
}

// TestOAuthFailureKeepsPlan: a failed sign-in flow returns to /app/signin with its error and the
// flow's allow-listed plan, so the landing's choice survives a retry (billing spec §5.5); an
// unknown plan, even one edited into the cookie, never reaches the redirect.
func TestOAuthFailureKeepsPlan(t *testing.T) {
	t.Parallel()
	f := setup(t)
	_, oc := f.startQuery("github", "&plan=lifetime")
	state := rawOAuthCookie(t, oc)["s"]
	if to, _ := f.callback("/api/auth/oauth/github/callback?error=access_denied&state="+state, oc); to != "/app/signin?error=oauth_cancelled&plan=lifetime" {
		t.Fatalf("cancelled -> %q", to)
	}
	_, oc = f.startQuery("github", "&plan=pro")
	if to, _ := f.callback("/api/auth/oauth/github/callback?state=wrong&code=x", oc); to != "/app/signin?error=oauth_failed&plan=pro" {
		t.Fatalf("state mismatch -> %q", to)
	}
	f.fake.Subject, f.fake.Email, f.fake.EmailVerified = "90", "unverified-plan@example.com", false
	loc, oc := f.startQuery("google", "&plan=pro-monthly")
	if to, _ := f.callback(f.authorize(loc), oc); to != "/app/signin?error=oauth_email_unverified&plan=pro-monthly" {
		t.Fatalf("unverified -> %q", to)
	}

	// No plan, or an unknown one: the error alone.
	_, oc = f.startQuery("github", "")
	if to, _ := f.callback("/api/auth/oauth/github/callback?state=wrong&code=x", oc); to != "/app/signin?error=oauth_failed" {
		t.Fatalf("no plan -> %q", to)
	}
	_, oc = f.startQuery("github", "&plan=pro")
	m := rawOAuthCookie(t, oc)
	m["pl"] = "evil&x=1"
	raw, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	edited := &http.Cookie{Name: oc.Name, Value: base64.RawURLEncoding.EncodeToString(raw)}
	if to, _ := f.callback("/api/auth/oauth/github/callback?state=wrong&code=x", edited); to != "/app/signin?error=oauth_failed" {
		t.Fatalf("edited plan -> %q", to)
	}
	f.noErrors()
}

func TestOAuthSourceInvalidBytesDoNotBreakSignUp(t *testing.T) {
	t.Parallel()
	f := setup(t)
	f.fake.Subject, f.fake.Email = "91", "bytes@example.com"
	loc, oc := f.startQuery("google", "&source=a%ffb%00c")
	if to, _ := f.callback(f.authorize(loc), oc); to != "/app" {
		t.Fatalf("redirect = %q, want /app", to)
	}
	if s, ok := f.signupSource("bytes@example.com"); !ok || s != "abc" {
		t.Fatalf("signup_source = %q, %v, want abc", s, ok)
	}
	f.noErrors()
}

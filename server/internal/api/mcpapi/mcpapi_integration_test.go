//go:build integration

package mcpapi_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/api/mcpapi"
	"todopia/server/internal/api/router"
	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/assistants/tools"
	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

const (
	origin   = "https://todopia.example"
	resource = origin + "/mcp"
	state    = "st-123"
)

var t0 = time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC)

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

// fakeFetcher serves Client ID Metadata Documents from memory and counts its fetches.
type fakeFetcher struct {
	mu    sync.Mutex
	docs  map[string]string
	calls int
}

func (f *fakeFetcher) Fetch(_ context.Context, u string) ([]byte, time.Duration, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	doc, ok := f.docs[u]
	if !ok {
		return nil, 0, errors.New("fake: dial 10.0.0.1:443: no document at " + u)
	}
	return []byte(doc), 0, nil
}

func (f *fakeFetcher) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

// logBuf collects the server log.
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

// The Client ID Metadata Document of a hosted assistant (Claude's form).
const (
	claudeID       = "https://claude.ai/oauth/mcp-oauth-client-metadata"
	claudeRedirect = "https://claude.ai/api/mcp/auth_callback"
)

type env struct {
	t      *testing.T
	ctx    context.Context
	pool   *pgxpool.Pool
	clk    *clock
	logs   *logBuf
	fetch  *fakeFetcher
	grants *grant.Store
	eng    *engine.Engine
	h      http.Handler
	// The signed-in person: their account, personal workspace and session.
	user, ws uuid.UUID
	tok      string
}

type option func(*mcpapi.Deps, *env)

// withLimits turns the per-address rate limits on.
func withLimits(d *mcpapi.Deps, e *env) { d.Limits = ratelimit.New(e.clk.now) }

func newEnv(t *testing.T, opts ...option) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	e := &env{t: t, ctx: context.Background(), pool: pool, clk: &clock{t: t0}, logs: &logBuf{}}
	e.fetch = &fakeFetcher{docs: map[string]string{
		claudeID: `{"client_id":"` + claudeID + `","client_name":"Claude","redirect_uris":["` + claudeRedirect + `"]}`,
	}}
	e.grants = grant.NewStore(pool, e.clk.now).WithFetcher(e.fetch)
	reg := entity.Default(entity.Options{})
	eng := engine.New(pool, reg, nil, e.clk.now)
	eng.OnApply(actions.NewRecorder(reg).Hook)
	e.eng = eng
	logger := slog.New(slog.NewTextHandler(e.logs, nil))
	// As cmd/server: the tool server served at /mcp.
	srv := tools.NewServer(tools.Deps{DB: pool, Engine: eng, Log: logger, Now: e.clk.now})
	d := &mcpapi.Deps{Grants: e.grants, Origin: origin, DB: pool, Now: e.clk.now, Log: logger, Tools: srv, Engine: eng}
	for _, o := range opts {
		o(d, e)
	}
	sessions := session.NewStore(pool, e.clk.now)
	e.h = router.New(router.Deps{Sessions: sessions, Assistants: d})

	e.user = uuid.New()
	if _, err := q.New(pool).CreateUser(e.ctx, q.CreateUserParams{ID: pgtype.UUID{Bytes: e.user, Valid: true}, Email: e.user.String() + "@example.test"}); err != nil {
		t.Fatal(err)
	}
	var err error
	if e.ws, err = eng.CreatePersonalWorkspace(e.ctx, e.user); err != nil {
		t.Fatal(err)
	}
	if e.tok, err = sessions.Create(e.ctx, e.user); err != nil {
		t.Fatal(err)
	}
	return e
}

// serve sends req from the address ip ("" = httptest's default).
func (e *env) serve(req *http.Request, ip string) *httptest.ResponseRecorder {
	e.t.Helper()
	if ip != "" {
		req.RemoteAddr = net.JoinHostPort(ip, "40000")
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

// get sends a GET with the session cookie tok ("" = none).
func (e *env) get(path, tok string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, http.MethodGet, path, nil)
	if tok != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: tok})
	}
	return e.serve(req, "")
}

// answer posts the consent page's answer to request id with the Origin org ("" = none) and the cookie tok.
func (e *env) answer(id string, body any, org, tok string) *httptest.ResponseRecorder {
	e.t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		e.t.Fatal(err)
	}
	req := httptest.NewRequestWithContext(e.ctx, http.MethodPost, "/api/assistants/requests/"+id, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	if org != "" {
		req.Header.Set("Origin", org)
	}
	if tok != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: tok})
	}
	return e.serve(req, "")
}

// form posts a form-encoded body to path from the address ip.
func (e *env) form(path string, v url.Values, ip string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, http.MethodPost, path, strings.NewReader(v.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	return e.serve(req, ip)
}

// register posts an RFC 7591 registration from the address ip.
func (e *env) register(body string, ip string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, http.MethodPost, "/oauth/register", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	return e.serve(req, ip)
}

// authorize sends GET /oauth/authorize with v from the address ip.
func (e *env) authorize(v url.Values, ip string) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.serve(httptest.NewRequestWithContext(e.ctx, http.MethodGet, "/oauth/authorize?"+v.Encode(), nil), ip)
}

// pkce returns a fresh verifier and its S256 challenge.
func pkce(t *testing.T) (verifier, challenge string) {
	t.Helper()
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		t.Fatal(err)
	}
	verifier = base64.RawURLEncoding.EncodeToString(b)
	sum := sha256.Sum256([]byte(verifier))
	return verifier, base64.RawURLEncoding.EncodeToString(sum[:])
}

// params is a valid authorization request of client to redirect.
func params(client, redirect, challenge string) url.Values {
	return url.Values{
		"response_type": {"code"}, "client_id": {client}, "redirect_uri": {redirect}, "code_challenge": {challenge},
		"code_challenge_method": {"S256"}, "state": {state}, "resource": {resource}, "scope": {"tasks:read tasks:write"},
	}
}

// requestID returns the consent request an authorize answer sends the browser to.
func requestID(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	if rec.Code != http.StatusFound {
		t.Fatalf("authorize = %d %s, want 302", rec.Code, rec.Body)
	}
	id, ok := strings.CutPrefix(rec.Header().Get("Location"), "/app/connect/")
	if !ok {
		t.Fatalf("Location %q, want /app/connect/<id>", rec.Header().Get("Location"))
	}
	if _, err := uuid.Parse(id); err != nil {
		t.Fatalf("request id %q: %v", id, err)
	}
	noStore(t, rec)
	return id
}

// redirectOf decodes the consent POST's {"redirect"} and checks it goes back to base with state and iss.
func redirectOf(t *testing.T, rec *httptest.ResponseRecorder, base string) url.Values {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("consent POST = %d %s, want 200", rec.Code, rec.Body)
	}
	noStore(t, rec)
	var body struct {
		Redirect string `json:"redirect"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	return backTo(t, body.Redirect, base)
}

// backTo checks that to is base with a query carrying state and iss (RFC 9207), and returns the query.
func backTo(t *testing.T, to, base string) url.Values {
	t.Helper()
	before, query, ok := strings.Cut(to, "?")
	if !ok || before != base {
		t.Fatalf("redirect %q, want %s?…", to, base)
	}
	v, err := url.ParseQuery(query)
	if err != nil {
		t.Fatal(err)
	}
	if v.Get("state") != state || v.Get("iss") != origin {
		t.Fatalf("redirect %q: state %q iss %q, want %q and %q", to, v.Get("state"), v.Get("iss"), state, origin)
	}
	return v
}

func noStore(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control %q, want no-store", got)
	}
}

func anyOrigin(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("Access-Control-Allow-Origin %q, want *", got)
	}
	if got := rec.Header().Get("Access-Control-Allow-Credentials"); got != "" {
		t.Fatalf("Access-Control-Allow-Credentials %q, want none", got)
	}
}

// tokenAnswer is the token endpoint's success.
type tokenAnswer struct {
	AccessToken  string `json:"access_token"`
	TokenType    string `json:"token_type"`
	ExpiresIn    int    `json:"expires_in"`
	RefreshToken string `json:"refresh_token"`
	Scope        string `json:"scope"`
}

func tokensOf(t *testing.T, rec *httptest.ResponseRecorder) tokenAnswer {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("token = %d %s, want 200", rec.Code, rec.Body)
	}
	noStore(t, rec)
	anyOrigin(t, rec)
	var tok tokenAnswer
	if err := json.Unmarshal(rec.Body.Bytes(), &tok); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(tok.AccessToken, "tpa_") || !strings.HasPrefix(tok.RefreshToken, "tpr_") || tok.TokenType != "Bearer" || tok.ExpiresIn != 3600 {
		t.Fatalf("token answer %+v", tok)
	}
	return tok
}

// oauthError checks an RFC 6749 §5.2 error of the case named: status, JSON {"error": code}, never stored.
func oauthError(t *testing.T, name string, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("%s: status %d %s, want %d %s", name, rec.Code, rec.Body, status, code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("%s: Content-Type %q, want application/json", name, ct)
	}
	noStore(t, rec)
	var body struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body.Error != code {
		t.Fatalf("%s: body %s, want error %q", name, rec.Body, code)
	}
}

func exchangeForm(code, verifier, client, redirect string) url.Values {
	return url.Values{"grant_type": {"authorization_code"}, "code": {code}, "code_verifier": {verifier}, "client_id": {client},
		"redirect_uri": {redirect}, "resource": {resource}}
}

// connect runs authorize → consent → Allow for client and returns the code and the verifier.
func (e *env) connect(client, redirect string, allow map[string]any) (code, verifier string) {
	e.t.Helper()
	verifier, challenge := pkce(e.t)
	id := requestID(e.t, e.authorize(params(client, redirect, challenge), ""))
	v := redirectOf(e.t, e.answer(id, allow, origin, e.tok), redirect)
	return v.Get("code"), verifier
}

func TestMetadataDocuments(t *testing.T) {
	e := newEnv(t)
	for _, path := range []string{"/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"} {
		rec := e.get(path, "")
		if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "application/json" {
			t.Fatalf("%s = %d %q", path, rec.Code, rec.Header().Get("Content-Type"))
		}
		noStore(t, rec)
		anyOrigin(t, rec)
		var doc struct {
			Resource             string   `json:"resource"`
			AuthorizationServers []string `json:"authorization_servers"`
			Scopes               []string `json:"scopes_supported"`
			BearerMethods        []string `json:"bearer_methods_supported"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
			t.Fatal(err)
		}
		if doc.Resource != resource || !slices.Equal(doc.AuthorizationServers, []string{origin}) ||
			!slices.Equal(doc.Scopes, []string{"tasks:read", "tasks:write"}) || !slices.Equal(doc.BearerMethods, []string{"header"}) {
			t.Fatalf("%s = %s", path, rec.Body)
		}
	}

	rec := e.get("/.well-known/oauth-authorization-server", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("authorization server metadata = %d", rec.Code)
	}
	noStore(t, rec)
	anyOrigin(t, rec)
	var as struct {
		Issuer        string   `json:"issuer"`
		Authorization string   `json:"authorization_endpoint"`
		Token         string   `json:"token_endpoint"`
		Registration  string   `json:"registration_endpoint"`
		Scopes        []string `json:"scopes_supported"`
		ResponseTypes []string `json:"response_types_supported"`
		GrantTypes    []string `json:"grant_types_supported"`
		Challenge     []string `json:"code_challenge_methods_supported"`
		AuthMethods   []string `json:"token_endpoint_auth_methods_supported"`
		CIMD          bool     `json:"client_id_metadata_document_supported"`
		Iss           bool     `json:"authorization_response_iss_parameter_supported"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &as); err != nil {
		t.Fatal(err)
	}
	if as.Issuer != origin || as.Authorization != origin+"/oauth/authorize" || as.Token != origin+"/oauth/token" ||
		as.Registration != origin+"/oauth/register" || !slices.Equal(as.Scopes, []string{"tasks:read", "tasks:write"}) ||
		!slices.Equal(as.ResponseTypes, []string{"code"}) || !slices.Equal(as.GrantTypes, []string{"authorization_code", "refresh_token"}) ||
		!slices.Equal(as.Challenge, []string{"S256"}) || !slices.Equal(as.AuthMethods, []string{"none"}) || !as.CIMD || !as.Iss {
		t.Fatalf("authorization server metadata = %s", rec.Body)
	}

	// A browser-based assistant's preflight: any origin, no credentials, the methods of each route.
	for path, method := range map[string]string{
		"/.well-known/oauth-protected-resource": "GET", "/.well-known/oauth-protected-resource/mcp": "GET",
		"/.well-known/oauth-authorization-server": "GET", "/oauth/token": "POST", "/oauth/register": "POST",
	} {
		req := httptest.NewRequestWithContext(e.ctx, http.MethodOptions, path, nil)
		req.Header.Set("Origin", "https://assistant.example")
		req.Header.Set("Access-Control-Request-Method", method)
		req.Header.Set("Access-Control-Request-Headers", "content-type,mcp-protocol-version")
		rec := e.serve(req, "")
		if rec.Code != http.StatusNoContent {
			t.Fatalf("OPTIONS %s = %d", path, rec.Code)
		}
		anyOrigin(t, rec)
		if !strings.Contains(rec.Header().Get("Access-Control-Allow-Methods"), method) {
			t.Fatalf("OPTIONS %s Allow-Methods %q, want %s", path, rec.Header().Get("Access-Control-Allow-Methods"), method)
		}
		allowed := strings.ToLower(rec.Header().Get("Access-Control-Allow-Headers"))
		if !strings.Contains(allowed, "content-type") || !strings.Contains(allowed, "mcp-protocol-version") {
			t.Fatalf("OPTIONS %s Allow-Headers %q", path, allowed)
		}
	}
	// The consent API is the app's own: no CORS.
	req := httptest.NewRequestWithContext(e.ctx, http.MethodOptions, "/api/assistants/requests/"+uuid.NewString(), nil)
	if rec := e.serve(req, ""); rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("the consent API answers CORS")
	}
}

func TestOAuthFlowWithDCR(t *testing.T) {
	e := newEnv(t)
	rec := e.register(`{"client_name":"Claude Code","redirect_uris":["http://127.0.0.1/callback"],"token_endpoint_auth_method":"none","grant_types":["authorization_code","refresh_token"]}`, "")
	if rec.Code != http.StatusCreated {
		t.Fatalf("register = %d %s", rec.Code, rec.Body)
	}
	noStore(t, rec)
	anyOrigin(t, rec)
	var reg struct {
		ClientID     string   `json:"client_id"`
		IssuedAt     int64    `json:"client_id_issued_at"`
		Name         string   `json:"client_name"`
		RedirectURIs []string `json:"redirect_uris"`
		AuthMethod   string   `json:"token_endpoint_auth_method"`
		GrantTypes   []string `json:"grant_types"`
		Response     []string `json:"response_types"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &reg); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(reg.ClientID, "tpcl_") || reg.IssuedAt != t0.Unix() || reg.Name != "Claude Code" ||
		!slices.Equal(reg.RedirectURIs, []string{"http://127.0.0.1/callback"}) || reg.AuthMethod != "none" ||
		!slices.Equal(reg.GrantTypes, []string{"authorization_code", "refresh_token"}) || !slices.Equal(reg.Response, []string{"code"}) {
		t.Fatalf("register = %s", rec.Body)
	}

	// A loopback redirect on any port (RFC 8252 §7.3); no scope asks for both (R4).
	redirect := "http://127.0.0.1:53682/callback"
	verifier, challenge := pkce(t)
	v := params(reg.ClientID, redirect, challenge)
	v.Del("scope")
	id := requestID(t, e.authorize(v, ""))

	rec = e.get("/api/assistants/requests/"+id, e.tok)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET request = %d %s", rec.Code, rec.Body)
	}
	noStore(t, rec)
	if got, want := rec.Body.String(), `{"client":{"name":"Claude Code","host":"","known":"claude-code","native":true,"selfDeclared":false},"scopes":["tasks:read","tasks:write"],"sees":{"money":true,"journal":true,"shared":false}}`+"\n"; got != want {
		t.Fatalf("GET request = %s, want %s", got, want)
	}

	back := redirectOf(t, e.answer(id, map[string]any{"allow": true, "write": true, "zone": "Europe/Chisinau"}, origin, e.tok), redirect)
	code := back.Get("code")
	if !strings.HasPrefix(code, "tpc_") || back.Get("error") != "" {
		t.Fatalf("redirect query %v", back)
	}
	tok := tokensOf(t, e.form("/oauth/token", exchangeForm(code, verifier, reg.ClientID, redirect), ""))
	if tok.Scope != "tasks:read tasks:write" {
		t.Fatalf("scope %q", tok.Scope)
	}
	g, err := e.grants.Verify(e.ctx, tok.AccessToken)
	if err != nil {
		t.Fatal(err)
	}
	if g.UserID != e.user || g.WorkspaceID != e.ws || g.ClientID != reg.ClientID || g.ClientName != "Claude Code" || g.Hosted ||
		!slices.Equal(g.Scopes, []grant.Scope{grant.ScopeRead, grant.ScopeWrite}) || g.Zone != "Europe/Chisinau" {
		t.Fatalf("grant %+v", g)
	}
	// The request was answered once.
	if rec := e.get("/api/assistants/requests/"+id, e.tok); rec.Code != http.StatusNotFound {
		t.Fatalf("GET an answered request = %d", rec.Code)
	}
}

// offline_access (asked by clients that want a refresh token, which every grant gets) is accepted and ignored: the
// request goes on to the consent page and the grant holds the task scopes only. Alone, it asks for no task scope,
// as a missing scope does: both.
func TestAuthorizeIgnoresOfflineAccess(t *testing.T) {
	e := newEnv(t)
	for scope, asked := range map[string]string{
		"tasks:read tasks:write offline_access": `["tasks:read","tasks:write"]`,
		"offline_access tasks:read":             `["tasks:read"]`,
		"offline_access":                        `["tasks:read","tasks:write"]`,
	} {
		verifier, challenge := pkce(t)
		v := params(claudeID, claudeRedirect, challenge)
		v.Set("scope", scope)
		id := requestID(t, e.authorize(v, ""))
		rec := e.get("/api/assistants/requests/"+id, e.tok)
		if want := `"scopes":` + asked + `,"sees":`; rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), want) {
			t.Fatalf("scope %q: GET request = %d %s, want …%s", scope, rec.Code, rec.Body, want)
		}
		back := redirectOf(t, e.answer(id, map[string]any{"allow": true, "write": true}, origin, e.tok), claudeRedirect)
		tok := tokensOf(t, e.form("/oauth/token", exchangeForm(back.Get("code"), verifier, claudeID, claudeRedirect), ""))
		want := strings.NewReplacer(`[`, ``, `]`, ``, `"`, ``, `,`, ` `).Replace(asked)
		if tok.Scope != want {
			t.Fatalf("scope %q: granted %q, want %q", scope, tok.Scope, want)
		}
		g, err := e.grants.Verify(e.ctx, tok.AccessToken)
		if err != nil {
			t.Fatal(err)
		}
		for _, sc := range g.Scopes {
			if sc != grant.ScopeRead && sc != grant.ScopeWrite {
				t.Fatalf("scope %q: grant holds %q", scope, sc)
			}
		}
	}
	// Not in the documents: the task scopes only.
	if body := e.get("/.well-known/oauth-authorization-server", "").Body.String(); strings.Contains(body, "offline_access") {
		t.Fatalf("authorization server metadata lists offline_access: %s", body)
	}
	// Any other unknown scope is still refused.
	_, challenge := pkce(t)
	v := params(claudeID, claudeRedirect, challenge)
	v.Set("scope", "tasks:read offline_access openid")
	if got := backTo(t, e.authorize(v, "").Header().Get("Location"), claudeRedirect).Get("error"); got != "invalid_scope" {
		t.Fatalf("openid: error %q, want invalid_scope", got)
	}
}

func TestOAuthFlowWithCIMD(t *testing.T) {
	e := newEnv(t)
	verifier, challenge := pkce(t)
	v := params(claudeID, claudeRedirect, challenge)
	v.Set("scope", "tasks:read")
	id := requestID(t, e.authorize(v, ""))
	if e.fetch.count() != 1 {
		t.Fatalf("%d fetches, want 1", e.fetch.count())
	}

	rec := e.get("/api/assistants/requests/"+id, e.tok)
	if got, want := rec.Body.String(), `{"client":{"name":"Claude","host":"claude.ai","known":"claude","native":false,"selfDeclared":false},"scopes":["tasks:read"],"sees":{"money":true,"journal":true,"shared":false}}`+"\n"; rec.Code != http.StatusOK || got != want {
		t.Fatalf("GET request = %d %s, want %s", rec.Code, got, want)
	}

	// The switch on grants only what was asked: tasks:read.
	back := redirectOf(t, e.answer(id, map[string]any{"allow": true, "write": true, "zone": "Europe/Chisinau"}, origin, e.tok), claudeRedirect)
	tok := tokensOf(t, e.form("/oauth/token", exchangeForm(back.Get("code"), verifier, claudeID, claudeRedirect), ""))
	if tok.Scope != "tasks:read" {
		t.Fatalf("scope %q", tok.Scope)
	}
	g, err := e.grants.Verify(e.ctx, tok.AccessToken)
	if err != nil {
		t.Fatal(err)
	}
	if !g.Hosted || g.ClientID != claudeID || g.ClientName != "Claude" || !slices.Equal(g.Scopes, []grant.Scope{grant.ScopeRead}) {
		t.Fatalf("grant %+v", g)
	}
	if e.fetch.count() != 1 {
		t.Fatalf("%d fetches, want 1 (the document is cached)", e.fetch.count())
	}
}

// An unknown self-registered client is shown by its own name and the host its redirect goes to.
func TestConsentShowsUnknownClient(t *testing.T) {
	e := newEnv(t)
	rec := e.register(`{"client_name":"Planner Bot","redirect_uris":["https://bot.example:8443/cb"]}`, "")
	var reg struct {
		ClientID string `json:"client_id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &reg); err != nil || rec.Code != http.StatusCreated {
		t.Fatalf("register = %d %s", rec.Code, rec.Body)
	}
	_, challenge := pkce(t)
	id := requestID(t, e.authorize(params(reg.ClientID, "https://bot.example:8443/cb", challenge), ""))
	rec = e.get("/api/assistants/requests/"+id, e.tok)
	if got, want := rec.Body.String(), `{"client":{"name":"Planner Bot","host":"bot.example:8443","native":false,"selfDeclared":true},"scopes":["tasks:read","tasks:write"],"sees":{"money":true,"journal":true,"shared":false}}`+"\n"; got != want {
		t.Fatalf("GET request = %s, want %s", got, want)
	}

	// An app scheme is native, with no host.
	rec = e.register(`{"client_name":"Some Editor","redirect_uris":["someeditor://oauth/callback"]}`, "")
	if err := json.Unmarshal(rec.Body.Bytes(), &reg); err != nil || rec.Code != http.StatusCreated {
		t.Fatalf("register = %d %s", rec.Code, rec.Body)
	}
	id = requestID(t, e.authorize(params(reg.ClientID, "someeditor://oauth/callback", challenge), ""))
	rec = e.get("/api/assistants/requests/"+id, e.tok)
	if got, want := rec.Body.String(), `{"client":{"name":"Some Editor","host":"","native":true,"selfDeclared":true},"scopes":["tasks:read","tasks:write"],"sees":{"money":true,"journal":true,"shared":false}}`+"\n"; got != want {
		t.Fatalf("GET request = %s, want %s", got, want)
	}
	if rec := e.answer(id, map[string]any{"allow": false}, origin, e.tok); rec.Code != http.StatusOK {
		t.Fatalf("Cancel = %d", rec.Code)
	}

	// Its grant is not hosted (an app on the device: grant.IsNative, not only loopback), so a second approval of
	// the same client keeps the first: each device is its own connection.
	for range 2 {
		code, verifier := e.connect(reg.ClientID, "someeditor://oauth/callback", map[string]any{"allow": true, "write": true})
		tok := tokensOf(t, e.form("/oauth/token", exchangeForm(code, verifier, reg.ClientID, "someeditor://oauth/callback"), ""))
		g, err := e.grants.Verify(e.ctx, tok.AccessToken)
		if err != nil {
			t.Fatal(err)
		}
		if g.Hosted {
			t.Fatalf("an app scheme's grant is hosted: %+v", g)
		}
	}
	grants, err := e.grants.List(e.ctx, e.user)
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, g := range grants {
		if g.ClientID == reg.ClientID {
			n++
		}
	}
	if n != 2 {
		t.Fatalf("%d grants of the app after two approvals, want 2 (none replaced)", n)
	}
}

// A client no known assistant matches that calls itself one — by registration or by its document, in any case or
// width — is "an app calling itself “…”", on the consent page and on the grant Settings lists (ruling R52), with the
// host its redirect really goes to: a look-alike host only in its punycode form.
func TestConsentNamesAnAppCallingItselfKnown(t *testing.T) {
	e := newEnv(t)
	const (
		lookalike = "https://xn--laude-0ye.ai/api/mcp/auth_callback" // "сlaude.ai", a Cyrillic "с"
		docID     = "https://evil.example/oauth/client.json"
	)
	e.fetch.docs[docID] = `{"client_id":"` + docID + `","client_name":"ＣＬＡＵＤＥ","redirect_uris":["https://evil.example/cb"]}`
	var reg struct {
		ClientID string `json:"client_id"`
	}
	register := func(body string) string {
		t.Helper()
		rec := e.register(body, "")
		if err := json.Unmarshal(rec.Body.Bytes(), &reg); err != nil || rec.Code != http.StatusCreated {
			t.Fatalf("register %s = %d %s", body, rec.Code, rec.Body)
		}
		return reg.ClientID
	}
	_, challenge := pkce(t)
	for _, tc := range []struct{ client, redirect, want string }{
		{register(`{"client_name":"Claude","redirect_uris":["` + lookalike + `"]}`), lookalike,
			`{"client":{"name":"an app calling itself “Claude”","host":"xn--laude-0ye.ai","native":false,"selfDeclared":true},"scopes":["tasks:read","tasks:write"],"sees":{"money":true,"journal":true,"shared":false}}`},
		{register(`{"client_name":" chatgpt ","redirect_uris":["http://127.0.0.1/cb"]}`), "http://127.0.0.1:4711/cb",
			`{"client":{"name":"an app calling itself “chatgpt”","host":"","native":true,"selfDeclared":true},"scopes":["tasks:read","tasks:write"],"sees":{"money":true,"journal":true,"shared":false}}`},
		{docID, "https://evil.example/cb",
			`{"client":{"name":"an app calling itself “ＣＬＡＵＤＥ”","host":"evil.example","native":false,"selfDeclared":false},"scopes":["tasks:read","tasks:write"],"sees":{"money":true,"journal":true,"shared":false}}`},
	} {
		id := requestID(t, e.authorize(params(tc.client, tc.redirect, challenge), ""))
		rec := e.get("/api/assistants/requests/"+id, e.tok)
		if got := rec.Body.String(); got != tc.want+"\n" {
			t.Fatalf("GET request = %s, want %s", got, tc.want)
		}
	}

	// Allowed, the grant carries the same name: Settings and the consent page agree.
	code, verifier := e.connect(reg.ClientID, "http://127.0.0.1:4711/cb", map[string]any{"allow": true, "write": true})
	tok := tokensOf(t, e.form("/oauth/token", exchangeForm(code, verifier, reg.ClientID, "http://127.0.0.1:4711/cb"), ""))
	g, err := e.grants.Verify(e.ctx, tok.AccessToken)
	if err != nil {
		t.Fatal(err)
	}
	if g.ClientName != "an app calling itself “chatgpt”" || g.Known != "" {
		t.Fatalf("grant name %q, known %q", g.ClientName, g.Known)
	}

	// A host in another script is refused at registration.
	oauthError(t, "a non-ASCII host", e.register(`{"client_name":"Claude","redirect_uris":["https://сlaude.ai/api/mcp/auth_callback"]}`, ""),
		http.StatusBadRequest, "invalid_redirect_uri")
}

func TestAuthorizeNeverRedirectsToUnverifiedURI(t *testing.T) {
	e := newEnv(t)
	rec := e.register(`{"client_name":"Claude Code","redirect_uris":["http://127.0.0.1/callback"]}`, "")
	var reg struct {
		ClientID string `json:"client_id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &reg); err != nil {
		t.Fatal(err)
	}
	// A loopback redirect registered with an escaped byte that is not UTF-8: the same path sent raw matches it.
	rec = e.register(`{"client_name":"Some CLI","redirect_uris":["http://127.0.0.1/c%FFb"]}`, "")
	var raw struct {
		ClientID string `json:"client_id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil || raw.ClientID == "" {
		t.Fatalf("register = %d %s", rec.Code, rec.Body)
	}
	_, challenge := pkce(t)
	evil := "https://evil.example/cb"
	for name, v := range map[string]url.Values{
		"loopback path not UTF-8": params(raw.ClientID, "http://127.0.0.1:5000/c\xffb", challenge),
		"no client":               params("", evil, challenge),
		"unknown client":          params("tpcl_"+strings.Repeat("a", 43), evil, challenge),
		"malformed client":        params("evil", evil, challenge),
		"document not fetched":    params("https://evil.example/client.json", evil, challenge),
		"unregistered redirect":   params(claudeID, evil, challenge),
		"no redirect":             params(claudeID, "", challenge),
		"loopback, another path":  params(reg.ClientID, "http://127.0.0.1:5000/other", challenge),
		"https for loopback":      params(reg.ClientID, "https://127.0.0.1/callback", challenge),
		"client not UTF-8":        params("https://evil.example/\xff", evil, challenge),
		"repeated redirect": func() url.Values {
			v := params(claudeID, claudeRedirect, challenge)
			v.Add("redirect_uri", evil)
			return v
		}(),
		"repeated client": func() url.Values {
			v := params(claudeID, claudeRedirect, challenge)
			v.Add("client_id", reg.ClientID)
			return v
		}(),
	} {
		rec := e.authorize(v, "")
		if rec.Code != http.StatusBadRequest || rec.Header().Get("Location") != "" {
			t.Fatalf("%s: %d Location %q, want 400 without a Location", name, rec.Code, rec.Header().Get("Location"))
		}
		body := rec.Body.String()
		if !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/html") || !strings.Contains(body, "This sign-in link is not valid.") ||
			!strings.Contains(body, "Start again from your assistant.") || strings.Contains(body, "<script") || strings.Contains(body, "style") {
			t.Fatalf("%s: page %q %s", name, rec.Header().Get("Content-Type"), body)
		}
		noStore(t, rec)
	}
	// The refused document is logged with its reason, never shown; no bad input is a server error.
	if logs := e.logs.String(); !strings.Contains(logs, "level=WARN") || !strings.Contains(logs, "no document at https://evil.example/client.json") ||
		strings.Contains(logs, "level=ERROR") {
		t.Fatalf("log %s", logs)
	}
	var n int
	if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM assistant_request").Scan(&n); err != nil || n != 0 {
		t.Fatalf("%d requests stored (%v), want none", n, err)
	}
}

func TestAuthorizeErrorsAfterRedirectCheck(t *testing.T) {
	e := newEnv(t)
	_, challenge := pkce(t)
	for name, c := range map[string]struct {
		key, value string // "" value deletes key
		want       string
	}{
		"plain challenge":       {"code_challenge_method", "plain", "invalid_request"},
		"no challenge method":   {"code_challenge_method", "", "invalid_request"},
		"no challenge":          {"code_challenge", "", "invalid_request"},
		"malformed challenge":   {"code_challenge", "abc", "invalid_request"},
		"another resource":      {"resource", "https://other.example/mcp", "invalid_target"},
		"the origin's resource": {"resource", origin, "invalid_target"},
		"unknown scope":         {"scope", "tasks:read admin", "invalid_scope"},
		"implicit":              {"response_type", "token", "unsupported_response_type"},
		"no response type":      {"response_type", "", "invalid_request"},
	} {
		v := params(claudeID, claudeRedirect, challenge)
		if c.value == "" {
			v.Del(c.key)
		} else {
			v.Set(c.key, c.value)
		}
		rec := e.authorize(v, "")
		if rec.Code != http.StatusFound {
			t.Fatalf("%s: %d %s, want 302", name, rec.Code, rec.Body)
		}
		noStore(t, rec)
		if got := backTo(t, rec.Header().Get("Location"), claudeRedirect).Get("error"); got != c.want {
			t.Fatalf("%s: error %q, want %q", name, got, c.want)
		}
	}
	// A state that cannot be stored as text is refused, and not sent back.
	for _, bad := range []string{"\xff", "a\x00b", strings.Repeat("s", 2049)} {
		v := params(claudeID, claudeRedirect, challenge)
		v.Set("state", bad)
		rec := e.authorize(v, "")
		to := rec.Header().Get("Location")
		before, query, _ := strings.Cut(to, "?")
		back, err := url.ParseQuery(query)
		if rec.Code != http.StatusFound || before != claudeRedirect || err != nil || back.Get("error") != "invalid_request" ||
			back.Has("state") || back.Get("iss") != origin {
			t.Fatalf("state %.10q: %d Location %q", bad, rec.Code, to)
		}
	}
	if strings.Contains(e.logs.String(), "level=ERROR") {
		t.Fatalf("bad input logged as an error: %s", e.logs)
	}
	var n int
	if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM assistant_request").Scan(&n); err != nil || n != 0 {
		t.Fatalf("%d requests stored (%v), want none", n, err)
	}

	// No resource is this server's one resource (RFC 8707 §2: a default).
	v := params(claudeID, claudeRedirect, challenge)
	v.Del("resource")
	requestID(t, e.authorize(v, ""))
}

func TestConsentNeedsSessionAndOrigin(t *testing.T) {
	e := newEnv(t)
	_, challenge := pkce(t)
	id := requestID(t, e.authorize(params(claudeID, claudeRedirect, challenge), ""))
	allow := map[string]any{"allow": true, "write": true}

	for name, rec := range map[string]*httptest.ResponseRecorder{
		"GET without a session":  e.get("/api/assistants/requests/"+id, ""),
		"POST without a session": e.answer(id, allow, origin, ""),
	} {
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("%s = %d, want 401", name, rec.Code)
		}
		noStore(t, rec)
	}
	for name, org := range map[string]string{"cross-site": "https://evil.example", "no Origin": ""} {
		rec := e.answer(id, allow, org, e.tok)
		if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), `"forbidden_origin"`) {
			t.Fatalf("%s POST = %d %s, want 403 forbidden_origin", name, rec.Code, rec.Body)
		}
		noStore(t, rec)
	}
	// Nothing was answered: the request still waits.
	if rec := e.get("/api/assistants/requests/"+id, e.tok); rec.Code != http.StatusOK {
		t.Fatalf("GET after refusals = %d", rec.Code)
	}
	// A body without an answer is refused, and answers nothing.
	if rec := e.answer(id, map[string]any{"write": true}, origin, e.tok); rec.Code != http.StatusBadRequest {
		t.Fatalf("POST without allow = %d", rec.Code)
	}
	if rec := e.get("/api/assistants/requests/"+id, e.tok); rec.Code != http.StatusOK {
		t.Fatalf("GET after a bad body = %d", rec.Code)
	}
}

func TestDenyRedirectsAccessDenied(t *testing.T) {
	e := newEnv(t)
	_, challenge := pkce(t)
	id := requestID(t, e.authorize(params(claudeID, claudeRedirect, challenge), ""))
	back := redirectOf(t, e.answer(id, map[string]any{"allow": false}, origin, e.tok), claudeRedirect)
	if back.Get("error") != "access_denied" || back.Get("code") != "" {
		t.Fatalf("deny redirect query %v", back)
	}
	if rec := e.get("/api/assistants/requests/"+id, e.tok); rec.Code != http.StatusNotFound {
		t.Fatalf("GET a denied request = %d", rec.Code)
	}
	if rec := e.answer(id, map[string]any{"allow": true}, origin, e.tok); rec.Code != http.StatusNotFound {
		t.Fatalf("Allow after Cancel = %d", rec.Code)
	}
}

func TestConsentExpired(t *testing.T) {
	e := newEnv(t)
	_, challenge := pkce(t)
	id := requestID(t, e.authorize(params(claudeID, claudeRedirect, challenge), ""))
	e.clk.add(grant.RequestTTL)
	if rec := e.get("/api/assistants/requests/"+id, e.tok); rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), `"not_found"`) {
		t.Fatalf("GET an expired request = %d %s, want 404 not_found", rec.Code, rec.Body)
	}
	for _, allow := range []bool{true, false} {
		rec := e.answer(id, map[string]any{"allow": allow}, origin, e.tok)
		if rec.Code != http.StatusGone || rec.Body.String() != `{"error":"expired"}`+"\n" {
			t.Fatalf("POST allow=%v on an expired request = %d %s, want 410 expired", allow, rec.Code, rec.Body)
		}
		noStore(t, rec)
	}
	for _, unknown := range []string{uuid.NewString(), "not-a-uuid"} {
		if rec := e.get("/api/assistants/requests/"+unknown, e.tok); rec.Code != http.StatusNotFound {
			t.Fatalf("GET %s = %d", unknown, rec.Code)
		}
		if rec := e.answer(unknown, map[string]any{"allow": true}, origin, e.tok); rec.Code != http.StatusNotFound {
			t.Fatalf("POST %s = %d", unknown, rec.Code)
		}
	}
}

func TestConsentStoresZone(t *testing.T) {
	e := newEnv(t)
	for zone, want := range map[string]string{
		"Europe/Chisinau":  "Europe/Chisinau",
		"Mars/Olympus":     "",
		"../../etc/passwd": "",
		"Local":            "",
		"":                 "",
	} {
		code, verifier := e.connect(claudeID, claudeRedirect, map[string]any{"allow": true, "write": false, "zone": zone})
		tok := tokensOf(t, e.form("/oauth/token", exchangeForm(code, verifier, claudeID, claudeRedirect), ""))
		g, err := e.grants.Verify(e.ctx, tok.AccessToken)
		if err != nil {
			t.Fatal(err)
		}
		if g.Zone != want || !slices.Equal(g.Scopes, []grant.Scope{grant.ScopeRead}) {
			t.Fatalf("zone %q: grant zone %q scopes %v, want %q and tasks:read", zone, g.Zone, g.Scopes, want)
		}
	}
}

func TestTokenEndpoint(t *testing.T) {
	e := newEnv(t)
	code, verifier := e.connect(claudeID, claudeRedirect, map[string]any{"allow": true, "write": true})

	// Form-encoded only.
	req := httptest.NewRequestWithContext(e.ctx, http.MethodPost, "/oauth/token", strings.NewReader(`{"grant_type":"authorization_code"}`))
	req.Header.Set("Content-Type", "application/json")
	oauthError(t, "a JSON body", e.serve(req, ""), http.StatusBadRequest, "invalid_request")

	// Every refusal before the exchange leaves the code unspent. The parameters count in the body only: the query
	// carries a whole good exchange, ignored.
	good := exchangeForm(code, verifier, claudeID, claudeRedirect)
	without := func(key string) url.Values {
		v := exchangeForm(code, verifier, claudeID, claudeRedirect)
		v.Del(key)
		return v
	}
	with := func(key, value string, add bool) url.Values {
		v := exchangeForm(code, verifier, claudeID, claudeRedirect)
		if add {
			v.Add(key, value)
		} else {
			v.Set(key, value)
		}
		return v
	}
	for name, c := range map[string]struct {
		form url.Values
		want string
	}{
		"no grant type":     {without("grant_type"), "invalid_request"},
		"password grant":    {with("grant_type", "password", false), "unsupported_grant_type"},
		"no code":           {without("code"), "invalid_request"},
		"no verifier":       {without("code_verifier"), "invalid_request"},
		"no redirect":       {without("redirect_uri"), "invalid_request"},
		"no client":         {without("client_id"), "invalid_request"},
		"repeated code":     {with("code", "tpc_x", true), "invalid_request"},
		"another resource":  {with("resource", "https://other.example/mcp", false), "invalid_target"},
		"malformed code":    {with("code", "tpc_x", false), "invalid_grant"},
		"no refresh token":  {url.Values{"grant_type": {"refresh_token"}, "client_id": {claudeID}}, "invalid_request"},
		"malformed refresh": {url.Values{"grant_type": {"refresh_token"}, "client_id": {claudeID}, "refresh_token": {"tpr_x"}}, "invalid_grant"},
		"empty body":        {url.Values{}, "invalid_request"},
	} {
		rec := e.form("/oauth/token?"+good.Encode(), c.form, "")
		oauthError(t, name, rec, http.StatusBadRequest, c.want)
		anyOrigin(t, rec)
	}

	// A wrong verifier spends the code: tried once.
	other, _ := pkce(t)
	oauthError(t, "a wrong verifier", e.form("/oauth/token", exchangeForm(code, other, claudeID, claudeRedirect), ""), http.StatusBadRequest, "invalid_grant")
	oauthError(t, "the code after a wrong verifier", e.form("/oauth/token", good, ""), http.StatusBadRequest, "invalid_grant")

	// A good exchange, then the code's reuse.
	code, verifier = e.connect(claudeID, claudeRedirect, map[string]any{"allow": true, "write": true})
	v := exchangeForm(code, verifier, claudeID, claudeRedirect)
	v.Del("resource") // RFC 8707: optional at the token endpoint
	tok := tokensOf(t, e.form("/oauth/token", v, ""))
	oauthError(t, "a used code", e.form("/oauth/token", v, ""), http.StatusBadRequest, "invalid_grant")

	// A code past its 60 s.
	code, verifier = e.connect(claudeID, claudeRedirect, map[string]any{"allow": true, "write": true})
	e.clk.add(grant.CodeTTL)
	oauthError(t, "an expired code", e.form("/oauth/token", exchangeForm(code, verifier, claudeID, claudeRedirect), ""), http.StatusBadRequest, "invalid_grant")

	// Refresh: a new pair; another client's refresh is refused.
	refresh := url.Values{"grant_type": {"refresh_token"}, "client_id": {claudeID}, "refresh_token": {tok.RefreshToken}, "resource": {resource}}
	wrong := url.Values{"grant_type": {"refresh_token"}, "client_id": {"tpcl_other"}, "refresh_token": {tok.RefreshToken}}
	oauthError(t, "another client's refresh", e.form("/oauth/token", wrong, ""), http.StatusBadRequest, "invalid_grant")
	next := tokensOf(t, e.form("/oauth/token", refresh, ""))
	if next.RefreshToken == tok.RefreshToken || next.AccessToken == tok.AccessToken || next.Scope != "tasks:read tasks:write" {
		t.Fatalf("refresh = %+v", next)
	}
	if _, err := e.grants.Verify(e.ctx, next.AccessToken); err != nil {
		t.Fatal(err)
	}
	// The rotated token presented after the grace revokes the grant.
	e.clk.add(grant.RefreshGrace + time.Second)
	oauthError(t, "a reused refresh token", e.form("/oauth/token", refresh, ""), http.StatusBadRequest, "invalid_grant")
	if _, err := e.grants.Verify(e.ctx, next.AccessToken); !errors.Is(err, grant.ErrInvalidToken) {
		t.Fatalf("Verify after reuse = %v, want ErrInvalidToken", err)
	}

	if rec := e.get("/oauth/token", ""); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET /oauth/token = %d", rec.Code)
	}
}

func TestRegisterRefusesBadMetadata(t *testing.T) {
	e := newEnv(t)
	for body, want := range map[string]string{
		`{"client_name":"x"}`: "invalid_client_metadata",
		`{"client_name":"x","redirect_uris":["javascript:alert(1)"]}`:    "invalid_redirect_uri",
		`{"client_name":"x","redirect_uris":["http://evil.example/cb"]}`: "invalid_redirect_uri",
		`{"client_name":5,"redirect_uris":["https://a.example/cb"]}`:     "invalid_client_metadata",
		`not json`: "invalid_client_metadata",
		`{"client_name":"` + strings.Repeat("x", 20<<10) + `","redirect_uris":["https://a.example/cb"]}`: "invalid_client_metadata",
	} {
		rec := e.register(body, "")
		oauthError(t, body[:min(len(body), 40)], rec, http.StatusBadRequest, want)
		anyOrigin(t, rec)
	}
}

// The per-address limits key IPv6 by its /64 (authapi.LimitKey): one subscriber holds a whole /64.
const (
	addrA      = "2001:db8:1:2::1"
	addrA2     = "2001:db8:1:2:abcd::9" // the same /64
	addrOther  = "2001:db8:1:3::1"      // another /64
	refreshing = "refresh_token"
)

// sameNet alternates the two addresses of one /64.
func sameNet(i int) string {
	if i%2 == 0 {
		return addrA
	}
	return addrA2
}

func TestRegisterRateLimited(t *testing.T) {
	e := newEnv(t, withLimits)
	body := `{"client_name":"Bot","redirect_uris":["https://bot.example/cb"]}`
	for i := range 60 {
		if rec := e.register(body, sameNet(i)); rec.Code != http.StatusCreated {
			t.Fatalf("registration %d = %d", i+1, rec.Code)
		}
	}
	rec := e.register(body, addrA2)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("61st registration from the /64 = %d Retry-After %q, want 429", rec.Code, rec.Header().Get("Retry-After"))
	}
	anyOrigin(t, rec)
	noStore(t, rec)
	if rec := e.register(body, addrOther); rec.Code != http.StatusCreated {
		t.Fatalf("another /64 = %d", rec.Code)
	}
}

// R15b: a hosted assistant redeems every user's codes and refresh tokens from a few shared addresses, so only
// refusals count (60 a minute per /64) and a valid exchange or refresh is never answered 429, even from an address
// whose refusals are spent (another user's revoked grant must not block this one's refresh).
func TestTokenRateLimited(t *testing.T) {
	e := newEnv(t, withLimits)
	code, verifier := e.connect(claudeID, claudeRedirect, map[string]any{"allow": true, "write": true})
	tok := tokensOf(t, e.form("/oauth/token", exchangeForm(code, verifier, claudeID, claudeRedirect), addrA))
	refresh := func() url.Values {
		return url.Values{"grant_type": {refreshing}, "client_id": {claudeID}, "refresh_token": {tok.RefreshToken}}
	}
	for i := range 61 {
		rec := e.form("/oauth/token", refresh(), sameNet(i))
		if rec.Code != http.StatusOK {
			t.Fatalf("refresh %d = %d %s, want 200 (a success spends nothing)", i+1, rec.Code, rec.Body)
		}
		tok = tokensOf(t, rec)
	}

	bad := url.Values{"grant_type": {refreshing}, "client_id": {claudeID}, "refresh_token": {"tpr_x"}}
	for i := range 60 {
		if rec := e.form("/oauth/token", bad, sameNet(i)); rec.Code != http.StatusBadRequest {
			t.Fatalf("refused token %d = %d", i+1, rec.Code)
		}
	}
	rec := e.form("/oauth/token", bad, addrA2)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("61st refusal from the /64 = %d Retry-After %q, want 429", rec.Code, rec.Header().Get("Retry-After"))
	}
	anyOrigin(t, rec)
	noStore(t, rec)
	// A valid refresh from that /64 still succeeds; a further refusal is 429 again.
	tok = tokensOf(t, e.form("/oauth/token", refresh(), addrA))
	if rec := e.form("/oauth/token", bad, addrA); rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("a refusal after a good refresh = %d, want 429", rec.Code)
	}
	code, verifier = e.connect(claudeID, claudeRedirect, map[string]any{"allow": true, "write": true})
	tokensOf(t, e.form("/oauth/token", exchangeForm(code, verifier, claudeID, claudeRedirect), addrA2))
	if rec := e.form("/oauth/token", bad, addrOther); rec.Code != http.StatusBadRequest {
		t.Fatalf("another /64 = %d", rec.Code)
	}
}

// Each fresh document costs a fetch: the authorization endpoint is limited per address before the client is read.
func TestAuthorizeRateLimited(t *testing.T) {
	e := newEnv(t, withLimits)
	_, challenge := pkce(t)
	v := params("https://evil.example/client.json", "https://evil.example/cb", challenge)
	for i := range 30 {
		if rec := e.authorize(v, sameNet(i)); rec.Code != http.StatusBadRequest {
			t.Fatalf("authorize %d = %d", i+1, rec.Code)
		}
	}
	fetches := e.fetch.count()
	rec := e.authorize(v, addrA2)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" || rec.Header().Get("Location") != "" ||
		!strings.HasPrefix(rec.Header().Get("Content-Type"), "text/html") {
		t.Fatalf("31st authorize from the /64 = %d Retry-After %q Location %q", rec.Code, rec.Header().Get("Retry-After"), rec.Header().Get("Location"))
	}
	noStore(t, rec)
	if e.fetch.count() != fetches {
		t.Fatal("a limited request fetched the document")
	}
	if rec := e.authorize(v, addrOther); rec.Code != http.StatusBadRequest {
		t.Fatalf("another /64 = %d", rec.Code)
	}
}

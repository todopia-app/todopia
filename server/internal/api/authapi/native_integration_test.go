//go:build integration

package authapi_test

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/api/authapi"
	"todopia/server/internal/identity/session"
)

// The native client of ADR 0044: X-TP-Client: native gets a bearer token instead of a cookie, the
// bearer authenticates every route, and OAuth hands off through a PKCE-bound one-time code.

const nativeRedirect = "com.todopia.app:/oauth"

// RFC 7636 appendix B.
const (
	pkceVerifier  = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
	pkceChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
)

func setupNative(t *testing.T) *fx {
	t.Helper()
	return setupWith(t, func(d *authapi.Deps) { d.NativeRedirect = nativeRedirect })
}

// nativeReq is f.req as the app sends it: X-TP-Client: native, no Origin.
func (f *fx) nativeReq(method, path, body string) *http.Request {
	f.t.Helper()
	r := f.req(method, path, body)
	r.Header.Del("Origin")
	r.Header.Set("X-TP-Client", "native")
	return r
}

// bearer adds Authorization: Bearer token to r.
func bearer(r *http.Request, token string) *http.Request {
	r.Header.Set("Authorization", "Bearer "+token)
	return r
}

// decodeToken checks that body is exactly Me plus "token" and returns both.
func decodeToken(t *testing.T, resp reply, body []byte) (meBody, string) {
	t.Helper()
	wantStatus(t, resp, body, 200)
	if vs := resp.Header.Values("Set-Cookie"); len(vs) != 0 {
		t.Fatalf("native answer set cookies: %v", vs)
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(body, &raw); err != nil {
		t.Fatal(err)
	}
	var token string
	if err := json.Unmarshal(raw["token"], &token); err != nil || len(token) != 43 {
		t.Fatalf("token = %s (%v)", raw["token"], err)
	}
	delete(raw, "token")
	rest, err := json.Marshal(raw)
	if err != nil {
		t.Fatal(err)
	}
	return decodeMe(t, rest), token
}

// The web's sign-in answer is Me, byte for byte, and the native one is the
// same Me plus "token", without a cookie.
func TestNativeSignInReturnsTokenWebUnchanged(t *testing.T) {
	t.Parallel()
	f := setupNative(t)
	_, me := f.signUp("ada@example.com")
	creds := js(map[string]string{"email": "ada@example.com", "password": pw})

	resp, body := f.call("POST", "/api/auth/signin", creds)
	wantStatus(t, resp, body, 200)
	want := fmt.Sprintf(`{"user":{"id":%q,"email":"ada@example.com","hasPassword":true,"providers":[]},"workspaceId":%q,"attachments":false,"storage_quota":1073741824,"calendars":[]}`+"\n",
		me.User.ID, me.WorkspaceID)
	if string(body) != want {
		t.Fatalf("web body = %q, want %q", body, want)
	}
	line := setCookieLine(resp, session.CookieName)
	if !regexp.MustCompile(`^tp_session=[A-Za-z0-9_-]{43}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax$`).MatchString(line) {
		t.Fatalf("web Set-Cookie = %q", line)
	}

	resp, body = f.do(f.nativeReq("POST", "/api/auth/signin", creds))
	got, token := decodeToken(t, resp, body)
	if !reflect.DeepEqual(got, me) {
		t.Fatalf("native Me = %+v, want %+v", got, me)
	}
	// The token is a bearer for HTTP routes; it is not a cookie the server knows of.
	resp, body = f.do(bearer(f.req("GET", "/api/auth/me", ""), token))
	wantStatus(t, resp, body, 200)
	if !reflect.DeepEqual(decodeMe(t, body), me) {
		t.Fatalf("me with bearer = %s", body)
	}
	if len(resp.Header.Values("Set-Cookie")) != 0 {
		t.Fatalf("bearer request set cookies: %v", resp.Header.Values("Set-Cookie"))
	}
	r := bearer(f.req("GET", "/sync/bootstrap?ws="+me.WorkspaceID, ""), token)
	if resp, body := f.do(r); resp.StatusCode != 200 {
		t.Fatalf("bootstrap with bearer = %d %s", resp.StatusCode, body)
	}
	// A bad bearer is unauthenticated even with a valid cookie.
	c := cookie(func() reply { resp, _ := f.call("POST", "/api/auth/signin", creds); return resp }(), session.CookieName)
	resp, body = f.do(bearer(f.req("GET", "/api/auth/me", ""), strings.Repeat("a", 43)), c)
	wantError(t, resp, body, 401, "unauthenticated")
	f.noErrors()
}

// Sign-up verify and reset confirm mint a token for the native header too.
func TestNativeSignUpAndResetReturnTokens(t *testing.T) {
	t.Parallel()
	f := setupNative(t)
	resp, body := f.do(f.nativeReq("POST", "/api/auth/signup", js(map[string]string{"email": "bo@example.com", "password": pw})))
	wantStatus(t, resp, body, 202)
	resp, body = f.do(f.nativeReq("POST", "/api/auth/signup/verify", js(map[string]string{"email": "bo@example.com", "code": f.mail.code(t, "bo@example.com")})))
	me, first := decodeToken(t, resp, body)
	if me.User.Email != "bo@example.com" {
		t.Fatalf("me = %+v", me)
	}
	f.clk.advance(2 * time.Minute)

	resp, body = f.do(f.nativeReq("POST", "/api/auth/reset", js(map[string]string{"email": "bo@example.com"})))
	wantStatus(t, resp, body, 202)
	resp, body = f.do(f.nativeReq("POST", "/api/auth/reset/confirm", js(map[string]string{
		"email": "bo@example.com", "code": f.mail.code(t, "bo@example.com"), "password": pw + "!",
	})))
	_, second := decodeToken(t, resp, body)
	// The reset revoked every earlier session, the first token included.
	resp, body = f.do(bearer(f.req("GET", "/api/auth/me", ""), first))
	wantError(t, resp, body, 401, "unauthenticated")
	resp, body = f.do(bearer(f.req("GET", "/api/auth/me", ""), second))
	wantStatus(t, resp, body, 200)
}

// The native header and a bearer stand in for the Origin; a browser request is checked as before.
func TestNativeOriginRules(t *testing.T) {
	t.Parallel()
	f := setupNative(t)
	f.signUp("o@example.com")
	creds := js(map[string]string{"email": "o@example.com", "password": pw})

	// The header passes with no Origin or a foreign one (a browser cannot send it cross-site).
	for _, o := range []string{"", "https://evil.example"} {
		r := f.nativeReq("POST", "/api/auth/signin", creds)
		if o != "" {
			r.Header.Set("Origin", o)
		}
		resp, body := f.do(r)
		decodeToken(t, resp, body)
	}
	// Without it the Origin rule is unchanged, also for another X-TP-Client value.
	for _, client := range []string{"", "web", "Native"} {
		r := f.req("POST", "/api/auth/signin", creds)
		r.Header.Del("Origin")
		if client != "" {
			r.Header.Set("X-TP-Client", client)
		}
		resp, body := f.do(r)
		wantError(t, resp, body, 403, "forbidden_origin")
	}

	// A bearer passes the Origin check on the session routes without the header.
	resp, body := f.do(f.nativeReq("POST", "/api/auth/signin", creds))
	_, token := decodeToken(t, resp, body)
	r := bearer(f.req("POST", "/api/auth/password", js(map[string]string{"current": pw, "password": pw + "?"})), token)
	r.Header.Del("Origin")
	resp, body = f.do(r)
	wantStatus(t, resp, body, 204)
	// A bad bearer is not ambient either: it reaches Require, which answers 401 (the app's
	// "session lost"), never 403.
	for _, bad := range []string{strings.Repeat("a", 43), token[:42], ""} {
		r = bearer(f.req("POST", "/api/auth/signout", ""), bad)
		r.Header.Del("Origin")
		resp, body = f.do(r)
		wantError(t, resp, body, 401, "unauthenticated")
	}

	// The native header never lets a cookie session skip the Origin rule.
	creds = js(map[string]string{"email": "o@example.com", "password": pw + "?"}) // changed above
	resp, body = f.call("POST", "/api/auth/signin", creds)
	wantStatus(t, resp, body, 200)
	c := cookie(resp, session.CookieName)
	for _, path := range []string{"/api/auth/signout", "/api/auth/signin"} {
		b := ""
		if path == "/api/auth/signin" {
			b = creds
		}
		resp, body = f.do(f.nativeReq("POST", path, b), c)
		wantError(t, resp, body, 403, "forbidden_origin")
	}
	f.me(c) // the refused sign-out left the session alone

	// Another Authorization scheme (a proxy's Basic) is ignored: the cookie works as before, and
	// the Origin rule applies to it.
	r = f.req("GET", "/api/auth/me", "")
	r.Header.Set("Authorization", "Basic dXNlcjpwYXNz")
	resp, body = f.do(r, c)
	wantStatus(t, resp, body, 200)
	r = f.req("POST", "/api/auth/signout", "")
	r.Header.Del("Origin")
	r.Header.Set("Authorization", "Basic dXNlcjpwYXNz")
	resp, body = f.do(r, c)
	wantError(t, resp, body, 403, "forbidden_origin")
}

// Sign-out with a bearer is a bare 204 (no cookie to clear, no Clear-Site-Data) and revokes it;
// sign-out everywhere revokes every token.
func TestNativeSignOut(t *testing.T) {
	t.Parallel()
	f := setupNative(t)
	c, _ := f.signUp("out@example.com")
	creds := js(map[string]string{"email": "out@example.com", "password": pw})
	tokens := make([]string, 3)
	for i := range tokens {
		resp, body := f.do(f.nativeReq("POST", "/api/auth/signin", creds))
		_, tokens[i] = decodeToken(t, resp, body)
	}

	resp, body := f.do(bearer(f.nativeReq("POST", "/api/auth/signout", ""), tokens[0]))
	wantStatus(t, resp, body, 204)
	if len(resp.Header.Values("Set-Cookie")) != 0 || resp.Header.Get("Clear-Site-Data") != "" {
		t.Fatalf("bearer sign-out headers = %v", resp.Header)
	}
	resp, body = f.do(bearer(f.req("GET", "/api/auth/me", ""), tokens[0]))
	wantError(t, resp, body, 401, "unauthenticated")

	resp, body = f.do(bearer(f.nativeReq("POST", "/api/auth/signout-all", ""), tokens[1]))
	wantStatus(t, resp, body, 204)
	for _, tok := range tokens[1:] {
		resp, body = f.do(bearer(f.req("GET", "/api/auth/me", ""), tok))
		wantError(t, resp, body, 401, "unauthenticated")
	}
	resp, body = f.call("GET", "/api/auth/me", "", c)
	wantError(t, resp, body, 401, "unauthenticated")
}

// Deletion with a bearer: the request, the code and the bare 204.
func TestNativeDeleteAccount(t *testing.T) {
	t.Parallel()
	f := setupNative(t)
	f.signUp("del@example.com")
	resp, body := f.do(f.nativeReq("POST", "/api/auth/signin", js(map[string]string{"email": "del@example.com", "password": pw})))
	_, token := decodeToken(t, resp, body)
	resp, body = f.do(bearer(f.nativeReq("POST", "/api/auth/delete", ""), token))
	wantStatus(t, resp, body, 202)
	resp, body = f.do(bearer(f.nativeReq("POST", "/api/auth/delete/confirm", js(map[string]string{"code": f.mail.code(t, "del@example.com")})), token))
	wantStatus(t, resp, body, 204)
	if len(resp.Header.Values("Set-Cookie")) != 0 {
		t.Fatalf("bearer delete set cookies: %v", resp.Header.Values("Set-Cookie"))
	}
	if n := f.count(`SELECT count(*) FROM app_user`); n != 0 {
		t.Fatalf("users = %d", n)
	}
}

// nativeStart starts a native OAuth sign-in and returns the provider redirect and the flow cookie.
func (f *fx) nativeStart(provider string) (*url.URL, *http.Cookie) {
	f.t.Helper()
	resp, body := f.call("GET", "/api/auth/oauth/"+provider+"/start?intent=signin&client=native&challenge="+pkceChallenge, "")
	wantStatus(f.t, resp, body, 302)
	loc, err := url.Parse(resp.Header.Get("Location"))
	if err != nil {
		f.t.Fatal(err)
	}
	c := cookie(resp, "tp_oauth")
	if c == nil || !c.HttpOnly || c.SameSite != http.SameSiteLaxMode || c.Path != "/api/auth/oauth" || c.MaxAge != 600 {
		f.t.Fatalf("tp_oauth cookie = %+v", c)
	}
	raw, err := base64.RawURLEncoding.DecodeString(c.Value)
	if err != nil {
		f.t.Fatal(err)
	}
	var m map[string]string
	if err := json.Unmarshal(raw, &m); err != nil {
		f.t.Fatal(err)
	}
	if m["p"] != provider || m["i"] != "signin" || m["c"] != "native" || m["ac"] != pkceChallenge || m["u"] != "" {
		f.t.Fatalf("tp_oauth = %v", m)
	}
	// A native start forces the provider's account chooser (no silent approval of someone else's
	// challenge); the web's start does not.
	if got := loc.Query().Get("prompt"); got != "select_account" {
		f.t.Fatalf("native %s start prompt = %q", provider, got)
	}
	return loc, c
}

// nativeCode runs a native OAuth sign-in to its callback and returns the handoff code.
func (f *fx) nativeCode(provider string) string {
	f.t.Helper()
	loc, c := f.nativeStart(provider)
	to, resp := f.callback(f.authorize(loc), c)
	if cookie(resp, session.CookieName) != nil {
		f.t.Fatal("a native callback set a session cookie")
	}
	u, err := url.Parse(to)
	if err != nil {
		f.t.Fatal(err)
	}
	code := u.Query().Get("code")
	if u.Scheme != "com.todopia.app" || u.Path != "/oauth" || len(code) != 43 || len(u.Query()) != 1 ||
		to != nativeRedirect+"?code="+code {
		f.t.Fatalf("native callback redirect = %q", to)
	}
	return code
}

func (f *fx) exchange(code, verifier string) (reply, []byte) {
	f.t.Helper()
	return f.do(f.nativeReq("POST", "/api/auth/oauth/exchange", js(map[string]string{"code": code, "verifier": verifier})))
}

func TestNativeOAuthHandoff(t *testing.T) {
	t.Parallel()
	f := setupNative(t)
	f.fake.Subject, f.fake.Email = "4242", "oauth@example.com"
	code := f.nativeCode("google")
	if n := f.count(`SELECT count(*) FROM session`); n != 0 {
		t.Fatalf("sessions before the exchange = %d", n)
	}
	var stored []byte
	if err := f.pool.QueryRow(f.ctx, `SELECT challenge FROM auth_handoff`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if sum := sha256.Sum256([]byte(pkceVerifier)); string(stored) != string(sum[:]) {
		t.Fatalf("stored challenge = %x", stored)
	}

	resp, body := f.exchange(code, pkceVerifier)
	me, token := decodeToken(t, resp, body)
	if me.User.Email != "oauth@example.com" || me.User.HasPassword || !reflect.DeepEqual(me.User.Providers, []string{"google"}) {
		t.Fatalf("me = %+v", me)
	}
	resp, body = f.do(bearer(f.req("GET", "/api/auth/me", ""), token))
	wantStatus(t, resp, body, 200)

	// Single use.
	resp, body = f.exchange(code, pkceVerifier)
	wantError(t, resp, body, 400, "invalid_code")

	// A wrong verifier is refused and spends the code.
	code = f.nativeCode("github")
	resp, body = f.exchange(code, pkceVerifier[:42]+"x")
	wantError(t, resp, body, 400, "invalid_code")
	resp, body = f.exchange(code, pkceVerifier)
	wantError(t, resp, body, 400, "invalid_code")

	// Expired.
	code = f.nativeCode("google")
	if _, err := f.pool.Exec(f.ctx, `UPDATE auth_handoff SET expires_at = now() - interval '1 second'`); err != nil {
		t.Fatal(err)
	}
	resp, body = f.exchange(code, pkceVerifier)
	wantError(t, resp, body, 400, "code_expired")

	// Malformed bodies and codes.
	resp, body = f.exchange("short", pkceVerifier)
	wantError(t, resp, body, 400, "invalid_code")
	resp, body = f.do(f.nativeReq("POST", "/api/auth/oauth/exchange", `{"code":"x","verifier":"y","extra":1}`))
	wantError(t, resp, body, 400, "invalid_request")

	// The exchange requires the native header, even from our own Origin.
	code = f.nativeCode("google")
	resp, body = f.call("POST", "/api/auth/oauth/exchange", js(map[string]string{"code": code, "verifier": pkceVerifier}))
	wantError(t, resp, body, 400, "invalid_request")
	if len(resp.Header.Values("Set-Cookie")) != 0 {
		t.Fatal("a refused exchange set a cookie")
	}
	// ...and the refusal did not spend the code.
	resp, body = f.exchange(code, pkceVerifier)
	decodeToken(t, resp, body)
	f.noErrors()
}

// A native flow's failures return to the app with ?error= and the web's codes.
func TestNativeOAuthCallbackFailures(t *testing.T) {
	t.Parallel()
	f := setupNative(t)
	wantTo := func(to, code string) {
		t.Helper()
		if to != nativeRedirect+"?error="+code {
			t.Fatalf("redirect = %q, want error %s", to, code)
		}
	}
	_, c := f.nativeStart("google")
	st := decodeFlowState(t, c)
	to, _ := f.callback("/api/auth/oauth/google/callback?error=access_denied&state="+st, c)
	wantTo(to, "oauth_cancelled")

	_, c = f.nativeStart("google")
	to, _ = f.callback("/api/auth/oauth/google/callback?code=x&state=bad", c)
	wantTo(to, "oauth_failed")

	f.fake.EmailVerified = false
	loc, c := f.nativeStart("google")
	to, _ = f.callback(f.authorize(loc), c)
	wantTo(to, "oauth_email_unverified")
	f.fake.EmailVerified = true

	// Without the cookie the client is unknown: the web's sign-in page.
	loc, _ = f.nativeStart("google")
	if to, _ := f.callback(f.authorize(loc)); to != "/app/signin?error=oauth_failed" {
		t.Fatalf("no cookie -> %q", to)
	}
	if n := f.count(`SELECT count(*) FROM auth_handoff`) + f.count(`SELECT count(*) FROM session`); n != 0 {
		t.Fatalf("failed flows left %d handoffs or sessions", n)
	}
}

func decodeFlowState(t *testing.T, c *http.Cookie) string {
	t.Helper()
	raw, err := base64.RawURLEncoding.DecodeString(c.Value)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]string
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	return m["s"]
}

// A native start is refused unless it is a sign-in with a well-formed challenge and native OAuth is
// configured; the web's start is unchanged (its cookie has no native fields: TestOAuthSignInCreatesAccount).
func TestNativeOAuthStartRefusals(t *testing.T) {
	t.Parallel()
	f := setupNative(t)
	c, _ := f.signUp("link@example.com")
	for _, q := range []string{
		"intent=signin&client=native",
		"intent=signin&client=native&challenge=" + pkceChallenge[:42],
		"intent=signin&client=native&challenge=" + pkceChallenge + "=",
		"intent=link&client=native&challenge=" + pkceChallenge,
		"intent=signin&client=ios&challenge=" + pkceChallenge,
		"client=native&challenge=" + pkceChallenge,
	} {
		resp, body := f.call("GET", "/api/auth/oauth/google/start?"+q, "", c)
		wantError(t, resp, body, 400, "invalid_request")
		if cookie(resp, "tp_oauth") != nil {
			t.Fatalf("%s set tp_oauth", q)
		}
	}

	off := setup(t) // TP_NATIVE_REDIRECT_URI empty: native OAuth is off
	resp, body := off.call("GET", "/api/auth/oauth/google/start?intent=signin&client=native&challenge="+pkceChallenge, "")
	wantError(t, resp, body, 400, "invalid_request")
	// A native flow cookie reaching a server whose native OAuth is off is refused to the web.
	loc, flowCookie := f.nativeStart("google")
	path := f.authorize(loc)
	if to, _ := off.callback(path, flowCookie); to != "/app/signin?error=oauth_failed" {
		t.Fatalf("native callback with native OAuth off -> %q", to)
	}
}

// The exchange is limited per IP like code verification (20 per minute).
func TestNativeExchangePerIPLimit(t *testing.T) {
	t.Parallel()
	f := setupNative(t)
	ip := func(r *http.Request) *http.Request { r.Header.Set("X-Forwarded-For", "203.0.113.9"); return r }
	body := js(map[string]string{"code": strings.Repeat("a", 43), "verifier": pkceVerifier})
	for i := range 20 {
		resp, b := f.do(ip(f.nativeReq("POST", "/api/auth/oauth/exchange", body)))
		if resp.StatusCode != 400 {
			t.Fatalf("attempt %d = %d %s", i+1, resp.StatusCode, b)
		}
	}
	resp, b := f.do(ip(f.nativeReq("POST", "/api/auth/oauth/exchange", body)))
	wantError(t, resp, b, 429, "rate_limited")
}

// The web's start asks for no prompt.
func TestWebOAuthStartHasNoPrompt(t *testing.T) {
	t.Parallel()
	f := setupNative(t)
	for _, p := range []string{"google", "github"} {
		if loc, _, _ := f.start(p, "signin"); loc.Query().Has("prompt") {
			t.Fatalf("%s web start prompt = %q", p, loc.Query().Get("prompt"))
		}
	}
}

// The production target: an https App Link on our origin. The callback adds ?code= to it, and the
// page there (shown only when the app did not take the link) is static and inert.
func TestNativeHTTPSTargetAndLandingPage(t *testing.T) {
	t.Parallel()
	target := origin + "/api/auth/oauth/native"
	f := setupWith(t, func(d *authapi.Deps) { d.NativeRedirect = target })
	loc, c := f.nativeStart("google")
	to, resp := f.callback(f.authorize(loc), c)
	u, err := url.Parse(to)
	if err != nil || cookie(resp, session.CookieName) != nil || !strings.HasPrefix(to, target+"?code=") || len(u.Query().Get("code")) != 43 {
		t.Fatalf("redirect = %q (%v)", to, err)
	}
	resp2, body := f.call("GET", "/api/auth/oauth/native?code="+u.Query().Get("code"), "")
	wantStatus(t, resp2, body, 200)
	for k, want := range map[string]string{
		"Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
		"Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
	} {
		if got := resp2.Header.Get(k); got != want {
			t.Errorf("%s = %q, want %q", k, got, want)
		}
	}
	page := string(body)
	if !strings.Contains(page, "Return to the todopia app") || strings.Contains(page, u.Query().Get("code")) {
		t.Fatalf("page = %s", page)
	}
	for _, banned := range []string{"<script", "<link", "<img", "<a ", "src=", "href=", "http"} {
		if strings.Contains(page, banned) {
			t.Errorf("page contains %q", banned)
		}
	}
	// The code still works for the app.
	resp, body = f.exchange(u.Query().Get("code"), pkceVerifier)
	decodeToken(t, resp, body)
}

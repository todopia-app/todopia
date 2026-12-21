package authapi

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"

	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/oauth"
	"todopia/server/internal/identity/session"
)

// The OAuth redirects of spec §2.4.

const (
	oauthCookieName = "tp_oauth"
	oauthCookiePath = "/api/auth/oauth"
	oauthCookieAge  = 600 // seconds

	intentSignIn = "signin"
	intentLink   = "link"
)

// flow is the tp_oauth cookie: one login attempt, bound to its provider.
type flow struct {
	Provider string `json:"p"`
	State    string `json:"s"`
	Verifier string `json:"v"` // PKCE code_verifier
	Nonce    string `json:"n"` // OIDC nonce
	Intent   string `json:"i"`
	UserID   string `json:"u,omitempty"` // link only: the user who started it
	// Client is "native" for a native sign-in (ADR 0044), empty for the web; Challenge is then the
	// app's PKCE S256 challenge (base64url), which the handoff binds. Both are omitted for the web,
	// so its cookie is unchanged.
	Client    string `json:"c,omitempty"`
	Challenge string `json:"ac,omitempty"`
	// Source is the optional "How did you hear about us?" answer (?source=), stored when the
	// flow creates an account; Plan is the landing's ?plan= choice (planChoices), handed back to
	// the web as ?plan= on the redirect to /app so it can open the checkout, and on a failed
	// flow's redirect to /app/signin so a retry keeps it. Sign-in flows only.
	Source string `json:"src,omitempty"`
	Plan   string `json:"pl,omitempty"`
	// Touch is the sign-in's attribution from the start URL (funnel analytics spec §5.1), stored on
	// the account if this attempt creates it; nil when the start URL carried none.
	Touch *attribution.Touch `json:"t,omitempty"`
}

// planChoices are the ?plan= values a flow carries; anything else is ignored.
// The Pro ids are no longer sold (ADR 0088) but stay: old landing links and mail carry them, and the app opens the
// year pass for them.
var planChoices = map[string]bool{"lifetime": true, "year-pass": true, "pro-yearly": true, "pro-monthly": true, "pro": true}

// signInFlow is a sign-in flow carrying the start request's optional source, plan and touch.
func (a *api) signInFlow(qs url.Values) flow {
	f := flow{Intent: intentSignIn, Source: account.NormalizeSource(qs.Get("source"))}
	if p := qs.Get("plan"); planChoices[p] {
		f.Plan = p
	}
	return a.withTouch(f, qs)
}

// withTouch is f with the touch of the start URL's query, if any.
func (a *api) withTouch(f flow, qs url.Values) flow {
	if t := a.touch(qs); !t.Empty() {
		f.Touch = &t
	}
	return f
}

// touchOf is the flow's touch, the zero touch when it has none.
func (f flow) touchOf() attribution.Touch {
	if f.Touch == nil {
		return attribution.Touch{}
	}
	return *f.Touch
}

func (f flow) encode() (string, error) {
	b, err := json.Marshal(f)
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// readFlow decodes the tp_oauth cookie; false when it is missing or malformed.
func readFlow(r *http.Request) (flow, bool) {
	c, err := r.Cookie(oauthCookieName)
	if err != nil {
		return flow{}, false
	}
	raw, err := base64.RawURLEncoding.DecodeString(c.Value)
	if err != nil {
		return flow{}, false
	}
	var f flow
	if err := json.Unmarshal(raw, &f); err != nil || f.Provider == "" || f.State == "" || f.Verifier == "" || f.Nonce == "" {
		return flow{}, false
	}
	if f.Intent != intentSignIn && (f.Intent != intentLink || f.UserID == "") {
		return flow{}, false
	}
	switch f.Client {
	case "":
	case clientNative:
		if _, ok := session.DecodeChallenge(f.Challenge); !ok || f.Intent != intentSignIn {
			return flow{}, false
		}
	default:
		return flow{}, false
	}
	return f, true
}

func (a *api) oauthCookie(value string, maxAge int) *http.Cookie {
	return &http.Cookie{
		Name:     oauthCookieName,
		Value:    value,
		Path:     oauthCookiePath,
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   a.d.Secure,
		SameSite: http.SameSiteLaxMode,
	}
}

// random32 is 32 random bytes, base64url without padding.
func random32() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b) // crypto/rand.Read never fails (it panics instead)
	return base64.RawURLEncoding.EncodeToString(b)
}

// provider resolves the {provider} path value to a configured provider, or answers 404.
func (a *api) provider(w http.ResponseWriter, r *http.Request) (oauth.Provider, bool) {
	p, ok := a.d.Providers[r.PathValue("provider")]
	if !ok {
		writeError(w, http.StatusNotFound, "not_found")
	}
	return p, ok
}

// oauthStart (step 1) stores a fresh flow in tp_oauth and redirects to the provider.
// intent=link requires a session and records its user. client=native (ADR 0044) needs
// intent=signin, a PKCE S256 challenge and a configured Deps.NativeRedirect.
func (a *api) oauthStart(w http.ResponseWriter, r *http.Request) {
	p, ok := a.provider(w, r)
	if !ok {
		return
	}
	qs := r.URL.Query()
	switch qs.Get("client") {
	case "":
	case clientNative:
		if _, ok := session.DecodeChallenge(qs.Get("challenge")); !ok || qs.Get("intent") != intentSignIn || a.d.NativeRedirect == "" {
			writeError(w, http.StatusBadRequest, "invalid_request")
			return
		}
		nf := a.signInFlow(qs)
		nf.Client, nf.Challenge = clientNative, qs.Get("challenge")
		a.redirectToProvider(w, r, p, nf)
		return
	default:
		writeError(w, http.StatusBadRequest, "invalid_request")
		return
	}
	switch qs.Get("intent") {
	case intentSignIn:
		a.redirectToProvider(w, r, p, a.signInFlow(qs))
	case intentLink:
		session.Require(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			cur, _ := session.Current(r.Context())
			a.redirectToProvider(w, r, p, flow{Intent: intentLink, UserID: cur.UserID.String()})
		})).ServeHTTP(w, r)
	default:
		writeError(w, http.StatusBadRequest, "invalid_request")
	}
}

func (a *api) redirectToProvider(w http.ResponseWriter, r *http.Request, p oauth.Provider, f flow) {
	f.Provider, f.State, f.Verifier, f.Nonce = p.Name(), random32(), random32(), random32()
	v, err := f.encode()
	if err != nil {
		a.fail(w, r, err)
		return
	}
	http.SetCookie(w, a.oauthCookie(v, oauthCookieAge))
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, p.AuthURL(f.State, f.Verifier, f.Nonce, f.Client == clientNative), http.StatusFound)
}

// oauthCallback (steps 2-4) checks the flow, exchanges the code and signs in or links. It
// clears tp_oauth on every outcome and always redirects into the app: sign-in to /app or
// /app/signin?error=<code>, link to /app?linked=<provider> or /app?error=<code>, a native
// sign-in (ADR 0044) to Deps.NativeRedirect with ?code=<handoff code> or ?error=<code>.
func (a *api) oauthCallback(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, a.oauthCookie("", -1))
	w.Header().Set("Cache-Control", "no-store")
	p, ok := a.provider(w, r)
	if !ok {
		return
	}
	f, ok := readFlow(r)
	if !ok || f.Provider != p.Name() || f.Client == clientNative && a.d.NativeRedirect == "" {
		a.oauthRefused(w, r, flow{Intent: intentSignIn}, "oauth_failed", "missing or foreign flow cookie", nil)
		return
	}
	q := r.URL.Query()
	if state := q.Get("state"); state == "" || subtle.ConstantTimeCompare([]byte(state), []byte(f.State)) != 1 {
		a.oauthRefused(w, r, f, "oauth_failed", "state mismatch", nil)
		return
	}
	switch e := q.Get("error"); {
	case e == "access_denied":
		a.oauthRedirect(w, r, f, "oauth_cancelled")
		return
	case e != "":
		a.oauthRefused(w, r, f, "oauth_failed", "provider error", errors.New(e))
		return
	}
	code := q.Get("code")
	if code == "" {
		a.oauthRefused(w, r, f, "oauth_failed", "missing code", nil)
		return
	}
	// A link must land on the account that started it (spec §2.4 step 3); checked before the
	// exchange so a mismatched callback costs no provider call.
	cur, signedIn := session.Current(r.Context())
	if f.Intent == intentLink && (!signedIn || cur.UserID.String() != f.UserID) {
		a.oauthRefused(w, r, f, "oauth_failed", "link session mismatch", nil)
		return
	}
	claims, err := p.Exchange(r.Context(), code, f.Verifier, f.Nonce)
	switch {
	case errors.Is(err, oauth.ErrEmailUnverified):
		a.oauthRedirect(w, r, f, "oauth_email_unverified")
		return
	case err != nil:
		a.oauthRefused(w, r, f, "oauth_failed", "code exchange", err)
		return
	}

	if f.Intent == intentLink {
		if err := a.d.Account.OAuthLink(r.Context(), cur.UserID, p.Name(), claims); err != nil {
			a.oauthAccountFailed(w, r, f, err)
			return
		}
		http.Redirect(w, r, "/app?linked="+url.QueryEscape(p.Name()), http.StatusFound)
		return
	}
	if f.Client == clientNative {
		challenge, _ := session.DecodeChallenge(f.Challenge) // checked by readFlow
		code, err := a.d.Account.OAuthHandoff(r.Context(), p.Name(), claims, challenge, f.touchOf(), account.WithSource(f.Source))
		if err != nil {
			a.oauthAccountFailed(w, r, f, err)
			return
		}
		http.Redirect(w, r, a.nativeTarget("code", code), http.StatusFound)
		return
	}
	res, err := a.d.Account.OAuthSignIn(r.Context(), p.Name(), claims, f.touchOf(), account.WithSource(f.Source))
	if err != nil {
		a.oauthAccountFailed(w, r, f, err)
		return
	}
	http.SetCookie(w, session.Cookie(res.Token, a.d.Secure))
	target := "/app"
	if planChoices[f.Plan] { // re-checked: the cookie is the client's to edit
		target += "?plan=" + url.QueryEscape(f.Plan)
	}
	http.Redirect(w, r, target, http.StatusFound)
}

// oauthRedirect ends a failed flow with ?error=code: at /app/signin for sign-in (with the flow's
// ?plan=, so the landing's choice survives a retry), at /app for link, at Deps.NativeRedirect for
// a native sign-in.
func (a *api) oauthRedirect(w http.ResponseWriter, r *http.Request, f flow, code string) {
	if f.Client == clientNative {
		http.Redirect(w, r, a.nativeTarget("error", code), http.StatusFound)
		return
	}
	if f.Intent == intentLink {
		http.Redirect(w, r, "/app?error="+code, http.StatusFound)
		return
	}
	target := "/app/signin?error=" + code
	if planChoices[f.Plan] { // re-checked: the cookie is the client's to edit
		target += "&plan=" + url.QueryEscape(f.Plan)
	}
	http.Redirect(w, r, target, http.StatusFound)
}

// nativeTarget is Deps.NativeRedirect (validated by platform/config) with key=value added to its
// query.
func (a *api) nativeTarget(key, value string) string {
	u, err := url.Parse(a.d.NativeRedirect)
	if err != nil { // unreachable: config refuses an unparsable value
		return "/app/signin?error=oauth_failed"
	}
	q := u.Query()
	q.Set(key, value)
	u.RawQuery = q.Encode()
	return u.String()
}

// oauthExchange trades a native handoff code and the app's PKCE verifier for a session (ADR
// 0038): 200 Me plus "token", no cookie. The code is single use; a wrong verifier spends it.
func (a *api) oauthExchange(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Code     string `json:"code"`
		Verifier string `json:"verifier"`
	}
	if !decode(w, r, &b) {
		return
	}
	res, err := a.d.Account.ExchangeHandoff(r.Context(), b.Code, b.Verifier)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	a.signedIn(w, r, res) // nativeOnly: always the token answer
}

// oauthRefused logs a refused callback at Warn (stale tabs, forged or replayed callbacks,
// provider errors) and redirects. Causes from oauth never carry tokens or codes.
func (a *api) oauthRefused(w http.ResponseWriter, r *http.Request, f flow, code, reason string, cause error) {
	attrs := []any{"provider", r.PathValue("provider"), "reason", reason}
	if cause != nil {
		attrs = append(attrs, "err", cause)
	}
	a.d.Log.WarnContext(r.Context(), "authapi: oauth callback refused", attrs...)
	a.oauthRedirect(w, r, f, code)
}

// oauthAccountFailed redirects an account error of the OAuth resolution: ErrIdentityTaken is
// oauth_identity_taken, everything else oauth_failed (unusable claims are logged at Warn,
// infrastructure errors at Error).
func (a *api) oauthAccountFailed(w http.ResponseWriter, r *http.Request, f flow, err error) {
	switch {
	case errors.Is(err, account.ErrIdentityTaken):
		a.oauthRedirect(w, r, f, "oauth_identity_taken")
	case errors.Is(err, account.ErrInvalidClaims):
		a.oauthRefused(w, r, f, "oauth_failed", "invalid claims", err)
	default:
		if r.Context().Err() == nil {
			a.d.Log.ErrorContext(r.Context(), "authapi: oauth "+f.Intent, "provider", r.PathValue("provider"), "err", err)
		}
		a.oauthRedirect(w, r, f, "oauth_failed")
	}
}

// nativeLandingPage is what the browser shows at the production native redirect target when the
// Android App Link did not open the app (it is not installed, or the link is not verified yet). It
// has no script, link or resource: the code in the URL is useless without the app's PKCE verifier,
// and the page must not hand it on.
const nativeLandingPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Return to the todopia app</title>
</head>
<body>
<h1>Return to the todopia app</h1>
<p>Sign-in continues in the todopia app. If it did not open, switch back to it and try again.</p>
</body>
</html>
`

// nativeLanding serves GET /api/auth/oauth/native, the https redirect target of a native OAuth
// sign-in (ADR 0044). The Android App Link normally opens the app before this page loads.
func nativeLanding(w http.ResponseWriter, _ *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
	h.Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(nativeLandingPage))
}

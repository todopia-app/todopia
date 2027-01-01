package mcpapi

import (
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/secret"
)

// authNone is the one client authentication: none, every client is public (PKCE binds its code).
const authNone = "none"

// grantTypes are the token endpoint's grants.
var grantTypes = []string{"authorization_code", "refresh_token"}

// Request size caps: a state is the client's own opaque value, stored with the pending request; a token request and
// a registration are small (a client id and a redirect URI are at most 2048 bytes each, 20 redirect URIs at most).
const (
	maxState        = 2048
	maxTokenForm    = 32 << 10
	maxRegistration = 64 << 10
)

// authorize checks an authorization request (spec §3.1) and sends the browser to the consent page. The client is
// read first and the redirect URI checked against it: until then nothing is sent anywhere but a plain page here
// (an unknown client or redirect could be anyone's; a client id or a redirect that is not storable text too — a
// loopback path's raw byte can match a registered escape, and Postgres refuses it). After that every refusal goes back to the redirect URI with an
// OAuth error, the state and the issuer (RFC 6749 §4.1.2.1, RFC 9207).
func (a *api) authorize(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	clientID, ok1 := single(query, "client_id")
	redirect, ok2 := single(query, "redirect_uri")
	if !ok1 || !ok2 || clientID == "" || redirect == "" || !storable(clientID) || !storable(redirect) {
		a.invalidLinkPage(w)
		return
	}
	client, err := a.d.Grants.Client(r.Context(), clientID)
	switch {
	case errors.Is(err, grant.ErrNotFound):
		// The reason (a refused document, a failed fetch naming the URL and the address dialed) is for the log only.
		a.d.Log.WarnContext(r.Context(), "mcpapi: authorize: client refused", "error", err)
		a.invalidLinkPage(w)
		return
	case err != nil:
		a.fail(r, "authorize: read client", err)
		a.serverErrorPage(w)
		return
	}
	if !grant.MatchRedirect(client.RedirectURIs, redirect) {
		a.invalidLinkPage(w)
		return
	}

	st, ok := single(query, "state")
	if !ok || len(st) > maxState || !storable(st) {
		a.redirectError(w, redirect, "", "invalid_request", "state is repeated, too long or not UTF-8 text")
		return
	}
	refuse := func(code, why string) { a.redirectError(w, redirect, st, code, why) }
	for _, name := range []string{"response_type", "code_challenge", "code_challenge_method", "scope"} {
		if len(query[name]) > 1 {
			refuse("invalid_request", name+" is repeated")
			return
		}
	}
	switch query.Get("response_type") {
	case "code":
	case "":
		refuse("invalid_request", "response_type is required")
		return
	default:
		refuse("unsupported_response_type", "response_type must be code")
		return
	}
	if query.Get("code_challenge_method") != "S256" {
		refuse("invalid_request", "code_challenge_method must be S256")
		return
	}
	challenge, ok := secret.DecodeChallenge(query.Get("code_challenge"))
	if !ok {
		refuse("invalid_request", "code_challenge must be an S256 challenge")
		return
	}
	// RFC 8707: the one resource here; without one, that resource (its §2 default).
	if res := query["resource"]; len(res) > 1 || len(res) == 1 && res[0] != a.resource {
		refuse("invalid_target", "resource must be "+a.resource)
		return
	}
	asked, ok := parseScopes(query.Get("scope"))
	if !ok {
		refuse("invalid_scope", "the scopes are tasks:read and tasks:write")
		return
	}
	id, err := a.d.Grants.CreateRequest(r.Context(), grant.Request{
		ClientID: client.ID, RedirectURI: redirect, State: st, Resource: a.resource, Challenge: challenge, Scopes: asked,
	})
	if err != nil {
		a.fail(r, "authorize: create request", err)
		refuse("server_error", "")
		return
	}
	w.Header().Set("Location", "/app/connect/"+id.String())
	w.WriteHeader(http.StatusFound)
}

// single returns the one value of name in v: "" when absent, false when repeated (RFC 6749 §3.1: no parameter twice).
func single(v url.Values, name string) (string, bool) {
	switch vals := v[name]; len(vals) {
	case 0:
		return "", true
	case 1:
		return vals[0], true
	}
	return "", false
}

// storable reports whether s, a value the query decoded into any bytes, can be stored or looked up as text (UTF-8
// without NUL, which Postgres refuses): a malformed request is refused here, not answered as a server error.
func storable(s string) bool { return utf8.ValidString(s) && !strings.ContainsRune(s, 0) }

// offlineAccess is the OpenID Connect scope a client asks for to get a refresh token (ChatGPT may send it). Every
// grant has rotating refresh tokens, so it is accepted and ignored: never stored, never listed in the documents.
const offlineAccess = "offline_access"

// parseScopes reads a space-delimited scope parameter, offline_access ignored. No task scope asks for both (the
// consent switch then decides whether to grant tasks:write); any other scope but tasks:read and tasks:write is
// refused.
func parseScopes(s string) ([]grant.Scope, bool) {
	var out []grant.Scope
	for _, f := range strings.Fields(s) {
		sc := grant.Scope(f)
		switch {
		case f == offlineAccess:
		case sc != grant.ScopeRead && sc != grant.ScopeWrite:
			return nil, false
		case !slices.Contains(out, sc):
			out = append(out, sc)
		}
	}
	if len(out) == 0 {
		return []grant.Scope{grant.ScopeRead, grant.ScopeWrite}, true
	}
	return out, true
}

// redirectError sends the browser back to redirect, a client's verified redirect URI, with an OAuth error, the
// state (when the request had one) and the issuer.
func (a *api) redirectError(w http.ResponseWriter, redirect, state, code, description string) {
	v := url.Values{"error": {code}, "iss": {a.d.Origin}}
	if description != "" {
		v.Set("error_description", description)
	}
	if state != "" {
		v.Set("state", state)
	}
	w.Header().Set("Location", withQuery(redirect, v))
	w.WriteHeader(http.StatusFound)
}

// withQuery appends v to redirect's query, keeping the redirect exactly as registered (it has no fragment:
// grant.MatchRedirect refuses one).
func withQuery(redirect string, v url.Values) string {
	sep := "?"
	if i := strings.IndexByte(redirect, '?'); i >= 0 {
		sep = "&"
		if strings.HasSuffix(redirect, "?") || strings.HasSuffix(redirect, "&") {
			sep = ""
		}
	}
	return redirect + sep + v.Encode()
}

// tokenAnswer is the token endpoint's success (RFC 6749 §5.1).
type tokenAnswer struct {
	AccessToken  string `json:"access_token"`
	TokenType    string `json:"token_type"`
	ExpiresIn    int64  `json:"expires_in"`
	RefreshToken string `json:"refresh_token"`
	Scope        string `json:"scope"`
}

// token redeems a code (with its PKCE verifier) or rotates a refresh token (spec §3.1); every refusal is an RFC 6749
// §5.2 JSON error. Only refusals are limited (assistants.token, R15b): the request is handled first, so a valid
// exchange or refresh is never answered 429 (hosted assistants send every user's from a few shared addresses), and a
// refusal spends a token of the address's bucket, or is answered 429 when the bucket is already empty.
func (a *api) token(w http.ResponseWriter, r *http.Request) {
	status, body := a.redeem(w, r)
	if status >= 400 && status < 500 && a.d.Limits != nil {
		if ok, wait := a.d.Limits.Allow(addressCheck(tokenRule, r)); !ok {
			tooMany(w, wait)
			return
		}
	}
	w.Header().Set("Pragma", "no-cache")
	writeJSON(w, status, body)
}

// redeem handles a token request and returns its answer. The parameters are read from a form-encoded body only; a
// missing or repeated parameter is refused before the code or the refresh token is spent. A server failure is logged
// and answered 500 server_error, never counted as a refusal.
func (a *api) redeem(w http.ResponseWriter, r *http.Request) (int, any) {
	if mt, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || mt != "application/x-www-form-urlencoded" {
		return refusal("invalid_request", "the body must be application/x-www-form-urlencoded")
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxTokenForm)
	if err := r.ParseForm(); err != nil {
		return refusal("invalid_request", "the body is not a form")
	}
	form := r.PostForm
	for name, vals := range form {
		if len(vals) > 1 {
			return refusal("invalid_request", name+" is repeated")
		}
	}
	// RFC 8707 §2.2: a resource, when named, must be this one.
	if res := form.Get("resource"); res != "" && res != a.resource {
		return refusal("invalid_target", "resource must be "+a.resource)
	}
	clientID := form.Get("client_id")
	var tok grant.Tokens
	var err error
	switch form.Get("grant_type") {
	case "authorization_code":
		code, verifier, redirect := form.Get("code"), form.Get("code_verifier"), form.Get("redirect_uri")
		if clientID == "" || code == "" || verifier == "" || redirect == "" {
			return refusal("invalid_request", "client_id, code, code_verifier and redirect_uri are required")
		}
		var g grant.Grant
		tok, g, err = a.d.Grants.Exchange(r.Context(), code, verifier, clientID, redirect)
		if err == nil && a.d.Activation != nil {
			// The funnel logs its own failures; analytics never fails the exchange.
			if aerr := a.d.Activation.AssistantConnected(r.Context(), g.UserID); aerr != nil {
				a.d.Log.WarnContext(r.Context(), "mcpapi: funnel: assistant connected", "error", aerr)
			}
		}
	case "refresh_token":
		refresh := form.Get("refresh_token")
		if clientID == "" || refresh == "" {
			return refusal("invalid_request", "client_id and refresh_token are required")
		}
		tok, err = a.d.Grants.Refresh(r.Context(), refresh, clientID)
	case "":
		return refusal("invalid_request", "grant_type is required")
	default:
		return refusal("unsupported_grant_type", "")
	}
	switch {
	case errors.Is(err, grant.ErrInvalidGrant), errors.Is(err, grant.ErrExpired):
		return refusal("invalid_grant", "")
	case err != nil:
		a.fail(r, "token", err)
		return http.StatusInternalServerError, oauthErr{Error: "server_error"}
	}
	return http.StatusOK, tokenAnswer{
		AccessToken: tok.Access, TokenType: "Bearer", ExpiresIn: int64(tok.ExpiresIn / time.Second),
		RefreshToken: tok.Refresh, Scope: joinScopes(tok.Scopes),
	}
}

// oauthErr is an RFC 6749 §5.2 error: the code and, when given, a description for the developer.
type oauthErr struct {
	Error       string `json:"error"`
	Description string `json:"error_description,omitempty"`
}

// refusal is a 400 answer with an OAuth error.
func refusal(code, description string) (int, any) {
	return http.StatusBadRequest, oauthErr{code, description}
}

func joinScopes(sc []grant.Scope) string {
	s := make([]string, len(sc))
	for i, x := range sc {
		s[i] = string(x)
	}
	return strings.Join(s, " ")
}

// oauthError writes an RFC 6749 §5.2 error (oauthErr).
func oauthError(w http.ResponseWriter, status int, code, description string) {
	w.Header().Set("Pragma", "no-cache")
	writeJSON(w, status, oauthErr{code, description})
}

// registration is an RFC 7591 §3.2.1 answer.
type registration struct {
	ClientID      string   `json:"client_id"`
	IssuedAt      int64    `json:"client_id_issued_at"`
	ClientName    string   `json:"client_name"`
	RedirectURIs  []string `json:"redirect_uris"`
	LogoURI       string   `json:"logo_uri,omitempty"`
	AuthMethod    string   `json:"token_endpoint_auth_method"`
	GrantTypes    []string `json:"grant_types"`
	ResponseTypes []string `json:"response_types"`
}

// register is open dynamic client registration (RFC 7591): any client may register a name and its redirect URIs;
// the name is self-declared. A registration is a public client whatever it asks for (no secret, authentication
// none), with the grants of this server.
func (a *api) register(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxRegistration)
	var body struct {
		ClientName   string   `json:"client_name"`
		RedirectURIs []string `json:"redirect_uris"`
		LogoURI      string   `json:"logo_uri"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		oauthError(w, http.StatusBadRequest, "invalid_client_metadata", "the body is not a JSON object of client metadata")
		return
	}
	c, err := a.d.Grants.Register(r.Context(), grant.Registration{Name: body.ClientName, RedirectURIs: body.RedirectURIs, LogoURI: body.LogoURI})
	switch {
	case errors.Is(err, grant.ErrInvalidRedirectURI):
		oauthError(w, http.StatusBadRequest, "invalid_redirect_uri", strings.TrimPrefix(err.Error(), "grant: "))
		return
	case errors.Is(err, grant.ErrInvalidMetadata):
		oauthError(w, http.StatusBadRequest, "invalid_client_metadata", strings.TrimPrefix(err.Error(), "grant: "))
		return
	case err != nil:
		a.fail(r, "register", err)
		oauthError(w, http.StatusInternalServerError, "server_error", "")
		return
	}
	w.Header().Set("Pragma", "no-cache")
	writeJSON(w, http.StatusCreated, registration{
		ClientID: c.ID, IssuedAt: a.d.Now().Unix(), ClientName: c.Name, RedirectURIs: c.RedirectURIs, LogoURI: c.LogoURI,
		AuthMethod: authNone, GrantTypes: grantTypes, ResponseTypes: []string{"code"},
	})
}

// The authorization endpoint's own pages, for a browser that cannot be sent back to the assistant: plain semantic
// HTML, no style or script (the site's CSP allows neither inline), in plain words.
const (
	invalidLinkTitle = "This sign-in link is not valid."
	invalidLinkText  = "Start again from your assistant."
)

// invalidLinkPage answers 400 with the page of a request whose client or redirect is not known.
func (a *api) invalidLinkPage(w http.ResponseWriter) {
	a.page(w, http.StatusBadRequest, invalidLinkTitle, invalidLinkText)
}

// serverErrorPage answers 500 when the client could not be read.
func (a *api) serverErrorPage(w http.ResponseWriter) {
	a.page(w, http.StatusInternalServerError, "Something went wrong.", "Try again in a minute from your assistant.")
}

// tooManyPage answers 429 to an address over the authorization endpoint's limit.
func (a *api) tooManyPage(w http.ResponseWriter, wait time.Duration) {
	retryAfter(w, wait)
	a.page(w, http.StatusTooManyRequests, "Too many sign-in attempts.", "Wait a minute, then start again from your assistant.")
}

// page writes a plain HTML page; title and text are this file's constants (nothing from the request is echoed).
func (a *api) page(w http.ResponseWriter, status int, title, text string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write([]byte("<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n" +
		"<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>" + a.name() + "</title>\n</head>\n" +
		"<body>\n<main>\n<h1>" + title + "</h1>\n<p>" + text + "</p>\n</main>\n</body>\n</html>\n"))
}

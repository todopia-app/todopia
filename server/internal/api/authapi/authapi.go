// Package authapi is the HTTP surface of the account flows (spec M1b §5): email sign-up,
// sign-in, reset, account management and the OAuth redirects. Handlers check the Origin and
// the per-IP limits, decode, call identity/account and encode; every account rule lives there.
package authapi

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/emailcode"
	"todopia/server/internal/identity/oauth"
	"todopia/server/internal/identity/password"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/entity"
)

// Deps are the collaborators of the auth endpoints.
type Deps struct {
	Account *account.Service
	// Providers are the configured OAuth providers by name; any other name answers 404.
	Providers map[string]oauth.Provider
	// Limits holds the per-IP buckets (the account service keeps its per-email ones in the
	// same Limiter under other rule names).
	Limits *ratelimit.Limiter
	// PublicOrigin is the only Origin accepted on non-GET requests.
	PublicOrigin string
	// Secure marks the session and OAuth cookies Secure (production).
	Secure bool
	// Attachments says whether attachments are on (an object store is configured, M5d A35); Me
	// carries it.
	Attachments bool
	// Calendars are the calendar services this server can connect (ADR 0084); Me says it, so the client offers no other.
	Calendars []string
	// Trial says that a new account starts with the cloud's free trial (billing is on); the signed-out screens say so and
	// link to the landing only then. A self-hosted server has neither.
	Trial bool
	// StorageQuota is the default per-user attachment quota in bytes (TP_STORAGE_QUOTA_BYTES: the
	// trial, no entitlement row) and StoragePaidQuota a paid plan's (TP_STORAGE_QUOTA_PAID_BYTES); Me
	// carries the user's, by entity.Quota, unless the user has an override.
	StorageQuota, StoragePaidQuota int64
	// NativeRedirect is where a native OAuth sign-in returns with ?code= or ?error=
	// (TP_NATIVE_REDIRECT_URI, ADR 0044); empty turns native OAuth off. Never taken from a request.
	NativeRedirect string
	Log            *slog.Logger
}

// The native client header (ADR 0044): a request carrying it gets a bearer token instead of a
// cookie from the sign-in flows, and it stands in for the Origin check on /api/auth/*. A
// cross-site page cannot send a custom header without a CORS preflight, which the server never
// answers.
const (
	clientHeader = "X-TP-Client"
	clientNative = "native"
)

// native reports whether r says it comes from a native client.
func native(r *http.Request) bool { return r.Header.Get(clientHeader) == clientNative }

// nonAmbient reports whether r carries no credential a browser would add by itself: a Bearer
// header (which wins over any cookie), or the native header without a tp_session cookie.
func nonAmbient(r *http.Request) bool {
	if session.HasBearer(r) {
		return true
	}
	_, err := r.Cookie(session.CookieName)
	return native(r) && err != nil
}

// Per-IP limits of spec §3.4; the per-email ones belong to identity/account.
var (
	ipSignIn  = ratelimit.Rule{Name: "authapi.ip.signin", Burst: 10, Per: time.Minute}
	ipRequest = ratelimit.Rule{Name: "authapi.ip.request", Burst: 5, Per: time.Minute} // sign-up, reset, delete requests
	ipVerify  = ratelimit.Rule{Name: "authapi.ip.verify", Burst: 20, Per: time.Minute} // code verification
	// ipExchange limits the native OAuth exchange (ADR 0044) like code verification, in its own bucket.
	ipExchange = ratelimit.Rule{Name: "authapi.ip.exchange", Burst: 20, Per: time.Minute}
)

// maxBody is the largest accepted request body.
const maxBody = 4 << 10

type api struct {
	d Deps
	// ownHost is PublicOrigin's host: a referrer from the site itself is not a channel.
	ownHost string
}

// touch is the cleaned attribution of query parameters (funnel analytics spec §5.1).
func (a *api) touch(v url.Values) attribution.Touch {
	return attribution.FromValues(v).Clean(a.ownHost)
}

// Register mounts the /api/auth routes of spec §5.1 on mux. The mux must sit behind
// session.Middleware (router.New does that).
func Register(mux *http.ServeMux, d Deps) {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	a := &api{d: d}
	if u, err := url.Parse(d.PublicOrigin); err == nil {
		a.ownHost = u.Hostname()
	}
	auth := func(h http.HandlerFunc) http.Handler { return session.Require(h) }

	mux.Handle("GET /api/auth/me", auth(a.me))
	mux.HandleFunc("GET /api/auth/providers", a.providers)
	mux.Handle("POST /api/auth/signup", a.write(a.limited(ipRequest, a.signUp)))
	mux.Handle("POST /api/auth/signup/verify", a.write(a.limited(ipVerify, a.verifySignUp)))
	mux.Handle("POST /api/auth/signin", a.write(a.limited(ipSignIn, a.signIn)))
	mux.Handle("POST /api/auth/code", a.write(a.limited(ipRequest, a.requestCode)))
	mux.Handle("POST /api/auth/code/verify", a.write(a.limited(ipVerify, a.verifyCode)))
	mux.Handle("POST /api/auth/reset", a.write(a.limited(ipRequest, a.requestReset)))
	mux.Handle("POST /api/auth/reset/confirm", a.write(a.limited(ipVerify, a.confirmReset)))
	mux.HandleFunc("GET /api/auth/oauth/{provider}/start", a.oauthStart)
	mux.HandleFunc("GET /api/auth/oauth/{provider}/callback", a.oauthCallback)
	mux.HandleFunc("GET /api/auth/oauth/native", nativeLanding)
	mux.Handle("POST /api/auth/oauth/exchange", a.write(a.nativeOnly(a.limited(ipExchange, a.oauthExchange))))
	mux.Handle("POST /api/auth/signout", a.write(auth(a.signOut)))
	mux.Handle("POST /api/auth/signout-all", a.write(auth(a.signOutAll)))
	mux.Handle("POST /api/auth/password", a.write(auth(a.changePassword)))
	mux.Handle("DELETE /api/auth/identities/{provider}", a.write(auth(a.unlink)))
	mux.Handle("POST /api/auth/delete", a.write(auth(a.limited(ipRequest, a.requestDelete))))
	mux.Handle("POST /api/auth/delete/confirm", a.write(auth(a.limited(ipVerify, a.confirmDelete))))
	mux.HandleFunc(catchAll, unmatched(mux))
}

// catchAll matches every /api/auth/ request no route above takes, so unknown paths and wrong
// methods get JSON error bodies (spec §3.5) instead of the mux's plain-text 404/405.
const catchAll = "/api/auth/"

// unmatched answers 405 method_not_allowed (with Allow) when a route exists for the path
// under another method, else 404 not_found. It asks mux which methods would match.
func unmatched(mux *http.ServeMux) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var allow []string
		for _, m := range []string{http.MethodGet, http.MethodHead, http.MethodPost, http.MethodDelete} {
			probe := &http.Request{Method: m, URL: r.URL, Host: r.Host, Header: http.Header{}}
			if _, p := mux.Handler(probe); p != "" && p != catchAll {
				allow = append(allow, m)
			}
		}
		if len(allow) == 0 {
			writeError(w, http.StatusNotFound, "not_found")
			return
		}
		w.Header().Set("Allow", strings.Join(allow, ", "))
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed")
	}
}

// write guards a state-changing route: the Origin must be the public origin (spec §3.5), so a
// cross-site form or fetch cannot act with the user's cookie. A native client's request passes
// without it (ADR 0044): one with a Bearer header (never ambient; a bad one gets Require's 401), or
// one with X-TP-Client: native and no tp_session cookie. A cookie session keeps the Origin rule
// whatever its headers.
func (a *api) write(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !nonAmbient(r) && r.Header.Get("Origin") != a.d.PublicOrigin {
			writeError(w, http.StatusForbidden, "forbidden_origin")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// nativeOnly refuses a request without X-TP-Client: native with 400 invalid_request.
func (a *api) nativeOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !native(r) {
			writeError(w, http.StatusBadRequest, "invalid_request")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// limited spends one token of rule for the client (LimitKey of ClientIP) before next runs.
func (a *api) limited(rule ratelimit.Rule, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if ok, wait := a.d.Limits.Allow(ratelimit.Check{Rule: rule, Key: LimitKey(ClientIP(r))}); !ok {
			tooMany(w, wait)
			return
		}
		next(w, r)
	}
}

// decode reads a JSON body of at most maxBody bytes into v: one object, no unknown fields,
// nothing after it. Anything else answers 400 invalid_request.
func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request")
		return false
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "invalid_request")
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// writeError writes the error body of spec §3.5: exactly {"error":"<code>"}.
func writeError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

// tooMany answers 429 rate_limited with Retry-After in whole seconds, rounded up (at least 1).
func tooMany(w http.ResponseWriter, wait time.Duration) {
	secs := max(int64((wait+time.Second-1)/time.Second), 1)
	w.Header().Set("Retry-After", strconv.FormatInt(secs, 10))
	writeError(w, http.StatusTooManyRequests, "rate_limited")
}

// errorCodes maps the account errors to the status and code of spec §5.2.
var errorCodes = []struct {
	err    error
	status int
	code   string
}{
	{account.ErrInvalidEmail, http.StatusBadRequest, "invalid_email"},
	{password.ErrWeak, http.StatusBadRequest, "weak_password"},
	{emailcode.ErrInvalid, http.StatusBadRequest, "invalid_code"},
	{emailcode.ErrExpired, http.StatusBadRequest, "code_expired"},
	{account.ErrInvalidCredentials, http.StatusUnauthorized, "invalid_credentials"},
	{account.ErrAccountExists, http.StatusConflict, "account_exists"},
	{account.ErrNoPassword, http.StatusConflict, "no_password"},
	{account.ErrLastMethod, http.StatusConflict, "last_method"},
	{account.ErrUnknownProvider, http.StatusNotFound, "not_found"},
	{account.ErrMailFailed, http.StatusServiceUnavailable, "mail_failed"},
	{session.ErrHandoffInvalid, http.StatusBadRequest, "invalid_code"},
	{session.ErrHandoffExpired, http.StatusBadRequest, "code_expired"},
}

// fail answers err with its spec §5.2 status and code. Anything unexpected is logged and
// answers 503 unavailable (retryable), never its text.
func (a *api) fail(w http.ResponseWriter, r *http.Request, err error) {
	var rl *account.RateLimitedError
	if errors.As(err, &rl) {
		tooMany(w, rl.RetryAfter)
		return
	}
	for _, e := range errorCodes {
		if errors.Is(err, e.err) {
			writeError(w, e.status, e.code)
			return
		}
	}
	if r.Context().Err() == nil {
		a.d.Log.ErrorContext(r.Context(), "authapi: "+r.Method+" "+r.URL.Path, "err", err)
	}
	writeError(w, http.StatusServiceUnavailable, "unavailable")
}

// meJSON is Me of spec §5.2.
type meJSON struct {
	User struct {
		ID          string   `json:"id"`
		Email       string   `json:"email"`
		HasPassword bool     `json:"hasPassword"`
		Providers   []string `json:"providers"`
	} `json:"user"`
	WorkspaceID string `json:"workspaceId"`
	// Attachments and StorageQuota (bytes: the user's override, else the quota of their plan) are
	// M5d's (A35, A6, billing spec §5.3).
	Attachments  bool  `json:"attachments"`
	StorageQuota int64 `json:"storage_quota"`
	// Calendars are the calendar services the server can connect ("google", "icloud", "link"; ADR 0084).
	Calendars []string `json:"calendars"`
}

func (a *api) toJSON(m account.Me) meJSON {
	var j meJSON
	j.User.ID = m.UserID.String()
	j.User.Email = m.Email
	j.User.HasPassword = m.HasPassword
	j.User.Providers = m.Providers
	if j.User.Providers == nil {
		j.User.Providers = []string{}
	}
	j.WorkspaceID = m.WorkspaceID.String()
	j.Attachments = a.d.Attachments
	if j.Calendars = a.d.Calendars; j.Calendars == nil {
		j.Calendars = []string{}
	}
	j.StorageQuota = entity.Quota{Default: a.d.StorageQuota, Paid: a.d.StoragePaidQuota}.Of(m.StorageQuotaOverride, m.EntitlementPlan)
	return j
}

// tokenJSON is Me plus the session token, the sign-in answer of a native client (ADR 0044).
type tokenJSON struct {
	meJSON
	Token string `json:"token"`
}

// signedIn answers 200 Me with the session cookie of res, or, for a native client, 200 Me plus
// "token" and no cookie.
func (a *api) signedIn(w http.ResponseWriter, r *http.Request, res account.Result) {
	if native(r) {
		writeJSON(w, http.StatusOK, tokenJSON{meJSON: a.toJSON(res.Me), Token: res.Token})
		return
	}
	http.SetCookie(w, session.Cookie(res.Token, a.d.Secure))
	writeJSON(w, http.StatusOK, a.toJSON(res.Me))
}

func (a *api) me(w http.ResponseWriter, r *http.Request) {
	cur, _ := session.Current(r.Context())
	m, err := a.d.Account.Me(r.Context(), cur.UserID)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, a.toJSON(m))
}

func (a *api) providers(w http.ResponseWriter, _ *http.Request) {
	names := make([]string, 0, len(a.d.Providers))
	for name := range a.d.Providers {
		names = append(names, name)
	}
	sort.Strings(names)
	writeJSON(w, http.StatusOK, struct {
		Providers []string `json:"providers"`
		Trial     bool     `json:"trial"`
	}{names, a.d.Trial})
}

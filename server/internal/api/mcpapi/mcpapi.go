// Package mcpapi is the HTTP surface of the AI assistants (spec docs/specs/2026-12-13-ai-assistants-design.md §3):
// todopia as the OAuth 2.1 authorization server of its one protected resource, {origin}/mcp — the discovery documents
// (RFC 9728, RFC 8414), /oauth/authorize, /oauth/token and /oauth/register (RFC 7591) — and the consent page's API,
// /api/assistants/requests/{id}. The clients, requests, codes, grants and tokens live in identity/grant.
package mcpapi

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/api/authapi"
	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/ratelimit"
)

// Deps are the collaborators of the assistants' routes.
type Deps struct {
	// Grants stores the clients, the pending requests, the codes, the grants and their tokens.
	Grants *grant.Store
	// Origin is TP_PUBLIC_ORIGIN: the issuer, the base of the resource (Origin + "/mcp") and of every endpoint, and
	// the only Origin the consent POST accepts.
	Origin string
	// DB reads the person's personal workspace at Allow.
	DB *pgxpool.Pool
	// Limits holds the per-address buckets; nil disables them.
	Limits *ratelimit.Limiter
	Log    *slog.Logger
	// Now dates a registration (client_id_issued_at); time.Now when nil.
	Now func() time.Time
	// Tools is the handler of /mcp, the assistants' tools; not mounted yet.
	Tools http.Handler
}

// Per-address limits, keyed by authapi.LimitKey(authapi.ClientIP(r)) (an IPv6 address by its /64). An authorization
// request comes from a person's browser and may cost an outbound fetch of a client's document: every one counts. The
// token and registration endpoints are called server to server by hosted assistants, for all their users, from a few
// addresses: a registration counts, generously; at the token endpoint only a refusal counts (refusals).
var (
	authorizeRule = ratelimit.Rule{Name: "assistants.authorize", Burst: 30, Per: time.Minute}
	tokenRule     = ratelimit.Rule{Name: "assistants.token", Burst: 60, Per: time.Minute}
	registerRule  = ratelimit.Rule{Name: "assistants.register", Burst: 60, Per: time.Minute}
)

type api struct {
	d Deps
	// resource is the protected resource's identifier, Origin + "/mcp" (RFC 8707).
	resource string
	// The discovery documents, encoded once.
	protectedResource, authorizationServer []byte
}

// Register mounts the routes on mux: the discovery documents and /oauth/* need no session and answer any origin
// (CORS, never credentials) but /oauth/authorize, a browser navigation; /api/assistants/requests/{id} needs the
// session, and its POST the public Origin. Every answer is no-store.
func Register(mux *http.ServeMux, d Deps) {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	a := &api{d: d, resource: d.Origin + "/mcp"}
	a.encodeMetadata()
	public := func(h http.HandlerFunc) http.Handler { return noStore(anyOrigin(h)) }
	for _, path := range []string{"/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"} {
		mux.Handle("GET "+path, public(a.serveProtectedResource))
		mux.Handle("OPTIONS "+path, noStore(preflight("GET")))
	}
	mux.Handle("GET /.well-known/oauth-authorization-server", public(a.serveAuthorizationServer))
	mux.Handle("OPTIONS /.well-known/oauth-authorization-server", noStore(preflight("GET")))
	mux.Handle("GET /oauth/authorize", noStore(a.byAddress(authorizeRule, a.authorize, tooManyPage)))
	mux.Handle("POST /oauth/token", public(a.refusals(tokenRule, a.token)))
	mux.Handle("OPTIONS /oauth/token", noStore(preflight("POST")))
	mux.Handle("POST /oauth/register", public(a.byAddress(registerRule, a.register, tooMany)))
	mux.Handle("OPTIONS /oauth/register", noStore(preflight("POST")))
	mux.Handle("GET /api/assistants/requests/{id}", noStore(session.Require(http.HandlerFunc(a.request))))
	mux.Handle("POST /api/assistants/requests/{id}", noStore(session.Require(a.origin(http.HandlerFunc(a.answer)))))
}

// noStore marks every answer no-store: session.Require's 401 / 503 included.
func noStore(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

// origin guards the consent POST: the Origin must be the public origin, so a cross-site page cannot answer a
// request with the person's cookie (importapi's check).
func (a *api) origin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") != a.d.Origin {
			writeError(w, http.StatusForbidden, "forbidden_origin")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// addressCheck is rule's check for the request's client: its address, an IPv6 one by its /64 (authapi.LimitKey: one
// subscriber holds a whole /64, and per-address buckets would give it unlimited requests and grow the limiter
// without bound).
func addressCheck(rule ratelimit.Rule, r *http.Request) ratelimit.Check {
	return ratelimit.Check{Rule: rule, Key: authapi.LimitKey(authapi.ClientIP(r))}
}

// byAddress spends a token of the rule's bucket for the client's address before next runs, and answers over answers
// a request over the limit.
func (a *api) byAddress(rule ratelimit.Rule, next http.HandlerFunc, over func(http.ResponseWriter, time.Duration)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if a.d.Limits != nil {
			if ok, wait := a.d.Limits.Allow(addressCheck(rule, r)); !ok {
				over(w, wait)
				return
			}
		}
		next(w, r)
	}
}

// refusals limits the refusals of next per address (R15): a request runs while the address's bucket of rule holds a
// token (else 429), and spends one only when next refused it (a 4xx answer). A successful exchange or refresh needs a
// valid 256-bit secret, so it spends nothing: a hosted assistant redeeming every user's codes from a few addresses is
// never limited for working, while guessing is.
func (a *api) refusals(rule ratelimit.Rule, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if a.d.Limits == nil {
			next(w, r)
			return
		}
		check := addressCheck(rule, r)
		if ok, wait := a.d.Limits.Has(check); !ok {
			tooMany(w, wait)
			return
		}
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next(sw, r)
		if sw.status >= 400 && sw.status < 500 {
			a.d.Limits.Allow(check)
		}
	}
}

// statusWriter remembers the status a handler answered.
type statusWriter struct {
	http.ResponseWriter
	status int
}

func (s *statusWriter) WriteHeader(status int) {
	s.status = status
	s.ResponseWriter.WriteHeader(status)
}

// Unwrap lets http.ResponseController reach the connection's writer.
func (s *statusWriter) Unwrap() http.ResponseWriter { return s.ResponseWriter }

// fail logs an unexpected error (never a token, code or verifier: the errors here carry none) unless the request was
// cancelled.
func (a *api) fail(r *http.Request, what string, err error) {
	if r.Context().Err() == nil {
		a.d.Log.ErrorContext(r.Context(), "mcpapi: "+what, "error", err)
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// writeError writes exactly {"error":"<code>"}.
func writeError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

// retryAfter sets Retry-After in whole seconds, rounded up (at least 1).
func retryAfter(w http.ResponseWriter, wait time.Duration) {
	secs := max(int64((wait+time.Second-1)/time.Second), 1)
	w.Header().Set("Retry-After", strconv.FormatInt(secs, 10))
}

// tooMany answers 429 rate_limited with Retry-After.
func tooMany(w http.ResponseWriter, wait time.Duration) {
	retryAfter(w, wait)
	writeError(w, http.StatusTooManyRequests, "rate_limited")
}

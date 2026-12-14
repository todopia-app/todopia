package session

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"todopia/server/internal/identity/secret"
)

type ctxKey struct{}

// lookupFailedKey marks a request whose session lookup hit a store error, so
// Require answers 503 (retryable) instead of 401 (sign-out).
type lookupFailedKey struct{}

// Info is the authenticated session of a request.
type Info struct {
	UserID uuid.UUID
	// TokenHash is the stored sha256 of the session token: it names the
	// session for RevokeHash, RevokeAll and socket revocation.
	TokenHash []byte
	// Bearer says the token came in an Authorization: Bearer header (a native
	// client, ADR 0044), not the cookie: no cookie is ever set for it, and the
	// Origin guards accept it (a bearer is never sent ambiently).
	Bearer bool
}

// Current returns the session stored by Middleware.
func Current(ctx context.Context) (Info, bool) {
	info, ok := ctx.Value(ctxKey{}).(Info)
	return info, ok
}

// UserID returns the authenticated user stored by Middleware.
func UserID(ctx context.Context) (uuid.UUID, bool) {
	info, ok := Current(ctx)
	return info.UserID, ok
}

// Middleware resolves the request's session and, when valid, puts it in the
// request context. It never rejects; use Require for that.
//
// An Authorization header with the Bearer scheme is read first and is
// authoritative: a valid token authenticates, anything else (malformed,
// unknown, revoked, expired) leaves the request unauthenticated even if a
// valid cookie is present. Any other Authorization scheme (e.g. Basic from a
// proxy) is ignored. Without a bearer the tp_session cookie is used. When the
// session's expiry was slid forward a cookie session gets the cookie re-set
// with a fresh Max-Age; a bearer session never gets a cookie.
func Middleware(s *Store, secure bool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			token, bearer, present := credential(r)
			if !present {
				next.ServeHTTP(w, r)
				return
			}
			id, refreshed, ok, err := s.Resolve(r.Context(), token)
			if err != nil {
				if !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
					slog.ErrorContext(r.Context(), "resolve session", "err", err)
				}
				next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), lookupFailedKey{}, true)))
				return
			}
			if !ok {
				next.ServeHTTP(w, r)
				return
			}
			if refreshed && !bearer {
				http.SetCookie(w, Cookie(token, secure))
			}
			info := Info{UserID: id, TokenHash: secret.Hash(token), Bearer: bearer}
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, info)))
		})
	}
}

// HasBearer reports whether r carries an Authorization header with the Bearer
// scheme (RFC 6750; the scheme matched case-insensitively, RFC 9110 §11.1),
// whatever its token. Such a request is never ambient (a browser does not add
// it by itself), so the Origin guards let it through to Require, which answers
// 401 when the token is bad (ADR 0044).
func HasBearer(r *http.Request) bool {
	_, ok := bearerToken(r)
	return ok
}

// bearerToken returns the token of r's Bearer Authorization header (possibly
// empty or malformed) and whether there is one.
func bearerToken(r *http.Request) (string, bool) {
	scheme, token, _ := strings.Cut(strings.TrimSpace(r.Header.Get("Authorization")), " ")
	if !strings.EqualFold(scheme, "Bearer") {
		return "", false
	}
	return strings.TrimSpace(token), true
}

// credential returns the request's session token: the bearer's (bearer=true)
// when there is a Bearer header, else the cookie's. present is false only when
// there is neither; bearer is then false too.
func credential(r *http.Request) (token string, bearer, present bool) {
	if t, ok := bearerToken(r); ok {
		return t, true, true
	}
	c, err := r.Cookie(CookieName)
	if err != nil || c.Value == "" {
		return "", false, false
	}
	return c.Value, false, true
}

// Require answers 401 unless Middleware authenticated the request, or 503 when
// the session lookup itself failed (the caller is not known to be signed out).
func Require(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, ok := UserID(r.Context()); !ok {
			if failed, _ := r.Context().Value(lookupFailedKey{}).(bool); failed {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = w.Write([]byte(`{"error":"unavailable"}`))
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"unauthenticated"}`))
			return
		}
		next.ServeHTTP(w, r)
	})
}

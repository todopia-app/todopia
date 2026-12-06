// Package pushapi is the HTTP surface of push subscriptions (spec §5.8, A16): the VAPID public key
// and registering / unregistering this browser's subscription, bound to the request's session.
package pushapi

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"todopia/server/internal/identity/session"
	"todopia/server/internal/notify/device"
	"todopia/server/internal/platform/ratelimit"
)

// maxBody bounds every request body.
const maxBody = 4 << 10

// subscribeRule limits PUT /api/push/subscription per user.
var subscribeRule = ratelimit.Rule{Name: "pushapi.user.subscribe", Burst: 30, Per: time.Hour}

// Deps are the collaborators of the push routes.
type Deps struct {
	Store *device.Store
	// PublicKey is the VAPID public key (base64url); empty answers 404 push_disabled.
	PublicKey string
	// Limits holds the per-user bucket; nil disables the limit.
	Limits *ratelimit.Limiter
	// PublicOrigin is the only Origin accepted on PUT and DELETE.
	PublicOrigin string
	Log          *slog.Logger
}

type api struct{ d Deps }

// Register mounts the routes on mux, all behind session.Require.
func Register(mux *http.ServeMux, d Deps) {
	a := &api{d}
	mux.Handle("GET /api/push/key", session.Require(http.HandlerFunc(a.key)))
	mux.Handle("PUT /api/push/subscription", session.Require(a.write(http.HandlerFunc(a.put))))
	mux.Handle("DELETE /api/push/subscription", session.Require(a.write(http.HandlerFunc(a.delete))))
}

// write guards a state-changing route: the Origin must be the public origin, so a cross-site fetch
// cannot act with the user's cookie.
// A request with a Bearer header (a native client, ADR 0044) passes, valid or not: a bearer is
// never sent ambiently, and session.Require answers a bad one with 401.
func (a *api) write(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !session.HasBearer(r) && r.Header.Get("Origin") != a.d.PublicOrigin {
			writeError(w, http.StatusForbidden, "forbidden_origin")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (a *api) key(w http.ResponseWriter, _ *http.Request) {
	if a.d.PublicKey == "" {
		writeError(w, http.StatusNotFound, "push_disabled")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"publicKey": a.d.PublicKey})
}

type putBody struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
	UserAgent string `json:"userAgent"`
}

func (a *api) put(w http.ResponseWriter, r *http.Request) {
	info, _ := session.Current(r.Context())
	if a.d.Limits != nil {
		if ok, wait := a.d.Limits.Allow(ratelimit.Check{Rule: subscribeRule, Key: info.UserID.String()}); !ok {
			tooMany(w, wait)
			return
		}
	}
	var b putBody
	if !decode(w, r, &b) {
		return
	}
	err := a.d.Store.Register(r.Context(), info.UserID, info.TokenHash, device.Input{
		Endpoint: b.Endpoint, P256dh: b.Keys.P256dh, Auth: b.Keys.Auth, UserAgent: b.UserAgent,
	})
	switch {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, device.ErrBadSubscription):
		writeError(w, http.StatusBadRequest, "bad_subscription")
	case errors.Is(err, device.ErrNoSession):
		writeError(w, http.StatusUnauthorized, "unauthenticated") // as session.Require
	default:
		a.fail(w, r, "register push subscription", err)
	}
}

func (a *api) delete(w http.ResponseWriter, r *http.Request) {
	info, _ := session.Current(r.Context())
	var b struct {
		Endpoint string `json:"endpoint"`
	}
	if !decode(w, r, &b) {
		return
	}
	if b.Endpoint == "" {
		writeError(w, http.StatusBadRequest, "invalid_request")
		return
	}
	if err := a.d.Store.Revoke(r.Context(), info.UserID, b.Endpoint); err != nil {
		a.fail(w, r, "revoke push subscription", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// fail logs an unexpected error (never echoed) and answers 503 unavailable, as authapi does.
func (a *api) fail(w http.ResponseWriter, r *http.Request, msg string, err error) {
	if a.d.Log != nil && r.Context().Err() == nil {
		a.d.Log.ErrorContext(r.Context(), msg, "err", err)
	}
	writeError(w, http.StatusServiceUnavailable, "unavailable")
}

// decode reads a JSON body of at most maxBody bytes into v: one object, no unknown fields, nothing
// after it. Anything else answers 400 invalid_request.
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

// writeError writes exactly {"error":"<code>"}.
func writeError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

// tooMany answers 429 rate_limited with Retry-After in whole seconds, rounded up (at least 1).
func tooMany(w http.ResponseWriter, wait time.Duration) {
	secs := max(int64((wait+time.Second-1)/time.Second), 1)
	w.Header().Set("Retry-After", strconv.FormatInt(secs, 10))
	writeError(w, http.StatusTooManyRequests, "rate_limited")
}

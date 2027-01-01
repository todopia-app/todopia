// Package calendarapi is the HTTP surface of external calendars (spec
// docs/specs/2026-11-27-external-calendars-design.md §6.6, ADR 0045): connecting a Google account
// (the redirect to Google and its callback) or a calendar by its address (ADR 0084), Google's push, an
// account's refresh and disconnect.
// The switches of a calendar are not routes: they are mutations through the sync engine.
package calendarapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/api/billingapi"
	"todopia/server/internal/calendars/connect"
	"todopia/server/internal/calendars/syncer"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/ratelimit"
)

// Limits (spec §6.6, §5.6): a refresh once a minute per account; connects, callbacks and
// disconnects per user; Google's pushes per channel (a burst costs one fetch anyway: the job's
// again flag).
var (
	connectRule    = ratelimit.Rule{Name: "calendarapi.user.connect", Burst: 20, Per: time.Hour}
	callbackRule   = ratelimit.Rule{Name: "calendarapi.user.callback", Burst: 20, Per: time.Hour}
	refreshRule    = ratelimit.Rule{Name: "calendarapi.account.refresh", Burst: 1, Per: time.Minute}
	disconnectRule = ratelimit.Rule{Name: "calendarapi.user.disconnect", Burst: 20, Per: time.Hour}
	// A pasted link makes the server fetch an address, so it is counted whatever comes of it.
	linkRule = ratelimit.Rule{Name: "calendarapi.user.link", Burst: 30, Per: time.Hour}
	// An iCloud connect tries a password at Apple: few tries, so this is no place to guess one.
	icloudRule = ratelimit.Rule{Name: "calendarapi.user.icloud", Burst: 10, Per: time.Hour}
	// Google's pushes as a whole, spent before any lookup: an unauthenticated flood of made-up channel ids costs no
	// database work and no bucket per id (over: still 200, ignored; the safety poll and the job's again flag cover a
	// real change).
	notifyRule = ratelimit.Rule{Name: "calendarapi.notify", Burst: NotifyPerMinute, Per: time.Minute}
)

// maxBody is more than the longest address a link's routes take.
const maxBody = 16 << 10

// NotifyPerMinute is how many of Google's pushes the server looks up a minute, across every channel.
const NotifyPerMinute = 600

// Failed is the callback's result when the connect could not finish for a reason of ours (the
// database, Google's token endpoint): the app shows "Try again".
const Failed connect.Result = "failed"

// Connector is the connect flow (*connect.Service).
type Connector interface {
	Begin(ctx context.Context, user, ws uuid.UUID) (string, error)
	Finish(ctx context.Context, sessionUser uuid.UUID, state, code, googleErr string) (connect.Result, error)
	ConnectLink(ctx context.Context, user, ws uuid.UUID, address string) (connect.Result, error)
	ConnectICloud(ctx context.Context, user, ws uuid.UUID, email, password string) (connect.Result, error)
	ReplaceLink(ctx context.Context, ws, user, account uuid.UUID, address string) (connect.Result, error)
	Disconnect(ctx context.Context, ws, user, account uuid.UUID) error
}

// Jobs is the calendars loop (*syncer.Loop).
type Jobs interface {
	Refresh(ctx context.Context, ws, user, account uuid.UUID) error
	Webhook(ctx context.Context, channelID uuid.UUID, token, state string) bool
}

// Members answers whether a user belongs to a workspace (*engine.Engine).
type Members interface {
	IsMember(ctx context.Context, ws, user uuid.UUID) (bool, error)
}

// Deps are the collaborators of the calendar routes. Connect and Jobs are both nil when calendars
// are off (no token key or no Google client): every route but the push answers 503 calendars_off.
// cmd/server never passes a typed nil.
type Deps struct {
	Connect Connector
	Jobs    Jobs
	Engine  Members
	// DB is where the write gate reads the workspace's entitlement (billingapi.Full): a connect
	// needs the full version (ADR 0110).
	DB q.DBTX
	// Now is the write gate's clock (time.Now when nil).
	Now func() time.Time
	// Limits holds the buckets; nil disables the limits.
	Limits *ratelimit.Limiter
	// PublicOrigin is the only Origin accepted on POST and DELETE.
	PublicOrigin string
	Log          *slog.Logger
}

type api struct{ d Deps }

// Register mounts the routes on mux.
func Register(mux *http.ServeMux, d Deps) {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	a := &api{d}
	read := func(h http.HandlerFunc) http.Handler { return noStore(session.Require(a.on(h))) }
	write := func(h http.HandlerFunc) http.Handler { return noStore(session.Require(a.on(a.origin(h)))) }
	mux.Handle("GET /api/calendars/google/connect", read(a.connect))
	// The callback is checked by its state, not by an Origin, and answers a signed-out browser too.
	mux.Handle("GET /api/calendars/google/callback", noStore(a.on(a.callback)))
	// Google's push: no session, no Origin; it authenticates by the channel's token.
	mux.Handle("POST /api/calendars/google/notify", http.HandlerFunc(a.notify))
	mux.Handle("POST /api/calendars/link", write(a.connectLink))
	mux.Handle("POST /api/calendars/icloud", write(a.connectICloud))
	mux.Handle("PUT /api/calendars/accounts/{id}/link", write(a.replaceLink))
	mux.Handle("POST /api/calendars/accounts/{id}/refresh", write(a.refresh))
	mux.Handle("DELETE /api/calendars/accounts/{id}", write(a.disconnect))
}

// noStore marks every answer no-store: session.Require's 401 / 503 included.
func noStore(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

// on answers 503 calendars_off while calendars are not configured.
func (a *api) on(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if a.d.Connect == nil || a.d.Jobs == nil {
			writeError(w, http.StatusServiceUnavailable, "calendars_off")
			return
		}
		next(w, r)
	}
}

// origin guards a state-changing route: the Origin must be the public origin, so a cross-site fetch
// cannot act with the user's cookie. A request with a Bearer header (a native client, ADR 0044)
// passes: a bearer is never sent ambiently, and a bad one already got session.Require's 401.
func (a *api) origin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !session.HasBearer(r) && r.Header.Get("Origin") != a.d.PublicOrigin {
			writeError(w, http.StatusForbidden, "forbidden_origin")
			return
		}
		next(w, r)
	}
}

// allow spends a token of rule's bucket for key; false (and the 429 written) when it is empty.
func (a *api) allow(w http.ResponseWriter, rule ratelimit.Rule, key string) bool {
	if a.d.Limits == nil {
		return true
	}
	ok, wait := a.d.Limits.Allow(ratelimit.Check{Rule: rule, Key: key})
	if !ok {
		tooMany(w, wait)
	}
	return ok
}

// member returns the session user and the workspace of the ?ws= parameter, or answers 400
// bad_workspace (missing or not a UUID) or 403 forbidden (not a member). A failing lookup is logged
// and answered 500 with code.
func (a *api) member(w http.ResponseWriter, r *http.Request, code string) (user, ws uuid.UUID, ok bool) {
	user, _ = session.UserID(r.Context())
	ws, err := uuid.Parse(r.URL.Query().Get("ws"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_workspace")
		return user, ws, false
	}
	yes, err := a.d.Engine.IsMember(r.Context(), ws, user)
	switch {
	case err != nil:
		a.fail(w, r, ws, code, err)
		return user, ws, false
	case !yes:
		writeError(w, http.StatusForbidden, "forbidden")
		return user, ws, false
	}
	return user, ws, true
}

// connect sends the browser to Google's consent screen for a new connection in ?ws= (spec §5.1); a
// workspace without access (billing spec §5.3) is 402 payment_required, one at the Chill level 402 full_version.
func (a *api) connect(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	if !a.allow(w, connectRule, user.String()) {
		return
	}
	user, ws, ok := a.member(w, r, "connect_failed")
	if !ok {
		return
	}
	if !a.full(w, r, ws, "connect_failed") {
		return
	}
	to, err := a.d.Connect.Begin(r.Context(), user, ws)
	if errors.Is(err, connect.ErrOff) {
		writeError(w, http.StatusServiceUnavailable, "calendars_off")
		return
	}
	if err != nil {
		a.fail(w, r, ws, "connect_failed", err)
		return
	}
	http.Redirect(w, r, to, http.StatusFound)
}

// full is the billing gate of a connect and a refresh: external calendars are the full version's (ADR 0110). A
// workspace without access gets 402 payment_required, one at the Chill level 402 full_version.
func (a *api) full(w http.ResponseWriter, r *http.Request, ws uuid.UUID, code string) bool {
	ok, err := billingapi.Full(r.Context(), w, q.New(a.d.DB), ws, a.d.Now())
	if err != nil {
		a.fail(w, r, ws, code, err)
	}
	return ok
}

// pasted reads the body {"url": …} of a link's routes; false (400 bad_request written) when it is none.
func pasted(w http.ResponseWriter, r *http.Request) (string, bool) {
	var in struct {
		URL string `json:"url"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody)).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "bad_request")
		return "", false
	}
	return in.URL, true
}

// answer ends a link's or iCloud's route: 204 connected, else 422 with the result as its code.
func answer(w http.ResponseWriter, res connect.Result) {
	if res == connect.Connected {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	writeError(w, http.StatusUnprocessableEntity, string(res))
}

// connectLink connects the calendar at a pasted address (spec 2026-12-20 §4.6).
func (a *api) connectLink(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	if !a.allow(w, linkRule, user.String()) {
		return
	}
	user, ws, ok := a.member(w, r, "connect_failed")
	if !ok || !a.full(w, r, ws, "connect_failed") {
		return
	}
	address, ok := pasted(w, r)
	if !ok {
		return
	}
	res, err := a.d.Connect.ConnectLink(r.Context(), user, ws, address)
	if err != nil {
		a.fail(w, r, ws, "connect_failed", err)
		return
	}
	answer(w, res)
}

// connectICloud connects an Apple Account with an app-specific password (spec 2026-12-20 §4.6).
func (a *api) connectICloud(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	if !a.allow(w, icloudRule, user.String()) {
		return
	}
	user, ws, ok := a.member(w, r, "connect_failed")
	if !ok || !a.full(w, r, ws, "connect_failed") {
		return
	}
	var in struct{ Email, Password string }
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody)).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "bad_request")
		return
	}
	switch res, err := a.d.Connect.ConnectICloud(r.Context(), user, ws, in.Email, in.Password); {
	case errors.Is(err, connect.ErrOff):
		writeError(w, http.StatusServiceUnavailable, "calendars_off")
	case err != nil:
		a.fail(w, r, ws, "connect_failed", err)
	default:
		answer(w, res)
	}
}

// replaceLink gives a link's account another address; 404 when it is no link of the user's in ?ws=.
func (a *api) replaceLink(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	if !a.allow(w, linkRule, user.String()) {
		return
	}
	user, ws, ok := a.member(w, r, "connect_failed")
	if !ok || !a.full(w, r, ws, "connect_failed") {
		return
	}
	id, ok := accountID(w, r)
	if !ok {
		return
	}
	address, ok := pasted(w, r)
	if !ok {
		return
	}
	switch res, err := a.d.Connect.ReplaceLink(r.Context(), ws, user, id, address); {
	case errors.Is(err, connect.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found")
	case err != nil:
		a.fail(w, r, ws, "connect_failed", err)
	default:
		answer(w, res)
	}
}

// callback is Google's return: the connect is finished for the session's user and the browser goes
// back to the app with the result in the fragment (/app/#calendars=<result>), where the Calendars
// window shows it. A browser without a session cannot finish a connect: expired.
func (a *api) callback(w http.ResponseWriter, r *http.Request) {
	back := func(res connect.Result) {
		http.Redirect(w, r, "/app/#calendars="+url.QueryEscape(string(res)), http.StatusFound)
	}
	user, signedIn := session.UserID(r.Context())
	if !signedIn {
		back(connect.Expired)
		return
	}
	if !a.allow(w, callbackRule, user.String()) {
		return
	}
	qv := r.URL.Query()
	googleErr := qv.Get("error")
	// Google may name an admin's block only in the subtype of access_denied.
	if qv.Get("error_subtype") == "admin_policy_enforced" {
		googleErr = "admin_policy_enforced"
	}
	res, err := a.d.Connect.Finish(r.Context(), user, qv.Get("state"), qv.Get("code"), googleErr)
	if err != nil {
		if r.Context().Err() == nil {
			a.d.Log.ErrorContext(r.Context(), "calendarapi: connect failed", "user", user, "error", err)
		}
		res = Failed
	}
	back(res)
}

// notify is Google's push (spec §6.4): always 200, whatever it carries (Google retries errors); a
// channel of ours with its token makes its job due.
func (a *api) notify(w http.ResponseWriter, r *http.Request) {
	defer w.WriteHeader(http.StatusOK)
	if a.d.Jobs == nil {
		return
	}
	id, err := uuid.Parse(r.Header.Get("X-Goog-Channel-ID"))
	if err != nil {
		return
	}
	if a.d.Limits != nil {
		if ok, _ := a.d.Limits.Allow(ratelimit.Check{Rule: notifyRule, Key: "all"}); !ok {
			return
		}
	}
	a.d.Jobs.Webhook(r.Context(), id, r.Header.Get("X-Goog-Channel-Token"), r.Header.Get("X-Goog-Resource-State"))
}

// accountID is the {id} of the path; false (404 written) when it is no UUID.
func accountID(w http.ResponseWriter, r *http.Request) (uuid.UUID, bool) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found")
		return id, false
	}
	return id, true
}

// refresh makes the account's jobs due now: 204; 429 within a minute of the last (per person and
// account); 404 when the account is not the user's in ?ws=; 402 without the full version, whose jobs wait unclaimed.
func (a *api) refresh(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := a.member(w, r, "refresh_failed")
	if !ok {
		return
	}
	if !a.full(w, r, ws, "refresh_failed") {
		return
	}
	id, ok := accountID(w, r)
	if !ok || !a.allow(w, refreshRule, user.String()+":"+id.String()) {
		return
	}
	switch err := a.d.Jobs.Refresh(r.Context(), ws, user, id); {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, syncer.ErrGone):
		writeError(w, http.StatusNotFound, "not_found")
	default:
		a.fail(w, r, ws, "refresh_failed", err)
	}
}

// disconnect removes the account (spec §5.8): 204; 404 when it is not the user's in ?ws=.
func (a *api) disconnect(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	if !a.allow(w, disconnectRule, user.String()) {
		return
	}
	user, ws, ok := a.member(w, r, "disconnect_failed")
	if !ok {
		return
	}
	id, ok := accountID(w, r)
	if !ok {
		return
	}
	switch err := a.d.Connect.Disconnect(r.Context(), ws, user, id); {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, connect.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found")
	default:
		a.fail(w, r, ws, "disconnect_failed", err)
	}
}

// fail logs an unexpected error with the workspace (never a token) and answers 500 with code.
func (a *api) fail(w http.ResponseWriter, r *http.Request, ws uuid.UUID, code string, err error) {
	if r.Context().Err() == nil {
		a.d.Log.ErrorContext(r.Context(), "calendarapi: "+code, "workspace", ws, "error", err)
	}
	writeError(w, http.StatusInternalServerError, code)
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

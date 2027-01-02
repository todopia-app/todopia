// Package lifeapi is the HTTP surface of the life pages (ADR 0096 §6, life spec §4): a photo's upload and download, the
// file of the person's own book (ADR 0114), the picture behind a link, fetched for the device so that no third party sees who looks at what, and the day's exchange
// rates (ADR 0099). The records themselves travel through the sync engine.
package lifeapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/api/billingapi"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/planner/attachment"
	"todopia/server/internal/platform/blob"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/platform/rates"
	"todopia/server/internal/sync/lifephotos"
)

const (
	// maxBody bounds the JSON body of a fetch.
	maxBody = 8 << 10
	// maxFetched is the largest picture a fetch passes on; the device makes it smaller before it uploads it.
	maxFetched = 10 << 20
)

// Per-user limits. put and fetch each spend two buckets (both or neither), as an attachment's presign.
var (
	putRule        = ratelimit.Rule{Name: "lifeapi.user.put", Burst: 1000, Per: time.Hour}
	putBurstRule   = ratelimit.Rule{Name: "lifeapi.user.put.burst", Burst: 200, Per: time.Minute}
	getRule        = ratelimit.Rule{Name: "lifeapi.user.get", Burst: 20000, Per: time.Hour}
	fetchRule      = ratelimit.Rule{Name: "lifeapi.user.fetch", Burst: 120, Per: time.Hour}
	fetchBurstRule = ratelimit.Rule{Name: "lifeapi.user.fetch.burst", Burst: 20, Per: time.Minute}
	filePutRule    = ratelimit.Rule{Name: "lifeapi.user.file.put", Burst: 300, Per: time.Hour}
	fileGetRule    = ratelimit.Rule{Name: "lifeapi.user.file.get", Burst: 1000, Per: time.Hour}
	ratesRule      = ratelimit.Rule{Name: "lifeapi.user.rates", Burst: 60, Per: time.Hour}
)

// Store is the object store the routes use (platform/blob's Store).
type Store interface {
	Put(ctx context.Context, key, mime string, body []byte) error
	Head(ctx context.Context, key string) (int64, error)
	Get(ctx context.Context, key string) (io.ReadCloser, int64, error)
	PresignPut(ctx context.Context, key, mime string, size int64, ttl time.Duration) (blob.Presigned, error)
	PresignGet(ctx context.Context, key string, ttl time.Duration, contentType, disposition string) (string, error)
}

// Rates is the source of exchange rates, the latest and those of a past day (platform/rates' Client).
type Rates interface {
	Latest(ctx context.Context) (rates.Table, error)
	On(ctx context.Context, day string) (rates.Table, error)
}

// Deps are the collaborators of the routes.
type Deps struct {
	// Rates answers GET rates; nil means 503 rates_off.
	Rates Rates
	// Store is the attachments' object store; nil means every photo route answers 503 attachments_off.
	Store  Store
	Photos *lifephotos.Photos
	// DB is where the write gate reads the workspace's entitlement (billingapi.Writable).
	DB q.DBTX
	// Now is the write gate's clock (time.Now when nil).
	Now func() time.Time
	// Fetch is the client of POST fetch; nil is the guarded one, which reaches public addresses only.
	Fetch *http.Client
	// Limits holds the per-user buckets; nil disables the limits.
	Limits *ratelimit.Limiter
	// PublicOrigin is the only Origin accepted on PUT and POST.
	PublicOrigin string
	Log          *slog.Logger
}

type api struct{ d Deps }

// Register mounts the routes on mux, all behind session.Require.
func Register(mux *http.ServeMux, d Deps) {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	if d.Fetch == nil {
		d.Fetch = lifephotos.FetchClient()
	}
	a := &api{d}
	write := func(h http.HandlerFunc, rules ...ratelimit.Rule) http.Handler {
		return noStore(session.Require(a.on(a.origin(a.limited(h, rules...)))))
	}
	mux.Handle("PUT /api/life/photos/{id}", write(a.put, putRule, putBurstRule))
	mux.Handle("POST /api/life/photos/fetch", write(a.fetch, fetchRule, fetchBurstRule))
	mux.Handle("GET /api/life/photos/{id}", noStore(session.Require(a.on(a.limited(a.get, getRule)))))
	mux.Handle("POST /api/life/files/{id}", write(a.fileUpload, filePutRule))
	mux.Handle("GET /api/life/files/{id}", noStore(session.Require(a.on(a.limited(a.fileAddress, fileGetRule)))))
	mux.Handle("GET /api/life/rates", noStore(session.Require(a.limited(a.rates, ratesRule))))
}

// rates answers the latest exchange rates, or with ?date=YYYY-MM-DD those of a past day, the same for everybody:
// {"base","date","rates"}.
func (a *api) rates(w http.ResponseWriter, r *http.Request) {
	if a.d.Rates == nil {
		writeError(w, http.StatusServiceUnavailable, "rates_off")
		return
	}
	var table rates.Table
	var err error
	if day := r.URL.Query().Get("date"); day != "" {
		table, err = a.d.Rates.On(r.Context(), day)
	} else {
		table, err = a.d.Rates.Latest(r.Context())
	}
	switch {
	case errors.Is(err, rates.ErrDay):
		writeError(w, http.StatusBadRequest, "invalid")
	case errors.Is(err, rates.ErrOff):
		writeError(w, http.StatusServiceUnavailable, "rates_off")
	case err != nil: // the source's failure is logged where it is asked
		writeError(w, http.StatusServiceUnavailable, "unavailable")
	default:
		writeJSON(w, http.StatusOK, struct {
			Base  string             `json:"base"`
			Date  string             `json:"date"`
			Rates map[string]float64 `json:"rates"`
		}{rates.Base, table.Date, table.Rates})
	}
}

// noStore marks every answer no-store unless the handler says otherwise (a photo's immutable cache): session.Require's
// 401 / 503 included.
func noStore(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

// on answers 503 attachments_off when no store is configured.
func (a *api) on(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if a.d.Store == nil {
			writeError(w, http.StatusServiceUnavailable, "attachments_off")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// origin guards a state-changing route, as attachmentapi's: the Origin must be the public origin, or the request
// carries a Bearer header (a native client, ADR 0044), which is never sent ambiently.
func (a *api) origin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !session.HasBearer(r) && r.Header.Get("Origin") != a.d.PublicOrigin {
			writeError(w, http.StatusForbidden, "forbidden_origin")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// limited spends a token of every rule's bucket for the user (all or none) before the handler runs.
func (a *api) limited(next http.HandlerFunc, rules ...ratelimit.Rule) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if a.d.Limits != nil {
			user, _ := session.UserID(r.Context())
			checks := make([]ratelimit.Check, len(rules))
			for i, rule := range rules {
				checks[i] = ratelimit.Check{Rule: rule, Key: user.String()}
			}
			if ok, wait := a.d.Limits.Allow(checks...); !ok {
				tooMany(w, wait)
				return
			}
		}
		next(w, r)
	})
}

// writable is the workspace user's files go to, once their access allows a write; false when it has answered.
func (a *api) writable(w http.ResponseWriter, r *http.Request, user uuid.UUID) (uuid.UUID, bool) {
	ws, err := a.d.Photos.Workspace(r.Context(), user)
	if err != nil {
		a.fail(w, r, "workspace", err)
		return uuid.Nil, false
	}
	switch ok, err := billingapi.Writable(r.Context(), q.New(a.d.DB), ws, a.d.Now()); {
	case err != nil:
		a.fail(w, r, "put access", err)
		return uuid.Nil, false
	case !ok:
		billingapi.PaymentRequired(w)
		return uuid.Nil, false
	}
	return ws, true
}

// put stores the body as the photo id of the user's workspace. The bytes decide the type (lifephotos.Sniff); the header
// must name one of the allowed types but is not trusted further. A photo is immutable: an id already stored is 200 at
// once, whatever the body.
func (a *api) put(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found")
		return
	}
	ws, ok := a.writable(w, r, user)
	if !ok {
		return
	}
	if !attachment.PreviewMimeAllowed(r.Header.Get("Content-Type")) {
		writeError(w, http.StatusBadRequest, "invalid")
		return
	}
	key := lifephotos.Key(ws, id)
	kept, err := a.d.Photos.Keep(r.Context(), ws, id)
	if err != nil {
		a.fail(w, r, "keep photo", err)
		return
	}
	if kept {
		// The row may stand without its object: an upload that failed half way. Then this one fills it.
		switch _, err := a.d.Store.Head(r.Context(), key); {
		case err == nil:
			writeJSON(w, http.StatusOK, struct{}{})
			return
		case !errors.Is(err, blob.ErrNotFound):
			a.fail(w, r, "head photo", err)
			return
		}
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, lifephotos.MaxSize))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "too_large")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_request") // cut short on the way
		return
	}
	mime := lifephotos.Sniff(body)
	if mime == "" {
		writeError(w, http.StatusBadRequest, "invalid")
		return
	}
	switch err := a.d.Photos.Reserve(r.Context(), user, lifephotos.Photo{ID: id, WorkspaceID: ws, Mime: mime, Size: int64(len(body))}); {
	case errors.Is(err, lifephotos.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found")
		return
	case errors.Is(err, lifephotos.ErrQuota):
		writeError(w, http.StatusConflict, "quota_exceeded")
		return
	case err != nil:
		a.fail(w, r, "reserve photo", err)
		return
	}
	if err := a.d.Store.Put(r.Context(), key, mime, body); err != nil {
		a.fail(w, r, "put photo", err)
		return
	}
	writeJSON(w, http.StatusOK, struct{}{})
}

// get streams a photo of the user's with the headers of an attachment's preview; anything else is 404 no-store.
func (a *api) get(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found")
		return
	}
	ph, err := a.d.Photos.Find(r.Context(), user, id)
	switch {
	case errors.Is(err, lifephotos.ErrNotFound), err == nil && lifephotos.IsBook(ph.Mime):
		writeError(w, http.StatusNotFound, "not_found")
		return
	case err != nil:
		a.fail(w, r, "find photo", err)
		return
	}
	body, size, err := a.d.Store.Get(r.Context(), lifephotos.Key(ph.WorkspaceID, ph.ID))
	switch {
	case errors.Is(err, blob.ErrNotFound): // reserved, its upload not finished
		writeError(w, http.StatusNotFound, "not_found")
		return
	case err != nil:
		a.fail(w, r, "get photo", err)
		return
	}
	defer func() { _ = body.Close() }()
	pictureHeaders(w, ph.Mime, size)
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, body) // a client that goes away mid-stream is not an error worth logging
}

// pictureHeaders make a picture's answer nothing but a picture, whatever is in its bytes.
func pictureHeaders(w http.ResponseWriter, mime string, size int64) {
	h := w.Header()
	h.Set("Content-Type", mime)
	h.Set("Content-Length", strconv.FormatInt(size, 10))
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("Content-Disposition", "inline")
}

// fetch answers the bytes of the picture behind a link. Nothing is stored: the device makes the picture small and
// uploads it as a file. An address that is not public, or any other failure to read it, is one answer, so the route
// tells nothing about our network.
func (a *api) fetch(w http.ResponseWriter, r *http.Request) {
	var req struct {
		URL string `json:"url"`
	}
	if !decode(w, r, &req) {
		return
	}
	b, mime, err := lifephotos.Fetch(r.Context(), a.d.Fetch, req.URL, maxFetched)
	switch {
	case errors.Is(err, lifephotos.ErrAddress):
		writeError(w, http.StatusBadRequest, "invalid")
		return
	case errors.Is(err, lifephotos.ErrTooLarge):
		writeError(w, http.StatusRequestEntityTooLarge, "too_large")
		return
	case errors.Is(err, lifephotos.ErrNotPicture):
		writeError(w, http.StatusUnprocessableEntity, "not_image")
		return
	case err != nil: // the address is the user's business: not logged
		writeError(w, http.StatusUnprocessableEntity, "unreachable")
		return
	}
	pictureHeaders(w, mime, int64(len(b)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(b)
}

// fail logs an unexpected error (never echoed) and answers 503 unavailable.
func (a *api) fail(w http.ResponseWriter, r *http.Request, msg string, err error) {
	if r.Context().Err() == nil {
		a.d.Log.ErrorContext(r.Context(), "lifeapi: "+msg, "err", err)
	}
	writeError(w, http.StatusServiceUnavailable, "unavailable")
}

// The JSON helpers below are copies of attachmentapi's (unexported there).

// decode reads a JSON body of at most maxBody bytes into v: one object, no unknown fields, nothing after it. Anything
// else answers 400 invalid_request.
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

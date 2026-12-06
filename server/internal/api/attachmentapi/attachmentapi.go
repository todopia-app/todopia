// Package attachmentapi is the HTTP surface of attachments (M5d spec §5.8, A10–A12, A15, A16, A35,
// A36, A38): presigned uploads, an upload's completion, the preview streamed through the server, the
// original by a short-lived link, and the user's storage usage.
package attachmentapi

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
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/attachment"
	"todopia/server/internal/platform/blob"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/attachments"
	"todopia/server/internal/sync/engine"
)

// maxBody bounds every request body.
const maxBody = 4 << 10

// getTTL is how long the original's presigned GET stays valid (A16).
const getTTL = 5 * time.Minute

// Per-user limits (A36). presign and complete allow 1 000 an hour in bursts of at most 200 (two
// buckets, both spent or neither); a burst bucket refills in a minute.
var (
	presignRule      = ratelimit.Rule{Name: "attachmentapi.user.presign", Burst: 1000, Per: time.Hour}
	presignBurstRule = ratelimit.Rule{Name: "attachmentapi.user.presign.burst", Burst: 200, Per: time.Minute}
	completeRule     = ratelimit.Rule{Name: "attachmentapi.user.complete", Burst: 1000, Per: time.Hour}
	completeBurst    = ratelimit.Rule{Name: "attachmentapi.user.complete.burst", Burst: 200, Per: time.Minute}
	originalRule     = ratelimit.Rule{Name: "attachmentapi.user.original", Burst: 600, Per: time.Hour}
	previewRule      = ratelimit.Rule{Name: "attachmentapi.user.preview", Burst: 20000, Per: time.Hour}
	usageRule        = ratelimit.Rule{Name: "attachmentapi.user.usage", Burst: 60, Per: time.Hour}
)

// Store is the object store the routes use (platform/blob's Store; the bench uses an in-memory fake).
type Store interface {
	PresignPut(ctx context.Context, key, mime string, size int64, ttl time.Duration) (blob.Presigned, error)
	PresignGet(ctx context.Context, key string, ttl time.Duration, contentType, disposition string) (string, error)
	Head(ctx context.Context, key string) (int64, error)
	Get(ctx context.Context, key string) (io.ReadCloser, int64, error)
}

// Deps are the collaborators of the attachment routes.
type Deps struct {
	// Store is the object store; nil means attachments are off (every route answers 503
	// attachments_off).
	Store   Store
	Uploads *attachments.Uploads
	// DB is where the write gate reads the attachment's workspace's entitlement (billingapi.Writable):
	// a presign needs access (billing spec §5.3).
	DB q.DBTX
	// Now is the write gate's clock (time.Now when nil).
	Now func() time.Time
	// Limits holds the per-user buckets; nil disables the limits.
	Limits *ratelimit.Limiter
	// PublicOrigin is the only Origin accepted on POST.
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
	a := &api{d}
	read := func(rule ratelimit.Rule, h http.HandlerFunc) http.Handler {
		return noStore(session.Require(a.on(a.limited(h, rule))))
	}
	write := func(h http.HandlerFunc, rules ...ratelimit.Rule) http.Handler {
		return noStore(session.Require(a.on(a.origin(a.limited(h, rules...)))))
	}
	mux.Handle("POST /api/attachments/{id}/presign", write(a.presign, presignRule, presignBurstRule))
	mux.Handle("POST /api/attachments/{id}/complete", write(a.complete, completeRule, completeBurst))
	mux.Handle("GET /api/attachments/{id}/preview", read(previewRule, a.preview))
	mux.Handle("GET /api/attachments/{id}/original", read(originalRule, a.original))
	mux.Handle("GET /api/attachments/usage", read(usageRule, a.usage))
}

// noStore marks every answer no-store unless the handler says otherwise (the preview's immutable
// cache): session.Require's 401 / 503 included.
func noStore(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

// on answers 503 attachments_off when no store is configured (A35).
func (a *api) on(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if a.d.Store == nil {
			writeError(w, http.StatusServiceUnavailable, "attachments_off")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// origin guards a state-changing route: the Origin must be the public origin, so a cross-site fetch
// cannot act with the user's cookie.
// A request with a Bearer header (a native client, ADR 0044) passes, valid or not: a bearer is
// never sent ambiently, and session.Require answers a bad one with 401.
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
func (a *api) limited(next http.HandlerFunc, rules ...ratelimit.Rule) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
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
	}
}

// find returns the session user and the attachment of the path's id, or answers 404 not_found (also
// for another user's id or a malformed one). missing reports an id that is a UUID but no attachment
// of the user's.
func (a *api) find(w http.ResponseWriter, r *http.Request) (user uuid.UUID, att attachment.Attachment, missing, ok bool) {
	user, _ = session.UserID(r.Context())
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found")
		return user, att, false, false
	}
	att, err = a.d.Uploads.Find(r.Context(), user, id)
	switch {
	case err == nil:
		return user, att, false, true
	case errors.Is(err, attachments.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found")
		return user, attachment.Attachment{ID: id}, true, false
	default:
		a.fail(w, r, "find attachment", err)
		return user, att, false, false
	}
}

// findForWrite is find for presign and complete: an id that is no attachment of the user's queues
// its prefix in the user's own workspace once more (A10), in case an upload of it is under way.
func (a *api) findForWrite(w http.ResponseWriter, r *http.Request) (attachment.Attachment, bool) {
	user, att, missing, ok := a.find(w, r)
	if missing {
		if err := a.d.Uploads.EnqueueMissing(r.Context(), user, att.ID); err != nil && r.Context().Err() == nil {
			a.d.Log.ErrorContext(r.Context(), "attachmentapi: enqueue missing attachment prefix", "err", err)
		}
	}
	return att, ok
}

type presignReq struct {
	Preview *struct {
		Mime string `json:"mime"`
		Size int64  `json:"size"`
	} `json:"preview"`
}

type presignedJSON struct {
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers"`
}

type presignResp struct {
	Original presignedJSON  `json:"original"`
	Preview  *presignedJSON `json:"preview"`
}

// presign answers PUT URLs (1 h) for the original (the row's type and size) and, when asked, a
// preview of an image (an allowed type, 1 byte to 32 MiB), each signing Content-Type and
// Content-Length (A12). A ready attachment is 409 already_uploaded; a workspace without access
// (billing spec §5.3) 402 payment_required.
func (a *api) presign(w http.ResponseWriter, r *http.Request) {
	var b presignReq
	if !decode(w, r, &b) {
		return
	}
	att, ok := a.findForWrite(w, r)
	if !ok {
		return
	}
	switch ok, err := billingapi.Writable(r.Context(), q.New(a.d.DB), att.WorkspaceID, a.d.Now()); {
	case err != nil:
		a.fail(w, r, "presign access", err)
		return
	case !ok:
		billingapi.PaymentRequired(w)
		return
	}
	if p := b.Preview; p != nil && (att.Kind != attachment.KindImage || !attachment.PreviewMimeAllowed(p.Mime) || p.Size < 1 || p.Size > attachment.MaxPreviewSize) {
		writeError(w, http.StatusBadRequest, "invalid")
		return
	}
	if att.Ready {
		writeError(w, http.StatusConflict, "already_uploaded")
		return
	}
	originalKey, previewKey, _ := attachment.Keys(att.WorkspaceID, att.ID)
	o, err := a.d.Store.PresignPut(r.Context(), originalKey, att.Mime, att.SizeBytes, attachments.PutTTL)
	if err != nil {
		a.fail(w, r, "presign original", err)
		return
	}
	resp := presignResp{Original: presignedJSON{URL: o.URL, Headers: o.Headers}}
	if b.Preview != nil {
		p, err := a.d.Store.PresignPut(r.Context(), previewKey, b.Preview.Mime, b.Preview.Size, attachments.PutTTL)
		if err != nil {
			a.fail(w, r, "presign preview", err)
			return
		}
		resp.Preview = &presignedJSON{URL: p.URL, Headers: p.Headers}
	}
	writeJSON(w, http.StatusOK, resp)
}

type completeReq struct {
	PreviewMime string `json:"preview_mime"`
	Width       uint32 `json:"width"`
	Height      uint32 `json:"height"`
}

// complete makes an uploaded attachment ready (A11). It HEADs the objects outside any transaction:
// the original must hold exactly size_bytes; with a preview_mime the preview object's size (1 byte to
// 32 MiB) becomes preview_bytes, and when there is no preview object and preview_mime is the
// original's own mime (an original of at most 32 MiB), the original is its own preview
// (preview_bytes 0, A14). A missing object or a wrong size is 409 not_uploaded; a ready attachment is
// 200 at once. The write is one system UPDATE through the engine.
func (a *api) complete(w http.ResponseWriter, r *http.Request) {
	var b completeReq
	if !decode(w, r, &b) {
		return
	}
	att, ok := a.findForWrite(w, r)
	if !ok {
		return
	}
	if att.Ready {
		writeJSON(w, http.StatusOK, struct{}{})
		return
	}
	if b.PreviewMime != "" && (att.Kind != attachment.KindImage || !attachment.PreviewMimeAllowed(b.PreviewMime)) {
		writeError(w, http.StatusBadRequest, "invalid")
		return
	}
	originalKey, previewKey, _ := attachment.Keys(att.WorkspaceID, att.ID)
	size, found, ok := a.head(w, r, originalKey)
	if !ok {
		return
	}
	if !found || size != att.SizeBytes {
		writeError(w, http.StatusConflict, "not_uploaded")
		return
	}
	var previewBytes int64
	if b.PreviewMime != "" {
		size, found, ok := a.head(w, r, previewKey)
		if !ok {
			return
		}
		switch {
		case found && size >= 1 && size <= attachment.MaxPreviewSize:
			previewBytes = size
		case !found && b.PreviewMime == att.Mime && att.SizeBytes <= attachment.MaxPreviewSize:
			// The original is its own preview (A14).
		default:
			writeError(w, http.StatusConflict, "not_uploaded")
			return
		}
	}
	err := a.d.Uploads.Complete(r.Context(), att, attachments.Completion{PreviewMime: b.PreviewMime, PreviewBytes: previewBytes, Width: b.Width, Height: b.Height})
	var pe *planner.Error
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, struct{}{})
	case errors.As(err, &pe) && pe.Code == planner.CodeNotFound, errors.Is(err, engine.ErrWorkspaceNotFound):
		// Purged since the lookup (its task deleted forever mid-upload): the purge queued its objects.
		writeError(w, http.StatusNotFound, "not_found")
	case errors.As(err, &pe):
		writeError(w, http.StatusBadRequest, "invalid")
	default:
		a.fail(w, r, "complete attachment", err)
	}
}

// head is the size of key and whether it exists; any other store error is logged and answered 503
// unavailable (ok false).
func (a *api) head(w http.ResponseWriter, r *http.Request, key string) (size int64, found, ok bool) {
	size, err := a.d.Store.Head(r.Context(), key)
	switch {
	case err == nil:
		return size, true, true
	case errors.Is(err, blob.ErrNotFound):
		return 0, false, true
	default:
		a.fail(w, r, "head object", err)
		return 0, false, false
	}
}

// preview streams a ready image's preview (the original when it is its own preview) with the row's
// preview mime and the headers of A15; anything else is 404 no-store.
func (a *api) preview(w http.ResponseWriter, r *http.Request) {
	_, att, _, ok := a.find(w, r)
	if !ok {
		return
	}
	if !att.Ready || !attachment.PreviewMimeAllowed(att.PreviewMime) {
		writeError(w, http.StatusNotFound, "not_found")
		return
	}
	originalKey, previewKey, _ := attachment.Keys(att.WorkspaceID, att.ID)
	key := previewKey
	if att.PreviewBytes == 0 {
		key = originalKey
	}
	body, size, err := a.d.Store.Get(r.Context(), key)
	switch {
	case errors.Is(err, blob.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found")
		return
	case err != nil:
		a.fail(w, r, "get preview", err)
		return
	}
	defer func() { _ = body.Close() }()
	h := w.Header()
	h.Set("Content-Type", att.PreviewMime)
	h.Set("Content-Length", strconv.FormatInt(size, 10))
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("Content-Disposition", "inline")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, body) // a client that goes away mid-stream is not an error worth logging
}

// original redirects to a 5-minute presigned GET of a ready attachment's original, with the row's
// type and a disposition (inline by mime, or attachment with ?download=1; the name RFC 5987-encoded,
// A16). The 302 is no-store.
func (a *api) original(w http.ResponseWriter, r *http.Request) {
	_, att, _, ok := a.find(w, r)
	if !ok {
		return
	}
	if !att.Ready {
		writeError(w, http.StatusNotFound, "not_found")
		return
	}
	originalKey, _, _ := attachment.Keys(att.WorkspaceID, att.ID)
	disp := attachment.Disposition(att.Mime, att.Name, r.URL.Query().Get("download") == "1")
	u, err := a.d.Store.PresignGet(r.Context(), originalKey, getTTL, att.Mime, disp)
	if err != nil {
		a.fail(w, r, "presign original get", err)
		return
	}
	w.Header().Set("Location", u)
	w.WriteHeader(http.StatusFound)
}

// usage answers the user's usage and quota in bytes (A38).
func (a *api) usage(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	used, quota, err := a.d.Uploads.Usage(r.Context(), user)
	if err != nil {
		a.fail(w, r, "storage usage", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"used": used, "quota": quota})
}

// fail logs an unexpected error (never echoed) and answers 503 unavailable, as pushapi does.
func (a *api) fail(w http.ResponseWriter, r *http.Request, msg string, err error) {
	if r.Context().Err() == nil {
		a.d.Log.ErrorContext(r.Context(), "attachmentapi: "+msg, "err", err)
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

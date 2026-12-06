// Package coverapi is the server's Unsplash proxy for task covers (spec task cover §7, A19-A22,
// B6-B8): a cached, per-user rate-limited photo search and the download trigger. The access key
// stays in platform/unsplash; nothing here sends it to a client or logs it.
package coverapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"

	"todopia/server/internal/identity/session"
	"todopia/server/internal/planner/cover"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/platform/unsplash"
)

// Deps are the collaborators of the cover endpoints.
type Deps struct {
	// Unsplash is the API client; nil or without a key = not configured (B6).
	Unsplash *unsplash.Client
	// Limits holds the per-user buckets; nil = no limit (tests that do not wire it).
	Limits *ratelimit.Limiter
	// PublicOrigin is the only Origin accepted on POST.
	PublicOrigin string
	Log          *slog.Logger
	// Now is the search cache's clock; nil = time.Now.
	Now func() time.Time
}

const (
	// maxQuery is the longest normalized query in runes (§7.1).
	maxQuery = 100
	// maxPage is the last page the picker loads (A21).
	maxPage = 3
	// editorialQuery answers the empty query (A19): one request per cache period for every
	// picker opened on the empty state.
	editorialQuery = "nature"
	cacheEntries   = 512
	cacheTTL       = 10 * time.Minute
	// trackTimeout bounds one download trigger, detached from its request.
	trackTimeout = 5 * time.Second
	// maxBody is the largest accepted request body.
	maxBody = 4 << 10
)

// Per-user limits (A20, §7.2), keyed by user id.
var (
	searchRule = ratelimit.Rule{Name: "cover-search", Burst: 30, Per: time.Minute}
	useRule    = ratelimit.Rule{Name: "cover-use", Burst: 60, Per: time.Minute}
)

type api struct {
	d     Deps
	cache *cache

	mu       sync.Mutex
	tracking map[uuid.UUID]bool // users with a download trigger in flight
}

// Register mounts GET /api/covers/unsplash/search and POST /api/covers/unsplash/use on mux,
// both behind session.Require. The mux must sit behind session.Middleware (router.New does that).
func Register(mux *http.ServeMux, d Deps) {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	a := &api{d: d, cache: newCache(cacheEntries, cacheTTL, d.Now), tracking: make(map[uuid.UUID]bool)}
	mux.Handle("GET /api/covers/unsplash/search", session.Require(http.HandlerFunc(a.search)))
	mux.Handle("POST /api/covers/unsplash/use", session.Require(a.write(http.HandlerFunc(a.use))))
}

func (a *api) configured() bool { return a.d.Unsplash != nil && a.d.Unsplash.Configured() }

// photoJSON is one photo of the search answer (§7.1).
type photoJSON struct {
	ID               string `json:"id"`
	Raw              string `json:"raw"`
	Color            string `json:"color"`
	Width            int    `json:"width"`
	Height           int    `json:"height"`
	Alt              string `json:"alt"`
	AuthorName       string `json:"author_name"`
	AuthorUsername   string `json:"author_username"`
	DownloadLocation string `json:"download_location"`
}

type searchJSON struct {
	Photos     []photoJSON `json:"photos"`
	TotalPages int         `json:"total_pages"`
}

// search answers one page of photos for q (§7.1): validated, then the cache, then Unsplash.
// Only successful pages are cached.
func (a *api) search(w http.ResponseWriter, r *http.Request) {
	params := r.URL.Query()
	q, ok := normalizeQuery(params.Get("q"))
	if !ok {
		writeError(w, http.StatusBadRequest, "bad_query")
		return
	}
	page, ok := parsePage(params.Get("page"))
	if !ok {
		writeError(w, http.StatusBadRequest, "bad_page")
		return
	}
	if !a.configured() {
		writeError(w, http.StatusServiceUnavailable, "not_configured")
		return
	}
	if !a.allow(w, r, searchRule) {
		return
	}
	key := cacheKey{q: q, page: page}
	if body, ok := a.cache.get(key); ok {
		writeBody(w, http.StatusOK, body)
		return
	}
	p, err := a.d.Unsplash.Search(r.Context(), q, page)
	if err != nil {
		a.upstream(w, r, err)
		return
	}
	body, err := json.Marshal(settable(p))
	if err != nil {
		a.d.Log.ErrorContext(r.Context(), "coverapi: encode search", "err", err)
		writeError(w, http.StatusInternalServerError, "internal")
		return
	}
	a.cache.put(key, body)
	writeBody(w, http.StatusOK, body)
}

// settable keeps the photos a task accepts as its cover (planner/cover.Validate), so every
// photo the picker shows can be set.
func settable(p unsplash.Page) searchJSON {
	out := searchJSON{Photos: make([]photoJSON, 0, len(p.Photos)), TotalPages: p.TotalPages}
	for _, ph := range p.Photos {
		c := cover.Cover{
			Source: cover.Unsplash, Ref: ph.Raw, Color: ph.Color, FocusX: 50, FocusY: 50,
			PhotoID: ph.ID, AuthorName: ph.AuthorName, AuthorUsername: ph.AuthorUsername,
		}
		if cover.Validate(&c, false) != nil {
			continue
		}
		out.Photos = append(out.Photos, photoJSON{
			ID: ph.ID, Raw: ph.Raw, Color: ph.Color, Width: ph.Width, Height: ph.Height, Alt: ph.Alt,
			AuthorName: ph.AuthorName, AuthorUsername: ph.AuthorUsername, DownloadLocation: ph.DownloadLocation,
		})
	}
	return out
}

// useRequest is the body of POST /api/covers/unsplash/use (§7.2).
type useRequest struct {
	PhotoID          string `json:"photo_id"`
	DownloadLocation string `json:"download_location"`
}

// use validates the download location against the configured API (A22, B7), answers 202 and
// sends the trigger in the background. Not configured: 202, nothing sent.
func (a *api) use(w http.ResponseWriter, r *http.Request) {
	if !a.allow(w, r, useRule) {
		return
	}
	var req useRequest
	if !decode(w, r, &req) {
		return
	}
	if a.d.Unsplash == nil {
		accepted(w)
		return
	}
	if err := a.d.Unsplash.CheckDownloadLocation(req.PhotoID, req.DownloadLocation); err != nil {
		writeError(w, http.StatusBadRequest, "bad_location")
		return
	}
	accepted(w)
	if a.configured() {
		a.track(r, req.DownloadLocation)
	}
}

// track runs Unsplash.Track in a goroutine, at most one in flight per user: a trigger while one
// runs is dropped (logged at debug). Its context is detached from the request, 5 s at most.
func (a *api) track(r *http.Request, loc string) {
	user, _ := session.UserID(r.Context())
	a.mu.Lock()
	if a.tracking[user] {
		a.mu.Unlock()
		a.d.Log.DebugContext(r.Context(), "coverapi: download trigger dropped, one is in flight", "user_id", user.String())
		return
	}
	a.tracking[user] = true
	a.mu.Unlock()

	ctx := context.WithoutCancel(r.Context())
	go func() {
		defer func() {
			a.mu.Lock()
			delete(a.tracking, user)
			a.mu.Unlock()
		}()
		ctx, cancel := context.WithTimeout(ctx, trackTimeout)
		defer cancel()
		// The error carries neither the URL nor the key (platform/unsplash).
		if err := a.d.Unsplash.Track(ctx, loc); err != nil {
			a.d.Log.WarnContext(ctx, "coverapi: download trigger failed", "err", err)
		}
	}()
}

// upstream answers a failed search: the quota → 503 unavailable with Retry-After, no key →
// 503 not_configured, anything else → 502 upstream (B8). Logs carry no URL or query.
func (a *api) upstream(w http.ResponseWriter, r *http.Request, err error) {
	var qe *unsplash.QuotaError
	switch {
	case errors.As(err, &qe):
		a.d.Log.InfoContext(r.Context(), "coverapi: unsplash quota exhausted", "retry_after", qe.RetryAfter.String())
		setRetryAfter(w, qe.RetryAfter)
		writeError(w, http.StatusServiceUnavailable, "unavailable")
	case errors.Is(err, unsplash.ErrNotConfigured):
		writeError(w, http.StatusServiceUnavailable, "not_configured")
	default:
		if r.Context().Err() == nil {
			a.d.Log.WarnContext(r.Context(), "coverapi: unsplash search failed", "err", err)
		}
		writeError(w, http.StatusBadGateway, "upstream")
	}
}

// normalizeQuery trims q, collapses its white space and lowercases it (the cache key and the
// query sent); empty becomes the editorial query. Invalid UTF-8, a control character or more
// than maxQuery runes is refused.
func normalizeQuery(raw string) (string, bool) {
	if !utf8.ValidString(raw) {
		return "", false
	}
	q := strings.ToLower(strings.Join(strings.Fields(raw), " "))
	if utf8.RuneCountInString(q) > maxQuery || strings.IndexFunc(q, unicode.IsControl) >= 0 {
		return "", false
	}
	if q == "" {
		q = editorialQuery
	}
	return q, true
}

// parsePage: empty = 1, else an integer 1..maxPage.
func parsePage(raw string) (int, bool) {
	if raw == "" {
		return 1, true
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 || n > maxPage {
		return 0, false
	}
	return n, true
}

// write guards the POST: the Origin must be the public origin (as authapi's), so a cross-site
// request cannot spend the user's limit or fire triggers with the user's cookie.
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

// allow spends one token of rule for the session's user; over it answers 429 rate_limited.
func (a *api) allow(w http.ResponseWriter, r *http.Request, rule ratelimit.Rule) bool {
	if a.d.Limits == nil {
		return true
	}
	user, _ := session.UserID(r.Context())
	if ok, wait := a.d.Limits.Allow(ratelimit.Check{Rule: rule, Key: user.String()}); !ok {
		setRetryAfter(w, wait)
		writeError(w, http.StatusTooManyRequests, "rate_limited")
		return false
	}
	return true
}

// The JSON helpers below are copies of authapi's (unexported there).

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

func writeBody(w http.ResponseWriter, status int, body []byte) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

// writeError writes exactly {"error":"<code>"}.
func writeError(w http.ResponseWriter, status int, code string) {
	body, _ := json.Marshal(map[string]string{"error": code})
	writeBody(w, status, body)
}

func accepted(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusAccepted)
}

// setRetryAfter sets Retry-After in whole seconds, rounded up (at least 1).
func setRetryAfter(w http.ResponseWriter, wait time.Duration) {
	secs := max(int64((wait+time.Second-1)/time.Second), 1)
	w.Header().Set("Retry-After", strconv.FormatInt(secs, 10))
}

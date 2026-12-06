//go:build integration

package coverapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/api/coverapi"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/platform/unsplash"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

const (
	origin = "https://app.example"
	key    = "test-key-7f3a" // a dummy; the real key is never used by tests
	ixid   = "ixid=M3wxMjA3fDB8MXxzZWFyY2h8MXx8&ixlib=rb-4.0.3"
)

// clock is the fake clock of the limiter, the cache and the quota state.
type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *clock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

type syncBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuf) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuf) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

// fakeUnsplash is the httptest Unsplash (B9): /search/photos and /photos/{id}/download.
type fakeUnsplash struct {
	srv *httptest.Server

	mu        sync.Mutex
	searches  []*http.Request
	downloads []*http.Request
	// searchStatus, when set, answers searches with this status (and the quota header for 403).
	searchStatus int
	// delay, when set, is Unsplash's own latency: a search answers after it (the budget test).
	delay time.Duration
	// hold, when set, blocks a download until it is closed.
	hold chan struct{}
	// downloading is signalled when a download request arrives.
	downloading chan struct{}
}

func newFake(t *testing.T) *fakeUnsplash {
	t.Helper()
	f := &fakeUnsplash{downloading: make(chan struct{}, 16)}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /search/photos", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.searches = append(f.searches, r.Clone(context.Background()))
		status := f.searchStatus
		delay := f.delay
		f.mu.Unlock()
		time.Sleep(delay)
		switch status {
		case 0:
		case http.StatusForbidden:
			w.Header().Set("X-Ratelimit-Remaining", "0")
			http.Error(w, "Rate Limit Exceeded", status)
			return
		default:
			http.Error(w, "boom", status)
			return
		}
		base := "http://" + r.Host
		photo := func(id, raw string) map[string]any {
			return map[string]any{
				"id": id, "width": 6000, "height": 4000, "color": "#c98a5a", "alt_description": "photo " + id,
				"urls":  map[string]string{"raw": raw},
				"links": map[string]string{"download_location": base + "/photos/" + id + "/download?" + ixid},
				"user":  map[string]string{"name": "Ana " + id, "username": "ana_" + id},
			}
		}
		page := r.URL.Query().Get("page")
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"total": 300, "total_pages": 10,
			"results": []any{
				photo("good"+page, "https://images.unsplash.com/photo-"+page+"?"+ixid),
				// A quote in urls.raw: platform/unsplash keeps it (right host), the planner would
				// refuse it as a cover, so the proxy drops it.
				photo("quote"+page, `https://images.unsplash.com/photo-q"`+page+"?"+ixid),
			},
		})
	})
	mux.HandleFunc("GET /photos/{id}/download", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.downloads = append(f.downloads, r.Clone(context.Background()))
		hold := f.hold
		f.mu.Unlock()
		f.downloading <- struct{}{}
		if hold != nil {
			<-hold
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"url":"https://images.unsplash.com/photo-1?ixid=x"}`))
	})
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeUnsplash) counts() (searches, downloads int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.searches), len(f.downloads)
}

func (f *fakeUnsplash) set(fn func(*fakeUnsplash)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	fn(f)
}

type fx struct {
	t     *testing.T
	srv   *httptest.Server
	fake  *fakeUnsplash
	clk   *clock
	store *session.Store
	pool  *pgxpool.Pool
	logs  *syncBuf
	// bodies collects every response (headers and body) for the key check.
	bodies *syncBuf
}

// setup serves coverapi behind the real session middleware over a fresh database; the client
// talks to the fake with the dummy key ("" = not configured).
func setup(t *testing.T, accessKey string) *fx {
	t.Helper()
	pool := dbtest.Pool(t)
	clk := &clock{t: time.Date(2026, 11, 18, 10, 20, 30, 0, time.UTC)}
	fake := newFake(t)
	logs := &syncBuf{}
	store := session.NewStore(pool, time.Now)
	mux := http.NewServeMux()
	coverapi.Register(mux, coverapi.Deps{
		Unsplash:     unsplash.New(unsplash.Config{AccessKey: accessKey, APIBase: fake.srv.URL, Now: clk.now}),
		Limits:       ratelimit.New(clk.now),
		PublicOrigin: origin,
		Log:          slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})),
		Now:          clk.now,
	})
	srv := httptest.NewServer(session.Middleware(store, false)(mux))
	t.Cleanup(srv.Close)
	f := &fx{t: t, srv: srv, fake: fake, clk: clk, store: store, pool: pool, logs: logs, bodies: &syncBuf{}}
	t.Cleanup(f.noLeaks)
	return f
}

// noLeaks: no response and no log line carries the key; logs carry no query string.
func (f *fx) noLeaks() {
	if s := f.bodies.String(); strings.Contains(s, key) {
		f.t.Errorf("a response contains the key:\n%s", s)
	}
	if s := f.logs.String(); strings.Contains(s, key) || strings.Contains(s, "ixid") || strings.Contains(s, "?") {
		f.t.Errorf("the log contains the key or a query string:\n%s", s)
	}
}

// newUser creates a user with a session and returns the session token.
func (f *fx) newUser() string {
	f.t.Helper()
	ctx := context.Background()
	u := uuid.New()
	if _, err := q.New(f.pool).CreateUser(ctx, q.CreateUserParams{ID: pgtype.UUID{Bytes: u, Valid: true}, Email: u.String() + "@example.com"}); err != nil {
		f.t.Fatal(err)
	}
	tok, err := f.store.Create(ctx, u)
	if err != nil {
		f.t.Fatal(err)
	}
	return tok
}

type resp struct {
	status int
	header http.Header
	body   string
}

func (f *fx) do(method, path, token, originHeader string, body any) resp {
	f.t.Helper()
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			f.t.Fatal(err)
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(context.Background(), method, f.srv.URL+path, rd)
	if err != nil {
		f.t.Fatal(err)
	}
	if bearer, ok := strings.CutPrefix(token, "Bearer "); ok {
		req.Header.Set("Authorization", "Bearer "+bearer)
	} else if token != "" {
		req.Header.Set("Cookie", session.CookieName+"="+token)
	}
	if originHeader != "" {
		req.Header.Set("Origin", originHeader)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		f.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	b, _ := io.ReadAll(res.Body)
	_, _ = fmt.Fprintf(f.bodies, "%v\n%s\n", res.Header, b)
	return resp{res.StatusCode, res.Header, string(b)}
}

func (f *fx) search(token, q, page string) resp {
	f.t.Helper()
	v := url.Values{}
	if q != "" {
		v.Set("q", q)
	}
	if page != "" {
		v.Set("page", page)
	}
	return f.do(http.MethodGet, "/api/covers/unsplash/search?"+v.Encode(), token, "", nil)
}

func (f *fx) use(token string, body any) resp {
	f.t.Helper()
	return f.do(http.MethodPost, "/api/covers/unsplash/use", token, origin, body)
}

func expect(t *testing.T, r resp, status int, code string) {
	t.Helper()
	if r.status != status {
		t.Fatalf("status %d, want %d (body %s)", r.status, status, r.body)
	}
	if code != "" && strings.TrimSpace(r.body) != `{"error":"`+code+`"}` {
		t.Fatalf("body %s, want error %q", r.body, code)
	}
	if r.header.Get("Cache-Control") != "no-store" && status != http.StatusUnauthorized {
		t.Fatalf("Cache-Control = %q", r.header.Get("Cache-Control"))
	}
}

type searchBody struct {
	Photos []struct {
		ID, Raw, Color, Alt string
		Width, Height       int
		AuthorName          string `json:"author_name"`
		AuthorUsername      string `json:"author_username"`
		DownloadLocation    string `json:"download_location"`
	} `json:"photos"`
	TotalPages int `json:"total_pages"`
}

func decodeSearch(t *testing.T, r resp) searchBody {
	t.Helper()
	var b searchBody
	if err := json.Unmarshal([]byte(r.body), &b); err != nil {
		t.Fatalf("body %s: %v", r.body, err)
	}
	return b
}

func TestRequiresSession(t *testing.T) {
	f := setup(t, key)
	expect(t, f.search("", "sea", "1"), http.StatusUnauthorized, "unauthenticated")
	expect(t, f.search("not-a-session", "sea", "1"), http.StatusUnauthorized, "unauthenticated")
	expect(t, f.use("", map[string]string{"photo_id": "good1", "download_location": f.fake.srv.URL + "/photos/good1/download"}),
		http.StatusUnauthorized, "unauthenticated")
	if s, d := f.fake.counts(); s+d != 0 {
		t.Fatalf("upstream calls: %d searches, %d downloads", s, d)
	}
}

func TestSearchProxiesAndCaches(t *testing.T) {
	f := setup(t, key)
	tok := f.newUser()

	r := f.search(tok, "sea", "1")
	expect(t, r, http.StatusOK, "")
	b := decodeSearch(t, r)
	if b.TotalPages != 10 || len(b.Photos) != 1 {
		t.Fatalf("body %s", r.body)
	}
	p := b.Photos[0]
	if p.ID != "good1" || p.Raw != "https://images.unsplash.com/photo-1?"+ixid || p.Color != "#c98a5a" ||
		p.Width != 6000 || p.Height != 4000 || p.Alt != "photo good1" || p.AuthorName != "Ana good1" ||
		p.AuthorUsername != "ana_good1" || p.DownloadLocation != f.fake.srv.URL+"/photos/good1/download?"+ixid {
		t.Fatalf("photo %+v", p)
	}
	if strings.Contains(r.body, "quote1") {
		t.Fatalf("the photo with a quote in its raw URL was not dropped: %s", r.body)
	}
	if ct := r.header.Get("Content-Type"); ct != "application/json" {
		t.Fatalf("Content-Type %q", ct)
	}

	// What reached Unsplash: the key, the version, the normalized query and the fixed parameters.
	f.fake.mu.Lock()
	up := f.fake.searches[0]
	f.fake.mu.Unlock()
	if up.Header.Get("Authorization") != "Client-ID "+key || up.Header.Get("Accept-Version") != "v1" {
		t.Fatalf("upstream headers %v", up.Header)
	}
	uq := up.URL.Query()
	if uq.Get("query") != "sea" || uq.Get("page") != "1" || uq.Get("per_page") != "30" ||
		uq.Get("orientation") != "landscape" || uq.Get("content_filter") != "high" {
		t.Fatalf("upstream query %v", uq)
	}

	// The same search, also as " Sea  " and without a page (= 1): answered from the cache.
	if r2 := f.search(tok, "sea", "1"); r2.body != r.body {
		t.Fatalf("cached body differs: %s", r2.body)
	}
	expect(t, f.search(tok, " Sea  ", ""), http.StatusOK, "")
	if s, _ := f.fake.counts(); s != 1 {
		t.Fatalf("%d upstream searches, want 1", s)
	}
	// Another page, another user: the cache is keyed by (query, page) only.
	expect(t, f.search(tok, "sea", "2"), http.StatusOK, "")
	expect(t, f.search(f.newUser(), "SEA", "2"), http.StatusOK, "")
	if s, _ := f.fake.counts(); s != 2 {
		t.Fatalf("%d upstream searches, want 2", s)
	}
	// Ten minutes later the entry is stale.
	f.clk.advance(10 * time.Minute)
	expect(t, f.search(tok, "sea", "1"), http.StatusOK, "")
	if s, _ := f.fake.counts(); s != 3 {
		t.Fatalf("%d upstream searches, want 3", s)
	}
}

// p50 is the median of ds (it sorts ds).
func p50(ds []time.Duration) time.Duration {
	sort.Slice(ds, func(i, j int) bool { return ds[i] < ds[j] })
	return ds[len(ds)/2]
}

// TestSearchBudget holds the server budget of spec 11.2: a search answered from the cache takes p50
// <= 5 ms, and the proxy adds <= 10 ms (p50) to Unsplash's own latency. The medians of a warmed-up
// run keep it steady on a loaded machine; the users rotate so that no one meets the per-user limit.
func TestSearchBudget(t *testing.T) {
	const (
		hits       = 200
		misses     = 60
		upstream   = 25 * time.Millisecond // the fake Unsplash's fixed latency
		hitBudget  = 5 * time.Millisecond
		overBudget = 10 * time.Millisecond
	)
	f := setup(t, key)
	users := make([]string, 10)
	for i := range users {
		users[i] = f.newUser()
	}

	// Cache hits: the entry is filled by the first request, five more warm the connections.
	for range 6 {
		expect(t, f.search(users[0], "sea", "1"), http.StatusOK, "")
	}
	hit := make([]time.Duration, hits)
	for i := range hit {
		start := time.Now()
		r := f.search(users[i%len(users)], "sea", "1")
		hit[i] = time.Since(start)
		expect(t, r, http.StatusOK, "")
	}
	if s, _ := f.fake.counts(); s != 1 {
		t.Fatalf("%d upstream searches while timing cache hits, want 1", s)
	}
	if got := p50(hit); got > hitBudget {
		t.Fatalf("cache-hit search p50 = %v, budget %v", got, hitBudget)
	} else {
		t.Logf("cache-hit search p50 = %v (budget %v)", got, hitBudget)
	}

	// Misses: every query is new, so each one pays Unsplash's latency. The baseline is the same
	// request made straight to the fake with the same client. Fresh users: the hits spent their buckets.
	missUsers := make([]string, 4)
	for i := range missUsers {
		missUsers[i] = f.newUser()
	}
	f.fake.set(func(x *fakeUnsplash) { x.delay = upstream })
	direct := func(q string) time.Duration {
		req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, f.fake.srv.URL+"/search/photos?query="+url.QueryEscape(q)+"&page=1&per_page=30", nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Client-ID "+key)
		start := time.Now()
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = io.Copy(io.Discard, res.Body)
		_ = res.Body.Close()
		return time.Since(start)
	}
	for i := range 5 { // warm the connection to the fake from both sides
		direct(fmt.Sprintf("warm-direct-%d", i))
		expect(t, f.search(missUsers[0], fmt.Sprintf("warm-proxy-%d", i), "1"), http.StatusOK, "")
	}
	base := make([]time.Duration, misses)
	proxied := make([]time.Duration, misses)
	for i := range misses {
		base[i] = direct(fmt.Sprintf("direct-%d", i))
		start := time.Now()
		r := f.search(missUsers[i%len(missUsers)], fmt.Sprintf("proxied-%d", i), "1")
		proxied[i] = time.Since(start)
		expect(t, r, http.StatusOK, "")
	}
	b, p := p50(base), p50(proxied)
	if b < upstream {
		t.Fatalf("the fake answers in %v, under its %v latency", b, upstream)
	}
	if p-b > overBudget {
		t.Fatalf("the proxy adds %v (p50 %v over Unsplash's %v), budget %v", p-b, p, b, overBudget)
	}
	t.Logf("the proxy adds %v: p50 %v over Unsplash's %v (budget %v)", p-b, p, b, overBudget)
}

func TestEmptyQueryIsEditorial(t *testing.T) {
	f := setup(t, key)
	tok := f.newUser()
	expect(t, f.search(tok, "", ""), http.StatusOK, "")
	expect(t, f.search(tok, "   ", "1"), http.StatusOK, "")
	expect(t, f.search(tok, "Nature", "1"), http.StatusOK, "")
	f.fake.mu.Lock()
	defer f.fake.mu.Unlock()
	if len(f.fake.searches) != 1 || f.fake.searches[0].URL.Query().Get("query") != "nature" {
		t.Fatalf("%d upstream searches", len(f.fake.searches))
	}
}

func TestSearchValidation(t *testing.T) {
	f := setup(t, key)
	tok := f.newUser()
	for _, page := range []string{"0", "4", "-1", "x"} {
		expect(t, f.search(tok, "sea", page), http.StatusBadRequest, "bad_page")
	}
	expect(t, f.search(tok, strings.Repeat("a", 101), "1"), http.StatusBadRequest, "bad_query")
	expect(t, f.search(tok, "sea\x00", "1"), http.StatusBadRequest, "bad_query")
	expect(t, f.search(tok, strings.Repeat("ж", 100), "1"), http.StatusOK, "")
	if s, _ := f.fake.counts(); s != 1 {
		t.Fatalf("%d upstream searches, want 1", s)
	}
}

func TestSearchPerUserLimit(t *testing.T) {
	f := setup(t, key)
	tok := f.newUser()
	for i := range 30 {
		expect(t, f.search(tok, fmt.Sprintf("q%d", i%3), "1"), http.StatusOK, "")
	}
	r := f.search(tok, "sea", "1")
	expect(t, r, http.StatusTooManyRequests, "rate_limited")
	if r.header.Get("Retry-After") != "2" { // 30 a minute: one token every 2 s
		t.Fatalf("Retry-After %q", r.header.Get("Retry-After"))
	}
	// Another user has a bucket of their own.
	expect(t, f.search(f.newUser(), "sea", "1"), http.StatusOK, "")
	f.clk.advance(2 * time.Second)
	expect(t, f.search(tok, "sea", "1"), http.StatusOK, "")
}

func TestSearchQuota(t *testing.T) {
	f := setup(t, key)
	tok := f.newUser()
	f.fake.set(func(u *fakeUnsplash) { u.searchStatus = http.StatusForbidden })
	r := f.search(tok, "sea", "1")
	expect(t, r, http.StatusServiceUnavailable, "unavailable")
	if r.header.Get("Retry-After") != "2370" { // 10:20:30 → 11:00:00 UTC
		t.Fatalf("Retry-After %q", r.header.Get("Retry-After"))
	}
	// Until the hour turns no request reaches Unsplash, and nothing is cached.
	f.fake.set(func(u *fakeUnsplash) { u.searchStatus = 0 })
	f.clk.advance(30 * time.Minute)
	r = f.search(tok, "lake", "1")
	expect(t, r, http.StatusServiceUnavailable, "unavailable")
	if r.header.Get("Retry-After") != "570" {
		t.Fatalf("Retry-After %q", r.header.Get("Retry-After"))
	}
	if s, _ := f.fake.counts(); s != 1 {
		t.Fatalf("%d upstream searches, want 1", s)
	}
	f.clk.advance(10 * time.Minute)
	expect(t, f.search(tok, "sea", "1"), http.StatusOK, "")
	if s, _ := f.fake.counts(); s != 2 {
		t.Fatalf("%d upstream searches, want 2", s)
	}
}

func TestSearchUpstreamFailure(t *testing.T) {
	f := setup(t, key)
	tok := f.newUser()
	f.fake.set(func(u *fakeUnsplash) { u.searchStatus = http.StatusInternalServerError })
	expect(t, f.search(tok, "sea", "1"), http.StatusBadGateway, "upstream")
	// A failure is not cached.
	f.fake.set(func(u *fakeUnsplash) { u.searchStatus = 0 })
	expect(t, f.search(tok, "sea", "1"), http.StatusOK, "")
	if s, _ := f.fake.counts(); s != 2 {
		t.Fatalf("%d upstream searches, want 2", s)
	}
}

func TestNotConfigured(t *testing.T) {
	f := setup(t, "")
	tok := f.newUser()
	expect(t, f.search(tok, "sea", "1"), http.StatusServiceUnavailable, "not_configured")
	r := f.use(tok, map[string]string{"photo_id": "good1", "download_location": f.fake.srv.URL + "/photos/good1/download?" + ixid})
	expect(t, r, http.StatusAccepted, "")
	time.Sleep(50 * time.Millisecond)
	if s, d := f.fake.counts(); s+d != 0 {
		t.Fatalf("upstream calls: %d searches, %d downloads", s, d)
	}
}

func TestUseTriggersTheDownload(t *testing.T) {
	f := setup(t, key)
	tok := f.newUser()
	loc := f.fake.srv.URL + "/photos/good1/download?" + ixid
	r := f.use(tok, map[string]string{"photo_id": "good1", "download_location": loc})
	expect(t, r, http.StatusAccepted, "")
	if r.body != "" {
		t.Fatalf("body %q", r.body)
	}
	select {
	case <-f.fake.downloading:
	case <-time.After(5 * time.Second):
		t.Fatal("no download call")
	}
	time.Sleep(50 * time.Millisecond)
	f.fake.mu.Lock()
	defer f.fake.mu.Unlock()
	if len(f.fake.downloads) != 1 {
		t.Fatalf("%d download calls, want 1", len(f.fake.downloads))
	}
	d := f.fake.downloads[0]
	if d.URL.Path != "/photos/good1/download" || d.URL.RawQuery != ixid {
		t.Fatalf("download %s?%s", d.URL.Path, d.URL.RawQuery)
	}
	if d.Header.Get("Authorization") != "Client-ID "+key || d.Header.Get("Accept-Version") != "v1" {
		t.Fatalf("download headers %v", d.Header)
	}
}

func TestUseOneInFlightPerUser(t *testing.T) {
	f := setup(t, key)
	tok := f.newUser()
	hold := make(chan struct{})
	var release sync.Once
	t.Cleanup(func() { release.Do(func() { close(hold) }) }) // a failed test must not leave the fake blocked
	f.fake.set(func(u *fakeUnsplash) { u.hold = hold })
	body := map[string]string{"photo_id": "good1", "download_location": f.fake.srv.URL + "/photos/good1/download?" + ixid}
	expect(t, f.use(tok, body), http.StatusAccepted, "")
	select {
	case <-f.fake.downloading:
	case <-time.After(5 * time.Second):
		t.Fatal("no download call")
	}
	// The first is in flight: a second from the same user is accepted and dropped.
	expect(t, f.use(tok, body), http.StatusAccepted, "")
	if !strings.Contains(f.logs.String(), "download trigger dropped") {
		t.Fatalf("the drop is not logged:\n%s", f.logs.String())
	}
	// Another user's trigger is not held back by it.
	expect(t, f.use(f.newUser(), body), http.StatusAccepted, "")
	select {
	case <-f.fake.downloading:
	case <-time.After(5 * time.Second):
		t.Fatal("the other user's download did not start")
	}
	release.Do(func() { close(hold) })
	time.Sleep(100 * time.Millisecond)
	if _, d := f.fake.counts(); d != 2 {
		t.Fatalf("%d download calls, want 2", d)
	}
	// Once it finished, the next one goes.
	f.fake.set(func(u *fakeUnsplash) { u.hold = nil })
	expect(t, f.use(tok, body), http.StatusAccepted, "")
	select {
	case <-f.fake.downloading:
	case <-time.After(5 * time.Second):
		t.Fatal("no download call after the first finished")
	}
}

func TestUseRefusesForgedLocations(t *testing.T) {
	f := setup(t, key)
	tok := f.newUser()
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("the forged location was called")
	}))
	defer other.Close()
	base := f.fake.srv.URL
	for _, loc := range []string{
		other.URL + "/photos/good1/download?" + ixid,
		base + "/photos/other/download",
		base + "/photos/good1/download#x",
		base + "/photos/good1/../../search/photos",
		strings.Replace(base, "http://", "http://user:pw@", 1) + "/photos/good1/download",
		"https://api.unsplash.com/photos/good1/download",
		"",
	} {
		expect(t, f.use(tok, map[string]string{"photo_id": "good1", "download_location": loc}), http.StatusBadRequest, "bad_location")
	}
	expect(t, f.use(tok, map[string]string{"photo_id": "a.b", "download_location": base + "/photos/a.b/download"}), http.StatusBadRequest, "bad_location")
	for _, body := range []any{
		map[string]string{"photo_id": "good1", "download_location": base + "/photos/good1/download", "extra": "x"},
		[]string{"good1"},
	} {
		expect(t, f.use(tok, body), http.StatusBadRequest, "invalid_request")
	}
	time.Sleep(50 * time.Millisecond)
	if _, d := f.fake.counts(); d != 0 {
		t.Fatalf("%d download calls", d)
	}
}

func TestUseChecksOrigin(t *testing.T) {
	f := setup(t, key)
	tok := f.newUser()
	body := map[string]string{"photo_id": "good1", "download_location": f.fake.srv.URL + "/photos/good1/download"}
	for _, o := range []string{"https://evil.example", "", "https://app.example.evil"} {
		expect(t, f.do(http.MethodPost, "/api/covers/unsplash/use", tok, o, body), http.StatusForbidden, "forbidden_origin")
	}
	time.Sleep(50 * time.Millisecond)
	if _, d := f.fake.counts(); d != 0 {
		t.Fatalf("%d download calls", d)
	}
}

// A bearer-authenticated request (a native client, ADR 0044) passes the Origin guard: a bearer is
// never sent ambiently. The request then fails on its body, past the guard.
func TestUseBearerSkipsOrigin(t *testing.T) {
	f := setup(t, key)
	tok := f.newUser()
	bad := map[string]string{"photo_id": "good1", "download_location": "https://evil.example/photos/good1/download"}
	for _, o := range []string{"", "https://evil.example"} {
		expect(t, f.do(http.MethodPost, "/api/covers/unsplash/use", "Bearer "+tok, o, bad), http.StatusBadRequest, "bad_location")
	}
	// The cookie is still checked as before.
	expect(t, f.do(http.MethodPost, "/api/covers/unsplash/use", tok, "", bad), http.StatusForbidden, "forbidden_origin")
	// A bad bearer is a 401 (the app's "session lost"), never a 403.
	for _, o := range []string{"", "https://evil.example"} {
		expect(t, f.do(http.MethodPost, "/api/covers/unsplash/use", "Bearer "+strings.Repeat("a", 43), o, bad), http.StatusUnauthorized, "unauthenticated")
	}
}

func TestUsePerUserLimit(t *testing.T) {
	f := setup(t, key)
	tok := f.newUser()
	bad := map[string]string{"photo_id": "good1", "download_location": "https://evil.example/photos/good1/download"}
	for range 60 {
		expect(t, f.use(tok, bad), http.StatusBadRequest, "bad_location")
	}
	r := f.use(tok, bad)
	expect(t, r, http.StatusTooManyRequests, "rate_limited")
	if r.header.Get("Retry-After") != "1" {
		t.Fatalf("Retry-After %q", r.header.Get("Retry-After"))
	}
}

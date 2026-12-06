//go:build integration

package weatherapi_test

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/api/weatherapi"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/metno"
	"todopia/server/internal/platform/places"
	"todopia/server/internal/platform/ratelimit"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

type syncBuf struct {
	mu sync.Mutex
	b  strings.Builder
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

var clock = time.Date(2026, 11, 30, 10, 20, 0, 0, time.UTC)

// fakeMet is an httptest MET: 48 hourly steps from 10:00 UTC; the point 12.34 / 56.78 answers 500.
func fakeMet(t *testing.T) (*httptest.Server, *int) {
	t.Helper()
	var mu sync.Mutex
	calls := new(int)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		*calls++
		mu.Unlock()
		if r.URL.Query().Get("lat") == "12.34" {
			http.Error(w, "boom", http.StatusInternalServerError)
			return
		}
		var ts []string
		for i := range 48 {
			at := clock.Truncate(time.Hour).Add(time.Duration(i) * time.Hour)
			ts = append(ts, fmt.Sprintf(`{"time":%q,"data":{"instant":{"details":{"air_temperature":%d.04}},"next_1_hours":{"summary":{"symbol_code":"rain"},"details":{"precipitation_amount":0.5}}}}`,
				at.Format(time.RFC3339), i%10))
		}
		w.Header().Set("Expires", clock.Add(4*time.Hour).UTC().Format(http.TimeFormat))
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"properties":{"timeseries":[`+strings.Join(ts, ",")+`]}}`)
	}))
	t.Cleanup(srv.Close)
	return srv, calls
}

type fx struct {
	t     *testing.T
	srv   *httptest.Server
	store *session.Store
	pool  *pgxpool.Pool
	logs  *syncBuf
	calls *int
	user  uuid.UUID
	tok   string
}

func setup(t *testing.T) *fx {
	t.Helper()
	pool := dbtest.Pool(t)
	met, calls := fakeMet(t)
	logs := &syncBuf{}
	log := slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	store := session.NewStore(pool, time.Now)
	now := func() time.Time { return clock }
	mux := http.NewServeMux()
	weatherapi.Register(mux, weatherapi.Deps{
		Metno:  metno.New(metno.Options{BaseURL: met.URL + "/weatherapi", UserAgent: "todopia/test https://todopia.app", Now: now, Log: log}),
		Places: sync.OnceValues(places.Load),
		Limits: ratelimit.New(now), Log: log, Now: now,
	})
	srv := httptest.NewServer(session.Middleware(store, false)(mux))
	t.Cleanup(srv.Close)
	f := &fx{t: t, srv: srv, store: store, pool: pool, logs: logs, calls: calls}
	u := uuid.New()
	if _, err := q.New(pool).CreateUser(context.Background(), q.CreateUserParams{ID: pgtype.UUID{Bytes: u, Valid: true}, Email: u.String() + "@example.com"}); err != nil {
		t.Fatal(err)
	}
	tok, err := store.Create(context.Background(), u)
	if err != nil {
		t.Fatal(err)
	}
	f.user, f.tok = u, tok
	// No log line carries a coordinate (the forecast's, even of a failed upstream call).
	t.Cleanup(func() {
		for _, c := range []string{"59.91", "10.75", "12.34", "56.78", "59.9134", "10.7522"} {
			if strings.Contains(logs.String(), c) {
				t.Errorf("a log line carries the coordinate %s:\n%s", c, logs.String())
			}
		}
	})
	return f
}

func (f *fx) get(path, token string) (int, http.Header, string) {
	f.t.Helper()
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, f.srv.URL+path, nil)
	if err != nil {
		f.t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Cookie", session.CookieName+"="+token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		f.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header, string(b)
}

const forecastPath = "/api/weather/forecast?lat=59.9134&lon=10.7522&tz=Europe/Oslo"

func TestRequiresSession(t *testing.T) {
	f := setup(t)
	for _, p := range []string{forecastPath, "/api/weather/places?q=oslo", "/api/weather/places/near?lat=59.9&lon=10.7"} {
		for _, tok := range []string{"", "not-a-session"} {
			if status, _, body := f.get(p, tok); status != http.StatusUnauthorized || !strings.Contains(body, "unauthenticated") {
				t.Fatalf("%s with %q: %d %s", p, tok, status, body)
			}
		}
	}
	if *f.calls != 0 {
		t.Fatalf("MET called %d times without a session", *f.calls)
	}
}

func TestForecastEndToEnd(t *testing.T) {
	f := setup(t)
	status, h, body := f.get(forecastPath, f.tok)
	if status != 200 {
		t.Fatalf("%d %s", status, body)
	}
	var out struct {
		Days  []struct{ Date, Sky string }
		Hours []struct{ T int64 }
	}
	if err := json.Unmarshal([]byte(body), &out); err != nil {
		t.Fatal(err)
	}
	if len(out.Hours) != 48 || len(out.Days) == 0 || out.Days[0].Date != "2026-11-30" || out.Days[0].Sky != "rain" {
		t.Fatalf("%s", body)
	}
	if h.Get("Cache-Control") != "private, max-age=14400" {
		t.Fatalf("Cache-Control = %q", h.Get("Cache-Control"))
	}
	var first struct{ Updated int64 }
	_ = json.Unmarshal([]byte(body), &first)
	if first.Updated != clock.Unix() {
		t.Fatalf("updated %d, want the fetch %d", first.Updated, clock.Unix())
	}
	// A second call, later, is served from the client's cache and keeps the first fetch's time.
	clock = clock.Add(time.Hour)
	t.Cleanup(func() { clock = clock.Add(-time.Hour) })
	_, _, again := f.get(forecastPath, f.tok)
	var second struct{ Updated int64 }
	_ = json.Unmarshal([]byte(again), &second)
	if *f.calls != 1 || second.Updated != first.Updated {
		t.Fatalf("MET called %d times, updated %d then %d", *f.calls, first.Updated, second.Updated)
	}
}

func TestUpstreamFailureIsBadGateway(t *testing.T) {
	f := setup(t)
	if status, _, body := f.get("/api/weather/forecast?lat=12.34&lon=56.78&tz=UTC", f.tok); status != http.StatusBadGateway || !strings.Contains(body, "upstream") {
		t.Fatalf("%d %s", status, body)
	}
}

func TestPlacesEndToEnd(t *testing.T) {
	f := setup(t)
	if status, _, body := f.get("/api/weather/places?q=oslo", f.tok); status != 200 || !strings.Contains(body, `"name":"Oslo"`) {
		t.Fatalf("%d %s", status, body)
	}
	if status, _, body := f.get("/api/weather/places/near?lat=59.92&lon=10.75", f.tok); status != 200 || !strings.Contains(body, `"name":"Oslo"`) {
		t.Fatalf("%d %s", status, body)
	}
}

func TestRateLimitIsPerUser(t *testing.T) {
	f := setup(t)
	for range 31 {
		f.get(forecastPath, f.tok)
	}
	u := uuid.New()
	if _, err := q.New(f.pool).CreateUser(context.Background(), q.CreateUserParams{ID: pgtype.UUID{Bytes: u, Valid: true}, Email: u.String() + "@example.com"}); err != nil {
		t.Fatal(err)
	}
	other, err := f.store.Create(context.Background(), u)
	if err != nil {
		t.Fatal(err)
	}
	if status, _, body := f.get(forecastPath, other); status != 200 {
		t.Fatalf("another user: %d %s", status, body)
	}
}

func TestForecastRateLimit(t *testing.T) {
	f := setup(t)
	for i := range 30 {
		if status, _, body := f.get(forecastPath, f.tok); status != 200 {
			t.Fatalf("request %d: %d %s", i+1, status, body)
		}
	}
	status, h, body := f.get(forecastPath, f.tok)
	if status != http.StatusTooManyRequests || !strings.Contains(body, "rate_limited") || h.Get("Retry-After") == "" || h.Get("Cache-Control") != "no-store" {
		t.Fatalf("31st: %d %v %s", status, h, body)
	}
	// Places have their own bucket.
	if status, _, _ := f.get("/api/weather/places?q=oslo", f.tok); status != 200 {
		t.Fatalf("places after forecast limit: %d", status)
	}
}

// TestForecastBudget: a warm forecast through the real session middleware answers in 5 ms at p50.
func TestForecastBudget(t *testing.T) {
	f := setup(t)
	f.get(forecastPath, f.tok) // warm the MET client's cache
	// 200 calls would trip the 30 a minute limit: each uses its own user.
	const n = 200
	toks := make([]string, n)
	for i := range toks {
		u := uuid.New()
		if _, err := q.New(f.pool).CreateUser(context.Background(), q.CreateUserParams{ID: pgtype.UUID{Bytes: u, Valid: true}, Email: u.String() + "@example.com"}); err != nil {
			t.Fatal(err)
		}
		tok, err := f.store.Create(context.Background(), u)
		if err != nil {
			t.Fatal(err)
		}
		toks[i] = tok
	}
	d := make([]time.Duration, n)
	for i, tok := range toks {
		start := time.Now()
		if status, _, body := f.get(forecastPath, tok); status != 200 {
			t.Fatalf("%d %s", status, body)
		}
		d[i] = time.Since(start)
	}
	sort.Slice(d, func(i, j int) bool { return d[i] < d[j] })
	if p50 := d[n/2]; p50 > 5*time.Millisecond {
		t.Fatalf("p50 = %v, budget 5ms", p50)
	}
}

package metno

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

var t0 = time.Date(2026, 11, 30, 9, 20, 0, 0, time.UTC)

// fake is a MET server: it counts requests, remembers the last one and answers with the
// compact sample, or with status when that is not 200.
type fake struct {
	mu       sync.Mutex
	body     []byte
	hits     int
	last     *http.Request
	status   int
	expires  time.Time
	retry    string
	modSince string
}

func newFake(t *testing.T) (*fake, *httptest.Server) {
	t.Helper()
	body, err := os.ReadFile("testdata/compact.json")
	if err != nil {
		t.Fatal(err)
	}
	f := &fake{body: body, status: 200, expires: t0.Add(time.Hour)}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.hits++
		f.last = r.Clone(context.Background())
		f.modSince = r.Header.Get("If-Modified-Since")
		if f.retry != "" {
			w.Header().Set("Retry-After", f.retry)
		}
		w.Header().Set("Expires", f.expires.UTC().Format(http.TimeFormat))
		w.Header().Set("Last-Modified", t0.UTC().Format(http.TimeFormat))
		if f.status != 200 && f.status != 203 {
			w.WriteHeader(f.status)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(f.status)
		_, _ = w.Write(f.body)
	}))
	t.Cleanup(srv.Close)
	return f, srv
}

type clock struct{ now time.Time }

func (c *clock) Now() time.Time { return c.now }

func newClient(srv *httptest.Server, clk *clock, logs *bytes.Buffer) *Client {
	return New(Options{
		BaseURL: srv.URL + "/weatherapi", UserAgent: "todopia/test https://todopia.app",
		Now: clk.Now, Log: slog.New(slog.NewTextHandler(logs, nil)),
	})
}

func TestForecastParses(t *testing.T) {
	f, srv := newFake(t)
	var logs bytes.Buffer
	c := newClient(srv, &clock{t0}, &logs)
	got, err := c.Forecast(context.Background(), 59.9139, 10.7522)
	if err != nil {
		t.Fatal(err)
	}
	steps, exp := got.Steps, got.Expires
	if !got.Fetched.Equal(t0) {
		t.Errorf("fetched = %v, want %v", got.Fetched, t0)
	}
	// Five steps: the last one has no summary and is skipped.
	if len(steps) != 5 {
		t.Fatalf("steps = %d, want 5: %+v", len(steps), steps)
	}
	want := []Step{
		{At: time.Date(2026, 11, 30, 10, 0, 0, 0, time.UTC), TempC: -1.4, Sky: SkySnow, Day: true, PrecipMM: 0.3, Hours: 1},
		{At: time.Date(2026, 11, 30, 11, 0, 0, 0, time.UTC), TempC: -0.9, Sky: SkyCloudy, Day: true, PrecipMM: 0, Hours: 1},
		{At: time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC), TempC: 0.2, Sky: SkyPartlyCloudy, Day: true, PrecipMM: 0, Hours: 1},
		{At: time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC), TempC: -3, Sky: SkyClear, Day: false, PrecipMM: 0, Hours: 6},
		{At: time.Date(2026, 12, 1, 6, 0, 0, 0, time.UTC), TempC: -2.5, Sky: SkyRain, Day: true, PrecipMM: 2.4, Hours: 6},
	}
	for i, w := range want {
		if steps[i] != w {
			t.Errorf("step %d = %+v, want %+v", i, steps[i], w)
		}
	}
	if !exp.Equal(f.expires) {
		t.Errorf("expires = %v, want %v", exp, f.expires)
	}
}

func TestRequestShape(t *testing.T) {
	f, srv := newFake(t)
	c := newClient(srv, &clock{t0}, &bytes.Buffer{})
	if _, err := c.Forecast(context.Background(), 59.9139, 10.7522); err != nil {
		t.Fatal(err)
	}
	r := f.last
	if r.URL.Path != "/weatherapi/locationforecast/2.0/compact" {
		t.Errorf("path = %q", r.URL.Path)
	}
	if q := r.URL.Query(); q.Get("lat") != "59.91" || q.Get("lon") != "10.75" {
		t.Errorf("query = %q", r.URL.RawQuery)
	}
	if ua := r.Header.Get("User-Agent"); ua != "todopia/test https://todopia.app" {
		t.Errorf("User-Agent = %q", ua)
	}
	if r.Header.Get("If-Modified-Since") != "" {
		t.Error("a first request sent If-Modified-Since")
	}
}

func TestCacheAndMinimum(t *testing.T) {
	for _, c := range []struct {
		name     string
		lat, lon float64
		min      time.Duration
	}{
		{"nordic", 59.91, 10.75, 30 * time.Minute},
		{"elsewhere", 40.71, -74.01, 3 * time.Hour},
	} {
		t.Run(c.name, func(t *testing.T) {
			f, srv := newFake(t)
			clk := &clock{t0}
			cl := newClient(srv, clk, &bytes.Buffer{})
			ctx := context.Background()
			f.expires = t0.Add(time.Minute) // MET says one minute; the minimum must win.
			if _, err := cl.Forecast(ctx, c.lat, c.lon); err != nil {
				t.Fatal(err)
			}
			clk.now = t0.Add(30 * time.Second) // before Expires
			if _, err := cl.Forecast(ctx, c.lat, c.lon); err != nil || f.hits != 1 {
				t.Fatalf("before Expires: hits = %d, err = %v", f.hits, err)
			}
			clk.now = t0.Add(c.min - time.Second) // after Expires, before the minimum
			if _, err := cl.Forecast(ctx, c.lat, c.lon); err != nil || f.hits != 1 {
				t.Fatalf("before the minimum: hits = %d, err = %v", f.hits, err)
			}
			clk.now = t0.Add(c.min) // the minimum passed: ask again, conditionally
			f.status, f.expires = http.StatusNotModified, t0.Add(c.min+5*time.Hour)
			got, err := cl.Forecast(ctx, c.lat, c.lon)
			steps, exp := got.Steps, got.Expires
			if err == nil && !got.Fetched.Equal(clk.now) {
				t.Errorf("a 304 did not renew fetched: %v, want %v", got.Fetched, clk.now)
			}
			if err != nil || f.hits != 2 {
				t.Fatalf("after the minimum: hits = %d, err = %v", f.hits, err)
			}
			if f.modSince != t0.UTC().Format(http.TimeFormat) {
				t.Errorf("If-Modified-Since = %q", f.modSince)
			}
			if len(steps) != 5 {
				t.Errorf("a 304 lost the steps: %d", len(steps))
			}
			if !exp.Equal(f.expires) {
				t.Errorf("a 304 did not move Expires: %v, want %v", exp, f.expires)
			}
			// And the refreshed entry is served from the cache again.
			clk.now = clk.now.Add(time.Minute)
			if _, err := cl.Forecast(ctx, c.lat, c.lon); err != nil || f.hits != 2 {
				t.Fatalf("after the 304: hits = %d, err = %v", f.hits, err)
			}
		})
	}
}

func TestPointsAreRoundedKeys(t *testing.T) {
	f, srv := newFake(t)
	cl := newClient(srv, &clock{t0}, &bytes.Buffer{})
	for _, p := range [][2]float64{{59.9139, 10.7522}, {59.914, 10.751}} {
		if _, err := cl.Forecast(context.Background(), p[0], p[1]); err != nil {
			t.Fatal(err)
		}
	}
	if f.hits != 1 {
		t.Errorf("hits = %d, want 1: one rounded point", f.hits)
	}
}

func TestLRUEvicts(t *testing.T) {
	f, srv := newFake(t)
	cl := newClient(srv, &clock{t0}, &bytes.Buffer{})
	cl.cache.max = 2
	ctx := context.Background()
	for _, lat := range []float64{10, 11, 12} { // 10 is evicted by 12
		if _, err := cl.Forecast(ctx, lat, 0); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := cl.Forecast(ctx, 12, 0); err != nil || f.hits != 3 {
		t.Fatalf("a held point asked again: hits = %d", f.hits)
	}
	if _, err := cl.Forecast(ctx, 10, 0); err != nil || f.hits != 4 {
		t.Fatalf("an evicted point not asked again: hits = %d", f.hits)
	}
}

func TestTooManyRequests(t *testing.T) {
	f, srv := newFake(t)
	var logs bytes.Buffer
	cl := newClient(srv, &clock{t0}, &logs)
	f.status, f.retry = http.StatusTooManyRequests, "120"
	_, err := cl.Forecast(context.Background(), 59.91, 10.75)
	if !errors.Is(err, ErrUnavailable) || errors.Is(err, ErrUpstream) {
		t.Fatalf("err = %v, want ErrUnavailable", err)
	}
	var re *RetryError
	if !errors.As(err, &re) || re.RetryAfter != 2*time.Minute {
		t.Fatalf("RetryError = %+v", re)
	}
	if !strings.Contains(logs.String(), "level=WARN") {
		t.Errorf("429 not logged at Warn: %q", logs.String())
	}
}

func TestFailuresAreRemembered(t *testing.T) {
	f, srv := newFake(t)
	clk := &clock{t0}
	cl := newClient(srv, clk, &bytes.Buffer{})
	ctx := context.Background()

	f.status, f.retry = http.StatusTooManyRequests, "120"
	if _, err := cl.Forecast(ctx, 59.91, 10.75); !errors.Is(err, ErrUnavailable) {
		t.Fatal(err)
	}
	f.status = 200
	clk.now = t0.Add(time.Minute)
	_, err := cl.Forecast(ctx, 59.91, 10.75)
	var re *RetryError
	if !errors.As(err, &re) || re.RetryAfter != time.Minute || f.hits != 1 {
		t.Fatalf("inside Retry-After: err = %v, hits = %d", err, f.hits)
	}
	clk.now = t0.Add(2 * time.Minute)
	if _, err := cl.Forecast(ctx, 59.91, 10.75); err != nil || f.hits != 2 {
		t.Fatalf("after Retry-After: err = %v, hits = %d", err, f.hits)
	}

	// A 429 without Retry-After waits 60 s; a 5xx too, for its own point only.
	f.status, f.retry = http.StatusTooManyRequests, ""
	_, _ = cl.Forecast(ctx, 1, 1)
	f.status = http.StatusInternalServerError
	_, _ = cl.Forecast(ctx, 2, 2)
	f.status = 200
	hits := f.hits
	clk.now = clk.now.Add(59 * time.Second)
	for _, lat := range []float64{1, 2} {
		if _, err := cl.Forecast(ctx, lat, lat); err == nil {
			t.Errorf("point %v asked again inside the back-off", lat)
		}
	}
	if f.hits != hits {
		t.Errorf("hits = %d, want %d", f.hits, hits)
	}
	if _, err := cl.Forecast(ctx, 3, 3); err != nil {
		t.Errorf("another point is held back: %v", err)
	}
	clk.now = clk.now.Add(2 * time.Second)
	for _, lat := range []float64{1, 2} {
		if _, err := cl.Forecast(ctx, lat, lat); err != nil {
			t.Errorf("point %v after the back-off: %v", lat, err)
		}
	}
}

func TestReturnedStepsAreACopy(t *testing.T) {
	_, srv := newFake(t)
	cl := newClient(srv, &clock{t0}, &bytes.Buffer{})
	a, err := cl.Forecast(context.Background(), 59.91, 10.75)
	if err != nil {
		t.Fatal(err)
	}
	a.Steps[0].TempC = 99
	b, _ := cl.Forecast(context.Background(), 59.91, 10.75) // from the cache
	if b.Steps[0].TempC == 99 {
		t.Fatal("mutating a returned slice changed the cache")
	}
}

func TestUpstreamError(t *testing.T) {
	f, srv := newFake(t)
	cl := newClient(srv, &clock{t0}, &bytes.Buffer{})
	f.status = http.StatusInternalServerError
	if _, err := cl.Forecast(context.Background(), 59.91, 10.75); !errors.Is(err, ErrUpstream) {
		t.Fatalf("err = %v, want ErrUpstream", err)
	}
}

func TestUnreachableAndBadBody(t *testing.T) {
	f, srv := newFake(t)
	cl := newClient(srv, &clock{t0}, &bytes.Buffer{})
	f.body = []byte("{not json")
	if _, err := cl.Forecast(context.Background(), 1, 2); !errors.Is(err, ErrUpstream) {
		t.Fatalf("bad body: %v", err)
	}
	srv.Close()
	_, err := cl.Forecast(context.Background(), 3, 4)
	if !errors.Is(err, ErrUpstream) {
		t.Fatalf("unreachable: %v", err)
	}
	if strings.Contains(err.Error(), "lat=") {
		t.Errorf("error carries the URL: %v", err)
	}
}

func TestDeprecatedAndNoCoordinatesInLogs(t *testing.T) {
	f, srv := newFake(t)
	var logs bytes.Buffer
	cl := newClient(srv, &clock{t0}, &logs)
	f.status = 203
	_, _ = cl.Forecast(context.Background(), 59.91, 10.75)
	f.status = 500
	_, _ = cl.Forecast(context.Background(), 59.91, 10.75)
	f.status, f.retry = 429, "5"
	_, _ = cl.Forecast(context.Background(), 59.91, 10.75)
	srv.Close()
	_, _ = cl.Forecast(context.Background(), 59.91, 10.75)
	out := logs.String()
	if !strings.Contains(out, "deprecated") {
		t.Errorf("203 not logged: %q", out)
	}
	for _, s := range []string{"59.91", "10.75", "lat", "lon"} {
		if strings.Contains(out, s) {
			t.Errorf("logs contain %q: %s", s, out)
		}
	}
}

func TestTimeoutIsBackedOff(t *testing.T) {
	var hits atomic.Int32
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	defer srv.Close()
	defer close(release)
	clk := &clock{t0}
	cl := New(Options{BaseURL: srv.URL, UserAgent: "x", Timeout: 50 * time.Millisecond, Now: clk.Now,
		Log: slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil))})
	ctx := context.Background()
	if _, err := cl.Forecast(ctx, 59.91, 10.75); !errors.Is(err, ErrUpstream) {
		t.Fatalf("err = %v, want ErrUpstream", err)
	}
	clk.now = t0.Add(30 * time.Second)
	if _, err := cl.Forecast(ctx, 59.91, 10.75); !errors.Is(err, ErrUpstream) || hits.Load() != 1 {
		t.Fatalf("inside the back-off: err = %v, hits = %d", err, hits.Load())
	}
	clk.now = t0.Add(61 * time.Second)
	_, _ = cl.Forecast(ctx, 59.91, 10.75)
	if hits.Load() != 2 {
		t.Fatalf("after the back-off: hits = %d, want 2", hits.Load())
	}
	// The caller's own cancellation is not MET's fault and is not remembered.
	cctx, cancel := context.WithCancel(ctx)
	cancel()
	clk.now = t0.Add(10 * time.Minute)
	_, _ = cl.Forecast(cctx, 1, 1)
	_, _ = cl.Forecast(ctx, 1, 1)
	if hits.Load() != 3 {
		t.Fatalf("a cancelled call was remembered: hits = %d, want 3", hits.Load())
	}
}

func TestCancelDuringBodyIsNotRemembered(t *testing.T) {
	var hits atomic.Int32
	started := make(chan struct{}, 1)
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if hits.Add(1) > 1 {
			_, _ = w.Write([]byte(`{}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(200)
		_, _ = w.Write([]byte(`{"properties":`))
		w.(http.Flusher).Flush()
		started <- struct{}{}
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	defer srv.Close()
	defer close(release)
	clk := &clock{t0}
	cl := New(Options{BaseURL: srv.URL, UserAgent: "x", Now: clk.Now, Log: slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil))})
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		<-started
		time.Sleep(100 * time.Millisecond) // the headers reach the client: the cancel lands in the body read
		cancel()
	}()
	if _, err := cl.Forecast(ctx, 59.91, 10.75); !errors.Is(err, ErrUpstream) {
		t.Fatalf("err = %v, want ErrUpstream", err)
	}
	// The caller left mid-body: that is not MET's fault, so the point is not backed off.
	clk.now = t0.Add(time.Second)
	_, _ = cl.Forecast(context.Background(), 59.91, 10.75)
	if hits.Load() != 2 {
		t.Fatalf("a cancel during the body was remembered: hits = %d, want 2", hits.Load())
	}
}

func TestRetryAfterIsCapped(t *testing.T) {
	f, srv := newFake(t)
	clk := &clock{t0}
	cl := newClient(srv, clk, &bytes.Buffer{})
	f.status, f.retry = http.StatusTooManyRequests, "999999"
	_, err := cl.Forecast(context.Background(), 59.91, 10.75)
	var re *RetryError
	if !errors.As(err, &re) || re.RetryAfter != time.Hour {
		t.Fatalf("RetryError = %+v, want 1h", re)
	}
}

// hourlyBody is a MET answer of n hourly steps from start, the temperature of step i being base+i.
func hourlyBody(start time.Time, n int, base float64) []byte {
	var b strings.Builder
	b.WriteString(`{"properties":{"timeseries":[`)
	for i := range n {
		if i > 0 {
			b.WriteString(",")
		}
		fmt.Fprintf(&b, `{"time":%q,"data":{"instant":{"details":{"air_temperature":%g}},`+
			`"next_1_hours":{"summary":{"symbol_code":"clearsky_day"},"details":{"precipitation_amount":0}}}}`,
			start.Add(time.Duration(i)*time.Hour).UTC().Format(time.RFC3339), base+float64(i))
	}
	b.WriteString("]}}")
	return []byte(b.String())
}

// refresh moves the clock past the point's minimum and fetches again with body.
func refresh(t *testing.T, f *fake, cl *Client, clk *clock, body []byte) Forecast {
	t.Helper()
	f.mu.Lock()
	f.body = body
	f.expires = clk.now.Add(time.Hour)
	f.mu.Unlock()
	clk.now = clk.now.Add(4 * time.Hour)
	got, err := cl.Forecast(context.Background(), 59.91, 10.75)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func TestRefreshCarriesEarlierSteps(t *testing.T) {
	f, srv := newFake(t)
	clk := &clock{t0}
	cl := newClient(srv, clk, &bytes.Buffer{})
	start := time.Date(2026, 11, 30, 10, 0, 0, 0, time.UTC)
	f.body = hourlyBody(start, 6, 0)
	if _, err := cl.Forecast(context.Background(), 59.91, 10.75); err != nil {
		t.Fatal(err)
	}
	// The next answer starts 3 h later and overlaps the old one: the 3 earlier steps are kept.
	got := refresh(t, f, cl, clk, hourlyBody(start.Add(3*time.Hour), 4, 100))
	if len(got.Steps) != 7 || !got.Steps[0].At.Equal(start) || got.Steps[2].TempC != 2 || got.Steps[3].TempC != 100 {
		t.Fatalf("steps = %+v", got.Steps)
	}
	// They survive a further refresh.
	got = refresh(t, f, cl, clk, hourlyBody(start.Add(5*time.Hour), 2, 200))
	if len(got.Steps) != 7 || !got.Steps[0].At.Equal(start) || got.Steps[4].TempC != 101 || got.Steps[5].TempC != 200 {
		t.Fatalf("after a further refresh: %+v", got.Steps)
	}
	// A returned slice is a copy.
	got.Steps[0].TempC = 99
	again, _ := cl.Forecast(context.Background(), 59.91, 10.75)
	if again.Steps[0].TempC == 99 {
		t.Fatal("mutating a returned slice changed the cache")
	}
}

func TestCarryDropsStepsOlderThanADay(t *testing.T) {
	f, srv := newFake(t)
	clk := &clock{t0}
	cl := newClient(srv, clk, &bytes.Buffer{})
	start := time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC)
	f.body = hourlyBody(start, 4, 0)
	if _, err := cl.Forecast(context.Background(), 59.91, 10.75); err != nil {
		t.Fatal(err)
	}
	// The new first step is 30 h after the old first: only steps within 24 h before it are kept (none here:
	// the old ones end at 03:00, the window opens at 06:00).
	got := refresh(t, f, cl, clk, hourlyBody(start.Add(30*time.Hour), 2, 50))
	if len(got.Steps) != 2 {
		t.Fatalf("steps = %+v", got.Steps)
	}
	// 24 h exactly is kept: a series of 30 steps, then one starting 24 h after its first step.
	f2, srv2 := newFake(t)
	clk2 := &clock{t0}
	cl2 := newClient(srv2, clk2, &bytes.Buffer{})
	f2.body = hourlyBody(start, 30, 0)
	if _, err := cl2.Forecast(context.Background(), 59.91, 10.75); err != nil {
		t.Fatal(err)
	}
	got = refresh(t, f2, cl2, clk2, hourlyBody(start.Add(26*time.Hour), 2, 50))
	if len(got.Steps) != 2+24 || !got.Steps[0].At.Equal(start.Add(2*time.Hour)) {
		t.Fatalf("a 24 h window: %d steps, first %v", len(got.Steps), got.Steps[0].At)
	}
}

// MET asks for the app and a contact: the product token stays todopia/<version>, the contact is
// the instance's own public origin (production's string is unchanged).
func TestUserAgent(t *testing.T) {
	for origin, want := range map[string]string{
		"https://todopia.app":   "todopia/v1.2.3 https://todopia.app",
		"https://todopia.app/":  "todopia/v1.2.3 https://todopia.app",
		"https://notes.example": "todopia/v1.2.3 https://notes.example",
		"http://localhost:8080": "todopia/v1.2.3 http://localhost:8080",
	} {
		if got := UserAgent("v1.2.3", origin); got != want {
			t.Errorf("UserAgent(%q) = %q, want %q", origin, got, want)
		}
	}
}

package unsplash

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const key = "test-key"

// fake is an httptest Unsplash: handler answers every request, calls counts them and reqs
// keeps them. No test reaches the real API.
type fake struct {
	srv   *httptest.Server
	calls atomic.Int32
	mu    sync.Mutex
	reqs  []*http.Request
}

func newFake(t *testing.T, handler http.HandlerFunc) *fake {
	t.Helper()
	f := &fake{}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.calls.Add(1)
		f.mu.Lock()
		f.reqs = append(f.reqs, r.Clone(context.Background()))
		f.mu.Unlock()
		handler(w, r)
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fake) last(t *testing.T) *http.Request {
	t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.reqs) == 0 {
		t.Fatal("no upstream request")
	}
	return f.reqs[len(f.reqs)-1]
}

// recorded serves testdata/search.json with its API origin rewritten to the fake's.
func recorded(t *testing.T) http.HandlerFunc {
	t.Helper()
	b, err := os.ReadFile("testdata/search.json")
	if err != nil {
		t.Fatal(err)
	}
	return func(w http.ResponseWriter, r *http.Request) {
		base := "http://" + r.Host
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(strings.ReplaceAll(string(b), "https://api.unsplash.com", base)))
	}
}

func client(f *fake, now func() time.Time) *Client {
	return New(Config{AccessKey: key, APIBase: f.srv.URL, Now: now})
}

func TestSearchMapsRecordedResponse(t *testing.T) {
	f := newFake(t, recorded(t))
	page, err := client(f, nil).Search(context.Background(), "sea lake", 2)
	if err != nil {
		t.Fatal(err)
	}
	r := f.last(t)
	if r.Method != http.MethodGet || r.URL.Path != "/search/photos" {
		t.Fatalf("request %s %s", r.Method, r.URL.Path)
	}
	if got := r.Header.Get("Authorization"); got != "Client-ID "+key {
		t.Fatalf("Authorization = %q", got)
	}
	if got := r.Header.Get("Accept-Version"); got != "v1" {
		t.Fatalf("Accept-Version = %q", got)
	}
	want := map[string]string{
		"query": "sea lake", "page": "2", "per_page": "30", "orientation": "landscape", "content_filter": "high",
	}
	q := r.URL.Query()
	if len(q) != len(want) {
		t.Fatalf("query = %v", q)
	}
	for k, v := range want {
		if q.Get(k) != v {
			t.Fatalf("query %s = %q, want %q", k, q.Get(k), v)
		}
	}

	base := f.srv.URL
	wantPhotos := []Photo{
		{
			ID:    "Dwu85P9SOIk",
			Raw:   "https://images.unsplash.com/photo-1417325384643-aac51acc9e5d?ixid=M3wxMjA3fDB8MXxzZWFyY2h8MXx8&ixlib=rb-4.0.3",
			Color: "#c98a5a", Alt: "a lake between mountains", AuthorName: "Ana María Ölz", AuthorUsername: "ana_m-1",
			DownloadLocation: base + "/photos/Dwu85P9SOIk/download?ixid=M3wxMjA3fDB8MXxzZWFyY2h8MXx8",
			Width:            6000, Height: 4000,
		},
		{
			ID:    "eOLpJytrbsQ",
			Raw:   "https://images.unsplash.com/photo-1506744038136-46273834b3fb?ixid=M3wxMjA3fDB8MXxzZWFyY2h8MXx8&ixlib=rb-4.0.3",
			Color: "#0C2640", Alt: "", AuthorName: "Bailey Zindel", AuthorUsername: "bailey",
			DownloadLocation: base + "/photos/eOLpJytrbsQ/download?ixid=M3wxMjA3fDB8MXxzZWFyY2h8MXx8",
			Width:            5000, Height: 3333,
		},
	}
	// The other six rows are dropped: plus.unsplash.com, an id with a dot, a username with an
	// @, a download location on another host, an http raw URL, a location of another photo.
	if !reflect.DeepEqual(page.Photos, wantPhotos) {
		t.Fatalf("photos =\n%+v\nwant\n%+v", page.Photos, wantPhotos)
	}
	if page.TotalPages != 334 {
		t.Fatalf("TotalPages = %d", page.TotalPages)
	}
}

func TestNotConfigured(t *testing.T) {
	f := newFake(t, recorded(t))
	c := New(Config{APIBase: f.srv.URL})
	if c.Configured() {
		t.Fatal("Configured without a key")
	}
	if _, err := c.Search(context.Background(), "sea", 1); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("Search: %v", err)
	}
	if err := c.Track(context.Background(), f.srv.URL+"/photos/abc/download"); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("Track: %v", err)
	}
	if n := f.calls.Load(); n != 0 {
		t.Fatalf("%d upstream calls", n)
	}
	if !New(Config{AccessKey: key}).Configured() {
		t.Fatal("a key and the default base: not configured")
	}
}

func TestCheckDownloadLocation(t *testing.T) {
	c := New(Config{AccessKey: key, APIBase: "https://api.unsplash.com/"})
	const id = "Dwu85P9SOIk"
	for _, tt := range []struct {
		name, id, loc string
		ok            bool
	}{
		{"matching id", id, "https://api.unsplash.com/photos/" + id + "/download?ixid=M3wx&x=1", true},
		{"no query", id, "https://api.unsplash.com/photos/" + id + "/download", true},
		{"other id", "other", "https://api.unsplash.com/photos/" + id + "/download", false},
		{"bad photo id", "a.b", "https://api.unsplash.com/photos/a.b/download", false},
		{"empty", id, "", false},
		{"other host", id, "https://evil.example/photos/" + id + "/download", false},
		{"look-alike host", id, "https://api.unsplash.com.evil.example/photos/" + id + "/download", false},
		{"other port", id, "https://api.unsplash.com:8443/photos/" + id + "/download", false},
		{"explicit default port", id, "https://api.unsplash.com:443/photos/" + id + "/download", false},
		{"http on an https base", id, "http://api.unsplash.com/photos/" + id + "/download", false},
		{"userinfo", id, "https://user:pw@api.unsplash.com/photos/" + id + "/download", false},
		{"user only", id, "https://user@api.unsplash.com/photos/" + id + "/download", false},
		{"fragment", id, "https://api.unsplash.com/photos/" + id + "/download#x", false},
		{"empty fragment", id, "https://api.unsplash.com/photos/" + id + "/download#", false},
		{"traversal", id, "https://api.unsplash.com/photos/" + id + "/../../me/download", false},
		{"traversal after", id, "https://api.unsplash.com/photos/" + id + "/download/../../me", false},
		{"escaped slash", id, "https://api.unsplash.com/photos/" + id + "%2F..%2Fme/download", false},
		{"escaped dots", id, "https://api.unsplash.com/photos/%2e%2e/download", false},
		{"other path", id, "https://api.unsplash.com/photos/" + id, false},
		{"trailing slash", id, "https://api.unsplash.com/photos/" + id + "/download/", false},
		{"relative", id, "//api.unsplash.com/photos/" + id + "/download", false},
		{"opaque", id, "https:api.unsplash.com/photos/" + id + "/download", false},
		{"too long", id, "https://api.unsplash.com/photos/" + id + "/download?x=" + strings.Repeat("a", 2048), false},
	} {
		err := c.CheckDownloadLocation(tt.id, tt.loc)
		if (err == nil) != tt.ok {
			t.Errorf("%s: ok = %v, err = %v", tt.name, tt.ok, err)
		}
	}
	// A test base on a port: scheme, host and port must all match.
	tc := New(Config{AccessKey: key, APIBase: "http://127.0.0.1:4010"})
	if err := tc.CheckDownloadLocation(id, "http://127.0.0.1:4010/photos/"+id+"/download?ixid=x"); err != nil {
		t.Fatalf("test base: %v", err)
	}
	for _, loc := range []string{
		"http://127.0.0.1:4011/photos/" + id + "/download",
		"https://127.0.0.1:4010/photos/" + id + "/download",
		"http://127.0.0.1/photos/" + id + "/download",
		"https://api.unsplash.com/photos/" + id + "/download",
	} {
		if tc.CheckDownloadLocation(id, loc) == nil {
			t.Errorf("test base accepted %s", loc)
		}
	}
}

// clock is a settable fake clock.
type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *clock) set(t time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = t
}

func TestQuotaUntilTheNextHour(t *testing.T) {
	for _, status := range []int{http.StatusForbidden, http.StatusTooManyRequests} {
		var out atomic.Bool
		ok := recorded(t)
		f := newFake(t, func(w http.ResponseWriter, r *http.Request) {
			if out.Load() {
				w.Header().Set("X-Ratelimit-Limit", "50")
				w.Header().Set("X-Ratelimit-Remaining", "0")
				http.Error(w, "Rate Limit Exceeded", status)
				return
			}
			ok(w, r)
		})
		clk := &clock{t: time.Date(2026, 11, 18, 10, 20, 30, 0, time.UTC)}
		c := client(f, clk.now)
		out.Store(true)

		_, err := c.Search(context.Background(), "sea", 1)
		var qe *QuotaError
		if !errors.As(err, &qe) || qe.RetryAfter != 39*time.Minute+30*time.Second {
			t.Fatalf("%d: err = %v (%+v)", status, err, qe)
		}
		// Until 11:00 UTC nothing reaches Unsplash, searches and triggers alike.
		out.Store(false)
		clk.set(time.Date(2026, 11, 18, 10, 59, 59, 0, time.UTC))
		if _, err := c.Search(context.Background(), "lake", 2); !errors.As(err, &qe) || qe.RetryAfter != time.Second {
			t.Fatalf("%d: second search: %v", status, err)
		}
		if err := c.Track(context.Background(), f.srv.URL+"/photos/abc/download"); !errors.As(err, &qe) {
			t.Fatalf("%d: track: %v", status, err)
		}
		if n := f.calls.Load(); n != 1 {
			t.Fatalf("%d: %d upstream calls, want 1", status, n)
		}
		clk.set(time.Date(2026, 11, 18, 11, 0, 0, 0, time.UTC))
		if _, err := c.Search(context.Background(), "sea", 1); err != nil {
			t.Fatalf("%d: after the hour: %v", status, err)
		}
		if n := f.calls.Load(); n != 2 {
			t.Fatalf("%d: %d upstream calls, want 2", status, n)
		}
	}
}

func TestQuotaZoneIsUTC(t *testing.T) {
	f := newFake(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-Ratelimit-Remaining", "0")
		w.WriteHeader(http.StatusForbidden)
	})
	// 10:20 in a zone 30 minutes off UTC is 09:50 UTC: the window turns at 10:00 UTC.
	zone := time.FixedZone("+0030", 30*60)
	clk := &clock{t: time.Date(2026, 11, 18, 10, 20, 0, 0, zone)}
	_, err := client(f, clk.now).Search(context.Background(), "sea", 1)
	var qe *QuotaError
	if !errors.As(err, &qe) || qe.RetryAfter != 10*time.Minute {
		t.Fatalf("err = %v (%+v)", err, qe)
	}
}

func TestUpstreamErrors(t *testing.T) {
	for name, h := range map[string]http.HandlerFunc{
		"500": func(w http.ResponseWriter, _ *http.Request) {
			http.Error(w, "boom "+key, http.StatusInternalServerError)
		},
		"503": func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusServiceUnavailable) },
		"401": func(w http.ResponseWriter, _ *http.Request) { http.Error(w, "OAuth error", http.StatusUnauthorized) },
		"403 with quota left": func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("X-Ratelimit-Remaining", "12")
			w.WriteHeader(http.StatusForbidden)
		},
		"undecodable": func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("{not json " + key)) },
		"redirect": func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, "http://127.0.0.1:1/elsewhere", http.StatusFound)
		},
	} {
		f := newFake(t, h)
		c := client(f, nil)
		_, err := c.Search(context.Background(), "secret-search-text", 1)
		if !errors.Is(err, ErrUpstream) {
			t.Fatalf("%s: err = %v", name, err)
		}
		if s := err.Error(); strings.Contains(s, key) || strings.Contains(s, "secret-search-text") || strings.Contains(s, f.srv.URL) {
			t.Fatalf("%s: the error leaks the key, the query or the URL: %s", name, s)
		}
		// Not the quota: the next call goes upstream again.
		_, _ = c.Search(context.Background(), "sea", 1)
		if n := f.calls.Load(); n != 2 {
			t.Fatalf("%s: %d upstream calls, want 2", name, n)
		}
	}

	// Unreachable: the transport error, without the URL.
	f := newFake(t, recorded(t))
	c := client(f, nil)
	f.srv.Close()
	_, err := c.Search(context.Background(), "secret-search-text", 1)
	if !errors.Is(err, ErrUpstream) || strings.Contains(err.Error(), "secret-search-text") {
		t.Fatalf("unreachable: %v", err)
	}
}

func TestTrack(t *testing.T) {
	f := newFake(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"url":"https://images.unsplash.com/photo-1?ixid=x"}`))
	})
	c := client(f, nil)
	loc := f.srv.URL + "/photos/Dwu85P9SOIk/download?ixid=M3wx%2Bab&ixlib=rb-4.0.3"
	if err := c.Track(context.Background(), loc); err != nil {
		t.Fatal(err)
	}
	r := f.last(t)
	if r.Method != http.MethodGet || r.URL.Path != "/photos/Dwu85P9SOIk/download" || r.URL.RawQuery != "ixid=M3wx%2Bab&ixlib=rb-4.0.3" {
		t.Fatalf("request %s %s?%s", r.Method, r.URL.Path, r.URL.RawQuery)
	}
	if r.Header.Get("Authorization") != "Client-ID "+key || r.Header.Get("Accept-Version") != "v1" {
		t.Fatalf("headers %v", r.Header)
	}

	// The key goes nowhere but the configured API.
	other := newFake(t, func(http.ResponseWriter, *http.Request) {})
	for _, bad := range []string{
		other.srv.URL + "/photos/Dwu85P9SOIk/download",
		f.srv.URL + "/me",
		f.srv.URL + "/photos/a.b/download",
	} {
		if err := c.Track(context.Background(), bad); err == nil {
			t.Fatalf("Track(%s) succeeded", bad)
		}
	}
	if other.calls.Load() != 0 || f.calls.Load() != 1 {
		t.Fatalf("calls: other %d, api %d", other.calls.Load(), f.calls.Load())
	}

	f500 := newFake(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadGateway) })
	if err := client(f500, nil).Track(context.Background(), f500.srv.URL+"/photos/abc/download?ixid=secret-ixid"); !errors.Is(err, ErrUpstream) ||
		strings.Contains(err.Error(), "secret-ixid") {
		t.Fatalf("track 502: %v", err)
	}
}

// TestKeyNeverPrinted: no fmt verb shows the key of a Config or a Client (a logged value would leak it).
func TestKeyNeverPrinted(t *testing.T) {
	const secret = "s3cr3t-unsplash-access-key"
	cfg := Config{AccessKey: secret, APIBase: "https://api.example"}
	cl := New(cfg)
	for name, v := range map[string]any{"Config": cfg, "*Config": &cfg, "*Client": cl} {
		for _, verb := range []string{"%v", "%+v", "%#v", "%s", "%q", "%x"} {
			got := fmt.Sprintf(verb, v)
			if strings.Contains(got, secret) || strings.Contains(got, fmt.Sprintf("%x", secret)) {
				t.Errorf("%s with %s shows the key: %s", name, verb, got)
			}
			if !strings.Contains(got, "AccessKey:set") {
				t.Errorf("%s with %s does not say a key is set: %s", name, verb, got)
			}
		}
	}
	if b, err := json.Marshal(cfg); err != nil || strings.Contains(string(b), secret) || !strings.Contains(string(b), `"AccessKey":"set"`) {
		t.Errorf("JSON of a Config: %s, %v", b, err)
	}
	if got := fmt.Sprint(New(Config{})); !strings.Contains(got, "AccessKey:unset") {
		t.Errorf("an empty client: %s", got)
	}
	if !cl.Configured() || cl.key != secret {
		t.Fatal("the redaction changed the key")
	}
}

func TestPhoto(t *testing.T) {
	const one = `{"id":"Dwu85P9SOIk","width":6000,"height":4000,"color":"#c98a5a","alt_description":"a lake",
		"urls":{"raw":"https://images.unsplash.com/photo-1?ixid=x"},"links":{"download_location":"%s/photos/Dwu85P9SOIk/download?ixid=x"},
		"user":{"name":"Ana","username":"ana"}}`
	f := newFake(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/photos/Dwu85P9SOIk" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		_, _ = w.Write([]byte(strings.Replace(one, "%s", "http://"+r.Host, 1)))
	})
	c := client(f, nil)
	p, err := c.Photo(context.Background(), "Dwu85P9SOIk")
	if err != nil || p.AuthorName != "Ana" || p.Raw != "https://images.unsplash.com/photo-1?ixid=x" || p.DownloadLocation == "" {
		t.Fatalf("Photo = %+v, %v", p, err)
	}
	if r := f.last(t); r.Header.Get("Authorization") != "Client-ID "+key {
		t.Fatalf("headers %v", r.Header)
	}
	if _, err := c.Photo(context.Background(), "gone"); !errors.Is(err, ErrNoPhoto) {
		t.Fatalf("a photo that is not there: %v", err)
	}
	n := f.calls.Load()
	if _, err := c.Photo(context.Background(), "../me"); !errors.Is(err, ErrNoPhoto) || f.calls.Load() != n {
		t.Fatalf("no id: %v, %d calls", err, f.calls.Load()-n)
	}
	f500 := newFake(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadGateway) })
	if _, err := client(f500, nil).Photo(context.Background(), "abc"); !errors.Is(err, ErrUpstream) || errors.Is(err, ErrNoPhoto) {
		t.Fatalf("a failure: %v", err)
	}
}

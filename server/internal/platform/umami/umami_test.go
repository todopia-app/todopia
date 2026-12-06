package umami

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

type got struct {
	body map[string]any
	ua   string
	ip   string
	path string
}

func recorder(t *testing.T) (*httptest.Server, func() []got) {
	t.Helper()
	var mu sync.Mutex
	var all []got
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var m map[string]any
		_ = json.NewDecoder(r.Body).Decode(&m)
		mu.Lock()
		all = append(all, got{m, r.Header.Get("User-Agent"), r.Header.Get(ClientIPHeader), r.URL.Path})
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(srv.Close)
	return srv, func() []got { mu.Lock(); defer mu.Unlock(); return append([]got(nil), all...) }
}

func quiet() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

func TestSendPostsUmamiShape(t *testing.T) {
	srv, events := recorder(t)
	s := New(Config{URL: srv.URL, WebsiteID: "w-1", Hostname: "todopia.app"}, quiet())
	s.Send(Event{Name: "signup", URL: "/app?utm_source=hn", Data: map[string]any{"channel": "hn"}, IP: "203.0.113.7", UserAgent: "Firefox"})
	s.Send(Event{URL: "/"})
	s.Close(2 * time.Second)

	all := events()
	if len(all) != 2 {
		t.Fatalf("got %d posts, want 2", len(all))
	}
	first := all[0]
	if first.path != "/api/send" || first.ua != "Firefox" || first.ip != "203.0.113.7" {
		t.Fatalf("first post: path %q, ua %q, ip %q", first.path, first.ua, first.ip)
	}
	if first.body["type"] != "event" {
		t.Fatalf("type = %v", first.body["type"])
	}
	p := first.body["payload"].(map[string]any)
	if p["website"] != "w-1" || p["hostname"] != "todopia.app" || p["url"] != "/app?utm_source=hn" || p["name"] != "signup" ||
		p["data"].(map[string]any)["channel"] != "hn" {
		t.Fatalf("payload = %v", p)
	}
	second := all[1]
	if second.ua != ServerUserAgent || second.ip != "" {
		t.Fatalf("server event: ua %q, ip %q", second.ua, second.ip)
	}
	if _, ok := second.body["payload"].(map[string]any)["name"]; ok {
		t.Fatal("a pageview carries a name")
	}
}

func TestSendNeverBlocksWhenUmamiHangs(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-release }))
	defer srv.Close()
	defer close(release)
	s := New(Config{URL: srv.URL, WebsiteID: "w", Timeout: 10 * time.Second}, quiet())
	start := time.Now()
	for range 2000 {
		s.Send(Event{Name: "x"})
	}
	if d := time.Since(start); d > 100*time.Millisecond {
		t.Fatalf("2 000 sends took %v with Umami hanging", d)
	}
	s.Close(10 * time.Millisecond)
}

func TestFullQueueDropsAndLogsOnce(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-release }))
	defer srv.Close()
	defer close(release)
	var buf bytes.Buffer
	var mu sync.Mutex
	log := slog.New(slog.NewTextHandler(&lockedWriter{w: &buf, mu: &mu}, nil))
	s := New(Config{URL: srv.URL, WebsiteID: "w", Queue: 2, Timeout: 10 * time.Second}, log)
	for range 50 {
		s.Send(Event{Name: "x"})
	}
	mu.Lock()
	n := strings.Count(buf.String(), "queue full")
	mu.Unlock()
	if n != 1 {
		t.Fatalf("logged %d queue-full lines, want 1:\n%s", n, buf.String())
	}
	s.Close(10 * time.Millisecond)
}

func TestCloseDrainsWithinTimeout(t *testing.T) {
	srv, events := recorder(t)
	s := New(Config{URL: srv.URL, WebsiteID: "w"}, quiet())
	for range 20 {
		s.Send(Event{Name: "x"})
	}
	s.Close(2 * time.Second)
	if n := len(events()); n != 20 {
		t.Fatalf("drained %d events, want 20", n)
	}
	s.Send(Event{Name: "after close"}) // must not panic
}

func TestNilSenderIsNoop(t *testing.T) {
	s := New(Config{}, quiet())
	if s != nil {
		t.Fatal("New with no URL is not nil")
	}
	s.Send(Event{Name: "x"})
	s.Close(time.Millisecond)
}

type lockedWriter struct {
	w  io.Writer
	mu *sync.Mutex
}

func (l *lockedWriter) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.w.Write(p)
}

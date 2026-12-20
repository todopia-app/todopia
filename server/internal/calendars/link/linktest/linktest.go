// Package linktest is a fake host of published calendars, for tests only.
package linktest

import (
	"crypto/tls"
	"crypto/x509"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"sync"
	"testing"
	"time"

	"todopia/server/internal/platform/safehttp"
)

// Server publishes one answer per path over https on the loopback.
type Server struct {
	srv *httptest.Server
	mu  sync.Mutex
	by  map[string]*answer
}

type answer struct {
	status  int
	body    string
	header  http.Header
	fetches int
	onFetch func()
}

// New starts a host; it stops with the test.
func New(t testing.TB) *Server {
	t.Helper()
	s := &Server{by: map[string]*answer{}}
	s.srv = httptest.NewTLSServer(http.HandlerFunc(s.serve))
	t.Cleanup(s.srv.Close)
	return s
}

// Client is the guarded client with the loopback allowed and the host's certificate trusted.
func (s *Server) Client() *http.Client {
	c := safehttp.Client(safehttp.Options{Timeout: 5 * time.Second, Redirects: 3, Allow: func(a netip.Addr) bool { return a.IsLoopback() }})
	pool := x509.NewCertPool()
	pool.AddCert(s.srv.Certificate())
	c.Transport.(*http.Transport).TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12, RootCAs: pool}
	return c
}

// URL is the address of path.
func (s *Server) URL(path string) string { return s.srv.URL + path }

// Publish puts a calendar of events (VEVENT blocks) at path, named name, and returns its address.
func (s *Server) Publish(path, name string, events ...string) string {
	return s.Serve(path, http.StatusOK, "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:"+name+"\r\n"+strings.Join(events, "")+"END:VCALENDAR\r\n", nil)
}

// Serve answers path with a status, a body and headers.
func (s *Server) Serve(path string, status int, body string, header http.Header) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	a, ok := s.by[path]
	if !ok {
		a = &answer{}
		s.by[path] = a
	}
	a.status, a.body, a.header = status, body, header
	return s.URL(path)
}

// OnFetch runs f during every fetch of path, before it is answered.
func (s *Server) OnFetch(path string, f func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.by[path].onFetch = f
}

// Fetches counts the requests of path.
func (s *Server) Fetches(path string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	if a, ok := s.by[path]; ok {
		return a.fetches
	}
	return 0
}

// Event is a VEVENT: its lines joined.
func Event(lines ...string) string {
	return "BEGIN:VEVENT\r\n" + strings.Join(lines, "\r\n") + "\r\nEND:VEVENT\r\n"
}

func (s *Server) serve(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	if a, ok := s.by[r.URL.Path]; ok && a.onFetch != nil {
		f := a.onFetch
		s.mu.Unlock()
		f()
		s.mu.Lock()
	}
	defer s.mu.Unlock()
	a, ok := s.by[r.URL.Path]
	if !ok {
		http.NotFound(w, r)
		return
	}
	a.fetches++
	for k, v := range a.header {
		w.Header()[k] = v
	}
	if tag := w.Header().Get("ETag"); tag != "" && r.Header.Get("If-None-Match") == tag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.WriteHeader(a.status)
	_, _ = w.Write([]byte(a.body))
}

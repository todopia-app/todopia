package site_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"todopia/server/internal/platform/site"
)

func tree(name string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(name)) })
}

func TestHandlerPicksTheSiteByHost(t *testing.T) {
	h := site.Handler([]site.Site{site.NewTodopia("https://todopia.app"), site.NewChill("https://chillplanner.com", "")},
		[]http.Handler{tree("todopia"), tree("chill")})
	for _, tc := range []struct {
		host, path string
		status     int
		body       string
	}{
		{"todopia.app", "/api/auth/me", 200, "todopia"},
		{"chillplanner.com", "/api/auth/me", 200, "chill"},
		{"ChillPlanner.com:443", "/", 200, "chill"},
		// Whole hosts only: nothing that merely contains or extends one, no other port, no address.
		{"chillplanner.com.evil.example", "/", 421, "misdirected request\n"},
		{"evil-chillplanner.com", "/", 421, "misdirected request\n"},
		{"www.chillplanner.com", "/", 421, "misdirected request\n"},
		{"chillplanner.com:8180", "/", 421, "misdirected request\n"},
		{"chillplanner.com.", "/", 421, "misdirected request\n"},
		{"127.0.0.1:8180", "/api/auth/me", 421, "misdirected request\n"},
		{"", "/mcp", 421, "misdirected request\n"},
		{"127.0.0.1:8180", "/healthz", 200, "todopia"},
	} {
		r := httptest.NewRequestWithContext(t.Context(), http.MethodGet, tc.path, nil)
		r.Host = tc.host
		// Headers a client or a careless proxy may send are not read.
		r.Header.Set("X-Forwarded-Host", "chillplanner.com")
		r.Header.Set("Forwarded", "host=chillplanner.com")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.status || w.Body.String() != tc.body {
			t.Errorf("%q %s = %d %q, want %d %q", tc.host, tc.path, w.Code, w.Body, tc.status, tc.body)
		}
	}
}

// One site is today's server: it answers whatever Host a proxy gives it.
func TestOneSiteAnswersEveryHost(t *testing.T) {
	h := site.Handler([]site.Site{site.NewTodopia("https://plan.example")}, []http.Handler{tree("todopia")})
	r := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/", nil)
	r.Host = "backend:8080"
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 200 || w.Body.String() != "todopia" {
		t.Fatalf("%d %q", w.Code, w.Body)
	}
}

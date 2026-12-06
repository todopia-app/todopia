package pushapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestRoutesNeedASession(t *testing.T) {
	mux := http.NewServeMux()
	Register(mux, Deps{PublicKey: "k", PublicOrigin: "https://app.example"})
	for _, tc := range []struct{ method, path string }{
		{"GET", "/api/push/key"}, {"PUT", "/api/push/subscription"}, {"DELETE", "/api/push/subscription"},
	} {
		req := httptest.NewRequestWithContext(t.Context(), tc.method, tc.path, nil)
		req.Header.Set("Origin", "https://app.example")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s %s = %d, want 401", tc.method, tc.path, rec.Code)
		}
	}
}

func TestDecode(t *testing.T) {
	for name, tc := range map[string]struct {
		body string
		ok   bool
	}{
		"object":        {`{"endpoint":"x"}`, true},
		"unknown field": {`{"endpoint":"x","extra":1}`, false},
		"trailing":      {`{"endpoint":"x"} {}`, false},
		"not json":      {`nope`, false},
		"empty":         {``, false},
		"over 4 KB":     {`{"endpoint":"` + strings.Repeat("a", 5<<10) + `"}`, false},
	} {
		var b struct {
			Endpoint string `json:"endpoint"`
		}
		rec := httptest.NewRecorder()
		got := decode(rec, httptest.NewRequestWithContext(t.Context(), "PUT", "/", strings.NewReader(tc.body)), &b)
		if got != tc.ok || (!got && (rec.Code != 400 || rec.Body.String() != `{"error":"invalid_request"}`+"\n")) {
			t.Errorf("%s: ok = %v, status %d, body %q", name, got, rec.Code, rec.Body.String())
		}
	}
}

func TestTooManyRoundsUp(t *testing.T) {
	for wait, want := range map[time.Duration]string{time.Millisecond: "1", 1500 * time.Millisecond: "2", 0: "1", 2 * time.Minute: "120"} {
		rec := httptest.NewRecorder()
		tooMany(rec, wait)
		if rec.Code != 429 || rec.Header().Get("Retry-After") != want {
			t.Errorf("%v: %d, Retry-After %q, want %s", wait, rec.Code, rec.Header().Get("Retry-After"), want)
		}
	}
}

package syncapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Every sync route answers Cache-Control: no-store, even when session.Require refuses the
// request before the handler runs (the 401 here), so no client cache keeps a sync answer.
func TestSyncResponsesAreNeverStored(t *testing.T) {
	mux := http.NewServeMux()
	Register(mux, Deps{})
	for _, route := range []string{
		"GET /sync/ws", "POST /sync/push", "GET /sync/pull", "GET /sync/bootstrap", "GET /sync/archive",
	} {
		method, path, _ := strings.Cut(route, " ")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), method, path+"?ws=00000000-0000-0000-0000-000000000000", nil))
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s: status %d, want 401", route, rec.Code)
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-store" {
			t.Errorf("%s: Cache-Control %q, want no-store", route, got)
		}
	}
}

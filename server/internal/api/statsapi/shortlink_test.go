package statsapi

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// GET /try/<code> and /lifetime/<code> answer a 302 to the tagged demo or pricing that nothing caches; no code or a
// malformed one opens the bare target, never a 404.
func TestShortLinkRedirects(t *testing.T) {
	mux := http.NewServeMux()
	Register(mux, Deps{Now: func() time.Time { return time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC) }})
	srv := httptest.NewServer(mux)
	defer srv.Close()
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

	for _, c := range []struct{ method, path, want string }{
		{"GET", "/try/li-1215", "/app/demo?utm_campaign=bip-2026-12&utm_content=li-1215&utm_medium=social&utm_source=linkedin&utm_term=try"},
		{"HEAD", "/lifetime/li-1215", "/?utm_campaign=bip-2026-12&utm_content=li-1215&utm_medium=social&utm_source=linkedin&utm_term=lifetime#pricing"},
		{"GET", "/try/x-launch/", "/app/demo?utm_campaign=wave1-2026-12&utm_content=x-launch&utm_medium=social&utm_source=x&utm_term=try"},
		{"GET", "/lifetime/yt-1210", "/?utm_campaign=bip-2026-12&utm_content=yt-1210&utm_medium=video&utm_source=youtube&utm_term=lifetime#pricing"},
		{"GET", "/go/ig-bio", "/?utm_campaign=bip-2026-12&utm_content=ig-bio&utm_medium=video&utm_source=instagram&utm_term=go"},
		{"GET", "/go", "/"},
		{"GET", "/go/", "/"},
		{"GET", "/try/li-1215/extra", "/app/demo"},
		{"GET", "/try/", "/app/demo"},
		{"GET", "/try", "/app/demo"},
		{"GET", "/lifetime", "/#pricing"},
		{"GET", "/lifetime/", "/#pricing"},
	} {
		req, _ := http.NewRequestWithContext(t.Context(), c.method, srv.URL+c.path, nil)
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusFound {
			t.Errorf("%s %s: status %d, want 302", c.method, c.path, resp.StatusCode)
		}
		if got := resp.Header.Get("Location"); got != c.want {
			t.Errorf("%s %s: Location %q, want %q", c.method, c.path, got, c.want)
		}
		if got := resp.Header.Get("Cache-Control"); got != "no-store" {
			t.Errorf("%s %s: Cache-Control %q, want no-store", c.method, c.path, got)
		}
	}
}

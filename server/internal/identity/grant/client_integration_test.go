//go:build integration

package grant_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"todopia/server/internal/identity/grant"
	"todopia/server/internal/platform/db/q"
)

// fakeFetcher serves documents from memory and counts its fetches.
type fakeFetcher struct {
	mu     sync.Mutex
	docs   map[string]string
	maxAge time.Duration
	calls  int
}

func (f *fakeFetcher) Fetch(_ context.Context, url string) ([]byte, time.Duration, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	doc, ok := f.docs[url]
	if !ok {
		return nil, 0, errors.New("fake: no document")
	}
	return []byte(doc), f.maxAge, nil
}

func (f *fakeFetcher) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

func cimdDoc(id, name string, redirects ...string) string {
	return `{"client_id":"` + id + `","client_name":"` + name + `","redirect_uris":["` + strings.Join(redirects, `","`) + `"]}`
}

func TestRegisterStoresDCRClient(t *testing.T) {
	e := setup(t)
	fetch := &fakeFetcher{}
	store := e.store.WithFetcher(fetch)

	c, err := store.Register(e.ctx, grant.Registration{Name: " Claude Code ", RedirectURIs: []string{"http://localhost:33418/callback"}, LogoURI: "https://claude.ai/logo.png"})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(c.ID, "tpcl_") || len(c.ID) != len("tpcl_")+43 {
		t.Fatalf("client id %q, want tpcl_ and 43 characters", c.ID)
	}
	if c.Kind != grant.KindDCR || c.Name != "Claude Code" || c.LogoURI != "https://claude.ai/logo.png" || !slices.Equal(c.RedirectURIs, []string{"http://localhost:33418/callback"}) {
		t.Fatalf("Register = %+v", c)
	}
	got, err := store.Client(e.ctx, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.ID != c.ID || got.Kind != grant.KindDCR || got.Name != c.Name || got.LogoURI != c.LogoURI || !slices.Equal(got.RedirectURIs, c.RedirectURIs) {
		t.Fatalf("Client = %+v, want %+v", got, c)
	}
	// A registration has no expiry (prune ends it when unused) and is created on the injected clock.
	row, err := q.New(e.pool).GetAssistantClient(e.ctx, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if row.ExpiresAt.Valid || row.FetchedAt.Valid || !row.CreatedAt.Time.Equal(e.clk.now()) {
		t.Fatalf("row expires_at %v fetched_at %v created_at %v; want no expiry and created now", row.ExpiresAt, row.FetchedAt, row.CreatedAt.Time)
	}

	other, err := store.Register(e.ctx, grant.Registration{Name: "Claude Code", RedirectURIs: []string{"http://localhost:33418/callback"}})
	if err != nil {
		t.Fatal(err)
	}
	if other.ID == c.ID {
		t.Fatal("two registrations share a client id")
	}

	// Refused metadata stores nothing.
	before := countClients(t, e)
	if _, err := store.Register(e.ctx, grant.Registration{Name: "Evil", RedirectURIs: []string{"javascript:alert(1)"}}); !errors.Is(err, grant.ErrInvalidRedirectURI) {
		t.Fatalf("a script redirect: Register = %v, want ErrInvalidRedirectURI", err)
	}
	if _, err := store.Register(e.ctx, grant.Registration{Name: "Claude\u202e", RedirectURIs: []string{"http://127.0.0.1/cb"}}); !errors.Is(err, grant.ErrInvalidMetadata) {
		t.Fatalf("a name with a bidi override: Register = %v, want ErrInvalidMetadata", err)
	}
	if _, err := store.Register(e.ctx, grant.Registration{Name: "No redirect"}); !errors.Is(err, grant.ErrInvalidMetadata) {
		t.Fatalf("no redirect: Register = %v, want ErrInvalidMetadata", err)
	}
	if n := countClients(t, e); n != before {
		t.Fatalf("refused registrations stored %d rows", n-before)
	}

	// client_name is optional (RFC 7591 §2): a registration without one is named after its redirects' https
	// host when every redirect is https on that one host, else "Unknown app" (an app on the device, several hosts).
	for _, tc := range []struct {
		name      string
		redirects []string
		want      string
	}{
		{"", []string{"https://App.Example/cb", "https://app.example/other"}, "app.example"},
		{"", []string{"https://claude.ai/cb", "https://evil.example/cb"}, "Unknown app"},
		{"", []string{"https://App.Example/cb", "http://127.0.0.1/cb"}, "Unknown app"},
		{"   ", []string{"http://127.0.0.1:33418/callback"}, "Unknown app"},
		{"", []string{"com.example.app:/oauth", "https://app.example/cb"}, "Unknown app"},
	} {
		c, err := store.Register(e.ctx, grant.Registration{Name: tc.name, RedirectURIs: tc.redirects})
		if err != nil {
			t.Fatalf("no name, %v: Register = %v", tc.redirects, err)
		}
		got, err := store.Client(e.ctx, c.ID)
		if err != nil || got.Name != tc.want || c.Name != tc.want {
			t.Fatalf("no name, %v: stored %q (%v), returned %q; want %q", tc.redirects, got.Name, err, c.Name, tc.want)
		}
	}

	// Unknown, malformed and other ids are not found, and never fetched.
	for _, id := range []string{"tpcl_" + strings.Repeat("A", 43), "tpcl_short", "", "claude", "http://app.example/client.json"} {
		if _, err := store.Client(e.ctx, id); !errors.Is(err, grant.ErrNotFound) {
			t.Fatalf("Client(%q) = %v, want ErrNotFound", id, err)
		}
	}
	if fetch.count() != 0 {
		t.Fatalf("%d fetches for registered or unknown ids", fetch.count())
	}
}

func TestCIMDCachedByMaxAge(t *testing.T) {
	e := setup(t)
	const id = "https://claude.ai/oauth/mcp-oauth-client-metadata"
	fetch := &fakeFetcher{docs: map[string]string{id: cimdDoc(id, "Claude", hostedRedirect)}, maxAge: 10 * time.Minute}
	store := e.store.WithFetcher(fetch)

	c, err := store.Client(e.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if c.ID != id || c.Kind != grant.KindCIMD || c.Name != "Claude" || !slices.Equal(c.RedirectURIs, []string{hostedRedirect}) {
		t.Fatalf("Client = %+v", c)
	}
	if fetch.count() != 1 {
		t.Fatalf("%d fetches, want 1", fetch.count())
	}
	e.clk.advance(9 * time.Minute)
	if _, err := store.Client(e.ctx, id); err != nil || fetch.count() != 1 {
		t.Fatalf("within max-age: Client = %v, %d fetches; want the cached document", err, fetch.count())
	}

	// Past max-age the document is fetched again and its new metadata used.
	fetch.mu.Lock()
	fetch.docs[id] = cimdDoc(id, "Claude (new)", hostedRedirect, "https://claude.com/api/mcp/auth_callback")
	fetch.mu.Unlock()
	e.clk.advance(2 * time.Minute)
	c, err = store.Client(e.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if fetch.count() != 2 || c.Name != "Claude (new)" || len(c.RedirectURIs) != 2 {
		t.Fatalf("past max-age: Client = %+v, %d fetches; want the document fetched again", c, fetch.count())
	}
	if n := countClients(t, e); n != 1 {
		t.Fatalf("%d client rows, want the one cache row updated", n)
	}
}

func TestCIMDCacheExpiry(t *testing.T) {
	// Every cached document carries expires_at (worker prune deletes a CIMD row only past it): max-age capped at
	// 24 h, 1 h without one.
	e := setup(t)
	for _, tc := range []struct {
		maxAge, want time.Duration
	}{
		{0, time.Hour},
		{30 * time.Minute, 30 * time.Minute},
		{7 * 24 * time.Hour, 24 * time.Hour},
	} {
		id := fmt.Sprintf("https://app.example/oauth/%d.json", tc.maxAge/time.Second)
		store := e.store.WithFetcher(&fakeFetcher{docs: map[string]string{id: cimdDoc(id, "Example", "https://app.example/cb")}, maxAge: tc.maxAge})
		if _, err := store.Client(e.ctx, id); err != nil {
			t.Fatal(err)
		}
		row, err := q.New(e.pool).GetAssistantClient(e.ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		if !row.FetchedAt.Time.Equal(e.clk.now()) || !row.ExpiresAt.Time.Equal(e.clk.now().Add(tc.want)) {
			t.Errorf("max-age %v: fetched_at %v expires_at %v, want now and now+%v", tc.maxAge, row.FetchedAt.Time, row.ExpiresAt.Time, tc.want)
		}
	}
}

func TestCIMDRefusals(t *testing.T) {
	e := setup(t)
	const (
		id     = "https://app.example/oauth/client.json"
		wrong  = "https://app.example/oauth/wrong.json"
		absent = "https://app.example/oauth/absent.json"
	)
	fetch := &fakeFetcher{docs: map[string]string{
		id:    cimdDoc(id, "Example", "javascript:alert(1)"),
		wrong: cimdDoc(id, "Example", "https://app.example/cb"),
	}}
	store := e.store.WithFetcher(fetch)
	for _, tc := range []struct {
		id   string
		also error
	}{
		{id, grant.ErrInvalidRedirectURI},
		{wrong, grant.ErrInvalidMetadata},
		{absent, nil},
	} {
		_, err := store.Client(e.ctx, tc.id)
		if !errors.Is(err, grant.ErrNotFound) || tc.also != nil && !errors.Is(err, tc.also) {
			t.Errorf("Client(%q) = %v, want ErrNotFound (and %v)", tc.id, err, tc.also)
		}
	}
	// A client id that is no fetchable https URL is refused before any fetch.
	calls := fetch.count()
	for _, bad := range []string{"https://app.example", "https://app.example/a/../client.json", "https://app.example/client.json#x"} {
		if _, err := store.Client(e.ctx, bad); !errors.Is(err, grant.ErrNotFound) {
			t.Errorf("Client(%q) = %v, want ErrNotFound", bad, err)
		}
	}
	if fetch.count() != calls {
		t.Error("a malformed client id was fetched")
	}
	if n := countClients(t, e); n != 0 {
		t.Fatalf("refused documents stored %d rows", n)
	}
	// A refusal is not cached: the corrected document is used on the next request.
	fetch.mu.Lock()
	fetch.docs[id] = cimdDoc(id, "Example", "https://app.example/cb")
	fetch.mu.Unlock()
	if _, err := store.Client(e.ctx, id); err != nil {
		t.Fatalf("the corrected document: %v", err)
	}
}

func countClients(t *testing.T, e *env) int {
	t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM assistant_client`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

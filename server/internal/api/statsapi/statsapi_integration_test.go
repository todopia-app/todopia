//go:build integration

package statsapi_test

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/api/router"
	"todopia/server/internal/api/statsapi"
	"todopia/server/internal/growth/funnel"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/platform/umami"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

type tracked struct {
	user *uuid.UUID
	e    umami.Event
}

type fakeTracker struct {
	mu  sync.Mutex
	got []tracked
}

func (f *fakeTracker) Track(_ context.Context, user *uuid.UUID, e umami.Event) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.got = append(f.got, tracked{user, e})
}

func (f *fakeTracker) all() []tracked {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]tracked(nil), f.got...)
}

type env struct {
	srv      *httptest.Server
	tracker  *fakeTracker
	sessions *session.Store
	pool     *pgxpool.Pool
}

func setup(t *testing.T) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	e := &env{tracker: &fakeTracker{}, sessions: session.NewStore(pool, time.Now), pool: pool}
	e.srv = httptest.NewServer(router.New(router.Deps{
		DB:       pool,
		Log:      slog.New(slog.NewTextHandler(io.Discard, nil)),
		Sessions: e.sessions,
		Stats:    &statsapi.Deps{Tracker: e.tracker, Limits: ratelimit.New(time.Now)},
	}))
	t.Cleanup(e.srv.Close)
	return e
}

func (e *env) post(t *testing.T, body string, cookie *http.Cookie) {
	t.Helper()
	e.postAs(t, "Mozilla/5.0 Firefox", body, cookie)
}

// postAs posts body with this User-Agent ("" sends none: Go's client would add its own).
func (e *env) postAs(t *testing.T, ua, body string, cookie *http.Cookie) {
	t.Helper()
	req, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, e.srv.URL+"/api/e", strings.NewReader(body))
	req.Header["User-Agent"] = []string{ua}
	if cookie != nil {
		req.AddCookie(cookie)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent || len(b) != 0 {
		t.Fatalf("answer %d %q, want 204 and no body", resp.StatusCode, b)
	}
}

func TestCollectorForwardsPageview(t *testing.T) {
	e := setup(t)
	e.post(t, `{"url":"/?utm_source=hn&utm_campaign=wave1","referrer":"https://news.ycombinator.com/item?id=42","screen":"1440x900","language":"en-US"}`, nil)
	got := e.tracker.all()
	if len(got) != 1 {
		t.Fatalf("tracked %d, want 1", len(got))
	}
	ev := got[0].e
	if ev.Name != "" || ev.URL != "/?utm_campaign=wave1&utm_source=hn" || ev.Referrer != "https://news.ycombinator.com/" ||
		ev.Screen != "1440x900" || ev.Language != "en-US" || ev.UserAgent != "Mozilla/5.0 Firefox" || ev.IP != "127.0.0.1" || got[0].user != nil {
		t.Fatalf("tracked %+v (user %v)", ev, got[0].user)
	}
}

func TestCollectorDropsRequestWithoutUserAgent(t *testing.T) {
	e := setup(t)
	e.postAs(t, "", `{"url":"/"}`, nil)
	e.postAs(t, "  ", `{"url":"/"}`, nil)
	if got := e.tracker.all(); len(got) != 0 {
		t.Fatalf("tracked %+v, want nothing from a request without a User-Agent", got)
	}
}

func TestCollectorDropsBotScreens(t *testing.T) {
	e := setup(t)
	for _, screen := range []string{"800x600", "2000x2000"} {
		e.post(t, `{"url":"/","screen":"`+screen+`"}`, nil)
		e.post(t, `{"url":"/app/demo","name":"demo","screen":"`+screen+`"}`, nil)
	}
	if got := e.tracker.all(); len(got) != 0 {
		t.Fatalf("tracked %+v, want nothing from a data centre's screen", got)
	}
	people := []string{"800x1280", "1600x1200", "1280x720", ""} // a tablet, old monitors, a browser that tells none
	for _, screen := range people {
		e.post(t, `{"url":"/","screen":"`+screen+`"}`, nil)
	}
	if got := e.tracker.all(); len(got) != len(people) {
		t.Fatalf("tracked %d of the people's %d visits: %+v", len(got), len(people), got)
	}
}

func TestCollectorDropsUnknownNamesAndQuery(t *testing.T) {
	e := setup(t)
	for _, b := range []string{
		`{"url":"/app/","name":"paid"}`,               // a server goal from a browser
		`{"url":"https://evil.example/"}`,             // not a path
		`{"url":"//evil.example/x"}`,                  // protocol-relative
		`{"url":"/` + strings.Repeat("a", 600) + `"}`, // too long
		`not json`,
	} {
		e.post(t, b, nil)
	}
	if got := e.tracker.all(); len(got) != 0 {
		t.Fatalf("tracked %+v, want nothing", got)
	}
	e.post(t, `{"url":"/app/signup?code=123456&email=a@b.c&utm_source=x","name":"demo","screen":"<script>","language":"x y"}`, nil)
	got := e.tracker.all()
	if len(got) != 1 || got[0].e.URL != "/app/signup?utm_source=x" || got[0].e.Name != "demo" || got[0].e.Screen != "" || got[0].e.Language != "" {
		t.Fatalf("tracked %+v", got)
	}
}

func TestCollectorPassesSignedInUser(t *testing.T) {
	e := setup(t)
	user := uuid.New()
	ctx := context.Background()
	if _, err := e.pool.Exec(ctx, `INSERT INTO app_user (id, email) VALUES ($1, 'ada@example.com')`, user); err != nil {
		t.Fatal(err)
	}
	token, err := e.sessions.Create(ctx, user)
	if err != nil {
		t.Fatal(err)
	}
	e.post(t, `{"url":"/app/"}`, session.Cookie(token, false))
	if got := e.tracker.all(); len(got) != 1 || got[0].user == nil || *got[0].user != user {
		t.Fatalf("tracked %+v, want user %s", got, user)
	}
}

func TestCollectorRateLimit(t *testing.T) {
	e := setup(t)
	for range 61 {
		e.post(t, `{"url":"/"}`, nil)
	}
	if n := len(e.tracker.all()); n != 60 {
		t.Fatalf("tracked %d of 61 in a minute, want 60", n)
	}
}

// With Umami off (a self-hosted server) cmd/server still mounts the collector over a Recorder
// without a sender: it answers 204 and sends nothing.
func TestCollectorOffAnswers204(t *testing.T) {
	pool := dbtest.Pool(t)
	quiet := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := httptest.NewServer(router.New(router.Deps{
		DB: pool, Log: quiet,
		Stats: &statsapi.Deps{Tracker: funnel.New(pool, nil, quiet, nil), Limits: ratelimit.New(time.Now)},
	}))
	defer srv.Close()
	req, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, srv.URL+"/api/e", strings.NewReader(`{"url":"/"}`))
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("status %d, want 204", resp.StatusCode)
	}
}

package google_test

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/calendars/google"
	"todopia/server/internal/calendars/google/googletest"
)

func client(f *googletest.Server) *google.Client {
	return &google.Client{HTTP: &http.Client{Timeout: 5 * time.Second}, APIBase: f.URL(), TokenURL: f.TokenURL(),
		RevokeURL: f.RevokeURL(), ClientID: "client-id", ClientSecret: "client-secret"}
}

func access(t *testing.T, f *googletest.Server, c *google.Client) string {
	t.Helper()
	f.IssueRefresh("rt-1")
	at, life, err := c.Token(context.Background(), "rt-1")
	if err != nil || at == "" || life < 50*time.Minute {
		t.Fatalf("token %q %v %v", at, life, err)
	}
	return at
}

func TestClientPaging(t *testing.T) {
	f := googletest.New(t)
	c := client(f)
	at := access(t, f, c)
	f.AddCalendar("primary", map[string]any{"summary": "Me", "primary": true})
	for i := range 7 {
		f.PutEvent("primary", map[string]any{"id": "e" + string(rune('a'+i)), "summary": "x",
			"start": map[string]any{"date": "2026-12-01"}, "end": map[string]any{"date": "2026-12-02"}})
	}
	f.PageLimit(3)
	p, err := c.Events(context.Background(), at, "primary", "UTC", false, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Items) != 7 || p.NextSyncToken == "" || p.NextPageToken != "" {
		t.Fatalf("items %d sync %q page %q", len(p.Items), p.NextSyncToken, p.NextPageToken)
	}
	var pages int
	for _, r := range f.Requests() {
		if strings.HasSuffix(r, "/events") {
			pages++
		}
	}
	if pages != 3 {
		t.Fatalf("pages = %d, want 3", pages)
	}
	// Incremental: only the change since the token.
	f.PutEvent("primary", map[string]any{"id": "ea", "summary": "moved", "start": map[string]any{"date": "2026-12-05"}, "end": map[string]any{"date": "2026-12-06"}})
	f.DeleteEvent("primary", "eb")
	p2, err := c.Events(context.Background(), at, "primary", "UTC", false, p.NextSyncToken)
	if err != nil || len(p2.Items) != 2 || p2.NextSyncToken == p.NextSyncToken {
		t.Fatalf("incremental = %+v, %v", p2, err)
	}
	l, err := c.CalendarList(context.Background(), at, "")
	if err != nil || len(l.Items) != 1 || !l.Items[0].Primary || l.NextSyncToken == "" {
		t.Fatalf("list = %+v, %v", l, err)
	}
}

func TestClientSyncTokenGone(t *testing.T) {
	f := googletest.New(t)
	c := client(f)
	at := access(t, f, c)
	f.AddCalendar("primary", nil)
	p, _ := c.Events(context.Background(), at, "primary", "UTC", false, "")
	f.ExpireSyncTokens("primary")
	if _, err := c.Events(context.Background(), at, "primary", "UTC", false, p.NextSyncToken); !errors.Is(err, google.ErrSyncTokenGone) {
		t.Fatalf("err = %v, want ErrSyncTokenGone", err)
	}
	l, _ := c.CalendarList(context.Background(), at, "")
	f.ExpireSyncTokens("")
	if _, err := c.CalendarList(context.Background(), at, l.NextSyncToken); !errors.Is(err, google.ErrSyncTokenGone) {
		t.Fatalf("list err = %v, want ErrSyncTokenGone", err)
	}
}

func TestClientInvalidGrant(t *testing.T) {
	f := googletest.New(t)
	c := client(f)
	at := access(t, f, c)
	f.RevokeGrant("rt-1")
	if _, _, err := c.Token(context.Background(), "rt-1"); !errors.Is(err, google.ErrInvalidGrant) {
		t.Fatalf("err = %v, want ErrInvalidGrant", err)
	}
	f.AddCalendar("primary", nil)
	if _, err := c.Events(context.Background(), at, "primary", "UTC", false, ""); !errors.Is(err, google.ErrUnauthorized) {
		t.Fatalf("a dead access token: err = %v, want ErrUnauthorized", err)
	}
}

func TestClientRateLimited(t *testing.T) {
	f := googletest.New(t)
	c := client(f)
	at := access(t, f, c)
	f.AddCalendar("primary", nil)
	f.Fail("/events", http.StatusForbidden, "rateLimitExceeded", 1)
	f.Fail("/calendarList", http.StatusTooManyRequests, "", 1)
	if _, err := c.Events(context.Background(), at, "primary", "UTC", false, ""); !errors.Is(err, google.ErrRateLimited) {
		t.Fatalf("403 rate limit: err = %v", err)
	}
	if _, err := c.CalendarList(context.Background(), at, ""); !errors.Is(err, google.ErrRateLimited) {
		t.Fatalf("429: err = %v", err)
	}
	f.Fail("/events", http.StatusForbidden, "forbidden", 1)
	if _, err := c.Events(context.Background(), at, "primary", "UTC", false, ""); !errors.Is(err, google.ErrNotFound) {
		t.Fatalf("403 forbidden: err = %v, want ErrNotFound", err)
	}
	if _, err := c.Events(context.Background(), at, "nobody", "UTC", false, ""); !errors.Is(err, google.ErrNotFound) {
		t.Fatalf("404: err = %v, want ErrNotFound", err)
	}
}

func TestClientUnavailable(t *testing.T) {
	f := googletest.New(t)
	c := client(f)
	at := access(t, f, c)
	f.AddCalendar("primary", nil)
	f.Fail("/events", http.StatusServiceUnavailable, "", 1)
	if _, err := c.Events(context.Background(), at, "primary", "UTC", false, ""); !errors.Is(err, google.ErrUnavailable) {
		t.Fatalf("503: err = %v", err)
	}
	f.Fail("/token", http.StatusInternalServerError, "", 1)
	if _, _, err := c.Token(context.Background(), "rt-1"); !errors.Is(err, google.ErrUnavailable) {
		t.Fatalf("token 500: err = %v", err)
	}
	dead := &google.Client{HTTP: &http.Client{Timeout: time.Second}, APIBase: "http://127.0.0.1:1", TokenURL: "http://127.0.0.1:1/token"}
	if _, err := dead.CalendarList(context.Background(), at, ""); !errors.Is(err, google.ErrUnavailable) {
		t.Fatalf("no server: err = %v", err)
	}
	if _, _, err := dead.Token(context.Background(), "rt-1"); !errors.Is(err, google.ErrUnavailable) {
		t.Fatalf("no token server: err = %v", err)
	}
}

func TestClientWatchStop(t *testing.T) {
	f := googletest.New(t)
	c := client(f)
	at := access(t, f, c)
	f.AddCalendar("me@x.com", nil)
	ch := google.Channel{ID: uuid.New(), Token: "secret", Address: "https://todopia.app/api/calendars/google/notify"}
	got, err := c.Watch(context.Background(), at, "me@x.com", ch)
	if err != nil || got.ResourceID == "" || time.Until(got.Expires) < 6*24*time.Hour {
		t.Fatalf("watch = %+v, %v", got, err)
	}
	gotList, err := c.WatchList(context.Background(), at, google.Channel{ID: uuid.New(), Token: "t2", Address: ch.Address})
	if err != nil || gotList.ResourceID == "" {
		t.Fatalf("watch list = %+v, %v", gotList, err)
	}
	w := f.Watches()
	if len(w) != 2 || w[0].Calendar != "me@x.com" || w[0].Token != "secret" || w[1].Calendar != "" {
		t.Fatalf("watches = %+v", w)
	}
	if err := c.Stop(context.Background(), at, got); err != nil {
		t.Fatal(err)
	}
	if s := f.Stopped(); len(s) != 1 || s[0].ID != ch.ID.String() || s[0].ResourceID != got.ResourceID {
		t.Fatalf("stopped = %+v", s)
	}
	f.Fail("/channels/stop", http.StatusNotFound, "notFound", 1)
	if err := c.Stop(context.Background(), at, got); err != nil {
		t.Fatalf("stopping a gone channel: %v", err)
	}
}

func TestClientRevoke(t *testing.T) {
	f := googletest.New(t)
	c := client(f)
	access(t, f, c)
	if err := c.Revoke(context.Background(), "rt-1"); err != nil {
		t.Fatal(err)
	}
	if r := f.Revoked(); len(r) != 1 || r[0] != "rt-1" {
		t.Fatalf("revoked = %v", r)
	}
	// Already revoked (Google answers invalid_token): done.
	if err := c.Revoke(context.Background(), "rt-1"); err != nil {
		t.Fatalf("revoking twice: %v", err)
	}
	f.Fail("/revoke", http.StatusBadGateway, "", 1)
	if err := c.Revoke(context.Background(), "rt-2"); !errors.Is(err, google.ErrUnavailable) {
		t.Fatalf("revoke 502: %v", err)
	}
}

func TestClientCountsCalls(t *testing.T) {
	f := googletest.New(t)
	c := client(f)
	at := access(t, f, c)
	f.AddCalendar("primary", nil)
	before := c.Calls()
	_, _ = c.CalendarList(context.Background(), at, "")
	_, _ = c.Events(context.Background(), at, "primary", "UTC", false, "")
	if c.Calls()-before != 2 {
		t.Fatalf("calls = %d, want 2", c.Calls()-before)
	}
}

func TestClientEscapesCalendarIDs(t *testing.T) {
	f := googletest.New(t)
	c := client(f)
	at := access(t, f, c)
	id := "team#holiday@group.v.calendar.google.com"
	f.AddCalendar(id, nil)
	f.PutEvent(id, map[string]any{"id": "h1", "start": map[string]any{"date": "2026-12-25"}, "end": map[string]any{"date": "2026-12-26"}})
	p, err := c.Events(context.Background(), at, id, "UTC", false, "")
	if err != nil || len(p.Items) != 1 {
		t.Fatalf("events of %q = %+v, %v", id, p, err)
	}
}

// A transport failure names the method and the endpoint, never the path: a calendar's id is a person's email address
// (final review Minor 5, the plan's "ids and counts only").
func TestClientErrorsNameNoCalendarID(t *testing.T) {
	dead := &google.Client{HTTP: &http.Client{Timeout: time.Second}, APIBase: "http://127.0.0.1:1", TokenURL: "http://127.0.0.1:1/token"}
	_, err := dead.Events(context.Background(), "at", "ada@example.com", "UTC", false, "")
	if !errors.Is(err, google.ErrUnavailable) || strings.Contains(err.Error(), "ada") || !strings.Contains(err.Error(), "events") {
		t.Fatalf("err = %v", err)
	}
}

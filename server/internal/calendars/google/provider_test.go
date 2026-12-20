package google_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/calendars/google"
	"todopia/server/internal/calendars/google/googletest"
	"todopia/server/internal/calendars/provider"
)

func opened(t *testing.T) (*googletest.Server, provider.Session, *time.Time) {
	t.Helper()
	f := googletest.New(t)
	f.IssueRefresh("rt-1")
	f.AddCalendar("primary", map[string]any{"summary": "Me", "primary": true})
	f.PutEvent("primary", map[string]any{"id": "a", "summary": "x", "start": map[string]any{"date": "2026-12-01"}, "end": map[string]any{"date": "2026-12-02"}})
	now := time.Now()
	p := &google.Provider{Client: client(f), Now: func() time.Time { return now }}
	return f, p.Open(uuid.New(), []byte("rt-1")), &now
}

func countOf(f *googletest.Server, suffix string) (n int) {
	for _, r := range f.Requests() {
		if strings.HasSuffix(r, suffix) {
			n++
		}
	}
	return n
}

// One access token serves every call until a minute before it expires.
func TestProviderKeepsTheAccessToken(t *testing.T) {
	f, s, now := opened(t)
	for range 2 {
		if cals, err := s.(provider.Lister).Calendars(context.Background()); err != nil || len(cals) != 1 {
			t.Fatalf("calendars %v %v", cals, err)
		}
	}
	if n := countOf(f, "/token"); n != 1 {
		t.Fatalf("token requests = %d, want 1", n)
	}
	*now = now.Add(2 * time.Hour)
	if _, err := s.Events(context.Background(), provider.EventsRequest{CalendarID: "primary"}); err != nil {
		t.Fatal(err)
	}
	if n := countOf(f, "/token"); n != 2 {
		t.Fatalf("token requests after expiry = %d, want 2", n)
	}
}

// A 401 is tried once more with a fresh token; a second one is the caller's.
func TestProviderRetriesOnceAfterUnauthorized(t *testing.T) {
	f, s, _ := opened(t)
	f.Fail("/events", 401, "authError", 1)
	if _, err := s.Events(context.Background(), provider.EventsRequest{CalendarID: "primary"}); err != nil {
		t.Fatalf("one 401: %v", err)
	}
	f.Fail("/events", 401, "authError", 2)
	if _, err := s.Events(context.Background(), provider.EventsRequest{CalendarID: "primary"}); !errors.Is(err, provider.ErrUnauthorized) {
		t.Fatalf("two 401s: %v", err)
	}
}

// A lost sync token reads the calendar whole, and says so.
func TestProviderReadsWholeWhenTheCursorIsGone(t *testing.T) {
	f, s, _ := opened(t)
	first, err := s.Events(context.Background(), provider.EventsRequest{CalendarID: "primary"})
	if err != nil || !first.Full || first.Cursor == "" {
		t.Fatalf("first %+v %v", first, err)
	}
	next, err := s.Events(context.Background(), provider.EventsRequest{CalendarID: "primary", Cursor: first.Cursor})
	if err != nil || next.Full || len(next.Items) != 0 {
		t.Fatalf("nothing new %+v %v", next, err)
	}
	f.ExpireSyncTokens("primary")
	again, err := s.Events(context.Background(), provider.EventsRequest{CalendarID: "primary", Cursor: next.Cursor})
	if err != nil || !again.Full || len(again.Items) != 1 {
		t.Fatalf("after a 410 %+v %v", again, err)
	}
}

func TestProviderRevokedGrant(t *testing.T) {
	f, s, _ := opened(t)
	if _, err := s.(provider.Lister).Calendars(context.Background()); err != nil {
		t.Fatal(err)
	}
	f.RevokeGrant("rt-1")
	if _, err := s.(provider.Lister).Calendars(context.Background()); !errors.Is(err, provider.ErrInvalidGrant) {
		t.Fatalf("revoked: %v", err)
	}
}

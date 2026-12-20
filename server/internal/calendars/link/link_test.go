package link_test

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/calendars/link"
	"todopia/server/internal/calendars/link/linktest"
	"todopia/server/internal/calendars/provider"
)

var ctx = context.Background()

func TestNormalize(t *testing.T) {
	for in, want := range map[string]string{
		" https://Outlook.office365.com/owa/calendar/A@b/C/calendar.ics\n": "https://outlook.office365.com/owa/calendar/A@b/C/calendar.ics",
		"webcal://p01-caldav.icloud.com/published/2/AbC":                   "https://p01-caldav.icloud.com/published/2/AbC",
		"https://example.com/a.ics?key=1#top":                              "https://example.com/a.ics?key=1",
	} {
		if got, err := link.Normalize(in); err != nil || got != want {
			t.Errorf("%q: %q %v", in, got, err)
		}
	}
	for in, want := range map[string]error{
		"": link.ErrNotLink, "calendar.ics": link.ErrNotLink, "mailto:a@b.c": link.ErrNotLink, "https://": link.ErrNotLink,
		"https://example.com/" + strings.Repeat("a", 5000): link.ErrNotLink,
		"http://example.com/a.ics":                         link.ErrNotHTTPS, "file://host/etc/passwd": link.ErrNotHTTPS,
	} {
		if _, err := link.Normalize(in); !errors.Is(err, want) {
			t.Errorf("%.40q: %v, want %v", in, err, want)
		}
	}
}

const lunch = "BEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Lunch\r\nDTSTART:20261201T120000\r\nEND:VEVENT\r\n"

func TestEventsOnlyWhenTheFileChanged(t *testing.T) {
	s := linktest.New(t)
	for name, header := range map[string]http.Header{"by tag": {"Etag": {`"1"`}}, "by content": nil} {
		path := "/" + strings.ReplaceAll(name, " ", "-") + ".ics"
		address := s.Publish(path, "Work", lunch)
		s.Serve(path, 200, "BEGIN:VCALENDAR\r\n"+lunch+"END:VCALENDAR\r\n", header)
		sess := link.New(s.Client()).Open(uuid.New(), []byte(address))
		read := func(cursor, zone string) provider.EventsPage {
			t.Helper()
			p, err := sess.Events(ctx, provider.EventsRequest{CalendarID: link.CalendarID, OwnerZone: zone, Cursor: cursor})
			if err != nil {
				t.Fatalf("%s: %v", name, err)
			}
			return p
		}
		first := read("", "Europe/Berlin")
		if !first.Full || len(first.Items) != 1 || first.Items[0].Zone != "Europe/Berlin" {
			t.Fatalf("%s: %+v", name, first)
		}
		if again := read(first.Cursor, "Europe/Berlin"); again.Full || len(again.Items) != 0 || again.Cursor != first.Cursor {
			t.Fatalf("%s: unchanged: %+v", name, again)
		}
		// The person moved: a time without a zone is in theirs, so the same file reads anew.
		if moved := read(first.Cursor, "Asia/Tokyo"); !moved.Full || moved.Items[0].Zone != "Asia/Tokyo" {
			t.Fatalf("%s: another zone: %+v", name, moved)
		}
		// Another address never goes on from this one's cursor, whatever its file holds.
		other := s.Serve("/other-"+path[1:], 200, "BEGIN:VCALENDAR\r\n"+lunch+"END:VCALENDAR\r\n", header)
		if p, err := link.New(s.Client()).Open(uuid.New(), []byte(other)).Events(ctx, provider.EventsRequest{OwnerZone: "Europe/Berlin", Cursor: first.Cursor}); err != nil || !p.Full {
			t.Fatalf("%s: another link: %+v %v", name, p, err)
		}
		if strings.Contains(first.Cursor, "Lunch") || strings.Contains(first.Cursor, "127.0.0.1") {
			t.Fatalf("%s: the cursor tells too much: %s", name, first.Cursor)
		}
		s.Serve(path, 200, "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", nil)
		if empty := read(first.Cursor, "Europe/Berlin"); !empty.Full || len(empty.Items) != 0 {
			t.Fatalf("%s: emptied: %+v", name, empty)
		}
	}
}

func TestWhatIsNoCalendar(t *testing.T) {
	s := linktest.New(t)
	for name, tc := range map[string]struct {
		status int
		body   string
		want   error
	}{
		"a web page":    {200, "<!DOCTYPE html><html></html>", link.ErrWebPage},
		"something":     {200, "hello", link.ErrNotCalendar},
		"cut short":     {200, "BEGIN:VCALENDAR\r\n" + lunch, provider.ErrUnavailable},
		"gone":          {404, "", provider.ErrRefused},
		"forbidden":     {403, "", provider.ErrRefused},
		"too often":     {429, "", provider.ErrRateLimited},
		"down":          {503, "", provider.ErrUnavailable},
		"too large":     {200, strings.Repeat("x", 10<<20+1), link.ErrTooLarge},
		"a sudden 304":  {304, "", provider.ErrUnavailable},
		"a redirect in": {200, "", link.ErrNotCalendar},
	} {
		address := s.Serve("/x.ics", tc.status, tc.body, nil)
		_, err := link.New(s.Client()).Read(ctx, address, "UTC")
		if !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}
		if err != nil && strings.Contains(err.Error(), "127.0.0.1") {
			t.Errorf("%s: the error names the address: %v", name, err)
		}
	}
	// A web page is a refusal, so a link that turned into a sign-in form never empties the calendar.
	if !errors.Is(link.ErrWebPage, provider.ErrRefused) || !errors.Is(link.ErrNotCalendar, provider.ErrRefused) {
		t.Fatal("not refusals")
	}
}

// The production client reaches public addresses only, at the first hop and after a redirect.
func TestPrivateAddressesAreUnreachable(t *testing.T) {
	s := linktest.New(t)
	address := s.Publish("/a.ics", "Work", lunch)
	if _, err := link.New(nil).Read(ctx, address, "UTC"); !errors.Is(err, provider.ErrUnavailable) || s.Fetches("/a.ics") != 0 {
		t.Fatalf("loopback: %v, fetches %d", err, s.Fetches("/a.ics"))
	}
	for _, to := range []string{"https://10.0.0.1/a.ics", "https://169.254.169.254/latest", "http://example.com/a.ics"} {
		r := s.Serve("/r.ics", 302, "", http.Header{"Location": {to}})
		if _, err := link.New(s.Client()).Read(ctx, r, "UTC"); !errors.Is(err, provider.ErrUnavailable) || strings.Contains(err.Error(), "10.0.0.1") {
			t.Errorf("redirect to %s: %v", to, err)
		}
	}
}

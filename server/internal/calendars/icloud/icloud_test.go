package icloud_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/calendars/icloud"
	"todopia/server/internal/calendars/icloud/icloudtest"
	"todopia/server/internal/calendars/provider"
	"todopia/server/internal/planner/calendar"
)

var ctx = context.Background()

func event(lines ...string) string {
	return "BEGIN:VEVENT\r\n" + strings.Join(lines, "\r\n") + "\r\nEND:VEVENT\r\n"
}

func opened(t *testing.T) (*icloudtest.Server, provider.Session) {
	t.Helper()
	f := icloudtest.New(t)
	p := icloud.New(f.Transport())
	secret, subject, err := p.Discover(ctx, icloudtest.User, icloudtest.Password)
	if err != nil || subject != "/4242/principal/" {
		t.Fatalf("discover: %q %v", subject, err)
	}
	b, _ := json.Marshal(secret)
	return f, p.Open(uuid.New(), b)
}

func TestNormalizePassword(t *testing.T) {
	for in, want := range map[string]string{"abcd-efgh-ijkl-mnop": "abcd-efgh-ijkl-mnop", " ABCD-efgh-ijkl-mnop\n": "abcd-efgh-ijkl-mnop", "abcdefghijklmnop": "abcd-efgh-ijkl-mnop"} {
		if got, err := icloud.NormalizePassword(in); err != nil || got != want {
			t.Errorf("%q: %q %v", in, got, err)
		}
	}
	for _, in := range []string{"", "correct horse battery", "Passw0rd!", "abcd-efgh-ijkl", "abcd-efgh-ijkl-mn0p", "abcd-efgh-ijkl-mnop-qrst"} {
		if _, err := icloud.NormalizePassword(in); !errors.Is(err, icloud.ErrNotAppPassword) {
			t.Errorf("%q passed", in)
		}
	}
}

func TestDiscover(t *testing.T) {
	f := icloudtest.New(t)
	p := icloud.New(f.Transport())
	s, _, err := p.Discover(ctx, icloudtest.User, icloudtest.Password)
	if err != nil || s.Home != "https://p42-caldav.icloud.com:443/4242/calendars/" || strings.Join(s.Addresses, ",") != "ada@icloud.com,ada@example.com" {
		t.Fatalf("%+v %v", s, err)
	}
	if _, _, err := p.Discover(ctx, icloudtest.User, "wrong-wrong-wrong-wron"); !errors.Is(err, provider.ErrInvalidGrant) {
		t.Fatalf("a wrong password: %v", err)
	}
	// An answer that names another host never gets the password.
	for _, host := range []string{"evil.test", "icloud.com.evil.test", "noticloud.com"} {
		f.HomeHost = host
		if _, _, err := p.Discover(ctx, icloudtest.User, icloudtest.Password); !errors.Is(err, provider.ErrUnavailable) {
			t.Errorf("home on %s: %v", host, err)
		}
	}
	for _, r := range f.Requests() {
		if strings.Contains(r, "evil") || strings.Contains(r, "noticloud") {
			t.Errorf("asked %s", r)
		}
	}
}

func TestCalendars(t *testing.T) {
	f, s := opened(t)
	f.AddCalendar("home", "Home & family", "#1BADF8FF", false)
	f.AddCalendar("team", "Team", "#FF2968FF", true)
	f.AddReminders("todo")
	cals, err := s.(provider.Lister).Calendars(ctx)
	if err != nil || len(cals) != 2 {
		t.Fatalf("%+v %v", cals, err)
	}
	if c := cals[0]; c.Name != "Home & family" || c.Color != "blue" || !c.Selected || c.Access != calendar.AccessOwner || c.ProviderID != "/4242/calendars/home/" {
		t.Errorf("own: %+v", c)
	}
	if c := cals[1]; c.Selected || c.Access != calendar.AccessReader || c.Color != "red" && c.Color != "pink" {
		t.Errorf("shared: %+v", c)
	}
}

const cal = "/4242/calendars/home/"

func read(t *testing.T, s provider.Session, cursor string) provider.EventsPage {
	t.Helper()
	p, err := s.Events(ctx, provider.EventsRequest{CalendarID: cal, OwnerZone: "Europe/Berlin", Cursor: cursor, Since: time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC)})
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestEventsFollowTheSyncToken(t *testing.T) {
	f, s := opened(t)
	f.AddCalendar("home", "Home", "", false)
	series := event("UID:s", "SUMMARY:Sync", "DTSTART:20261201T090000Z", "RRULE:FREQ=DAILY;COUNT=3")
	f.Put("home", "s", series, event("UID:s", "RECURRENCE-ID:20261202T090000Z", "STATUS:CANCELLED"))
	f.Put("home", "one", event("UID:one", "SUMMARY:Lunch", "DTSTART:20261201T120000", "ATTENDEE;PARTSTAT=TENTATIVE:mailto:ada@example.com"))
	first := read(t, s, "")
	if !first.Full || len(first.Items) != 3 || first.Cursor == "" || first.Items[0].Item != cal+"s.ics" {
		t.Fatalf("%+v", first)
	}
	if e := first.Items[2]; e.Zone != "Europe/Berlin" || e.Response != calendar.ResponseTentative {
		t.Fatalf("lunch: %+v", e)
	}
	if none := read(t, s, first.Cursor); none.Full || len(none.Items)+len(none.Replaced) != 0 {
		t.Fatalf("nothing new: %+v", none)
	}
	// The exception is undone: the whole item comes again and replaces what was stored of it.
	f.Put("home", "s", series)
	f.Delete("home", "one")
	next := read(t, s, first.Cursor)
	if next.Full || len(next.Items) != 1 || strings.Join(next.Replaced, ",") != cal+"one.ics,"+cal+"s.ics" {
		t.Fatalf("%+v", next)
	}
	// A forgotten token reads everything again.
	f.ForgetTokens()
	if again := read(t, s, next.Cursor); !again.Full || len(again.Items) != 1 {
		t.Fatalf("%+v", again)
	}
}

func TestManyChangesComeInParts(t *testing.T) {
	f, s := opened(t)
	f.AddCalendar("home", "Home", "", false)
	token := read(t, s, "").Cursor
	f.PageLimit(60)
	for i := range 130 {
		id := "e" + string(rune('a'+i/26)) + string(rune('a'+i%26))
		f.Put("home", id, event("UID:"+id, "DTSTART:20261201T090000Z"))
	}
	p := read(t, s, token)
	if p.Full || len(p.Items) != 130 {
		t.Fatalf("items = %d", len(p.Items))
	}
	if none := read(t, s, p.Cursor); len(none.Items) != 0 {
		t.Fatalf("again: %d", len(none.Items))
	}
}

func TestErrors(t *testing.T) {
	f, s := opened(t)
	if _, err := s.Events(ctx, provider.EventsRequest{CalendarID: "/4242/calendars/gone/"}); !errors.Is(err, provider.ErrNotFound) {
		t.Errorf("a calendar gone: %v", err)
	}
	// A calendar id that is an address of its own never takes the password there.
	if _, err := s.Events(ctx, provider.EventsRequest{CalendarID: "//evil.test/x/"}); err == nil {
		t.Error("read another host")
	}
	f.Revoke()
	if _, err := s.(provider.Lister).Calendars(ctx); !errors.Is(err, provider.ErrInvalidGrant) {
		t.Errorf("a revoked password: %v", err)
	}
	for _, r := range f.Requests() {
		if strings.Contains(r, "evil") {
			t.Errorf("asked %s", r)
		}
	}
	if _, err := icloud.New(f.Transport()).Open(uuid.New(), []byte("{")).Events(ctx, provider.EventsRequest{}); !errors.Is(err, provider.ErrInvalidGrant) {
		t.Errorf("a broken secret: %v", err)
	}
}

// What Apple cannot give now fails the read: it must never look like something deleted.
func TestPartialAnswersDeleteNothing(t *testing.T) {
	f, s := opened(t)
	f.AddCalendar("home", "Home", "", false)
	f.Put("home", "a", event("UID:a", "DTSTART:20261201T090000Z"))
	f.Put("home", "b", event("UID:b", "DTSTART:20261201T100000Z"))
	token := read(t, s, "").Cursor
	f.Put("home", "a", event("UID:a", "DTSTART:20261201T110000Z"))
	fails := func(what, cursor string) {
		t.Helper()
		if _, err := s.Events(ctx, provider.EventsRequest{CalendarID: cal, Cursor: cursor}); !errors.Is(err, provider.ErrUnavailable) {
			t.Errorf("%s: %v", what, err)
		}
	}
	f.Broken = map[string]bool{"a": true}
	fails("a broken item among changes", token)
	fails("a broken item in a whole read", "")
	f.Broken, f.Omitted = nil, map[string]bool{"a": true}
	fails("an item left out", token)
	f.Omitted = nil
	f.BrokenCalendar = "home"
	if _, err := s.(provider.Lister).Calendars(ctx); !errors.Is(err, provider.ErrUnavailable) {
		t.Errorf("a calendar it cannot describe: %v", err)
	}
	f.BrokenCalendar = ""
	// An item that is no calendar data keeps what is stored of it and holds nothing up.
	f.Put("home", "b", "")
	if p := read(t, s, token); len(p.Items) != 1 || len(p.Replaced) != 2 {
		t.Errorf("after all that: %+v", p)
	}
}

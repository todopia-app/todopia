package expand

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/calendars/model"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/planner/task"
)

var (
	berlin = mustZone("Europe/Berlin")
	ny     = mustZone("America/New_York")
	sydney = mustZone("Australia/Sydney")
	cal    = uuid.MustParse("5d0a3b9e-1c2f-4e8a-9b6d-7f1e2a3c4d5e")
)

func mustZone(name string) *time.Location {
	l, err := time.LoadLocation(name)
	if err != nil {
		panic(err)
	}
	return l
}

func win(loc *time.Location, from, to string) model.Window {
	f, _ := time.ParseInLocation(time.DateOnly, from, loc)
	t, _ := time.ParseInLocation(time.DateOnly, to, loc)
	return model.Window{From: f, To: t}
}

func timed(id string, start time.Time, d time.Duration, zone string, rec ...string) model.SourceEvent {
	return model.SourceEvent{ProviderID: id, Status: model.StatusConfirmed, Title: id, Start: start.UTC(), End: start.Add(d).UTC(),
		Zone: zone, Recurrence: rec, Response: calendar.ResponseNone, Kind: calendar.KindDefault}
}

func allDay(id, from, to string, rec ...string) model.SourceEvent {
	return model.SourceEvent{ProviderID: id, Status: model.StatusConfirmed, Title: id, AllDay: true, StartDate: from, EndDate: to,
		Recurrence: rec, Response: calendar.ResponseNone, Kind: calendar.KindDefault}
}

func expand(t *testing.T, w model.Window, src ...model.SourceEvent) []model.Occurrence {
	t.Helper()
	got, err := Expand(cal, src, w, 10_000)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func starts(occ []model.Occurrence, loc *time.Location) []string {
	out := make([]string, len(occ))
	for i, o := range occ {
		if o.StartAt != nil {
			out[i] = o.StartAt.In(loc).Format("2006-01-02 15:04")
		} else {
			out[i] = o.StartDate.String() + ".." + o.EndDate.String()
		}
	}
	return out
}

func wantStarts(t *testing.T, got []string, want ...string) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("starts = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("starts = %v, want %v", got, want)
		}
	}
}

func TestExpandWeekly(t *testing.T) {
	m := timed("m1", time.Date(2026, 11, 2, 9, 0, 0, 0, berlin), 15*time.Minute, "Europe/Berlin", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR")
	m.ConferenceURL, m.Location, m.Color = "https://meet.google.com/abc", "Room", "green"
	occ := expand(t, win(berlin, "2026-11-02", "2026-11-16"), m)
	wantStarts(t, starts(occ, berlin), "2026-11-02 09:00", "2026-11-04 09:00", "2026-11-06 09:00", "2026-11-09 09:00", "2026-11-11 09:00", "2026-11-13 09:00")
	o := occ[1]
	if o.ID != model.OccurrenceID(cal, "m1", "2026-11-04T08:00:00Z") || o.CalendarID != cal || !o.Recurring || o.TZ != "Europe/Berlin" ||
		o.ScheduleKind != task.ScheduleTimed || o.EndAt.Sub(*o.StartAt) != 15*time.Minute || o.Title != "m1" ||
		o.ConferenceURL != "https://meet.google.com/abc" || o.Location != "Room" || o.Color != "green" {
		t.Fatalf("occurrence = %+v", o.Event)
	}
	if e := calendar.ValidateEvent(o.Event); e != nil {
		t.Fatalf("an occurrence fails the domain: %v", e)
	}
}

func TestExpandDST(t *testing.T) {
	for _, c := range []struct {
		loc        *time.Location
		zone, from string
		to         string
	}{
		{berlin, "Europe/Berlin", "2027-03-21", "2027-04-10"},    // CET → CEST on 2027-03-28
		{ny, "America/New_York", "2027-03-07", "2027-03-27"},     // EST → EDT on 2027-03-14
		{sydney, "Australia/Sydney", "2027-03-28", "2027-04-17"}, // AEDT → AEST on 2027-04-04
	} {
		start, _ := time.ParseInLocation("2006-01-02 15:04", c.from+" 10:00", c.loc)
		occ := expand(t, win(c.loc, c.from, c.to), timed("s", start, time.Hour, c.zone, "RRULE:FREQ=WEEKLY"))
		if len(occ) != 3 {
			t.Fatalf("%s: %d occurrences", c.zone, len(occ))
		}
		for _, o := range occ {
			if l := o.StartAt.In(c.loc); l.Hour() != 10 || l.Minute() != 0 {
				t.Errorf("%s: %v is not 10:00 local", c.zone, l)
			}
		}
	}
}

func TestExpandUntilCount(t *testing.T) {
	w := win(berlin, "2026-11-01", "2027-01-01")
	start := time.Date(2026, 11, 2, 9, 0, 0, 0, berlin)
	if n := len(expand(t, w, timed("c", start, time.Hour, "Europe/Berlin", "RRULE:FREQ=DAILY;COUNT=3"))); n != 3 {
		t.Fatalf("COUNT=3 gave %d", n)
	}
	occ := expand(t, w, timed("u", start, time.Hour, "Europe/Berlin", "RRULE:FREQ=WEEKLY;UNTIL=20261116T235959Z"))
	wantStarts(t, starts(occ, berlin), "2026-11-02 09:00", "2026-11-09 09:00", "2026-11-16 09:00")
}

func TestExpandMonthlyOrdinal(t *testing.T) {
	start := time.Date(2026, 11, 27, 16, 0, 0, 0, berlin)
	occ := expand(t, win(berlin, "2026-11-01", "2027-03-01"), timed("l", start, time.Hour, "Europe/Berlin", "RRULE:FREQ=MONTHLY;BYDAY=-1FR"))
	wantStarts(t, starts(occ, berlin), "2026-11-27 16:00", "2026-12-25 16:00", "2027-01-29 16:00", "2027-02-26 16:00")
}

func TestExpandRDateExDate(t *testing.T) {
	start := time.Date(2026, 11, 2, 9, 0, 0, 0, berlin)
	m := timed("m", start, time.Hour, "Europe/Berlin", "RRULE:FREQ=DAILY;COUNT=6",
		"EXDATE;TZID=Europe/Berlin:20261103T090000", "EXDATE:20261105T080000Z", "RDATE;TZID=Europe/Berlin:20261110T140000")
	occ := expand(t, win(berlin, "2026-11-01", "2026-12-01"), m)
	wantStarts(t, starts(occ, berlin), "2026-11-02 09:00", "2026-11-04 09:00", "2026-11-06 09:00", "2026-11-07 09:00", "2026-11-10 14:00")
	// An all-day series with a date exdate.
	occ = expand(t, win(berlin, "2026-11-01", "2026-12-01"), allDay("a", "2026-11-02", "2026-11-02", "RRULE:FREQ=WEEKLY;COUNT=3", "EXDATE;VALUE=DATE:20261109"))
	wantStarts(t, starts(occ, berlin), "2026-11-02..2026-11-02", "2026-11-16..2026-11-16")
}

func exception(recurring, original string, start time.Time, d time.Duration) model.SourceEvent {
	e := timed(recurring+"_x", start, d, "Europe/Berlin")
	e.RecurringID, e.OriginalStart, e.Title = recurring, original, "moved"
	return e
}

func TestExpandExceptionMovesOutOfWindow(t *testing.T) {
	m := timed("m", time.Date(2026, 11, 2, 9, 0, 0, 0, berlin), time.Hour, "Europe/Berlin", "RRULE:FREQ=DAILY;COUNT=3")
	x := exception("m", "2026-11-03T08:00:00Z", time.Date(2027, 6, 1, 9, 0, 0, 0, berlin), time.Hour)
	occ := expand(t, win(berlin, "2026-11-01", "2026-12-01"), m, x)
	wantStarts(t, starts(occ, berlin), "2026-11-02 09:00", "2026-11-04 09:00")
}

func TestExpandExceptionMovesIntoWindow(t *testing.T) {
	m := timed("m", time.Date(2026, 10, 1, 9, 0, 0, 0, berlin), time.Hour, "Europe/Berlin", "RRULE:FREQ=DAILY;COUNT=2")
	x := exception("m", "2026-10-02T07:00:00Z", time.Date(2026, 11, 20, 15, 0, 0, 0, berlin), 30*time.Minute)
	occ := expand(t, win(berlin, "2026-11-01", "2026-12-01"), m, x)
	wantStarts(t, starts(occ, berlin), "2026-11-20 15:00")
	if o := occ[0]; o.ID != model.OccurrenceID(cal, "m", "2026-10-02T07:00:00Z") || o.Title != "moved" || !o.Recurring {
		t.Fatalf("moved instance = %+v", o.Event)
	}
}

func TestExpandCancelledInstance(t *testing.T) {
	m := timed("m", time.Date(2026, 11, 2, 9, 0, 0, 0, berlin), time.Hour, "Europe/Berlin", "RRULE:FREQ=DAILY;COUNT=3")
	c := model.SourceEvent{ProviderID: "m_c", RecurringID: "m", OriginalStart: "2026-11-03T08:00:00Z", Status: model.StatusCancelled}
	occ := expand(t, win(berlin, "2026-11-01", "2026-12-01"), m, c)
	wantStarts(t, starts(occ, berlin), "2026-11-02 09:00", "2026-11-04 09:00")
	// A cancelled master or one-off yields nothing.
	m.Status = model.StatusCancelled
	if n := len(expand(t, win(berlin, "2026-11-01", "2026-12-01"), m)); n != 0 {
		t.Fatalf("cancelled master gave %d", n)
	}
}

func TestExpandAllDaySeries(t *testing.T) {
	b := allDay("bday", "2020-03-15", "2020-03-15", "RRULE:FREQ=YEARLY")
	b.Kind = calendar.KindBirthday
	occ := expand(t, win(berlin, "2026-11-01", "2028-01-01"), b)
	wantStarts(t, starts(occ, berlin), "2027-03-15..2027-03-15")
	o := occ[0]
	if o.ID != model.OccurrenceID(cal, "bday", "2027-03-15") || o.ScheduleKind != task.ScheduleAllDay || o.Kind != calendar.KindBirthday || o.StartAt != nil {
		t.Fatalf("birthday = %+v", o.Event)
	}
	// A multi-day all-day series keeps its length.
	occ = expand(t, win(berlin, "2026-11-01", "2026-12-01"), allDay("trip", "2026-11-02", "2026-11-04", "RRULE:FREQ=WEEKLY;COUNT=2"))
	wantStarts(t, starts(occ, berlin), "2026-11-02..2026-11-04", "2026-11-09..2026-11-11")
}

func TestExpandStraddlesWindowStart(t *testing.T) {
	w := win(berlin, "2026-11-01", "2026-12-01")
	occ := expand(t, w, allDay("conf", "2026-10-30", "2026-11-03"), timed("night", time.Date(2026, 10, 31, 22, 0, 0, 0, berlin), 4*time.Hour, "Europe/Berlin"),
		allDay("before", "2026-10-28", "2026-10-31"), timed("ends", time.Date(2026, 10, 31, 23, 0, 0, 0, berlin), time.Hour, "Europe/Berlin"))
	wantStarts(t, starts(occ, berlin), "2026-10-30..2026-11-03", "2026-10-31 22:00")
	if occ[0].ID != model.OccurrenceID(cal, "conf", "") || occ[0].Recurring {
		t.Fatalf("one-off = %+v", occ[0].Event)
	}
	// A daily series whose instances cross the window's start.
	occ = expand(t, w, timed("d", time.Date(2026, 10, 30, 23, 0, 0, 0, berlin), 2*time.Hour, "Europe/Berlin", "RRULE:FREQ=DAILY;COUNT=3"))
	wantStarts(t, starts(occ, berlin), "2026-10-31 23:00", "2026-11-01 23:00")
}

func TestExpandCap(t *testing.T) {
	m := timed("m", time.Date(2026, 11, 1, 9, 0, 0, 0, berlin), time.Hour, "Europe/Berlin", "RRULE:FREQ=DAILY")
	if _, err := Expand(cal, []model.SourceEvent{m}, win(berlin, "2026-11-01", "2026-12-01"), 10); !errors.Is(err, ErrTooMany) {
		t.Fatalf("err = %v, want ErrTooMany", err)
	}
	m.Recurrence = []string{"RRULE:FREQ=SECONDLY"}
	if _, err := Expand(cal, []model.SourceEvent{m}, win(berlin, "2026-11-01", "2026-12-01"), 10_000); !errors.Is(err, ErrTooMany) {
		t.Fatalf("a secondly rule: err = %v, want ErrTooMany", err)
	}
}

func TestExpandDeclinedSkipped(t *testing.T) {
	w := win(berlin, "2026-11-01", "2026-12-01")
	m := timed("m", time.Date(2026, 11, 2, 9, 0, 0, 0, berlin), time.Hour, "Europe/Berlin", "RRULE:FREQ=DAILY;COUNT=3")
	d := m
	d.Declined = true
	if n := len(expand(t, w, d)); n != 0 {
		t.Fatalf("a declined series gave %d", n)
	}
	x := exception("m", "2026-11-03T08:00:00Z", time.Date(2026, 11, 3, 9, 0, 0, 0, berlin), time.Hour)
	x.Declined = true
	wantStarts(t, starts(expand(t, w, m, x), berlin), "2026-11-02 09:00", "2026-11-04 09:00")
	one := timed("o", time.Date(2026, 11, 5, 9, 0, 0, 0, berlin), time.Hour, "Europe/Berlin")
	one.Declined = true
	if n := len(expand(t, w, one)); n != 0 {
		t.Fatalf("a declined one-off gave %d", n)
	}
}

func TestExpandUnreadableRule(t *testing.T) {
	// A rule the library cannot read leaves the master's own instance, shown as a one-off.
	m := timed("m", time.Date(2026, 11, 2, 9, 0, 0, 0, berlin), time.Hour, "Europe/Berlin", "RRULE:FREQ=FORTNIGHTLY")
	occ := expand(t, win(berlin, "2026-11-01", "2026-12-01"), m)
	wantStarts(t, starts(occ, berlin), "2026-11-02 09:00")
	if occ[0].Recurring || occ[0].ID != model.OccurrenceID(cal, "m", "2026-11-02T08:00:00Z") {
		t.Fatalf("fallback = %+v", occ[0].Event)
	}
}

func TestExpandOrphanException(t *testing.T) {
	// An instance shared without its series: shown on its own.
	x := exception("gone", "2026-11-03T08:00:00Z", time.Date(2026, 11, 3, 9, 0, 0, 0, berlin), time.Hour)
	occ := expand(t, win(berlin, "2026-11-01", "2026-12-01"), x)
	wantStarts(t, starts(occ, berlin), "2026-11-03 09:00")
}

func TestExpandBadZoneIsUTC(t *testing.T) {
	m := timed("m", time.Date(2026, 11, 2, 9, 0, 0, 0, time.UTC), time.Hour, "Mars/Base", "RRULE:FREQ=DAILY;COUNT=2")
	occ := expand(t, win(time.UTC, "2026-11-01", "2026-12-01"), m)
	if len(occ) != 2 || occ[0].TZ != "UTC" {
		t.Fatalf("occ = %v", starts(occ, time.UTC))
	}
}

func TestExpandOrderAndDefaults(t *testing.T) {
	at := time.Date(2026, 11, 2, 9, 0, 0, 0, berlin)
	a, b := timed("a", at, time.Hour, "Europe/Berlin"), timed("b", at, time.Hour, "Europe/Berlin")
	a.Response, a.Kind = "", ""
	occ := expand(t, win(berlin, "2026-11-01", "2026-12-01"), b, a)
	if len(occ) != 2 || occ[0].ID.String() > occ[1].ID.String() {
		t.Fatalf("same start not ordered by id: %v, %v", occ[0].ID, occ[1].ID)
	}
	for _, o := range occ {
		if o.Response != calendar.ResponseNone || o.Kind != calendar.KindDefault {
			t.Fatalf("defaults: response %q kind %q", o.Response, o.Kind)
		}
	}
}

func TestExpandRunawayRule(t *testing.T) {
	defer func(n int) { maxSteps = n }(maxSteps)
	maxSteps = 100
	m := timed("m", time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), time.Second, "UTC", "RRULE:FREQ=MINUTELY")
	if _, err := Expand(cal, []model.SourceEvent{m}, win(time.UTC, "2026-11-01", "2026-12-01"), 10_000); !errors.Is(err, ErrTooMany) {
		t.Fatalf("err = %v, want ErrTooMany", err)
	}
}

// A rule the library panics on (BYDAY with an ordinal past 5, valid RFC 5545) leaves the master's own instance, as
// an unreadable rule does: the expansion never panics (final review C1).
func TestExpandPanickingRuleFallsBack(t *testing.T) {
	m := timed("m1", time.Date(2026, 11, 2, 9, 0, 0, 0, berlin), 30*time.Minute, "Europe/Berlin", "RRULE:FREQ=MONTHLY;BYDAY=-6MO")
	wantStarts(t, starts(expand(t, win(berlin, "2026-11-01", "2026-12-31"), m), berlin), "2026-11-02 09:00")
	// Its positive twin does not panic: no month has a sixth Monday, so the series has no instance at all.
	m.Recurrence = []string{"RRULE:FREQ=MONTHLY;BYDAY=6MO"}
	wantStarts(t, starts(expand(t, win(berlin, "2026-11-01", "2026-12-31"), m), berlin))
}

// A file full of long series is given up as a whole when its time is over.
func TestWithinGivesUp(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	src := []model.SourceEvent{{ProviderID: "a", Start: time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC), End: time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)}}
	if _, err := Within(ctx, uuid.New(), src, model.WindowAt(time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC), nil), 10); !errors.Is(err, ErrTooMany) {
		t.Fatalf("err = %v", err)
	}
}

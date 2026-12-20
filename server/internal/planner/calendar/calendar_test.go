package calendar

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/task"
)

func code(t *testing.T, e *planner.Error, want planner.Code) {
	t.Helper()
	if e == nil {
		t.Fatalf("got nil, want code %d", want)
	}
	if e.Code != want {
		t.Fatalf("code %d (%s), want %d", e.Code, e.Message, want)
	}
}

func ok(t *testing.T, e *planner.Error) {
	t.Helper()
	if e != nil {
		t.Fatalf("unexpected rejection: %s", e.Message)
	}
}

func account() Account {
	return Account{ID: uuid.New(), WorkspaceID: uuid.New(), UserID: uuid.New(), Provider: ProviderGoogle,
		Email: "work@example.com", State: StateOK}
}

func cal() Calendar {
	return Calendar{ID: uuid.New(), WorkspaceID: uuid.New(), AccountID: uuid.New(), Name: "Meetings", Color: "blue",
		Access: AccessOwner, LoadState: LoadLoaded, SortKey: "a"}
}

func timed() Event {
	s := time.Date(2026, 11, 27, 9, 0, 0, 0, time.UTC)
	e := s.Add(30 * time.Minute)
	return Event{ID: uuid.New(), WorkspaceID: uuid.New(), CalendarID: uuid.New(), Title: "Sync",
		ScheduleKind: task.ScheduleTimed, StartAt: &s, EndAt: &e, TZ: "Europe/Berlin", Response: ResponseNone, Kind: KindDefault}
}

func addDays(d task.Date, n int) task.Date {
	t := time.Date(d.Year, d.Month, d.Day+n, 0, 0, 0, 0, time.UTC)
	return task.Date{Year: t.Year(), Month: t.Month(), Day: t.Day()}
}

func allDay(from, to task.Date) Event {
	e := timed()
	e.ScheduleKind, e.StartAt, e.EndAt, e.TZ = task.ScheduleAllDay, nil, nil, ""
	e.StartDate, e.EndDate = &from, &to
	return e
}

func TestValidateAccount(t *testing.T) {
	ok(t, ValidateAccount(account()))
	a := account()
	a.Provider = "outlook"
	code(t, ValidateAccount(a), planner.CodeInvalid)
	a = account()
	a.State = "broken"
	code(t, ValidateAccount(a), planner.CodeInvalid)
	a = account()
	a.Email = strings.Repeat("x", 321)
	code(t, ValidateAccount(a), planner.CodeInvalid)
	a = account()
	a.DisplayName = strings.Repeat("x", 201)
	code(t, ValidateAccount(a), planner.CodeInvalid)
}

func TestValidateCalendarHue(t *testing.T) {
	for _, h := range Hues {
		c := cal()
		c.Color = h
		ok(t, ValidateCalendar(c))
	}
	c := cal()
	c.Color = "teal"
	code(t, ValidateCalendar(c), planner.CodeInvalid)
}

func TestValidateCalendarFields(t *testing.T) {
	for name, mut := range map[string]func(*Calendar){
		"name":       func(c *Calendar) { c.Name = strings.Repeat("ж", 501) },
		"access":     func(c *Calendar) { c.Access = "admin" },
		"load state": func(c *Calendar) { c.LoadState = "half" },
		"sort key":   func(c *Calendar) { c.SortKey = "a0" },
	} {
		c := cal()
		mut(&c)
		if e := ValidateCalendar(c); e == nil || e.Code != planner.CodeInvalid {
			t.Errorf("%s: got %v, want CodeInvalid", name, e)
		}
	}
	c := cal()
	c.Name = strings.Repeat("ж", 500)
	ok(t, ValidateCalendar(c))
}

func TestValidateEventTitleLimit(t *testing.T) {
	e := timed()
	e.Title = strings.Repeat("ж", 500)
	ok(t, ValidateEvent(e))
	e.Title = strings.Repeat("ж", 501)
	code(t, ValidateEvent(e), planner.CodeInvalid)
}

func TestValidateEventSpan(t *testing.T) {
	from := task.Date{Year: 2026, Month: time.January, Day: 1}
	end := addDays(from, MaxSpanDays-1) // 400 days inclusive
	ok(t, ValidateEvent(allDay(from, end)))
	code(t, ValidateEvent(allDay(from, addDays(end, 1))), planner.CodeInvalid)
	code(t, ValidateEvent(allDay(from, addDays(from, -1))), planner.CodeInvalid)

	e := timed()
	long := e.StartAt.Add(MaxSpanDays * 24 * time.Hour)
	e.EndAt = &long
	ok(t, ValidateEvent(e))
	longer := long.Add(time.Minute)
	e.EndAt = &longer
	code(t, ValidateEvent(e), planner.CodeInvalid)
	before := e.StartAt.Add(-time.Minute)
	e.EndAt = &before
	code(t, ValidateEvent(e), planner.CodeInvalid)
}

func TestValidateEventSchedule(t *testing.T) {
	e := timed()
	e.TZ = "Mars/Olympus"
	code(t, ValidateEvent(e), planner.CodeInvalid)
	e = timed()
	e.ScheduleKind = task.ScheduleNone
	code(t, ValidateEvent(e), planner.CodeInvalid)
	e = timed()
	e.StartAt = nil
	code(t, ValidateEvent(e), planner.CodeInvalid)
	d := task.Date{Year: 2026, Month: time.March, Day: 2}
	e = allDay(d, d)
	ok(t, ValidateEvent(e))
	e.StartAt = timed().StartAt
	code(t, ValidateEvent(e), planner.CodeInvalid)
}

func TestValidateURLs(t *testing.T) {
	for _, f := range []func(*Event, string){
		func(e *Event, u string) { e.ConferenceURL = u },
		func(e *Event, u string) { e.HTMLLink = u },
	} {
		e := timed()
		f(&e, "https://meet.google.com/abc-defg-hij")
		ok(t, ValidateEvent(e))
		f(&e, "http://meet.google.com/abc")
		code(t, ValidateEvent(e), planner.CodeInvalid)
		f(&e, "javascript:alert(1)")
		code(t, ValidateEvent(e), planner.CodeInvalid)
		f(&e, "https://"+strings.Repeat("a", 2041))
		code(t, ValidateEvent(e), planner.CodeInvalid)
	}
}

func TestValidateEventFields(t *testing.T) {
	for name, mut := range map[string]func(*Event){
		"location":    func(e *Event) { e.Location = strings.Repeat("ж", 1001) },
		"description": func(e *Event) { e.Description = strings.Repeat("x", MaxDescriptionBytes+1) },
		"response":    func(e *Event) { e.Response = "declined" },
		"kind":        func(e *Event) { e.Kind = "working_location" },
		"color":       func(e *Event) { e.Color = "teal" },
		"utf8":        func(e *Event) { e.Title = "\xff" },
	} {
		e := timed()
		mut(&e)
		if r := ValidateEvent(e); r == nil || r.Code != planner.CodeInvalid {
			t.Errorf("%s: got %v, want CodeInvalid", name, r)
		}
	}
	e := timed()
	e.Color, e.Description, e.Location = "pink", strings.Repeat("x", MaxDescriptionBytes), strings.Repeat("ж", 1000)
	ok(t, ValidateEvent(e))
}

func TestClientUpdateOnlyHiddenAndColor(t *testing.T) {
	prev := cal()
	next := prev
	next.Hidden, next.Color = true, "green"
	ok(t, CheckClientUpdate(prev, next, ""))
	// A link's calendar may be renamed too, never to nothing.
	named := next
	named.Name = "Team"
	ok(t, CheckClientUpdate(prev, named, ProviderLink))
	for _, provider := range []string{ProviderGoogle, ProviderICloud} {
		if e := CheckClientUpdate(prev, named, provider); e == nil || e.Code != planner.CodeForbidden {
			t.Errorf("rename of %s: got %v, want CodeForbidden", provider, e)
		}
	}
	if named.Name = "  "; CheckClientUpdate(prev, named, ProviderLink) == nil {
		t.Error("renamed to nothing")
	}
	for name, mut := range map[string]func(*Calendar){
		"primary":    func(c *Calendar) { c.Primary = true },
		"access":     func(c *Calendar) { c.Access = AccessReader },
		"load state": func(c *Calendar) { c.LoadState = LoadOff },
		"sort key":   func(c *Calendar) { c.SortKey = "b" },
		"account":    func(c *Calendar) { c.AccountID = uuid.New() },
	} {
		n := prev
		mut(&n)
		if e := CheckClientUpdate(prev, n, ProviderLink); e == nil || e.Code != planner.CodeForbidden {
			t.Errorf("%s: got %v, want CodeForbidden", name, e)
		}
	}
}

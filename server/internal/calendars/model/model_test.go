package model

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestWindowAt(t *testing.T) {
	berlin, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 11, 27, 23, 30, 0, 0, berlin)
	w := WindowAt(now, berlin)
	if want := time.Date(2026, 8, 27, 0, 0, 0, 0, berlin); !w.From.Equal(want) {
		t.Errorf("From = %v, want %v", w.From, want)
	}
	if want := time.Date(2027, 11, 29, 0, 0, 0, 0, berlin); !w.To.Equal(want) {
		t.Errorf("To = %v, want %v (366 days after today, exclusive)", w.To, want)
	}
	// The same instant is another day in another zone.
	if w := WindowAt(now, time.UTC); !w.From.Equal(time.Date(2026, 8, 27, 0, 0, 0, 0, time.UTC)) {
		t.Errorf("UTC From = %v", w.From)
	}
	if w := WindowAt(now, nil); !w.From.Equal(time.Date(2026, 8, 27, 0, 0, 0, 0, time.UTC)) {
		t.Errorf("nil zone From = %v, want UTC", w.From)
	}
}

func TestWindowTouches(t *testing.T) {
	w := Window{From: time.Date(2026, 1, 10, 0, 0, 0, 0, time.UTC), To: time.Date(2026, 1, 20, 0, 0, 0, 0, time.UTC)}
	at := func(d, h int) time.Time { return time.Date(2026, 1, d, h, 0, 0, 0, time.UTC) }
	for _, c := range []struct {
		start, end time.Time
		want       bool
	}{
		{at(9, 10), at(9, 11), false},
		{at(9, 23), at(10, 1), true}, // straddles the start
		{at(9, 0), at(10, 0), false}, // ends exactly at the start
		{at(15, 9), at(15, 9), true}, // zero length inside
		{at(19, 23), at(20, 1), true},
		{at(20, 0), at(20, 1), false}, // starts at the exclusive end
		{at(5, 0), at(25, 0), true},   // covers it
	} {
		if got := w.Touches(c.start, c.end); got != c.want {
			t.Errorf("Touches(%v, %v) = %v, want %v", c.start, c.end, got, c.want)
		}
	}
}

func TestIDsStable(t *testing.T) {
	acc, acc2 := uuid.New(), uuid.New()
	if first, again := CalendarID(acc, "primary"), CalendarID(acc, "primary"); first != again {
		t.Fatal("calendar id not stable")
	}
	if CalendarID(acc, "primary") == CalendarID(acc2, "primary") || CalendarID(acc, "primary") == CalendarID(acc, "other") {
		t.Fatal("calendar id collides")
	}
	cal := CalendarID(acc, "primary")
	a := OccurrenceID(cal, "ev1", "2026-11-27T09:00:00Z")
	for _, other := range []uuid.UUID{
		OccurrenceID(cal, "ev1", "2026-11-28T09:00:00Z"),
		OccurrenceID(cal, "ev2", "2026-11-27T09:00:00Z"),
		OccurrenceID(CalendarID(acc2, "primary"), "ev1", "2026-11-27T09:00:00Z"),
		// the separator keeps parts apart: ("ev1x", "y") is not ("ev1", "xy")
		OccurrenceID(cal, "ev1\x1f2026", "11-27T09:00:00Z"),
	} {
		if a == other {
			t.Fatal("occurrence id collides")
		}
	}
	if a != OccurrenceID(cal, "ev1", "2026-11-27T09:00:00Z") || a.Version() != 5 {
		t.Fatal("occurrence id not a stable UUIDv5")
	}
}

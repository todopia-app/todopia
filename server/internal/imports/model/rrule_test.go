package model

import (
	"testing"
	"time"
	_ "time/tzdata"
)

func TestCanonicalRuleIn(t *testing.T) {
	moscow, err := time.LoadLocation("Europe/Moscow") // +03:00: 21:00Z is already the next day
	if err != nil {
		t.Fatal(err)
	}
	newYork, err := time.LoadLocation("America/New_York") // behind UTC: 02:00Z is still the day before
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name, raw string
		loc       *time.Location
		want      string
	}{
		{"a zone ahead of UTC", "FREQ=WEEKLY;BYDAY=TU,FR;UNTIL=20261231T210000Z", moscow, "FREQ=WEEKLY;BYDAY=TU,FR;UNTIL=20270101"},
		{"a zone behind UTC", "FREQ=DAILY;UNTIL=20270101T020000Z", newYork, "FREQ=DAILY;UNTIL=20261231"},
		{"UTC keeps the UTC date", "FREQ=DAILY;UNTIL=20261231T210000Z", time.UTC, "FREQ=DAILY;UNTIL=20261231"},
		{"a wall clock keeps its date", "FREQ=DAILY;UNTIL=20261231T210000", moscow, "FREQ=DAILY;UNTIL=20261231"},
		{"a date is a date", "FREQ=DAILY;UNTIL=20261231", moscow, "FREQ=DAILY;UNTIL=20261231"},
		{"an unreadable date-time keeps its date part", "FREQ=DAILY;UNTIL=20261231Txx", moscow, "FREQ=DAILY;UNTIL=20261231"},
	}
	for _, c := range cases {
		if got, err := CanonicalRuleIn(c.raw, c.loc); err != nil || got != c.want {
			t.Errorf("%s: CanonicalRuleIn(%q) = %q, %v; want %q", c.name, c.raw, got, err, c.want)
		}
	}
}

func TestCanonicalRule(t *testing.T) {
	ok := []struct{ name, raw, want string }{
		{"daily interval one", "FREQ=DAILY;INTERVAL=1", "FREQ=DAILY"},
		{"owner shape: weekly with WKST, UNTIL and INTERVAL=1", "FREQ=WEEKLY;WKST=MO;UNTIL=20261231T210000Z;INTERVAL=1;BYDAY=TU,FR", "FREQ=WEEKLY;BYDAY=TU,FR;UNTIL=20261231"},
		{"until as a date", "FREQ=DAILY;UNTIL=20270101", "FREQ=DAILY;UNTIL=20270101"},
		{"parts in any order", "BYDAY=MO;FREQ=WEEKLY;INTERVAL=3", "FREQ=WEEKLY;INTERVAL=3;BYDAY=MO"},
		{"weekdays sorted and unique", "FREQ=WEEKLY;BYDAY=FR,MO,FR", "FREQ=WEEKLY;BYDAY=MO,FR"},
		{"weekly fortnight keeps a Sunday week start", "FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,MO;WKST=SU", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;WKST=SU"},
		{"weekly fortnight drops the default week start", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;WKST=MO", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR"},
		{"week start of a single day is meaningless", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;WKST=SU", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO"},
		{"week start on a daily rule is meaningless", "FREQ=DAILY;WKST=SU", "FREQ=DAILY"},
		{"monthly day", "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15", "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15"},
		{"monthly last day", "FREQ=MONTHLY;BYMONTHDAY=-1", "FREQ=MONTHLY;BYMONTHDAY=-1"},
		{"monthly ordinal weekday", "FREQ=MONTHLY;BYDAY=-1FR", "FREQ=MONTHLY;BYDAY=-1FR"},
		{"yearly with count", "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=5;COUNT=3", "FREQ=YEARLY;BYMONTHDAY=5;BYMONTH=3;COUNT=3"},
		{"yearly plain, lower case, spaces", " freq = yearly ", "FREQ=YEARLY"},
		{"a zero-padded interval", "FREQ=DAILY;INTERVAL=02", "FREQ=DAILY;INTERVAL=2"},
		{"once", "FREQ=DAILY;COUNT=1", ""},
		{"once, whatever else", "FREQ=WEEKLY;BYDAY=MO;COUNT=1", ""},
	}
	for _, c := range ok {
		got, err := CanonicalRule(c.raw)
		if err != nil || got != c.want {
			t.Errorf("%s: CanonicalRule(%q) = %q, %v; want %q", c.name, c.raw, got, err, c.want)
		}
	}
	bad := []struct{ name, raw string }{
		{"empty", ""},
		{"selected dates", "ERULE:NAME=CUSTOM;BYDATE=20260105"},
		{"hourly", "FREQ=HOURLY"},
		{"a part without a value", "FREQ=DAILY;INTERVAL="},
		{"a part without a name", "FREQ=DAILY;=2"},
		{"no equals sign", "FREQ=DAILY;X"},
		{"repeated part", "FREQ=DAILY;FREQ=WEEKLY"},
		{"unknown part", "FREQ=WEEKLY;BYDAY=MO;BYSETPOS=2"},
		{"not a number", "FREQ=DAILY;INTERVAL=x"},
		{"count and until", "FREQ=DAILY;COUNT=3;UNTIL=20270101"},
		{"daily by day", "FREQ=DAILY;BYDAY=MO"},
		{"an unknown weekday", "FREQ=WEEKLY;BYDAY=XX"},
		{"two month days", "FREQ=MONTHLY;BYMONTHDAY=1,15"},
	}
	for _, c := range bad {
		if got, err := CanonicalRule(c.raw); err == nil {
			t.Errorf("%s: CanonicalRule(%q) = %q, nil; want an error", c.name, c.raw, got)
		}
	}
}

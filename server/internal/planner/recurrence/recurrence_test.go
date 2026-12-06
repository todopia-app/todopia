package recurrence_test

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"

	"todopia/server/internal/planner/recurrence"
)

// corpus is proto/testdata/recurrence/parse.json, shared with the web client (ADR 0017).
type corpus struct {
	Valid   []string `json:"valid"`
	Invalid []struct {
		Rule string `json:"rule"`
		Why  string `json:"why"`
	} `json:"invalid"`
}

func loadCorpus(t *testing.T) corpus {
	t.Helper()
	b, err := os.ReadFile("../../../../proto/testdata/recurrence/parse.json")
	if err != nil {
		t.Fatal(err)
	}
	var c corpus
	if err := json.Unmarshal(b, &c); err != nil {
		t.Fatal(err)
	}
	if len(c.Valid) < 30 || len(c.Invalid) < 40 {
		t.Fatalf("corpus too small: %d valid, %d invalid", len(c.Valid), len(c.Invalid))
	}
	return c
}

func TestParseCorpus(t *testing.T) {
	c := loadCorpus(t)
	for _, s := range c.Valid {
		r, err := recurrence.Parse(s)
		if err != nil {
			t.Errorf("%q: %v", s, err)
			continue
		}
		if got := r.String(); got != s {
			t.Errorf("%q: canonical form %q", s, got)
		}
	}
	for _, x := range c.Invalid {
		if r, err := recurrence.Parse(x.Rule); err == nil {
			t.Errorf("%q (%s): accepted as %+v", x.Rule, x.Why, r)
		}
	}
}

func TestParseFields(t *testing.T) {
	until := recurrence.Date{Year: 2026, Month: 12, Day: 31}
	for s, want := range map[string]recurrence.Rule{
		"FREQ=DAILY": {Freq: recurrence.FreqDaily, Interval: 1},
		"FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU;COUNT=4": {Freq: recurrence.FreqWeekly, Interval: 2,
			ByDay: []recurrence.Weekday{recurrence.Monday, recurrence.Thursday}, Wkst: recurrence.Sunday, Count: 4},
		"FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20261231": {Freq: recurrence.FreqMonthly, Interval: 1,
			Nth: &recurrence.Nth{N: -1, Weekday: recurrence.Friday}, Until: &until},
		"FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=-1": {Freq: recurrence.FreqMonthly, Interval: 3, MonthDay: -1},
		"FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2":   {Freq: recurrence.FreqYearly, Interval: 1, MonthDay: 29, Month: 2},
	} {
		got, err := recurrence.Parse(s)
		if err != nil {
			t.Fatalf("%q: %v", s, err)
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%q: got %+v, want %+v", s, got, want)
		}
		if want.String() != s {
			t.Errorf("%+v formats as %q, want %q", want, want.String(), s)
		}
	}
}

func TestParseLimits(t *testing.T) {
	for s, ok := range map[string]bool{
		"FREQ=DAILY;INTERVAL=0": false, "FREQ=DAILY;INTERVAL=2": true, "FREQ=DAILY;INTERVAL=99": true, "FREQ=DAILY;INTERVAL=100": false,
		"FREQ=DAILY;COUNT=0": false, "FREQ=DAILY;COUNT=1": true, "FREQ=DAILY;COUNT=999": true, "FREQ=DAILY;COUNT=1000": false,
		"FREQ=DAILY;UNTIL=20260228": true, "FREQ=DAILY;UNTIL=20260229": false, "FREQ=DAILY;UNTIL=20280229": true, "FREQ=DAILY;UNTIL=20260231": false,
		"FREQ=MONTHLY;BYMONTHDAY=31": true, "FREQ=MONTHLY;BYMONTHDAY=32": false, "FREQ=MONTHLY;BYMONTHDAY=-1": true,
		"FREQ=MONTHLY;BYDAY=4MO": true, "FREQ=MONTHLY;BYDAY=5MO": false, "FREQ=MONTHLY;BYDAY=-1MO": true,
		"FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2": true, "FREQ=YEARLY;BYMONTHDAY=30;BYMONTH=2": false,
		"FREQ=YEARLY;BYMONTHDAY=30;BYMONTH=4": true, "FREQ=YEARLY;BYMONTHDAY=31;BYMONTH=4": false,
		"FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU;WKST=SU": true, "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;WKST=SU": false,
		"FREQ=WEEKLY;BYDAY=MO,TU;WKST=SU":            false,
		"FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU;WKST=MO": false,
	} {
		if _, err := recurrence.Parse(s); (err == nil) != ok {
			t.Errorf("%q: ok=%v, err=%v", s, ok, err)
		}
	}
	if _, err := recurrence.Parse(strings.Repeat("FREQ=DAILY;", 1000) + "COUNT=1"); err == nil {
		t.Error("a long repeated rule must fail")
	}
}

func TestSimple(t *testing.T) {
	for s, want := range map[string]bool{
		"FREQ=DAILY": true, "FREQ=DAILY;INTERVAL=3;COUNT=5": true, "FREQ=WEEKLY;INTERVAL=2": true,
		"FREQ=MONTHLY;UNTIL=20271231": true, "FREQ=YEARLY;INTERVAL=4": true,
		"FREQ=WEEKLY;BYDAY=MO": false, "FREQ=MONTHLY;BYMONTHDAY=16": false, "FREQ=MONTHLY;BYDAY=-1FR": false,
		"FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11": false,
	} {
		r, err := recurrence.Parse(s)
		if err != nil {
			t.Fatalf("%q: %v", s, err)
		}
		if r.Simple() != want {
			t.Errorf("%q: Simple() = %v", s, r.Simple())
		}
	}
}

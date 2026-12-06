package recurrence_test

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"todopia/server/internal/planner/recurrence"
)

// ExpandCase is a case of proto/testdata/recurrence/expand.json, shared with the web client
// (M5b spec §4.1, ADR 0017; the server's twin of model/recurrence since M5c, ADR 0018).
type ExpandCase struct {
	Name    string   `json:"name"`
	Rule    string   `json:"rule"`
	Mode    string   `json:"mode"`
	Anchor  string   `json:"anchor"`
	Exdates []string `json:"exdates"`
	Future  []string `json:"future"`
	Next    []struct {
		After string  `json:"after"`
		Is    *string `json:"is"`
	} `json:"next"`
	AddInterval []struct {
		From string `json:"from"`
		Is   string `json:"is"`
	} `json:"addInterval"`
}

func loadExpand(t *testing.T) []ExpandCase {
	t.Helper()
	b, err := os.ReadFile("../../../../proto/testdata/recurrence/expand.json")
	if err != nil {
		t.Fatal(err)
	}
	var c struct {
		Cases []ExpandCase `json:"cases"`
	}
	if err := json.Unmarshal(b, &c); err != nil {
		t.Fatal(err)
	}
	if len(c.Cases) < 25 {
		t.Fatalf("corpus too small: %d cases", len(c.Cases))
	}
	return c.Cases
}

func day(t *testing.T, s string) recurrence.Day {
	t.Helper()
	d, err := recurrence.ParseDay(s)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

// The `next` and `addInterval` answers of every case; `future` goes through planner/series (the
// occurrence walk: COUNT, exdates, the mode), in series_test.go.
func TestExpandCorpus(t *testing.T) {
	for _, c := range loadExpand(t) {
		t.Run(c.Name, func(t *testing.T) {
			r, err := recurrence.Parse(c.Rule)
			if err != nil {
				t.Fatal(err)
			}
			anchor := day(t, c.Anchor)
			for _, n := range c.Next {
				got, ok := r.Next(anchor, day(t, n.After))
				switch {
				case n.Is == nil && ok:
					t.Errorf("next after %s: %s, want none", n.After, got)
				case n.Is != nil && (!ok || got != day(t, *n.Is)):
					t.Errorf("next after %s: %s (%v), want %s", n.After, got, ok, *n.Is)
				}
			}
			for _, a := range c.AddInterval {
				got := r.AddInterval(day(t, a.From))
				if got.String() != a.Is {
					t.Errorf("addInterval from %s: %s, want %s", a.From, got, a.Is)
				}
				// The completion advance (model/repeat nextStart): COUNT=1 or past UNTIL ends the series instead.
				if c.Mode == "completion" && (r.Count == 1 || func() bool { u, ok := r.UntilDay(); return ok && got > u }()) {
					t.Errorf("addInterval from %s: the corpus expects %s, but the series would end", a.From, a.Is)
				}
			}
		})
	}
}

// Matches and Next agree: a day matches exactly when stepping from the day before lands on it (UNTIL
// dropped, since Matches ignores it), over more than two years around the anchor.
func TestMatchesAgreesWithNext(t *testing.T) {
	for _, c := range loadExpand(t) {
		r, err := recurrence.Parse(c.Rule)
		if err != nil {
			t.Fatal(err)
		}
		r.Until, r.Count = nil, 0
		anchor := day(t, c.Anchor)
		for d := anchor - 400; d <= anchor+800; d++ {
			n, ok := r.Next(anchor, d-1)
			if want := ok && n == d; r.Matches(anchor, d) != want {
				t.Errorf("%s: Matches(%s) = %v, Next(%s) = %s (%v)", c.Name, d, !want, d-1, n, ok)
			}
		}
	}
}

func TestNextGivesUp(t *testing.T) {
	// 29 February every 4 years from a common year never comes: 1 000 periods, then none.
	r, err := recurrence.Parse("FREQ=YEARLY;INTERVAL=4;BYMONTHDAY=29;BYMONTH=2")
	if err != nil {
		t.Fatal(err)
	}
	if d, ok := r.Next(recurrence.DayOf(2027, 2, 28), recurrence.DayOf(2027, 3, 1)); ok {
		t.Errorf("got %s, want none", d)
	}
	// UNTIL is inclusive.
	r, _ = recurrence.Parse("FREQ=DAILY;UNTIL=20261120")
	a := recurrence.DayOf(2026, 11, 16)
	if d, ok := r.Next(a, recurrence.DayOf(2026, 11, 19)); !ok || d.String() != "2026-11-20" {
		t.Errorf("got %s (%v), want 2026-11-20", d, ok)
	}
	if d, ok := r.Next(a, recurrence.DayOf(2026, 11, 20)); ok {
		t.Errorf("got %s, want none after UNTIL", d)
	}
}

// The civil helpers against time.Date for every day within ±100 000 days of 2026-01-01.
func TestCivilHelpers(t *testing.T) {
	base := recurrence.DayOf(2026, 1, 1)
	epoch := time.Date(1970, 1, 1, 0, 0, 0, 0, time.UTC)
	if want := int(epoch.AddDate(56, 0, 0).Sub(epoch).Hours() / 24); int(base) != want {
		t.Fatalf("DayOf(2026, 1, 1) = %d, want %d", base, want)
	}
	for i := -100_000; i <= 100_000; i++ {
		d := base + recurrence.Day(i)
		tm := epoch.AddDate(0, 0, int(d))
		y, m, dd := d.Civil()
		if y != tm.Year() || m != int(tm.Month()) || dd != tm.Day() {
			t.Fatalf("%d: Civil() = %d-%d-%d, want %s", d, y, m, dd, tm.Format(time.DateOnly))
		}
		if got := recurrence.DayOf(tm.Year(), int(tm.Month()), tm.Day()); got != d {
			t.Fatalf("DayOf(%s) = %d, want %d", tm.Format(time.DateOnly), got, d)
		}
		wd := int(tm.Weekday())
		if wd == 0 {
			wd = 7
		}
		if d.Weekday() != recurrence.Weekday(wd) {
			t.Fatalf("%s: Weekday() = %d, want %d", tm.Format(time.DateOnly), d.Weekday(), wd)
		}
		s := tm.Format(time.DateOnly)
		if d.String() != s {
			t.Fatalf("%d: String() = %q, want %q", d, d.String(), s)
		}
		if p, err := recurrence.ParseDay(s); err != nil || p != d {
			t.Fatalf("ParseDay(%q) = %d, %v", s, p, err)
		}
	}
}

func TestDayOfOverflows(t *testing.T) {
	// No validation: day 0 is the last day of the month before, day 32 runs into the next.
	for _, c := range []struct {
		y, m, d int
		want    string
	}{{2026, 3, 0, "2026-02-28"}, {2028, 3, 0, "2028-02-29"}, {2026, 1, 32, "2026-02-01"}, {2026, 12, 32, "2027-01-01"}} {
		if got := recurrence.DayOf(c.y, c.m, c.d).String(); got != c.want {
			t.Errorf("DayOf(%d, %d, %d) = %s, want %s", c.y, c.m, c.d, got, c.want)
		}
	}
	r, _ := recurrence.Parse("FREQ=DAILY;UNTIL=20261116")
	if u, ok := r.UntilDay(); !ok || u.String() != "2026-11-16" {
		t.Errorf("UntilDay() = %s (%v)", u, ok)
	}
	if _, ok := (recurrence.Rule{Freq: recurrence.FreqDaily, Interval: 1}).UntilDay(); ok {
		t.Error("UntilDay() without UNTIL")
	}
}

func TestParseDayRefuses(t *testing.T) {
	for _, s := range []string{"", "2026-02-29", "2026-02-31", "2026-13-01", "2026-00-10", "2026-1-01", "2026/01/01", "20260101", " 2026-01-01", "2026-01-01T00:00", "+026-01-01", "-026-01-01"} {
		if d, err := recurrence.ParseDay(s); err == nil {
			t.Errorf("ParseDay(%q) = %s, want an error", s, d)
		}
	}
	if d, err := recurrence.ParseDay("2028-02-29"); err != nil || d.String() != "2028-02-29" {
		t.Errorf("ParseDay(2028-02-29) = %s, %v", d, err)
	}
}

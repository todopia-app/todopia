package expand

import (
	"fmt"
	"math/rand/v2"
	"sort"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/calendars/model"
)

// TestExpandProperties checks seeded random daily, weekly and monthly rules against a naive
// reference that walks every day of the window on the series' wall clock.
func TestExpandProperties(t *testing.T) {
	days := []time.Weekday{time.Sunday, time.Monday, time.Tuesday, time.Wednesday, time.Thursday, time.Friday, time.Saturday}
	codes := []string{"SU", "MO", "TU", "WE", "TH", "FR", "SA"}
	zones := []*time.Location{berlin, ny, sydney, time.UTC}
	for seed := uint64(1); seed <= 300; seed++ {
		r := rand.New(rand.NewPCG(seed, 7))
		loc := zones[r.IntN(len(zones))]
		start := time.Date(2026, time.Month(1+r.IntN(12)), 1+r.IntN(28), 6+r.IntN(16), 15*r.IntN(4), 0, 0, loc) // 06:00-21:45: no DST gap
		var rule string
		var matches func(day time.Time) bool
		switch r.IntN(3) {
		case 0:
			n := 1 + r.IntN(4)
			rule = fmt.Sprintf("RRULE:FREQ=DAILY;INTERVAL=%d", n)
			matches = func(d time.Time) bool { return daysBetween(start, d)%n == 0 }
		case 1:
			var picked []string
			set := map[time.Weekday]bool{}
			for i, wd := range days {
				if r.IntN(3) == 0 {
					picked, set[wd] = append(picked, codes[i]), true
				}
			}
			if len(picked) == 0 {
				picked, set[start.Weekday()] = []string{codes[start.Weekday()]}, true
			}
			rule = "RRULE:FREQ=WEEKLY;BYDAY=" + strings.Join(picked, ",")
			matches = func(d time.Time) bool { return set[d.Weekday()] }
		default:
			md := 1 + r.IntN(28)
			rule = fmt.Sprintf("RRULE:FREQ=MONTHLY;BYMONTHDAY=%d", md)
			matches = func(d time.Time) bool { return d.Day() == md }
		}
		w := model.WindowAt(start.AddDate(0, 0, r.IntN(200)), loc)
		got := expand(t, w, timed("p", start, 30*time.Minute, loc.String(), rule))
		var want []string
		for d := time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, loc); d.Before(w.To); d = d.AddDate(0, 0, 1) {
			at := time.Date(d.Year(), d.Month(), d.Day(), start.Hour(), start.Minute(), 0, 0, loc)
			if at.Before(start) || !matches(d) || !w.Touches(at, at.Add(30*time.Minute)) {
				continue
			}
			want = append(want, at.Format(time.RFC3339))
		}
		have := make([]string, len(got))
		for i, o := range got {
			have[i] = o.StartAt.In(loc).Format(time.RFC3339)
		}
		sort.Strings(want)
		sort.Strings(have)
		if strings.Join(have, " ") != strings.Join(want, " ") {
			t.Fatalf("seed %d, %s from %v in %s:\n have %v\n want %v", seed, rule, start, loc, have, want)
		}
	}
}

// daysBetween counts calendar days from a's date to b's date on their wall clock.
func daysBetween(a, b time.Time) int {
	da := time.Date(a.Year(), a.Month(), a.Day(), 0, 0, 0, 0, time.UTC)
	db := time.Date(b.Year(), b.Month(), b.Day(), 0, 0, 0, 0, time.UTC)
	return int(db.Sub(da).Hours() / 24)
}

func BenchmarkExpandDense(b *testing.B) {
	var src []model.SourceEvent
	base := time.Date(2026, 9, 7, 9, 0, 0, 0, berlin)
	for i := range 30 {
		id := fmt.Sprintf("m%d", i)
		start := base.AddDate(0, 0, i%5).Add(time.Duration(i) * 15 * time.Minute)
		src = append(src, timed(id, start, 30*time.Minute, "Europe/Berlin", "RRULE:FREQ=WEEKLY"))
		for k := range 20 {
			orig := start.AddDate(0, 0, 7*(k+1))
			x := exception(id, orig.UTC().Format(time.RFC3339), orig.Add(2*time.Hour), 30*time.Minute)
			x.ProviderID = fmt.Sprintf("%s_%d", id, k)
			src = append(src, x)
		}
	}
	w := model.WindowAt(time.Date(2026, 11, 27, 12, 0, 0, 0, berlin), berlin)
	b.ResetTimer()
	for range b.N {
		if _, err := Expand(cal, src, w, 10_000); err != nil {
			b.Fatal(err)
		}
	}
}

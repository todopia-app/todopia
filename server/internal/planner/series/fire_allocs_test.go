package series_test

import (
	"testing"
	"time"

	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
)

// fireCase is one of the fires' worst cases: run does it once, having checked where it lands.
type fireCase struct {
	name string
	run  func()
	// allocs is what one run allocates; one more per occurrence walked would be dozens.
	allocs float64
}

// benchTimed is a daily-period timed series at 10:00 Berlin from 2026-11-17.
func benchTimed(rule string) task.Task {
	s, e := time.Date(2026, 11, 17, 9, 0, 0, 0, time.UTC), time.Date(2026, 11, 17, 9, 30, 0, 0, time.UTC)
	return task.Task{Status: task.StatusTodo, ScheduleKind: task.ScheduleTimed, StartAt: &s, EndAt: &e,
		TZ: "Europe/Berlin", RRule: rule, RepeatMode: task.RepeatDue}
}

// fireCases (spec M5c §11.2; 50 µs each is the target):
//   - the spec's: a yearly 29 February series every 4 years with "28 days
//     before", asked right at the anchor's fire, so the search starts four weeks
//     back and walks to the next occurrence, four years on;
//   - the walk's worst: a daily (and a weekly every-day) timed series with
//     "28 days before", whose search walks about 57 occurrences;
//   - Desired with 5 long reminders on the daily series (one apply's work per task).
func fireCases(tb testing.TB) []fireCase {
	tb.Helper()
	zone, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		tb.Fatal(err)
	}
	next := func(tk task.Task, r reminder.Reminder, after time.Time, want string) func() {
		if e, ok := series.NextFire(tk, r, zone, after); !ok || e.Occurrence.String() != want {
			tb.Fatalf("got %+v (%v), want the occurrence %s", e, ok, want)
		}
		return func() { series.NextFire(tk, r, zone, after) }
	}
	leap := task.Date{Year: 2028, Month: time.February, Day: 29}
	yearly := task.Task{Status: task.StatusTodo, ScheduleKind: task.ScheduleAllDay, StartDate: &leap, EndDate: &leap,
		RRule: "FREQ=YEARLY;INTERVAL=4;BYMONTHDAY=29;BYMONTH=2", RepeatMode: task.RepeatDue}
	at := time.Date(2026, 11, 17, 9, 0, 0, 0, time.UTC)
	daily := benchTimed("FREQ=DAILY")
	daily.Reminders = []reminder.Reminder{before(40320), before(20160), before(10080), before(2880), before(1440)}
	if got := series.Desired(daily, zone, at, nil); len(got) != 5 {
		tb.Fatalf("got %+v, want 5 rows", got)
	}
	return []fireCase{
		// The anchor's fire: 2028-02-01 09:00 Berlin.
		{"yearly 29 Feb, interval 4, d28m540", next(yearly, onDay(28, 540), time.Date(2028, 2, 1, 8, 0, 0, 0, time.UTC), "2032-02-29"), 10},
		{"daily timed, b40320", next(daily, before(40320), at, "2026-12-16"), 9},
		{"weekly MO..SU timed, b40320", next(benchTimed("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU"), before(40320), at, "2026-12-16"), 13},
		{"Desired, 5 reminders, daily timed", func() { series.Desired(daily, zone, at, nil) }, 31},
	}
}

func BenchmarkFires(b *testing.B) {
	for _, c := range fireCases(b) {
		b.Run(c.name, func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				c.run()
			}
		})
	}
}

// TestFiresAllocate: the worst cases walk the occurrences without building them.
func TestFiresAllocate(t *testing.T) {
	for _, c := range fireCases(t) {
		if n := testing.AllocsPerRun(100, c.run); n > c.allocs {
			t.Errorf("%s: %v allocations, at most %v", c.name, n, c.allocs)
		}
	}
}

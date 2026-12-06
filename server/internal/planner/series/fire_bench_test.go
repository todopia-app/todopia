package series_test

import (
	"testing"
	"time"

	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
)

type fireBench struct {
	name string
	run  func(b *testing.B)
}

func benchZone(b *testing.B) *time.Location {
	zone, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		b.Fatal(err)
	}
	return zone
}

// benchTimed is a daily-period timed series at 10:00 Berlin from 2026-11-17.
func benchTimed(rule string) task.Task {
	s, e := time.Date(2026, 11, 17, 9, 0, 0, 0, time.UTC), time.Date(2026, 11, 17, 9, 30, 0, 0, time.UTC)
	return task.Task{Status: task.StatusTodo, ScheduleKind: task.ScheduleTimed, StartAt: &s, EndAt: &e,
		TZ: "Europe/Berlin", RRule: rule, RepeatMode: task.RepeatDue}
}

// benchNextFire times NextFire on tk after `after`, first checking it lands on want.
func benchNextFire(tk task.Task, r reminder.Reminder, after time.Time, want string) func(b *testing.B) {
	return func(b *testing.B) {
		zone := benchZone(b)
		if e, ok := series.NextFire(tk, r, zone, after); !ok || e.Occurrence.String() != want {
			b.Fatalf("got %+v (%v), want the occurrence %s", e, ok, want)
		}
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			series.NextFire(tk, r, zone, after)
		}
	}
}

// fireBenches are the budget's cases (spec M5c §11.2, ≤ 50 µs each):
//   - the spec's: a yearly 29 February series every 4 years with "28 days
//     before", asked right at the anchor's fire, so the search starts four weeks
//     back and walks to the next occurrence, four years on;
//   - the walk's worst: a daily (and a weekly every-day) timed series with
//     "28 days before", whose search walks about 57 occurrences;
//   - Desired with 5 long reminders on the daily series (one apply's work per task).
func fireBenches() []fireBench {
	leap := task.Date{Year: 2028, Month: time.February, Day: 29}
	yearly := task.Task{Status: task.StatusTodo, ScheduleKind: task.ScheduleAllDay, StartDate: &leap, EndDate: &leap,
		RRule: "FREQ=YEARLY;INTERVAL=4;BYMONTHDAY=29;BYMONTH=2", RepeatMode: task.RepeatDue}
	at := time.Date(2026, 11, 17, 9, 0, 0, 0, time.UTC)
	daily := benchTimed("FREQ=DAILY")
	daily.Reminders = []reminder.Reminder{before(40320), before(20160), before(10080), before(2880), before(1440)}
	return []fireBench{
		// The anchor's fire: 2028-02-01 09:00 Berlin.
		{"yearly 29 Feb, interval 4, d28m540", benchNextFire(yearly, onDay(28, 540), time.Date(2028, 2, 1, 8, 0, 0, 0, time.UTC), "2032-02-29")},
		{"daily timed, b40320", benchNextFire(daily, before(40320), at, "2026-12-16")},
		{"weekly MO..SU timed, b40320", benchNextFire(benchTimed("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU"), before(40320), at, "2026-12-16")},
		{"Desired, 5 reminders, daily timed", func(b *testing.B) {
			zone := benchZone(b)
			if got := series.Desired(daily, zone, at, nil); len(got) != 5 {
				b.Fatalf("got %+v, want 5 rows", got)
			}
			b.ReportAllocs()
			b.ResetTimer()
			for b.Loop() {
				series.Desired(daily, zone, at, nil)
			}
		}},
	}
}

func BenchmarkFires(b *testing.B) {
	for _, c := range fireBenches() {
		b.Run(c.name, c.run)
	}
}

// TestNextFireBudget: each of the fires' worst cases <= 50 µs/op (spec M5c §11.2).
func TestNextFireBudget(t *testing.T) {
	for _, c := range fireBenches() {
		res := testing.Benchmark(c.run)
		if res.N == 0 {
			t.Fatalf("%s: the benchmark did not run", c.name)
		}
		per := time.Duration(res.NsPerOp())
		t.Logf("%s: %v/op, %d allocs/op over %d runs", c.name, per, res.AllocsPerOp(), res.N)
		if per > 50*time.Microsecond {
			t.Errorf("%s: %v/op exceeds 50µs", c.name, per)
		}
	}
}

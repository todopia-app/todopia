package series_test

import (
	"reflect"
	"testing"
	"time"

	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
)

func berlin(t *testing.T) *time.Location {
	t.Helper()
	loc, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		t.Fatal(err)
	}
	return loc
}

func before(m int) reminder.Reminder { return reminder.Reminder{Kind: reminder.Timed, BeforeMin: m} }

func onDay(days, minute int) reminder.Reminder {
	return reminder.Reminder{Kind: reminder.AllDay, DaysBefore: days, Minute: minute}
}

func utc(i time.Time) string { return i.UTC().Format(time.RFC3339) }

func TestFireAt(t *testing.T) {
	zone := berlin(t)
	done := timed(t, "", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin")
	done.Status = task.StatusDone
	trashed := timed(t, "", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin")
	trashed.DeletedAt = &time.Time{}
	daily := timed(t, "FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin", "2026-11-24")
	cases := []struct {
		name string
		t    task.Task
		day  string
		r    reminder.Reminder
		zone *time.Location
		want string // "" = no fire
	}{
		{"timed 15 min before", timed(t, "", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin"), "2026-11-23", before(15), zone, "2026-11-23T08:45:00Z"},
		{"timed needs no zone", timed(t, "", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin"), "2026-11-23", before(0), nil, "2026-11-23T09:00:00Z"},
		{"all-day the day before at 09:00", allDay(t, "", "2026-11-23", "2026-11-23"), "2026-11-23", onDay(1, 540), zone, "2026-11-22T08:00:00Z"},
		{"all-day in the spring gap moves forward", allDay(t, "", "2026-03-29", "2026-03-29"), "2026-03-29", onDay(0, 150), zone, "2026-03-29T01:30:00Z"},
		{"timed in the fall overlap takes the earlier", timed(t, "FREQ=DAILY", "2026-10-24T00:30:00Z", "2026-10-24T01:00:00Z", "Europe/Berlin"), "2026-10-25", before(0), zone, "2026-10-25T00:30:00Z"},
		{"all-day in the fall overlap takes the earlier", allDay(t, "", "2026-10-25", "2026-10-25"), "2026-10-25", onDay(0, 150), zone, "2026-10-25T00:30:00Z"},
		{"all-day without a zone", allDay(t, "", "2026-11-23", "2026-11-23"), "2026-11-23", onDay(0, 540), nil, ""},
		{"timed reminder on an all-day task", allDay(t, "", "2026-11-23", "2026-11-23"), "2026-11-23", before(15), zone, ""},
		{"all-day reminder on a timed task", timed(t, "", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin"), "2026-11-23", onDay(0, 540), zone, ""},
		{"a plain task's other day", timed(t, "", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin"), "2026-11-24", before(15), zone, ""},
		{"done", done, "2026-11-23", before(15), zone, ""},
		{"trashed", trashed, "2026-11-23", before(15), zone, ""},
		{"a series' anchor", daily, "2026-11-23", before(15), zone, "2026-11-23T08:45:00Z"},
		{"a series' later occurrence", daily, "2026-11-25", before(15), zone, "2026-11-25T08:45:00Z"},
		{"a series' exdate", daily, "2026-11-24", before(15), zone, ""},
		{"before a series' anchor", daily, "2026-11-22", before(15), zone, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, ok := series.FireAt(c.t, day(t, c.day), c.r, c.zone)
			switch {
			case c.want == "" && ok:
				t.Fatalf("fires at %s, want none", utc(got))
			case c.want != "" && !ok:
				t.Fatalf("no fire, want %s", c.want)
			case c.want != "" && !got.Equal(instant(t, c.want)):
				t.Fatalf("fires at %s, want %s", utc(got), c.want)
			}
		})
	}
}

func TestNextFire(t *testing.T) {
	zone := berlin(t)
	plain := timed(t, "", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin")
	weekly := timed(t, "FREQ=WEEKLY;COUNT=4", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin", "2026-11-30")
	completion := timed(t, "FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin")
	completion.RepeatMode = task.RepeatCompletion
	overdue := timed(t, "FREQ=DAILY", "2026-11-20T09:00:00Z", "2026-11-20T10:00:00Z", "Europe/Berlin")
	twice := timed(t, "FREQ=DAILY;COUNT=2", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin")
	yearly := allDay(t, "FREQ=YEARLY", "2027-01-10", "2027-01-10")
	done := timed(t, "FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin")
	done.Status = task.StatusDone
	trashed := timed(t, "FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin")
	trashed.DeletedAt = &time.Time{}
	unscheduled := task.Task{Status: task.StatusTodo, ScheduleKind: task.ScheduleNone}
	cases := []struct {
		name      string
		t         task.Task
		r         reminder.Reminder
		zone      *time.Location
		after     string
		occ, fire string // "" = none
	}{
		{"plain, before its fire", plain, before(15), zone, "2026-11-23T08:00:00Z", "2026-11-23", "2026-11-23T08:45:00Z"},
		{"plain, at its fire", plain, before(15), zone, "2026-11-23T08:45:00Z", "", ""},
		{"plain, after its fire", plain, before(15), zone, "2026-11-23T08:50:00Z", "", ""},
		{"multi-day all-day reminds of its start", allDay(t, "", "2026-11-23", "2026-11-25"), onDay(0, 540), zone, "2026-11-20T00:00:00Z", "2026-11-23", "2026-11-23T08:00:00Z"},
		{"multi-day all-day, start passed", allDay(t, "", "2026-11-23", "2026-11-25"), onDay(0, 540), zone, "2026-11-23T08:00:00Z", "", ""},
		{"all-day without a zone", allDay(t, "", "2026-11-23", "2026-11-23"), onDay(0, 540), nil, "2026-11-20T00:00:00Z", "", ""},
		{"all-day series without a zone", yearly, onDay(0, 540), nil, "2026-11-20T00:00:00Z", "", ""},
		{"weekly: the anchor", weekly, before(15), zone, "2026-11-23T08:00:00Z", "2026-11-23", "2026-11-23T08:45:00Z"},
		{"weekly: past the exdate", weekly, before(15), zone, "2026-11-23T08:45:00Z", "2026-12-07", "2026-12-07T08:45:00Z"},
		{"weekly: the last by COUNT", weekly, before(15), zone, "2026-12-07T08:45:00Z", "2026-12-14", "2026-12-14T08:45:00Z"},
		{"weekly: after COUNT", weekly, before(15), zone, "2026-12-14T08:45:00Z", "", ""},
		{"completion: the anchor", completion, before(15), zone, "2026-11-23T08:00:00Z", "2026-11-23", "2026-11-23T08:45:00Z"},
		{"completion: the anchor only", completion, before(15), zone, "2026-11-23T08:45:00Z", "", ""},
		{"overdue current occurrence", overdue, before(15), zone, "2026-11-23T12:00:00Z", "2026-11-24", "2026-11-24T08:45:00Z"},
		{"28 days before across a year end", yearly, onDay(28, 540), zone, "2026-12-01T00:00:00Z", "2027-01-10", "2026-12-13T08:00:00Z"},
		{"28 days before, the next year", yearly, onDay(28, 540), zone, "2026-12-13T08:00:00Z", "2028-01-10", "2027-12-13T08:00:00Z"},
		{"COUNT=2: the last", twice, before(15), zone, "2026-11-24T08:44:00Z", "2026-11-24", "2026-11-24T08:45:00Z"},
		{"COUNT=2: after the last", twice, before(15), zone, "2026-11-24T08:45:00Z", "", ""},
		{"done", done, before(15), zone, "2026-11-01T00:00:00Z", "", ""},
		{"trashed", trashed, before(15), zone, "2026-11-01T00:00:00Z", "", ""},
		{"unscheduled", unscheduled, before(15), zone, "2026-11-01T00:00:00Z", "", ""},
		{"the other kind", plain, onDay(0, 540), zone, "2026-11-01T00:00:00Z", "", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e, ok := series.NextFire(c.t, c.r, c.zone, instant(t, c.after))
			if c.occ == "" {
				if ok {
					t.Fatalf("got %s at %s, want none", e.Occurrence, utc(e.FireAt))
				}
				return
			}
			want := series.Entry{Code: c.r.Code(), Occurrence: day(t, c.occ), FireAt: instant(t, c.fire)}
			if !ok || e.Code != want.Code || e.Occurrence != want.Occurrence || !e.FireAt.Equal(want.FireAt) {
				t.Fatalf("got %+v (%v), want %s at %s", e, ok, c.occ, c.fire)
			}
			if e.FireAt.Location() != time.UTC {
				t.Errorf("fire in %v, want UTC", e.FireAt.Location())
			}
		})
	}
}

// steps follows NextFire from after, n times, each step from the previous fire.
func steps(t *testing.T, tk task.Task, r reminder.Reminder, zone *time.Location, after time.Time, n int) []series.Entry {
	t.Helper()
	var out []series.Entry
	for range n {
		e, ok := series.NextFire(tk, r, zone, after)
		if !ok {
			t.Fatalf("no fire after %s", utc(after))
		}
		if !e.FireAt.After(after) {
			t.Fatalf("fire %s not after %s", utc(e.FireAt), utc(after))
		}
		out = append(out, e)
		after = e.FireAt
	}
	return out
}

// Review Focus 1: a reminder reaching further than the series' period — every
// fire comes, in order, none skipped.
func TestNextFireReachesPastThePeriod(t *testing.T) {
	zone := berlin(t)
	t.Run("daily, 2 days before", func(t *testing.T) {
		tk := timed(t, "FREQ=DAILY", "2026-11-17T09:00:00Z", "2026-11-17T09:30:00Z", "Europe/Berlin")
		got := steps(t, tk, before(2880), zone, instant(t, "2026-11-17T09:00:00Z"), 20)
		for i, e := range got {
			occ := day(t, "2026-11-20") + recurrence.Day(i)
			fire := instant(t, "2026-11-18T09:00:00Z").AddDate(0, 0, i)
			if e.Occurrence != occ || !e.FireAt.Equal(fire) {
				t.Fatalf("step %d: %s at %s, want %s at %s", i, e.Occurrence, utc(e.FireAt), occ, utc(fire))
			}
		}
	})
	t.Run("weekly all-day, 28 days before", func(t *testing.T) {
		tk := allDay(t, "FREQ=WEEKLY", "2026-11-17", "2026-11-17")
		got := steps(t, tk, onDay(28, 540), zone, instant(t, "2026-11-17T07:00:00Z"), 6)
		for i, e := range got {
			occ := day(t, "2026-12-15") + recurrence.Day(7*i) // four occurrences ahead of the anchor
			fire := instant(t, "2026-11-17T08:00:00Z").AddDate(0, 0, 7*i)
			if e.Occurrence != occ || !e.FireAt.Equal(fire) {
				t.Fatalf("step %d: %s at %s, want %s at %s", i, e.Occurrence, utc(e.FireAt), occ, utc(fire))
			}
		}
	})
	t.Run("timed daily across the spring gap", func(t *testing.T) {
		tk := timed(t, "FREQ=DAILY", "2026-03-27T01:30:00Z", "2026-03-27T02:00:00Z", "Europe/Berlin")
		got := steps(t, tk, before(0), zone, instant(t, "2026-03-27T01:00:00Z"), 5)
		wall := []string{"02:30", "02:30", "03:30", "02:30", "02:30"}
		for i, e := range got {
			occ := day(t, "2026-03-27") + recurrence.Day(i)
			if e.Occurrence != occ || e.FireAt.In(zone).Format("15:04") != wall[i] {
				t.Errorf("step %d: %s at %s, want %s at %s local", i, e.Occurrence, e.FireAt.In(zone).Format(time.RFC3339), occ, wall[i])
			}
		}
	})
}

func TestDesired(t *testing.T) {
	zone := berlin(t)
	now := instant(t, "2026-11-23T08:50:00Z")
	t.Run("keep-due across a title change", func(t *testing.T) {
		tk := timed(t, "", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin")
		tk.Reminders = []reminder.Reminder{before(15)}
		// A row read back from the database, in another location: kept, in UTC.
		row := series.Entry{Code: "b15", Occurrence: day(t, "2026-11-23"), FireAt: instant(t, "2026-11-23T08:45:00Z").In(zone)}
		tk.Title = "renamed"
		got := series.Desired(tk, zone, now, map[string]series.Entry{"b15": row})
		want := []series.Entry{{Code: "b15", Occurrence: day(t, "2026-11-23"), FireAt: instant(t, "2026-11-23T08:45:00Z")}}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("got %+v, want the row unchanged in UTC", got)
		}
	})
	t.Run("replaced after a move", func(t *testing.T) {
		tk := timed(t, "", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z", "Europe/Berlin")
		tk.Reminders = []reminder.Reminder{before(15)}
		row := series.Entry{Code: "b15", Occurrence: day(t, "2026-11-23"), FireAt: instant(t, "2026-11-23T08:45:00Z")}
		got := series.Desired(tk, zone, now, map[string]series.Entry{"b15": row})
		want := []series.Entry{{Code: "b15", Occurrence: day(t, "2026-11-23"), FireAt: instant(t, "2026-11-23T09:45:00Z")}}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("got %+v, want %+v", got, want)
		}
	})
	t.Run("a row not yet due is recomputed", func(t *testing.T) {
		tk := timed(t, "", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z", "Europe/Berlin")
		tk.Reminders = []reminder.Reminder{before(15)}
		row := series.Entry{Code: "b15", Occurrence: day(t, "2026-11-23"), FireAt: instant(t, "2026-11-23T09:00:00Z")}
		got := series.Desired(tk, zone, now, map[string]series.Entry{"b15": row})
		want := []series.Entry{{Code: "b15", Occurrence: day(t, "2026-11-23"), FireAt: instant(t, "2026-11-23T09:45:00Z")}}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("got %+v, want %+v", got, want)
		}
	})
	t.Run("dropped when its occurrence was exdated", func(t *testing.T) {
		now := instant(t, "2026-11-23T09:05:00Z")
		row := series.Entry{Code: "b1440", Occurrence: day(t, "2026-11-24"), FireAt: instant(t, "2026-11-23T09:00:00Z")}
		kept := timed(t, "FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin")
		kept.Reminders = []reminder.Reminder{before(1440)}
		if got := series.Desired(kept, zone, now, map[string]series.Entry{"b1440": row}); !reflect.DeepEqual(got, []series.Entry{row}) {
			t.Fatalf("without the exdate: got %+v, want the row", got)
		}
		skipped := timed(t, "FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin", "2026-11-24")
		skipped.Reminders = []reminder.Reminder{before(1440)}
		got := series.Desired(skipped, zone, now, map[string]series.Entry{"b1440": row})
		want := []series.Entry{{Code: "b1440", Occurrence: day(t, "2026-11-25"), FireAt: instant(t, "2026-11-24T09:00:00Z")}}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("got %+v, want %+v", got, want)
		}
	})
	t.Run("dropped when the task completed", func(t *testing.T) {
		tk := timed(t, "", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin")
		tk.Reminders = []reminder.Reminder{before(15)}
		tk.Status = task.StatusDone
		row := series.Entry{Code: "b15", Occurrence: day(t, "2026-11-23"), FireAt: instant(t, "2026-11-23T08:45:00Z")}
		if got := series.Desired(tk, zone, now, map[string]series.Entry{"b15": row}); len(got) != 0 {
			t.Fatalf("got %+v, want none", got)
		}
	})
	t.Run("a series' completed occurrence moves to the next", func(t *testing.T) {
		// The series advanced from 2026-11-23 to 2026-11-24: the old row's occurrence is gone.
		tk := timed(t, "FREQ=DAILY", "2026-11-24T09:00:00Z", "2026-11-24T10:00:00Z", "Europe/Berlin")
		tk.Reminders = []reminder.Reminder{before(15)}
		row := series.Entry{Code: "b15", Occurrence: day(t, "2026-11-23"), FireAt: instant(t, "2026-11-23T08:45:00Z")}
		got := series.Desired(tk, zone, now, map[string]series.Entry{"b15": row})
		want := []series.Entry{{Code: "b15", Occurrence: day(t, "2026-11-24"), FireAt: instant(t, "2026-11-24T08:45:00Z")}}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("got %+v, want %+v", got, want)
		}
	})
	t.Run("a reminder the task no longer has", func(t *testing.T) {
		tk := timed(t, "", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z", "Europe/Berlin")
		tk.Reminders = []reminder.Reminder{before(30), before(15)}
		old := series.Entry{Code: "b60", Occurrence: day(t, "2026-11-23"), FireAt: instant(t, "2026-11-23T08:00:00Z")}
		got := series.Desired(tk, zone, now, map[string]series.Entry{"b60": old})
		want := []series.Entry{
			{Code: "b30", Occurrence: day(t, "2026-11-23"), FireAt: instant(t, "2026-11-23T09:30:00Z")},
			{Code: "b15", Occurrence: day(t, "2026-11-23"), FireAt: instant(t, "2026-11-23T09:45:00Z")},
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("got %+v, want %+v (in the task's order)", got, want)
		}
	})
	t.Run("A6: a passed fire never fires", func(t *testing.T) {
		now := instant(t, "2026-11-23T08:50:00Z") // 10 minutes before the start
		tk := timed(t, "", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/Berlin")
		tk.Reminders = []reminder.Reminder{before(15)}
		if got := series.Desired(tk, zone, now, nil); len(got) != 0 {
			t.Fatalf("plain: got %+v, want none", got)
		}
		tk.RRule = "FREQ=DAILY"
		got := series.Desired(tk, zone, now, nil)
		want := []series.Entry{{Code: "b15", Occurrence: day(t, "2026-11-24"), FireAt: instant(t, "2026-11-24T08:45:00Z")}}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("series: got %+v, want %+v", got, want)
		}
	})
	t.Run("an all-day task without a zone", func(t *testing.T) {
		tk := allDay(t, "", "2026-11-24", "2026-11-24")
		tk.Reminders = []reminder.Reminder{onDay(0, 540)}
		if got := series.Desired(tk, nil, now, nil); len(got) != 0 {
			t.Fatalf("got %+v, want none", got)
		}
	})
}

// NextFire's search start (§4.3) against a walk from the anchor: for rules of
// every frequency, reminders shorter and longer than the period and `after`
// every few hours over a year with both 2026 DST changes, the same fire.
func TestNextFireAgreesWithAWalk(t *testing.T) {
	zone := berlin(t)
	tasks := []task.Task{
		timed(t, "FREQ=DAILY", "2026-01-05T01:30:00Z", "2026-01-05T02:00:00Z", "Europe/Berlin", "2026-03-29", "2026-06-01"),
		timed(t, "FREQ=WEEKLY;BYDAY=MO,WE,FR", "2026-01-05T22:15:00Z", "2026-01-05T23:45:00Z", "Europe/Berlin"),
		timed(t, "FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=9", "2026-01-31T08:00:00Z", "2026-01-31T09:00:00Z", "America/New_York"),
		allDay(t, "FREQ=WEEKLY;INTERVAL=2", "2026-01-06", "2026-01-08", "2026-02-03"),
		allDay(t, "FREQ=MONTHLY;BYDAY=-1FR", "2026-01-30", "2026-01-30"),
		allDay(t, "FREQ=YEARLY", "2026-02-10", "2026-02-10"),
	}
	timedR := []reminder.Reminder{before(0), before(15), before(1439), before(1440), before(2880), before(10080), before(40320)}
	allDayR := []reminder.Reminder{onDay(0, 0), onDay(0, 150), onDay(1, 1439), onDay(2, 540), onDay(7, 540), onDay(28, 540)}
	walkFire := func(tk task.Task, r reminder.Reminder, after time.Time) (series.Entry, bool) {
		s, _ := series.Of(tk)
		for d, ok := s.Anchor, true; ok; d, ok = s.After(d) {
			if f, ok := series.FireAt(tk, d, r, zone); ok && f.After(after) {
				return series.Entry{Code: r.Code(), Occurrence: d, FireAt: f}, true
			}
		}
		return series.Entry{}, false
	}
	start := instant(t, "2025-12-01T00:00:00Z")
	for _, tk := range tasks {
		rs := timedR
		if tk.ScheduleKind == task.ScheduleAllDay {
			rs = allDayR
		}
		for _, r := range rs {
			for after := start; after.Before(start.AddDate(1, 2, 0)); after = after.Add(11 * time.Hour) {
				got, gok := series.NextFire(tk, r, zone, after)
				want, wok := walkFire(tk, r, after)
				if gok != wok || got.Occurrence != want.Occurrence || !got.FireAt.Equal(want.FireAt) {
					t.Fatalf("%s %s after %s: got %s at %s (%v), want %s at %s (%v)", tk.RRule, r.Code(), utc(after),
						got.Occurrence, utc(got.FireAt), gok, want.Occurrence, utc(want.FireAt), wok)
				}
			}
		}
	}
}

func TestMayKeepDue(t *testing.T) {
	zone := berlin(t)
	now := instant(t, "2026-11-23T10:00:00Z")

	// Future timed series: earliest fire is 14:30Z > 10:00Z -> false.
	future := timed(t, "FREQ=WEEKLY", "2026-11-23T15:00:00Z", "2026-11-23T16:00:00Z", "Europe/Berlin")
	future.Reminders = []reminder.Reminder{before(30), before(15)}
	if series.MayKeepDue(future, zone, now) {
		t.Fatal("future series reported MayKeepDue=true")
	}

	// Past/due anchor: earliest fire is 09:45Z <= 10:00Z -> true.
	due := timed(t, "FREQ=WEEKLY", "2026-11-23T10:00:00Z", "2026-11-23T11:00:00Z", "Europe/Berlin")
	due.Reminders = []reminder.Reminder{before(15)}
	if !series.MayKeepDue(due, zone, now) {
		t.Fatal("due series reported MayKeepDue=false")
	}

	// Exact boundary (fire == now) must report true because keep-due uses <= now.
	edge := timed(t, "", "2026-11-23T10:15:00Z", "2026-11-23T11:00:00Z", "Europe/Berlin")
	edge.Reminders = []reminder.Reminder{before(15)}
	if !series.MayKeepDue(edge, zone, now) {
		t.Fatal("fire == now reported MayKeepDue=false")
	}

	// All-day task without zone cannot keep due.
	ad := allDay(t, "", "2026-11-20", "2026-11-20")
	ad.Reminders = []reminder.Reminder{onDay(0, 540)}
	if series.MayKeepDue(ad, nil, now) {
		t.Fatal("all-day without zone reported MayKeepDue=true")
	}
	if !series.MayKeepDue(ad, zone, now) {
		t.Fatal("past all-day with zone reported MayKeepDue=false")
	}
}

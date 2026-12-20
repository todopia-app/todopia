package plan

import (
	"testing"
	"time"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
)

// Microsoft To Do's reminders are moments of their own (spec docs/specs/2026-12-20-microsoft-todo-import-design.md §4).
func TestPlanRemindAt(t *testing.T) {
	on := func(title string, day int, at time.Time) model.Task {
		r := row(title)
		r.RemindAt = at
		if day > 0 {
			d := task.Date{Year: 2026, Month: time.December, Day: day}
			r.Schedule = model.Schedule{Kind: task.ScheduleAllDay, StartDate: &d, EndDate: &d}
		}
		return r
	}
	utc := func(day, hour, minute int) time.Time { return time.Date(2026, 12, day, hour, minute, 0, 0, time.UTC) }
	zoneless := on("zoneless", 0, time.Time{})
	zoneless.Schedule = model.Schedule{Kind: task.ScheduleAllDay, Start: utc(1, 0, 0), End: utc(1, 0, 0)}
	zoneless.RemindAt = utc(1, 9, 0)
	noteRow := on("note", 0, time.Time{})
	noteRow.Kind = model.KindNote
	s := snap(nil,
		on("same day", 24, utc(24, 8, 30)),                    // 09:30 in Berlin
		on("the day before, late in UTC", 24, utc(22, 23, 5)), // 00:05 on the 23rd in Berlin
		on("after", 24, utc(25, 8, 0)),
		on("no date", 0, utc(24, 23, 30)), // the 25th in Berlin
		on("far", 31, utc(1, 8, 0)),
		zoneless, noteRow)
	before := s.Tasks[0]
	p := build(t, s, baseState())

	want := func(title, day string, rs ...reminder.Reminder) {
		t.Helper()
		_, got := taskTitled(t, p, title)
		if got.GetStartDate() != day || got.GetEndDate() != day || len(got.GetReminders()) != len(rs) {
			t.Errorf("%s: %v", title, got)
			return
		}
		for i, r := range rs {
			if d := got.GetReminders()[i].GetDay(); int(d.GetDaysBefore()) != r.DaysBefore || int(d.GetMinute()) != r.Minute {
				t.Errorf("%s: %v, want %+v", title, d, r)
			}
		}
	}
	want("same day", "2026-12-24", reminder.Reminder{Minute: 9*60 + 30})
	want("the day before, late in UTC", "2026-12-24", reminder.Reminder{DaysBefore: 1, Minute: 5})
	want("after", "2026-12-24")
	want("no date", "2026-12-25", reminder.Reminder{Minute: 30})
	want("far", "2026-12-31")
	var got []string
	for _, c := range p.Summary.Changes {
		got = append(got, c.Title+": "+c.Code+" "+c.Detail)
	}
	equal(t, "changes", got, []string{"after: reminder_dropped 2026-12-25 09:00: after the due date", "no date: date_from_reminder 2026-12-25", "far: reminder_dropped d30m540: more than 28 days before"})
	if len(before.Reminders) != 0 || len(s.Tasks[0].Reminders) != 0 || s.Tasks[3].Schedule.Kind != task.ScheduleNone {
		t.Error("the caller's snapshot changed")
	}
}

// Without the person's zone the moment is read in UTC, and that is said once.
func TestPlanRemindAtWithoutAZone(t *testing.T) {
	r := row("x")
	r.RemindAt = time.Date(2026, 12, 24, 8, 30, 0, 0, time.UTC)
	st := baseState()
	st.Zone = ""
	p := build(t, snap(nil, r), st)
	if _, got := taskTitled(t, p, "x"); got.GetStartDate() != "2026-12-24" || got.GetReminders()[0].GetDay().GetMinute() != 510 {
		t.Errorf("%v", got)
	}
	if c := p.Summary.Changes; len(c) != 2 || c[0].Code != model.CodeNoZone || c[1].Code != model.CodeDateFromReminder {
		t.Errorf("changes %+v", c)
	}
}

// A source with ids goes by them: an old task that was not there before is new, whatever the watermark says.
func TestPlanKeyed(t *testing.T) {
	st := baseState()
	st.Watermark = t0.Add(time.Hour)
	st.Imported = map[string]bool{"t:old": true}
	s := snap(nil, row("old"), row("shared since"))
	if p := build(t, s, st); p.Summary.AlreadyImported != 2 {
		t.Errorf("by the watermark: %+v", p.Summary)
	}
	st.Keyed = true
	p := build(t, s, st)
	if p.Summary.AlreadyImported != 1 || p.Summary.Tasks.Open != 1 {
		t.Errorf("by the ids: %+v", p.Summary)
	}
	taskTitled(t, p, "shared since")
}

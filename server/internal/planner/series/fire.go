package series

import (
	"time"

	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
)

// Entry is one reminder's next fire (spec M5c §4.3, A11): the reminder's code,
// the occurrence it reminds of (a plain task's start date) and the instant.
type Entry struct {
	Code       string
	Occurrence recurrence.Day
	FireAt     time.Time
}

// FireAt is the fire instant (UTC) of r for the occurrence on d (a plain
// task's d is its start date): a timed reminder fires before_min minutes before
// the occurrence's start; an all-day one on the start date − days_before at
// minute on zone's wall clock (AtWall). False when t takes no fires (trashed,
// not to do, unscheduled), d is no occurrence, r's kind is not the schedule's,
// or an all-day reminder has no zone (A5).
func FireAt(t task.Task, d recurrence.Day, r reminder.Reminder, zone *time.Location) (time.Time, bool) {
	o, ok := occurrencesOf(t)
	if !ok || !o.fits(r) {
		return time.Time{}, false
	}
	st, ok := o.start(t, d)
	if !ok {
		return time.Time{}, false
	}
	return fire(st, r, zone)
}

// NextFire is the first (occurrence, fire) of r strictly after after (A6), in
// UTC; false when t takes no fires, r does not fit it, or nothing is left.
func NextFire(t task.Task, r reminder.Reminder, zone *time.Location, after time.Time) (Entry, bool) {
	o, ok := occurrencesOf(t)
	if !ok || !o.fits(r) {
		return Entry{}, false
	}
	return o.next(t, r, zone, after)
}

// MayKeepDue reports whether Desired(t, zone, now, existing) can depend on
// existing: true when at least one fitting reminder of t has its earliest
// possible fire at or before now (so a due row already in the queue might still
// match t). False guarantees Desired(t, zone, now, existing) equals
// Desired(t, zone, now, nil) for every existing map.
func MayKeepDue(t task.Task, zone *time.Location, now time.Time) bool {
	if len(t.Reminders) == 0 {
		return false
	}
	o, ok := occurrencesOf(t)
	if !ok {
		return false
	}
	earliest := o.own
	if o.series {
		earliest = o.s.Start(t, o.s.Anchor)
	}
	for _, r := range t.Reminders {
		if !o.fits(r) {
			continue
		}
		if f, ok := fire(earliest, r, zone); ok && !f.After(now) {
			return true
		}
	}
	return false
}

// Desired is the queue rows t wants at now, one per reminder of t that has a
// fire, in t.Reminders order, every FireAt in UTC. Keep-due: a row of existing
// (by code) that is already due (FireAt ≤ now) stays (its instant, in UTC)
// while its occurrence is still one and its instant still matches — editing a
// title at 09:59:59 never loses the 10:00 reminder; any other reminder gets
// NextFire after now (A6). Rows of reminders t no longer has are not desired.
func Desired(t task.Task, zone *time.Location, now time.Time, existing map[string]Entry) []Entry {
	o, ok := occurrencesOf(t)
	if !ok {
		return nil
	}
	var out []Entry
	for _, r := range t.Reminders {
		if !o.fits(r) {
			continue
		}
		if e, ok := existing[r.Code()]; ok && !e.FireAt.After(now) && o.still(t, e, r, zone) {
			e.FireAt = e.FireAt.UTC() // a row read back in another location (and no monotonic reading)
			out = append(out, e)
			continue
		}
		if e, ok := o.next(t, r, zone, now); ok {
			out = append(out, e)
		}
	}
	return out
}

// occurrences is what the fires of one task read, computed once per call: its
// series, or a plain task's own start.
type occurrences struct {
	kind   reminder.Kind
	series bool
	s      Series
	own    Start
}

// occurrencesOf is t's occurrences; false when t takes no fires: trashed, not
// to do (done, or the backlog, which has no schedule) or without a readable
// schedule (O2).
func occurrencesOf(t task.Task) (occurrences, bool) {
	k, ok := task.ReminderKind(t.ScheduleKind)
	if !ok || t.DeletedAt != nil || t.Status != task.StatusTodo {
		return occurrences{}, false
	}
	if s, ok := Of(t); ok {
		return occurrences{kind: k, series: true, s: s}, true
	}
	own, ok := StartOf(t)
	if !ok {
		return occurrences{}, false
	}
	return occurrences{kind: k, own: own}, true
}

func (o occurrences) fits(r reminder.Reminder) bool { return r.Kind == o.kind }

// start is the start of the occurrence on d; false when d is none.
func (o occurrences) start(t task.Task, d recurrence.Day) (Start, bool) {
	if !o.series {
		return o.own, d == o.own.Day
	}
	if !o.s.IsOccurrence(d) {
		return Start{}, false
	}
	return o.s.Start(t, d), true
}

// still reports whether e's occurrence is still one of t and r's fire for it is
// still e's instant (keep-due).
func (o occurrences) still(t task.Task, e Entry, r reminder.Reminder, zone *time.Location) bool {
	st, ok := o.start(t, e.Occurrence)
	if !ok {
		return false
	}
	f, ok := fire(st, r, zone)
	return ok && f.Equal(e.FireAt)
}

// next is NextFire over computed occurrences.
func (o occurrences) next(t task.Task, r reminder.Reminder, zone *time.Location, after time.Time) (Entry, bool) {
	if r.Kind == reminder.AllDay && zone == nil {
		return Entry{}, false
	}
	if !o.series {
		if f, ok := fire(o.own, r, zone); ok && f.After(after) {
			return Entry{Code: r.Code(), Occurrence: o.own.Day, FireAt: f}, true
		}
		return Entry{}, false
	}
	// A fire grows with its occurrence's date, so the first fire after `after`
	// is found walking forward from any occurrence whose fire is not later. The
	// search starts at the occurrence on or after w − reach − 1, w the wall day
	// of `after` (spec §4.3). That start is safe but loose: subtracting the reach
	// is pure slack, since any occurrence on a wall day before w already fires
	// before w. The tight start is the occurrence on or after w + ⌊BeforeMin /
	// 1440⌋ − 1 for a timed reminder (the − 1 allowing for DST moving a start)
	// and w + DaysBefore for an all-day one; "w + reach − 1" is wrong (b15 has a
	// reach of 1 and would skip an occurrence on w). The slack costs about
	// 2·reach occurrences, well inside the budget. The walk then goes occurrence
	// by occurrence (a reach longer than the period may land two or more periods
	// ahead), up to Last.
	loc, reach := zone, r.DaysBefore
	if r.Kind == reminder.Timed {
		loc, reach = o.s.Timed.Loc, (r.BeforeMin+minutesPerDay-1)/minutesPerDay
	}
	w, _ := wallDay(after, loc)
	for d, ok := o.s.After(w - recurrence.Day(reach) - 2); ok; d, ok = o.s.After(d) {
		if f, ok := fire(o.s.Start(t, d), r, zone); ok && f.After(after) {
			return Entry{Code: r.Code(), Occurrence: d, FireAt: f}, true
		}
	}
	return Entry{}, false
}

const minutesPerDay = 24 * 60

// fire is r's instant for an occurrence starting at st (§4.1): timed, the start
// minus before_min; all-day, the start date minus days_before at minute in zone
// (none without a zone, A5).
func fire(st Start, r reminder.Reminder, zone *time.Location) (time.Time, bool) {
	if r.Kind == reminder.Timed {
		return st.At.Add(-time.Duration(r.BeforeMin) * time.Minute), true
	}
	if zone == nil {
		return time.Time{}, false
	}
	return AtWall(st.Day-recurrence.Day(r.DaysBefore), r.Minute, zone), true
}

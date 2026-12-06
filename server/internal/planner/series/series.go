package series

import (
	"time"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/task"
)

// Series is a repeating task's expansion state (ADR 0017), the server's twin
// of model/repeat's Series.
type Series struct {
	Rule recurrence.Rule
	// Mode is due or completion (an empty stored mode reads as due).
	Mode task.RepeatMode
	// Anchor is the current occurrence's date on the series' wall clock: the
	// floating start date, or the start's local date in the zone.
	Anchor recurrence.Day
	// SpanDays are the whole days an occurrence spans after its first (all-day
	// end − start; timed: its last wall day − its first, an end at midnight
	// closing the day before).
	SpanDays int
	// Timed is nil for an all-day series.
	Timed   *Wall
	Exdates map[recurrence.Day]bool
	// Last is the last allowed occurrence from COUNT (the anchor plus COUNT − 1
	// rule dates, exdated ones counting, A2) or UNTIL (inclusive, A3); nil = no end.
	Last *recurrence.Day
}

// Wall is a timed series' wall start minute in Loc and its duration.
type Wall struct {
	StartMinute int
	Duration    time.Duration
	Loc         *time.Location
}

// Start is where an occurrence starts: a timed one's instants (UTC) and its
// date on the series' wall clock; an all-day one's floating date.
type Start struct {
	AllDay  bool
	Day     recurrence.Day
	At, End time.Time
}

// Of is the task's series: live, not closed (done or won't do), scheduled, top-level, with a rule
// the parser accepts (and a simple one in completion mode) and a schedule that
// can be read (a known zone); false otherwise (a plain task).
func Of(t task.Task) (Series, bool) {
	if t.RRule == "" || t.DeletedAt != nil || t.Status.Closed() || t.ParentTaskID != nil {
		return Series{}, false
	}
	rule, err := recurrence.Parse(t.RRule)
	mode := t.RepeatMode
	if mode == "" {
		mode = task.RepeatDue
	}
	if err != nil || (mode == task.RepeatCompletion && !rule.Simple()) {
		return Series{}, false
	}
	s := Series{Rule: rule, Mode: mode}
	switch t.ScheduleKind {
	case task.ScheduleAllDay:
		if t.StartDate == nil || t.EndDate == nil {
			return Series{}, false
		}
		a, b := dayOf(*t.StartDate), dayOf(*t.EndDate)
		if b < a {
			return Series{}, false
		}
		s.Anchor, s.SpanDays = a, int(b-a)
	case task.ScheduleTimed:
		loc, ok := zone(t.TZ)
		if !ok || t.StartAt == nil || t.EndAt == nil || !t.EndAt.After(*t.StartAt) {
			return Series{}, false
		}
		day, minute := wallDay(*t.StartAt, loc)
		// An end at midnight closes the day before, it does not start the next one.
		endDay, _ := wallDay(t.EndAt.Add(-time.Nanosecond), loc)
		s.Anchor, s.SpanDays = day, int(endDay-day)
		s.Timed = &Wall{StartMinute: minute, Duration: t.EndAt.Sub(*t.StartAt), Loc: loc}
	default:
		return Series{}, false
	}
	s.Exdates = make(map[recurrence.Day]bool, len(t.Exdates))
	for _, x := range t.Exdates {
		s.Exdates[dayOf(x)] = true
	}
	s.Last = lastOf(rule, mode, s.Anchor)
	return s, true
}

// StartOf is a scheduled task's own start (a series' current occurrence);
// false without a schedule or with a zone this binary does not know.
func StartOf(t task.Task) (Start, bool) {
	switch t.ScheduleKind {
	case task.ScheduleAllDay:
		if t.StartDate == nil {
			return Start{}, false
		}
		return Start{AllDay: true, Day: dayOf(*t.StartDate)}, true
	case task.ScheduleTimed:
		loc, ok := zone(t.TZ)
		if !ok || t.StartAt == nil || t.EndAt == nil {
			return Start{}, false
		}
		day, _ := wallDay(*t.StartAt, loc)
		return Start{Day: day, At: t.StartAt.UTC(), End: t.EndAt.UTC()}, true
	}
	return Start{}, false
}

// IsOccurrence reports whether d is an occurrence: the anchor, or (due mode) a
// later rule date that is not an exdate, within Last.
func (s Series) IsOccurrence(d recurrence.Day) bool {
	if d == s.Anchor {
		return true
	}
	return s.Mode == task.RepeatDue && d > s.Anchor && s.within(d) && !s.Exdates[d] && s.Rule.Matches(s.Anchor, d)
}

// After is the first occurrence strictly after d: the anchor when d is before
// it, then (due mode) the rule dates after it minus exdates, up to Last;
// completion mode has the anchor only. False when nothing is left.
func (s Series) After(d recurrence.Day) (recurrence.Day, bool) {
	if d < s.Anchor {
		return s.Anchor, true
	}
	if s.Mode != task.RepeatDue {
		return 0, false
	}
	// Each exdate skipped is one step; Next itself gives up after 1 000 periods.
	for n, ok := s.Rule.Next(s.Anchor, d); ok && s.within(n); n, ok = s.Rule.Next(s.Anchor, n) {
		if !s.Exdates[n] {
			return n, true
		}
	}
	return 0, false
}

// Start is the start of the occurrence on d: the task's own for the anchor
// (Start(t, s.Anchor) == StartOf(t)); a later all-day one is its date, a later
// timed one starts at the wall start minute in the zone on d (AtWall) and
// lasts the anchor's duration. d is expected to be an occurrence of t's series.
func (s Series) Start(t task.Task, d recurrence.Day) Start {
	if d == s.Anchor {
		own, _ := StartOf(t)
		return own
	}
	if s.Timed == nil {
		return Start{AllDay: true, Day: d}
	}
	at := AtWall(d, s.Timed.StartMinute, s.Timed.Loc)
	return Start{Day: d, At: at, End: at.Add(s.Timed.Duration)}
}

func (s Series) within(d recurrence.Day) bool { return s.Last == nil || d <= *s.Last }

// lastOf is the last allowed occurrence from COUNT and UNTIL, as model/repeat's lastOf.
func lastOf(rule recurrence.Rule, mode task.RepeatMode, anchor recurrence.Day) *recurrence.Day {
	var last *recurrence.Day
	if u, ok := rule.UntilDay(); ok {
		last = &u
	}
	if rule.Count == 0 {
		return last
	}
	d := anchor
	if mode == task.RepeatDue {
		// The current occurrence plus COUNT − 1 rule dates after it, exdated ones counting (A2).
		for i := 1; i < rule.Count; i++ {
			n, ok := rule.Next(anchor, d)
			if !ok {
				break
			}
			d = n
		}
	}
	// Completion mode: a COUNT above 1 ends the series at some completion, only COUNT=1 here.
	if mode == task.RepeatDue || rule.Count == 1 {
		if last == nil || d < *last {
			last = &d
		}
	}
	return last
}

func dayOf(d task.Date) recurrence.Day { return recurrence.DayOf(d.Year, int(d.Month), d.Day) }

// zone loads the series' zone as the planner validates it (planner.LoadZone:
// the web's IANA grammar, a known zone, memoised).
func zone(name string) (*time.Location, bool) { return planner.LoadZone(name) }

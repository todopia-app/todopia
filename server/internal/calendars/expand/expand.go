// Package expand turns a calendar's source events into the occurrences that touch a window (spec
// 2026-11-27 §5.9, §6.3 step 4): recurring masters are expanded in their own zone with the full RFC
// 5545 RRULE / RDATE / EXDATE (github.com/teambition/rrule-go; planner/recurrence is todopia's own
// subset and stays as it is), exceptions replace the instance they name, cancellations remove it,
// declined events are left out. Pure.
package expand

import (
	"context"
	"errors"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/teambition/rrule-go"

	"todopia/server/internal/calendars/model"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/planner/task"
)

// ErrTooMany: the calendar has more than max occurrences in the window (or a rule runs away); the
// calendar is not loaded (load state too_large).
var ErrTooMany = errors.New("too many occurrences in the window")

// maxSteps bounds the iterations over one series, so a secondly rule from years ago cannot spin.
var maxSteps = 1_000_000

type instanceKey struct{ series, original string }

// Expand returns the occurrences of calendar's source events that touch w, sorted by start then id,
// or ErrTooMany past max. An occurrence of a series is named by the series and its original start
// (model.OccurrenceID), so an exception keeps its instance's id; a one-off by its id alone.
func Expand(calendarID uuid.UUID, src []model.SourceEvent, w model.Window, max int) ([]model.Occurrence, error) {
	return Within(context.Background(), calendarID, src, w, max)
}

// Within is Expand that gives up with ErrTooMany when ctx ends: a file full of long series is bounded as a whole.
func Within(ctx context.Context, calendarID uuid.UUID, src []model.SourceEvent, w model.Window, max int) ([]model.Occurrence, error) {
	exceptions := map[instanceKey]bool{} // replaced or cancelled instances of a series
	for _, e := range src {
		if e.RecurringID != "" {
			exceptions[instanceKey{e.RecurringID, e.OriginalStart}] = true
		}
	}
	var out []model.Occurrence
	add := func(e model.SourceEvent, id uuid.UUID, recurring bool, start, end time.Time) error {
		if !w.Touches(start, end) {
			return nil
		}
		if len(out) == max {
			return ErrTooMany
		}
		out = append(out, occurrence(calendarID, e, id, recurring))
		return nil
	}
	for _, e := range src {
		if e.Status == model.StatusCancelled || e.Declined {
			continue
		}
		if ctx.Err() != nil {
			return nil, ErrTooMany
		}
		var err error
		switch {
		case e.RecurringID != "": // an exception: the instance it moved or changed
			s, x := span(e, w.From.Location())
			err = add(e, model.OccurrenceID(calendarID, e.RecurringID, e.OriginalStart), true, s, x)
		case len(e.Recurrence) > 0:
			// The rule library panics on some valid rules (`BYDAY=-6MO`): what the series added is dropped and the
			// master's own instance stands, as for a rule it cannot read. Data from a provider never takes the process
			// down.
			err = func() (err error) {
				mark := len(out)
				defer func() {
					if recover() == nil {
						return
					}
					out = out[:mark]
					_, dtstart, _ := seriesClock(e)
					s, x := span(e, w.From.Location())
					err = add(e, model.OccurrenceID(calendarID, e.ProviderID, originalKey(e, dtstart)), false, s, x)
				}()
				return series(ctx, calendarID, e, w, exceptions, add)
			}()
		default:
			s, x := span(e, w.From.Location())
			err = add(e, model.OccurrenceID(calendarID, e.ProviderID, ""), false, s, x)
		}
		if err != nil {
			return nil, err
		}
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := sortStart(out[i], w.From.Location()), sortStart(out[j], w.From.Location())
		if !a.Equal(b) {
			return a.Before(b)
		}
		return out[i].ID.String() < out[j].ID.String()
	})
	return out, nil
}

// series expands a recurring master. A rule the library cannot read leaves the master's own
// instance, shown as a one-off.
func series(ctx context.Context, calendarID uuid.UUID, e model.SourceEvent, w model.Window, exceptions map[instanceKey]bool,
	add func(model.SourceEvent, uuid.UUID, bool, time.Time, time.Time) error) error {
	loc, dtstart, length := seriesClock(e)
	set, err := rrule.StrSliceToRRuleSetInLoc(e.Recurrence, loc)
	if err != nil {
		s, x := span(e, w.From.Location())
		return add(e, model.OccurrenceID(calendarID, e.ProviderID, originalKey(e, dtstart)), false, s, x)
	}
	set.DTStart(dtstart)
	next := set.Iterator()
	for steps := 0; ; steps++ {
		at, ok := next()
		if !ok {
			return nil
		}
		if steps == maxSteps || steps%1024 == 1023 && ctx.Err() != nil {
			return ErrTooMany
		}
		start, end := at, at.Add(length)
		if e.AllDay { // a floating date: the window's midnights
			wl := w.From.Location()
			start = time.Date(at.Year(), at.Month(), at.Day(), 0, 0, 0, 0, wl)
			end = start.AddDate(0, 0, int(length/(24*time.Hour)))
		}
		if !start.Before(w.To) {
			return nil
		}
		key := originalKey(e, at)
		if exceptions[instanceKey{e.ProviderID, key}] {
			continue
		}
		inst := e
		if e.AllDay {
			d := at.Format(time.DateOnly)
			inst.StartDate, inst.EndDate = d, at.Add(length-24*time.Hour).Format(time.DateOnly)
		} else {
			inst.Start, inst.End = at.UTC(), at.Add(length).UTC()
		}
		if err := add(inst, model.OccurrenceID(calendarID, e.ProviderID, key), true, start, end); err != nil {
			return err
		}
	}
}

// seriesClock is the zone a master recurs in (UTC for a floating all-day series), its first start
// in it and an instance's length (whole days for all-day).
func seriesClock(e model.SourceEvent) (*time.Location, time.Time, time.Duration) {
	if e.AllDay {
		s, _ := time.Parse(time.DateOnly, e.StartDate)
		x, _ := time.Parse(time.DateOnly, e.EndDate)
		return time.UTC, s, x.Sub(s) + 24*time.Hour
	}
	loc := zoneOf(e.Zone)
	return loc, e.Start.In(loc), e.End.Sub(e.Start)
}

// originalKey names an instance as the provider's exceptions do: a date, or UTC RFC 3339.
func originalKey(e model.SourceEvent, at time.Time) string {
	if e.AllDay {
		return at.Format(time.DateOnly)
	}
	return at.UTC().Format(time.RFC3339)
}

func zoneOf(name string) *time.Location {
	if loc, ok := planner.LoadZone(name); ok && name != "" {
		return loc
	}
	return time.UTC
}

// span is a one-off's (or an exception's) instants: an all-day event's dates as the window zone's
// midnights (end exclusive), a timed event's own.
func span(e model.SourceEvent, wl *time.Location) (time.Time, time.Time) {
	if e.AllDay {
		s, _ := time.ParseInLocation(time.DateOnly, e.StartDate, wl)
		x, _ := time.ParseInLocation(time.DateOnly, e.EndDate, wl)
		return s, x.AddDate(0, 0, 1)
	}
	return e.Start, e.End
}

func sortStart(o model.Occurrence, wl *time.Location) time.Time {
	if o.StartAt != nil {
		return *o.StartAt
	}
	return time.Date(o.StartDate.Year, o.StartDate.Month, o.StartDate.Day, 0, 0, 0, 0, wl)
}

func dateOf(s string) *task.Date {
	t, _ := time.Parse(time.DateOnly, s)
	return &task.Date{Year: t.Year(), Month: t.Month(), Day: t.Day()}
}

// occurrence is the row of one instance.
func occurrence(calendarID uuid.UUID, e model.SourceEvent, id uuid.UUID, recurring bool) model.Occurrence {
	ev := calendar.Event{
		ID: id, CalendarID: calendarID, Title: e.Title, Location: e.Location, Description: e.Description,
		ConferenceURL: e.ConferenceURL, HTMLLink: e.HTMLLink, Response: e.Response, Kind: e.Kind, Color: e.Color,
		BusyOnly: e.BusyOnly, Recurring: recurring,
	}
	if ev.Response == "" {
		ev.Response = calendar.ResponseNone
	}
	if ev.Kind == "" {
		ev.Kind = calendar.KindDefault
	}
	if e.AllDay {
		ev.ScheduleKind, ev.StartDate, ev.EndDate = task.ScheduleAllDay, dateOf(e.StartDate), dateOf(e.EndDate)
	} else {
		s, x := e.Start.UTC(), e.End.UTC()
		ev.ScheduleKind, ev.StartAt, ev.EndAt = task.ScheduleTimed, &s, &x
		ev.TZ = zoneOf(e.Zone).String()
	}
	return model.Occurrence{Event: ev}
}

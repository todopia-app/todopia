package tools

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/sync/entity"
)

const (
	// agendaCap is the most items (tasks and events) an agenda holds: the earliest.
	agendaCap = 500
	// maxRangeDays is the longest range get_agenda reads, from and to included.
	maxRangeDays = 366
)

type agendaIn struct {
	From string `json:"from,omitempty" jsonschema:"The first day, YYYY-MM-DD in the person's time zone; today when absent."`
	To   string `json:"to,omitempty" jsonschema:"The last day, included, YYYY-MM-DD; the first day when absent. At most 366 days in all."`
	Zone string `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) to read the plan in, when the person says where they are; theirs when absent."`
}

func addGetAgenda(s *mcp.Server, t *toolset) {
	add(s, t, readTool("get_agenda", "Agenda",
		"What the person has planned between two days (today when no day is given): the tasks with a date, every "+
			"occurrence of a repeating task, and the events of their connected calendars, by day, all-day ones first. "+
			"Tasks in Trash are not shown. The result names the time zone its times are in and the person's current time."), t.getAgenda)
}

// agendaItem is one day's appearance of a task, an occurrence or an event in the range, and its order.
type agendaItem struct {
	day   recurrence.Day
	timed bool
	at    time.Time
	// continues is set on the days after the item's own first.
	continues bool
	task      *TaskOut
	event     *EventOut
}

func (t *toolset) getAgenda(ctx context.Context, c Caller, in agendaIn) (AgendaOut, error) {
	z, err := t.readZone(ctx, c, in.Zone)
	if err != nil {
		return AgendaOut{}, fmt.Errorf("get_agenda: %w", err)
	}
	now := t.d.Now().In(z.Loc)
	from, to, err := agendaRange(in.From, in.To, dayOf(now))
	if err != nil {
		return AgendaOut{}, err
	}
	// The range's instants: midnight of its first day to midnight after its last, on the zone's wall clock.
	start, end := series.AtWall(from, 0, z.Loc), series.AtWall(to+1, 0, z.Loc)
	ws := pgUUID(c.WorkspaceID)
	rows, err := t.q.AssistantAgendaTasks(ctx, q.AssistantAgendaTasksParams{WorkspaceID: ws, FromDate: pgDate(from), ToDate: pgDate(to),
		StartAt: pgTime(start), EndAt: pgTime(end)})
	if err != nil {
		return AgendaOut{}, fmt.Errorf("get_agenda: tasks: %w", err)
	}
	events, err := t.q.ExternalEventsBetween(ctx, q.ExternalEventsBetweenParams{WorkspaceID: ws, FromDate: pgDate(from), ToDate: pgDate(to),
		StartAt: pgTime(start), EndAt: pgTime(end)})
	if err != nil {
		return AgendaOut{}, fmt.Errorf("get_agenda: events: %w", err)
	}

	w := window{from: from, to: to, start: start, end: end, loc: z.Loc}
	var items []agendaItem
	for _, r := range rows {
		tk, err := entity.TaskFromDB(r.Task)
		if err != nil {
			return AgendaOut{}, fmt.Errorf("get_agenda: %w", err)
		}
		base := newTaskOut(tk, r.ListName, r.Subtasks, z.Loc)
		s, ok := series.Of(tk)
		if !ok {
			// A plain task, a closed series (its own schedule) or one whose rule or zone cannot be read: the
			// query matched an open repeating one by its rule, so its own schedule is checked here.
			if own, span, ok := ownStart(tk); ok {
				items = w.spread(items, own, span, &base, nil)
			}
			continue
		}
		w.occurrences(tk, s, func(d recurrence.Day, st series.Start) {
			o := base
			o.Occurrence = d.String()
			if st.AllDay {
				o.setDays(st.Day, st.Day+recurrence.Day(s.SpanDays))
			} else {
				o.setTimes(st.At, st.End, z.Loc)
			}
			items = w.spread(items, st, s.SpanDays, &o, nil)
		})
	}
	for _, r := range events {
		ev := EventOut{Title: r.Title, Calendar: r.CalendarName, AllDay: r.ScheduleKind == string(task.ScheduleAllDay)}
		if r.BusyOnly && ev.Title == "" {
			ev.Title = "Busy"
		}
		var st series.Start
		span := 0
		if ev.AllDay {
			st = series.Start{AllDay: true, Day: dayOfPG(r.StartDate)}
			span = int(dayOfPG(r.EndDate) - st.Day)
			ev.Start, ev.End = r.StartDate.Time.Format(time.DateOnly), r.EndDate.Time.Format(time.DateOnly)
		} else {
			st = series.Start{At: r.StartAt.Time, End: r.EndAt.Time}
			ev.Start, ev.End = r.StartAt.Time.In(z.Loc).Format(localTime), r.EndAt.Time.In(z.Loc).Format(localTime)
		}
		items = w.spread(items, st, span, nil, &ev)
	}

	slices.SortStableFunc(items, func(a, b agendaItem) int {
		return cmp.Or(cmp.Compare(a.day, b.day), compareBool(a.timed, b.timed), a.at.Compare(b.at),
			compareBool(a.task == nil, b.task == nil), cmp.Compare(a.title(), b.title()), cmp.Compare(a.id(), b.id()))
	})
	out := AgendaOut{Now: now.Format(localTime), Zone: z.Name, ZoneNote: z.Note, Days: []DayOut{}}
	var cut bool
	items, out.Truncated, cut = capWholeDays(items, agendaCap)
	for _, it := range items {
		if n := len(out.Days); n == 0 || out.Days[n-1].Date != it.day.String() {
			out.Days = append(out.Days, DayOut{Date: it.day.String(), Weekday: weekdayLong[it.day.Weekday()], Tasks: []TaskOut{}, Events: []EventOut{}})
		}
		d := &out.Days[len(out.Days)-1]
		if it.task != nil {
			o := *it.task
			o.Continues = it.continues
			d.Tasks = append(d.Tasks, o)
		} else {
			ev := *it.event
			ev.Continues = it.continues
			d.Events = append(d.Events, ev)
		}
	}
	if cut {
		out.Days[0].Incomplete = true
	}
	// Pointers into the days only once they are built: an append may move a day's tasks.
	var tasks []*TaskOut
	for i := range out.Days {
		for j := range out.Days[i].Tasks {
			tasks = append(tasks, &out.Days[i].Tasks[j])
		}
	}
	if err := t.withTags(ctx, c.WorkspaceID, tasks...); err != nil {
		return AgendaOut{}, fmt.Errorf("get_agenda: %w", err)
	}
	return out, nil
}

// capWholeDays keeps at most limit of the sorted items, whole days only, so that every listed day is complete and the
// range can go on from the day after the last one: the day the limit falls in is left out. When that is the first
// day (one day alone holds more than limit), its first limit items are kept and cut reports it.
func capWholeDays(items []agendaItem, limit int) (kept []agendaItem, truncated, cut bool) {
	if len(items) <= limit {
		return items, false, false
	}
	end := limit
	for end > 0 && items[end-1].day == items[limit].day {
		end--
	}
	if end == 0 {
		return items[:limit], true, true
	}
	return items[:end], true, false
}

func (it agendaItem) title() string {
	if it.task != nil {
		return it.task.Title
	}
	return it.event.Title
}

func (it agendaItem) id() string {
	if it.task != nil {
		return it.task.ID
	}
	return ""
}

func compareBool(a, b bool) int {
	switch {
	case a == b:
		return 0
	case a:
		return 1
	}
	return -1
}

// agendaRange is the days from..to the arguments name: today when from is absent, from when to is.
func agendaRange(fromArg, toArg string, today recurrence.Day) (from, to recurrence.Day, err error) {
	from = today
	if fromArg != "" {
		if from, err = dayArg("from", fromArg); err != nil {
			return 0, 0, err
		}
	}
	to = from
	if toArg != "" {
		if to, err = dayArg("to", toArg); err != nil {
			return 0, 0, err
		}
	}
	if to < from {
		return 0, 0, &refusal{msg: "The range ends before it starts: to must be on or after from."}
	}
	if int(to-from) >= maxRangeDays {
		return 0, 0, &refusal{msg: fmt.Sprintf("The range can be at most %d days; ask for a shorter one.", maxRangeDays)}
	}
	return from, to, nil
}

// dayArg reads a date argument, refusing anything but a real YYYY-MM-DD date.
func dayArg(name, s string) (recurrence.Day, error) {
	d, err := recurrence.ParseDay(s)
	if err != nil {
		return 0, &refusal{msg: fmt.Sprintf("%s must be a date written YYYY-MM-DD.", name)}
	}
	return d, nil
}

// window is a range on both clocks: its days (all-day items) and its instants (timed ones), and the zone it is read in.
type window struct {
	from, to   recurrence.Day
	start, end time.Time
	loc        *time.Location
}

// spread appends an item starting at st (span whole days after its first, all-day) — a task or an event — once for
// each day it covers in the window, continues on the days after its own first; nothing when it does not overlap the
// window. A timed one covers the days of its instants in the window's zone, an end at midnight closing the day before;
// a zero-length one at the window's start is in it.
func (w window) spread(items []agendaItem, st series.Start, span int, task *TaskOut, event *EventOut) []agendaItem {
	var first, last recurrence.Day
	if st.AllDay {
		first, last = st.Day, st.Day+recurrence.Day(span)
		if first > w.to || last < w.from {
			return items
		}
	} else {
		if !st.At.Before(w.end) || (!st.End.After(w.start) && st.At.Before(w.start)) {
			return items
		}
		first, last = dayOf(st.At.In(w.loc)), dayOf(st.At.In(w.loc))
		if st.End.After(st.At) {
			last = dayOf(st.End.Add(-time.Nanosecond).In(w.loc))
		}
	}
	for d := max(first, w.from); d <= min(last, w.to); d++ {
		items = append(items, agendaItem{day: d, timed: !st.AllDay, at: st.At, continues: d > first, task: task, event: event})
	}
	return items
}

// occurrences calls emit for each occurrence of t's series s that can reach the window, in order, walking from the
// first one whose span can reach the window's first day (as series_test's walk) until one starts after it.
func (w window) occurrences(t task.Task, s series.Series, emit func(recurrence.Day, series.Start)) {
	first := w.from
	if s.Timed != nil {
		// The window's first instant on the series' own wall clock; a day more for a DST change within an occurrence.
		first = dayOf(w.start.In(s.Timed.Loc)) - 1
	}
	for d, ok := s.After(first - recurrence.Day(s.SpanDays) - 1); ok; d, ok = s.After(d) {
		st := s.Start(t, d)
		if (st.AllDay && st.Day > w.to) || (!st.AllDay && !st.At.Before(w.end)) {
			return
		}
		emit(d, st)
	}
}

// ownStart is a task's own schedule and, all-day, the whole days it spans after its first; false without one. Unlike
// series.StartOf it needs no known zone: a plain timed task is placed by its instants.
func ownStart(t task.Task) (series.Start, int, bool) {
	switch {
	case t.ScheduleKind == task.ScheduleAllDay && t.StartDate != nil && t.EndDate != nil:
		first := dayOfDate(*t.StartDate)
		return series.Start{AllDay: true, Day: first}, int(dayOfDate(*t.EndDate) - first), true
	case t.ScheduleKind == task.ScheduleTimed && t.StartAt != nil && t.EndAt != nil:
		return series.Start{At: *t.StartAt, End: *t.EndAt}, 0, true
	}
	return series.Start{}, 0, false
}

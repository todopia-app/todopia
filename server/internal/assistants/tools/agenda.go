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
	// agendaCap is the most items (a task's or an occurrence's appearances on a day) an agenda holds: the earliest.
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
		"What the person has planned in todopia between two days (today when no day is given): the tasks with a date "+
			"and every occurrence of a repeating task, by day, all-day ones first. Tasks in Trash are not shown. The "+
			"result names the time zone its times are in and the person's current time."), t.getAgenda)
}

// agendaItem is one day's appearance of a task or an occurrence in the range, and its order. The events of connected
// calendars are left out in this version (ruling R49: /privacy promises Google's Limited Use for them).
type agendaItem struct {
	day   recurrence.Day
	timed bool
	at    time.Time
	// continues is set on the days after the item's own first.
	continues bool
	task      *TaskOut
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

	tasks := make([]agendaTask, len(rows))
	for i, r := range rows {
		tk, err := entity.TaskFromDB(r.Task)
		if err != nil {
			return AgendaOut{}, fmt.Errorf("get_agenda: %w", err)
		}
		tasks[i] = agendaTask{t: tk, list: r.ListName, subtasks: r.Subtasks}
		tasks[i].s, tasks[i].repeats = series.Of(tk)
	}
	w := window{from: from, to: to, start: start, end: end, loc: z.Loc}
	out := AgendaOut{Now: now.Format(localTime), Zone: z.Name, ZoneNote: z.Note, Days: []DayOut{}}
	items, truncated, cut := w.agenda(tasks, agendaCap)
	out.Truncated = truncated
	for _, it := range items {
		if n := len(out.Days); n == 0 || out.Days[n-1].Date != it.day.String() {
			out.Days = append(out.Days, DayOut{Date: it.day.String(), Weekday: weekdayLong[it.day.Weekday()], Tasks: []TaskOut{}})
		}
		d := &out.Days[len(out.Days)-1]
		o := *it.task
		o.Continues = it.continues
		d.Tasks = append(d.Tasks, o)
	}
	if cut {
		out.Days[0].Incomplete = true
	}
	// Pointers into the days only once they are built: an append may move a day's tasks.
	var listed []*TaskOut
	for i := range out.Days {
		for j := range out.Days[i].Tasks {
			listed = append(listed, &out.Days[i].Tasks[j])
		}
	}
	if err := t.withTags(ctx, c.WorkspaceID, listed...); err != nil {
		return AgendaOut{}, fmt.Errorf("get_agenda: %w", err)
	}
	return out, nil
}

// agendaTask is a task the agenda query matched, decoded: its list's name, its live subtasks and, open and repeating, its
// series (repeats).
type agendaTask struct {
	t        task.Task
	list     string
	subtasks int64
	s        series.Series
	repeats  bool
}

// agenda is the items of tasks in w, sorted, at most limit of them in whole days: every listed day complete, the day
// the limit falls in left out, so asking again from the day after the last one listed misses nothing — unless that day
// is the first that holds anything, which is then listed in part, its first limit items (cut). truncated is set when
// anything was left out. The items are counted per day first (count), and only the days listed are built: a year of
// long tasks never builds the days it leaves out.
func (w window) agenda(tasks []agendaTask, limit int) (items []agendaItem, truncated, cut bool) {
	last, partial, truncated := w.count(tasks, limit)
	b := w.until(last)
	if partial {
		b = w.only(last)
	}
	for i := range tasks {
		a := &tasks[i]
		var base *TaskOut
		b.each(a, func(st series.Start, span int, occ recurrence.Day) {
			first, lo, hi, ok := b.days(st, span)
			if !ok {
				return
			}
			if base == nil {
				o := newTaskOut(a.t, a.list, a.subtasks, w.loc)
				base = &o
			}
			o := base
			if a.repeats {
				c := *base
				c.Occurrence = occ.String()
				if st.AllDay {
					c.setDays(st.Day, st.Day+recurrence.Day(span))
				} else {
					c.setTimes(st.At, st.End, w.loc)
				}
				o = &c
			}
			for d := lo; d <= hi; d++ {
				items = append(items, agendaItem{day: d, timed: !st.AllDay, at: st.At, continues: d > first, task: o})
			}
		})
	}
	sortItems(items)
	if partial {
		return items[:limit], true, true
	}
	return items, truncated, false
}

// count finds the days the agenda lists: through last (w.to when everything fits in limit; else the day before the
// one the limit falls in), or last alone when partial — the day the limit falls in, when it is the first day holding
// anything. It counts each day's items in a difference array over the range's days, walking each task only up to the
// earliest day the limit is known to fall in so far: more items can only move that day earlier.
func (w window) count(tasks []agendaTask, limit int) (last recurrence.Day, partial, truncated bool) {
	diff := make([]int, int(w.to-w.from)+2)
	total, bound := 0, w.to
	b := w
	for i := range tasks {
		n := 0
		b.each(&tasks[i], func(st series.Start, span int, _ recurrence.Day) {
			if _, lo, hi, ok := b.days(st, span); ok {
				diff[lo-w.from]++
				diff[hi-w.from+1]--
				n += int(hi-lo) + 1
			}
		})
		if total += n; n > 0 && total > limit {
			if d := capDay(diff, limit); w.from+recurrence.Day(d) < bound {
				bound = w.from + recurrence.Day(d)
				b = w.until(bound)
			}
		}
	}
	if total <= limit {
		return w.to, false, false
	}
	// bound is the day the limit falls in; the items before it decide whether it is listed in part.
	day, before := 0, 0
	for k := 0; k < int(bound-w.from); k++ {
		day += diff[k]
		before += day
	}
	if before == 0 {
		return bound, true, true
	}
	return bound - 1, false, true
}

// capDay is the index of the first day of a range whose items, with every earlier day's, number more than limit
// (diff: the range's difference array of items per day); len(diff) when none.
func capDay(diff []int, limit int) int {
	day, cum := 0, 0
	for k := range diff {
		day += diff[k]
		if cum += day; cum > limit {
			return k
		}
	}
	return len(diff)
}

// until is w ending with the day last (its instants to the midnight after it).
func (w window) until(last recurrence.Day) window {
	w.to, w.end = last, series.AtWall(last+1, 0, w.loc)
	return w
}

// only is w narrowed to the day d.
func (w window) only(d recurrence.Day) window {
	w.from, w.start = d, series.AtWall(d, 0, w.loc)
	return w.until(d)
}

// each calls f with every appearance of task a that can reach w, in order: its own schedule (a plain task, a closed
// series, or one whose rule or zone cannot be read: the query matched an open repeating one by its rule, so its own
// schedule is checked here), or each occurrence of its series (occ its date on the series' wall clock).
func (w window) each(a *agendaTask, f func(st series.Start, span int, occ recurrence.Day)) {
	if !a.repeats {
		if own, span, ok := ownStart(a.t); ok {
			f(own, span, 0)
		}
		return
	}
	w.occurrences(a.t, a.s, func(d recurrence.Day, st series.Start) { f(st, a.s.SpanDays, d) })
}

// sortItems orders an agenda's items: by day, all-day first, then by start, title and id.
func sortItems(items []agendaItem) {
	slices.SortStableFunc(items, func(a, b agendaItem) int {
		return cmp.Or(cmp.Compare(a.day, b.day), compareBool(a.timed, b.timed), a.at.Compare(b.at),
			cmp.Compare(a.task.Title, b.task.Title), cmp.Compare(a.task.ID, b.task.ID))
	})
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

// days are the days of w an appearance starting at st covers, lo..hi, and its own first day; ok false when it does not
// overlap w. An all-day one covers its day and the span whole days after it; a timed one the days of its instants in
// w's zone, an end at midnight closing the day before; a zero-length one at w's start is in it.
func (w window) days(st series.Start, span int) (first, lo, hi recurrence.Day, ok bool) {
	var last recurrence.Day
	if st.AllDay {
		first, last = st.Day, st.Day+recurrence.Day(span)
		if first > w.to || last < w.from {
			return 0, 0, 0, false
		}
	} else {
		if !st.At.Before(w.end) || (!st.End.After(w.start) && st.At.Before(w.start)) {
			return 0, 0, 0, false
		}
		first, last = dayOf(st.At.In(w.loc)), dayOf(st.At.In(w.loc))
		if st.End.After(st.At) {
			last = dayOf(st.End.Add(-time.Nanosecond).In(w.loc))
		}
	}
	lo, hi = max(first, w.from), min(last, w.to)
	return first, lo, hi, lo <= hi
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

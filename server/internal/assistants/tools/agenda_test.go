package tools

import (
	"fmt"
	"math/rand/v2"
	"runtime"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
)

var agendaZone = func() *time.Location {
	loc, err := time.LoadLocation("Europe/Chisinau")
	if err != nil {
		panic(err)
	}
	return loc
}()

// agendaWindow is the window get_agenda reads for the days from..to in agendaZone.
func agendaWindow(from, to string) window {
	f, t := mustDay(from), mustDay(to)
	return window{from: f, to: t, start: series.AtWall(f, 0, agendaZone), end: series.AtWall(t+1, 0, agendaZone), loc: agendaZone}
}

func mustDay(s string) recurrence.Day {
	d, err := recurrence.ParseDay(s)
	if err != nil {
		panic(err)
	}
	return d
}

func dateOf(d recurrence.Day) *task.Date {
	y, m, dd := d.Civil()
	return &task.Date{Year: y, Month: time.Month(m), Day: dd}
}

// allDayTask is an open task on the days first..last; rule, when not "", makes it repeat.
func allDayTask(title string, first, last recurrence.Day, rule string) agendaTask {
	t := task.Task{ID: uuid.New(), ListID: uuid.New(), Title: title, Status: task.StatusTodo, ScheduleKind: task.ScheduleAllDay,
		StartDate: dateOf(first), EndDate: dateOf(last), RRule: rule}
	a := agendaTask{t: t, list: "Inbox"}
	a.s, a.repeats = series.Of(t)
	return a
}

// timedTask is an open task from at for d; rule, when not "", makes it repeat.
func timedTask(title string, at time.Time, d time.Duration, rule string) agendaTask {
	end := at.Add(d)
	t := task.Task{ID: uuid.New(), ListID: uuid.New(), Title: title, Status: task.StatusTodo, ScheduleKind: task.ScheduleTimed,
		StartAt: &at, EndAt: &end, TZ: agendaZone.String(), RRule: rule}
	a := agendaTask{t: t, list: "Inbox"}
	a.s, a.repeats = series.Of(t)
	return a
}

// fullAgenda is the agenda as built before the cap counted: every item of the range, sorted, then cut to limit whole
// days (the first day alone over limit: its first limit items, cut).
func fullAgenda(w window, tasks []agendaTask, limit int) (items []agendaItem, truncated, cut bool) {
	spread := func(st series.Start, span int, o *TaskOut) {
		if first, lo, hi, ok := w.days(st, span); ok {
			for d := lo; d <= hi; d++ {
				items = append(items, agendaItem{day: d, timed: !st.AllDay, at: st.At, continues: d > first, task: o})
			}
		}
	}
	for i := range tasks {
		a := &tasks[i]
		base := newTaskOut(a.t, a.list, a.subtasks, w.loc)
		if !a.repeats {
			if own, span, ok := ownStart(a.t); ok {
				spread(own, span, &base)
			}
			continue
		}
		w.occurrences(a.t, a.s, func(d recurrence.Day, st series.Start) {
			o := base
			o.Occurrence = d.String()
			if st.AllDay {
				o.setDays(st.Day, st.Day+recurrence.Day(a.s.SpanDays))
			} else {
				o.setTimes(st.At, st.End, w.loc)
			}
			spread(st, a.s.SpanDays, &o)
		})
	}
	sortItems(items)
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

func itemLines(items []agendaItem) []string {
	out := make([]string, len(items))
	for i, it := range items {
		o := it.task
		out[i] = fmt.Sprintf("%s %v %s %s %s occ=%s %s..%s %s-%s cont=%v", it.day, it.timed, it.at.Format(time.RFC3339), o.ID, o.Title,
			o.Occurrence, o.Date, o.EndDate, o.Start, o.End, it.continues)
	}
	return out
}

// The agenda counts its items per day before it builds them, and builds only the days it lists: the answer is the one
// the whole build cut to the cap gave (whole days; a first day alone over the cap listed in part, cut), over plain,
// long, timed and repeating tasks and caps that fall anywhere.
func TestAgendaCountsBeforeItBuilds(t *testing.T) {
	r := rand.New(rand.NewPCG(1, 2))
	rules := []string{"", "", "", "FREQ=DAILY", "FREQ=WEEKLY", "FREQ=DAILY;INTERVAL=3"}
	for round := range 200 {
		w := agendaWindow("2026-12-14", "2027-01-31")
		var tasks []agendaTask
		for i := range 5 + r.IntN(40) {
			first := w.from - 10 + recurrence.Day(r.IntN(60))
			rule := rules[r.IntN(len(rules))]
			if r.IntN(2) == 0 {
				span := recurrence.Day(r.IntN(3))
				if rule == "" {
					span = recurrence.Day(r.IntN(20))
				}
				tasks = append(tasks, allDayTask(fmt.Sprintf("A%02d", i), first, first+span, rule))
			} else {
				at := series.AtWall(first, r.IntN(24*60), agendaZone)
				tasks = append(tasks, timedTask(fmt.Sprintf("T%02d", i), at, time.Duration(15+r.IntN(48*60))*time.Minute, rule))
			}
		}
		// Many items on one day now and then: a first day over the cap.
		if round%7 == 0 {
			for i := range 30 {
				d := w.from + recurrence.Day(r.IntN(3))
				tasks = append(tasks, allDayTask(fmt.Sprintf("P%02d", i), d, d, ""))
			}
		}
		limit := 1 + r.IntN(60)
		want, wantTrunc, wantCut := fullAgenda(w, tasks, limit)
		got, gotTrunc, gotCut := w.agenda(tasks, limit)
		wl, gl := itemLines(want), itemLines(got)
		if gotTrunc != wantTrunc || gotCut != wantCut || len(gl) != len(wl) {
			t.Fatalf("round %d, limit %d: %d items, truncated %v, cut %v; want %d, %v, %v", round, limit, len(gl), gotTrunc, gotCut, len(wl), wantTrunc, wantCut)
		}
		for i := range wl {
			if gl[i] != wl[i] {
				t.Fatalf("round %d, limit %d: item %d\n got %s\nwant %s", round, limit, i, gl[i], wl[i])
			}
		}
	}
}

// A year's agenda over many long tasks and daily series builds only the items it lists, not every day of every one
// (300 year-long tasks are 110 000 items before the cap): its allocations stay far under what the whole build takes.
func TestAgendaBuildsOnlyWhatItLists(t *testing.T) {
	w := agendaWindow("2026-12-14", "2027-12-14")
	var tasks []agendaTask
	for i := range 300 {
		tasks = append(tasks, allDayTask(fmt.Sprintf("Year %03d", i), w.from-30, w.to+30, ""))
	}
	for i := range 50 {
		tasks = append(tasks, timedTask(fmt.Sprintf("Daily %02d", i), series.AtWall(w.from-5, 9*60, agendaZone), time.Hour, "FREQ=DAILY"))
	}
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	items, truncated, cut := w.agenda(tasks, agendaCap)
	runtime.ReadMemStats(&after)
	if len(items) != 350 || !truncated || cut || items[len(items)-1].day != w.from {
		t.Fatalf("%d items to %s, truncated %v, cut %v; want the first day's 350, truncated", len(items), items[len(items)-1].day, truncated, cut)
	}
	if alloc := after.TotalAlloc - before.TotalAlloc; alloc > 1<<20 {
		t.Fatalf("the agenda allocated %d KB for 350 items: it built more than it lists", alloc>>10)
	}
}

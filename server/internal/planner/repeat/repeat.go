package repeat

import (
	"slices"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/planner/tasktag"
)

// Edit is one mutation of the web's builders, either of two kinds:
//
//   - a task edit (Link nil): Op is planner.OpCreate or planner.OpUpdate, Task the row as the edit
//     leaves it (an update: the input task with the masked fields written; a create: the new task),
//     Paths the proto mask paths in the web's order. Only the masked fields are sent; Task.ID is
//     the mutation's id.
//   - a link edit (Link set): a task_tag CREATE of Link (ID = tasktag.LinkID(TaskID, TagID), as the
//     web's addTag; WorkspaceID the series'), Op planner.OpCreate, Paths ["task_id", "tag_id"];
//     Task is zero.
//
// An Edit may share pointers and slices with the tasks it came from; no builder modifies its input.
type Edit struct {
	Op    planner.Op
	Task  task.Task
	Paths []string
	Link  *tasktag.TaskTag
}

// Repo is the store the builders read: the web's SyncEngine reads.
type Repo interface {
	// ChildrenOf is the direct subtasks of a task, closed and trashed ones included, by sort key then id.
	ChildrenOf(id uuid.UUID) []task.Task
	// LastKey is the sort key of the last row of a copy's container ("" when it has none), which the web's
	// endSortKey reads: with parent nil every task of the list (engine.tasksIn: subtasks, closed and trashed
	// ones included), else the parent's subtasks (childrenOf, closed and trashed ones included). A copy goes
	// after it; asking for the key alone spares a writer the list's whole index.
	LastKey(listID uuid.UUID, parent *uuid.UUID) string
	// LiveTagsOf is the ids of a task's live tags in the web's liveTagsOf order (name, then id).
	LiveTagsOf(taskID uuid.UUID) []uuid.UUID
}

// Closed is the status an occurrence closes with (ADR 0035).
type Closed int

// Closing statuses.
const (
	Done Closed = iota + 1
	WontDo
)

func (c Closed) status() (task.Status, bool) {
	switch c {
	case Done:
		return task.StatusDone, true
	case WontDo:
		return task.StatusWontDo, true
	}
	return "", false
}

// Defaults are the user's default reminders (settings.Settings' DefaultTimed and DefaultAllDay,
// the web's ReminderDefaults); the zero value is none.
type Defaults struct{ Timed, AllDay []reminder.Reminder }

func (d Defaults) of(k reminder.Kind) []reminder.Reminder {
	if k == reminder.Timed {
		return d.Timed
	}
	return d.AllDay
}

// The mask paths of the web's schedule.ts (SCHEDULE_PATHS, REPEAT_PATHS) and repeat.ts (RULE_PATHS:
// a rule is written with its mode, so field-level LWW keeps the two together across devices).
var (
	schedulePaths = []string{"schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"}
	repeatPaths   = []string{"rrule", "repeat_mode", "exdates"}
	rulePaths     = []string{"rrule", "repeat_mode"}
)

// CloseOccurrence closes the occurrence on date ("" = the current one) as status: the current one
// is a closed copy (copyID) plus the series' advance with its closed subtasks reopened, or at the
// last occurrence the task's own closing with its open subtree (closeTree); a virtual one is a
// closed copy on its date plus its exdate. today is the closing day on the series' wall clock
// (completion mode counts from it, A9). next is the series' next occurrence (after a virtual one,
// the first occurrence after it), nil when the series ends. ok is false when date is not an
// occurrence or status is not a Closed. The web's closeOccurrence (repeat.ts).
func CloseOccurrence(r Repo, t task.Task, date string, copyID uuid.UUID, today recurrence.Day, status Closed) (edits []Edit, next *recurrence.Day, ok bool) {
	st, ok := status.status()
	if !ok {
		return nil, nil, false
	}
	s, day, ok := resolve(t, date)
	if !ok {
		return nil, nil, false
	}
	if day != s.Anchor {
		return append(copyOf(r, t, copyID, scheduleAt(s, t.TZ, day), nil, "", st), exdate(t, day)), after(s, day), true
	}
	a, n, ok := advance(r, t, s, today)
	if !ok {
		return closeTree(r, t, st), nil, true
	}
	return append(copyOf(r, t, copyID, t, nil, "", st), a...), &n, true
}

// SkipOccurrence skips the occurrence on date ("" = the current one): an exdate, or the advance of
// the current one (completion mode from the later of today and the current occurrence); next as
// CloseOccurrence. ok is false at the last occurrence or when date is not an occurrence. The web's
// skipOccurrence.
func SkipOccurrence(r Repo, t task.Task, date string, today recurrence.Day) (edits []Edit, next *recurrence.Day, ok bool) {
	s, day, ok := resolve(t, date)
	if !ok {
		return nil, nil, false
	}
	if day != s.Anchor {
		return []Edit{exdate(t, day)}, after(s, day), true
	}
	a, n, ok := advance(r, t, s, max(today, s.Anchor))
	if !ok {
		return nil, nil, false
	}
	return a, &n, true
}

// DetachOccurrence detaches the occurrence on date ("" = the current one) into a to-do copy
// (copyID) on schedule (a task read for its six schedule fields; nil = the occurrence's own), plus
// its exdate (virtual) or the series' advance (current; completion mode from the later of today
// and the current occurrence); the last occurrence takes the schedule itself and drops its repeat
// (one UPDATE). The copy keeps the series' reminders, converted with defaults when the schedule
// changes their kind (the last occurrence's UPDATE likewise); headerSortKey ("" = none) is written
// on the copy or on that UPDATE. ok is false when date is not an occurrence or the schedule is
// none; the caller checks that the schedule is one the planner accepts. The web's detachOccurrence.
func DetachOccurrence(r Repo, t task.Task, date string, copyID uuid.UUID, schedule *task.Task, today recurrence.Day, defaults Defaults, headerSortKey string) ([]Edit, bool) {
	s, day, ok := resolve(t, date)
	if !ok {
		return nil, false
	}
	var sched task.Task
	switch {
	case schedule != nil:
		sched = *schedule
	case day == s.Anchor:
		sched = t
	default:
		sched = scheduleAt(s, t.TZ, day)
	}
	if kindOf(sched) == task.ScheduleNone {
		return nil, false
	}
	if day != s.Anchor {
		return append(copyOf(r, t, copyID, sched, &defaults, headerSortKey, task.StatusTodo), exdate(t, day)), true
	}
	if a, _, ok := advance(r, t, s, max(today, s.Anchor)); ok {
		return append(copyOf(r, t, copyID, sched, &defaults, headerSortKey, task.StatusTodo), a...), true
	}
	u := t
	writeSchedule(&u, sched)
	u.RRule, u.RepeatMode, u.Exdates = "", task.RepeatDue, []task.Date{}
	p := slices.Concat(schedulePaths, repeatPaths)
	if rem, ok := remindersFor(t, kindOf(sched), defaults); ok {
		u.Reminders = rem
		p = append(p, "reminders")
	}
	if headerSortKey != "" {
		u.HeaderSortKey = headerSortKey
		p = append(p, "header_sort_key")
	}
	return []Edit{{Op: planner.OpUpdate, Task: u, Paths: p}}, true
}

// EndBefore ends the series the day before the virtual occurrence on date ("All future"): UNTIL
// that day, COUNT dropped, written with the series' mode. ok is false at the current occurrence or
// a date that is not an occurrence. The web's endBefore.
func EndBefore(t task.Task, date string) (Edit, bool) {
	s, day, ok := resolve(t, date)
	if !ok || day == s.Anchor {
		return Edit{}, false
	}
	rule := s.Rule
	rule.Count = 0
	y, m, d := (day - 1).Civil()
	rule.Until = &recurrence.Date{Year: y, Month: m, Day: d}
	u := t
	u.RRule, u.RepeatMode = rule.String(), s.Mode
	return Edit{Op: planner.OpUpdate, Task: u, Paths: slices.Clone(rulePaths)}, true
}

// SetRepeat sets the rule and its mode ("" counts as due), or with rrule "" clears the repeat. An
// undated task is dated today (YYYY-MM-DD, all-day; a backlog one becomes to-do) and gets defaults
// like any first date; the start snaps to the first rule date on or after it, keeping its wall
// time and duration; exdates are cleared. ok is false when nothing changes or the rule is refused:
// not in the subset, completion mode with BY parts, an unknown mode, or no rule date from the
// start on. A subtask repeats as any task (ADR 0068). The web's setRepeat.
func SetRepeat(t task.Task, rrule string, mode task.RepeatMode, today string, defaults Defaults) (Edit, bool) {
	if rrule == "" {
		if t.RRule == "" {
			return Edit{}, false
		}
		u := t
		u.RRule, u.RepeatMode, u.Exdates = "", task.RepeatDue, []task.Date{}
		return Edit{Op: planner.OpUpdate, Task: u, Paths: slices.Clone(repeatPaths)}, true
	}
	if mode == "" {
		mode = task.RepeatDue
	}
	if mode != task.RepeatDue && mode != task.RepeatCompletion {
		return Edit{}, false
	}
	rule, err := recurrence.Parse(rrule)
	if err != nil || (mode == task.RepeatCompletion && !rule.Simple()) {
		return Edit{}, false
	}
	if t.RRule == rrule && modeOf(t) == mode {
		return Edit{}, false
	}
	start := t
	undated := kindOf(t) == task.ScheduleNone
	if undated {
		d, err := recurrence.ParseDay(today)
		if err != nil {
			return Edit{}, false
		}
		start = task.Task{ScheduleKind: task.ScheduleAllDay, StartDate: dateOf(d), EndDate: dateOf(d)}
	}
	shape, ok := shapeOf(start)
	if !ok {
		return Edit{}, false
	}
	first := shape.Anchor
	if !rule.Matches(shape.Anchor, shape.Anchor) {
		if first, ok = rule.Next(shape.Anchor, shape.Anchor); !ok {
			return Edit{}, false
		}
	}
	if until, ok := rule.UntilDay(); ok && first > until {
		return Edit{}, false
	}
	u := t
	var p []string
	if undated || first != shape.Anchor {
		next := scheduleAt(shape, start.TZ, first)
		writeSchedule(&u, next)
		p = slices.Clone(schedulePaths)
		if t.Status == task.StatusBacklog {
			u.Status = task.StatusTodo
			p = append(p, "status")
		}
		if rem, ok := remindersFor(t, kindOf(next), defaults); ok {
			u.Reminders = rem
			p = append(p, "reminders")
		}
	}
	u.RRule, u.RepeatMode, u.Exdates = rrule, mode, []task.Date{}
	return Edit{Op: planner.OpUpdate, Task: u, Paths: append(p, repeatPaths...)}, true
}

// SetSchedule writes the schedule s (a task read for its six schedule fields: none, all-day or timed, as
// SetRepeat's schedules) on t in one UPDATE of the six schedule fields: a backlog task given a date becomes
// to-do, a repeating task losing its date loses its repeat (A5: written, so undo restores it), a new date of a
// series moves its start and keeps the rule (A37); the reminders follow the web's remindersFor with defaults
// (masked only when written). ok is false when the schedule is unchanged (every field, the zone included). The
// caller checks that the schedule is one the planner accepts. The web's setSchedule (schedule.ts).
func SetSchedule(t task.Task, s task.Task, defaults Defaults) (Edit, bool) {
	if sameSchedule(t, s) {
		return Edit{}, false
	}
	kind := kindOf(s)
	u := t
	writeSchedule(&u, s)
	p := slices.Clone(schedulePaths)
	if t.Status == task.StatusBacklog && kind != task.ScheduleNone {
		u.Status = task.StatusTodo
		p = append(p, "status")
	}
	if kind == task.ScheduleNone && t.RRule != "" {
		u.RRule, u.RepeatMode, u.Exdates = "", task.RepeatDue, []task.Date{}
		p = append(p, repeatPaths...)
	}
	if rem, ok := remindersFor(t, kind, defaults); ok {
		u.Reminders = rem
		p = append(p, "reminders")
	}
	return Edit{Op: planner.OpUpdate, Task: u, Paths: p}, true
}

// CloseTree closes t as status with its subtree, as completing a task that does not repeat (or a series' last
// occurrence) does: t's status UPDATE, then one per open (to-do, backlog) live descendant, parents first; a
// trashed subtree is skipped, a closed or note descendant keeps its status. ok is false for a status that is not
// a Closed. The web's closeTree (subtasks.ts).
func CloseTree(r Repo, t task.Task, status Closed) ([]Edit, bool) {
	st, ok := status.status()
	if !ok {
		return nil, false
	}
	return closeTree(r, t, st), true
}

// sameSchedule is the web's sameSchedule(scheduleOf(a), scheduleOf(b)): equal in every stored field, the zone
// included.
func sameSchedule(a, b task.Task) bool {
	k := kindOf(a)
	if k != kindOf(b) {
		return false
	}
	switch k {
	case task.ScheduleAllDay:
		return sameDate(a.StartDate, b.StartDate) && sameDate(a.EndDate, b.EndDate)
	case task.ScheduleTimed:
		return a.TZ == b.TZ && a.StartAt.Equal(*b.StartAt) && a.EndAt.Equal(*b.EndAt)
	}
	return true
}

func sameDate(a, b *task.Date) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}

func modeOf(t task.Task) task.RepeatMode {
	if t.RepeatMode == task.RepeatCompletion {
		return task.RepeatCompletion
	}
	return task.RepeatDue
}

// resolve is the series and the occurrence's day: date, or the current occurrence for "".
func resolve(t task.Task, date string) (series.Series, recurrence.Day, bool) {
	s, ok := series.Of(t)
	if !ok {
		return series.Series{}, 0, false
	}
	if date == "" {
		return s, s.Anchor, true
	}
	d, err := recurrence.ParseDay(date)
	if err != nil || !s.IsOccurrence(d) {
		return series.Series{}, 0, false
	}
	return s, d, true
}

func within(s series.Series, d recurrence.Day) bool { return s.Last == nil || d <= *s.Last }

// nextOccurrence is the first occurrence after a day (not an exdate, within Last) and how many
// rule dates that passes, exdated ones counting (A2). Due mode only (the advance, a virtual
// occurrence), so unlike series.After it steps the rule from any day.
func nextOccurrence(s series.Series, after recurrence.Day) (recurrence.Day, int, bool) {
	passed := 0
	for d, ok := s.Rule.Next(s.Anchor, after); ok && within(s, d); d, ok = s.Rule.Next(s.Anchor, d) {
		passed++
		if !s.Exdates[d] {
			return d, passed, true
		}
	}
	return 0, 0, false
}

func after(s series.Series, day recurrence.Day) *recurrence.Day {
	if d, _, ok := nextOccurrence(s, day); ok {
		return &d
	}
	return nil
}

// advance moves the current occurrence to the next one (spec M5b §4.2): one UPDATE of the
// schedule, with the rule (COUNT minus the rule dates passed) and its mode when it has a COUNT and
// the exdates on or before the next one dropped; then the closed subtasks reopened. Due mode steps
// from the current occurrence, completion mode is today plus the interval (A9). False when the
// series ends.
func advance(r Repo, t task.Task, s series.Series, today recurrence.Day) ([]Edit, recurrence.Day, bool) {
	var next recurrence.Day
	passed := 1
	if s.Mode == task.RepeatDue {
		n, p, ok := nextOccurrence(s, s.Anchor)
		if !ok {
			return nil, 0, false
		}
		next, passed = n, p
	} else {
		if s.Rule.Count == 1 {
			return nil, 0, false
		}
		next = s.Rule.AddInterval(today)
		if until, ok := s.Rule.UntilDay(); ok && next > until {
			return nil, 0, false
		}
	}
	u := t
	writeSchedule(&u, scheduleAt(s, t.TZ, next))
	p := slices.Clone(schedulePaths)
	if s.Rule.Count != 0 {
		rule := s.Rule
		rule.Count -= passed
		u.RRule, u.RepeatMode = rule.String(), s.Mode
		p = append(p, rulePaths...)
	}
	kept := []task.Date{}
	for _, x := range t.Exdates {
		if dayOf(x) > next {
			kept = append(kept, x)
		}
	}
	if len(kept) != len(t.Exdates) {
		u.Exdates = kept
		p = append(p, "exdates")
	}
	return append([]Edit{{Op: planner.OpUpdate, Task: u, Paths: p}}, reopenClosed(r, t)...), next, true
}

// reopenClosed is one to-do UPDATE per closed (done or won't do) live descendant, parents first; a
// trashed subtree is skipped (A16: the next occurrence's checklist starts again).
func reopenClosed(r Repo, t task.Task) []Edit {
	var out []Edit
	walk(r, t.ID, func(c task.Task) {
		if c.Status.Closed() {
			c.Status = task.StatusTodo
			out = append(out, Edit{Op: planner.OpUpdate, Task: c, Paths: []string{"status"}})
		}
	})
	return out
}

// closeTree is the task closed as status plus every open (to-do, backlog) live descendant, parents
// first; a trashed subtree is skipped, a closed or note descendant keeps its status (the web's
// subtasks.ts closeTree).
func closeTree(r Repo, t task.Task, status task.Status) []Edit {
	u := t
	u.Status = status
	out := []Edit{{Op: planner.OpUpdate, Task: u, Paths: []string{"status"}}}
	walk(r, t.ID, func(c task.Task) {
		if c.Status == task.StatusTodo || c.Status == task.StatusBacklog {
			c.Status = status
			out = append(out, Edit{Op: planner.OpUpdate, Task: c, Paths: []string{"status"}})
		}
	})
	return out
}

// walk visits the live descendants of root depth first, parents before children, each once; a
// trashed task's subtree is not entered.
func walk(r Repo, root uuid.UUID, visit func(task.Task)) {
	seen := map[uuid.UUID]bool{root: true}
	var down func(id uuid.UUID)
	down = func(id uuid.UUID) {
		for _, c := range r.ChildrenOf(id) {
			if c.DeletedAt != nil || seen[c.ID] {
				continue
			}
			seen[c.ID] = true
			visit(c)
			down(c.ID)
		}
	}
	down(root)
}

// copyOf is a copy of the occurrence (A14, A16): a new task beside the series (at the end of its
// list, or for a repeating subtask at the end of its parent's subtasks, ADR 0068) with its title,
// description, priority, cover and goal (so a repeating step's completions count on its goal, goals
// spec §4.3), the schedule of sched, no rule and no subtasks, then one link
// per live tag. detached (the user's defaults) makes a copy that keeps the series' reminders,
// converted when sched is of the other kind; nil a closed copy, which has none. The web's copyOf
// with createTask. The assistants' undo pairs a copy with its series by this shape (the series'
// list, parent and title, the copy emitted before the series' own edit): see the package doc.
func copyOf(r Repo, t task.Task, id uuid.UUID, sched task.Task, detached *Defaults, headerSortKey string, status task.Status) []Edit {
	c := task.Task{
		ID: id, WorkspaceID: t.WorkspaceID, ListID: t.ListID, Title: t.Title, Status: status, Priority: t.Priority,
		SortKey: planner.KeyBetween(r.LastKey(t.ListID, t.ParentTaskID), ""), ScheduleKind: task.ScheduleNone,
	}
	p := []string{"list_id"}
	if t.ParentTaskID != nil {
		parent := *t.ParentTaskID
		c.ParentTaskID = &parent
		p = append(p, "parent_task_id")
	}
	p = append(p, "title")
	if t.DescriptionMD != "" {
		c.DescriptionMD = t.DescriptionMD
		p = append(p, "description_md")
	}
	p = append(p, "status", "priority")
	if kind := kindOf(sched); kind == task.ScheduleNone {
		p = append(p, "schedule_kind")
	} else {
		writeSchedule(&c, sched)
		p = append(p, schedulePaths...)
		rk, _ := task.ReminderKind(kind)
		if detached != nil {
			if rem, ok := canonical(convertReminders(t.Reminders, rk, *detached)); ok && len(rem) > 0 && rem[0].Kind == rk {
				c.Reminders = rem
				p = append(p, "reminders")
			}
		}
	}
	p = append(p, "sort_key")
	if headerSortKey != "" {
		c.HeaderSortKey = headerSortKey
		p = append(p, "header_sort_key")
	}
	if t.Cover != nil {
		cv := *t.Cover
		c.Cover = &cv
		p = append(p, "cover")
	}
	if t.GoalID != nil {
		g := *t.GoalID
		c.GoalID = &g
		p = append(p, "goal_id")
	}
	out := []Edit{{Op: planner.OpCreate, Task: c, Paths: p}}
	for _, tag := range r.LiveTagsOf(t.ID) {
		out = append(out, Edit{Op: planner.OpCreate, Paths: []string{"task_id", "tag_id"}, Link: &tasktag.TaskTag{
			ID: tasktag.LinkID(id, tag), WorkspaceID: t.WorkspaceID, TaskID: id, TagID: tag,
		}})
	}
	return out
}

// exdate is one UPDATE inserting the occurrence's date into the exdates, in order.
func exdate(t task.Task, day recurrence.Day) Edit {
	u := t
	u.Exdates = append(slices.Clone(t.Exdates), *dateOf(day))
	slices.SortFunc(u.Exdates, func(a, b task.Date) int { return int(dayOf(a) - dayOf(b)) })
	return Edit{Op: planner.OpUpdate, Task: u, Paths: []string{"exdates"}}
}

// kindOf is the kind of the schedule a task's fields make, as the web's scheduleOf reads it: a
// timed one missing an instant is none, as is an unspecified kind.
func kindOf(s task.Task) task.ScheduleKind {
	switch {
	case s.ScheduleKind == task.ScheduleAllDay:
		return task.ScheduleAllDay
	case s.ScheduleKind == task.ScheduleTimed && s.StartAt != nil && s.EndAt != nil:
		return task.ScheduleTimed
	}
	return task.ScheduleNone
}

// writeSchedule writes the six schedule fields of s into dst, the other kind's cleared (the web's
// scheduleFields(scheduleOf(s))).
func writeSchedule(dst *task.Task, s task.Task) {
	dst.ScheduleKind = kindOf(s)
	dst.StartDate, dst.EndDate, dst.StartAt, dst.EndAt, dst.TZ = nil, nil, nil, nil, ""
	switch dst.ScheduleKind {
	case task.ScheduleAllDay:
		dst.StartDate, dst.EndDate = s.StartDate, s.EndDate
	case task.ScheduleTimed:
		dst.StartAt, dst.EndAt, dst.TZ = s.StartAt, s.EndAt, s.TZ
	}
}

// shapeOf places a task's schedule on its own wall clock (the web's shapeOf) in a Series' Anchor,
// SpanDays and Timed; false for no date or one that cannot be read (an all-day end before its
// start, a timed one with no zone, a zone the planner does not load, or no duration).
func shapeOf(s task.Task) (series.Series, bool) {
	switch kindOf(s) {
	case task.ScheduleAllDay:
		if s.StartDate == nil || s.EndDate == nil {
			return series.Series{}, false
		}
		a, b := dayOf(*s.StartDate), dayOf(*s.EndDate)
		if b < a {
			return series.Series{}, false
		}
		return series.Series{Anchor: a, SpanDays: int(b - a)}, true
	case task.ScheduleTimed:
		if s.TZ == "" || !s.EndAt.After(*s.StartAt) {
			return series.Series{}, false
		}
		loc, ok := planner.LoadZone(s.TZ)
		if !ok {
			return series.Series{}, false
		}
		day, minute := wall(*s.StartAt, loc)
		// An end at midnight closes the day before, it does not start the next one.
		endDay, _ := wall(s.EndAt.Add(-time.Nanosecond), loc)
		return series.Series{Anchor: day, SpanDays: int(endDay - day), Timed: &series.Wall{StartMinute: minute, Duration: s.EndAt.Sub(*s.StartAt), Loc: loc}}, true
	}
	return series.Series{}, false
}

// scheduleAt is the schedule of the occurrence on day (the web's scheduleAt): the anchor's shifted
// by whole days (all-day), or the wall start minute in tz that day plus the duration (timed,
// series.AtWall: a gap moves forward, an overlap takes the earlier instant).
func scheduleAt(s series.Series, tz string, day recurrence.Day) task.Task {
	if s.Timed == nil {
		return task.Task{ScheduleKind: task.ScheduleAllDay, StartDate: dateOf(day), EndDate: dateOf(day + recurrence.Day(s.SpanDays))}
	}
	at := series.AtWall(day, s.Timed.StartMinute, s.Timed.Loc)
	end := at.Add(s.Timed.Duration)
	return task.Task{ScheduleKind: task.ScheduleTimed, StartAt: &at, EndAt: &end, TZ: tz}
}

// wall is the date and minute of day that loc's wall clock shows at i.
func wall(i time.Time, loc *time.Location) (recurrence.Day, int) {
	w := i.In(loc)
	return recurrence.DayOf(w.Year(), int(w.Month()), w.Day()), w.Hour()*60 + w.Minute()
}

func dayOf(d task.Date) recurrence.Day { return recurrence.DayOf(d.Year, int(d.Month), d.Day) }

func dateOf(d recurrence.Day) *task.Date {
	y, m, dd := d.Civil()
	return &task.Date{Year: y, Month: time.Month(m), Day: dd}
}

// remindersFor is what a schedule change to kind writes (the web's remindersFor, M5c A2, A3, O2);
// false = leave the reminders alone (unmasked). No date: none, when the task has reminders. A task
// without reminders: the kind's default on its first date, nothing on a move. A task with
// reminders: nothing within their kind, the conversion on a kind change.
func remindersFor(t task.Task, kind task.ScheduleKind, d Defaults) ([]reminder.Reminder, bool) {
	rk, scheduled := task.ReminderKind(kind)
	if !scheduled {
		return []reminder.Reminder{}, len(t.Reminders) > 0
	}
	if len(t.Reminders) == 0 {
		firstDate := t.ScheduleKind != task.ScheduleAllDay && t.ScheduleKind != task.ScheduleTimed
		if firstDate && len(d.of(rk)) > 0 {
			return slices.Clone(d.of(rk)), true
		}
		return nil, false
	}
	if allOf(t.Reminders, rk) {
		return nil, false
	}
	return convertReminders(t.Reminders, rk, d), true
}

// convertReminders (A2): none stays none, a list of kind stays itself, else the kind's default or,
// when that is empty, the basic reminder ("At start" / "On the day · 09:00").
func convertReminders(list []reminder.Reminder, kind reminder.Kind, d Defaults) []reminder.Reminder {
	switch {
	case len(list) == 0:
		return []reminder.Reminder{}
	case allOf(list, kind):
		return slices.Clone(list)
	case len(d.of(kind)) > 0:
		return slices.Clone(d.of(kind))
	case kind == reminder.Timed:
		return []reminder.Reminder{{Kind: reminder.Timed}}
	}
	return []reminder.Reminder{{Kind: reminder.AllDay, Minute: 9 * 60}}
}

func allOf(list []reminder.Reminder, kind reminder.Kind) bool {
	for _, r := range list {
		if r.Kind != kind {
			return false
		}
	}
	return true
}

// canonical is the list in the canonical order (reminder.Less), valid as reminder.Validate checks
// it: unique, at most five, one kind, in bounds (the web's canonical); false when invalid.
func canonical(list []reminder.Reminder) ([]reminder.Reminder, bool) {
	sorted := slices.Clone(list)
	slices.SortStableFunc(sorted, func(a, b reminder.Reminder) int {
		switch {
		case reminder.Less(a, b):
			return -1
		case reminder.Less(b, a):
			return 1
		}
		return 0
	})
	return sorted, reminder.Validate(sorted) == nil
}

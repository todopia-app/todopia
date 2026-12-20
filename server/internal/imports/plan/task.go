package plan

import (
	"cmp"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Domain bounds of planner/task (spec §6).
const (
	maxTitle       = 500
	maxDescription = 100 * 1024
	maxAllDayDays  = 366 // end date minus start date, as planner/task counts it
	maxTimed       = 14 * 24 * time.Hour
	day            = 24 * time.Hour
	// defaultDuration is the settings' own default task length (planner/settings).
	defaultDuration = time.Hour
)

// The instants the wire carries (google.protobuf.Timestamp): years 1 to 9999;
// the zero time is none (an unknown creation time is the server's now).
var (
	minInstant = time.Date(1, 1, 1, 0, 0, 0, 0, time.UTC)
	maxInstant = time.Date(9999, 12, 31, 23, 59, 59, 999_999_999, time.UTC)
)

func inRange(t time.Time) bool { return !t.IsZero() && !t.Before(minInstant) && !t.After(maxInstant) }

// emitRow writes the create of kept row i (spec §6.2-§6.8).
func (b *builder) emitRow(i int, list uuid.UUID, parent *uuid.UUID, sortKey string) {
	t := &b.s.Tasks[i]
	id := b.newID()
	b.ids[i] = id
	b.emitted = append(b.emitted, i)
	p := &pb.Task{Id: id.String(), ListId: list.String(), SortKey: sortKey}
	paths := []string{"list_id"}
	if parent != nil {
		p.ParentTaskId = parent.String()
		paths = append(paths, "parent_task_id")
	}
	p.Title = b.title(i, t.Title, "")
	paths = append(paths, "title")
	if p.DescriptionMd = b.description(i, t.Description); p.DescriptionMd != "" {
		paths = append(paths, "description_md")
	}
	p.Status = statusOf(t)
	if t.Kind != model.KindNote {
		p.Priority = uint32(min(max(t.Priority, 0), 3))
	}
	paths = append(paths, "status", "priority")

	scheduled := t.Kind != model.KindNote && b.schedule(i, t, p)
	if scheduled {
		paths = append(paths, "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz")
		if p.Reminders = b.reminders(i, t, p.ScheduleKind); len(p.Reminders) > 0 {
			paths = append(paths, "reminders")
		}
	} else {
		p.ScheduleKind = pb.ScheduleKind_SCHEDULE_KIND_NONE
		paths = append(paths, "schedule_kind")
		b.lost(i, t)
	}
	if b.repeat(i, t, scheduled, p) {
		paths = append(paths, "rrule", "repeat_mode")
	}
	paths = append(paths, "sort_key")
	paths = append(paths, b.history(t, p, p.Status)...)
	b.p.Mutations = append(b.p.Mutations, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: p.Id, Op: pb.Op_OP_CREATE,
		Patch: &pb.Mutation_Task{Task: p}, Mask: mask(paths...)})
	b.p.Entities = append(b.p.Entities, Entity{Kind: KindTask, ID: id, SourceKey: t.Key})
	b.count(p.Status, parent != nil)
}

// emitItem writes checklist item n of row owner as a subtask: open, or done at
// the row's closing time (its creation time when it has none).
func (b *builder) emitItem(owner, n int, list, parent uuid.UUID, sortKey string) {
	t := &b.s.Tasks[owner]
	it := t.Items[n]
	id := b.newID()
	p := &pb.Task{Id: id.String(), ListId: list.String(), ParentTaskId: parent.String(), Title: b.title(owner, it.Title, "checklist item"),
		Status: pb.TaskStatus_TASK_STATUS_TODO, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE, SortKey: sortKey}
	if it.Done {
		p.Status = pb.TaskStatus_TASK_STATUS_DONE
	}
	paths := append([]string{"list_id", "parent_task_id", "title", "status", "priority", "schedule_kind", "sort_key"}, b.history(t, p, p.Status)...)
	b.p.Mutations = append(b.p.Mutations, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: p.Id, Op: pb.Op_OP_CREATE,
		Patch: &pb.Mutation_Task{Task: p}, Mask: mask(paths...)})
	b.p.Entities = append(b.p.Entities, Entity{Kind: KindTask, ID: id, SourceKey: t.Key + "#" + strconv.Itoa(n+1)})
	b.p.Summary.Tasks.Subtasks++
	b.p.Summary.Tasks.ChecklistItems++
}

// priorityNames are the priorities 0-3, for a report note.
var priorityNames = [...]string{"none", "low", "medium", "high"}

func statusOf(t *model.Task) pb.TaskStatus {
	switch {
	case t.Kind == model.KindNote:
		return pb.TaskStatus_TASK_STATUS_NOTE
	case t.Status == model.StatusDone:
		return pb.TaskStatus_TASK_STATUS_DONE
	case t.Status == model.StatusWontDo:
		return pb.TaskStatus_TASK_STATUS_WONT_DO
	}
	return pb.TaskStatus_TASK_STATUS_TODO
}

// history keeps the source's times (ADR 0037): created_at, and for a closed
// status completed_at, the closing time clamped to the creation time (a closed
// row without one closes when it was created). A time outside the wire's range
// is left to the server.
func (b *builder) history(t *model.Task, p *pb.Task, status pb.TaskStatus) []string {
	var paths []string
	if inRange(t.Created) {
		p.CreatedAt = timestamppb.New(t.Created)
		paths = append(paths, "created_at")
	}
	if status != pb.TaskStatus_TASK_STATUS_DONE && status != pb.TaskStatus_TASK_STATUS_WONT_DO {
		return paths
	}
	closed := t.Closed
	if closed.IsZero() || closed.Before(t.Created) {
		closed = t.Created
	}
	if inRange(closed) {
		p.CompletedAt = timestamppb.New(closed)
		paths = append(paths, "completed_at")
	}
	return paths
}

// title is a title as a task's: trimmed, at most 500 runes (title_cut).
func (b *builder) title(i int, raw, what string) string {
	s := strings.TrimSpace(clean(raw))
	if n := utf8.RuneCountInString(s); n > maxTitle {
		s = strings.TrimSpace(string([]rune(s)[:maxTitle]))
		detail := fmt.Sprintf("%d characters", n)
		if what != "" {
			detail = what + ", " + detail
		}
		b.change(i, model.CodeTitleCut, detail)
	}
	return s
}

// description is a description as a task's: at most 100 KB, cut on a rune (description_cut).
func (b *builder) description(i int, raw string) string {
	s := clean(raw)
	if len(s) <= maxDescription {
		return s
	}
	cut := maxDescription
	for !utf8.RuneStart(s[cut]) {
		cut--
	}
	b.change(i, model.CodeDescriptionCut, fmt.Sprintf("%d bytes", len(s)))
	return s[:cut]
}

// zoneOf resolves a schedule's zone: its own, else the user's, else UTC with a
// no_zone change (spec §6.4; the zone rule of model.Schedule).
func (b *builder) zoneOf(i int, s model.Schedule) (string, *time.Location) {
	if s.Zone != "" {
		if loc, ok := planner.LoadZone(s.Zone); ok {
			return s.Zone, loc
		}
	}
	if b.noZone && !b.noZoneNoted[i] {
		b.noZoneNoted[i] = true
		b.change(i, model.CodeNoZone, "UTC")
	}
	return b.zone, b.loc
}

// schedule writes row i's schedule into p within the domain's bounds; false
// when the row keeps no date (none, or one outside the wire's years).
func (b *builder) schedule(i int, t *model.Task, p *pb.Task) bool {
	s := t.Schedule
	switch s.Kind {
	case task.ScheduleTimed:
		zone, loc := b.zoneOf(i, s)
		start, end := s.Start, s.End
		if s.Floating { // the wall clock, read in the resolved zone
			start, end = rewall(start, loc), rewall(end, loc)
		}
		if !end.After(start) {
			end = start.Add(b.defaultDuration())
		}
		if d := end.Sub(start); d > maxTimed {
			end = start.Add(maxTimed)
			b.change(i, model.CodeSpanCut, fmt.Sprintf("%d days → 14 days", (d+day-1)/day))
		}
		if !inRange(start) || !inRange(end) {
			return false
		}
		p.ScheduleKind, p.StartAt, p.EndAt, p.Tz = pb.ScheduleKind_SCHEDULE_KIND_TIMED, timestamppb.New(start), timestamppb.New(end), zone
		return true
	case task.ScheduleAllDay:
		var first, last time.Time
		if s.StartDate != nil {
			first, last = dayOf(*s.StartDate), dayOf(*s.StartDate)
			if s.EndDate != nil {
				last = dayOf(*s.EndDate)
			}
		} else { // the instants of local midnights: their dates in the resolved zone
			_, loc := b.zoneOf(i, s)
			first, last = localDay(s.Start, loc), localDay(s.End, loc)
		}
		if last.Before(first) {
			last = first
		}
		if last.Sub(first) > maxAllDayDays*day { // planner/task's bound: the end at most 366 days after the start
			days := int(last.Sub(first)/day) + 1
			last = first.AddDate(0, 0, maxAllDayDays)
			b.change(i, model.CodeSpanCut, fmt.Sprintf("%d days → %d days", days, maxAllDayDays+1))
		}
		if first.Year() < 1 || last.Year() > 9999 {
			return false
		}
		p.ScheduleKind, p.StartDate, p.EndDate = pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, first.Format(time.DateOnly), last.Format(time.DateOnly)
		return true
	}
	return false
}

func (b *builder) defaultDuration() time.Duration {
	if b.st.DefaultDurationMin > 0 {
		return min(time.Duration(b.st.DefaultDurationMin)*time.Minute, maxTimed)
	}
	return defaultDuration
}

// rewall reads t's UTC fields as a wall clock in loc.
func rewall(t time.Time, loc *time.Location) time.Time {
	return time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), loc)
}

func localDay(t time.Time, loc *time.Location) time.Time {
	y, m, d := t.In(loc).Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

// dayOf is a date as UTC midnight, normalized (the 30th of February is the 2nd of March).
func dayOf(d task.Date) time.Time { return time.Date(d.Year, d.Month, d.Day, 0, 0, 0, 0, time.UTC) }

// lost reports what an undated row loses: a note's date, reminders and repeat
// (note_date_dropped) and priority (note_priority_dropped, ADR 0030), or a date outside the wire's years with its reminders
// and repeat; a row without a date in the source loses its reminders.
func (b *builder) lost(i int, t *model.Task) {
	var parts []string
	dated := t.Schedule.Kind != task.ScheduleNone
	if dated {
		parts = append(parts, "date")
	}
	switch {
	case dated || t.Kind == model.KindNote:
		if len(t.Reminders) > 0 {
			parts = append(parts, "reminders")
		}
		if t.Repeat != "" && t.Status == model.StatusOpen {
			parts = append(parts, "repeat")
		}
	default:
		for _, r := range t.Reminders {
			b.change(i, model.CodeReminderDropped, r.Code()+": no date")
		}
	}
	code := model.CodeDateOutOfRange
	if t.Kind == model.KindNote {
		code = model.CodeNoteDateDropped
	}
	if len(parts) > 0 {
		b.change(i, code, strings.Join(parts, ", "))
	}
	if t.Kind == model.KindNote && t.Priority != 0 {
		b.change(i, model.CodeNotePriorityDropped, priorityNames[min(max(t.Priority, 0), 3)])
	}
}

// remindAt turns the kept rows' RemindAt, a moment, into an all-day reminder in the user's zone: so many days before
// the start, at that minute. A row without a date gets the reminder's day (date_from_reminder), since a reminder here
// needs one; a reminder after the start day has no place (reminder_dropped). The caller's snapshot stays as it is.
func (b *builder) remindAt() {
	b.s.Tasks = slices.Clone(b.s.Tasks)
	for i := range b.s.Tasks {
		t := &b.s.Tasks[i]
		if !b.kept[i] || t.RemindAt.IsZero() || t.Kind == model.KindNote {
			continue
		}
		_, loc := b.zoneOf(i, model.Schedule{})
		at := t.RemindAt.In(loc)
		on := localDay(at, loc)
		if t.Schedule.Kind == task.ScheduleNone {
			d := task.Date{Year: on.Year(), Month: on.Month(), Day: on.Day()}
			t.Schedule = model.Schedule{Kind: task.ScheduleAllDay, StartDate: &d, EndDate: &d}
			b.change(i, model.CodeDateFromReminder, on.Format(time.DateOnly))
		}
		if t.Schedule.StartDate == nil { // not the reader's contract: nothing to count from
			continue
		}
		days := int(dayOf(*t.Schedule.StartDate).Sub(on) / day)
		if days < 0 {
			b.change(i, model.CodeReminderDropped, at.Format("2006-01-02 15:04")+": after the due date")
			continue
		}
		t.Reminders = append(slices.Clone(t.Reminders), reminder.Reminder{Kind: reminder.AllDay, DaysBefore: days, Minute: at.Hour()*60 + at.Minute()})
	}
}

// reminders keeps the row's reminders that fit its schedule (planner/reminder):
// of its kind, in bounds, at most five, the earliest first.
func (b *builder) reminders(i int, t *model.Task, kind pb.ScheduleKind) []*pb.Reminder {
	k := reminder.Timed
	if kind == pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY {
		k = reminder.AllDay
	}
	var keep []reminder.Reminder
	for _, r := range t.Reminders {
		if why := misfit(r, k); why != "" {
			b.change(i, model.CodeReminderDropped, r.Code()+": "+why)
			continue
		}
		keep = append(keep, r)
	}
	slices.SortStableFunc(keep, func(x, y reminder.Reminder) int {
		return cmp.Compare(btoi(reminder.Less(y, x)), btoi(reminder.Less(x, y)))
	})
	keep = slices.Compact(keep)
	if len(keep) > reminder.Max {
		for _, r := range keep[reminder.Max:] {
			b.change(i, model.CodeReminderDropped, r.Code()+": more than 5")
		}
		keep = keep[:reminder.Max]
	}
	var out []*pb.Reminder
	for _, r := range keep {
		if r.Kind == reminder.Timed {
			out = append(out, &pb.Reminder{Kind: &pb.Reminder_BeforeMin{BeforeMin: uint32(r.BeforeMin)}})
		} else {
			out = append(out, &pb.Reminder{Kind: &pb.Reminder_Day{Day: &pb.DayReminder{DaysBefore: uint32(r.DaysBefore), Minute: uint32(r.Minute)}}})
		}
	}
	return out
}

func btoi(v bool) int {
	if v {
		return 1
	}
	return 0
}

// misfit says why a reminder does not fit a schedule whose reminders are of kind k ("" when it fits).
func misfit(r reminder.Reminder, k reminder.Kind) string {
	switch {
	case r.Kind != k:
		return "of another kind"
	case k == reminder.Timed && r.BeforeMin < 0, k == reminder.AllDay && r.DaysBefore < 0:
		return "after the start"
	case k == reminder.Timed && r.BeforeMin > reminder.MaxBeforeMin, k == reminder.AllDay && r.DaysBefore > reminder.MaxDaysBefore:
		return "more than 28 days before"
	case k == reminder.AllDay && (r.Minute < 0 || r.Minute > reminder.MaxMinute):
		return "not a time of day"
	}
	return ""
}

// repeat writes an open series' rule (mode "by due date", spec §6.6). A closed
// row is one occurrence of its series and repeats no more; an undated row
// cannot repeat (repeat_unsupported); a subtask repeats as any task (ADR 0068). A zoneless row's rule is read
// again in the resolved zone, so an UNTIL falls on the user's date.
func (b *builder) repeat(i int, t *model.Task, scheduled bool, p *pb.Task) bool {
	if t.Repeat == "" || t.Status != model.StatusOpen || t.Kind == model.KindNote {
		return false
	}
	if !scheduled {
		if t.Schedule.Kind == task.ScheduleNone {
			b.change(i, model.CodeRepeatUnsupported, "no date")
		}
		return false
	}
	rule, detail := t.Repeat, t.RepeatRaw
	if detail == "" {
		detail = t.Repeat
	}
	var err error
	if s := t.Schedule; s.Zone == "" && !s.Floating && t.RepeatRaw != "" {
		_, loc := b.zoneOf(i, s)
		rule, err = model.CanonicalRuleIn(t.RepeatRaw, loc)
	}
	if err == nil {
		_, err = recurrence.Parse(rule)
	}
	if err != nil {
		b.change(i, model.CodeRepeatUnsupported, clip(detail))
		return false
	}
	p.Rrule, p.RepeatMode = rule, pb.RepeatMode_REPEAT_MODE_DUE
	return true
}

// clip shortens a source value for a report note.
func clip(s string) string {
	if r := []rune(s); len(r) > 40 {
		return string(r[:40]) + "…"
	}
	return s
}

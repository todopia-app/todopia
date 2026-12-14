package tools

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// The read tools' output shapes (spec §2 "Results"), which the write tools reuse: short, structured, ids and titles,
// dates and times in the result's zone.

// localTime is how a result writes an instant: local, without an offset, in the result's zone.
const localTime = "2006-01-02T15:04"

// TaskOut is a task as the tools answer it.
type TaskOut struct {
	ID       string   `json:"id"`
	Title    string   `json:"title"`
	List     string   `json:"list" jsonschema:"The name of its list."`
	ListID   string   `json:"list_id" jsonschema:"The id of its list (list names can repeat)."`
	Status   string   `json:"status" jsonschema:"todo, done, wont_do (closed without being done), note (no checkbox and no date) or backlog."`
	Priority string   `json:"priority" jsonschema:"high, medium, low or none."`
	Parent   string   `json:"parent_id,omitempty" jsonschema:"The id of the task it is a subtask of; absent for a top-level task."`
	Tags     []string `json:"tags" jsonschema:"The names of its tags."`
	AllDay   bool     `json:"all_day" jsonschema:"True for a task on whole days (date, end_date); false for one at a time (start, end) or without a date."`
	Date     string   `json:"date,omitempty" jsonschema:"An all-day task's day, YYYY-MM-DD."`
	EndDate  string   `json:"end_date,omitempty" jsonschema:"An all-day task's last day, when it spans several."`
	Start    string   `json:"start,omitempty" jsonschema:"A timed task's start, local time in the result's zone, as 2026-12-14T18:00."`
	End      string   `json:"end,omitempty" jsonschema:"A timed task's end, as start."`
	// Occurrence is set on a repeating task's occurrence in an agenda.
	Occurrence string `json:"occurrence,omitempty" jsonschema:"On an occurrence of a repeating task: its date (YYYY-MM-DD, on the task's own clock), which names this occurrence to the other tools; date or start says when it is."`
	// Continues is set in an agenda on the days after an item's first.
	Continues  bool     `json:"continues,omitempty" jsonschema:"In an agenda: true on each day after the first of a task that spans several days; the same task, with its whole start and end."`
	Repeat     string   `json:"repeat,omitempty" jsonschema:"How it repeats, in words; absent when it does not repeat."`
	RepeatRule string   `json:"repeat_rule,omitempty" jsonschema:"Its repeat rule (an RRULE)."`
	Reminders  []string `json:"reminders" jsonschema:"Its reminders, in words."`
	Subtasks   int      `json:"subtasks" jsonschema:"How many subtasks it has (not in Trash)."`
	// Description is filled by get_task only.
	Description string `json:"description,omitempty" jsonschema:"Its description (markdown); only get_task returns it."`
}

// EventOut is an event of one of the person's visible connected calendars (Google Calendar), read only.
type EventOut struct {
	Title    string `json:"title" jsonschema:"Busy when the calendar shows only that the time is taken."`
	Calendar string `json:"calendar" jsonschema:"The name of its calendar."`
	Start    string `json:"start" jsonschema:"An all-day event's first day (YYYY-MM-DD); a timed one's start, local time in the result's zone."`
	End      string `json:"end" jsonschema:"An all-day event's last day; a timed one's end."`
	AllDay   bool   `json:"all_day"`
	// Continues is set in an agenda on the days after an event's first.
	Continues bool `json:"continues,omitempty" jsonschema:"True on each day after the first of an event that spans several days."`
}

// AgendaOut is get_agenda's answer.
type AgendaOut struct {
	Now      string   `json:"now" jsonschema:"The person's current local time in zone."`
	Zone     string   `json:"zone" jsonschema:"The IANA time zone every time in this result is in."`
	ZoneNote string   `json:"zone_note,omitempty" jsonschema:"Set when the person's time zone is not known."`
	Days     []DayOut `json:"days" jsonschema:"The days of the range that have something, in order."`
	// Truncated is true when the range held more than agendaCap items: the listed days are whole (capWholeDays).
	Truncated bool `json:"truncated" jsonschema:"True when the range held more than 500 items: only whole days up to 500 items are here, so ask again from the day after the last one listed (when the first day alone holds more, it is listed in part and marked incomplete)."`
}

// DayOut is one day of an agenda.
type DayOut struct {
	Date    string     `json:"date"`
	Weekday string     `json:"weekday"`
	Tasks   []TaskOut  `json:"tasks" jsonschema:"All-day tasks first, then timed ones by start. A task or an occurrence that spans several days is on every day it covers, with continues on the days after its first."`
	Events  []EventOut `json:"events" jsonschema:"Calendar events, as tasks are ordered and listed."`
	// Incomplete marks a single day that held more than agendaCap items: only its first ones are listed.
	Incomplete bool `json:"incomplete,omitempty" jsonschema:"True when this day alone holds more than 500 items: only its first 500 are here."`
}

var priorities = [...]string{"none", "low", "medium", "high"}

// newTaskOut is t, decoded from its row, with its own schedule in loc (a repeating task's: its current occurrence)
// and no tags (withTags fills them).
func newTaskOut(t task.Task, list string, subtasks int64, loc *time.Location) TaskOut {
	o := TaskOut{ID: t.ID.String(), Title: t.Title, List: list, ListID: t.ListID.String(), Status: string(t.Status), Priority: "none",
		Tags: []string{}, Reminders: make([]string, 0, len(t.Reminders)), Subtasks: int(subtasks)}
	if t.Priority >= 0 && t.Priority < len(priorities) {
		o.Priority = priorities[t.Priority]
	}
	if t.ParentTaskID != nil {
		o.Parent = t.ParentTaskID.String()
	}
	for _, r := range t.Reminders {
		o.Reminders = append(o.Reminders, DescribeReminder(r))
	}
	if t.RRule != "" {
		o.RepeatRule = t.RRule
		if rule, err := recurrence.Parse(t.RRule); err == nil {
			mode := pb.RepeatMode_REPEAT_MODE_DUE
			if t.RepeatMode == task.RepeatCompletion {
				mode = pb.RepeatMode_REPEAT_MODE_COMPLETION
			}
			o.Repeat = Describe(rule, mode)
		}
	}
	switch {
	case t.ScheduleKind == task.ScheduleAllDay && t.StartDate != nil && t.EndDate != nil:
		o.setDays(dayOfDate(*t.StartDate), dayOfDate(*t.EndDate))
	case t.ScheduleKind == task.ScheduleTimed && t.StartAt != nil && t.EndAt != nil:
		o.setTimes(*t.StartAt, *t.EndAt, loc)
	}
	return o
}

// setDays makes o all-day on start..end.
func (o *TaskOut) setDays(start, end recurrence.Day) {
	o.AllDay, o.Date, o.EndDate = true, start.String(), ""
	if end != start {
		o.EndDate = end.String()
	}
}

// setTimes makes o timed from start to end, written in loc.
func (o *TaskOut) setTimes(start, end time.Time, loc *time.Location) {
	o.AllDay, o.Start, o.End = false, start.In(loc).Format(localTime), end.In(loc).Format(localTime)
}

// withTags fills each task's tags, the names of its live tags in the person's tag order, in one query for all (the
// same task may come several times: an agenda's occurrences).
func (t *toolset) withTags(ctx context.Context, ws uuid.UUID, tasks ...*TaskOut) error {
	if len(tasks) == 0 {
		return nil
	}
	ids := make([]pgtype.UUID, len(tasks))
	for i, o := range tasks {
		id, err := uuid.Parse(o.ID)
		if err != nil {
			return fmt.Errorf("tags: task id %q: %w", o.ID, err)
		}
		ids[i] = pgUUID(id)
	}
	rows, err := t.q.AssistantTaskTags(ctx, q.AssistantTaskTagsParams{WorkspaceID: pgUUID(ws), TaskIds: ids})
	if err != nil {
		return fmt.Errorf("tags: %w", err)
	}
	names := make(map[[16]byte][]string)
	for _, r := range rows {
		names[r.TaskID.Bytes] = append(names[r.TaskID.Bytes], r.Name)
	}
	for i, o := range tasks {
		if n, ok := names[ids[i].Bytes]; ok {
			o.Tags = n
		}
	}
	return nil
}

func dayOfDate(d task.Date) recurrence.Day { return recurrence.DayOf(d.Year, int(d.Month), d.Day) }

// dayOf is the date t's own location shows.
func dayOf(t time.Time) recurrence.Day { return recurrence.DayOf(t.Year(), int(t.Month()), t.Day()) }

// dayOfPG is a stored date.
func dayOfPG(d pgtype.Date) recurrence.Day { return dayOf(d.Time) }

func pgDate(d recurrence.Day) pgtype.Date {
	y, m, dd := d.Civil()
	return pgtype.Date{Time: time.Date(y, time.Month(m), dd, 0, 0, 0, 0, time.UTC), Valid: true}
}

func pgTime(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

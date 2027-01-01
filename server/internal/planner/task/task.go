// Package task holds the task entity, its validation rules, schedule
// invariants and normalization (spec §3.2).
package task

import (
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/cover"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/reminder"
)

// Status is a task's workflow state.
type Status string

// Task statuses.
const (
	StatusBacklog Status = "backlog"
	StatusTodo    Status = "todo"
	StatusDone    Status = "done"
	// StatusNote is a task with no lifecycle: never done, never scheduled (ADR 0030).
	StatusNote Status = "note"
	// StatusWontDo is a task closed without being done (ADR 0035). It is closed like StatusDone:
	// it carries completed_at as its closing time and leaves the open-task views.
	StatusWontDo Status = "wont_do"
)

// ScheduleKind says how a task is scheduled.
type ScheduleKind string

// Schedule kinds.
const (
	ScheduleNone   ScheduleKind = "none"
	ScheduleAllDay ScheduleKind = "all_day"
	ScheduleTimed  ScheduleKind = "timed"
)

// RepeatMode is how a repeating task finds its next occurrence (ADR 0017).
type RepeatMode string

// Repeat modes. An empty mode counts as RepeatDue (Normalize writes it).
const (
	RepeatDue        RepeatMode = "due"
	RepeatCompletion RepeatMode = "completion"
)

const (
	maxExdates      = 1000
	maxTitleRunes   = 500
	maxDescription  = 100 * 1024
	maxAllDayDays   = 366
	maxTimedMinutes = 14 * 24 * 60
)

// Date is a calendar date without a time zone.
type Date struct {
	Year  int
	Month time.Month
	Day   int
}

// ParseDate parses a strict YYYY-MM-DD date.
func ParseDate(s string) (Date, error) {
	t, err := time.Parse(time.DateOnly, s)
	if err != nil || len(s) != len(time.DateOnly) {
		return Date{}, fmt.Errorf("invalid date %q, want YYYY-MM-DD", s)
	}
	return Date{Year: t.Year(), Month: t.Month(), Day: t.Day()}, nil
}

// String formats the date as YYYY-MM-DD.
func (d Date) String() string { return fmt.Sprintf("%04d-%02d-%02d", d.Year, int(d.Month), d.Day) }

func (d Date) time() time.Time { return time.Date(d.Year, d.Month, d.Day, 0, 0, 0, 0, time.UTC) }

// Task is a unit of work, optionally nested under another task. A task with a
// rule is a series and its schedule the current occurrence (ADR 0017).
type Task struct {
	ID, WorkspaceID, ListID uuid.UUID
	ParentTaskID            *uuid.UUID
	Title, DescriptionMD    string
	Status                  Status
	Priority                int
	SortKey                 string
	// HeaderSortKey orders the calendar header bars of one start day (ADR 0021); empty = never ordered.
	HeaderSortKey      string
	CompletedAt        *time.Time
	ScheduleKind       ScheduleKind
	StartDate, EndDate *Date
	StartAt, EndAt     *time.Time
	TZ                 string
	// RRule is the canonical rule of planner/recurrence; empty = does not repeat.
	RRule      string
	RepeatMode RepeatMode
	// Exdates are skipped or detached occurrence dates on the series' wall clock, strictly increasing.
	Exdates []Date
	// Reminders are relative to the start, of the schedule's kind, canonical (M5c, ADR 0018).
	Reminders []reminder.Reminder
	// Cover is the task's background photo; nil = none.
	Cover *cover.Cover
	// GoalID is the goal the task is a step of (goals spec §4.3); nil = none. A link to a goal trashed since stays
	// and reads as no goal; the goal's purge clears it.
	GoalID *uuid.UUID
	// GoalSortKey orders the open steps of the task's goal (ADR 0069); empty = never ordered. It belongs to the goal:
	// Normalize clears it without a goal and when the goal changes without it.
	GoalSortKey string
	// Pinned keeps a note before the others on the Notes page (ADR 0102); Normalize clears it on anything but a note.
	Pinned               bool
	CreatedAt, UpdatedAt time.Time
	DeletedAt            *time.Time
	TrashBatchID         *uuid.UUID
}

// Facts are the stored facts the caller loads for Normalize and Validate.
type Facts struct {
	Prev                                  *Task
	ListFound, ListLive, ListSameWS       bool
	ParentFound, ParentLive, ParentSameWS bool
	ParentListID                          uuid.UUID
	// AncestorIDs lists the ancestors of the new position, starting at the parent, upward.
	AncestorIDs []uuid.UUID
	// SubtreeHeight is the height of the live subtree rooted at the entity
	// (1 = leaf, 0 is treated as 1). Load it when the parent reference changes.
	SubtreeHeight int
	HasChildren   bool
	// ClosedAt is the closing time a create by the system actor supplies (an import keeps the
	// source's history, ADR 0037); Normalize uses it instead of now for a closed create.
	ClosedAt *time.Time
	// GoalChecked says the caller loaded the next goal's facts (GoalFound, GoalLive, GoalSameWS). Load them exactly
	// when GoalChanged(Prev, next) (an unchanged link is never re-checked), then run NormalizeGoal.
	GoalChecked, GoalFound, GoalLive, GoalSameWS bool
}

func hasSchedule(t *Task) bool {
	return t.ScheduleKind != ScheduleNone && t.ScheduleKind != ""
}

// ReminderKind is the reminder kind that fits schedule kind k; false for no
// schedule (or an unknown kind), which takes no reminders (M5c O2, A2).
func ReminderKind(k ScheduleKind) (reminder.Kind, bool) {
	switch k {
	case ScheduleTimed:
		return reminder.Timed, true
	case ScheduleAllDay:
		return reminder.AllDay, true
	}
	return 0, false
}

// Normalize applies the server-side normalization to next, after the field merge.
func Normalize(next *Task, prev *Task, f Facts, now time.Time) {
	if next.ParentTaskID != nil && f.ParentFound {
		next.ListID = f.ParentListID
	}
	if (next.Status == StatusBacklog || next.Status == StatusNote) && hasSchedule(next) {
		// A date is never silently lost: a merge pairing one device's convert-to-note with another's
		// date keeps the date and the task becomes a todo (ADR 0030).
		next.Status = StatusTodo
	}
	if !hasSchedule(next) { // no schedule => no repeat (A5)
		next.RRule, next.Exdates, next.RepeatMode = "", nil, RepeatDue
	}
	// No rule => no exdates: a skip (an exdates-only UPDATE) merged after another
	// device stopped the repeat would otherwise be refused (spec M5b §7.3).
	if next.RRule == "" {
		next.Exdates = nil
	}
	if next.RepeatMode == "" {
		next.RepeatMode = RepeatDue
	}
	// No schedule => no reminders (O2); a reminder of the other kind is dropped (A2):
	// a merge may pair one device's schedule with another's reminders.
	if k, ok := ReminderKind(next.ScheduleKind); ok {
		next.Reminders = reminder.ForKind(next.Reminders, k)
	} else {
		next.Reminders = nil
	}
	// The steps' order is its goal's: none without a goal, and a key carried over from another goal is dropped (an
	// update that changes the goal and sets a key in one patch keeps that key).
	if next.GoalID == nil || (prev != nil && !sameID(prev.GoalID, next.GoalID) && prev.GoalSortKey == next.GoalSortKey) {
		next.GoalSortKey = ""
	}
	if next.Status == StatusNote { // a note carries no priority and no header order (ADR 0030)
		next.Priority, next.HeaderSortKey = 0, ""
	} else { // and only a note is pinned (ADR 0102)
		next.Pinned = false
	}
	if !next.Status.Closed() {
		next.CompletedAt = nil
		return
	}
	// done <-> won't do keeps the closing time (ADR 0035).
	if prev != nil && prev.Status.Closed() && prev.CompletedAt != nil {
		c := *prev.CompletedAt
		next.CompletedAt = &c
		return
	}
	n := now
	if prev == nil && f.ClosedAt != nil {
		n = *f.ClosedAt
	}
	next.CompletedAt = &n
}

// NormalizeGoal drops the goal of a create whose goal does not exist at all (Ruling R7, goals spec §4.3: a create never
// loses its task over its goal; the link would read as none anyway). Run it once the goal's facts are loaded, before
// Validate. A trashed goal of the workspace stays linked (restoring the goal brings the link back).
func NormalizeGoal(next *Task, f Facts) {
	if f.Prev == nil && f.GoalChecked && !f.GoalFound {
		next.GoalID, next.GoalSortKey = nil, ""
	}
}

// GoalChanged reports whether next links a goal that must be checked: one set on a create, or a link an update
// changes to another goal. Clearing a link, and keeping one (even to a goal trashed since), needs no check.
func GoalChanged(prev, next *Task) bool {
	if next == nil || next.GoalID == nil {
		return false
	}
	return prev == nil || !sameID(prev.GoalID, next.GoalID)
}

func sameID(a, b *uuid.UUID) bool { return (a == nil) == (b == nil) && (a == nil || *a == *b) }

// ListMoved reports whether the task changed list, so the caller cascades to descendants.
func ListMoved(prev, next *Task) bool {
	return prev != nil && next != nil && prev.ListID != next.ListID
}

// Validate checks next against the task rules for op, given facts f.
func Validate(next Task, op planner.Op, f Facts) *planner.Error {
	switch op {
	case planner.OpCreate:
		if f.Prev != nil {
			return planner.Reject(planner.CodeInvalid, "task %s already exists", next.ID)
		}
		return validateFields(next, f)
	case planner.OpUpdate:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "task %s not found", next.ID)
		}
		if f.Prev.DeletedAt != nil {
			return planner.Reject(planner.CodeDeleted, "task %s is in the trash", next.ID)
		}
		return validateFields(next, f)
	case planner.OpDelete:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "task %s not found", next.ID)
		}
		if f.Prev.DeletedAt != nil {
			return planner.Reject(planner.CodeDeleted, "task %s is already in the trash", next.ID)
		}
	case planner.OpPurge:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "task %s not found", next.ID)
		}
		if f.HasChildren {
			return planner.Reject(planner.CodeHasChildren, "task %s still has subtasks", next.ID)
		}
	default: // incl. OpRestore, which goes through Entity.Restore, never Validate
		return planner.Reject(planner.CodeInvalid, "unsupported operation")
	}
	return nil
}

func validateFields(next Task, f Facts) *planner.Error {
	switch {
	case !f.ListFound:
		return planner.Reject(planner.CodeNotFound, "list %s not found", next.ListID)
	case !f.ListLive:
		return planner.Reject(planner.CodeDeleted, "list %s is in the trash", next.ListID)
	case !f.ListSameWS:
		return planner.Reject(planner.CodeForbidden, "list %s is in another workspace", next.ListID)
	}
	if next.ParentTaskID != nil {
		switch {
		case !f.ParentFound:
			return planner.Reject(planner.CodeNotFound, "parent task %s not found", *next.ParentTaskID)
		case !f.ParentLive:
			return planner.Reject(planner.CodeDeleted, "parent task %s is in the trash", *next.ParentTaskID)
		case !f.ParentSameWS:
			return planner.Reject(planner.CodeForbidden, "parent task %s is in another workspace", *next.ParentTaskID)
		}
		if *next.ParentTaskID == next.ID {
			return planner.Reject(planner.CodeCycle, "a task cannot be its own parent")
		}
		if e := planner.CheckAncestry(next.ID, f.AncestorIDs, f.SubtreeHeight); e != nil {
			return e
		}
	}
	if GoalChanged(f.Prev, &next) { // the caller loaded the goal's facts (its codec refuses to validate without them)
		switch {
		case !f.GoalFound:
			return planner.Reject(planner.CodeInvalid, "goal %s not found", *next.GoalID)
		case !f.GoalSameWS:
			return planner.Reject(planner.CodeInvalid, "goal %s is in another workspace", *next.GoalID)
		case !f.GoalLive && f.Prev != nil: // a create keeps a dangling link (Ruling R7); an update may not make one
			return planner.Reject(planner.CodeInvalid, "goal %s is in the trash", *next.GoalID)
		}
	}
	if planner.HasNUL(next.Title) || planner.HasNUL(next.DescriptionMD) || planner.HasNUL(next.TZ) || planner.HasNUL(next.SortKey) || planner.HasNUL(next.HeaderSortKey) || planner.HasNUL(next.GoalSortKey) {
		return planner.Reject(planner.CodeInvalid, "text fields must not contain NUL characters")
	}
	if utf8.RuneCountInString(strings.TrimSpace(next.Title)) > maxTitleRunes {
		return planner.Reject(planner.CodeInvalid, "title must be at most %d characters", maxTitleRunes)
	}
	if len(next.DescriptionMD) > maxDescription {
		return planner.Reject(planner.CodeInvalid, "description must be at most %d bytes", maxDescription)
	}
	if next.Priority < 0 || next.Priority > 3 {
		return planner.Reject(planner.CodeInvalid, "priority must be 0-3")
	}
	switch next.Status {
	case StatusBacklog, StatusTodo, StatusDone, StatusNote, StatusWontDo:
	default:
		return planner.Reject(planner.CodeInvalid, "unknown status %q", next.Status)
	}
	if !planner.IsValidSortKey(next.SortKey) {
		return planner.Reject(planner.CodeInvalid, "invalid sort key")
	}
	if next.HeaderSortKey != "" && !planner.IsValidSortKey(next.HeaderSortKey) {
		return planner.Reject(planner.CodeInvalid, "invalid header sort key")
	}
	if next.GoalSortKey != "" && !planner.IsValidSortKey(next.GoalSortKey) {
		return planner.Reject(planner.CodeInvalid, "invalid goal sort key")
	}
	if e := validateSchedule(next); e != nil {
		return e
	}
	if e := validateRepeat(next); e != nil {
		return e
	}
	if e := validateReminders(next); e != nil {
		return e
	}
	return cover.Validate(next.Cover, true)
}

// validateReminders checks the reminders' shape and that they fit the schedule
// (Normalize makes them fit; this is the backstop, M5c A2).
func validateReminders(t Task) *planner.Error {
	if e := reminder.Validate(t.Reminders); e != nil {
		return e
	}
	if len(t.Reminders) == 0 {
		return nil
	}
	if k, ok := ReminderKind(t.ScheduleKind); !ok || t.Reminders[0].Kind != k {
		return planner.Reject(planner.CodeInvalid, "reminders: of the schedule's kind, none without a schedule")
	}
	return nil
}

// validateRepeat checks the repeat fields (ADR 0017, spec M5b §7.3).
func validateRepeat(t Task) *planner.Error {
	switch t.RepeatMode {
	case "", RepeatDue, RepeatCompletion:
	default:
		return planner.Reject(planner.CodeInvalid, "unknown repeat mode %q", t.RepeatMode)
	}
	if t.RRule == "" {
		if len(t.Exdates) > 0 {
			return planner.Reject(planner.CodeInvalid, "exdates need a rule")
		}
		return nil
	}
	rule, err := recurrence.Parse(t.RRule)
	if err != nil {
		return planner.Reject(planner.CodeInvalid, "rrule: %v", err)
	}
	if !hasSchedule(&t) {
		return planner.Reject(planner.CodeInvalid, "a task without a schedule cannot repeat")
	}
	if t.RepeatMode == RepeatCompletion && !rule.Simple() {
		return planner.Reject(planner.CodeInvalid, "completion mode takes only FREQ, INTERVAL, COUNT and UNTIL")
	}
	if len(t.Exdates) > maxExdates {
		return planner.Reject(planner.CodeInvalid, "at most %d exdates", maxExdates)
	}
	for i := 1; i < len(t.Exdates); i++ {
		if !t.Exdates[i-1].time().Before(t.Exdates[i].time()) {
			return planner.Reject(planner.CodeInvalid, "exdates must be strictly increasing")
		}
	}
	return nil
}

func validateSchedule(t Task) *planner.Error {
	noDates := t.StartDate == nil && t.EndDate == nil
	noInstants := t.StartAt == nil && t.EndAt == nil
	switch t.ScheduleKind {
	case ScheduleNone:
		if !noDates || !noInstants || t.TZ != "" {
			return planner.Reject(planner.CodeInvalid, "an unscheduled task must have no schedule fields")
		}
	case ScheduleAllDay:
		if t.StartDate == nil || t.EndDate == nil {
			return planner.Reject(planner.CodeInvalid, "an all-day task needs start_date and end_date")
		}
		if !noInstants || t.TZ != "" {
			return planner.Reject(planner.CodeInvalid, "an all-day task must not have instants or tz")
		}
		s, e := t.StartDate.time(), t.EndDate.time()
		if e.Before(s) {
			return planner.Reject(planner.CodeInvalid, "end_date is before start_date")
		}
		if e.Sub(s) > maxAllDayDays*24*time.Hour {
			return planner.Reject(planner.CodeInvalid, "an all-day task may span at most %d days", maxAllDayDays)
		}
	case ScheduleTimed:
		if t.StartAt == nil || t.EndAt == nil || t.TZ == "" {
			return planner.Reject(planner.CodeInvalid, "a timed task needs start_at, end_at and tz")
		}
		if !noDates {
			return planner.Reject(planner.CodeInvalid, "a timed task must not have dates")
		}
		if !t.EndAt.After(*t.StartAt) {
			return planner.Reject(planner.CodeInvalid, "end_at must be after start_at")
		}
		if t.EndAt.Sub(*t.StartAt) > maxTimedMinutes*time.Minute {
			return planner.Reject(planner.CodeInvalid, "a timed task may last at most 14 days")
		}
		if _, ok := planner.LoadZone(t.TZ); !ok {
			return planner.Reject(planner.CodeInvalid, "tz %q is not an IANA zone", t.TZ)
		}
	default:
		return planner.Reject(planner.CodeInvalid, "unknown schedule kind %q", t.ScheduleKind)
	}
	return nil
}

// Closed reports whether the status is a closing one: done or won't do (ADR 0035).
func (s Status) Closed() bool { return s == StatusDone || s == StatusWontDo }

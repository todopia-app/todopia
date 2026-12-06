// Package model is the source-neutral snapshot every import reader produces
// (the TickTick backup now; the TickTick API, Todoist, Notion and Google
// Calendar later) and the planner consumes. It is pure data: a reader converts
// its format into it and applies no domain bounds; the planner does.
package model

import (
	"time"

	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
)

// Source names a reader; it is stored with a run and picks the route.
type Source string

// Sources.
const SourceTickTickFile Source = "ticktick_file"

// Snapshot is everything one source file or API pull held.
type Snapshot struct {
	Source Source
	// Rows is the number of data rows read: every one ends as one Task or one Skips entry.
	Rows       int
	Containers []Container
	Tasks      []Task
	Skips      []Issue
	// UnknownColumns are the source's columns the reader does not know, in file
	// order (empty when none): ignored, and the summary mentions them.
	UnknownColumns []string
	// Dropped counts what the source had and this app has no place for, by
	// the Dropped* keys.
	Dropped map[string]int
}

// Dropped keys.
const DroppedKanbanColumns = "kanban_columns"

// Container is a folder or a list of the source. Key is "f:<folder>" or
// "l:<folder>/<list>" (the Inbox: "l:/Inbox"); Parent is a folder's key or "".
type Container struct {
	Key, Name, Parent string
	Inbox             bool
}

// Kind is what a task is.
type Kind uint8

// Kinds.
const (
	KindTask Kind = iota
	KindNote
)

// Status is where a task stands.
type Status uint8

// Statuses.
const (
	StatusOpen Status = iota
	StatusDone
	StatusWontDo
)

// Item is a checklist item, which becomes a subtask.
type Item struct {
	Title string
	Done  bool
}

// Task is one task of the source, as the source had it.
type Task struct {
	// Line is the row's first line in the source file (0 when the source has none).
	Line int
	// Key is the task's source key (spec §7); ParentKey the parent's, "" for a top-level task.
	Key, Container, ParentKey string
	Title, Description        string
	Kind                      Kind
	Status                    Status
	// Priority is 0 none, 1 low, 2 medium, 3 high.
	Priority int
	Schedule Schedule
	// Reminders are in the planner's canonical order, without duplicates, of
	// the schedule's kind; they may lie outside its bounds (the planner drops those).
	Reminders []reminder.Reminder
	// Repeat is a canonical rule of planner/recurrence ("" does not repeat). The
	// reader writes it with an UNTIL date-time read in the row's zone, or in UTC
	// when the row has none.
	Repeat string
	// RepeatRaw is the rule as the source wrote it (RFC 5545 parts, the source's
	// "RRULE:" prefix stripped); "" whenever Repeat is "". When Schedule.Zone is ""
	// the planner reads it again in the zone it resolves for the task:
	// CanonicalRuleIn(RepeatRaw, zone), so an UNTIL falls on the user's local date.
	RepeatRaw string
	// Tags are the source's names, trimmed, without duplicates.
	Tags []string
	// Created is when the source made the task; Closed when a done or won't-do
	// task was closed (zero when the source did not say).
	Created, Closed time.Time
	// Order is the source's order within its list or parent.
	Order int64
	Items []Item
	// Changes are what the reader already changed or left behind.
	Changes []Issue
}

// Schedule is a task's date and time. The zone rule: when the source's zone is
// empty or unknown, or a timed row is floating, the reader leaves the
// zone-dependent part unresolved (Zone "", an all-day row's dates nil, its
// instants kept) and the planner resolves it with the workspace owner's zone
// (UTC when there is none, with a no_zone change).
//
//   - Timed: Start and End are instants (UTC); Zone is the IANA zone, or ""
//     when it is unresolved. A floating timed row (Floating) has the wall
//     clock of its source zone (UTC when it had none) written as UTC fields:
//     the planner reads those fields in the zone it resolves.
//   - AllDay with a known zone: StartDate and EndDate (inclusive, the same
//     day for one day) are the dates in Zone; Start and End are zero. Without
//     one: the dates are nil and Start and End hold the instants.
//   - None: nothing else is set.
//
// NoDuration is set when the source's end is not after its start (End == Start).
type Schedule struct {
	Kind                 task.ScheduleKind
	StartDate, EndDate   *task.Date
	Start, End           time.Time
	Zone                 string
	Floating, NoDuration bool
}

// Issue is a row, or a part of one, that was not imported as it was, with a
// stable Code. Detail is a short fact for the report, never a full text. The
// JSON names are the import summary's (imports/plan).
type Issue struct {
	Line   int    `json:"line"`
	Title  string `json:"title"`
	Code   string `json:"code"`
	Detail string `json:"detail"`
}

// Issue codes.
const (
	CodeMalformedRow        = "malformed_row"
	CodeCustomRepeat        = "custom_repeat"
	CodeRepeatUnsupported   = "repeat_unsupported"
	CodeReminderDropped     = "reminder_dropped"
	CodeAttachmentLeft      = "attachment_left"
	CodeNoteDateDropped     = "note_date_dropped"
	CodeNotePriorityDropped = "note_priority_dropped"
	CodeTitleCut            = "title_cut"
	CodeDescriptionCut      = "description_cut"
	CodeTagRenamed          = "tag_renamed"
	CodeTagDropped          = "tag_dropped"
	CodeTagCut              = "tag_cut"
	CodeSpanCut             = "span_cut"
	CodeParentMissing       = "parent_missing"
	CodeDepthCapped         = "depth_capped"
	CodeNoZone              = "no_zone"
	// CodeDateOutOfRange is a schedule outside the years 1-9999 the wire carries:
	// the task keeps no date (nor its reminders and repeat).
	CodeDateOutOfRange = "date_out_of_range"
	// CodeListRenamed is a source list's name the planner fixed: blank, or
	// longer than 200 runes (Detail: the name here).
	CodeListRenamed = "list_renamed"
)

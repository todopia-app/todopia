// Package model is the source-neutral snapshot every import reader produces
// (the TickTick backup, the Todoist files; the two APIs, Notion and Google
// Calendar later) and the planner consumes. It is pure data: a reader converts
// its format into it and applies no domain bounds; the planner does.
package model

import (
	"io"
	"time"

	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
)

// Source names a reader; it is stored with a run and picks the route.
type Source string

// Sources.
const (
	SourceTickTickFile Source = "ticktick_file"
	SourceTodoistFile  Source = "todoist_file"
	// SourceMicrosoftToDo is an account read over Microsoft Graph, not a file.
	SourceMicrosoftToDo Source = "microsoft_todo"
)

// File is one uploaded file of a source that needs more than its bytes: a
// Todoist project's name is only in its file's name, and its short dates mean
// something only against the day the file was made.
type File struct {
	io.Reader
	// Name is the file's name as it was uploaded ("" when unknown).
	Name string
	// Modified is when the file was last written on the person's device (zero when unknown).
	Modified time.Time
}

// Snapshot is everything one source file or API pull held.
type Snapshot struct {
	Source Source
	// Keyed says that the source has ids of its own, so that Task.Key alone tells a task imported before; a
	// creation time, when there is one, is only history then. Microsoft To Do spec §7.
	Keyed bool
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
const (
	DroppedKanbanColumns = "kanban_columns"
	// Todoist: projects and sections without a task (no list is made for them),
	// and the files of a backup that are not CSV.
	DroppedEmptyProjects = "empty_projects"
	DroppedEmptySections = "empty_sections"
	DroppedOtherFiles    = "other_files"
	// Microsoft To Do: lists without a task (no list is made for them), the list of flagged emails, which is not
	// read, and the lists that were shared (a copy comes).
	DroppedEmptyLists    = "empty_lists"
	DroppedFlaggedEmails = "flagged_emails"
	DroppedSharedLists   = "shared_lists"
)

// Container is a folder or a list of the source. Key is the reader's own and
// stable between two files (TickTick: "f:<folder>" or "l:<folder>/<list>", the
// Inbox "l:/Inbox"; Todoist: "p:<project>" or "s:<project>/<section>"); Parent
// is another container's key or "". File is as Task.File.
type Container struct {
	Key, Name, Parent string
	Inbox             bool
	File              string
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
	// File names the file Line counts in, for a source of several files ("" for one).
	File string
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
	// RemindAt is a reminder the source keeps as a moment of its own (zero for none), on a task with an all-day date
	// or none: the planner, which knows the person's zone, makes it one of Reminders. Without a date the task
	// gets the reminder's day (date_from_reminder).
	RemindAt time.Time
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
	// task was closed (zero when the source did not say). A task without Created
	// is recognised in a later import by its Key alone, so a reader of such a
	// source gives equal tasks different keys (Todoist spec §6).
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
	// File is as Task.File; absent for a source of one file.
	File   string `json:"file,omitempty"`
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

// Issue codes of Microsoft To Do (spec docs/specs/2026-12-20-microsoft-todo-import-design.md §3-§5). The "kept" and
// "as text" ones stay on the task as a line in its description.
const (
	CodeUnreadableList   = "unreadable_list"    // a list Microsoft would not show
	CodeDetailsLost      = "details_lost"       // a task Microsoft sent only a part of
	CodeFilesLeft        = "files_left"         // a task with files, which stay there
	CodeStatusKept       = "status_kept"        // in progress, waiting on others, deferred
	CodeStartKept        = "start_kept"         // a start date beside the due date
	CodeDateFromReminder = "date_from_reminder" // a task without a date got its reminder's day (Detail: the day)
	CodeRepeatAsText     = "repeat_as_text"     // a repeat there is no rule for here; the date stays
	CodeShortMonth       = "short_month"        // a repeat on a day some months lack, which are skipped here
)

// Issue codes of the Todoist files (spec docs/specs/2026-12-20-todoist-import-design.md §3-§5). The "kept"
// ones are facts that stay on the task as text in its description.
const (
	CodeUnknownRow         = "unknown_row"     // a row of a TYPE the reader does not know
	CodeUnreadableFile     = "unreadable_file" // one file among several that is not Todoist's
	CodeOlderFile          = "older_file"      // an older file of a project uploaded twice
	CodeSectionDropped     = "section_dropped" // a section of the Inbox (Detail: its name)
	CodeUncompletableTask  = "uncompletable_task"
	CodeDurationDropped    = "duration_dropped"
	CodeDateAssumed        = "date_assumed"         // a date read against the file's day (Detail: "Nov 26 → 2026-11-26")
	CodeDateKept           = "date_kept"            // a date that could not be read
	CodeRepeatStartAssumed = "repeat_start_assumed" // a repeat that starts at its first date from the file's day on
	CodeRepeatKept         = "repeat_kept"          // a repeat that could not be read faithfully: no date, no repeat
	CodeReminderLeft       = "reminder_left"
	CodeDeadlineKept       = "deadline_kept"
	CodeAssigneeKept       = "assignee_kept"
	CodeCommentsKept       = "comments_kept"
)

package plan

import (
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/imports/model"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Plan is what an import writes: the mutations in apply order (lists parents
// first, tags, tasks parents first, task tags), the entities they create and
// the summary the preview and the report show.
type Plan struct {
	Mutations []*pb.Mutation
	// Entities are what the plan creates, in mutation order: merged lists and
	// tags existed before and are not among them, nor are task tags.
	Entities []Entity
	Summary  Summary
}

// Entity kinds.
const (
	KindList = "list"
	KindTag  = "tag"
	KindTask = "task"
)

// Entity is one created list, tag or task and its source key: a task's row key
// (a checklist item's is its row's key and "#<n>", n from 1), a list's
// container key, a tag's "g:" and its lower-cased final name.
type Entity struct {
	Kind      string    `json:"kind"`
	ID        uuid.UUID `json:"id"`
	SourceKey string    `json:"source_key"`
}

// Summary is what will be (the preview) or was (the report) imported. Its
// rows add up: every data row is one created task, one skip or one of
// AlreadyImported.
type Summary struct {
	// Rows is the source's data rows.
	Rows int `json:"rows"`
	// AlreadyImported is the rows left out as created at or before the last
	// import's watermark; counted only, never listed among the skips.
	AlreadyImported int `json:"already_imported"`
	// Watermark is the newest creation time among the imported rows; zero when
	// none is, and the runner then keeps the earlier run's watermark.
	Watermark time.Time `json:"watermark"`
	// Lists are the lists the rows go to: the created ones (folders included) and
	// the merged ones that take rows, the Inbox among them, parents first; Tags
	// the created and merged tags in first-use order.
	Lists []Named `json:"lists"`
	Tags  []Named `json:"tags"`
	Tasks Counts  `json:"tasks"`
	// Skips are the rows not imported and Changes what was changed or left
	// behind of the imported ones, both by line.
	Skips   []model.Issue `json:"skips"`
	Changes []model.Issue `json:"changes"`
	// Dropped counts what the source had and this app has no place for (model.Dropped* keys).
	Dropped map[string]int `json:"dropped"`
	// UnknownColumns are the source's columns the reader ignored.
	UnknownColumns []string `json:"unknown_columns"`
}

// Named is a list or a tag of the summary: its name here, its parent list's
// name ("" at the top), and whether it existed before (merged into).
type Named struct {
	Name   string `json:"name"`
	Parent string `json:"parent"`
	Merged bool   `json:"merged"`
}

// Counts are the created tasks. Open, Done, WontDo and Notes count rows, top
// level and subtask rows alike, by their status (a note by its kind);
// Subtasks counts the rows placed under a parent plus the checklist items;
// ChecklistItems counts the checklist items alone.
type Counts struct {
	Open           int `json:"open"`
	Done           int `json:"done"`
	WontDo         int `json:"wont_do"`
	Notes          int `json:"notes"`
	Subtasks       int `json:"subtasks"`
	ChecklistItems int `json:"checklist_items"`
}

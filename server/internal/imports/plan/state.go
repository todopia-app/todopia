package plan

import (
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/imports/model"
)

// State is what the planner needs of the workspace an import writes into; the
// runner reads it in the import's transaction.
type State struct {
	// InboxID is the workspace's Inbox: the source's Inbox lands there.
	InboxID uuid.UUID
	// Lists and Tags are the live ones. A new list sorts after its last live
	// sibling, a new tag after the last tag (planner.KeysAfter); a source list
	// merges into a live list of its name at its place, a source tag into a
	// live tag of its name.
	Lists []List
	Tags  []Tag
	// NewestListColor and NewestTagColor are the colours of the newest custom
	// list and tag: the new ones take the next hues (list.NextHue), round robin.
	NewestListColor, NewestTagColor string
	// Watermark is the newest watermark of the earlier file imports that were
	// not undone (zero for none): rows created at or before it are left out.
	Watermark time.Time
	// Imported holds the source keys of every task the earlier runs of the source
	// created and were not undone, the ones deleted since too: a row without a
	// creation time, or any row when Keyed, is left out when its key is here. Only
	// such a source needs it.
	Imported map[string]bool
	// Keyed is the snapshot's: the source's keys tell what was imported before, the watermark does not.
	Keyed bool
	// Known maps the source keys of the live tasks earlier runs created to
	// their ids (a new row's old parent is found there); KnownContainers maps
	// their container keys to the lists they created (it wins over a name, so a
	// list renamed here still takes its source list's new rows).
	Known           map[string]uuid.UUID
	KnownContainers map[string]uuid.UUID
	// KnownDepth is the live level of a known task (1 at the top of its list),
	// from its ancestors: a new row goes under it only with room below, else on
	// an ancestor with room (depth_capped). nil counts as 1.
	KnownDepth func(task uuid.UUID) int
	// Zone is the user's IANA zone (user_settings.timezone), "" when unknown:
	// a row without a zone takes it, and UTC when it is unknown too.
	Zone string
	// DefaultDurationMin is the user's default task length: a timed row
	// without a duration takes it (an hour when it is not positive).
	DefaultDurationMin int
	// LastKey is the last sort_key among the live top-level tasks of a list
	// (parent nil), or among the live children of a parent (list uuid.Nil: the
	// list is ignored then), "" when there is none; nil counts as "" everywhere.
	LastKey func(list uuid.UUID, parent *uuid.UUID) string
}

// Old reports whether an earlier import of the source brought t already: by the
// watermark when the source says when t was created, else (or when the source has ids: Keyed) by its key.
func (s State) Old(t model.Task) bool {
	if s.Keyed || t.Created.IsZero() {
		return s.Imported[t.Key]
	}
	return !s.Watermark.IsZero() && !t.Created.After(s.Watermark)
}

// List is a live list.
type List struct {
	ID            uuid.UUID
	ParentID      *uuid.UUID
	Name, SortKey string
}

// Tag is a live tag.
type Tag struct {
	ID            uuid.UUID
	Name, SortKey string
}

// Package list holds the list entity and its validation rules (spec §3.1).
package list

import (
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/cover"
)

// List kinds.
const (
	KindInbox  = "inbox"
	KindCustom = "custom"
)

// List is a (possibly nested) list of tasks.
type List struct {
	ID, WorkspaceID                   uuid.UUID
	ParentID                          *uuid.UUID
	Name, Color, Emoji, SortKey, Kind string
	CreatedAt, UpdatedAt              time.Time
	DeletedAt                         *time.Time
	TrashBatchID                      *uuid.UUID
	// Cover is the list's background photo; nil = none (never cover.None: that is a task's).
	Cover *cover.Cover
	// GoalID is the default goal of the list's tasks (ADR 0076); nil = none. A link to a goal trashed since stays and
	// reads as none; the goal's PURGE clears it.
	GoalID *uuid.UUID
}

// Facts are the stored facts the caller loads for Validate to decide on.
type Facts struct {
	Prev                                  *List
	ParentFound, ParentLive, ParentSameWS bool
	// AncestorIDs lists the ancestors of the new position, starting at the parent, upward.
	AncestorIDs []uuid.UUID
	// SubtreeHeight is the height of the live subtree rooted at the entity
	// (1 = leaf, 0 is treated as 1). Load it when the parent reference changes.
	SubtreeHeight int
	HasChildren   bool
	// GoalChecked says the caller loaded the next goal's facts (GoalFound, GoalLive, GoalSameWS). Load them exactly
	// when GoalChanged(Prev, next), then run NormalizeGoal (the task's rules, ADR 0069 §4).
	GoalChecked, GoalFound, GoalLive, GoalSameWS bool
}

// NormalizeGoal drops the goal of a create whose goal does not exist at all (as a task's, Ruling R7: a create is never
// lost over its goal).
func NormalizeGoal(next *List, f Facts) {
	if f.Prev == nil && f.GoalChecked && !f.GoalFound {
		next.GoalID = nil
	}
}

// GoalChanged reports whether next links a goal that must be checked: one set on a create, or a link an update
// changes. Clearing it is never checked.
func GoalChanged(prev, next *List) bool {
	if next == nil || next.GoalID == nil {
		return false
	}
	return prev == nil || !sameID(prev.GoalID, next.GoalID)
}

// Validate checks next against the list rules for op, given facts f.
func Validate(next List, op planner.Op, f Facts) *planner.Error {
	switch op {
	case planner.OpCreate:
		if f.Prev != nil {
			return planner.Reject(planner.CodeInvalid, "list %s already exists", next.ID)
		}
		if next.Kind == KindInbox {
			return planner.Reject(planner.CodeInboxImmutable, "clients cannot create an Inbox")
		}
		return validateFields(next, f)
	case planner.OpUpdate:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "list %s not found", next.ID)
		}
		if f.Prev.DeletedAt != nil {
			return planner.Reject(planner.CodeDeleted, "list %s is in the trash", next.ID)
		}
		if f.Prev.Kind == KindInbox {
			if next.Kind != KindInbox || next.Name != f.Prev.Name || !sameID(next.ParentID, f.Prev.ParentID) {
				return planner.Reject(planner.CodeInboxImmutable, "the Inbox cannot be renamed, moved or changed")
			}
		} else if next.Kind == KindInbox {
			return planner.Reject(planner.CodeInboxImmutable, "a list cannot become the Inbox")
		}
		return validateFields(next, f)
	case planner.OpDelete:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "list %s not found", next.ID)
		}
		if f.Prev.Kind == KindInbox {
			return planner.Reject(planner.CodeInboxImmutable, "the Inbox cannot be deleted")
		}
		if f.Prev.DeletedAt != nil {
			return planner.Reject(planner.CodeDeleted, "list %s is already in the trash", next.ID)
		}
	case planner.OpPurge:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "list %s not found", next.ID)
		}
		if f.Prev.Kind == KindInbox {
			return planner.Reject(planner.CodeInboxImmutable, "the Inbox cannot be purged")
		}
		if f.HasChildren {
			return planner.Reject(planner.CodeHasChildren, "list %s still has children", next.ID)
		}
	default: // incl. OpRestore, which goes through Entity.Restore, never Validate
		return planner.Reject(planner.CodeInvalid, "unsupported operation")
	}
	return nil
}

func validateFields(next List, f Facts) *planner.Error {
	if next.Kind != KindInbox && next.Kind != KindCustom {
		return planner.Reject(planner.CodeInvalid, "unknown list kind %q", next.Kind)
	}
	if planner.HasNUL(next.Name) || planner.HasNUL(next.Color) || planner.HasNUL(next.Emoji) || planner.HasNUL(next.SortKey) {
		return planner.Reject(planner.CodeInvalid, "text fields must not contain NUL characters")
	}
	if n := utf8.RuneCountInString(strings.TrimSpace(next.Name)); n < 1 || n > 200 {
		return planner.Reject(planner.CodeInvalid, "name must be 1-200 characters")
	}
	if !ValidColor(next.Color) {
		return planner.Reject(planner.CodeInvalid, "color must be one of blue, green, red, orange, purple, pink, amber, neutral, or empty")
	}
	if len(next.Emoji) > 16 {
		return planner.Reject(planner.CodeInvalid, "emoji must be at most 16 bytes")
	}
	if !planner.IsValidSortKey(next.SortKey) {
		return planner.Reject(planner.CodeInvalid, "invalid sort key")
	}
	if e := cover.Validate(next.Cover, false); e != nil {
		return e
	}
	if GoalChanged(f.Prev, &next) { // the caller loaded the goal's facts (its codec refuses to validate without them)
		switch {
		case !f.GoalFound:
			return planner.Reject(planner.CodeInvalid, "goal %s not found", *next.GoalID)
		case !f.GoalSameWS:
			return planner.Reject(planner.CodeInvalid, "goal %s is in another workspace", *next.GoalID)
		case !f.GoalLive && f.Prev != nil: // a create keeps a dangling link; an update may not make one
			return planner.Reject(planner.CodeInvalid, "goal %s is in the trash", *next.GoalID)
		}
	}
	if next.ParentID == nil {
		return nil
	}
	switch {
	case !f.ParentFound:
		return planner.Reject(planner.CodeNotFound, "parent list %s not found", *next.ParentID)
	case !f.ParentLive:
		return planner.Reject(planner.CodeDeleted, "parent list %s is in the trash", *next.ParentID)
	case !f.ParentSameWS:
		return planner.Reject(planner.CodeForbidden, "parent list %s is in another workspace", *next.ParentID)
	}
	if *next.ParentID == next.ID {
		return planner.Reject(planner.CodeCycle, "a list cannot be its own parent")
	}
	return planner.CheckAncestry(next.ID, f.AncestorIDs, f.SubtreeHeight)
}

// Hues are the list colours: Loam's pastel hue names (spec M2b §3.1). Each client renders
// its own theme's variant of a hue.
var Hues = []string{"blue", "green", "red", "orange", "purple", "pink", "amber", "neutral"}

// NextHue is the hue after newest in Hues, round robin: the colour of the list created next
// (the web's nextHue given the newest custom list's colour). "" or an unknown hue gives "blue".
func NextHue(newest string) string {
	i := slices.Index(Hues, newest)
	if i < 0 {
		return Hues[0]
	}
	return Hues[(i+1)%len(Hues)]
}

// ValidColor reports whether c is a valid colour: "" (none) or one of Hues.
func ValidColor(c string) bool {
	return c == "" || slices.Contains(Hues, c)
}

func sameID(a, b *uuid.UUID) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// DefaultGoal is the goal a task created in list id, or moved into it without a live goal, takes (ADR 0076): the
// list's own goal, else the nearest ancestor list's; nil for none. goal holds only the lists whose goal is live; parent
// is each known list's parent (nil at the top). The walk stops at an unknown list and after planner.MaxDepth levels.
func DefaultGoal(id uuid.UUID, parent map[uuid.UUID]*uuid.UUID, goal map[uuid.UUID]uuid.UUID) *uuid.UUID {
	for range planner.MaxDepth {
		if g, ok := goal[id]; ok {
			return &g
		}
		p, ok := parent[id]
		if !ok || p == nil {
			return nil
		}
		id = *p
	}
	return nil
}

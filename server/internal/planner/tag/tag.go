// Package tag holds the tag entity and its validation rules (spec M2c §3.3).
package tag

import (
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
)

const maxNameRunes = 64

// Tag is a workspace-wide label that tasks link to through task_tag.
type Tag struct {
	ID, WorkspaceID      uuid.UUID
	Name, Color, SortKey string
	CreatedAt, UpdatedAt time.Time
	DeletedAt            *time.Time
	TrashBatchID         *uuid.UUID
}

// Normalize trims the name. Run it before Validate.
func Normalize(t *Tag) {
	t.Name = strings.TrimSpace(t.Name)
}

// Facts are the stored facts the caller loads for Validate to decide on.
type Facts struct {
	Prev *Tag // the stored row (trashed included), nil when absent
}

// Validate checks t against the tag rules for op, given facts f. Create and
// update check the fields; update and delete need a live stored row; purge needs
// a stored row (live or trashed). The codec checks the trash batch of a delete.
// Names are not unique on the server. Restore goes through sync/entity
// Entity.Restore, never Validate.
func Validate(t Tag, op planner.Op, f Facts) *planner.Error {
	switch op {
	case planner.OpCreate:
		if f.Prev != nil {
			return planner.Reject(planner.CodeInvalid, "tag %s already exists", t.ID)
		}
		return validateFields(t)
	case planner.OpUpdate:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "tag %s not found", t.ID)
		}
		if f.Prev.DeletedAt != nil {
			return planner.Reject(planner.CodeDeleted, "tag %s is in the trash", t.ID)
		}
		return validateFields(t)
	case planner.OpDelete:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "tag %s not found", t.ID)
		}
		if f.Prev.DeletedAt != nil {
			return planner.Reject(planner.CodeDeleted, "tag %s is already in the trash", t.ID)
		}
		return nil
	case planner.OpPurge:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "tag %s not found", t.ID)
		}
		return nil
	default:
		return planner.Reject(planner.CodeInvalid, "unsupported operation")
	}
}

func validateFields(t Tag) *planner.Error {
	if planner.HasNUL(t.Name) || planner.HasNUL(t.Color) || planner.HasNUL(t.SortKey) {
		return planner.Reject(planner.CodeInvalid, "text fields must not contain NUL characters")
	}
	name := strings.TrimSpace(t.Name)
	if n := utf8.RuneCountInString(name); n < 1 || n > maxNameRunes {
		return planner.Reject(planner.CodeInvalid, "name must be 1-%d characters", maxNameRunes)
	}
	if strings.IndexFunc(name, unicode.IsSpace) >= 0 {
		return planner.Reject(planner.CodeInvalid, "name must not contain whitespace")
	}
	if !list.ValidColor(t.Color) {
		return planner.Reject(planner.CodeInvalid, "color must be one of %s, or empty", strings.Join(list.Hues, ", "))
	}
	if !planner.IsValidSortKey(t.SortKey) {
		return planner.Reject(planner.CodeInvalid, "invalid sort key")
	}
	return nil
}

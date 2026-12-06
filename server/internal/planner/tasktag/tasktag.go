// Package tasktag holds the task-to-tag link and its validation rules (spec M2c §3.3).
// A link is immutable and never trashed: it is created, then hard-deleted by a purge cascade.
package tasktag

import (
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
)

// Namespace is the UUIDv5 namespace of link ids. It must never change: the ids
// of stored rows depend on it. The web client mirrors it (web/src/lib/model).
var Namespace = uuid.MustParse("b22bf3e1-46d9-4d64-85c8-2ba2376bf4b2")

// LinkID is the id of the link between a task and a tag: UUIDv5 over the 32 raw
// bytes taskID || tagID, so two devices linking the same pair converge on one row.
func LinkID(taskID, tagID uuid.UUID) uuid.UUID {
	data := make([]byte, 0, 32)
	data = append(data, taskID[:]...)
	data = append(data, tagID[:]...)
	return uuid.NewSHA1(Namespace, data)
}

// TaskTag links one task to one tag.
type TaskTag struct {
	ID, WorkspaceID, TaskID, TagID uuid.UUID
	CreatedAt, UpdatedAt           time.Time
}

// Facts are the stored facts the caller loads for Validate to decide on.
type Facts struct {
	TaskFound, TaskLive, TaskSameWS bool
	TagFound, TagLive, TagSameWS    bool
}

// Validate checks l against the link rules for op, given facts f. A create of an
// id that already exists is not rejected here; the codec makes it idempotent.
// Restore goes through sync/entity Entity.Restore, never Validate.
func Validate(l TaskTag, op planner.Op, f Facts) *planner.Error {
	switch op {
	case planner.OpCreate:
		if l.ID != LinkID(l.TaskID, l.TagID) {
			return planner.Reject(planner.CodeInvalid, "link id %s does not match its task and tag", l.ID)
		}
		switch {
		case !f.TaskFound:
			return planner.Reject(planner.CodeNotFound, "task %s not found", l.TaskID)
		case !f.TagFound:
			return planner.Reject(planner.CodeNotFound, "tag %s not found", l.TagID)
		case !f.TaskSameWS:
			return planner.Reject(planner.CodeForbidden, "task %s is in another workspace", l.TaskID)
		case !f.TagSameWS:
			return planner.Reject(planner.CodeForbidden, "tag %s is in another workspace", l.TagID)
		case !f.TaskLive:
			return planner.Reject(planner.CodeDeleted, "task %s is in the trash", l.TaskID)
		case !f.TagLive:
			return planner.Reject(planner.CodeDeleted, "tag %s is in the trash", l.TagID)
		}
		return nil
	case planner.OpPurge:
		return nil
	case planner.OpUpdate, planner.OpDelete:
		return planner.Reject(planner.CodeInvalid, "a task-tag link is immutable and never trashed")
	default: // incl. OpRestore, which goes through Entity.Restore, never Validate
		return planner.Reject(planner.CodeInvalid, "unsupported operation")
	}
}

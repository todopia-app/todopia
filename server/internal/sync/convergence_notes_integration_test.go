//go:build integration

package sync_test

import (
	"pgregory.net/rapid"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Notes (ADR 0030): a note has no schedule, priority or header key, and a merge that gives one a
// schedule makes it a todo (checkMasked's status branch). The convergence run draws notes through
// taskStatuses and assertInvariants checks the stored rows.

const (
	hitNoteToTodo  = "note: a note with a schedule became todo"
	hitNoteCleared = "note: a normalization cleared a priority or header key"
)

// taskStatuses is what the generators draw a task's status from.
var taskStatuses = []pb.TaskStatus{pb.TaskStatus_TASK_STATUS_BACKLOG, pb.TaskStatus_TASK_STATUS_TODO, pb.TaskStatus_TASK_STATUS_DONE, pb.TaskStatus_TASK_STATUS_NOTE, pb.TaskStatus_TASK_STATUS_WONT_DO}

// checkMaskedNote checks a masked priority or header key of a task that ended as a note: cleared,
// whatever the patch said. It reports whether path was one of the two and the post-image a note.
func (w *world) checkMaskedNote(rt *rapid.T, m *pb.Mutation, post *pb.Task, path, desc string) bool {
	if post.Status != pb.TaskStatus_TASK_STATUS_NOTE || (path != "priority" && path != "header_sort_key") {
		return false
	}
	patch := patchOf(m).(*pb.Task)
	if post.Priority != 0 || post.HeaderSortKey != "" {
		rt.Fatalf("acked but a note kept a priority or header key: patch %v, post-image %v: %s", patch, post, desc)
	}
	if patch.Priority != 0 || patch.HeaderSortKey != "" {
		w.hits[hitNoteCleared] = true
	}
	return true
}

// checkUnmaskedNote allows the header key of an update that made the task a note to be cleared. It
// reports whether name was that field and the post-image a note.
func (w *world) checkUnmaskedNote(rt *rapid.T, prev, post *pb.Task, name, desc string) bool {
	if name != "header_sort_key" || post.Status != pb.TaskStatus_TASK_STATUS_NOTE {
		return false
	}
	if post.HeaderSortKey != "" {
		rt.Fatalf("a note kept its header key: was %q, now %q: %s", prev.HeaderSortKey, post.HeaderSortKey, desc)
	}
	return true
}

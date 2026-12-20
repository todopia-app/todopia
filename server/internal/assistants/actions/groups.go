package actions

import (
	"slices"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Groups are the field groups an undo decides by (spec §4), per kind of row, by proto field name: the masks the web's
// commands write together — a task's schedule (model/schedule.ts SCHEDULE_PATHS), its repeat (REPEAT_PATHS), its
// reminders, its place (a move: list, parent and order), its status (with the completion time it implies), its goal (with
// the steps' order key, which goes with it) — and every other field alone; a list's place is its parent and order. A group goes back to the row before only whole, and only
// while the whole group still holds what the action wrote, so a value that only makes sense whole is never half
// restored. The server's own fields (id, workspace, times, Trash) and a list's kind, fixed at its create, are in none
// (TestGroupsCoverEveryField).
var Groups = map[pb.EntityKind][][]string{
	pb.EntityKind_ENTITY_KIND_TASK: {
		schedulePaths,
		repeatPaths,
		{"reminders"},
		taskPlacePaths,
		{"status", "completed_at"},
		{"title"}, {"description_md"}, {"priority"}, {"header_sort_key"}, {"cover"},
		{"goal_id", "goal_sort_key"}, // the steps' order key belongs to the goal: the server clears it with a new goal (ADR 0069)
	},
	pb.EntityKind_ENTITY_KIND_LIST: {
		listPlacePaths,
		{"name"}, {"color"}, {"emoji"}, {"cover"}, {"goal_id"},
	},
	pb.EntityKind_ENTITY_KIND_TAG: {
		{"name"}, {"color"}, {"sort_key"},
	},
	pb.EntityKind_ENTITY_KIND_GOAL: {
		{"start_value", "target_value", "milestones"}, // the milestones stand between the two: valid only together
		{"start_date", "deadline"},                    // the deadline is after the start
		{"title"}, {"color"}, {"unit"}, {"prefix"}, {"sort_key"},
	},
}

var (
	schedulePaths  = []string{"schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"}
	repeatPaths    = []string{"rrule", "repeat_mode", "exdates"}
	taskPlacePaths = []string{"list_id", "parent_task_id", "sort_key"}
	listPlacePaths = []string{"parent_id", "sort_key"}
)

// placePaths is the place group of each kind of row that has one: what a move changes.
var placePaths = map[pb.EntityKind][]string{pb.EntityKind_ENTITY_KIND_TASK: taskPlacePaths, pb.EntityKind_ENTITY_KIND_LIST: listPlacePaths}

// derived are the grouped fields a mutation cannot write: they follow another field of their group (completed_at
// follows the status: the planner stamps or clears it), so they are compared, never sent.
var derived = map[string]bool{"completed_at": true}

// rowOf is the row message a change carries (a task, a list, a tag or a goal), nil when it carries none (a purge, a link).
func rowOf(c *pb.Change) protoreflect.Message {
	switch {
	case c.GetTask() != nil:
		return c.GetTask().ProtoReflect()
	case c.GetList() != nil:
		return c.GetList().ProtoReflect()
	case c.GetTag() != nil:
		return c.GetTag().ProtoReflect()
	case c.GetGoal() != nil:
		return c.GetGoal().ProtoReflect()
	}
	return nil
}

// sameGroup reports whether rows a and b hold the same values in every field of group (two rows of one kind).
func sameGroup(a, b protoreflect.Message, group []string) bool {
	fields := a.Descriptor().Fields()
	for _, p := range group {
		fd := fields.ByName(protoreflect.Name(p))
		if !proto.Equal(only(a, fd), only(b, fd)) {
			return false
		}
	}
	return true
}

// only is a copy of m with field fd alone set (as m has it).
func only(m protoreflect.Message, fd protoreflect.FieldDescriptor) proto.Message {
	c := m.New()
	if m.Has(fd) {
		c.Set(fd, m.Get(fd))
	}
	return c.Interface()
}

// patchOf is a row message of from's type holding from's values in paths (the others unset): an UPDATE's patch.
func patchOf(from protoreflect.Message, paths []string) proto.Message {
	c := from.New()
	fields := from.Descriptor().Fields()
	for _, p := range paths {
		fd := fields.ByName(protoreflect.Name(p))
		if from.Has(fd) {
			c.Set(fd, from.Get(fd))
		}
	}
	return c.Interface()
}

// setFields writes from's values of paths into into (both rows of one kind): the undo's view of a row it reverts.
func setFields(into, from protoreflect.Message, paths []string) {
	fields := from.Descriptor().Fields()
	for _, p := range paths {
		fd := fields.ByName(protoreflect.Name(p))
		if from.Has(fd) {
			into.Set(fd, from.Get(fd))
		} else {
			into.Clear(fd)
		}
	}
}

// written are a group's paths a mutation writes, in the group's order (its derived fields left out).
func written(group []string) []string {
	return slices.DeleteFunc(slices.Clone(group), func(p string) bool { return derived[p] })
}

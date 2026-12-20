package actions

import (
	"errors"
	"fmt"
	"time"

	"google.golang.org/protobuf/reflect/protoreflect"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/tag"
	"todopia/server/internal/planner/task"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

// settle is which of the groups a revert would write back (from before, onto the row cur as it is now) can go back
// without the planner's normalization undoing them or touching anything else (ruling R37). The engine merges an
// UPDATE's masked fields and normalizes the row (task.Normalize: no schedule → no repeat (A5) and no reminders (O2), a
// reminder of the other kind dropped (A2), a note's priority and header order cleared, a dated note made a task; a
// tag's name trimmed): settle runs that same merge and normalization on the row as the write would leave it.
//
//   - A written group whose fields normalization would change cannot go back as written: it is kept.
//   - When normalization changes only groups not written — fields the person owns now — the triggers are kept: each
//     written group whose removal alone stops at least one of those changes; every written group when none does.
//
// It repeats until no written group is unsafe (keeping one group can make another's write-back safe). Nothing is
// written when there is nothing to write or no row (purged: everything kept) or when the codec refuses the merge (the
// candidate cannot go back). What normalization would change on the row as it stands (no stored row should need it)
// is nobody's write-back. A list has no normalization, and a goal's only trims its texts, which the tools write trimmed. err is a row that does not decode or encode (bad stored data):
// the undo fails rather than guess.
//
// The normalization runs without the codec's facts (task.Facts{}), so it skips one rule: a subtask's list follows its
// parent's (Normalize's ParentFound). That rule only rewrites list_id, in the place group, to the parent's list: the
// subtask going back under its parent lands in the parent's list as it is now, which is the place going back, not a
// field the person owns elsewhere — so the engine applies it and settle leaves it out on purpose.
func settle(kind pb.EntityKind, cur, before protoreflect.Message, groups [][]string) (write, kept [][]string, err error) {
	if len(groups) == 0 {
		return nil, nil, nil
	}
	if cur == nil || before == nil {
		return nil, groups, nil
	}
	if kind != pb.EntityKind_ENTITY_KIND_TASK && kind != pb.EntityKind_ENTITY_KIND_TAG {
		return groups, nil, nil
	}
	base, refused, err := normalizes(kind, cur, before, nil)
	if err != nil {
		return nil, nil, err
	}
	if refused { // the row as it stands does not merge: nothing can be written onto it
		return nil, groups, nil
	}
	changes := func(gs [][]string) (map[string]bool, bool, error) {
		ch, refused, err := normalizes(kind, cur, before, gs)
		for g := range base {
			delete(ch, g)
		}
		return ch, refused, err
	}
	write = groups
	for len(write) > 0 {
		ch, refused, err := changes(write)
		if err != nil {
			return nil, nil, err
		}
		if refused {
			return nil, append(kept, write...), nil
		}
		if len(ch) == 0 {
			break
		}
		drop := map[int]bool{}
		for i, g := range write {
			if ch[g[0]] {
				drop[i] = true // normalization would not keep it as written
			}
		}
		if len(drop) == 0 { // it changes groups not written: the triggers
			for i := range write {
				rest, refused, err := changes(without(write, i))
				if err != nil {
					return nil, nil, err
				}
				if !refused && len(intersect(rest, ch)) < len(ch) {
					drop[i] = true
				}
			}
			if len(drop) == 0 {
				for i := range write {
					drop[i] = true
				}
			}
		}
		var next [][]string
		for i, g := range write {
			if drop[i] {
				kept = append(kept, g)
			} else {
				next = append(next, g)
			}
		}
		write = next
	}
	return write, kept, nil
}

// normalizes is the groups (by their first path) whose written fields the planner's normalization changes on row cur
// with groups' fields written from before through the codec's merge. refused is the codec refusing that merge (a
// planner reject: the candidate cannot go back); err a row that does not decode or encode, named by kind and id.
func normalizes(kind pb.EntityKind, cur, before protoreflect.Message, groups [][]string) (changed map[string]bool, refused bool, err error) {
	var paths []string
	for _, g := range groups {
		paths = append(paths, written(g)...)
	}
	patch := patchOf(before, paths)
	var merged, norm protoreflect.Message
	switch kind {
	case pb.EntityKind_ENTITY_KIND_TASK:
		c, ok := cur.Interface().(*pb.Task)
		if !ok {
			return nil, false, fmt.Errorf("a task row of type %T", cur.Interface())
		}
		prev, err := entity.FromPBTask(c)
		if err != nil {
			return nil, false, fmt.Errorf("task %s as it is now: %w", c.GetId(), err)
		}
		r, err := entity.TaskCodec{}.Merge(entity.TaskRow{Task: prev}, patch, paths, prev.WorkspaceID, prev.ID)
		if pe := (*planner.Error)(nil); errors.As(err, &pe) {
			return nil, true, nil
		}
		if err != nil {
			return nil, false, fmt.Errorf("task %s: merge: %w", c.GetId(), err)
		}
		row, ok := r.(entity.TaskRow)
		if !ok {
			return nil, false, fmt.Errorf("task %s: the merge made a %T", c.GetId(), r)
		}
		m, err := entity.ToPBTask(row.Task)
		if err != nil {
			return nil, false, fmt.Errorf("task %s merged: %w", c.GetId(), err)
		}
		n, err := entity.FromPBTask(m) // a copy: Normalize writes the row it is given
		if err != nil {
			return nil, false, fmt.Errorf("task %s merged: %w", c.GetId(), err)
		}
		task.Normalize(&n, &prev, task.Facts{}, time.Time{})
		np, err := entity.ToPBTask(n)
		if err != nil {
			return nil, false, fmt.Errorf("task %s normalized: %w", c.GetId(), err)
		}
		merged, norm = m.ProtoReflect(), np.ProtoReflect()
	case pb.EntityKind_ENTITY_KIND_TAG:
		c, ok := cur.Interface().(*pb.Tag)
		if !ok {
			return nil, false, fmt.Errorf("a tag row of type %T", cur.Interface())
		}
		prev, err := entity.FromPBTag(c)
		if err != nil {
			return nil, false, fmt.Errorf("tag %s as it is now: %w", c.GetId(), err)
		}
		r, err := entity.TagCodec{}.Merge(entity.TagRow{Tag: prev}, patch, paths, prev.WorkspaceID, prev.ID)
		if pe := (*planner.Error)(nil); errors.As(err, &pe) {
			return nil, true, nil
		}
		if err != nil {
			return nil, false, fmt.Errorf("tag %s: merge: %w", c.GetId(), err)
		}
		row, ok := r.(entity.TagRow)
		if !ok {
			return nil, false, fmt.Errorf("tag %s: the merge made a %T", c.GetId(), r)
		}
		n := row.Tag
		tag.Normalize(&n)
		merged, norm = entity.ToPBTag(row.Tag).ProtoReflect(), entity.ToPBTag(n).ProtoReflect()
	default:
		return map[string]bool{}, false, nil
	}
	changed = map[string]bool{}
	for _, g := range Groups[kind] {
		if !sameGroup(merged, norm, written(g)) {
			changed[g[0]] = true
		}
	}
	return changed, false, nil
}

func without(gs [][]string, i int) [][]string {
	out := make([][]string, 0, len(gs)-1)
	out = append(out, gs[:i]...)
	return append(out, gs[i+1:]...)
}

func intersect(a, b map[string]bool) map[string]bool {
	out := map[string]bool{}
	for k := range a {
		if b[k] {
			out[k] = true
		}
	}
	return out
}

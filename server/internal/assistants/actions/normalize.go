package actions

import (
	"time"

	"google.golang.org/protobuf/reflect/protoreflect"

	"todopia/server/internal/planner/tag"
	"todopia/server/internal/planner/task"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

// settle is which of the groups a revert would write back (from before, onto the row cur as it is now) can go back
// without the planner's normalization undoing them or touching anything else (ruling R37). The engine merges an
// UPDATE's masked fields and normalizes the row (task.Normalize: no schedule → no repeat (A5) and no reminders (O2), a
// reminder of the other kind dropped (A2), a note's priority and header order cleared, a dated note made a task; a
// tag's name trimmed): settle runs that same merge and normalization on the row as the write would leave it. A group
// whose fields normalization would change cannot go back as written; a group whose write-back makes it change a field
// of a group not written — one the person owns now — is its trigger (the group whose removal alone stops that change;
// every written group when none alone does). Both are kept, and settle repeats until no written group is unsafe:
// keeping one group can make another's write-back safe. A list has no normalization. What normalization would change
// on the row as it stands (no stored row should need it) is nobody's write-back.
func settle(kind pb.EntityKind, cur, before protoreflect.Message, groups [][]string) (write, kept [][]string) {
	if kind != pb.EntityKind_ENTITY_KIND_TASK && kind != pb.EntityKind_ENTITY_KIND_TAG {
		return groups, nil
	}
	base, _ := normalizes(kind, cur, before, nil)
	changes := func(gs [][]string) (map[string]bool, bool) {
		ch, ok := normalizes(kind, cur, before, gs)
		for g := range base {
			delete(ch, g)
		}
		return ch, ok
	}
	write = groups
	for len(write) > 0 {
		ch, ok := changes(write)
		if !ok { // the codec refuses the merge: nothing of it can go back
			return nil, append(kept, write...)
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
		if len(drop) == 0 { // it changes groups not written: find the triggers
			for i := range write {
				rest, ok := changes(without(write, i))
				if ok && len(intersect(rest, ch)) < len(ch) {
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
	return write, kept
}

// normalizes is the groups (by their first path) whose written fields the planner's normalization changes on row cur
// with groups' fields written from before through the codec's merge; ok false when the codec refuses the merge or a
// row does not decode.
func normalizes(kind pb.EntityKind, cur, before protoreflect.Message, groups [][]string) (map[string]bool, bool) {
	var paths []string
	for _, g := range groups {
		paths = append(paths, written(g)...)
	}
	patch := patchOf(before, paths)
	var merged, norm protoreflect.Message
	switch kind {
	case pb.EntityKind_ENTITY_KIND_TASK:
		prev, err := entity.FromPBTask(cur.Interface().(*pb.Task))
		if err != nil {
			return nil, false
		}
		r, err := entity.TaskCodec{}.Merge(entity.TaskRow{Task: prev}, patch, paths, prev.WorkspaceID, prev.ID)
		if err != nil {
			return nil, false
		}
		row, ok := r.(entity.TaskRow)
		if !ok {
			return nil, false
		}
		m, err := entity.ToPBTask(row.Task)
		if err != nil {
			return nil, false
		}
		n, err := entity.FromPBTask(m) // a copy: Normalize writes the row it is given
		if err != nil {
			return nil, false
		}
		task.Normalize(&n, &prev, task.Facts{}, time.Time{})
		np, err := entity.ToPBTask(n)
		if err != nil {
			return nil, false
		}
		merged, norm = m.ProtoReflect(), np.ProtoReflect()
	case pb.EntityKind_ENTITY_KIND_TAG:
		prev, err := entity.FromPBTag(cur.Interface().(*pb.Tag))
		if err != nil {
			return nil, false
		}
		r, err := entity.TagCodec{}.Merge(entity.TagRow{Tag: prev}, patch, paths, prev.WorkspaceID, prev.ID)
		if err != nil {
			return nil, false
		}
		row, ok := r.(entity.TagRow)
		if !ok {
			return nil, false
		}
		n := row.Tag
		tag.Normalize(&n)
		merged, norm = entity.ToPBTag(row.Tag).ProtoReflect(), entity.ToPBTag(n).ProtoReflect()
	default:
		return map[string]bool{}, true
	}
	out := map[string]bool{}
	for _, g := range Groups[kind] {
		if !sameGroup(merged, norm, written(g)) {
			out[g[0]] = true
		}
	}
	return out, true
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

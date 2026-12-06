package plan

import (
	"cmp"
	"fmt"
	"slices"

	"github.com/google/uuid"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// parentRef is where a task hangs: under a row of this plan, under a task an
// earlier run created (known), or at the top of its list (noParent).
type parentRef struct {
	row   int
	known uuid.UUID
}

var noParent = parentRef{row: -1}

func knownParent(id uuid.UUID) parentRef { return parentRef{row: -1, known: id} }

// Visit states of the depth-first walk.
const (
	visiting = 1
	visited  = 2
)

// hierarchy is where this plan puts its rows: each kept row's parent and level.
type hierarchy struct {
	depth []int
	par   []parentRef
	state []uint8
}

// place resolves the parents of the kept rows (spec §6.8, §7): a parent in the
// plan, an old parent an earlier run imported (Known, at its live level
// KnownDepth), or none (a missing, gone or looping parent: parent_missing).
// Below the tenth level a row hangs on its nearest ancestor with room
// (depth_capped).
func (b *builder) place() {
	n := len(b.s.Tasks)
	b.hierarchy = hierarchy{depth: make([]int, n), par: make([]parentRef, n), state: make([]uint8, n)}
	for i := range n {
		if b.kept[i] {
			b.resolve(i)
		}
	}
}

// resolve is kept row i's place after this plan.
func (b *builder) resolve(i int) {
	if b.state[i] != 0 {
		return
	}
	b.state[i] = visiting
	const gone = "parent was imported before and is gone"
	par, depth, capped, missing := noParent, 1, false, ""
	if key := b.s.Tasks[i].ParentKey; key != "" {
		j, inFile := b.byKey[key]
		switch {
		case !inFile:
			if id, ok := b.st.Known[key]; ok {
				par, depth, capped = b.underKnown(id, -1)
			} else {
				missing = "parent is not in the file"
			}
		case !b.kept[j]:
			if id, ok := b.st.Known[b.s.Tasks[j].Key]; ok {
				par, depth, capped = b.underKnown(id, j)
			} else {
				missing = gone
			}
		case b.state[j] == visiting:
			missing = "parent loops back"
		default:
			b.resolve(j)
			if b.depth[j] < planner.MaxDepth {
				par, depth = parentRef{row: j}, b.depth[j]+1
			} else {
				par, depth, capped = b.par[j], planner.MaxDepth, true
			}
		}
	}
	b.par[i], b.depth[i] = par, depth
	switch {
	case missing != "":
		b.change(i, model.CodeParentMissing, missing)
	case capped && par == noParent:
		b.change(i, model.CodeDepthCapped, "attached at the top level")
	case capped:
		b.change(i, model.CodeDepthCapped, fmt.Sprintf("attached at level %d", depth))
	}
	b.state[i] = visited
}

// underKnown places a row under known task id (the file's row j, -1 when the
// file lacks it) at its live level; when that task sits at the tenth level, under
// the nearest ancestor of j in the file that an earlier run imported and that has
// room, else at the top (capped).
func (b *builder) underKnown(id uuid.UUID, j int) (parentRef, int, bool) {
	if d := b.knownDepth(id); d < planner.MaxDepth {
		return knownParent(id), d + 1, false
	}
	for steps := 0; j >= 0 && steps < len(b.s.Tasks); steps++ { // steps: the file may loop
		k, inFile := b.byKey[b.s.Tasks[j].ParentKey]
		if b.s.Tasks[j].ParentKey == "" || !inFile {
			break
		}
		if up, ok := b.st.Known[b.s.Tasks[k].Key]; ok {
			if d := b.knownDepth(up); d < planner.MaxDepth {
				return knownParent(up), d + 1, true
			}
		}
		j = k
	}
	return noParent, 1, true
}

// knownDepth is a known task's live level (State.KnownDepth; 1 without it).
func (b *builder) knownDepth(id uuid.UUID) int {
	if b.st.KnownDepth == nil {
		return 1
	}
	return max(b.st.KnownDepth(id), 1)
}

// groupKey is a set of siblings: a list's top level, or a parent's children
// (list uuid.Nil: the children of a parent are wherever the parent is).
type groupKey struct {
	list   uuid.UUID
	parent parentRef
}

type group struct {
	rows  []int
	items [][2]int // checklist items hung here: the row and the item's index
}

// listOf is the list_id written for kept row i: its parent row's, or its
// container's. Under a known task the server moves it to that task's list
// (planner/task.Normalize), so it is its container's list when this plan has one
// anyway, else the Inbox: a list is never made for such rows alone.
func (b *builder) listOf(i int) uuid.UUID {
	if p := b.par[i]; p.row >= 0 {
		return b.listOf(p.row)
	}
	if id, ok := b.lists[b.s.Tasks[i].Container]; ok {
		return id
	}
	return b.st.InboxID
}

// siblings is kept row i's group.
func (b *builder) siblings(i int) groupKey {
	if b.par[i] == noParent {
		return groupKey{b.listOf(i), noParent}
	}
	return groupKey{uuid.Nil, b.par[i]}
}

// tasks writes the task creates: parents first, each group of siblings by
// Order, then Created, after the group's last live task (invariant 6), each
// row followed by its subtree; checklist items after their row's subtasks.
func (b *builder) tasks() {
	groups := map[groupKey]*group{}
	at := func(k groupKey) *group {
		g, ok := groups[k]
		if !ok {
			g = &group{}
			groups[k] = g
		}
		return g
	}
	for i, t := range b.s.Tasks {
		if !b.kept[i] {
			continue
		}
		g := at(b.siblings(i))
		g.rows = append(g.rows, i)
		if len(t.Items) == 0 {
			continue
		}
		k := groupKey{uuid.Nil, parentRef{row: i}}
		if b.depth[i] >= planner.MaxDepth { // no room below: the items go beside the row
			k = b.siblings(i)
			b.change(i, model.CodeDepthCapped, "checklist items attached at level 10")
		}
		for n := range t.Items {
			at(k).items = append(at(k).items, [2]int{i, n})
		}
	}
	done := map[groupKey]bool{}
	var emit func(k groupKey)
	emit = func(k groupKey) {
		done[k] = true
		g := groups[k]
		slices.SortStableFunc(g.rows, func(x, y int) int {
			a, c := &b.s.Tasks[x], &b.s.Tasks[y]
			return cmp.Or(cmp.Compare(a.Order, c.Order), a.Created.Compare(c.Created), cmp.Compare(x, y))
		})
		last := ""
		if b.st.LastKey != nil {
			switch {
			case k.parent.known != uuid.Nil:
				last = b.st.LastKey(uuid.Nil, &k.parent.known)
			case k.parent.row < 0 && b.newList[k.list] == nil: // a new list holds nothing yet
				last = b.st.LastKey(k.list, nil)
			}
		}
		keys := planner.KeysAfter(last, len(g.rows)+len(g.items))
		under := b.parentID(k.parent)
		for n, i := range g.rows {
			b.emitRow(i, b.listOf(i), under, keys[n])
			if child := (groupKey{uuid.Nil, parentRef{row: i}}); groups[child] != nil {
				emit(child)
			}
		}
		for n, it := range g.items {
			b.emitItem(it[0], it[1], b.listOf(it[0]), *under, keys[len(g.rows)+n])
		}
	}
	for i := range b.s.Tasks {
		if b.kept[i] && b.par[i].row < 0 {
			if k := b.siblings(i); !done[k] {
				emit(k)
			}
		}
	}
}

// parentID is the id of a place's parent task (nil at the top); a row's is
// minted, since parents are written first.
func (b *builder) parentID(p parentRef) *uuid.UUID {
	switch {
	case p.row >= 0:
		return &b.ids[p.row]
	case p.known != uuid.Nil:
		return &p.known
	}
	return nil
}

// count adds a row to the summary's counts.
func (b *builder) count(status pb.TaskStatus, sub bool) {
	c := &b.p.Summary.Tasks
	switch status {
	case pb.TaskStatus_TASK_STATUS_NOTE:
		c.Notes++
	case pb.TaskStatus_TASK_STATUS_DONE:
		c.Done++
	case pb.TaskStatus_TASK_STATUS_WONT_DO:
		c.WontDo++
	default:
		c.Open++
	}
	if sub {
		c.Subtasks++
	}
}

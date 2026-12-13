package trash

import (
	"bytes"
	"sort"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
)

// Kind is the kind of a trashable row.
type Kind uint8

// Trashable kinds. A link is never trashed (ADR 0007); its purge is the codec's.
const (
	KindList Kind = iota + 1
	KindTask
	KindTag
	KindGoal
)

// Node is one candidate row of a batch purge.
type Node struct {
	Kind   Kind
	ID     uuid.UUID
	Parent *uuid.UUID // a list's parent list, a task's parent task
	ListID *uuid.UUID // a task's list
	Batch  *uuid.UUID // nil when live
}

// PurgeOrder returns the rows a PURGE of the batch rooted at root hard-deletes,
// leaf first: tasks deepest first, then lists deepest first, then tags, then goals; ties by
// id. nodes are the candidate rows: the batch's rows and every row nested under
// its lists and tasks (a list's sublists, the tasks of every list of the set,
// the subtasks of every task of the set), in any order and possibly repeated;
// a node not nested under the batch is ignored. The set is the batch plus every
// row nested under it, older batches included (they cannot be restored without
// their container).
//
// Rejects: no row of batch (CodeNotFound); root not a row of the batch of kind,
// or not the batch's only root (CodeInvalid; roots are the batch rows whose
// parent or list is not in the batch, a tag or a goal always one); a live row nested under
// the set (CodeHasChildren, a corrupt state: a trashed container has no live child).
func PurgeOrder(kind Kind, root, batch uuid.UUID, nodes []Node) ([]Node, *planner.Error) {
	if kind < KindList || kind > KindGoal {
		return nil, planner.Reject(planner.CodeInvalid, "kind %d has no trash", kind)
	}
	byID := make(map[uuid.UUID]Node, len(nodes))
	for _, n := range nodes {
		byID[n.ID] = n
	}
	inBatch := func(n Node) bool { return n.Batch != nil && *n.Batch == batch }

	// The batch and its roots.
	listIn, taskIn := map[uuid.UUID]bool{}, map[uuid.UUID]bool{}
	var members []Node
	for _, n := range byID {
		if !inBatch(n) {
			continue
		}
		members = append(members, n)
		switch n.Kind {
		case KindList:
			listIn[n.ID] = true
		case KindTask:
			taskIn[n.ID] = true
		}
	}
	if len(members) == 0 {
		return nil, planner.Reject(planner.CodeNotFound, "trash batch %s not found", batch)
	}
	r, ok := byID[root]
	if !ok || !inBatch(r) || r.Kind != kind {
		return nil, planner.Reject(planner.CodeInvalid, "%s is not a %s of trash batch %s", root, kindName(kind), batch)
	}
	for _, n := range members {
		isRoot := false
		switch n.Kind {
		case KindList:
			isRoot = n.Parent == nil || !listIn[*n.Parent]
		case KindTask:
			isRoot = (n.ListID == nil || !listIn[*n.ListID]) && (n.Parent == nil || !taskIn[*n.Parent])
		default:
			isRoot = true
		}
		if isRoot && n.ID != root {
			return nil, planner.Reject(planner.CodeInvalid, "%s %s is another root of trash batch %s: %s %s is not its only root",
				kindName(n.Kind), n.ID, batch, kindName(kind), root)
		}
	}

	// The set: the batch plus everything nested under its lists and tasks.
	listKids, listTasks, taskKids := map[uuid.UUID][]Node{}, map[uuid.UUID][]Node{}, map[uuid.UUID][]Node{}
	for _, n := range byID {
		switch n.Kind {
		case KindList:
			if n.Parent != nil {
				listKids[*n.Parent] = append(listKids[*n.Parent], n)
			}
		case KindTask:
			if n.ListID != nil {
				listTasks[*n.ListID] = append(listTasks[*n.ListID], n)
			}
			if n.Parent != nil {
				taskKids[*n.Parent] = append(taskKids[*n.Parent], n)
			}
		}
	}
	set := make(map[uuid.UUID]Node, len(members))
	queue := append([]Node(nil), members...)
	for _, n := range members {
		set[n.ID] = n
	}
	for len(queue) > 0 {
		n := queue[0]
		queue = queue[1:]
		var nested []Node
		switch n.Kind {
		case KindList:
			nested = append(append(nested, listKids[n.ID]...), listTasks[n.ID]...)
		case KindTask:
			nested = taskKids[n.ID]
		}
		for _, c := range nested {
			if _, seen := set[c.ID]; seen {
				continue
			}
			if c.Batch == nil {
				return nil, planner.Reject(planner.CodeHasChildren, "%s %s is live under trash batch %s", kindName(c.Kind), c.ID, batch)
			}
			set[c.ID] = c
			queue = append(queue, c)
		}
	}

	// Depth within the set along Parent (tasks over tasks, lists over lists).
	depth := make(map[uuid.UUID]int, len(set))
	var depthOf func(n Node, guard int) int
	depthOf = func(n Node, guard int) int {
		if d, ok := depth[n.ID]; ok {
			return d
		}
		d := 0
		if n.Parent != nil && guard < len(set) {
			if p, ok := set[*n.Parent]; ok && p.Kind == n.Kind {
				d = depthOf(p, guard+1) + 1
			}
		}
		depth[n.ID] = d
		return d
	}
	out := make([]Node, 0, len(set))
	for _, n := range set {
		depthOf(n, 0)
		out = append(out, n)
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Kind != b.Kind {
			return rank(a.Kind) < rank(b.Kind)
		}
		if depth[a.ID] != depth[b.ID] {
			return depth[a.ID] > depth[b.ID]
		}
		return bytes.Compare(a.ID[:], b.ID[:]) < 0
	})
	return out, nil
}

// rank orders the kinds of a purge: tasks before the lists that hold them, then tags, then goals.
func rank(k Kind) int {
	switch k {
	case KindTask:
		return 0
	case KindList:
		return 1
	case KindTag:
		return 2
	}
	return 3
}

func kindName(k Kind) string {
	switch k {
	case KindList:
		return "list"
	case KindTask:
		return "task"
	case KindTag:
		return "tag"
	case KindGoal:
		return "goal"
	}
	return "row"
}

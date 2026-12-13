package trash

import (
	"fmt"
	"math/rand"
	"slices"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
)

// ids returns n deterministic ids whose byte order is their index order.
func ids(n int) []uuid.UUID {
	out := make([]uuid.UUID, n)
	for i := range out {
		out[i][15] = byte(i + 1)
	}
	return out
}

func p(u uuid.UUID) *uuid.UUID { return &u }

func list(id uuid.UUID, parent, batch *uuid.UUID) Node {
	return Node{Kind: KindList, ID: id, Parent: parent, Batch: batch}
}

func task(id, l uuid.UUID, parent, batch *uuid.UUID) Node {
	return Node{Kind: KindTask, ID: id, Parent: parent, ListID: &l, Batch: batch}
}

func order(t *testing.T, ns []Node) []uuid.UUID {
	t.Helper()
	out := make([]uuid.UUID, len(ns))
	for i, n := range ns {
		out[i] = n.ID
	}
	return out
}

func wantOrder(t *testing.T, got []Node, pe *planner.Error, want ...uuid.UUID) {
	t.Helper()
	if pe != nil {
		t.Fatalf("unexpected reject: %v", pe)
	}
	if g := order(t, got); !slices.Equal(g, want) {
		t.Fatalf("order:\n got %v\nwant %v", g, want)
	}
}

func wantCode(t *testing.T, pe *planner.Error, code planner.Code) {
	t.Helper()
	if pe == nil || pe.Code != code || pe.Message == "" {
		t.Fatalf("want code %d with a message, got %v", code, pe)
	}
}

// A list batch with two levels of sublists, tasks and subtasks, plus an older
// task batch nested in its tasks and an older subtask batch nested in a task.
func TestListBatch(t *testing.T) {
	x := ids(20)
	b, old1, old2 := p(x[17]), p(x[18]), p(x[19])
	root, sub, subsub := x[0], x[1], x[2]
	nodes := []Node{
		list(root, p(x[16]), b), // its parent (x[16]) is outside the set
		list(sub, &root, b),
		list(subsub, &sub, b),
		task(x[3], root, nil, b),     // depth 0
		task(x[4], root, &x[3], b),   // depth 1
		task(x[5], sub, nil, b),      // depth 0
		task(x[6], subsub, nil, b),   // depth 0
		task(x[7], subsub, &x[6], b), // depth 1
		task(x[8], subsub, &x[7], b), // depth 2
		// an older task batch nested in the list's tasks: a subtask of x[5] trashed before
		task(x[9], sub, &x[5], old1),
		task(x[10], sub, &x[9], old1),
		// an older task batch: a root task of the list trashed before
		task(x[11], root, nil, old2),
	}
	got, pe := PurgeOrder(KindList, root, *b, nodes)
	wantOrder(t, got, pe,
		x[8], x[10], // depth 2, by id
		x[4], x[7], x[9], // depth 1
		x[3], x[5], x[6], x[11], // depth 0
		subsub, sub, root, // lists deepest first
	)
}

func TestTaskBatch(t *testing.T) {
	x := ids(10)
	b, old := p(x[8]), p(x[9])
	l := x[7] // live list outside the set
	nodes := []Node{
		task(x[0], l, nil, b),
		task(x[1], l, &x[0], b),
		task(x[2], l, &x[1], b),
		task(x[3], l, &x[0], b),
		task(x[4], l, &x[3], old), // an older subtask batch nested in a task
	}
	got, pe := PurgeOrder(KindTask, x[0], *b, nodes)
	wantOrder(t, got, pe, x[2], x[4], x[1], x[3], x[0])
}

// A subtask batch whose root has a live parent outside the set.
func TestSubtaskBatchRoot(t *testing.T) {
	x := ids(6)
	b := p(x[5])
	l := x[4]
	nodes := []Node{
		task(x[0], l, nil, nil), // the live parent: outside the set, not nested
		task(x[1], l, &x[0], b),
		task(x[2], l, &x[1], b),
	}
	got, pe := PurgeOrder(KindTask, x[1], *b, nodes)
	wantOrder(t, got, pe, x[2], x[1])
}

func TestTagBatch(t *testing.T) {
	x := ids(3)
	b := p(x[2])
	nodes := []Node{{Kind: KindTag, ID: x[0], Batch: b}, {Kind: KindTag, ID: x[1]}}
	got, pe := PurgeOrder(KindTag, x[0], *b, nodes)
	wantOrder(t, got, pe, x[0])
}

// A goal is always a root (it has no parent) and is purged after tags.
func TestGoalBatch(t *testing.T) {
	x := ids(5)
	b := p(x[3])
	nodes := []Node{{Kind: KindGoal, ID: x[0], Batch: b}, {Kind: KindGoal, ID: x[1]}, {Kind: KindTag, ID: x[2], Batch: p(x[2])}}
	got, pe := PurgeOrder(KindGoal, x[0], *b, nodes)
	wantOrder(t, got, pe, x[0])
	_, pe = PurgeOrder(KindTag, x[0], *b, nodes)
	wantCode(t, pe, planner.CodeInvalid)
	two := append(slices.Clone(nodes), Node{Kind: KindGoal, ID: x[4], Batch: b})
	_, pe = PurgeOrder(KindGoal, x[0], *b, two)
	wantCode(t, pe, planner.CodeInvalid)
}

// Rows the caller loaded that are not nested under the set are ignored, live or not.
func TestUnrelatedRowsIgnored(t *testing.T) {
	x := ids(9)
	b, other := p(x[6]), p(x[7])
	nodes := []Node{
		list(x[0], nil, b),
		task(x[1], x[0], nil, b),
		list(x[2], nil, nil),                    // a live list elsewhere
		task(x[3], x[2], nil, nil),              // a live task elsewhere
		task(x[4], x[2], nil, other),            // a trashed task elsewhere
		{Kind: KindTag, ID: x[5]},               // a live tag
		{Kind: KindTag, ID: x[8], Batch: other}, // a trashed tag
	}
	got, pe := PurgeOrder(KindList, x[0], *b, nodes)
	wantOrder(t, got, pe, x[1], x[0])
}

// A trashed task of another batch in a list of the set whose parent is a live
// task outside the set is nested by its list (its list row is purged).
func TestNestedByListOnly(t *testing.T) {
	x := ids(7)
	b, old := p(x[5]), p(x[6])
	nodes := []Node{
		list(x[0], nil, b),
		task(x[1], x[3], nil, nil),   // live parent in another list
		task(x[2], x[0], &x[1], old), // trashed subtask that kept the purged list
	}
	got, pe := PurgeOrder(KindList, x[0], *b, nodes)
	wantOrder(t, got, pe, x[2], x[0])
}

func TestRejects(t *testing.T) {
	x := ids(10)
	b, old := p(x[8]), p(x[9])
	base := []Node{
		list(x[0], nil, b),
		list(x[1], &x[0], b),
		task(x[2], x[0], nil, b),
		task(x[3], x[0], &x[2], b),
	}
	t.Run("non-root list", func(t *testing.T) {
		_, pe := PurgeOrder(KindList, x[1], *b, base)
		wantCode(t, pe, planner.CodeInvalid)
	})
	t.Run("non-root task", func(t *testing.T) {
		_, pe := PurgeOrder(KindTask, x[3], *b, base)
		wantCode(t, pe, planner.CodeInvalid)
	})
	t.Run("task of a list batch", func(t *testing.T) {
		_, pe := PurgeOrder(KindTask, x[2], *b, base)
		wantCode(t, pe, planner.CodeInvalid)
	})
	t.Run("wrong kind", func(t *testing.T) {
		_, pe := PurgeOrder(KindTask, x[0], *b, base)
		wantCode(t, pe, planner.CodeInvalid)
	})
	t.Run("unknown kind", func(t *testing.T) {
		_, pe := PurgeOrder(Kind(0), x[0], *b, base)
		wantCode(t, pe, planner.CodeInvalid)
	})
	t.Run("not in the batch", func(t *testing.T) {
		_, pe := PurgeOrder(KindList, x[7], *b, base)
		wantCode(t, pe, planner.CodeInvalid)
	})
	t.Run("two roots", func(t *testing.T) {
		two := append(slices.Clone(base), list(x[4], nil, b))
		_, pe := PurgeOrder(KindList, x[0], *b, two)
		wantCode(t, pe, planner.CodeInvalid)
	})
	t.Run("empty batch", func(t *testing.T) {
		_, pe := PurgeOrder(KindList, x[0], x[7], base)
		wantCode(t, pe, planner.CodeNotFound)
	})
	t.Run("no nodes", func(t *testing.T) {
		_, pe := PurgeOrder(KindList, x[0], *b, nil)
		wantCode(t, pe, planner.CodeNotFound)
	})
	t.Run("live nested task", func(t *testing.T) {
		live := append(slices.Clone(base), task(x[4], x[1], nil, nil))
		_, pe := PurgeOrder(KindList, x[0], *b, live)
		wantCode(t, pe, planner.CodeHasChildren)
	})
	t.Run("live nested list", func(t *testing.T) {
		live := append(slices.Clone(base), list(x[4], &x[1], nil))
		_, pe := PurgeOrder(KindList, x[0], *b, live)
		wantCode(t, pe, planner.CodeHasChildren)
	})
	t.Run("live nested subtask under an older batch", func(t *testing.T) {
		live := append(slices.Clone(base), task(x[4], x[0], &x[3], old), task(x[5], x[6], &x[4], nil))
		_, pe := PurgeOrder(KindList, x[0], *b, live)
		wantCode(t, pe, planner.CodeHasChildren)
	})
}

// The order does not depend on the input order (ties by id).
func TestDeterministic(t *testing.T) {
	x := ids(12)
	b := p(x[11])
	var nodes []Node
	nodes = append(nodes, list(x[0], nil, b), list(x[1], &x[0], b), list(x[2], &x[0], b))
	for i := 3; i < 11; i++ {
		nodes = append(nodes, task(x[i], x[i%3], nil, b))
	}
	first, pe := PurgeOrder(KindList, x[0], *b, nodes)
	if pe != nil {
		t.Fatal(pe)
	}
	r := rand.New(rand.NewSource(1))
	for i := 0; i < 20; i++ {
		shuffled := slices.Clone(nodes)
		r.Shuffle(len(shuffled), func(a, c int) { shuffled[a], shuffled[c] = shuffled[c], shuffled[a] })
		got, _ := PurgeOrder(KindList, x[0], *b, shuffled)
		if !slices.Equal(order(t, got), order(t, first)) {
			t.Fatalf("run %d: %v != %v", i, order(t, got), order(t, first))
		}
	}
	if fmt.Sprint(order(t, first)[8:]) != fmt.Sprint([]uuid.UUID{x[1], x[2], x[0]}) {
		t.Fatalf("lists: %v", order(t, first)[8:])
	}
}

// Duplicated rows (the recursive queries may repeat rows) and a corrupt cycle
// terminate and list each row once.
func TestDuplicatesAndCycles(t *testing.T) {
	x := ids(6)
	b := p(x[5])
	nodes := []Node{
		list(x[0], nil, b),
		task(x[1], x[0], &x[2], b),
		task(x[2], x[0], &x[1], b), // a cycle between x[1] and x[2]
		task(x[1], x[0], &x[2], b), // a duplicate
	}
	got, pe := PurgeOrder(KindList, x[0], *b, nodes)
	if pe != nil {
		t.Fatal(pe)
	}
	if len(got) != 3 || got[2].ID != x[0] {
		t.Fatalf("order: %v", order(t, got))
	}
}

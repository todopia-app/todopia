//go:build integration

package entity_test

import (
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/task"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

func rowIDs(rows []entity.Row) []uuid.UUID {
	out := make([]uuid.UUID, len(rows))
	for i, r := range rows {
		out[i] = r.ID()
	}
	return out
}

// A list batch with a sublist, tasks, subtasks, links and an older task batch
// nested in it (a subtask with its own subtask, trashed before the list).
func TestPurgeSetList(t *testing.T) {
	e := newEnv(t)
	root := e.mkList(e.ws, nil, "root")
	sub := e.mkList(e.ws, &root.ID, "sub")
	t1 := e.mkTask(e.ws, root.ID, nil, "t1")
	t1a := e.mkTask(e.ws, root.ID, &t1.ID, "t1a")
	t2 := e.mkTask(e.ws, sub.ID, nil, "t2")
	old := e.mkTask(e.ws, sub.ID, &t2.ID, "old subtask")
	oldSub := e.mkTask(e.ws, sub.ID, &old.ID, "old sub-subtask")
	g := e.mkTag(e.ws, "g")
	l1 := e.mkLink(e.ws, t1a.ID, g.ID)
	l2 := e.mkLink(e.ws, oldSub.ID, g.ID)
	l3 := e.mkLink(e.ws, t1.ID, g.ID)
	e.del(e.trow(old))
	batch := e.del(e.lrow(root))

	outs, rej, err := entity.PurgeSet(e.ctx, e.tx, e.ws, pb.EntityKind_ENTITY_KIND_LIST, root.ID, batch)
	if err != nil || rej != nil {
		t.Fatalf("purge set: %v %v", err, rej)
	}
	rows := rowsOf(t, outs, planner.OpPurge)
	pos := map[uuid.UUID]int{}
	for i, r := range rows {
		if _, dup := pos[r.ID()]; dup {
			t.Fatalf("row %s twice: %v", r.ID(), rowIDs(rows))
		}
		pos[r.ID()] = i
	}
	want := []uuid.UUID{root.ID, sub.ID, t1.ID, t1a.ID, t2.ID, old.ID, oldSub.ID, l1.ID, l2.ID, l3.ID}
	if len(rows) != len(want) {
		t.Fatalf("got %d rows, want %d: %v", len(rows), len(want), rowIDs(rows))
	}
	for _, id := range want {
		if _, ok := pos[id]; !ok {
			t.Fatalf("row %s missing", id)
		}
	}
	before := func(a, b uuid.UUID, what string) {
		t.Helper()
		if pos[a] >= pos[b] {
			t.Fatalf("%s: %v", what, rowIDs(rows))
		}
	}
	before(oldSub.ID, old.ID, "subtask before its parent")
	before(old.ID, t2.ID, "older nested subtask before its parent")
	before(t1a.ID, t1.ID, "subtask before its parent")
	before(t2.ID, sub.ID, "task before its list")
	before(t1.ID, root.ID, "task before its list")
	before(sub.ID, root.ID, "sublist before its parent")
	before(l1.ID, t1a.ID, "link before its task")
	before(l2.ID, oldSub.ID, "link before its task")
	before(l3.ID, t1.ID, "link before its task")
	if pos[l1.ID] != pos[t1a.ID]-1 || pos[l3.ID] != pos[t1.ID]-1 {
		t.Fatalf("a task's links come just before it: %v", rowIDs(rows))
	}
	for _, r := range rows {
		if r.Kind() == pb.EntityKind_ENTITY_KIND_TAG {
			t.Fatalf("the tag of a link is not purged: %v", r)
		}
	}

	// Every row can be hard-deleted in this order (no FK violation).
	reg := entity.Default(entity.Options{})
	for _, r := range rows {
		c, _ := reg.Get(r.Kind())
		if err := c.Write(e.ctx, e.tx, r, planner.OpPurge, true); err != nil {
			t.Fatalf("purge %s %s: %v", r.Kind(), r.ID(), err)
		}
	}
}

func TestPurgeSetTaskAndTag(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "l")
	parent := e.mkTask(e.ws, l.ID, nil, "live parent")
	x := e.mkTask(e.ws, l.ID, &parent.ID, "x")
	xa := e.mkTask(e.ws, l.ID, &x.ID, "xa")
	batch := e.del(e.trow(x))
	outs, rej, err := entity.PurgeSet(e.ctx, e.tx, e.ws, pb.EntityKind_ENTITY_KIND_TASK, x.ID, batch)
	if err != nil || rej != nil {
		t.Fatalf("task purge set: %v %v", err, rej)
	}
	rows := rowsOf(t, outs, planner.OpPurge)
	if got := rowIDs(rows); len(got) != 2 || got[0] != xa.ID || got[1] != x.ID {
		t.Fatalf("task purge set: %v", got)
	}

	g := e.mkTag(e.ws, "g")
	other := e.mkTask(e.ws, l.ID, nil, "other")
	link := e.mkLink(e.ws, other.ID, g.ID)
	gb := e.del(entity.TagRow{Tag: g})
	outs, rej, err = entity.PurgeSet(e.ctx, e.tx, e.ws, pb.EntityKind_ENTITY_KIND_TAG, g.ID, gb)
	if err != nil || rej != nil {
		t.Fatalf("tag purge set: %v %v", err, rej)
	}
	rows = rowsOf(t, outs, planner.OpPurge)
	if got := rowIDs(rows); len(got) != 2 || got[0] != link.ID || got[1] != g.ID {
		t.Fatalf("tag purge set: %v", got)
	}
}

func TestPurgeSetRejects(t *testing.T) {
	e := newEnv(t)
	root := e.mkList(e.ws, nil, "root")
	x := e.mkTask(e.ws, root.ID, nil, "x")
	xa := e.mkTask(e.ws, root.ID, &x.ID, "xa")
	batch := e.del(e.lrow(root))

	_, rej, err := entity.PurgeSet(e.ctx, e.tx, e.ws, pb.EntityKind_ENTITY_KIND_TASK, xa.ID, batch)
	wantRej(t, "subtask of the batch", rej, err, planner.CodeInvalid)
	_, rej, err = entity.PurgeSet(e.ctx, e.tx, e.ws, pb.EntityKind_ENTITY_KIND_TASK, x.ID, batch)
	wantRej(t, "task of a list batch", rej, err, planner.CodeInvalid)
	_, rej, err = entity.PurgeSet(e.ctx, e.tx, e.ws, pb.EntityKind_ENTITY_KIND_LIST, root.ID, uuid.New())
	wantRej(t, "unknown batch", rej, err, planner.CodeNotFound)
	_, rej, err = entity.PurgeSet(e.ctx, e.tx, e.ws2, pb.EntityKind_ENTITY_KIND_LIST, root.ID, batch)
	wantRej(t, "batch of another workspace", rej, err, planner.CodeNotFound)
	_, rej, err = entity.PurgeSet(e.ctx, e.tx, e.ws, pb.EntityKind_ENTITY_KIND_TASK_TAG, root.ID, batch)
	wantRej(t, "a link", rej, err, planner.CodeInvalid)
	_, rej, err = entity.PurgeSet(e.ctx, e.tx, e.ws, pb.EntityKind_ENTITY_KIND_USER_SETTINGS, root.ID, batch)
	wantRej(t, "user settings", rej, err, planner.CodeInvalid)

	// A live row nested under the set is a corrupt state: HAS_CHILDREN.
	e.mkTask(e.ws, root.ID, nil, "live in a trashed list")
	_, rej, err = entity.PurgeSet(e.ctx, e.tx, e.ws, pb.EntityKind_ENTITY_KIND_LIST, root.ID, batch)
	wantRej(t, "live nested row", rej, err, planner.CodeHasChildren)
}

// A row of another workspace nested under the set is corrupt data: an infrastructure error.
func TestPurgeSetForeignRow(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "l")
	x := e.mkTask(e.ws, l.ID, nil, "x")
	batch := e.del(e.trow(x))
	foreign := task.Task{ID: uuid.New(), WorkspaceID: e.ws2, ListID: l.ID, ParentTaskID: &x.ID, Title: "foreign",
		Status: task.StatusTodo, SortKey: e.key(), ScheduleKind: task.ScheduleNone, CreatedAt: e.now, UpdatedAt: e.now}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: foreign}, planner.OpCreate, false); err != nil {
		t.Fatal(err)
	}
	e.trashDirect(entity.TaskRow{Task: foreign}, uuid.New())
	if _, rej, err := entity.PurgeSet(e.ctx, e.tx, e.ws, pb.EntityKind_ENTITY_KIND_TASK, x.ID, batch); err == nil {
		t.Fatalf("want an infrastructure error, got reject %v", rej)
	}
}

// moveTask writes x into list l directly, as an UPDATE that changes list_id does
// (its cascade moves live descendants only, so a trashed subtask keeps its list).
func (e *env) moveTask(x task.Task, l uuid.UUID) task.Task {
	e.t.Helper()
	x.ListID = l
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpUpdate, true); err != nil {
		e.t.Fatal(err)
	}
	return x
}

// A trashed subtask that kept its old list when its parent moved is found
// through its parent (TaskSubtrees), not through the purged lists: without it
// the parent's purge would hit the subtask's foreign key.
func TestPurgeSetSubtaskInAnotherList(t *testing.T) {
	e := newEnv(t)
	a := e.mkList(e.ws, nil, "A")
	b := e.mkList(e.ws, nil, "B")
	x := e.mkTask(e.ws, a.ID, nil, "T")
	s := e.mkTask(e.ws, a.ID, &x.ID, "S")
	e.del(e.trow(s))
	e.moveTask(x, b.ID)
	batch := e.del(e.lrow(b))

	outs, rej, err := entity.PurgeSet(e.ctx, e.tx, e.ws, pb.EntityKind_ENTITY_KIND_LIST, b.ID, batch)
	if err != nil || rej != nil {
		t.Fatalf("purge set: %v %v", err, rej)
	}
	rows := rowsOf(t, outs, planner.OpPurge)
	got := rowIDs(rows)
	if len(got) != 3 || got[0] != s.ID || got[1] != x.ID || got[2] != b.ID {
		t.Fatalf("want S, T, B; got %v (S %s, T %s, B %s)", got, s.ID, x.ID, b.ID)
	}
	reg := entity.Default(entity.Options{})
	for _, r := range rows {
		c, _ := reg.Get(r.Kind())
		if err := c.Write(e.ctx, e.tx, r, planner.OpPurge, true); err != nil {
			t.Fatalf("purge %s %s: %v", r.Kind(), r.ID(), err)
		}
	}
	if _, err := e.queries.GetList(e.ctx, pgUUID(a.ID)); err != nil {
		t.Fatalf("list A stays: %v", err)
	}
}

// A live subtask in another list under a trashed task of the set is a live row
// nested under the set (found through TaskSubtrees): HAS_CHILDREN.
func TestPurgeSetLiveSubtaskInAnotherList(t *testing.T) {
	e := newEnv(t)
	b := e.mkList(e.ws, nil, "B")
	c := e.mkList(e.ws, nil, "C")
	x := e.mkTask(e.ws, b.ID, nil, "T")
	e.mkTask(e.ws, c.ID, &x.ID, "live subtask in C")
	batch := e.del(e.lrow(b)) // the list's cascade trashes the tasks in B only
	_, rej, err := entity.PurgeSet(e.ctx, e.tx, e.ws, pb.EntityKind_ENTITY_KIND_LIST, b.ID, batch)
	wantRej(t, "live subtask in another list", rej, err, planner.CodeHasChildren)
}

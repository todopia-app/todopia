//go:build integration

package entity_test

import (
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/sync/entity"
)

// del deletes a list or task the way the engine does (SetTrash, Cascade, Write)
// and returns the batch id.
func (e *env) del(r entity.Row) uuid.UUID {
	e.t.Helper()
	batch := uuid.New()
	reg := entity.Default(entity.Options{})
	codec, _ := reg.Get(r.Kind())
	next, err := codec.SetTrash(r, &e.now, &batch, e.now)
	if err != nil {
		e.t.Fatal(err)
	}
	outs, err := codec.Cascade(e.ctx, e.tx, e.ws, r, next, planner.OpDelete)
	if err != nil {
		e.t.Fatal(err)
	}
	rows := rowsOf(e.t, outs, planner.OpDelete)
	for _, x := range append([]entity.Row{next}, rows...) {
		c, _ := reg.Get(x.Kind())
		if err := c.Write(e.ctx, e.tx, x, planner.OpUpdate, true); err != nil {
			e.t.Fatal(err)
		}
	}
	return batch
}

func (e *env) reload(r entity.Row) entity.Row {
	e.t.Helper()
	c, _ := entity.Default(entity.Options{}).Get(r.Kind())
	got, ok, err := c.Load(e.ctx, e.tx, e.ws, r.ID())
	if err != nil || !ok {
		e.t.Fatalf("reload %s: %v %v", r.ID(), err, ok)
	}
	return got
}

func (e *env) lrow(l list.List) entity.Row { return entity.ListRow{List: l} }
func (e *env) trow(x task.Task) entity.Row { return entity.TaskRow{Task: x} }

func wantRej(t *testing.T, name string, rej *planner.Error, err error, c planner.Code) {
	t.Helper()
	if err != nil {
		t.Fatalf("%s: infrastructure error %v", name, err)
	}
	if rej == nil || rej.Code != c {
		t.Fatalf("%s: want code %v, got %v", name, c, rej)
	}
}

func TestListRestoreBatch(t *testing.T) {
	e := newEnv(t)
	root := e.mkList(e.ws, nil, "root")
	s1 := e.mkList(e.ws, &root.ID, "s1")
	s2 := e.mkList(e.ws, &s1.ID, "s2")
	t1 := e.mkTask(e.ws, root.ID, nil, "t1")
	t3 := e.mkTask(e.ws, s2.ID, nil, "t3")
	t3sub := e.mkTask(e.ws, s2.ID, &t3.ID, "t3 sub")
	batch := e.del(e.lrow(root))

	rows, rej, err := e.listsC.Restore(e.ctx, e.tx, e.ws, root.ID, batch, e.now.Add(5e3))
	if err != nil || rej != nil {
		t.Fatalf("restore: %v %v", err, rej)
	}
	if len(rows) != 6 {
		t.Fatalf("want 3 lists + 3 tasks, got %d", len(rows))
	}
	pos := map[uuid.UUID]int{}
	for i, r := range rows {
		pos[r.ID()] = i
	}
	if pos[root.ID] >= pos[s1.ID] || pos[s1.ID] >= pos[s2.ID] || pos[t3.ID] >= pos[t3sub.ID] {
		t.Fatalf("not parent first: %v", pos)
	}
	for _, id := range []uuid.UUID{root.ID, s1.ID, s2.ID} {
		if pos[id] > 2 {
			t.Fatalf("lists must come before tasks: %v", pos)
		}
	}
	reg := entity.Default(entity.Options{})
	for _, r := range rows {
		var del, tb bool
		switch v := r.(type) {
		case entity.ListRow:
			del, tb = v.DeletedAt != nil, v.TrashBatchID != nil
			if !v.UpdatedAt.After(e.now) {
				t.Fatal("updated_at not bumped")
			}
		case entity.TaskRow:
			del, tb = v.DeletedAt != nil, v.TrashBatchID != nil
			if !v.UpdatedAt.After(e.now) {
				t.Fatal("task updated_at not bumped")
			}
		}
		if del || tb {
			t.Fatalf("trash fields not cleared on %s", r.ID())
		}
		c, _ := reg.Get(r.Kind())
		if err := c.Write(e.ctx, e.tx, r, planner.OpUpdate, true); err != nil {
			t.Fatal(err)
		}
	}
	if got := e.reload(e.trow(t1)).(entity.TaskRow); got.DeletedAt != nil {
		t.Fatal("t1 still trashed")
	}
	// the batch is gone
	_, rej, err = e.listsC.Restore(e.ctx, e.tx, e.ws, root.ID, batch, e.now)
	wantRej(t, "restored batch is empty", rej, err, planner.CodeNotFound)
}

func TestRestoreRejections(t *testing.T) {
	e := newEnv(t)

	// not the batch root
	root := e.mkList(e.ws, nil, "root")
	s1 := e.mkList(e.ws, &root.ID, "s1")
	b := e.del(e.lrow(root))
	_, rej, err := e.listsC.Restore(e.ctx, e.tx, e.ws, s1.ID, b, e.now)
	wantRej(t, "list not root", rej, err, planner.CodeInvalid)
	_, rej, err = e.listsC.Restore(e.ctx, e.tx, e.ws, uuid.New(), b, e.now)
	wantRej(t, "id not in batch", rej, err, planner.CodeInvalid)

	l := e.mkList(e.ws, nil, "L")
	p := e.mkTask(e.ws, l.ID, nil, "p")
	s := e.mkTask(e.ws, l.ID, &p.ID, "s")
	s2 := e.mkTask(e.ws, l.ID, &s.ID, "s2")
	bp := e.del(e.trow(p))
	_, rej, err = e.tasksC.Restore(e.ctx, e.tx, e.ws, s.ID, bp, e.now)
	wantRej(t, "task not root", rej, err, planner.CodeInvalid)
	_ = s2

	// empty and foreign batches
	_, rej, err = e.listsC.Restore(e.ctx, e.tx, e.ws, root.ID, uuid.New(), e.now)
	wantRej(t, "empty batch", rej, err, planner.CodeNotFound)
	_, rej, err = e.tasksC.Restore(e.ctx, e.tx, e.ws, p.ID, uuid.New(), e.now)
	wantRej(t, "empty task batch", rej, err, planner.CodeNotFound)
	_, rej, err = e.tasksC.Restore(e.ctx, e.tx, e.ws2, p.ID, bp, e.now)
	wantRej(t, "foreign workspace batch", rej, err, planner.CodeNotFound)
}

func TestRestoreParentTrashedElsewhere(t *testing.T) {
	e := newEnv(t)
	// list under a parent trashed in another batch
	par := e.mkList(e.ws, nil, "P")
	ch := e.mkList(e.ws, &par.ID, "C")
	bc := e.del(e.lrow(ch))
	e.del(e.lrow(par))
	_, rej, err := e.listsC.Restore(e.ctx, e.tx, e.ws, ch.ID, bc, e.now)
	wantRej(t, "list parent trashed", rej, err, planner.CodeDeleted)

	// task under a parent task trashed in another batch
	l := e.mkList(e.ws, nil, "L")
	pt := e.mkTask(e.ws, l.ID, nil, "pt")
	st := e.mkTask(e.ws, l.ID, &pt.ID, "st")
	bs := e.del(e.trow(st))
	e.del(e.trow(pt))
	_, rej, err = e.tasksC.Restore(e.ctx, e.tx, e.ws, st.ID, bs, e.now)
	wantRej(t, "task parent trashed", rej, err, planner.CodeDeleted)

	// task whose list is trashed in another batch
	x := e.mkTask(e.ws, l.ID, nil, "x")
	bx := e.del(e.trow(x))
	e.del(e.lrow(l))
	_, rej, err = e.tasksC.Restore(e.ctx, e.tx, e.ws, x.ID, bx, e.now)
	wantRej(t, "task list trashed", rej, err, planner.CodeDeleted)

	// parent in the SAME batch is fine
	l2 := e.mkList(e.ws, nil, "L2")
	a := e.mkTask(e.ws, l2.ID, nil, "a")
	a2 := e.mkTask(e.ws, l2.ID, &a.ID, "a2")
	ba := e.del(e.trow(a))
	rows, rej, err := e.tasksC.Restore(e.ctx, e.tx, e.ws, a.ID, ba, e.now)
	if err != nil || rej != nil || len(rows) != 2 || rows[0].ID() != a.ID || rows[1].ID() != a2.ID {
		t.Fatalf("same-batch restore: %v %v %v", err, rej, rows)
	}
}

func TestRestoreDepthAfterMove(t *testing.T) {
	e := newEnv(t)
	// lists: A > X > Y, X deleted (X, Y trashed); then A moves under a chain of 8.
	a := e.mkList(e.ws, nil, "A")
	x := e.mkList(e.ws, &a.ID, "X")
	_ = e.mkList(e.ws, &x.ID, "Y")
	bx := e.del(e.lrow(x))
	var parent *uuid.UUID
	var last list.List
	for i := 0; i < 8; i++ {
		last = e.mkList(e.ws, parent, "L")
		parent = &last.ID
	}
	moved := a
	moved.ParentID = &last.ID
	moved.UpdatedAt = e.now
	if err := e.listsC.Write(e.ctx, e.tx, e.lrow(moved), planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	// chain 8 + A = 9 ancestors, X > Y has height 2 -> 11
	_, rej, err := e.listsC.Restore(e.ctx, e.tx, e.ws, x.ID, bx, e.now)
	wantRej(t, "list depth", rej, err, planner.CodeDepthExceeded)

	// tasks: T1..T8 chain, then P (becomes 9th) with trashed S > S2 under it.
	l := e.mkList(e.ws, nil, "tl")
	p := e.mkTask(e.ws, l.ID, nil, "P")
	s := e.mkTask(e.ws, l.ID, &p.ID, "S")
	_ = e.mkTask(e.ws, l.ID, &s.ID, "S2")
	bs := e.del(e.trow(s))
	var tp *uuid.UUID
	var tl task.Task
	for i := 0; i < 8; i++ {
		tl = e.mkTask(e.ws, l.ID, tp, "T")
		tp = &tl.ID
	}
	mp := p
	mp.ParentTaskID = &tl.ID
	mp.UpdatedAt = e.now
	if err := e.tasksC.Write(e.ctx, e.tx, e.trow(mp), planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	_, rej, err = e.tasksC.Restore(e.ctx, e.tx, e.ws, s.ID, bs, e.now)
	wantRej(t, "task depth", rej, err, planner.CodeDepthExceeded)
}

func TestRestoreSubtaskTakesMovedParentList(t *testing.T) {
	e := newEnv(t)
	la := e.mkList(e.ws, nil, "A")
	lb := e.mkList(e.ws, nil, "B")
	p := e.mkTask(e.ws, la.ID, nil, "p")
	s := e.mkTask(e.ws, la.ID, &p.ID, "s")
	bs := e.del(e.trow(s))
	// p moves to B while s is trashed (the cascade skips trashed s)
	prev := e.loadTask(p.ID)
	next := prev
	next.ListID = lb.ID
	norm, err := e.validateTask(&prev, next, planner.OpUpdate)
	if err != nil {
		t.Fatal(err)
	}
	cas, err := e.tasksC.Cascade(e.ctx, e.tx, e.ws, e.trow(prev), e.trow(norm), planner.OpUpdate)
	if err != nil || len(cas) != 0 {
		t.Fatalf("cascade must skip the trashed subtask: %v %v", err, cas)
	}
	if err := e.tasksC.Write(e.ctx, e.tx, e.trow(norm), planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	rows, rej, err := e.tasksC.Restore(e.ctx, e.tx, e.ws, s.ID, bs, e.now)
	if err != nil || rej != nil || len(rows) != 1 {
		t.Fatalf("restore: %v %v", err, rej)
	}
	if got := rows[0].(entity.TaskRow).ListID; got != lb.ID {
		t.Fatalf("restored subtask list = %s, want B %s", got, lb.ID)
	}
}

// trashDirect writes r as trashed in batch without going through DELETE
// validation (which now refuses to reuse a batch), to build corrupt batches.
func (e *env) trashDirect(r entity.Row, batch uuid.UUID) {
	e.t.Helper()
	c, _ := entity.Default(entity.Options{}).Get(r.Kind())
	tr, err := c.SetTrash(r, &e.now, &batch, e.now)
	if err != nil {
		e.t.Fatal(err)
	}
	if err := c.Write(e.ctx, e.tx, tr, planner.OpUpdate, true); err != nil {
		e.t.Fatal(err)
	}
}

func TestRestoreMultiRootBatchIsInvalid(t *testing.T) {
	e := newEnv(t)
	b := uuid.New()
	m := e.mkList(e.ws, nil, "M")
	tm := e.mkTask(e.ws, m.ID, nil, "T in live list")
	l := e.mkList(e.ws, nil, "L")
	tl := e.mkTask(e.ws, l.ID, nil, "T in trashed list")
	e.trashDirect(e.trow(tm), b)
	e.trashDirect(e.lrow(l), b)
	e.trashDirect(e.trow(tl), b)
	_, rej, err := e.tasksC.Restore(e.ctx, e.tx, e.ws, tm.ID, b, e.now)
	wantRej(t, "task restore of a batch containing a list", rej, err, planner.CodeInvalid)
	_, rej, err = e.listsC.Restore(e.ctx, e.tx, e.ws, l.ID, b, e.now)
	wantRej(t, "list restore of a mixed batch", rej, err, planner.CodeInvalid)

	b2 := uuid.New()
	s1 := e.mkList(e.ws, nil, "S1")
	s2 := e.mkList(e.ws, nil, "S2")
	e.trashDirect(e.lrow(s1), b2)
	e.trashDirect(e.lrow(s2), b2)
	_, rej, err = e.listsC.Restore(e.ctx, e.tx, e.ws, s1.ID, b2, e.now)
	wantRej(t, "two sibling list roots", rej, err, planner.CodeInvalid)

	b3 := uuid.New()
	t1 := e.mkTask(e.ws, m.ID, nil, "t1")
	t2 := e.mkTask(e.ws, m.ID, nil, "t2")
	e.trashDirect(e.trow(t1), b3)
	e.trashDirect(e.trow(t2), b3)
	_, rej, err = e.tasksC.Restore(e.ctx, e.tx, e.ws, t1.ID, b3, e.now)
	wantRej(t, "two task roots", rej, err, planner.CodeInvalid)
}

func TestDeleteRejectsUsedOrMissingBatch(t *testing.T) {
	e := newEnv(t)
	a := e.mkList(e.ws, nil, "A")
	b := e.mkList(e.ws, nil, "B")
	ta := e.mkTask(e.ws, a.ID, nil, "ta")
	tb := e.mkTask(e.ws, b.ID, nil, "tb")
	used := e.del(e.lrow(a)) // trashes A and ta under `used`

	del := func(codec entity.Entity, r entity.Row, batch *uuid.UUID) error {
		next, err := codec.SetTrash(r, &e.now, batch, e.now)
		if err != nil {
			t.Fatal(err)
		}
		_, err = codec.Validate(e.ctx, e.tx, e.ws, r, next, planner.OpDelete, e.now)
		return err
	}
	wantCode(t, "list, used batch", del(e.listsC, e.lrow(b), &used), code(planner.CodeInvalid))
	wantCode(t, "task, used batch", del(e.tasksC, e.trow(tb), &used), code(planner.CodeInvalid))
	wantCode(t, "list, no batch", del(e.listsC, e.lrow(b), nil), code(planner.CodeInvalid))
	wantCode(t, "task, no batch", del(e.tasksC, e.trow(tb), nil), code(planner.CodeInvalid))
	fresh := uuid.New()
	wantCode(t, "list, fresh batch", del(e.listsC, e.lrow(b), &fresh), nil)
	wantCode(t, "task, fresh batch", del(e.tasksC, e.trow(tb), &fresh), nil)
	_ = ta
}

// Restore keeps a list's cover (the trashed rows are re-written whole).
func TestListRestoreKeepsCover(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "covered")
	l.Cover = coverOf("one")
	if err := e.listsC.Write(e.ctx, e.tx, e.lrow(l), planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	e.mkTask(e.ws, l.ID, nil, "t")
	batch := e.del(e.lrow(l))
	rows, rej, err := e.listsC.Restore(e.ctx, e.tx, e.ws, l.ID, batch, e.now.Add(5e3))
	if err != nil || rej != nil {
		t.Fatalf("restore: %v %v", err, rej)
	}
	var got *list.List
	for _, r := range rows {
		if lr, ok := r.(entity.ListRow); ok && lr.List.ID == l.ID {
			got = &lr.List
		}
	}
	if got == nil || got.Cover == nil || *got.Cover != *coverOf("one") {
		t.Fatalf("restored list: %+v", got)
	}
	for _, r := range rows {
		c, _ := entity.Default(entity.Options{}).Get(r.Kind())
		if err := c.Write(e.ctx, e.tx, r, planner.OpUpdate, true); err != nil {
			t.Fatal(err)
		}
	}
	if re := e.reload(e.lrow(l)).(entity.ListRow).List; re.Cover == nil || *re.Cover != *coverOf("one") || re.DeletedAt != nil {
		t.Fatalf("reloaded: %+v", re)
	}
}

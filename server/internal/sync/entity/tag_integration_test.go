//go:build integration

package entity_test

import (
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/tag"
	"todopia/server/internal/planner/tasktag"
	"todopia/server/internal/sync/entity"
)

// mkTag inserts a tag directly and returns it.
func (e *env) mkTag(ws uuid.UUID, name string) tag.Tag {
	e.t.Helper()
	g := tag.Tag{ID: uuid.New(), WorkspaceID: ws, Name: name, SortKey: e.key(), CreatedAt: e.now, UpdatedAt: e.now}
	if err := (entity.TagCodec{}).Write(e.ctx, e.tx, entity.TagRow{Tag: g}, planner.OpCreate, false); err != nil {
		e.t.Fatal(err)
	}
	return g
}

// mkLink inserts the link of a task and a tag directly and returns it.
func (e *env) mkLink(ws, taskID, tagID uuid.UUID) tasktag.TaskTag {
	e.t.Helper()
	l := tasktag.TaskTag{ID: tasktag.LinkID(taskID, tagID), WorkspaceID: ws, TaskID: taskID, TagID: tagID, CreatedAt: e.now, UpdatedAt: e.now}
	if err := (entity.TaskTagCodec{}).Write(e.ctx, e.tx, entity.TaskTagRow{TaskTag: l}, planner.OpCreate, false); err != nil {
		e.t.Fatal(err)
	}
	return l
}

func TestTagLoadValidate(t *testing.T) {
	e := newEnv(t)
	c := entity.TagCodec{}
	g := e.mkTag(e.ws, "work")
	x := e.mkTag(e.ws2, "foreign")
	trashed := e.mkTag(e.ws, "old")
	e.del(entity.TagRow{Tag: trashed})

	if _, ok, err := c.Load(e.ctx, e.tx, e.ws, x.ID); err != nil || ok {
		t.Fatalf("cross-workspace load must be not found: %v %v", err, ok)
	}
	r, ok, err := c.Load(e.ctx, e.tx, e.ws, trashed.ID)
	if err != nil || !ok || r.(entity.TagRow).DeletedAt == nil {
		t.Fatalf("load trashed: %v %v %+v", err, ok, r)
	}
	stored := func(id uuid.UUID) entity.Row {
		r, _, err := c.Load(e.ctx, e.tx, e.ws, id)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	fresh := func(id uuid.UUID) entity.Row {
		return entity.TagRow{Tag: tag.Tag{ID: id, WorkspaceID: e.ws, Name: " new\t", SortKey: "a1"}}
	}
	cases := []struct {
		name       string
		prev, next entity.Row
		op         planner.Op
		want       *planner.Code
	}{
		{"create", nil, fresh(uuid.New()), planner.OpCreate, nil},
		{"create with id of other workspace", nil, fresh(x.ID), planner.OpCreate, code(planner.CodeInvalid)},
		{"create with existing id", nil, fresh(g.ID), planner.OpCreate, code(planner.CodeInvalid)},
		{"rename", stored(g.ID), fresh(g.ID), planner.OpUpdate, nil},
		{"update trashed", stored(trashed.ID), fresh(trashed.ID), planner.OpUpdate, code(planner.CodeDeleted)},
		{"purge trashed", stored(trashed.ID), stored(trashed.ID), planner.OpPurge, nil},
	}
	for _, tc := range cases {
		_, err := c.Validate(e.ctx, e.tx, e.ws, tc.prev, tc.next, tc.op, e.now)
		wantCode(t, tc.name, err, tc.want)
	}

	out, err := c.Validate(e.ctx, e.tx, e.ws, nil, fresh(uuid.New()), planner.OpCreate, e.now)
	if err != nil {
		t.Fatal(err)
	}
	if got := out.(entity.TagRow).Tag; got.Name != "new" || !got.CreatedAt.Equal(e.now) || !got.UpdatedAt.Equal(e.now) {
		t.Fatalf("not normalized/stamped: %+v", got)
	}
}

func TestTagCascadeAndRestore(t *testing.T) {
	e := newEnv(t)
	c := entity.TagCodec{}
	l := e.mkList(e.ws, nil, "l")
	t1, t2 := e.mkTask(e.ws, l.ID, nil, "t1"), e.mkTask(e.ws, l.ID, nil, "t2")
	g := e.mkTag(e.ws, "work")
	e.mkLink(e.ws, t1.ID, g.ID)
	e.mkLink(e.ws, t2.ID, g.ID)
	row := entity.TagRow{Tag: g}

	for _, op := range []planner.Op{planner.OpUpdate, planner.OpDelete} {
		next := row
		if op == planner.OpDelete {
			n, err := c.SetTrash(row, &e.now, ptr(uuid.New()), e.now)
			if err != nil {
				t.Fatal(err)
			}
			next = n.(entity.TagRow)
		}
		if rows, err := c.Cascade(e.ctx, e.tx, e.ws, row, next, op); err != nil || len(rows) != 0 {
			t.Fatalf("%v cascade: %v %v", op, rows, err)
		}
	}
	outs, err := c.Cascade(e.ctx, e.tx, e.ws, row, row, planner.OpPurge)
	rows := rowsOf(t, outs, planner.OpPurge)
	if err != nil || len(rows) != 2 {
		t.Fatalf("purge cascade: %v %v", rows, err)
	}
	for _, r := range rows {
		if r.Kind() != (entity.TaskTagRow{}).Kind() || r.(entity.TaskTagRow).TagID != g.ID {
			t.Fatalf("purge cascade row: %+v", r)
		}
	}

	batch := e.del(row)
	later := e.now.Add(5e3)
	out, rej, err := c.Restore(e.ctx, e.tx, e.ws, g.ID, batch, later)
	if err != nil || rej != nil || len(out) != 3 {
		t.Fatalf("restore: %v %v %v", out, rej, err)
	}
	if r := out[0].(entity.TagRow); r.ID() != g.ID || r.DeletedAt != nil || r.TrashBatchID != nil || !r.UpdatedAt.Equal(later) {
		t.Fatalf("restored tag: %+v", r)
	}
	for _, r := range out[1:] {
		if lk := r.(entity.TaskTagRow); lk.TagID != g.ID || !lk.UpdatedAt.Equal(later) || !lk.CreatedAt.Equal(e.now) {
			t.Fatalf("re-emitted link: %+v", lk)
		}
	}
	_, rej, err = c.Restore(e.ctx, e.tx, e.ws, uuid.New(), batch, later)
	wantRej(t, "restore by another id", rej, err, planner.CodeInvalid)
	_, rej, err = c.Restore(e.ctx, e.tx, e.ws2, g.ID, batch, later)
	wantRej(t, "restore from another workspace", rej, err, planner.CodeNotFound)
}

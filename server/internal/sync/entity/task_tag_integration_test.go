//go:build integration

package entity_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/tasktag"
	"todopia/server/internal/sync/entity"
)

func TestTaskTagValidate(t *testing.T) {
	e := newEnv(t)
	c := entity.TaskTagCodec{}
	l := e.mkList(e.ws, nil, "l")
	t1, t2 := e.mkTask(e.ws, l.ID, nil, "t1"), e.mkTask(e.ws, l.ID, nil, "t2")
	trashedTask := e.mkTask(e.ws, l.ID, nil, "trashed")
	e.trashTask(trashedTask, uuid.New())
	g := e.mkTag(e.ws, "work")
	trashedTag := e.mkTag(e.ws, "old")
	e.del(entity.TagRow{Tag: trashedTag})
	l2 := e.mkList(e.ws2, nil, "l2")
	ft, fg := e.mkTask(e.ws2, l2.ID, nil, "foreign"), e.mkTag(e.ws2, "foreign")
	e.mkLink(e.ws2, ft.ID, fg.ID)
	existing := e.mkLink(e.ws, t1.ID, g.ID)

	link := func(task, tg uuid.UUID) entity.Row {
		return entity.TaskTagRow{TaskTag: tasktag.TaskTag{ID: tasktag.LinkID(task, tg), WorkspaceID: e.ws, TaskID: task, TagID: tg}}
	}
	cases := []struct {
		name string
		next entity.Row
		want *planner.Code
	}{
		{"create", link(t2.ID, g.ID), nil},
		{"create of an existing link in this workspace", link(t1.ID, g.ID), nil},
		{"create of an id in another workspace", link(ft.ID, fg.ID), code(planner.CodeInvalid)},
		{"id mismatch", func() entity.Row { r := link(t2.ID, g.ID).(entity.TaskTagRow); r.TaskTag.ID = uuid.New(); return r }(), code(planner.CodeInvalid)},
		{"missing task", link(uuid.New(), g.ID), code(planner.CodeNotFound)},
		{"missing tag", link(t2.ID, uuid.New()), code(planner.CodeNotFound)},
		{"foreign task", link(ft.ID, g.ID), code(planner.CodeForbidden)},
		{"foreign tag", link(t2.ID, fg.ID), code(planner.CodeForbidden)},
		{"trashed task", link(trashedTask.ID, g.ID), code(planner.CodeDeleted)},
		{"trashed tag", link(t2.ID, trashedTag.ID), code(planner.CodeDeleted)},
	}
	for _, tc := range cases {
		_, err := c.Validate(e.ctx, e.tx, e.ws, nil, tc.next, planner.OpCreate, e.now)
		wantCode(t, tc.name, err, tc.want)
	}

	// An idempotent re-create keeps the stored created_at; updated_at is now.
	later := e.now.Add(time.Minute)
	out, err := c.Validate(e.ctx, e.tx, e.ws, nil, link(t1.ID, g.ID), planner.OpCreate, later)
	if err != nil {
		t.Fatal(err)
	}
	r := out.(entity.TaskTagRow)
	if !r.CreatedAt.Equal(existing.CreatedAt) || !r.UpdatedAt.Equal(later) {
		t.Fatalf("re-create stamps: %+v", r)
	}
	if err := c.Write(e.ctx, e.tx, r, planner.OpCreate, false); err != nil {
		t.Fatalf("upsert of an existing link: %v", err)
	}
	stored, ok, err := c.Load(e.ctx, e.tx, e.ws, existing.ID)
	if err != nil || !ok || !stored.(entity.TaskTagRow).UpdatedAt.Equal(later) {
		t.Fatalf("stored after upsert: %+v %v %v", stored, ok, err)
	}
	if _, ok, _ := c.Load(e.ctx, e.tx, e.ws, tasktag.LinkID(ft.ID, fg.ID)); ok {
		t.Fatal("cross-workspace link loaded")
	}

	cur := stored
	for _, op := range []planner.Op{planner.OpUpdate, planner.OpDelete} {
		_, err := c.Validate(e.ctx, e.tx, e.ws, cur, cur, op, e.now)
		wantCode(t, fmt.Sprintf("op %d", op), err, code(planner.CodeInvalid))
	}
	if _, err := c.Validate(e.ctx, e.tx, e.ws, cur, cur, planner.OpPurge, e.now); err != nil {
		t.Fatalf("purge: %v", err)
	}
	if rows, err := c.Cascade(e.ctx, e.tx, e.ws, cur, cur, planner.OpPurge); err != nil || len(rows) != 0 {
		t.Fatalf("link cascade: %v %v", rows, err)
	}
	_, rej, err := c.Restore(e.ctx, e.tx, e.ws, existing.ID, uuid.New(), e.now)
	wantRej(t, "link restore", rej, err, planner.CodeInvalid)
}

func TestTaskPurgeCascadeAndRestoreLinks(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "l")
	t1 := e.mkTask(e.ws, l.ID, nil, "t1")
	sub := e.mkTask(e.ws, l.ID, &t1.ID, "sub")
	g1, g2 := e.mkTag(e.ws, "a"), e.mkTag(e.ws, "b")
	e.mkLink(e.ws, t1.ID, g1.ID)
	e.mkLink(e.ws, t1.ID, g2.ID)
	e.mkLink(e.ws, sub.ID, g1.ID)

	outs, err := e.tasksC.Cascade(e.ctx, e.tx, e.ws, e.trow(sub), e.trow(sub), planner.OpPurge)
	rows := rowsOf(t, outs, planner.OpPurge)
	if err != nil || len(rows) != 1 || rows[0].ID() != tasktag.LinkID(sub.ID, g1.ID) {
		t.Fatalf("subtask purge cascade: %v %v", rows, err)
	}

	// Restoring a task batch re-emits the links of every restored task, after the tasks.
	batch := e.del(e.trow(t1))
	later := e.now.Add(5e3)
	out, rej, err := e.tasksC.Restore(e.ctx, e.tx, e.ws, t1.ID, batch, later)
	if err != nil || rej != nil || len(out) != 5 {
		t.Fatalf("restore: %v %v %v", out, rej, err)
	}
	for i, r := range out {
		isLink := r.Kind() == (entity.TaskTagRow{}).Kind()
		if isLink != (i >= 2) {
			t.Fatalf("row %d kind %v: links must follow the tasks", i, r.Kind())
		}
		if isLink && !r.(entity.TaskTagRow).UpdatedAt.Equal(later) {
			t.Fatalf("link not stamped: %+v", r)
		}
	}
}

// A stored link of another workspace on this workspace's task or tag is a
// corrupt row: the purge and restore cascades abort with an infrastructure
// error instead of skipping it (skipped, ON DELETE CASCADE would remove it
// without a change; ADR 0007 rule 2).
func TestCorruptLinkAborts(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "l")
	t1 := e.mkTask(e.ws, l.ID, nil, "t1")
	g := e.mkTag(e.ws, "work")
	e.mkLink(e.ws2, t1.ID, g.ID)

	infra := func(name string, err error) {
		t.Helper()
		if _, domain := err.(*planner.Error); err == nil || domain {
			t.Fatalf("%s: want an infrastructure error, got %v", name, err)
		}
	}
	_, err := e.tasksC.Cascade(e.ctx, e.tx, e.ws, e.trow(t1), e.trow(t1), planner.OpPurge)
	infra("task purge cascade", err)
	_, err = entity.TagCodec{}.Cascade(e.ctx, e.tx, e.ws, entity.TagRow{Tag: g}, entity.TagRow{Tag: g}, planner.OpPurge)
	infra("tag purge cascade", err)

	batch := e.del(e.trow(t1))
	_, rej, err := e.tasksC.Restore(e.ctx, e.tx, e.ws, t1.ID, batch, e.now)
	if rej != nil {
		t.Fatalf("task restore: reject %v", rej)
	}
	infra("task restore", err)

	tb := e.del(entity.TagRow{Tag: g})
	_, rej, err = entity.TagCodec{}.Restore(e.ctx, e.tx, e.ws, g.ID, tb, e.now)
	if rej != nil {
		t.Fatalf("tag restore: reject %v", rej)
	}
	infra("tag restore", err)
}

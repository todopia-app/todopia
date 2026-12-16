//go:build integration

package entity_test

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/cover"
	"todopia/server/internal/planner/list"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

func (e *env) validateList(prev *list.List, next list.List, op planner.Op) (entity.Row, error) {
	var p entity.Row
	if prev != nil {
		p = entity.ListRow{List: *prev}
	}
	return e.listsC.Validate(e.ctx, e.tx, e.ws, p, entity.ListRow{List: next}, op, e.now)
}

func TestListLoadFacts(t *testing.T) {
	e := newEnv(t)
	// A > B > C, C trashed; X in another workspace.
	a := e.mkList(e.ws, nil, "A")
	b := e.mkList(e.ws, &a.ID, "B")
	c := e.mkList(e.ws, &b.ID, "C")
	batch := uuid.New()
	e.trashList(c, batch)
	x := e.mkList(e.ws2, nil, "X")

	// Load: trashed included, other workspace hidden.
	r, ok, err := e.listsC.Load(e.ctx, e.tx, e.ws, c.ID)
	if err != nil || !ok || r.(entity.ListRow).DeletedAt == nil || *r.(entity.ListRow).TrashBatchID != batch {
		t.Fatalf("load trashed: %v %v %+v", err, ok, r)
	}
	if _, ok, err = e.listsC.Load(e.ctx, e.tx, e.ws, x.ID); err != nil || ok {
		t.Fatalf("cross-workspace load must be not found: %v %v", err, ok)
	}
	if _, ok, _ = e.listsC.Load(e.ctx, e.tx, e.ws, uuid.New()); ok {
		t.Fatal("missing id found")
	}

	fresh := func(parent *uuid.UUID) list.List {
		return list.List{ID: uuid.New(), WorkspaceID: e.ws, ParentID: parent, Name: "N", SortKey: "a1", Kind: list.KindCustom}
	}
	cases := []struct {
		name string
		l    list.List
		op   planner.Op
		prev *list.List
		want *planner.Code
	}{
		{"create under live parent", fresh(&b.ID), planner.OpCreate, nil, nil},
		{"create under trashed parent", fresh(&c.ID), planner.OpCreate, nil, code(planner.CodeDeleted)},
		{"create under missing parent", fresh(ptr(uuid.New())), planner.OpCreate, nil, code(planner.CodeNotFound)},
		{"create under other-workspace parent", fresh(&x.ID), planner.OpCreate, nil, code(planner.CodeForbidden)},
		{"create with id of other workspace", func() list.List { l := fresh(nil); l.ID = x.ID; return l }(), planner.OpCreate, nil, code(planner.CodeInvalid)},
		{"create with existing id", func() list.List { l := fresh(nil); l.ID = a.ID; return l }(), planner.OpCreate, nil, code(planner.CodeInvalid)},
		{"move A under its descendant B", func() list.List { l := a; l.ParentID = &b.ID; return l }(), planner.OpUpdate, &a, code(planner.CodeCycle)},
		{"move A under itself", func() list.List { l := a; l.ParentID = &a.ID; return l }(), planner.OpUpdate, &a, code(planner.CodeCycle)},
		{"rename B", func() list.List { l := b; l.Name = "B2"; return l }(), planner.OpUpdate, &b, nil},
		{"update trashed C", func() list.List { l := c; l.Name = "C2"; return l }(), planner.OpUpdate, &c, code(planner.CodeDeleted)},
		{"purge A with children", a, planner.OpPurge, &a, code(planner.CodeHasChildren)},
		{"purge C (trashed, no children)", c, planner.OpPurge, &c, nil},
		{"purge B (has trashed child)", b, planner.OpPurge, &b, code(planner.CodeHasChildren)},
	}
	for _, tc := range cases {
		prev := tc.prev
		if prev != nil { // use the stored row as prev, like the engine does
			s, _, _ := e.listsC.Load(e.ctx, e.tx, e.ws, prev.ID)
			p := s.(entity.ListRow).List
			prev = &p
		}
		_, err := e.validateList(prev, tc.l, tc.op)
		wantCode(t, tc.name, err, tc.want)
	}

	// Validate stamps timestamps and returns the final row.
	out, err := e.validateList(nil, fresh(&b.ID), planner.OpCreate)
	if err != nil {
		t.Fatal(err)
	}
	if got := out.(entity.ListRow).List; !got.CreatedAt.Equal(e.now) || !got.UpdatedAt.Equal(e.now) {
		t.Fatalf("timestamps not stamped: %+v", got)
	}
}

func ptr[T any](v T) *T { return &v }

func TestListDepthAndSubtreeHeight(t *testing.T) {
	e := newEnv(t)
	// chain of 8 lists: L1 > ... > L8
	var chain []list.List
	var parent *uuid.UUID
	for i := 0; i < 8; i++ {
		l := e.mkList(e.ws, parent, "L")
		chain = append(chain, l)
		parent = &l.ID
	}
	// loose subtree X > Y > Z (height 3)
	x := e.mkList(e.ws, nil, "X")
	y := e.mkList(e.ws, &x.ID, "Y")
	z := e.mkList(e.ws, &y.ID, "Z")
	// and a trashed sub-branch under Z that must not count
	w := e.mkList(e.ws, &z.ID, "W")
	e.trashList(w, uuid.New())

	move := func(l list.List, to uuid.UUID) error {
		s, _, _ := e.listsC.Load(e.ctx, e.tx, e.ws, l.ID)
		prev := s.(entity.ListRow).List
		next := prev
		next.ParentID = &to
		_, err := e.validateList(&prev, next, planner.OpUpdate)
		return err
	}
	// X (height 3) under L7 (ancestor chain 7) -> 10, ok; under L8 -> 11
	wantCode(t, "height 3 under chain 7", move(x, chain[6].ID), nil)
	wantCode(t, "height 3 under chain 8", move(x, chain[7].ID), code(planner.CodeDepthExceeded))
	// leaf Z-level: Y (height 2 live) under L8 -> 8+2 = 10 ok
	wantCode(t, "height 2 under chain 8", move(y, chain[7].ID), nil)
	// create under L8: 8+1 = 9 ok
	_, err := e.validateList(nil, list.List{ID: uuid.New(), WorkspaceID: e.ws, ParentID: &chain[7].ID, Name: "n", SortKey: "a1", Kind: list.KindCustom}, planner.OpCreate)
	wantCode(t, "create leaf under chain 8", err, nil)
}

func TestListDeleteCascade(t *testing.T) {
	e := newEnv(t)
	root := e.mkList(e.ws, nil, "root")
	s1 := e.mkList(e.ws, &root.ID, "s1")
	s2 := e.mkList(e.ws, &s1.ID, "s2")
	old := e.mkList(e.ws, &root.ID, "already trashed")
	oldBatch := uuid.New()
	e.trashList(old, oldBatch)
	other := e.mkList(e.ws, nil, "unrelated")
	t1 := e.mkTask(e.ws, root.ID, nil, "t1")
	t2 := e.mkTask(e.ws, s1.ID, nil, "t2")
	t3 := e.mkTask(e.ws, s2.ID, nil, "t3")
	t3sub := e.mkTask(e.ws, s2.ID, &t3.ID, "t3 sub")
	_ = e.mkTask(e.ws, other.ID, nil, "elsewhere")
	trashedTask := e.mkTask(e.ws, s1.ID, nil, "old task")
	e.trashTask(trashedTask, uuid.New())

	batch := uuid.New()
	prev := entity.ListRow{List: root}
	next, err := e.listsC.SetTrash(prev, &e.now, &batch, e.now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.listsC.Validate(e.ctx, e.tx, e.ws, prev, next, planner.OpDelete, e.now); err != nil {
		t.Fatal(err)
	}
	outs, err := e.listsC.Cascade(e.ctx, e.tx, e.ws, prev, next, planner.OpDelete)
	if err != nil {
		t.Fatal(err)
	}
	rows := rowsOf(t, outs, planner.OpDelete)
	gotLists, gotTasks := map[uuid.UUID]bool{}, map[uuid.UUID]bool{}
	for _, r := range rows {
		var del *time.Time
		var tb *uuid.UUID
		switch r.Kind() {
		case pb.EntityKind_ENTITY_KIND_LIST:
			gotLists[r.ID()] = true
			del, tb = r.(entity.ListRow).DeletedAt, r.(entity.ListRow).TrashBatchID
		case pb.EntityKind_ENTITY_KIND_TASK:
			gotTasks[r.ID()] = true
			del, tb = r.(entity.TaskRow).DeletedAt, r.(entity.TaskRow).TrashBatchID
		}
		if del == nil || !del.Equal(e.now) || tb == nil || *tb != batch {
			t.Fatalf("row %s not trashed with the root's batch", r.ID())
		}
	}
	if len(rows) != 2+4 || !gotLists[s1.ID] || !gotLists[s2.ID] || gotLists[old.ID] ||
		!gotTasks[t1.ID] || !gotTasks[t2.ID] || !gotTasks[t3.ID] || !gotTasks[t3sub.ID] || gotTasks[trashedTask.ID] {
		t.Fatalf("unexpected cascade: lists=%v tasks=%v", gotLists, gotTasks)
	}

	// The rows are ready to Write and persist, routed by row.Kind().
	if err := e.listsC.Write(e.ctx, e.tx, next, planner.OpDelete, true); err != nil {
		t.Fatal(err)
	}
	reg := entity.Default(entity.Options{})
	for _, r := range rows {
		codec, ok := reg.Get(r.Kind())
		if !ok {
			t.Fatalf("no codec for %v", r.Kind())
		}
		if err := codec.Write(e.ctx, e.tx, r, planner.OpUpdate, true); err != nil {
			t.Fatal(err)
		}
	}
	// The batch now restores in full: 3 lists + 4 tasks, parent first.
	restored, rej, err := e.listsC.Restore(e.ctx, e.tx, e.ws, root.ID, batch, e.now)
	if err != nil || rej != nil || len(restored) != 7 {
		t.Fatalf("restore: %v %v %d", err, rej, len(restored))
	}
	// the old batch is untouched
	if _, rej, _ := e.listsC.Restore(e.ctx, e.tx, e.ws, old.ID, oldBatch, e.now); rej == nil || rej.Code != planner.CodeDeleted {
		t.Fatalf("old batch under a trashed parent must be DELETED, got %v", rej)
	}

	// non-delete ops cascade nothing
	if r, err := e.listsC.Cascade(e.ctx, e.tx, e.ws, prev, prev, planner.OpUpdate); err != nil || r != nil {
		t.Fatalf("update cascade: %v %v", r, err)
	}
}

func TestListWriteLoadEncode(t *testing.T) {
	e := newEnv(t)
	parent := e.mkList(e.ws, nil, "P")
	l := list.List{ID: uuid.New(), WorkspaceID: e.ws, ParentID: &parent.ID, Name: "Name", Color: "green", Emoji: "x",
		SortKey: "a5", Kind: list.KindCustom, CreatedAt: e.now, UpdatedAt: e.now}
	if err := e.listsC.Write(e.ctx, e.tx, entity.ListRow{List: l}, planner.OpCreate, false); err != nil {
		t.Fatal(err)
	}
	l.Name, l.UpdatedAt = "Renamed", e.now.Add(time.Microsecond)
	if err := e.listsC.Write(e.ctx, e.tx, entity.ListRow{List: l}, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	r, ok, err := e.listsC.Load(e.ctx, e.tx, e.ws, l.ID)
	if err != nil || !ok {
		t.Fatal(err, ok)
	}
	got := r.(entity.ListRow).List
	if got.Name != "Renamed" || got.Color != "green" || *got.ParentID != parent.ID || !got.CreatedAt.Equal(e.now) || !got.UpdatedAt.Equal(e.now.Add(time.Microsecond)) {
		t.Fatalf("loaded %+v", got)
	}
	b1, err := e.listsC.Encode(r)
	if err != nil || len(b1) == 0 {
		t.Fatal(err)
	}
	b2, _ := e.listsC.Encode(r)
	if string(b1) != string(b2) {
		t.Fatal("encode not deterministic")
	}
	if err := e.listsC.Write(e.ctx, e.tx, r, planner.OpPurge, true); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := e.listsC.Load(e.ctx, e.tx, e.ws, l.ID); ok {
		t.Fatal("purged list still loads")
	}
	// a row without timestamps is refused
	if err := e.listsC.Write(e.ctx, e.tx, entity.ListRow{List: list.List{ID: uuid.New(), WorkspaceID: e.ws}}, planner.OpCreate, false); err == nil {
		t.Fatal("write without timestamps must fail")
	}
}

// The list cover column (list covers spec 4.1): written as canonical protojson like a task's, read back equal,
// replaced and cleared as a whole; a NONE cover is a task's and is refused; the bootstrap carries it.
func TestListCoverRoundTrip(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "L")
	load := func() list.List {
		t.Helper()
		r, ok, err := e.listsC.Load(e.ctx, e.tx, e.ws, l.ID)
		if err != nil || !ok {
			t.Fatal(err, ok)
		}
		return r.(entity.ListRow).List
	}
	if load().Cover != nil {
		t.Fatal("a new list has no cover")
	}
	set := func(c *cover.Cover) {
		t.Helper()
		l.Cover, l.UpdatedAt = c, l.UpdatedAt.Add(time.Microsecond)
		if err := e.listsC.Write(e.ctx, e.tx, entity.ListRow{List: l}, planner.OpUpdate, true); err != nil {
			t.Fatal(err)
		}
	}
	// a list CREATEd with a cover (InsertList's cover parameter)
	created := list.List{ID: uuid.New(), WorkspaceID: e.ws, Name: "C", SortKey: e.key(), Kind: list.KindCustom,
		CreatedAt: e.now, UpdatedAt: e.now, Cover: coverOf("created")}
	if err := e.listsC.Write(e.ctx, e.tx, entity.ListRow{List: created}, planner.OpCreate, false); err != nil {
		t.Fatal(err)
	}
	if r, ok, err := e.listsC.Load(e.ctx, e.tx, e.ws, created.ID); err != nil || !ok || r.(entity.ListRow).Cover == nil || *r.(entity.ListRow).Cover != *coverOf("created") {
		t.Fatalf("created with a cover: %v %v %+v", err, ok, r)
	}
	set(coverOf("one"))
	if got := load().Cover; got == nil || *got != *coverOf("one") {
		t.Fatalf("set: %+v", got)
	}
	var raw *string
	if err := e.tx.QueryRow(e.ctx, `SELECT cover::text FROM list WHERE id = $1`, l.ID).Scan(&raw); err != nil || raw == nil {
		t.Fatal(err, raw)
	}
	if *raw != `{"ref": "https://images.unsplash.com/photo-one?ixid=abc&ixlib=rb-4.0.3", "color": "#c98a5a", "source": "COVER_SOURCE_UNSPLASH", "focus_x": 50, "focus_y": 40, "photo_id": "one", "author_name": "Ana María", "author_username": "ana_m"}` {
		t.Fatalf("stored text %s", *raw)
	}
	set(coverOf("two"))
	if got := load().Cover; got == nil || *got != *coverOf("two") {
		t.Fatalf("replace: %+v", got)
	}
	// the bootstrap's direct conversion carries it, equal to the domain path
	row, err := e.queries.GetList(e.ctx, pgUUID(l.ID))
	if err != nil {
		t.Fatal(err)
	}
	m, err := entity.ListToPB(row)
	if err != nil {
		t.Fatal(err)
	}
	if want := entity.ToPBList(load()); !proto.Equal(m, want) || m.Cover == nil || m.Cover.PhotoId != "two" {
		t.Fatalf("bootstrap: %v\n domain %v", m, want)
	}
	set(nil)
	if load().Cover != nil {
		t.Fatal("clear")
	}
	// NONE is a task's: a list refuses it
	none := l
	none.Cover = &cover.Cover{Source: cover.None}
	if _, err := e.validateList(&l, none, planner.OpUpdate); err == nil {
		t.Fatal("a NONE list cover must be rejected")
	} else {
		wantInvalid(t, err, "")
	}
	// a stored cover that does not decode is an infrastructure error, not a silent none
	if _, err := e.tx.Exec(e.ctx, `UPDATE list SET cover = '{"source":"COVER_SOURCE_UNSPLASH","extra":1}' WHERE id = $1`, l.ID); err != nil {
		t.Fatal(err)
	}
	if _, _, err := e.listsC.Load(e.ctx, e.tx, e.ws, l.ID); err == nil {
		t.Fatal("a corrupt stored cover must fail the load")
	}
}

// A list's goal (ADR 0075): merged from a goal_id mask, checked as a task's link (create keeps a trashed goal and drops
// a missing one; an update refuses missing, trashed and foreign goals; clearing is free), written, loaded and carried by
// both proto conversions.
func TestListGoalLink(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "Launch")
	g := e.mkGoal(e.ws, "todopia")
	foreign := e.mkGoal(e.ws2, "foreign")
	trashed := e.mkGoal(e.ws, "old")
	e.del(entity.GoalRow{Goal: trashed})

	load := func(id uuid.UUID) list.List {
		t.Helper()
		r, ok, err := e.listsC.Load(e.ctx, e.tx, e.ws, id)
		if err != nil || !ok {
			t.Fatal(err, ok)
		}
		return r.(entity.ListRow).List
	}
	update := func(goalID string) (list.List, error) {
		t.Helper()
		cur := load(l.ID)
		m, err := e.listsC.Merge(entity.ListRow{List: cur}, &pb.List{GoalId: goalID}, []string{"goal_id"}, e.ws, l.ID)
		if err != nil {
			return list.List{}, err
		}
		v, err := e.validateList(&cur, m.(entity.ListRow).List, planner.OpUpdate)
		if err != nil {
			return list.List{}, err
		}
		if err := e.listsC.Write(e.ctx, e.tx, v, planner.OpUpdate, true); err != nil {
			t.Fatal(err)
		}
		return load(l.ID), nil
	}

	got, err := update(g.ID.String())
	if err != nil || got.GoalID == nil || *got.GoalID != g.ID {
		t.Fatalf("link: %v %+v", err, got.GoalID)
	}
	row, err := e.queries.GetList(e.ctx, pgUUID(l.ID))
	if err != nil {
		t.Fatal(err)
	}
	m, err := entity.ListToPB(row)
	if err != nil || m.GoalId != g.ID.String() || !proto.Equal(m, entity.ToPBList(got)) {
		t.Fatalf("bootstrap: %v %v", err, m)
	}
	back, err := entity.FromPBList(m)
	if err != nil || back.GoalID == nil || *back.GoalID != g.ID {
		t.Fatalf("from pb: %v %+v", err, back.GoalID)
	}
	for _, bad := range []uuid.UUID{foreign.ID, trashed.ID, uuid.New()} {
		if _, err := update(bad.String()); err == nil {
			t.Fatalf("update to %s accepted", bad)
		}
	}
	if got, err := update(""); err != nil || got.GoalID != nil {
		t.Fatalf("clear: %v %+v", err, got.GoalID)
	}

	create := func(goalID uuid.UUID) (entity.Row, error) {
		n := list.List{ID: uuid.New(), WorkspaceID: e.ws, Name: "New", SortKey: e.key(), Kind: list.KindCustom, GoalID: &goalID}
		return e.validateList(nil, n, planner.OpCreate)
	}
	if r, err := create(trashed.ID); err != nil || r.(entity.ListRow).GoalID == nil || *r.(entity.ListRow).GoalID != trashed.ID {
		t.Fatalf("create keeps a trashed goal: %v %+v", err, r)
	}
	if r, err := create(uuid.New()); err != nil || r.(entity.ListRow).GoalID != nil {
		t.Fatalf("create drops a missing goal: %v %+v", err, r)
	}
	if _, err := create(foreign.ID); err == nil {
		t.Fatal("create with a foreign goal accepted")
	}
}

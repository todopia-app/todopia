//go:build integration

package engine_test

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner/tasktag"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

const (
	kindList = pb.EntityKind_ENTITY_KIND_LIST
	kindTask = pb.EntityKind_ENTITY_KIND_TASK
	kindTag  = pb.EntityKind_ENTITY_KIND_TAG
	kindLink = pb.EntityKind_ENTITY_KIND_TASK_TAG
)

func newTagMut(id uuid.UUID, name, key string) *pb.Mutation {
	return &pb.Mutation{
		ClientMutId: uuid.NewString(), Entity: kindTag, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask:  mask("name", "color", "sort_key"),
		Patch: &pb.Mutation_Tag{Tag: &pb.Tag{Name: name, Color: "blue", SortKey: key}},
	}
}

func newLinkMut(taskID, tagID uuid.UUID) *pb.Mutation {
	return &pb.Mutation{
		ClientMutId: uuid.NewString(), Entity: kindLink, Id: tasktag.LinkID(taskID, tagID).String(), Op: pb.Op_OP_CREATE,
		Mask:  mask("task_id", "tag_id"),
		Patch: &pb.Mutation_TaskTag{TaskTag: &pb.TaskTag{TaskId: taskID.String(), TagId: tagID.String()}},
	}
}

func purgeMut(kind pb.EntityKind, id uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kind, Id: id.String(), Op: pb.Op_OP_PURGE}
}

func (e *env) linkCount(where string, arg uuid.UUID) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM task_tag WHERE `+where+` = $1`, arg).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

// wantChanges asserts the changes after since: their kinds and entity ids in
// order, every one with op and the mutation's client_mut_id, a NULL row for
// PURGE and consecutive sync_ids.
func (e *env) wantChanges(since uint64, op pb.Op, cmid string, want ...any) []*pb.Change {
	e.t.Helper()
	ch := e.changes(since)
	if len(ch) != len(want)/2 {
		e.t.Fatalf("want %d changes, got %d: %v", len(want)/2, len(ch), ch)
	}
	for i, c := range ch {
		kind, id := want[2*i].(pb.EntityKind), want[2*i+1].(uuid.UUID)
		if c.Entity != kind || c.EntityId != id.String() || c.Op != op || c.ClientMutId != cmid || c.SyncId != since+uint64(i)+1 {
			e.t.Fatalf("change %d: want %v %s op %v, got %v", i, kind, id, op, c)
		}
		if (op == pb.Op_OP_PURGE) != (c.Row == nil) {
			e.t.Fatalf("change %d: row presence wrong for op %v: %v", i, op, c)
		}
	}
	return ch
}

// idOrder returns a and b in the order the link queries return them (by id).
func idOrder(a, b uuid.UUID) (uuid.UUID, uuid.UUID) {
	if b.String() < a.String() {
		return b, a
	}
	return a, b
}

// seedTagged creates a list, two tasks in it and two tags.
func (e *env) seedTagged() (l, t1, t2, g1, g2 uuid.UUID) {
	e.t.Helper()
	l, t1, t2, g1, g2 = uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	for _, r := range e.apply(newListMut(l, "l", "a2"), newTaskMut(t1, l, "t1", "a2"), newTaskMut(t2, l, "t2", "a3"),
		newTagMut(g1, "work", "a2"), newTagMut(g2, "home", "a3")) {
		ackID(e.t, r)
	}
	return l, t1, t2, g1, g2
}

func TestTaskTagCreateIdempotent(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, t1, t2, g1, _ := e.seedTagged()
	link := tasktag.LinkID(t1, g1)

	m1 := newLinkMut(t1, g1)
	s1 := ackID(t, e.apply(m1)[0])
	first := e.wantChanges(s1-1, pb.Op_OP_CREATE, m1.ClientMutId, kindLink, link)[0].GetTaskTag()
	if first.GetTaskId() != t1.String() || first.GetTagId() != g1.String() || first.GetWorkspaceId() != e.ws.String() {
		t.Fatalf("link row: %v", first)
	}

	// Another client adds the same pair later: acked, one row, full row with the original created_at.
	later := e.clk.now().Add(time.Minute)
	e.clk.set(later)
	m2 := newLinkMut(t1, g1)
	s2 := ackID(t, e.apply(m2)[0])
	again := e.wantChanges(s2-1, pb.Op_OP_CREATE, m2.ClientMutId, kindLink, link)[0].GetTaskTag()
	if !again.GetCreatedAt().AsTime().Equal(first.GetCreatedAt().AsTime()) || !again.GetUpdatedAt().AsTime().Equal(later) {
		t.Fatalf("re-create row: created %v updated %v (first created %v)", again.GetCreatedAt().AsTime(), again.GetUpdatedAt().AsTime(), first.GetCreatedAt().AsTime())
	}
	if n := e.linkCount("task_id", t1); n != 1 {
		t.Fatalf("rows for t1: %d", n)
	}
	stored, err := e.qs.GetTaskTag(e.ctx, pgu(link))
	if err != nil || !stored.UpdatedAt.Time.Equal(later) || !stored.CreatedAt.Time.Equal(first.GetCreatedAt().AsTime()) {
		t.Fatalf("stored link: %+v %v", stored, err)
	}

	// Both in one push: the second is a CREATE carrying the full row with the first's created_at.
	a, b := newLinkMut(t2, g1), newLinkMut(t2, g1)
	res := e.apply(a, b)
	sa, sb := ackID(t, res[0]), ackID(t, res[1])
	if sb != sa+1 {
		t.Fatalf("acks %d %d", sa, sb)
	}
	pair := tasktag.LinkID(t2, g1)
	ch := e.changes(sa - 1)
	if len(ch) != 2 {
		t.Fatalf("in-push changes: %v", ch)
	}
	for i, m := range []*pb.Mutation{a, b} {
		if c := ch[i]; c.Entity != kindLink || c.EntityId != pair.String() || c.Op != pb.Op_OP_CREATE || c.ClientMutId != m.ClientMutId {
			t.Fatalf("in-push change %d: %v", i, c)
		}
	}
	ra, rb := ch[0].GetTaskTag(), ch[1].GetTaskTag()
	if !proto.Equal(ra, rb) || ra.GetTaskId() != t2.String() || ra.GetTagId() != g1.String() || ra.GetCreatedAt() == nil {
		t.Fatalf("in-push re-create row: first %v, second %v", ra, rb)
	}
	if n := e.linkCount("task_id", t2); n != 1 {
		t.Fatalf("rows for t2: %d", n)
	}
}

func TestTaskTagCreateRules(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, t1, t2, g1, g2 := e.seedTagged()

	// Another workspace with its own task, tag and link.
	other := newUser(t, e.qs)
	ws2, err := e.eng.CreatePersonalWorkspace(e.ctx, other)
	if err != nil {
		t.Fatal(err)
	}
	l2, ft, fg := uuid.New(), uuid.New(), uuid.New()
	res, err := e.eng.Apply(e.ctx, ws2, other, []*pb.Mutation{newListMut(l2, "l", "a2"), newTaskMut(ft, l2, "f", "a2"),
		newTagMut(fg, "x", "a2"), newLinkMut(ft, fg)})
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range res {
		ackID(t, r)
	}

	bad := newLinkMut(t1, g1)
	bad.Id = uuid.NewString()
	wantReject(t, e.apply(bad)[0], pb.RejectCode_REJECT_CODE_INVALID)

	wantReject(t, e.apply(newLinkMut(uuid.New(), g1))[0], pb.RejectCode_REJECT_CODE_NOT_FOUND)
	wantReject(t, e.apply(newLinkMut(t1, uuid.New()))[0], pb.RejectCode_REJECT_CODE_NOT_FOUND)
	wantReject(t, e.apply(newLinkMut(ft, g1))[0], pb.RejectCode_REJECT_CODE_FORBIDDEN)
	wantReject(t, e.apply(newLinkMut(t1, fg))[0], pb.RejectCode_REJECT_CODE_FORBIDDEN)
	// The id of a link in another workspace never reaches the primary key.
	wantReject(t, e.apply(newLinkMut(ft, fg))[0], pb.RejectCode_REJECT_CODE_INVALID)

	ackID(t, e.apply(delMut(kindTask, t2, uuid.New()))[0])
	wantReject(t, e.apply(newLinkMut(t2, g1))[0], pb.RejectCode_REJECT_CODE_DELETED)
	ackID(t, e.apply(delMut(kindTag, g2, uuid.New()))[0])
	wantReject(t, e.apply(newLinkMut(t1, g2))[0], pb.RejectCode_REJECT_CODE_DELETED)

	// Mask: task_id and tag_id only, on create only.
	for _, paths := range [][]string{{"task_id", "tag_id", "workspace_id"}, {"task_id", "tag_id", "created_at"},
		{"task_id", "tag_id", "updated_at"}, {"task_id", "tag_id", "id"}, {"task_id", "tag_id", "name"}, {"task_id"}} {
		m := newLinkMut(t1, g1)
		m.Mask = mask(paths...)
		wantReject(t, e.apply(m)[0], pb.RejectCode_REJECT_CODE_INVALID)
	}
	if n := e.linkCount("task_id", t1); n != 0 {
		t.Fatalf("rejected creates wrote %d links", n)
	}

	link := tasktag.LinkID(t1, g1)
	ackID(t, e.apply(newLinkMut(t1, g1))[0])
	upd := newLinkMut(t1, g1)
	upd.Op = pb.Op_OP_UPDATE
	wantReject(t, e.apply(upd)[0], pb.RejectCode_REJECT_CODE_INVALID)
	upd.ClientMutId, upd.Mask, upd.Patch = uuid.NewString(), nil, nil
	wantReject(t, e.apply(upd)[0], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, e.apply(delMut(kindLink, link, uuid.New()))[0], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, e.apply(restoreMut(kindLink, link, uuid.New()))[0], pb.RejectCode_REJECT_CODE_INVALID)
	if n := e.linkCount("task_id", t1); n != 1 {
		t.Fatalf("links after rejected update/delete: %d", n)
	}
}

func TestPurgeCascadesLinks(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	l, t1, t2, g1, g2 := e.seedTagged()
	for _, r := range e.apply(newLinkMut(t1, g1), newLinkMut(t1, g2), newLinkMut(t2, g1)) {
		ackID(t, r)
	}

	// A task: its links first, then the task, all PURGE with a NULL row.
	pm := purgeMut(kindTask, t1)
	s := ackID(t, e.apply(pm)[0])
	a, b := idOrder(tasktag.LinkID(t1, g1), tasktag.LinkID(t1, g2))
	e.wantChanges(s-3, pb.Op_OP_PURGE, pm.ClientMutId, kindLink, a, kindLink, b, kindTask, t1)
	if n := e.linkCount("task_id", t1); n != 0 {
		t.Fatalf("links of t1 left: %d", n)
	}
	if _, err := e.qs.GetTask(e.ctx, pgu(t1)); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("task still there: %v", err)
	}

	// A tag: same.
	t3 := uuid.New()
	ackID(t, e.apply(newTaskMut(t3, l, "t3", "a4"))[0])
	ackID(t, e.apply(newLinkMut(t3, g1))[0])
	pg := purgeMut(kindTag, g1)
	s = ackID(t, e.apply(pg)[0])
	a, b = idOrder(tasktag.LinkID(t2, g1), tasktag.LinkID(t3, g1))
	e.wantChanges(s-3, pb.Op_OP_PURGE, pg.ClientMutId, kindLink, a, kindLink, b, kindTag, g1)
	if n := e.linkCount("tag_id", g1); n != 0 {
		t.Fatalf("links of g1 left: %d", n)
	}
	if _, err := e.qs.GetTag(e.ctx, pgu(g1)); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("tag still there: %v", err)
	}

	// A link on its own.
	ackID(t, e.apply(newLinkMut(t2, g2))[0])
	pl := purgeMut(kindLink, tasktag.LinkID(t2, g2))
	s = ackID(t, e.apply(pl)[0])
	e.wantChanges(s-1, pb.Op_OP_PURGE, pl.ClientMutId, kindLink, tasktag.LinkID(t2, g2))

	// A task with a subtask is still HAS_CHILDREN; nothing is written.
	parent, child := uuid.New(), uuid.New()
	sub := newTaskMut(child, l, "child", "a2")
	sub.Mask.Paths = append(sub.Mask.Paths, "parent_task_id")
	sub.GetTask().ParentTaskId = parent.String()
	for _, r := range e.apply(newTaskMut(parent, l, "parent", "a5"), sub, newLinkMut(parent, g2)) {
		ackID(t, r)
	}
	before := e.changes(0)
	wantReject(t, e.apply(purgeMut(kindTask, parent))[0], pb.RejectCode_REJECT_CODE_HAS_CHILDREN)
	if after := e.changes(0); len(after) != len(before) || e.linkCount("task_id", parent) != 1 {
		t.Fatalf("rejected purge wrote: %d -> %d changes", len(before), len(after))
	}
}

func TestRestoreReemitsLinks(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	l, t1, t2, g1, g2 := e.seedTagged()
	for _, r := range e.apply(newLinkMut(t1, g1), newLinkMut(t2, g1), newLinkMut(t2, g2)) {
		ackID(t, r)
	}
	tick := func() time.Time { n := e.clk.now().Add(time.Minute); e.clk.set(n); return n }
	wantLinkRows := func(ch []*pb.Change, from int, at time.Time) {
		t.Helper()
		for _, c := range ch[from:] {
			if !c.GetTaskTag().GetUpdatedAt().AsTime().Equal(at) {
				t.Fatalf("re-emitted link not stamped %v: %v", at, c)
			}
		}
	}

	// A task batch: trashing leaves the link alone; restore re-emits it.
	b := uuid.New()
	dm := delMut(kindTask, t1, b)
	s := ackID(t, e.apply(dm)[0])
	e.wantChanges(s-1, pb.Op_OP_DELETE, dm.ClientMutId, kindTask, t1)
	if e.linkCount("task_id", t1) != 1 {
		t.Fatal("trashing a task removed its link")
	}
	at := tick()
	rm := restoreMut(kindTask, t1, b)
	s = ackID(t, e.apply(rm)[0])
	wantLinkRows(e.wantChanges(s-2, pb.Op_OP_RESTORE, rm.ClientMutId, kindTask, t1, kindLink, tasktag.LinkID(t1, g1)), 1, at)

	// A list batch: its tasks' links.
	b = uuid.New()
	dm = delMut(kindList, l, b)
	before := s // the task restore's ack is the head
	s = ackID(t, e.apply(dm)[0])
	t1o, t2o := idOrder(t1, t2)
	e.wantChanges(before, pb.Op_OP_DELETE, dm.ClientMutId, kindList, l, kindTask, t1o, kindTask, t2o) // no links
	if s != before+3 {
		t.Fatalf("list delete ack %d, want %d", s, before+3)
	}
	at = tick()
	rm = restoreMut(kindList, l, b)
	s = ackID(t, e.apply(rm)[0])
	ch := e.changes(s - 6)
	if len(ch) != 6 || ch[0].Entity != kindList || ch[1].Entity != kindTask || ch[2].Entity != kindTask {
		t.Fatalf("list restore changes: %v", ch)
	}
	links := map[string]bool{}
	for _, c := range ch[3:] {
		if c.Entity != kindLink || c.Op != pb.Op_OP_RESTORE || c.ClientMutId != rm.ClientMutId {
			t.Fatalf("list restore link change: %v", c)
		}
		links[c.EntityId] = true
	}
	if !links[tasktag.LinkID(t1, g1).String()] || !links[tasktag.LinkID(t2, g1).String()] || !links[tasktag.LinkID(t2, g2).String()] {
		t.Fatalf("list restore links: %v", links)
	}
	wantLinkRows(ch, 3, at)

	// A tag batch: the tag's links.
	b = uuid.New()
	dm = delMut(kindTag, g1, b)
	s = ackID(t, e.apply(dm)[0])
	e.wantChanges(s-1, pb.Op_OP_DELETE, dm.ClientMutId, kindTag, g1)
	if e.linkCount("tag_id", g1) != 2 {
		t.Fatal("trashing a tag removed its links")
	}
	at = tick()
	rm = restoreMut(kindTag, g1, b)
	s = ackID(t, e.apply(rm)[0])
	l1, l2 := idOrder(tasktag.LinkID(t1, g1), tasktag.LinkID(t2, g1))
	ch = e.wantChanges(s-3, pb.Op_OP_RESTORE, rm.ClientMutId, kindTag, g1, kindLink, l1, kindLink, l2)
	wantLinkRows(ch, 1, at)
	if g := ch[0].GetTag(); g.GetDeletedAt() != nil || g.GetTrashBatchId() != "" || g.GetName() != "work" {
		t.Fatalf("restored tag: %v", g)
	}
}

func TestTagDeleteRestore(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	l, t1, _, g1, g2 := e.seedTagged()

	// Update and mask rules.
	upd := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindTag, Id: g1.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask("name", "color"), Patch: &pb.Mutation_Tag{Tag: &pb.Tag{Name: "  deep-work ", Color: "green"}}}
	s := ackID(t, e.apply(upd)[0])
	if g := e.changes(s - 1)[0].GetTag(); g.GetName() != "deep-work" || g.GetColor() != "green" || g.GetSortKey() != "a2" {
		t.Fatalf("updated tag: %v", g)
	}
	for _, p := range []string{"workspace_id", "deleted_at", "trash_batch_id", "created_at", "id", "emoji"} {
		m := newTagMut(uuid.New(), "x", "a5")
		m.Mask.Paths = append(m.Mask.Paths, p)
		wantReject(t, e.apply(m)[0], pb.RejectCode_REJECT_CODE_INVALID)
	}
	wantReject(t, e.apply(newTagMut(uuid.New(), "two words", "a5"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, e.apply(newTagMut(g2, "dup-id", "a5"))[0], pb.RejectCode_REJECT_CODE_INVALID)

	// DELETE needs a fresh batch, shared with no list, task or tag.
	nob := delMut(kindTag, g1, uuid.New())
	nob.TrashBatchId = ""
	wantReject(t, e.apply(nob)[0], pb.RejectCode_REJECT_CODE_INVALID)
	used := uuid.New()
	ackID(t, e.apply(delMut(kindTask, t1, used))[0])
	wantReject(t, e.apply(delMut(kindTag, g1, used))[0], pb.RejectCode_REJECT_CODE_INVALID)
	tb := uuid.New()
	ackID(t, e.apply(delMut(kindTag, g1, tb))[0])
	wantReject(t, e.apply(delMut(kindList, l, tb))[0], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, e.apply(delMut(kindTag, g2, tb))[0], pb.RejectCode_REJECT_CODE_INVALID)

	// A trashed tag cannot be updated or trashed again.
	upd.ClientMutId = uuid.NewString()
	wantReject(t, e.apply(upd)[0], pb.RejectCode_REJECT_CODE_DELETED)
	wantReject(t, e.apply(delMut(kindTag, g1, uuid.New()))[0], pb.RejectCode_REJECT_CODE_DELETED)

	// RESTORE: only by the batch's root, through its own kind.
	wantReject(t, e.apply(restoreMut(kindTag, g1, uuid.New()))[0], pb.RejectCode_REJECT_CODE_NOT_FOUND)
	wantReject(t, e.apply(restoreMut(kindTag, g2, tb))[0], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, e.apply(restoreMut(kindList, l, tb))[0], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, e.apply(restoreMut(kindTag, g1, used))[0], pb.RejectCode_REJECT_CODE_INVALID)
	ackID(t, e.apply(restoreMut(kindTag, g1, tb))[0])
	if g, err := e.qs.GetTag(e.ctx, pgu(g1)); err != nil || g.DeletedAt.Valid || g.TrashBatchID.Valid {
		t.Fatalf("restored tag: %+v %v", g, err)
	}

	// PURGE of a trashed tag works.
	ackID(t, e.apply(delMut(kindTag, g2, uuid.New()))[0])
	ackID(t, e.apply(purgeMut(kindTag, g2))[0])
}

func TestBootstrapTags(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, t1, t2, g1, g2 := e.seedTagged()
	for _, r := range e.apply(newLinkMut(t1, g1), newLinkMut(t1, g2), newLinkMut(t2, g1)) {
		ackID(t, r)
	}
	ackID(t, e.apply(delMut(kindTag, g2, uuid.New()))[0])
	ackID(t, e.apply(delMut(kindTask, t2, uuid.New()))[0])

	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	// Every tag, the trashed one too (ADR 0016).
	tags := map[string]*pb.Tag{}
	for _, g := range snap.Tags {
		tags[g.GetId()] = g
	}
	if len(tags) != 2 || tags[g1.String()].GetName() != "work" || tags[g2.String()].GetDeletedAt() == nil {
		t.Fatalf("tags: %v", snap.Tags)
	}
	got := map[string]bool{}
	for _, x := range snap.TaskTags {
		if x.GetWorkspaceId() != e.ws.String() || x.GetCreatedAt() == nil {
			t.Fatalf("link: %v", x)
		}
		got[x.GetId()] = true
	}
	// t1's links, including the one to the trashed tag, and the trashed task t2's.
	if len(got) != 3 || !got[tasktag.LinkID(t1, g1).String()] || !got[tasktag.LinkID(t1, g2).String()] || !got[tasktag.LinkID(t2, g1).String()] {
		t.Fatalf("task_tags: %v", snap.TaskTags)
	}

	// A link of another workspace (to its own tag) on t1 is a corrupt row: bootstrap fails, as the cascades do.
	ws2, err := e.eng.CreatePersonalWorkspace(e.ctx, newUser(t, e.qs))
	if err != nil {
		t.Fatal(err)
	}
	fg := uuid.New()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO tag (id, workspace_id, name, sort_key) VALUES ($1, $2, 'x', 'a2')`, fg, ws2); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO task_tag (id, workspace_id, task_id, tag_id) VALUES ($1, $2, $3, $4)`,
		tasktag.LinkID(t1, fg), ws2, t1, fg); err != nil {
		t.Fatal(err)
	}
	if _, err := e.eng.Bootstrap(e.ctx, e.ws); err == nil {
		t.Fatal("bootstrap accepted a link of another workspace")
	}
}

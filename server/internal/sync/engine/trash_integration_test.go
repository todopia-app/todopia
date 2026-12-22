//go:build integration

package engine_test

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner/tasktag"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

// otherWorkspace is a second workspace (and its owner) in the same database, sharing the
// first one's clock, engine and publisher.
func (e *env) otherWorkspace() *env {
	e.t.Helper()
	o := *e
	o.user = newUser(e.t, e.qs)
	ws, err := e.eng.CreatePersonalWorkspace(e.ctx, o.user)
	if err != nil {
		e.t.Fatal(err)
	}
	o.ws = ws
	return &o
}

func (e *env) exists(id uuid.UUID) bool {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT (SELECT count(*) FROM list WHERE id = $1) + (SELECT count(*) FROM task WHERE id = $1)
		+ (SELECT count(*) FROM tag WHERE id = $1) + (SELECT count(*) FROM task_tag WHERE id = $1)`, id).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n > 0
}

func (e *env) lastSync() uint64 {
	e.t.Helper()
	ws, err := e.qs.GetWorkspace(e.ctx, pgu(e.ws))
	if err != nil {
		e.t.Fatal(err)
	}
	return uint64(ws.LastSyncID)
}

// The job purges every batch trashed more than the cutoff ago, in every workspace, one
// transaction per workspace, and keeps the fresh ones.
func TestPurgeExpiredTrash(t *testing.T) {
	t.Parallel()
	a := newEnv(t)
	b := a.otherWorkspace()
	now := a.clk.now()
	day := 24 * time.Hour

	// Workspace A: an expired list batch with a task and a linked tag, an expired task batch,
	// and a fresh task batch.
	a.clk.set(now.Add(-31 * day))
	inboxA := a.inbox()
	l, t1, g, x, y := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	bl, bx, by := uuid.New(), uuid.New(), uuid.New()
	a.applyAll(newListMut(l, "l", "a2"), newTaskMut(t1, l, "t1", "a1"), newTagMut(g, "g", "a1"), newLinkMut(t1, g),
		newTaskMut(x, inboxA, "x", "a2"), newTaskMut(y, inboxA, "y", "a3"))
	a.applyAll(delMut(kindList, l, bl), delMut(kindTask, x, bx))
	a.clk.set(now)
	a.applyAll(delMut(kindTask, y, by))

	// Workspace B: one batch expired long ago.
	b.clk.set(now.Add(-40 * day))
	inboxB := b.inbox()
	z := uuid.New()
	b.applyAll(newTaskMut(z, inboxB, "z", "a1"))
	b.applyAll(delMut(kindTask, z, uuid.New()))
	a.clk.set(now)

	cursorA, cursorB := a.lastSync(), b.lastSync()
	published := len(a.pub.got)
	st, err := a.eng.PurgeExpiredTrash(a.ctx, now.Add(-30*day))
	if err != nil {
		t.Fatal(err)
	}
	if want := (engine.PurgeStats{Workspaces: 2, Batches: 3, Rows: 5}); st != want {
		t.Fatalf("stats %+v, want %+v", st, want)
	}
	for _, id := range []uuid.UUID{l, t1, x} {
		if a.exists(id) {
			t.Fatalf("expired row %s still there", id)
		}
	}
	if !a.exists(y) || !a.exists(g) || !a.exists(inboxA) {
		t.Fatal("a fresh batch, the tag of a purged link and the Inbox stay")
	}
	if b.exists(z) {
		t.Fatal("the other workspace's expired batch stays")
	}

	// A Pull from the cursor before the run returns the PURGE changes, one fresh
	// client_mut_id per batch, the link before its task.
	ch := a.changes(cursorA)
	if len(ch) != 4 || a.lastSync() != cursorA+4 {
		t.Fatalf("%d changes, last sync %d (from %d)", len(ch), a.lastSync(), cursorA)
	}
	byMut := map[string]int{}
	pos := map[string]int{}
	for i, c := range ch {
		pos[c.EntityId] = i
		if c.Op != pb.Op_OP_PURGE || c.Row != nil || c.SyncId != cursorA+uint64(i)+1 {
			t.Fatalf("change %d: %v", i, c)
		}
		if _, err := uuid.Parse(c.ClientMutId); err != nil {
			t.Fatalf("change %d client_mut_id %q", i, c.ClientMutId)
		}
		byMut[c.ClientMutId]++
	}
	if len(byMut) != 2 {
		t.Fatalf("client_mut_ids per batch: %v", byMut)
	}
	if link := tasktag.LinkID(t1, g).String(); pos[link] >= pos[t1.String()] || pos[t1.String()] >= pos[l.String()] {
		t.Fatalf("order link %d, task %d, list %d", pos[link], pos[t1.String()], pos[l.String()])
	}
	if got := len(b.changes(cursorB)); got != 1 {
		t.Fatalf("the other workspace has %d changes", got)
	}
	if got := len(a.pub.got) - published; got != 2 {
		t.Fatalf("%d publishes, want one per workspace", got)
	}

	// A second run finds nothing.
	st, err = a.eng.PurgeExpiredTrash(a.ctx, now.Add(-30*day))
	if err != nil || st != (engine.PurgeStats{}) {
		t.Fatalf("second run: %+v %v", st, err)
	}
	if a.lastSync() != cursorA+4 {
		t.Fatal("a second run wrote changes")
	}
}

// An older batch nested in an expired list batch is purged once and is not an error,
// whichever of the two the run reaches first.
func TestPurgeExpiredTrashNested(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		nestedFirst bool // the nested batch is older (deleted a day before its container)
		batches     int
	}{
		"nested older":    {true, 2},
		"container first": {false, 1}, // same instant, the container's batch id sorts first
	} {
		t.Run(name, func(t *testing.T) {
			e := newEnv(t)
			now := e.clk.now()
			day := 24 * time.Hour
			l, t1, t2 := uuid.New(), uuid.New(), uuid.New()
			lo, hi := uuid.MustParse("00000000-0000-7000-8000-000000000001"), uuid.MustParse("ffffffff-ffff-7fff-8fff-ffffffffffff")
			e.clk.set(now.Add(-47 * day))
			e.applyAll(newListMut(l, "l", "a2"), newTaskMut(t1, l, "t1", "a1"), newTaskMut(t2, l, "t2", "a2"))
			batchNested, batchList := hi, lo
			e.clk.set(now.Add(-45 * day))
			if tc.nestedFirst {
				batchNested, batchList = lo, hi
				e.clk.set(now.Add(-46 * day))
			}
			e.applyAll(delMut(kindTask, t2, batchNested))
			e.clk.set(now.Add(-45 * day))
			e.applyAll(delMut(kindList, l, batchList))
			e.clk.set(now)

			cursor := e.lastSync()
			st, err := e.eng.PurgeExpiredTrash(e.ctx, now.Add(-30*day))
			if err != nil {
				t.Fatal(err)
			}
			if want := (engine.PurgeStats{Workspaces: 1, Batches: tc.batches, Rows: 3}); st != want {
				t.Fatalf("stats %+v, want %+v", st, want)
			}
			if e.exists(l) || e.exists(t1) || e.exists(t2) {
				t.Fatal("rows left")
			}
			if got := len(e.changes(cursor)); got != 3 {
				t.Fatalf("%d changes, want one per row", got)
			}
		})
	}
}

// Only the cutoff decides: a batch exactly at it is kept.
func TestPurgeExpiredTrashCutoff(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	cutoff := e.clk.now()
	a, b := uuid.New(), uuid.New()
	e.applyAll(newTaskMut(a, inbox, "a", "a1"), newTaskMut(b, inbox, "b", "a2"))
	e.clk.set(cutoff)
	e.applyAll(delMut(kindTask, a, uuid.New()))
	e.clk.set(cutoff.Add(-time.Second))
	e.applyAll(delMut(kindTask, b, uuid.New()))
	st, err := e.eng.PurgeExpiredTrash(e.ctx, cutoff)
	if err != nil || st != (engine.PurgeStats{Workspaces: 1, Batches: 1, Rows: 1}) {
		t.Fatalf("%+v %v", st, err)
	}
	if !e.exists(a) || e.exists(b) {
		t.Fatal("the batch at the cutoff stays, the older one goes")
	}
}

func (e *env) sql(query string, args ...any) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, query, args...); err != nil {
		e.t.Fatal(err)
	}
}

const insertTrashedTask = `INSERT INTO task (id, workspace_id, list_id, parent_task_id, title, status, sort_key, schedule_kind, created_at, updated_at, deleted_at, trash_batch_id)
	VALUES ($1, $2, $3, $4, 't', 'todo', 'a1', 'none', $5, $5, $6, $7)`

// A workspace whose trash cannot be purged does not keep the others from being purged: the run
// logs it, goes on, and returns the error.
func TestPurgeExpiredTrashContinuesPastAFailingWorkspace(t *testing.T) {
	t.Parallel()
	x := newEnv(t)
	y := x.otherWorkspace()
	now := x.clk.now()
	old := now.Add(-40 * 24 * time.Hour)
	// The corrupt one sorts first, so the good one is reached after the failure.
	bad, good := x, y
	if y.ws.String() < x.ws.String() {
		bad, good = y, x
	}
	// bad: an expired list batch with a task of the OTHER workspace nested in the list.
	l, foreign := uuid.New(), uuid.New()
	bad.clk.set(old)
	bad.applyAll(newListMut(l, "l", "a2"))
	bad.applyAll(delMut(kindList, l, uuid.New()))
	bad.sql(insertTrashedTask, foreign, good.ws, l, nil, old, nil, nil)
	// good: an expired task batch.
	inbox, z := good.inbox(), uuid.New()
	good.applyAll(newTaskMut(z, inbox, "z", "a1"))
	good.applyAll(delMut(kindTask, z, uuid.New()))
	x.clk.set(now)

	st, err := x.eng.PurgeExpiredTrash(x.ctx, now.Add(-30*24*time.Hour))
	if err == nil {
		t.Fatal("the failing workspace's error is returned")
	}
	if want := (engine.PurgeStats{Workspaces: 1, Batches: 1, Rows: 1}); st != want {
		t.Fatalf("stats %+v, want %+v", st, want)
	}
	if good.exists(z) {
		t.Fatal("the other workspace is purged")
	}
	if !bad.exists(l) || !bad.exists(foreign) {
		t.Fatal("the failing workspace is rolled back")
	}
}

// A batch the job cannot purge (two roots, a live row nested under it) is skipped and counted
// as nothing; the batches after it in the same workspace are purged.
func TestPurgeExpiredTrashSkipsUnpurgeableBatches(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	now := e.clk.now()
	old := now.Add(-40 * 24 * time.Hour)
	two, parent, child, ok := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	twoA, twoB, okBatch, parentBatch := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	// Two roots in one batch.
	e.sql(insertTrashedTask, twoA, e.ws, inbox, nil, old, old, two)
	e.sql(insertTrashedTask, twoB, e.ws, inbox, nil, old, old, two)
	// A trashed task with a live subtask.
	e.sql(insertTrashedTask, parent, e.ws, inbox, nil, old, old, parentBatch)
	e.sql(insertTrashedTask, child, e.ws, inbox, parent, old, nil, nil)
	// A good batch, the newest of the expired ones: reached after the skipped ones.
	e.sql(insertTrashedTask, ok, e.ws, inbox, nil, old, old.Add(time.Hour), okBatch)

	cursor := e.lastSync()
	st, err := e.eng.PurgeExpiredTrash(e.ctx, now.Add(-30*24*time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if want := (engine.PurgeStats{Workspaces: 1, Batches: 1, Rows: 1}); st != want {
		t.Fatalf("stats %+v, want %+v", st, want)
	}
	if e.exists(ok) || !e.exists(twoA) || !e.exists(twoB) || !e.exists(parent) || !e.exists(child) {
		t.Fatal("only the good batch is purged")
	}
	if got := len(e.changes(cursor)); got != 1 {
		t.Fatalf("%d changes", got)
	}
}

// A workspace without access (billing spec §5.3) keeps its trash past the 30 days: its owner cannot restore, so the
// clock must not take it. The others are purged as usual, and once access returns the next run purges it.
func TestPurgeSkipsExpired(t *testing.T) {
	t.Parallel()
	a := newEnv(t)
	b := a.otherWorkspace()
	now := a.clk.now()
	day := 24 * time.Hour
	x, y := uuid.New(), uuid.New()
	a.clk.set(now.Add(-31 * day))
	a.applyAll(newTaskMut(x, a.inbox(), "x", "a1"))
	a.applyAll(delMut(kindTask, x, uuid.New()))
	b.applyAll(newTaskMut(y, b.inbox(), "y", "a1"))
	b.applyAll(delMut(kindTask, y, uuid.New()))
	a.clk.set(now)
	a.expire()

	st, err := a.eng.PurgeExpiredTrash(a.ctx, now.Add(-30*day))
	if err != nil || st != (engine.PurgeStats{Workspaces: 1, Batches: 1, Rows: 1}) {
		t.Fatalf("%+v %v", st, err)
	}
	if !a.exists(x) || b.exists(y) {
		t.Fatal("the workspace without access keeps its trash, the other's goes")
	}

	if err := a.system(entUpdate(a.user, &pb.Entitlement{Plan: pb.Plan_PLAN_LIFETIME}, "plan", "access_until")); err != nil {
		t.Fatal(err)
	}
	st, err = a.eng.PurgeExpiredTrash(a.ctx, now.Add(-30*day))
	if err != nil || st != (engine.PurgeStats{Workspaces: 1, Batches: 1, Rows: 1}) || a.exists(x) {
		t.Fatalf("after payment: %+v %v", st, err)
	}
}

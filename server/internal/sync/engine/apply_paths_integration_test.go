//go:build integration

package engine_test

import (
	"testing"
	"time"

	"github.com/google/uuid"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// The apply paths of the pipelined engine (perf pass): a mutation's writes, change rows,
// savepoint and bookkeeping travel in one batch, and each path opens its savepoint at its own
// point. A poison error on any of them must still undo the whole mutation and keep the push
// going with gapless sync ids, as TestPoisonMutationIsRejectedNotFatal checks for the one-row path.

// A DELETE writes its row, then cascades into the subtree; a poison error in the cascade's write
// rolls back the already written row too.
func TestPoisonInACascadeUndoesTheRowItself(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	parent, child := uuid.New(), uuid.New()
	e.applyAll(newTaskMut(parent, inbox, "parent", "a1"), subTaskMut(child, inbox, parent, "poison", "a1"))
	e.sql(`ALTER TABLE task ADD CONSTRAINT no_poison CHECK (title <> 'poison' OR deleted_at IS NULL)`)
	before := e.lastSync()

	res := e.apply(delMut(pb.EntityKind_ENTITY_KIND_TASK, parent, uuid.New()), newListMut(uuid.New(), "after", "a5"))
	wantReject(t, res[0], pb.RejectCode_REJECT_CODE_INVALID)
	if got := ackID(t, res[1]); got != before+1 {
		t.Fatalf("the next mutation's sync id: %d, want %d (gapless)", got, before+1)
	}
	if n := len(e.changes(before)); n != 1 {
		t.Fatalf("changes after the push: %d, want 1", n)
	}
	var trashed int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM task WHERE id = ANY($1) AND deleted_at IS NOT NULL`, []uuid.UUID{parent, child}).Scan(&trashed); err != nil {
		t.Fatal(err)
	}
	if trashed != 0 {
		t.Fatalf("%d task(s) trashed: the parent's own write must roll back with its cascade", trashed)
	}
	if got := e.lastSync(); got != before+1 {
		t.Fatalf("last_sync_id %d, want %d", got, before+1)
	}
}

// A batch PURGE opens its savepoint before it reads the batch (the purge set may unlink
// attachments first); a poison error in its bulk deletes purges nothing.
func TestPoisonInABatchPurgePurgesNothing(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	l, t1, t2 := uuid.New(), uuid.New(), uuid.New()
	e.applyAll(newListMut(l, "L", "a2"), newTaskMut(t1, l, "one", "a1"), newTaskMut(t2, l, "two", "a2"))
	batch := uuid.New()
	e.applyAll(delMut(pb.EntityKind_ENTITY_KIND_LIST, l, batch))
	// A row outside the engine that pins one task: its hard delete fails with a foreign key violation.
	e.sql(`CREATE TABLE poison_pin (task_id uuid REFERENCES task (id) ON DELETE RESTRICT)`)
	e.sql(`INSERT INTO poison_pin VALUES ($1)`, t2)
	before := e.lastSync()

	res := e.apply(batchPurgeMut(pb.EntityKind_ENTITY_KIND_LIST, l, batch), newListMut(uuid.New(), "after", "a5"))
	wantReject(t, res[0], pb.RejectCode_REJECT_CODE_INVALID)
	if got := ackID(t, res[1]); got != before+1 {
		t.Fatalf("the next mutation's sync id: %d, want %d (gapless)", got, before+1)
	}
	for _, id := range []uuid.UUID{l, t1, t2} {
		if !e.exists(id) {
			t.Fatalf("%s was purged: the batch must survive whole", id)
		}
	}
	if n := len(e.changes(before)); n != 1 {
		t.Fatalf("changes after the push: %d, want 1", n)
	}
}

// The last mutation's batch carries the workspace's last_sync_id; when that mutation is
// rejected by a poison error, the counter still ends at the push's last change.
func TestAPoisonedLastMutationKeepsLastSyncID(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.sql(`ALTER TABLE list ADD CONSTRAINT no_poison CHECK (name <> 'poison')`)
	before := e.lastSync()
	res := e.apply(newListMut(uuid.New(), "A", "a2"), newListMut(uuid.New(), "poison", "a3"))
	a := ackID(t, res[0])
	wantReject(t, res[1], pb.RejectCode_REJECT_CODE_INVALID)
	if a != before+1 || e.lastSync() != a {
		t.Fatalf("ack %d, last_sync_id %d, want both %d", a, e.lastSync(), before+1)
	}
	// And a push whose only mutation is rejected leaves the counter alone.
	wantReject(t, e.apply(newListMut(uuid.New(), "poison", "a4"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	if e.lastSync() != a {
		t.Fatalf("last_sync_id moved to %d on a rejected push", e.lastSync())
	}
}

// The bootstrap's task set (its query was rewritten in the perf pass): every live ancestor of an
// included task through any chain of old done and trashed tasks, and no old done task that only
// old done tasks hang under.
func TestBootstrapAncestorChains(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	now := e.clk.now()
	old := now.Add(-120 * 24 * time.Hour)
	ids := map[string]uuid.UUID{}
	for _, n := range []string{"grand", "parent", "child", "alone", "oldTop", "oldUnder", "liveTop", "trashedUnder"} {
		ids[n] = uuid.New()
	}
	ins := func(name string, parent *uuid.UUID, status string, completed *time.Time, deleted bool) {
		t.Helper()
		var batch *uuid.UUID
		var deletedAt *time.Time
		if deleted {
			b := uuid.New()
			batch, deletedAt = &b, &now
		}
		e.sql(`INSERT INTO task (id, workspace_id, list_id, parent_task_id, title, status, sort_key, schedule_kind, completed_at,
			deleted_at, trash_batch_id, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,'a1','none',$7,$8,$9,$10,$10)`,
			ids[name], e.ws, inbox, parent, name, status, completed, deletedAt, batch, now)
	}
	p := func(n string) *uuid.UUID { id := ids[n]; return &id }
	ins("grand", nil, "done", &old, false)            // in: an ancestor of child, two levels up
	ins("parent", p("grand"), "done", &old, false)    // in: child's parent
	ins("child", p("parent"), "todo", nil, false)     // in: to do
	ins("alone", nil, "done", &old, false)            // out: old done, nothing under it
	ins("oldTop", nil, "done", &old, false)           // out: only an old done task under it
	ins("oldUnder", p("oldTop"), "done", &old, false) // out
	ins("liveTop", nil, "done", &old, false)          // in: the live parent of a trashed task
	ins("trashedUnder", p("liveTop"), "done", &old, true)

	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, tk := range snap.Tasks {
		got[tk.Title] = true
	}
	for _, n := range []string{"grand", "parent", "child", "liveTop", "trashedUnder"} {
		if !got[n] {
			t.Errorf("%s missing from the bootstrap", n)
		}
	}
	for _, n := range []string{"alone", "oldTop", "oldUnder"} {
		if got[n] {
			t.Errorf("%s in the bootstrap: an old done task with no included descendant", n)
		}
	}
}

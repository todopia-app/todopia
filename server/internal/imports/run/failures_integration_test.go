//go:build integration

package run

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

// failSend sends batches through the pool and fails the fail-th one (from 1) with a cancelled
// context: a database error in the middle of a state read.
type failSend struct {
	pool  *pgxpool.Pool
	fail  int
	calls int
}

func (f *failSend) SendBatch(ctx context.Context, b *pgx.Batch) pgx.BatchResults {
	f.calls++
	if f.calls == f.fail {
		c, cancel := context.WithCancel(ctx)
		cancel()
		ctx = c
	}
	return f.pool.SendBatch(ctx, b)
}

// failNth runs an import's or an undo's build in a transaction of its own whose fail-th statement
// (from 1) fails, and rolls back: a database error at any step of the record or the undo's plan.
type failNth struct {
	Applier
	pool *pgxpool.Pool
	fail int
}

func (f failNth) ApplySystemResetFn(ctx context.Context, _ uuid.UUID, build func(context.Context, *q.Queries) ([]*pb.Mutation, error)) (uint64, error) {
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	_, err = build(ctx, q.New(&nthDBTX{tx: tx, fail: f.fail}))
	return 0, err
}

var errNth = errors.New("the n-th statement fails")

type nthDBTX struct {
	tx          pgx.Tx
	fail, calls int
}

func (d *nthDBTX) failing() bool { d.calls++; return d.calls == d.fail }

func (d *nthDBTX) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	if d.failing() {
		return pgconn.CommandTag{}, errNth
	}
	return d.tx.Exec(ctx, sql, args...)
}

func (d *nthDBTX) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	if d.failing() {
		return nil, errNth
	}
	return d.tx.Query(ctx, sql, args...)
}

func (d *nthDBTX) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	if d.failing() {
		return errRow{}
	}
	return d.tx.QueryRow(ctx, sql, args...)
}

type errRow struct{}

func (errRow) Scan(...any) error { return errNth }

func cancelled() context.Context {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	return ctx
}

func TestStateReadFailures(t *testing.T) {
	e := newEnv(t)
	for _, n := range []int{1, 2} {
		e.r.batches = &failSend{pool: e.pool, fail: n}
		_, err := e.r.Preview(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...))
		if !errors.Is(err, context.Canceled) || !strings.Contains(err.Error(), "read the workspace") {
			t.Fatalf("batch %d failing: %v", n, err)
		}
	}
}

// The run record is written inside the apply's transaction: a failure of any of its statements
// rolls the data back with it (failNth runs the build over a DBTX failing its n-th statement).
func TestImportRecordFailure(t *testing.T) {
	e := newEnv(t)
	for i, want := range []string{"record the run: ", "record the run's entities: ", "finish the run: "} {
		e.r.Engine = failNth{Applier: e.eng, pool: e.pool, fail: i + 1}
		_, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...))
		if !errors.Is(err, errNth) || !strings.Contains(err.Error(), want) {
			t.Fatalf("statement %d failing: %v", i+1, err)
		}
		if len(e.tasks())+e.count("SELECT count(*) FROM import_run")+e.count("SELECT count(*) FROM import_entity") != 0 {
			t.Fatalf("statement %d failing left rows behind", i+1)
		}
	}
}

// cancelInApply cancels the import's request context once its transaction has started (inside
// the build, after the workspace lock): the dropped request must not abort the write.
type cancelInApply struct {
	*engine.Engine
	cancel context.CancelFunc
}

func (a cancelInApply) ApplySystemResetFn(ctx context.Context, ws uuid.UUID, build func(context.Context, *q.Queries) ([]*pb.Mutation, error)) (uint64, error) {
	return a.Engine.ApplySystemResetFn(ctx, ws, func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error) {
		a.cancel()
		return build(ctx, qs)
	})
}

// A request dropped while the import writes: the data and its run commit together (never the
// data without its run, nor a failure reported for a commit that landed).
func TestImportCancelledDuringTheApply(t *testing.T) {
	e := newEnv(t)
	ctx, cancel := context.WithCancel(e.ctx)
	e.r.Engine = cancelInApply{Engine: e.eng, cancel: cancel}
	run, err := e.r.Import(ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...))
	if err != nil || ctx.Err() == nil {
		t.Fatalf("an import whose request was dropped mid-apply: %v (ctx %v)", err, ctx.Err())
	}
	runs := e.runs()
	if len(e.tasks()) != 3 || len(runs) != 1 || runs[0].ID != run.ID || runs[0].FinishedAt == nil ||
		e.count("SELECT count(*) FROM import_entity WHERE run_id = $1", run.ID) != 4 {
		t.Fatalf("tasks %d, runs %+v", len(e.tasks()), runs)
	}
	// A request dropped before the apply writes nothing (the reads honour it).
	e.r.Engine = e.eng
	if _, err := e.r.Import(cancelled(), e.ws, e.user, model.SourceTickTickFile, backup(newer...)); !errors.Is(err, context.Canceled) {
		t.Fatalf("an import of a dropped request: %v", err)
	}
	if len(e.tasks()) != 3 || len(e.runs()) != 1 {
		t.Fatal("an import of a dropped request wrote")
	}
}

func TestImportSummaryEncodingFailure(t *testing.T) {
	e := newEnv(t)
	boom := errors.New("boom")
	saved := marshal
	marshal = func(any) ([]byte, error) { return nil, boom }
	t.Cleanup(func() { marshal = saved })
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...)); !errors.Is(err, boom) {
		t.Fatalf("a failing encoding: %v", err)
	}
	if len(e.tasks()) != 0 {
		t.Fatal("an import whose summary does not encode wrote tasks")
	}
}

func TestImportWithoutAnInbox(t *testing.T) {
	e := newEnv(t)
	e.exec("UPDATE list SET deleted_at = now() WHERE id = $1", e.inbox) // corrupt: the Inbox is never trashed
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...)); err == nil || !strings.HasPrefix(err.Error(), "plan: ") {
		t.Fatalf("a workspace without an Inbox: %v", err)
	}
}

func TestRunsFailures(t *testing.T) {
	e := newEnv(t)
	if _, err := e.r.Runs(cancelled(), e.ws); !errors.Is(err, context.Canceled) {
		t.Fatalf("Runs with a cancelled context: %v", err)
	}
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...))
	if err != nil {
		t.Fatal(err)
	}
	e.exec("UPDATE import_run SET summary = '[]' WHERE id = $1", run.ID)
	if _, err := e.r.Runs(e.ctx, e.ws); err == nil || !strings.Contains(err.Error(), "summary") {
		t.Fatalf("a corrupt summary: %v", err)
	}
}

// undoEnv is a workspace with one import of undoFile and the person's task P under its task A.
func undoEnv(t *testing.T) (*env, Run) {
	e := newEnv(t)
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(undoFile...))
	if err != nil {
		t.Fatal(err)
	}
	ts := e.tasks()
	e.apply(ownTask(uuid.Must(uuid.NewV7()), ts["A"].ListID, ts["A"].ID, "P", "V"))
	return e, run
}

func TestUndoFailures(t *testing.T) {
	e, run := undoEnv(t)
	// The plan's statements: the run, its entities, the foreign children, the live lists, the
	// foreign tagged, the trashed rows, Work's last key, the mark.
	steps := []string{"get import run", "run entities", "foreign children", "live lists", "foreign tagged", "trashed rows", "last key", "mark the run undone"}
	for i, want := range steps {
		e.r.Engine = failNth{Applier: e.eng, pool: e.pool, fail: i + 1}
		if _, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID); !errors.Is(err, errNth) || !strings.Contains(err.Error(), want) {
			t.Fatalf("statement %d failing: %v", i+1, err)
		}
	}
	boom := errors.New("boom")
	e.r.Engine = failApplier{boom}
	if _, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID); !errors.Is(err, boom) || !strings.HasPrefix(err.Error(), "undo: ") {
		t.Fatalf("a failing apply: %v", err)
	}
	// A rejected mutation rolls the mark back with the deletions.
	e.r.Engine = rejectFn{Engine: e.eng}
	if _, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID); err == nil || !strings.HasPrefix(err.Error(), "undo: ") {
		t.Fatalf("a rejected undo: %v", err)
	}
	if len(e.tasks()) != 8 || e.runs()[0].UndoneAt != nil {
		t.Fatal("a failed undo changed something")
	}
	e.r.Engine = e.eng
	if _, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID); err != nil || len(e.tasks()) != 1 || e.runs()[0].UndoneAt == nil {
		t.Fatalf("the undo after the failures: %v, %d tasks", err, len(e.tasks()))
	}
}

// rejectFn appends a mutation the domain refuses (an update of a missing task) to the build's.
type rejectFn struct{ *engine.Engine }

func (a rejectFn) ApplySystemResetFn(ctx context.Context, ws uuid.UUID, build func(context.Context, *q.Queries) ([]*pb.Mutation, error)) (uint64, error) {
	return a.Engine.ApplySystemResetFn(ctx, ws, func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error) {
		muts, err := build(ctx, qs)
		return append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: uuid.NewString(), Op: pb.Op_OP_DELETE, TrashBatchId: uuid.NewString()}), err
	})
}

func TestUndoAfterAnInvalidKey(t *testing.T) {
	e, run := undoEnv(t)
	ts := e.tasks()
	// Corrupt data: Work's last top-level key is no sort key; the move counts it as none.
	e.exec("UPDATE task SET sort_key = '~bad~' WHERE id = $1", ts["A"].ID)
	if _, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID); err != nil {
		t.Fatal(err)
	}
	if p := e.tasks()["P"]; p.ParentTaskID.Valid || p.SortKey == "" || p.ListID != ts["A"].ListID {
		t.Fatalf("P: %+v", p)
	}
}

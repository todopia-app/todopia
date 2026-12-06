//go:build integration

package entity_test

import (
	"context"
	"os"
	"testing"
	"time"
	_ "time/tzdata" // zone data for tz validation in tests

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) {
	os.Exit(dbtest.Main(m))
}

// env is a migrated database with two workspaces and one open transaction.
type env struct {
	t       *testing.T
	ctx     context.Context
	tx      pgx.Tx
	ws, ws2 uuid.UUID
	now     time.Time
	listsC  entity.ListCodec
	tasksC  entity.TaskCodec
	sortSeq int
	queries *q.Queries
}

func newEnv(t *testing.T) *env {
	t.Helper()
	ctx := context.Background()
	pool := dbtest.Pool(t)
	qs := q.New(pool)
	e := &env{t: t, now: time.Now().UTC().Truncate(time.Microsecond)}
	e.ctx = entity.WithNow(ctx, e.now) // the engine sets the push's clock for every codec call
	for _, dst := range []*uuid.UUID{&e.ws, &e.ws2} {
		u := uuid.New()
		if _, err := qs.CreateUser(ctx, q.CreateUserParams{ID: pgUUID(u), Email: u.String() + "@example.com"}); err != nil {
			t.Fatal(err)
		}
		*dst = uuid.New()
		if _, err := qs.CreateWorkspace(ctx, q.CreateWorkspaceParams{ID: pgUUID(*dst), Name: "ws", Kind: "personal", OwnerID: pgUUID(u)}); err != nil {
			t.Fatal(err)
		}
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	e.tx, e.queries = tx, q.New(tx)
	return e
}

func (e *env) key() string {
	e.sortSeq++
	return "a" + string(rune('0'+e.sortSeq%9+1)) + string(rune('a'+e.sortSeq/9%26))
}

// mkList inserts a list directly and returns it.
func (e *env) mkList(ws uuid.UUID, parent *uuid.UUID, name string) list.List {
	e.t.Helper()
	l := list.List{ID: uuid.New(), WorkspaceID: ws, ParentID: parent, Name: name, SortKey: e.key(), Kind: list.KindCustom,
		CreatedAt: e.now, UpdatedAt: e.now}
	if err := e.listsC.Write(e.ctx, e.tx, entity.ListRow{List: l}, planner.OpCreate, false); err != nil {
		e.t.Fatal(err)
	}
	return l
}

func (e *env) mkTask(ws, listID uuid.UUID, parent *uuid.UUID, title string) task.Task {
	e.t.Helper()
	x := task.Task{ID: uuid.New(), WorkspaceID: ws, ListID: listID, ParentTaskID: parent, Title: title, Status: task.StatusTodo,
		SortKey: e.key(), ScheduleKind: task.ScheduleNone, CreatedAt: e.now, UpdatedAt: e.now}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpCreate, false); err != nil {
		e.t.Fatal(err)
	}
	return x
}

func (e *env) trashList(l list.List, batch uuid.UUID) {
	e.t.Helper()
	r, err := e.listsC.SetTrash(entity.ListRow{List: l}, &e.now, &batch, e.now)
	if err != nil {
		e.t.Fatal(err)
	}
	if err := e.listsC.Write(e.ctx, e.tx, r, planner.OpDelete, true); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) trashTask(x task.Task, batch uuid.UUID) {
	e.t.Helper()
	r, err := e.tasksC.SetTrash(entity.TaskRow{Task: x}, &e.now, &batch, e.now)
	if err != nil {
		e.t.Fatal(err)
	}
	if err := e.tasksC.Write(e.ctx, e.tx, r, planner.OpDelete, true); err != nil {
		e.t.Fatal(err)
	}
}

// wantCode asserts err is a *planner.Error with the code (nil code: no error).
func wantCode(t *testing.T, name string, err error, code *planner.Code) {
	t.Helper()
	if code == nil {
		if err != nil {
			t.Fatalf("%s: unexpected error %v", name, err)
		}
		return
	}
	pe, ok := err.(*planner.Error)
	if !ok || pe.Code != *code {
		t.Fatalf("%s: want code %v, got %v", name, *code, err)
	}
}

func code(c planner.Code) *planner.Code { return &c }

// rowsOf returns the rows of a cascade's or purge set's output, asserting each carries op.
func rowsOf(t *testing.T, outs []entity.Out, op planner.Op) []entity.Row {
	t.Helper()
	if outs == nil {
		return nil
	}
	rows := make([]entity.Row, len(outs))
	for i, o := range outs {
		if o.Op != op {
			t.Fatalf("row %d (%T %s) has op %v, want %v", i, o.Row, o.Row.ID(), o.Op, op)
		}
		rows[i] = o.Row
	}
	return rows
}

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

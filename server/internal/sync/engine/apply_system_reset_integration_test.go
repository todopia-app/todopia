//go:build integration

package engine_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"todopia/server/internal/planner"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

// logSince reads the change log after since directly (Pull refuses a cursor below the floor).
func (e *env) logSince(since uint64) []q.Change {
	e.t.Helper()
	rows, err := e.qs.ChangesSince(e.ctx, q.ChangesSinceParams{WorkspaceID: pgu(e.ws), Since: int64(since), RowLimit: 1000})
	if err != nil {
		e.t.Fatal(err)
	}
	return rows
}

func (e *env) resetFloor() uint64 {
	e.t.Helper()
	ws, err := e.qs.GetWorkspace(e.ctx, pgu(e.ws))
	if err != nil {
		e.t.Fatal(err)
	}
	return uint64(ws.ResetFloor)
}

// ApplySystemReset (ADR 0037): ApplySystem's transaction that sets the reset floor to its last
// change and, after the commit, resets the subscribers instead of publishing the changes.
func TestApplySystemReset(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	var hooked []engine.Change
	e.eng.OnApply(func(_ context.Context, _ pgx.Tx, chs []engine.Change) error {
		hooked = append(hooked, chs...)
		return nil
	})
	inbox := e.inbox()
	since := e.lastSync()
	a, b := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	last, err := e.eng.ApplySystemReset(e.ctx, e.ws, []*pb.Mutation{newTaskMut(a, inbox, "a", "a"), newTaskMut(b, inbox, "b", "b")})
	if err != nil {
		t.Fatal(err)
	}
	chs := e.logSince(since)
	if len(chs) != 2 || uuid.UUID(chs[0].EntityID.Bytes) != a || uuid.UUID(chs[1].EntityID.Bytes) != b || uint64(chs[1].SyncID) != last {
		t.Fatalf("changes %v, last %d", chs, last)
	}
	if got := e.lastSync(); got != last {
		t.Fatalf("last_sync_id = %d, returned %d", got, last)
	}
	if got := e.resetFloor(); got != last {
		t.Fatalf("reset_floor = %d, want %d", got, last)
	}
	if len(hooked) != 2 {
		t.Fatalf("hooks saw %d changes", len(hooked))
	}
	if len(e.pub.got) != 0 || len(e.pub.resets) != 1 || e.pub.resets[0] != e.ws {
		t.Fatalf("published %d, resets %v", len(e.pub.got), e.pub.resets)
	}

	// A domain rejection rolls everything back: no rows, the floor unchanged, no reset.
	since = e.lastSync()
	c := uuid.Must(uuid.NewV7())
	bad := uuid.Must(uuid.NewV7())
	_, err = e.eng.ApplySystemReset(e.ctx, e.ws, []*pb.Mutation{newTaskMut(c, inbox, "c", "c"), newTaskMut(bad, uuid.New(), "x", "d")})
	var pe *planner.Error
	if !errors.As(err, &pe) {
		t.Fatalf("a create in a missing list: %v", err)
	}
	// The rejection names the refused mutation by its ids, never its content (a caller logs it).
	if msg := err.Error(); !strings.HasPrefix(msg, "OP_CREATE of ENTITY_KIND_TASK "+bad.String()+" refused: ") || strings.Contains(msg, `"x"`) {
		t.Fatalf("the rejection's message: %q", msg)
	}
	if chs := e.logSince(since); len(chs) != 0 || e.exists(c) {
		t.Fatalf("a rejected reset call wrote %v (c exists %v)", chs, e.exists(c))
	}
	if got := e.resetFloor(); got != last {
		t.Fatalf("reset_floor after a rejection = %d, want %d", got, last)
	}
	if len(e.pub.got) != 0 || len(e.pub.resets) != 1 {
		t.Fatalf("after a rejection: published %d, resets %v", len(e.pub.got), e.pub.resets)
	}

	// No mutations: the current last_sync_id, nothing written, no reset.
	got, err := e.eng.ApplySystemReset(e.ctx, e.ws, nil)
	if err != nil || got != last || e.resetFloor() != last || len(e.pub.resets) != 1 {
		t.Fatalf("empty call: %d %v, floor %d, resets %v", got, err, e.resetFloor(), e.pub.resets)
	}

	// ApplySystem still publishes and leaves the floor alone.
	if err := e.eng.ApplySystem(e.ctx, e.ws, []*pb.Mutation{newTaskMut(uuid.Must(uuid.NewV7()), inbox, "d", "e")}); err != nil {
		t.Fatal(err)
	}
	if len(e.pub.got) != 1 || len(e.pub.resets) != 1 || e.resetFloor() != last {
		t.Fatalf("ApplySystem: published %d, resets %v, floor %d", len(e.pub.got), e.pub.resets, e.resetFloor())
	}

	if _, err := e.eng.ApplySystemReset(e.ctx, uuid.New(), []*pb.Mutation{newTaskMut(uuid.Must(uuid.NewV7()), inbox, "e", "f")}); !errors.Is(err, engine.ErrWorkspaceNotFound) {
		t.Fatalf("unknown workspace: %v", err)
	}
	if _, err := e.eng.ApplySystemReset(e.ctx, uuid.New(), nil); !errors.Is(err, engine.ErrWorkspaceNotFound) {
		t.Fatalf("unknown workspace, no mutations: %v", err)
	}
}

// A cursor below the reset floor must re-bootstrap; one at the floor pulls what came after.
func TestPullBelowResetFloor(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	floor, err := e.eng.ApplySystemReset(e.ctx, e.ws, []*pb.Mutation{newTaskMut(uuid.Must(uuid.NewV7()), inbox, "a", "a")})
	if err != nil {
		t.Fatal(err)
	}
	after := ackID(t, e.apply(newTaskMut(uuid.New(), inbox, "later", "b"))[0])

	for _, since := range []uint64{0, floor - 1} {
		if _, err := e.eng.Pull(e.ctx, e.ws, since, 1000); !errors.Is(err, engine.ErrResetRequired) {
			t.Fatalf("Pull(%d) below the floor %d: %v", since, floor, err)
		}
	}
	chs := e.changes(floor)
	if len(chs) != 1 || chs[0].SyncId != after || chs[0].GetTask().GetTitle() != "later" {
		t.Fatalf("Pull(floor) = %v", chs)
	}
}

// ApplySystemResetFn (ADR 0037): build runs inside the transaction, after the workspace lock,
// and sees what committed before; its mutations apply with ApplySystemReset's floor and reset.
func TestApplySystemResetFn(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	before := uuid.Must(uuid.NewV7())
	e.apply(newTaskMut(before, inbox, "before", "a"))
	since := e.lastSync()
	a, b := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	last, err := e.eng.ApplySystemResetFn(e.ctx, e.ws, func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error) {
		row, err := qs.GetTask(ctx, pgu(before))
		if err != nil {
			return nil, err
		}
		return []*pb.Mutation{newTaskMut(a, inbox, "after "+row.Title, "b"), newTaskMut(b, inbox, "b", "c")}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	chs := e.logSince(since)
	if len(chs) != 2 || uint64(chs[1].SyncID) != last || e.resetFloor() != last || len(e.pub.resets) != 1 || len(e.pub.got) != 1 {
		t.Fatalf("changes %v, last %d, floor %d, resets %v, published %d", chs, last, e.resetFloor(), e.pub.resets, len(e.pub.got))
	}
	if got, err := e.qs.GetTask(e.ctx, pgu(a)); err != nil || got.Title != "after before" {
		t.Fatalf("the built task: %+v, %v", got, err)
	}

	// build's error rolls back what it wrote through qs: no change, no floor, no reset.
	boom := errors.New("boom")
	_, err = e.eng.ApplySystemResetFn(e.ctx, e.ws, func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error) {
		if err := qs.DeleteTaskHard(ctx, pgu(b)); err != nil {
			return nil, err
		}
		return nil, boom
	})
	if !errors.Is(err, boom) || !e.exists(b) || e.lastSync() != last || e.resetFloor() != last || len(e.pub.resets) != 1 {
		t.Fatalf("a failing build: %v, b exists %v, last %d, floor %d, resets %v", err, e.exists(b), e.lastSync(), e.resetFloor(), e.pub.resets)
	}

	// Zero mutations: build's own writes commit, no change, no floor, no reset.
	got, err := e.eng.ApplySystemResetFn(e.ctx, e.ws, func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error) {
		return nil, qs.DeleteTaskHard(ctx, pgu(b))
	})
	if err != nil || got != last || e.exists(b) || e.resetFloor() != last || len(e.pub.resets) != 1 {
		t.Fatalf("an empty build: %d %v, b exists %v, floor %d, resets %v", got, err, e.exists(b), e.resetFloor(), e.pub.resets)
	}
}

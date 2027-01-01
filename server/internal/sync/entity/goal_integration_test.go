//go:build integration

package entity_test

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/goal"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

const kindGoal = pb.EntityKind_ENTITY_KIND_GOAL

// mkGoal inserts a goal directly and returns it.
func (e *env) mkGoal(ws uuid.UUID, title string) goal.Goal {
	e.t.Helper()
	g := goal.Goal{ID: uuid.New(), WorkspaceID: ws, Title: title, Color: "blue", StartValue: 0, StartDate: "2026-01-01",
		TargetValue: 10, Milestones: []float64{5}, SortKey: e.key(), CreatedAt: e.now, UpdatedAt: e.now}
	if err := (entity.GoalCodec{}).Write(e.ctx, e.tx, entity.GoalRow{Goal: g}, planner.OpCreate, false); err != nil {
		e.t.Fatal(err)
	}
	return g
}

// mkCheckin inserts a check-in of g dated date directly (a trashed one in a batch of its own).
func (e *env) mkCheckin(g goal.Goal, date string, trashed bool) {
	e.t.Helper()
	if _, err := e.tx.Exec(e.ctx, `INSERT INTO goal_checkin (id, workspace_id, goal_id, date, value, deleted_at, trash_batch_id)
		VALUES (gen_random_uuid(), $1, $2, $3, 1, CASE WHEN $4 THEN now() END, CASE WHEN $4 THEN gen_random_uuid() END)`,
		g.WorkspaceID, g.ID, date, trashed); err != nil {
		e.t.Fatal(err)
	}
}

func TestGoalLoadValidate(t *testing.T) {
	e := newEnv(t)
	c := entity.GoalCodec{}
	g := e.mkGoal(e.ws, "run")
	x := e.mkGoal(e.ws2, "foreign")
	trashed := e.mkGoal(e.ws, "old")
	e.del(entity.GoalRow{Goal: trashed})
	e.mkCheckin(g, "2026-02-01", false)
	e.mkCheckin(g, "2026-01-10", true) // a trashed check-in does not bound the start date

	if _, ok, err := c.Load(e.ctx, e.tx, e.ws, x.ID); err != nil || ok {
		t.Fatalf("cross-workspace load must be not found: %v %v", err, ok)
	}
	r, ok, err := c.Load(e.ctx, e.tx, e.ws, trashed.ID)
	if err != nil || !ok || r.(entity.GoalRow).DeletedAt == nil {
		t.Fatalf("load trashed: %v %v %+v", err, ok, r)
	}
	stored := func(id uuid.UUID) entity.Row {
		r, _, err := c.Load(e.ctx, e.tx, e.ws, id)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	today := e.now.Format(time.DateOnly)
	tomorrow := e.now.AddDate(0, 0, 1).Format(time.DateOnly)
	after := e.now.AddDate(0, 0, 2).Format(time.DateOnly)
	fresh := func(id uuid.UUID, start string) entity.Row {
		return entity.GoalRow{Goal: goal.Goal{ID: id, WorkspaceID: e.ws, Title: " Run\t", Color: "red", Unit: " km ",
			StartValue: 0, StartDate: start, TargetValue: 100, SortKey: "a1"}}
	}
	cases := []struct {
		name       string
		prev, next entity.Row
		op         planner.Op
		want       *planner.Code
	}{
		{"create", nil, fresh(uuid.New(), today), planner.OpCreate, nil},
		{"create dated the latest client today", nil, fresh(uuid.New(), tomorrow), planner.OpCreate, nil},
		{"create dated after any client's today", nil, fresh(uuid.New(), after), planner.OpCreate, code(planner.CodeInvalid)},
		{"create with id of other workspace", nil, fresh(x.ID, today), planner.OpCreate, code(planner.CodeInvalid)},
		{"create with existing id", nil, fresh(g.ID, today), planner.OpCreate, code(planner.CodeInvalid)},
		{"update", stored(g.ID), fresh(g.ID, "2026-01-01"), planner.OpUpdate, nil},
		{"start date on the earliest check-in", stored(g.ID), fresh(g.ID, "2026-02-01"), planner.OpUpdate, nil},
		{"start date after the earliest check-in", stored(g.ID), fresh(g.ID, "2026-02-02"), planner.OpUpdate, code(planner.CodeInvalid)},
		{"update trashed", stored(trashed.ID), fresh(trashed.ID, "2026-01-01"), planner.OpUpdate, code(planner.CodeDeleted)},
		{"purge trashed", stored(trashed.ID), stored(trashed.ID), planner.OpPurge, nil},
	}
	for _, tc := range cases {
		_, err := c.Validate(e.ctx, e.tx, e.ws, tc.prev, tc.next, tc.op, e.now)
		wantCode(t, tc.name, err, tc.want)
	}

	out, err := c.Validate(e.ctx, e.tx, e.ws, nil, fresh(uuid.New(), today), planner.OpCreate, e.now)
	if err != nil {
		t.Fatal(err)
	}
	if got := out.(entity.GoalRow).Goal; got.Title != "Run" || got.Unit != "km" || !got.CreatedAt.Equal(e.now) || !got.UpdatedAt.Equal(e.now) {
		t.Fatalf("not normalized/stamped: %+v", got)
	}
}

func TestGoalRestore(t *testing.T) {
	e := newEnv(t)
	c := entity.GoalCodec{}
	g := e.mkGoal(e.ws, "run")
	row := entity.GoalRow{Goal: g}
	// Without check-ins or linked tasks an UPDATE and a PURGE cascade nothing (TestGoalCheckinsTrashWithTheirGoal and
	// TestGoalPurgeClearsLinks cover the cascades).
	for _, op := range []planner.Op{planner.OpUpdate, planner.OpPurge} {
		if rows, err := c.Cascade(e.ctx, e.tx, e.ws, row, row, op); err != nil || len(rows) != 0 {
			t.Fatalf("%v cascade: %v %v", op, rows, err)
		}
	}
	batch := e.del(row)
	later := e.now.Add(5e3)
	out, rej, err := c.Restore(e.ctx, e.tx, e.ws, g.ID, batch, later)
	if err != nil || rej != nil || len(out) != 1 {
		t.Fatalf("restore: %v %v %v", out, rej, err)
	}
	if r := out[0].(entity.GoalRow); r.ID() != g.ID || r.DeletedAt != nil || r.TrashBatchID != nil || !r.UpdatedAt.Equal(later) {
		t.Fatalf("restored goal: %+v", r)
	}
	_, rej, err = c.Restore(e.ctx, e.tx, e.ws, uuid.New(), batch, later)
	wantRej(t, "restore by another id", rej, err, planner.CodeInvalid)
	_, rej, err = c.Restore(e.ctx, e.tx, e.ws2, g.ID, batch, later)
	wantRej(t, "restore from another workspace", rej, err, planner.CodeNotFound)

	// The batch's only root is the goal: BatchRoots names it and PurgeSet purges it alone.
	roots, err := entity.BatchRoots(e.ctx, e.tx, e.ws, batch)
	if err != nil || len(roots) != 1 || roots[0] != (entity.BatchRoot{Kind: kindGoal, ID: g.ID}) {
		t.Fatalf("batch roots: %v %v", roots, err)
	}
	set, pe, err := entity.PurgeSet(e.ctx, e.tx, e.ws, kindGoal, g.ID, batch)
	if err != nil || pe != nil {
		t.Fatalf("purge set: %v %v", pe, err)
	}
	if rows := rowsOf(t, set, planner.OpPurge); len(rows) != 1 || rows[0].Kind() != kindGoal || rows[0].ID() != g.ID {
		t.Fatalf("purge set rows: %v", rows)
	}
}

func goalCreate(id uuid.UUID, g *pb.Goal) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindGoal, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: &fieldmaskpb.FieldMask{Paths: goalPaths}, Patch: &pb.Mutation_Goal{Goal: g}}
}

func goalOp(op pb.Op, id, batch uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindGoal, Id: id.String(), Op: op, TrashBatchId: batch.String()}
}

func (e *attEnv) snapshotGoals() []*pb.Goal {
	e.t.Helper()
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		e.t.Fatal(err)
	}
	return snap.Goals
}

func (e *attEnv) lastChange(since uint64) *pb.Change {
	e.t.Helper()
	ch, err := e.eng.Pull(e.ctx, e.ws, since, 100)
	if err != nil {
		e.t.Fatal(err)
	}
	if len(ch.Changes) != 1 {
		e.t.Fatalf("want one change, got %v", ch.Changes)
	}
	return ch.Changes[0]
}

// A goal round-trips every field through Apply, the change log and Bootstrap; it is trashed, restored, refused
// under an id used before, and purged (Delete forever), in the live engine.
func TestGoalApplyRoundTrip(t *testing.T) {
	e := newAttEnv(t) // the engine's clock: 2026-11-18 10:00 UTC
	id := uuid.Must(uuid.NewV7())
	m := goalCreate(id, &pb.Goal{Title: "  Weight ", Color: "green", Unit: "kg", Prefix: "~", StartValue: 92.5, StartDate: "2026-11-19",
		TargetValue: 80, Deadline: "2027-06-01", Milestones: []float64{90, 85.25}, SortKey: "a1"})
	s := e.ack(e.apply(m)[0])
	want := &pb.Goal{Id: id.String(), WorkspaceId: e.ws.String(), Title: "Weight", Color: "green", Unit: "kg", Prefix: "~",
		StartValue: 92.5, StartDate: "2026-11-19", TargetValue: 80, Deadline: "2027-06-01", Milestones: []float64{90, 85.25}, SortKey: "a1",
		CreatedAt: timestamppb.New(e.now), UpdatedAt: timestamppb.New(e.now)}
	c := e.lastChange(s - 1)
	if c.Entity != kindGoal || c.Op != pb.Op_OP_CREATE || c.EntityId != id.String() || !proto.Equal(c.GetGoal(), want) {
		t.Fatalf("create change: %v, want %v", c, want)
	}
	if snap := e.snapshotGoals(); len(snap) != 1 || !proto.Equal(snap[0], want) {
		t.Fatalf("bootstrap goals: %v, want %v", snap, want)
	}

	// An id used before is refused, in this workspace and in another one.
	e.reject(e.apply(goalCreate(id, &pb.Goal{Title: "again", Color: "red", StartDate: "2026-11-01", TargetValue: 1, SortKey: "a2"}))[0],
		pb.RejectCode_REJECT_CODE_INVALID)
	user2, ws2, _ := e.newAccount()
	e.reject(e.applyAs(ws2, user2, goalCreate(id, &pb.Goal{Title: "again", Color: "red", StartDate: "2026-11-01", TargetValue: 1, SortKey: "a2"}))[0],
		pb.RejectCode_REJECT_CODE_INVALID)
	// A start date past any client's today is refused.
	e.reject(e.apply(goalCreate(uuid.Must(uuid.NewV7()), &pb.Goal{Title: "later", Color: "red", StartDate: "2026-11-20", TargetValue: 1, SortKey: "a2"}))[0],
		pb.RejectCode_REJECT_CODE_INVALID)

	// DELETE trashes it; RESTORE brings it back; the bootstrap carries the trash.
	batch := uuid.Must(uuid.NewV7())
	e.now = e.now.Add(time.Minute)
	s = e.ack(e.apply(goalOp(pb.Op_OP_DELETE, id, batch))[0])
	c = e.lastChange(s - 1)
	if g := c.GetGoal(); c.Op != pb.Op_OP_DELETE || g.GetTrashBatchId() != batch.String() || !g.GetDeletedAt().AsTime().Equal(e.now) {
		t.Fatalf("delete change: %v", c)
	}
	if snap := e.snapshotGoals(); len(snap) != 1 || snap[0].GetTrashBatchId() != batch.String() {
		t.Fatalf("bootstrap trashed goal: %v", snap)
	}
	e.now = e.now.Add(time.Minute)
	s = e.ack(e.apply(goalOp(pb.Op_OP_RESTORE, id, batch))[0])
	c = e.lastChange(s - 1)
	want.UpdatedAt = timestamppb.New(e.now)
	if c.Op != pb.Op_OP_RESTORE || !proto.Equal(c.GetGoal(), want) {
		t.Fatalf("restore change: %v, want %v", c, want)
	}

	// Delete forever: DELETE, then the batch PURGE hard-deletes the row.
	batch = uuid.Must(uuid.NewV7())
	e.ack(e.apply(goalOp(pb.Op_OP_DELETE, id, batch))[0])
	s = e.ack(e.apply(goalOp(pb.Op_OP_PURGE, id, batch))[0])
	if c = e.lastChange(s - 1); c.Op != pb.Op_OP_PURGE || c.EntityId != id.String() || c.Row != nil {
		t.Fatalf("purge change: %v", c)
	}
	if snap := e.snapshotGoals(); len(snap) != 0 {
		t.Fatalf("bootstrap after purge: %v", snap)
	}
}

// The daily purge (ADR 0016) finds a goal batch trashed over 30 days ago and purges it; a younger one stays.
func TestGoalExpiredTrashPurge(t *testing.T) {
	e := newAttEnv(t)
	old, young := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	for i, id := range []uuid.UUID{old, young} {
		e.ack(e.apply(goalCreate(id, &pb.Goal{Title: "g", Color: "blue", StartDate: "2026-11-01", TargetValue: 1, SortKey: []string{"a1", "a2"}[i]}))[0])
	}
	e.ack(e.apply(goalOp(pb.Op_OP_DELETE, old, uuid.Must(uuid.NewV7())))[0])
	e.now = e.now.Add(2 * 24 * time.Hour)
	e.ack(e.apply(goalOp(pb.Op_OP_DELETE, young, uuid.Must(uuid.NewV7())))[0])
	e.now = e.now.Add(29 * 24 * time.Hour) // old: 31 days in the trash, young: 29

	stats, err := e.eng.PurgeExpiredTrash(e.ctx, e.now.Add(-30*24*time.Hour))
	if err != nil || stats != (engine.PurgeStats{Workspaces: 1, Batches: 1, Rows: 1}) {
		t.Fatalf("purge: %+v %v", stats, err)
	}
	snap := e.snapshotGoals()
	if len(snap) != 1 || snap[0].Id != young.String() {
		t.Fatalf("goals left: %v", snap)
	}
}

// A goal turned from a number to its steps (ADR 0100): its numbers and check-ins stay, a new check-in is refused, its done
// steps are sent again as they are (a device may hold the old ones in its archive only).
func TestGoalTurnsToSteps(t *testing.T) {
	e := newAttEnv(t)
	g := e.mkLiveGoal()
	e.ack(e.apply(checkinCreate(uuid.Must(uuid.NewV7()), g, "2026-11-10", 5))[0])
	e.ack(e.apply(taskUpdate(e.task, &pb.Task{GoalId: g.String(), Status: pb.TaskStatus_TASK_STATUS_DONE}, "goal_id", "status"))[0])
	was, before := e.snapTask(e.task), e.snapshotGoals()[0]
	measure := func(m pb.GoalMeasure) *pb.Mutation {
		return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindGoal, Id: g.String(), Op: pb.Op_OP_UPDATE,
			Mask: &fieldmaskpb.FieldMask{Paths: []string{"measure"}}, Patch: &pb.Mutation_Goal{Goal: &pb.Goal{Measure: m}}}
	}
	since := e.snapshot().SyncId
	e.now = e.now.Add(time.Minute)
	e.ack(e.apply(measure(pb.GoalMeasure_GOAL_MEASURE_STEPS))[0])
	chs := e.changes(since)
	if len(chs) != 2 || chs[0].GetGoal().GetMeasure() != pb.GoalMeasure_GOAL_MEASURE_STEPS ||
		chs[1].Op != pb.Op_OP_UPDATE || !proto.Equal(chs[1].GetTask(), was) {
		t.Fatalf("changes %v, want the goal and its done step as it was", chs)
	}
	after := e.snapshotGoals()[0]
	if after.StartValue != before.StartValue || after.TargetValue != before.TargetValue || len(e.snapshot().GoalCheckins) != 1 {
		t.Fatalf("the numbers did not stay: %v", after)
	}
	e.reject(e.apply(checkinCreate(uuid.Must(uuid.NewV7()), g, "2026-11-18", 7))[0], pb.RejectCode_REJECT_CODE_INVALID)
	e.ack(e.apply(measure(pb.GoalMeasure_GOAL_MEASURE_UNSPECIFIED))[0])
	e.ack(e.apply(checkinCreate(uuid.Must(uuid.NewV7()), g, "2026-11-18", 7))[0])
}

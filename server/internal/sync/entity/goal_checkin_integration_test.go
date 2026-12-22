//go:build integration

package entity_test

import (
	"math"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

const (
	kindCheckin = pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN
	kindTask    = pb.EntityKind_ENTITY_KIND_TASK
)

func checkinCreate(id, goal uuid.UUID, date string, value float64) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindCheckin, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"goal_id", "date", "value", "source"}},
		Patch: &pb.Mutation_GoalCheckin{GoalCheckin: &pb.GoalCheckin{GoalId: goal.String(), Date: date, Value: value,
			Source: pb.CheckinSource_CHECKIN_SOURCE_MANUAL}}}
}

func checkinOp(op pb.Op, id uuid.UUID, batch string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindCheckin, Id: id.String(), Op: op, TrashBatchId: batch}
}

func taskUpdate(id uuid.UUID, t *pb.Task, paths ...string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindTask, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: &fieldmaskpb.FieldMask{Paths: paths}, Patch: &pb.Mutation_Task{Task: t}}
}

// mkLiveGoal creates a goal started on 2026-11-01 through the engine.
func (e *attEnv) mkLiveGoal() uuid.UUID {
	e.t.Helper()
	id := uuid.Must(uuid.NewV7())
	e.ack(e.apply(goalCreate(id, &pb.Goal{Title: "Subscribers", Color: "red", StartDate: "2026-11-01", TargetValue: 50000, SortKey: "a1"}))[0])
	return id
}

// changes returns every change after since.
func (e *attEnv) changes(since uint64) []*pb.Change {
	e.t.Helper()
	ch, err := e.eng.Pull(e.ctx, e.ws, since, 1000)
	if err != nil {
		e.t.Fatal(err)
	}
	return ch.Changes
}

func (e *attEnv) snapshot() *pb.Snapshot {
	e.t.Helper()
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		e.t.Fatal(err)
	}
	return snap
}

func (e *attEnv) snapTask(id uuid.UUID) *pb.Task {
	e.t.Helper()
	for _, x := range e.snapshot().Tasks {
		if x.Id == id.String() {
			return x
		}
	}
	e.t.Fatalf("task %s not in the bootstrap", id)
	return nil
}

// A check-in CREATE, UPDATE and PURGE round-trip through Apply, the change log and Bootstrap; its rules hold in the
// live engine (the engine's today is 2026-11-18, so the latest client today is 2026-11-19).
func TestGoalCheckinApplyRoundTrip(t *testing.T) {
	e := newAttEnv(t)
	g := e.mkLiveGoal()
	id := uuid.Must(uuid.NewV7())
	s := e.ack(e.apply(checkinCreate(id, g, "2026-11-19", 23400.5))[0])
	c := e.lastChange(s - 1)
	got := c.GetGoalCheckin()
	if c.Entity != kindCheckin || c.Op != pb.Op_OP_CREATE || got.GetGoalId() != g.String() || got.GetDate() != "2026-11-19" ||
		got.GetValue() != 23400.5 || got.GetSource() != pb.CheckinSource_CHECKIN_SOURCE_MANUAL || !got.GetCreatedAt().AsTime().Equal(e.now) {
		t.Fatalf("create change: %v", c)
	}
	if snap := e.snapshot().GoalCheckins; len(snap) != 1 || snap[0].GetId() != id.String() || snap[0].GetValue() != 23400.5 {
		t.Fatalf("bootstrap check-ins: %v", snap)
	}

	e.now = e.now.Add(time.Minute)
	upd := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindCheckin, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"value"}}, Patch: &pb.Mutation_GoalCheckin{GoalCheckin: &pb.GoalCheckin{Value: 24000}}}
	s = e.ack(e.apply(upd)[0])
	if got := e.lastChange(s - 1).GetGoalCheckin(); got.GetValue() != 24000 || got.GetDate() != "2026-11-19" ||
		!got.GetUpdatedAt().AsTime().Equal(e.now) || got.GetCreatedAt().AsTime().Equal(e.now) {
		t.Fatalf("update change: %v", got)
	}

	// Refused shapes.
	other := uuid.Must(uuid.NewV7())
	for name, m := range map[string]*pb.Mutation{
		"before the goal's start date":  checkinCreate(other, g, "2026-10-31", 1),
		"after the latest client today": checkinCreate(other, g, "2026-11-20", 1),
		"NaN value":                     checkinCreate(other, g, "2026-11-18", math.NaN()),
		"missing goal":                  checkinCreate(other, uuid.New(), "2026-11-18", 1),
		"existing id":                   checkinCreate(id, g, "2026-11-18", 1),
		"unspecified source": func() *pb.Mutation {
			m := checkinCreate(other, g, "2026-11-18", 1)
			m.GetGoalCheckin().Source = pb.CheckinSource_CHECKIN_SOURCE_UNSPECIFIED
			return m
		}(),
		"goal_id changed by an update": {ClientMutId: uuid.NewString(), Entity: kindCheckin, Id: id.String(), Op: pb.Op_OP_UPDATE,
			Mask:  &fieldmaskpb.FieldMask{Paths: []string{"goal_id"}},
			Patch: &pb.Mutation_GoalCheckin{GoalCheckin: &pb.GoalCheckin{GoalId: uuid.NewString()}}},
		"client delete":  checkinOp(pb.Op_OP_DELETE, id, uuid.NewString()),
		"client restore": checkinOp(pb.Op_OP_RESTORE, id, uuid.NewString()),
		"batch purge":    checkinOp(pb.Op_OP_PURGE, id, uuid.NewString()),
	} {
		t.Run(name, func(t *testing.T) { e.t = t; e.reject(e.apply(m)[0], pb.RejectCode_REJECT_CODE_INVALID) })
	}
	e.t = t
	// A check-in of another workspace's goal is refused.
	user2, ws2, _ := e.newAccount()
	e.reject(e.applyAs(ws2, user2, checkinCreate(uuid.Must(uuid.NewV7()), g, "2026-11-18", 1))[0], pb.RejectCode_REJECT_CODE_INVALID)

	// PURGE hard-deletes it (undo of its create, or Delete): one change, no row.
	s = e.ack(e.apply(checkinOp(pb.Op_OP_PURGE, id, ""))[0])
	if c := e.lastChange(s - 1); c.Op != pb.Op_OP_PURGE || c.EntityId != id.String() || c.Row != nil {
		t.Fatalf("purge change: %v", c)
	}
	if snap := e.snapshot().GoalCheckins; len(snap) != 0 {
		t.Fatalf("bootstrap after purge: %v", snap)
	}
	// Undo of the purge re-creates it with the same id.
	e.ack(e.apply(checkinCreate(id, g, "2026-11-19", 24000))[0])
}

// Deleting a goal trashes its check-ins in its batch (its tasks keep goal_id); RESTORE brings them all back; a
// check-in of the trashed goal is refused, and an UPDATE of one of its check-ins is DELETED.
func TestGoalCheckinsTrashWithTheirGoal(t *testing.T) {
	e := newAttEnv(t)
	g := e.mkLiveGoal()
	ids := []uuid.UUID{uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())}
	for i, id := range ids {
		e.ack(e.apply(checkinCreate(id, g, []string{"2026-11-02", "2026-11-10", "2026-11-18"}[i], float64(i)))[0])
	}
	e.ack(e.apply(taskUpdate(e.task, &pb.Task{GoalId: g.String()}, "goal_id"))[0])

	batch := uuid.Must(uuid.NewV7())
	e.now = e.now.Add(time.Minute)
	s := e.ack(e.apply(goalOp(pb.Op_OP_DELETE, g, batch))[0])
	chs := e.changes(s - 4)
	if len(chs) != 4 || chs[0].Entity != kindGoal {
		t.Fatalf("delete changes: %v", chs)
	}
	for _, c := range chs[1:] {
		x := c.GetGoalCheckin()
		if c.Op != pb.Op_OP_DELETE || x.GetTrashBatchId() != batch.String() || !x.GetDeletedAt().AsTime().Equal(e.now) {
			t.Fatalf("check-in delete change: %v", c)
		}
	}
	if got := e.snapTask(e.task).GoalId; got != g.String() {
		t.Fatalf("a trashed goal's task keeps goal_id: %q", got)
	}
	e.reject(e.apply(checkinCreate(uuid.Must(uuid.NewV7()), g, "2026-11-18", 1))[0], pb.RejectCode_REJECT_CODE_INVALID)
	upd := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindCheckin, Id: ids[0].String(), Op: pb.Op_OP_UPDATE,
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"value"}}, Patch: &pb.Mutation_GoalCheckin{GoalCheckin: &pb.GoalCheckin{Value: 9}}}
	e.reject(e.apply(upd)[0], pb.RejectCode_REJECT_CODE_DELETED)
	if snap := e.snapshot().GoalCheckins; len(snap) != 3 || snap[0].GetTrashBatchId() != batch.String() {
		t.Fatalf("the bootstrap carries the trashed check-ins: %v", snap)
	}

	e.now = e.now.Add(time.Minute)
	s = e.ack(e.apply(goalOp(pb.Op_OP_RESTORE, g, batch))[0])
	chs = e.changes(s - 4)
	if len(chs) != 4 || chs[0].Entity != kindGoal {
		t.Fatalf("restore changes: %v", chs)
	}
	for _, c := range chs {
		if c.Op != pb.Op_OP_RESTORE || c.GetGoalCheckin().GetDeletedAt() != nil || c.GetGoalCheckin().GetTrashBatchId() != "" {
			t.Fatalf("restore change: %v", c)
		}
	}
	for _, x := range e.snapshot().GoalCheckins {
		if x.DeletedAt != nil {
			t.Fatalf("check-in still trashed: %v", x)
		}
	}
	if got := e.snapTask(e.task).GoalId; got != g.String() {
		t.Fatalf("restoring the goal brings the link back: %q", got)
	}
}

// Purging a goal (Delete forever, or the undo of its create) hard-deletes its check-ins first and clears goal_id on
// every task linked to it, live or trashed, in the same transaction: the change log holds an UPDATE of each.
func TestGoalPurgeClearsLinks(t *testing.T) {
	for _, viaBatch := range []bool{false, true} {
		name := "single purge"
		if viaBatch {
			name = "batch purge"
		}
		t.Run(name, func(t *testing.T) {
			e := newAttEnv(t)
			g := e.mkLiveGoal()
			for i, d := range []string{"2026-11-02", "2026-11-10"} {
				e.ack(e.apply(checkinCreate(uuid.Must(uuid.NewV7()), g, d, float64(i)))[0])
			}
			snap := e.snapshot()
			trashed := uuid.Must(uuid.NewV7())
			e.ack(e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindTask, Id: trashed.String(), Op: pb.Op_OP_CREATE,
				Mask: &fieldmaskpb.FieldMask{Paths: []string{"list_id", "title", "status", "sort_key", "schedule_kind", "goal_id"}},
				Patch: &pb.Mutation_Task{Task: &pb.Task{ListId: snap.Lists[0].Id, Title: "old step", Status: pb.TaskStatus_TASK_STATUS_TODO,
					SortKey: "a2", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE, GoalId: g.String()}}})[0])
			e.ack(e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindTask, Id: trashed.String(), Op: pb.Op_OP_DELETE,
				TrashBatchId: uuid.NewString()})[0])
			e.ack(e.apply(taskUpdate(e.task, &pb.Task{GoalId: g.String()}, "goal_id"))[0])

			var s uint64
			e.now = e.now.Add(time.Minute)
			if viaBatch {
				batch := uuid.Must(uuid.NewV7())
				e.ack(e.apply(goalOp(pb.Op_OP_DELETE, g, batch))[0])
				s = e.ack(e.apply(goalOp(pb.Op_OP_PURGE, g, batch))[0])
			} else {
				s = e.ack(e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindGoal, Id: g.String(), Op: pb.Op_OP_PURGE})[0])
			}
			chs := e.changes(s - 5)
			if len(chs) != 5 {
				t.Fatalf("purge changes: %v", chs)
			}
			cleared := map[string]bool{}
			for i, c := range chs {
				switch {
				case i < 2:
					if c.Entity != kindCheckin || c.Op != pb.Op_OP_PURGE || c.Row != nil {
						t.Fatalf("change %d is not a check-in purge: %v", i, c)
					}
				case i < 4:
					x := c.GetTask()
					if c.Entity != kindTask || c.Op != pb.Op_OP_UPDATE || x.GetGoalId() != "" || !x.GetUpdatedAt().AsTime().Equal(e.now) {
						t.Fatalf("change %d is not a task update clearing goal_id: %v", i, c)
					}
					cleared[c.EntityId] = true
				default:
					if c.Entity != kindGoal || c.Op != pb.Op_OP_PURGE || c.EntityId != g.String() {
						t.Fatalf("the goal's purge is not last: %v", c)
					}
				}
			}
			if !cleared[e.task.String()] || !cleared[trashed.String()] {
				t.Fatalf("cleared %v, want the live and the trashed task", cleared)
			}
			if snap := e.snapshot(); len(snap.Goals) != 0 || len(snap.GoalCheckins) != 0 {
				t.Fatalf("bootstrap after purge: %v %v", snap.Goals, snap.GoalCheckins)
			}
			if got := e.snapTask(trashed); got.GoalId != "" || got.DeletedAt == nil {
				t.Fatalf("trashed task after the purge: %v", got)
			}
		})
	}
}

// Task.goal_id is checked on CREATE and when it changes, never when an unchanged link dangles (Review Focus 2). A
// CREATE never loses its task over its goal (Ruling R7): a trashed goal of the workspace is linked (dangling), a goal
// that does not exist is dropped (goal_id ""), only another workspace's goal is refused. An UPDATE may not link a
// missing, trashed or foreign goal.
func TestTaskGoalLink(t *testing.T) {
	e := newAttEnv(t)
	g := e.mkLiveGoal()
	gone := e.mkLiveGoal()
	e.ack(e.apply(goalOp(pb.Op_OP_DELETE, gone, uuid.Must(uuid.NewV7())))[0])
	snap := e.snapshot()
	create := func(goalID string) *pb.Mutation {
		return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindTask, Id: uuid.Must(uuid.NewV7()).String(), Op: pb.Op_OP_CREATE,
			Mask: &fieldmaskpb.FieldMask{Paths: []string{"list_id", "title", "status", "sort_key", "schedule_kind", "goal_id"}},
			Patch: &pb.Mutation_Task{Task: &pb.Task{ListId: snap.Lists[0].Id, Title: "step", Status: pb.TaskStatus_TASK_STATUS_TODO,
				SortKey: "a3", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE, GoalId: goalID}}}
	}
	created := func(m *pb.Mutation) *pb.Task {
		t.Helper()
		e.ack(e.apply(m)[0])
		return e.snapTask(uuid.MustParse(m.Id))
	}
	if got := created(create(g.String())); got.GoalId != g.String() {
		t.Fatalf("create linked to a live goal: %q", got.GoalId)
	}
	if got := created(create("")); got.GoalId != "" {
		t.Fatalf("create without a goal: %q", got.GoalId)
	}
	if got := created(create(gone.String())); got.GoalId != gone.String() {
		t.Fatalf("create linked to a trashed goal keeps the dangling link: %q", got.GoalId)
	}
	missing := create(uuid.NewString())
	s := e.ack(e.apply(missing)[0])
	if c := e.lastChange(s - 1); c.GetTask().GetGoalId() != "" || c.EntityId != missing.Id {
		t.Fatalf("create linked to a missing goal lands unlinked: %v", c)
	}
	e.reject(e.apply(create("x"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	user2, ws2, _ := e.newAccount()
	other := uuid.Must(uuid.NewV7())
	e.ack(e.applyAs(ws2, user2, goalCreate(other, &pb.Goal{Title: "theirs", Color: "red", StartDate: "2026-11-01", TargetValue: 1, SortKey: "a1"}))[0])
	e.reject(e.apply(create(other.String()))[0], pb.RejectCode_REJECT_CODE_INVALID)
	e.reject(e.apply(taskUpdate(e.task, &pb.Task{GoalId: gone.String()}, "goal_id"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	e.reject(e.apply(taskUpdate(e.task, &pb.Task{GoalId: uuid.NewString()}, "goal_id"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	e.reject(e.apply(taskUpdate(e.task, &pb.Task{GoalId: other.String()}, "goal_id"))[0], pb.RejectCode_REJECT_CODE_INVALID)

	// Linked, then the goal is trashed on another device: renaming and completing the task are accepted.
	e.ack(e.apply(taskUpdate(e.task, &pb.Task{GoalId: g.String()}, "goal_id"))[0])
	batch := uuid.Must(uuid.NewV7())
	e.ack(e.apply(goalOp(pb.Op_OP_DELETE, g, batch))[0])
	e.ack(e.apply(taskUpdate(e.task, &pb.Task{Title: "renamed"}, "title"))[0])
	e.ack(e.apply(taskUpdate(e.task, &pb.Task{Title: "renamed", GoalId: g.String()}, "title", "goal_id"))[0]) // the same id: not re-checked
	e.ack(e.apply(taskUpdate(e.task, &pb.Task{Status: pb.TaskStatus_TASK_STATUS_DONE}, "status"))[0])
	if got := e.snapTask(e.task); got.GoalId != g.String() || got.Title != "renamed" {
		t.Fatalf("dangling link: %v", got)
	}
	// Restoring the goal brings the link back as it was; unlinking is always valid.
	e.ack(e.apply(goalOp(pb.Op_OP_RESTORE, g, batch))[0])
	if got := e.snapTask(e.task).GoalId; got != g.String() {
		t.Fatalf("link after restore: %q", got)
	}
	e.ack(e.apply(taskUpdate(e.task, &pb.Task{}, "goal_id"))[0])
	if got := e.snapTask(e.task).GoalId; got != "" {
		t.Fatalf("unlinked: %q", got)
	}
}

// pinned_goal_id is a UUID or "" and never looked up (a missing goal reads as none on the clients).
func TestPinnedGoal(t *testing.T) {
	e := newAttEnv(t)
	id := e.snapshot().UserSettings[0].Id
	pin := func(v string) *pb.Mutation {
		return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: id, Op: pb.Op_OP_UPDATE,
			Mask: &fieldmaskpb.FieldMask{Paths: []string{"pinned_goal_id"}}, Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{PinnedGoalId: v}}}
	}
	e.reject(e.apply(pin("x"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	e.reject(e.apply(pin(uuid.Nil.String()))[0], pb.RejectCode_REJECT_CODE_INVALID)
	g := uuid.NewString()
	s := e.ack(e.apply(pin(g))[0])
	if got := e.lastChange(s - 1).GetUserSettings().GetPinnedGoalId(); got != g {
		t.Fatalf("pinned change: %q", got)
	}
	if got := e.snapshot().UserSettings[0].PinnedGoalId; got != g {
		t.Fatalf("pinned bootstrap: %q", got)
	}
	e.ack(e.apply(pin(""))[0])
	if got := e.snapshot().UserSettings[0].PinnedGoalId; got != "" {
		t.Fatalf("unpinned: %q", got)
	}
}

// The pinned goals keep their order, three at most, each once (ADR 0090); pinned_goal_id is a field of its own, so a
// client that writes it alone leaves the list as it was.
func TestPinnedGoals(t *testing.T) {
	e := newAttEnv(t)
	id := e.snapshot().UserSettings[0].Id
	set := func(s *pb.UserSettings, paths ...string) *pb.Mutation {
		return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: id, Op: pb.Op_OP_UPDATE,
			Mask: &fieldmaskpb.FieldMask{Paths: paths}, Patch: &pb.Mutation_UserSettings{UserSettings: s}}
	}
	want := func(one string, ids ...string) {
		t.Helper()
		if s := e.snapshot().UserSettings[0]; !slices.Equal(s.PinnedGoalIds, ids) || s.PinnedGoalId != one {
			t.Fatalf("pinned %q %v, want %q %v", s.PinnedGoalId, s.PinnedGoalIds, one, ids)
		}
	}
	a, b, c, d := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	s := e.ack(e.apply(set(&pb.UserSettings{PinnedGoalId: b, PinnedGoalIds: []string{b, a, c}}, "pinned_goal_id", "pinned_goal_ids"))[0])
	want(b, b, a, c)
	if got := e.lastChange(s - 1).GetUserSettings().GetPinnedGoalIds(); !slices.Equal(got, []string{b, a, c}) {
		t.Fatalf("pinned change: %v", got)
	}
	e.reject(e.apply(set(&pb.UserSettings{PinnedGoalIds: []string{a, b, c, d}}, "pinned_goal_ids"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	e.reject(e.apply(set(&pb.UserSettings{PinnedGoalIds: []string{a, a}}, "pinned_goal_ids"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	e.ack(e.apply(set(&pb.UserSettings{PinnedGoalId: d}, "pinned_goal_id"))[0])
	want(d, b, a, c)
	e.ack(e.apply(set(&pb.UserSettings{}, "pinned_goal_id", "pinned_goal_ids"))[0])
	want("")
}

// A goal's PURGE clears goal_id on every list linked to it, live and trashed, with an UPDATE change each (ADR 0076),
// as it does on its tasks.
func TestGoalPurgeClearsListGoals(t *testing.T) {
	e := newAttEnv(t)
	g := e.mkLiveGoal()
	mkList := func(name, key string) uuid.UUID {
		id := uuid.Must(uuid.NewV7())
		e.ack(e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: id.String(), Op: pb.Op_OP_CREATE,
			Mask:  &fieldmaskpb.FieldMask{Paths: []string{"name", "sort_key", "kind", "goal_id"}},
			Patch: &pb.Mutation_List{List: &pb.List{Name: name, SortKey: key, Kind: pb.ListKind_LIST_KIND_CUSTOM, GoalId: g.String()}}})[0])
		return id
	}
	live, trashed := mkList("Launch", "a5"), mkList("Old", "a6")
	before := e.ack(e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: trashed.String(), Op: pb.Op_OP_DELETE,
		TrashBatchId: uuid.NewString()})[0])

	e.now = e.now.Add(time.Minute)
	e.ack(e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindGoal, Id: g.String(), Op: pb.Op_OP_PURGE})[0])
	cleared := map[string]bool{}
	for _, c := range e.changes(before) {
		if c.Entity != pb.EntityKind_ENTITY_KIND_LIST {
			continue
		}
		if c.Op != pb.Op_OP_UPDATE || c.GetList().GetGoalId() != "" || !c.GetList().GetUpdatedAt().AsTime().Equal(e.now) {
			t.Fatalf("not a list update clearing goal_id: %v", c)
		}
		cleared[c.EntityId] = true
	}
	if !cleared[live.String()] || !cleared[trashed.String()] {
		t.Fatalf("cleared %v, want the live and the trashed list", cleared)
	}
	for _, l := range e.snapshot().Lists {
		if l.GoalId != "" {
			t.Fatalf("list %s still links the purged goal", l.Id)
		}
	}
}

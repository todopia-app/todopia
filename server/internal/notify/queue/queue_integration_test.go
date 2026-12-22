//go:build integration

package queue_test

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/notify/queue"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time  { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) set(t time.Time) { c.mu.Lock(); c.t = t; c.mu.Unlock() }

// t0 is the test clock's start: Thursday 2026-11-12 10:00 UTC.
var t0 = time.Date(2026, 11, 12, 10, 0, 0, 0, time.UTC)

type env struct {
	t        testing.TB
	ctx      context.Context
	pool     *pgxpool.Pool
	clk      *clock
	eng      *engine.Engine
	user, ws uuid.UUID
	inbox    uuid.UUID
	settings string
}

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

// newEnv is a fresh database with one workspace whose engine runs the queue's
// hook (and then the extra hooks).
func newEnv(t *testing.T, extra ...engine.Hook) *env {
	t.Helper()
	return newEnvIn(t, dbtest.Pool(t), extra...)
}

// newEnvIn is a new user and workspace in pool (workspaces keep the property
// test's checks apart in one database).
func newEnvIn(t testing.TB, pool *pgxpool.Pool, extra ...engine.Hook) *env {
	t.Helper()
	e := newBareEnv(t, pool)
	e.eng.OnApply(queue.New(e.clk.now).Hook)
	for _, h := range extra {
		e.eng.OnApply(h)
	}
	return e
}

// newBareEnv is a new user and workspace in pool on an engine with no hooks.
func newBareEnv(t testing.TB, pool *pgxpool.Pool) *env {
	t.Helper()
	ctx := context.Background()
	e := &env{t: t, ctx: ctx, pool: pool, clk: &clock{t: t0}}
	e.eng = engine.New(pool, entity.Default(entity.Options{}), nil, e.clk.now)
	e.user = uuid.New()
	if _, err := q.New(pool).CreateUser(ctx, q.CreateUserParams{ID: pgu(e.user), Email: e.user.String() + "@example.com"}); err != nil {
		t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspace(ctx, e.user)
	if err != nil {
		t.Fatal(err)
	}
	e.ws = ws
	snap, err := e.eng.Bootstrap(ctx, ws)
	if err != nil {
		t.Fatal(err)
	}
	for _, l := range snap.Lists {
		if l.Kind == pb.ListKind_LIST_KIND_INBOX {
			e.inbox = uuid.MustParse(l.Id)
		}
	}
	e.settings = snap.UserSettings[0].Id
	return e
}

// apply applies one push and fails on an infrastructure error or a reject.
func (e *env) apply(muts ...*pb.Mutation) {
	e.t.Helper()
	res, err := e.eng.Apply(e.ctx, e.ws, e.user, muts)
	if err != nil {
		e.t.Fatalf("apply: %v", err)
	}
	for i, r := range res {
		if r.GetAck() == nil {
			e.t.Fatalf("mutation %d rejected: %v", i, r)
		}
	}
}

func mask(p ...string) *fieldmaskpb.FieldMask { return &fieldmaskpb.FieldMask{Paths: p} }

func taskMut(op pb.Op, id uuid.UUID, row *pb.Task, paths ...string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: op,
		Mask: mask(paths...), Patch: &pb.Mutation_Task{Task: row}}
}

func trashMut(id, batch uuid.UUID, op pb.Op) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: op,
		TrashBatchId: batch.String()}
}

func settingsMut(id string, zone string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: id,
		Op: pb.Op_OP_UPDATE, Mask: mask("timezone"), Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{Timezone: zone}}}
}

func before(min uint32) *pb.Reminder {
	return &pb.Reminder{Kind: &pb.Reminder_BeforeMin{BeforeMin: min}}
}
func onDay(days, minute uint32) *pb.Reminder {
	return &pb.Reminder{Kind: &pb.Reminder_Day{Day: &pb.DayReminder{DaysBefore: days, Minute: minute}}}
}

var createPaths = []string{"list_id", "title", "status", "sort_key", "schedule_kind", "start_date", "end_date",
	"start_at", "end_at", "tz", "rrule", "repeat_mode", "exdates", "reminders"}

// timed is a to-do task of the inbox from start for an hour in Europe/Berlin.
func (e *env) timed(start time.Time, rrule string, rs ...*pb.Reminder) *pb.Task {
	return &pb.Task{ListId: e.inbox.String(), Title: "t", Status: pb.TaskStatus_TASK_STATUS_TODO, SortKey: "a1",
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_TIMED, StartAt: timestamppb.New(start),
		EndAt: timestamppb.New(start.Add(time.Hour)), Tz: "Europe/Berlin", Rrule: rrule, Reminders: rs}
}

// allDay is a one-day to-do task of the inbox on date.
func (e *env) allDay(date string, rs ...*pb.Reminder) *pb.Task {
	return &pb.Task{ListId: e.inbox.String(), Title: "t", Status: pb.TaskStatus_TASK_STATUS_TODO, SortKey: "a1",
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, StartDate: date, EndDate: date, Reminders: rs}
}

func (e *env) create(row *pb.Task) uuid.UUID {
	e.t.Helper()
	id := uuid.New()
	e.apply(taskMut(pb.Op_OP_CREATE, id, row, createPaths...))
	return id
}

// row is a reminder_queue row as the tests compare it.
type row struct {
	Task       uuid.UUID
	Code       string
	Occurrence string
	FireAt     time.Time
	Claimed    bool
}

func (r row) String() string {
	return fmt.Sprintf("%s %s %s %s claimed=%v", r.Task.String()[:8], r.Code, r.Occurrence, r.FireAt.UTC().Format(time.RFC3339), r.Claimed)
}

// rows is the workspace's queue, ordered by task then code.
func (e *env) rows() []row {
	e.t.Helper()
	rs, err := e.pool.Query(e.ctx, `SELECT task_id, reminder, occurrence, fire_at, claim IS NOT NULL
		FROM reminder_queue WHERE workspace_id = $1 ORDER BY task_id, reminder`, e.ws)
	if err != nil {
		e.t.Fatal(err)
	}
	out, err := pgx.CollectRows(rs, func(r pgx.CollectableRow) (row, error) {
		var x row
		var occ time.Time
		err := r.Scan(&x.Task, &x.Code, &occ, &x.FireAt, &x.Claimed)
		x.Occurrence = occ.Format(time.DateOnly)
		x.FireAt = x.FireAt.UTC()
		return x, err
	})
	if err != nil {
		e.t.Fatal(err)
	}
	return out
}

// rowsOf is task id's rows as "code occurrence fire" strings, by code.
func (e *env) rowsOf(id uuid.UUID) []string {
	e.t.Helper()
	var out []string
	for _, r := range e.rows() {
		if r.Task == id {
			out = append(out, r.Code+" "+r.Occurrence+" "+r.FireAt.Format("2006-01-02T15:04Z"))
		}
	}
	sort.Strings(out)
	return out
}

func wantRows(t *testing.T, got []string, want ...string) {
	t.Helper()
	sort.Strings(want)
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("rows\n got %v\nwant %v", got, want)
	}
}

func at(day, hhmm string) time.Time {
	v, err := time.Parse("2006-01-02 15:04", day+" "+hhmm)
	if err != nil {
		panic(err)
	}
	return v
}

func TestTimedTaskRowsFollowTheTask(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "15:00"), "", before(30), before(15)))
	wantRows(t, e.rowsOf(id), "b30 2026-11-12 2026-11-12T14:30Z", "b15 2026-11-12 2026-11-12T14:45Z")

	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{StartAt: timestamppb.New(at("2026-11-13", "08:00")),
		EndAt: timestamppb.New(at("2026-11-13", "09:00"))}, "start_at", "end_at"))
	wantRows(t, e.rowsOf(id), "b30 2026-11-13 2026-11-13T07:30Z", "b15 2026-11-13 2026-11-13T07:45Z")

	// Removing one reminder deletes its row only.
	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{Reminders: []*pb.Reminder{before(15)}}, "reminders"))
	wantRows(t, e.rowsOf(id), "b15 2026-11-13 2026-11-13T07:45Z")
}

func TestAPassedReminderDoesNotFire(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	// At 10:00 a 10:20 start: 30 min before has passed (A6), 15 min before has not.
	id := e.create(e.timed(at("2026-11-12", "10:20"), "", before(30), before(15)))
	wantRows(t, e.rowsOf(id), "b15 2026-11-12 2026-11-12T10:05Z")
}

func TestKeepDueAcrossAnUnrelatedEdit(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "10:20"), "", before(15)))
	e.clk.set(at("2026-11-12", "10:06")) // due, and the loop has claimed it
	if _, err := e.pool.Exec(e.ctx, `UPDATE reminder_queue SET claim = $1, claimed_until = $2 WHERE task_id = $3`,
		uuid.New(), at("2026-11-12", "10:08"), id); err != nil {
		t.Fatal(err)
	}
	beforeEdit := e.rows()
	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{Title: "renamed"}, "title"))
	if after := e.rows(); fmt.Sprint(after) != fmt.Sprint(beforeEdit) || !after[0].Claimed {
		t.Fatalf("keep-due: before %v, after %v", beforeEdit, after)
	}
	// Moving it is not unrelated: the due row's instant no longer matches, the
	// new fire is in the future, the lease is gone.
	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{StartAt: timestamppb.New(at("2026-11-12", "11:00")),
		EndAt: timestamppb.New(at("2026-11-12", "12:00"))}, "start_at", "end_at"))
	if got := e.rows(); len(got) != 1 || got[0].Claimed || !got[0].FireAt.Equal(at("2026-11-12", "10:45")) {
		t.Fatalf("moved: %v", got)
	}
}

func TestCompleteAndReopen(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "15:00"), "", before(30), before(15)))
	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{Status: pb.TaskStatus_TASK_STATUS_DONE}, "status"))
	wantRows(t, e.rowsOf(id))
	e.clk.set(at("2026-11-12", "14:40"))
	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{Status: pb.TaskStatus_TASK_STATUS_TODO}, "status"))
	wantRows(t, e.rowsOf(id), "b15 2026-11-12 2026-11-12T14:45Z") // the future fires only
}

// Won't do (ADR 0035) closes a task like done: its reminders leave the queue, reopening restores
// the future fires, and a task created won't do queues nothing.
func TestWontDoAndReopen(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "15:00"), "", before(30), before(15)))
	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{Status: pb.TaskStatus_TASK_STATUS_WONT_DO}, "status"))
	wantRows(t, e.rowsOf(id))
	e.clk.set(at("2026-11-12", "14:40"))
	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{Status: pb.TaskStatus_TASK_STATUS_TODO}, "status"))
	wantRows(t, e.rowsOf(id), "b15 2026-11-12 2026-11-12T14:45Z")

	row := e.timed(at("2026-11-13", "15:00"), "", before(15))
	row.Status = pb.TaskStatus_TASK_STATUS_WONT_DO
	wantRows(t, e.rowsOf(e.create(row)))
}

func TestTrashRestorePurge(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "15:00"), "", before(15)))
	batch := uuid.New()
	e.apply(trashMut(id, batch, pb.Op_OP_DELETE))
	wantRows(t, e.rowsOf(id))
	e.apply(trashMut(id, batch, pb.Op_OP_RESTORE))
	wantRows(t, e.rowsOf(id), "b15 2026-11-12 2026-11-12T14:45Z")
	e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_PURGE})
	wantRows(t, e.rowsOf(id))

	// Created and purged in one push: the purge carries no post-image, so the
	// create's (which wants a row) must not be inserted for a task that is gone.
	id2 := uuid.New()
	e.apply(taskMut(pb.Op_OP_CREATE, id2, e.timed(at("2026-11-12", "16:00"), "", before(15)), createPaths...),
		&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id2.String(), Op: pb.Op_OP_PURGE})
	if got := e.rows(); len(got) != 0 {
		t.Fatalf("rows: %v", got)
	}
}

func TestTrashingTheListClearsItsTasks(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	l := uuid.New()
	e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: l.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("name", "sort_key", "kind"), Patch: &pb.Mutation_List{List: &pb.List{Name: "L", SortKey: "a2", Kind: pb.ListKind_LIST_KIND_CUSTOM}}})
	row := e.timed(at("2026-11-12", "15:00"), "", before(15))
	row.ListId = l.String()
	id := e.create(row)
	wantRows(t, e.rowsOf(id), "b15 2026-11-12 2026-11-12T14:45Z")
	e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: l.String(), Op: pb.Op_OP_DELETE, TrashBatchId: uuid.NewString()})
	wantRows(t, e.rowsOf(id))
}

// lastTaskChange is the task row of the workspace's last change.
func (e *env) lastTaskChange() *pb.Task {
	e.t.Helper()
	res, err := e.eng.Pull(e.ctx, e.ws, 0, 1000)
	if err != nil {
		e.t.Fatal(err)
	}
	return res.Changes[len(res.Changes)-1].GetTask()
}

func TestUnschedulingClearsTheReminders(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	sched := []string{"status", "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"}
	// Into the backlog: no schedule, status backlog.
	a := e.create(e.timed(at("2026-11-12", "15:00"), "", before(15)))
	e.apply(taskMut(pb.Op_OP_UPDATE, a, &pb.Task{Status: pb.TaskStatus_TASK_STATUS_BACKLOG,
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}, sched...))
	if c := e.lastTaskChange(); len(c.GetReminders()) != 0 || c.Status != pb.TaskStatus_TASK_STATUS_BACKLOG {
		t.Fatalf("backlog change: %v", c)
	}
	wantRows(t, e.rowsOf(a))
	// The date cleared, still to do.
	b := e.create(e.allDay("2026-11-20", onDay(1, 540)))
	e.apply(settingsMut(e.settings, "Europe/Berlin"))
	wantRows(t, e.rowsOf(b), "d1m540 2026-11-20 2026-11-19T08:00Z")
	e.apply(taskMut(pb.Op_OP_UPDATE, b, &pb.Task{Status: pb.TaskStatus_TASK_STATUS_TODO,
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}, sched...))
	if c := e.lastTaskChange(); len(c.GetReminders()) != 0 {
		t.Fatalf("cleared change: %v", c)
	}
	wantRows(t, e.rowsOf(b))
}

func TestOldClientKindChangeDropsTheOtherKind(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.apply(settingsMut(e.settings, "Europe/Berlin"))
	id := e.create(e.timed(at("2026-11-12", "15:00"), "", before(15)))
	// A version-2 client switches to all day without writing reminders.
	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY,
		StartDate: "2026-11-13", EndDate: "2026-11-13"}, "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"))
	wantRows(t, e.rowsOf(id))
	// And back, with an all-day list the server drops.
	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{Reminders: []*pb.Reminder{onDay(0, 540)}}, "reminders"))
	wantRows(t, e.rowsOf(id), "d0m540 2026-11-13 2026-11-13T08:00Z")
	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_TIMED,
		StartAt: timestamppb.New(at("2026-11-13", "15:00")), EndAt: timestamppb.New(at("2026-11-13", "16:00")), Tz: "Europe/Berlin"},
		"schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"))
	wantRows(t, e.rowsOf(id))
}

func TestSeriesRows(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	// A weekly series whose current occurrence (today 09:00) has passed: the
	// next occurrence's fire.
	id := e.create(e.timed(at("2026-11-12", "09:00"), "FREQ=WEEKLY", before(15)))
	wantRows(t, e.rowsOf(id), "b15 2026-11-19 2026-11-19T08:45Z")
	// Exdating that occurrence: the one after.
	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{Exdates: []string{"2026-11-19"}}, "exdates"))
	wantRows(t, e.rowsOf(id), "b15 2026-11-26 2026-11-26T08:45Z")

	// A series whose current occurrence is ahead: its own fire; completing it
	// (the series advances, a done copy is created) gives the next one's.
	s := e.create(e.timed(at("2026-11-12", "15:00"), "FREQ=WEEKLY", before(15)))
	wantRows(t, e.rowsOf(s), "b15 2026-11-12 2026-11-12T14:45Z")
	done := e.timed(at("2026-11-12", "15:00"), "")
	done.Status = pb.TaskStatus_TASK_STATUS_DONE
	e.apply(taskMut(pb.Op_OP_CREATE, uuid.New(), done, createPaths...),
		taskMut(pb.Op_OP_UPDATE, s, &pb.Task{StartAt: timestamppb.New(at("2026-11-19", "15:00")),
			EndAt: timestamppb.New(at("2026-11-19", "16:00"))}, "start_at", "end_at"))
	wantRows(t, e.rowsOf(s), "b15 2026-11-19 2026-11-19T14:45Z")

	// Completion mode: the current occurrence only.
	c1 := e.create(&pb.Task{ListId: e.inbox.String(), Title: "c", Status: pb.TaskStatus_TASK_STATUS_TODO, SortKey: "a1",
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_TIMED, StartAt: timestamppb.New(at("2026-11-12", "09:00")),
		EndAt: timestamppb.New(at("2026-11-12", "10:00")), Tz: "Europe/Berlin", Rrule: "FREQ=WEEKLY",
		RepeatMode: pb.RepeatMode_REPEAT_MODE_COMPLETION, Reminders: []*pb.Reminder{before(15)}})
	wantRows(t, e.rowsOf(c1))
	c2 := e.create(&pb.Task{ListId: e.inbox.String(), Title: "c", Status: pb.TaskStatus_TASK_STATUS_TODO, SortKey: "a1",
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_TIMED, StartAt: timestamppb.New(at("2026-11-12", "15:00")),
		EndAt: timestamppb.New(at("2026-11-12", "16:00")), Tz: "Europe/Berlin", Rrule: "FREQ=WEEKLY",
		RepeatMode: pb.RepeatMode_REPEAT_MODE_COMPLETION, Reminders: []*pb.Reminder{before(15)}})
	wantRows(t, e.rowsOf(c2), "b15 2026-11-12 2026-11-12T14:45Z")
}

func TestAllDayRowsFollowTheZone(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.create(e.allDay("2026-11-13", onDay(0, 540)))
	wantRows(t, e.rowsOf(id)) // zone "": not queued (A5)
	e.apply(settingsMut(e.settings, "Europe/Berlin"))
	wantRows(t, e.rowsOf(id), "d0m540 2026-11-13 2026-11-13T08:00Z")
	e.apply(settingsMut(e.settings, "America/New_York"))
	wantRows(t, e.rowsOf(id), "d0m540 2026-11-13 2026-11-13T14:00Z")
	e.apply(settingsMut(e.settings, ""))
	wantRows(t, e.rowsOf(id))

	// A zone the server cannot load (stored before a tzdata change) never fails
	// the apply: all-day rows are simply not queued.
	e.apply(settingsMut(e.settings, "Europe/Berlin"))
	if _, err := e.pool.Exec(e.ctx, `UPDATE user_settings SET timezone = 'Mars/Olympus_Mons' WHERE workspace_id = $1`, e.ws); err != nil {
		t.Fatal(err)
	}
	e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{Title: "x"}, "title"))
	wantRows(t, e.rowsOf(id))
}

// TestDetachedOccurrenceHasOneRow is Review Focus 4: detaching the series'
// next occurrence (a copy and an exdate in one push) leaves one row for the
// copy and moves the series' row past that date; no two rows share an instant.
func TestDetachedOccurrenceHasOneRow(t *testing.T) {
	t.Parallel()
	for _, moved := range []bool{false, true} {
		t.Run(fmt.Sprintf("moved=%v", moved), func(t *testing.T) {
			e := newEnv(t)
			s := e.create(e.timed(at("2026-11-12", "09:00"), "FREQ=WEEKLY", before(15)))
			wantRows(t, e.rowsOf(s), "b15 2026-11-19 2026-11-19T08:45Z")
			start := at("2026-11-19", "09:00")
			if moved {
				start = at("2026-11-19", "11:00")
			}
			cp := uuid.New()
			e.apply(taskMut(pb.Op_OP_CREATE, cp, e.timed(start, "", before(15)), createPaths...),
				taskMut(pb.Op_OP_UPDATE, s, &pb.Task{Exdates: []string{"2026-11-19"}}, "exdates"))
			wantRows(t, e.rowsOf(s), "b15 2026-11-26 2026-11-26T08:45Z")
			wantRows(t, e.rowsOf(cp), "b15 2026-11-19 "+start.Add(-15*time.Minute).Format("2006-01-02T15:04Z"))
			seen := map[time.Time]bool{}
			for _, r := range e.rows() {
				if seen[r.FireAt] {
					t.Fatalf("two rows at %v: %v", r.FireAt, e.rows())
				}
				seen[r.FireAt] = true
			}
		})
	}
}

// listen is a connection LISTENing on tp_reminders.
func listen(t *testing.T, pool *pgxpool.Pool) *pgxpool.Conn {
	t.Helper()
	c, err := pool.Acquire(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Release)
	if _, err := c.Exec(context.Background(), "LISTEN tp_reminders"); err != nil {
		t.Fatal(err)
	}
	return c
}

// notified reports whether a tp_reminders notification arrives within d.
func notified(c *pgxpool.Conn, d time.Duration) bool {
	ctx, cancel := context.WithTimeout(context.Background(), d)
	defer cancel()
	n, err := c.Conn().WaitForNotification(ctx)
	return err == nil && n.Channel == "tp_reminders"
}

func TestNotifyOnCommitOnly(t *testing.T) {
	t.Parallel()
	fail := errors.New("later hook fails")
	failing := false
	e := newEnv(t, func(context.Context, pgx.Tx, []engine.Change) error {
		if failing {
			return fail
		}
		return nil
	})
	c := listen(t, e.pool)
	e.create(e.timed(at("2026-11-12", "15:00"), "", before(15)))
	if !notified(c, 2*time.Second) {
		t.Fatal("no notification after a commit that inserted a row")
	}
	// A title change of a task without reminders inserts and moves nothing.
	plain := e.create(e.timed(at("2026-11-12", "16:00"), ""))
	e.apply(taskMut(pb.Op_OP_UPDATE, plain, &pb.Task{Title: "x"}, "title"))
	if notified(c, 300*time.Millisecond) {
		t.Fatal("a notification for a push that queued nothing")
	}
	failing = true
	id := uuid.New()
	if _, err := e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{
		taskMut(pb.Op_OP_CREATE, id, e.timed(at("2026-11-12", "17:00"), "", before(15)), createPaths...)}); !errors.Is(err, fail) {
		t.Fatalf("apply: %v", err)
	}
	if notified(c, 500*time.Millisecond) {
		t.Fatal("a notification after a rollback")
	}
	if got := e.rowsOf(id); len(got) != 0 {
		t.Fatalf("rows after a rollback: %v", got)
	}
}

// TestEngineBatchPurge: trashed tasks with rows, then their batches purged by
// the engine's own batch purge (worker trash-purge, Delete forever, Empty
// trash) with the hook registered: no error, no rows.
func TestEngineBatchPurge(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	l := uuid.New()
	e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: l.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("name", "sort_key", "kind"), Patch: &pb.Mutation_List{List: &pb.List{Name: "L", SortKey: "a2", Kind: pb.ListKind_LIST_KIND_CUSTOM}}})
	inList := e.timed(at("2026-11-12", "15:00"), "FREQ=DAILY", before(15))
	inList.ListId = l.String()
	a := e.create(inList)
	b := e.create(e.timed(at("2026-11-12", "16:00"), "", before(30), before(15)))
	if n := len(e.rows()); n != 3 {
		t.Fatalf("%d rows before the trash, want 3", n)
	}
	e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: l.String(), Op: pb.Op_OP_DELETE, TrashBatchId: uuid.NewString()})
	e.apply(trashMut(b, uuid.New(), pb.Op_OP_DELETE))
	stats, err := e.eng.PurgeExpiredTrash(e.ctx, at("2026-11-13", "00:00"))
	if err != nil || stats.Batches != 2 {
		t.Fatalf("purge: %+v %v", stats, err)
	}
	if got := e.rows(); len(got) != 0 {
		t.Fatalf("rows: %v", got)
	}
	for _, id := range []uuid.UUID{a, b} {
		if _, err := q.New(e.pool).GetTask(e.ctx, pgu(id)); !errors.Is(err, pgx.ErrNoRows) {
			t.Fatalf("task %s not purged: %v", id, err)
		}
	}
}

// TestListRestoreBringsRowsBack: a list with reminded tasks trashed, then
// restored: the rows come back.
func TestListRestoreBringsRowsBack(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.apply(settingsMut(e.settings, "Europe/Berlin"))
	l, batch := uuid.New(), uuid.New()
	e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: l.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("name", "sort_key", "kind"), Patch: &pb.Mutation_List{List: &pb.List{Name: "L", SortKey: "a2", Kind: pb.ListKind_LIST_KIND_CUSTOM}}})
	timed := e.timed(at("2026-11-12", "15:00"), "", before(15))
	timed.ListId = l.String()
	allDay := e.allDay("2026-11-13", onDay(0, 540))
	allDay.ListId = l.String()
	a, b := e.create(timed), e.create(allDay)
	want := e.rows()
	if len(want) != 2 {
		t.Fatalf("rows before the trash: %v", want)
	}
	e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: l.String(), Op: pb.Op_OP_DELETE, TrashBatchId: batch.String()})
	wantRows(t, append(e.rowsOf(a), e.rowsOf(b)...))
	e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: l.String(), Op: pb.Op_OP_RESTORE, TrashBatchId: batch.String()})
	if got := e.rows(); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("after the restore\n got %v\nwant %v", got, want)
	}
}

// warnCounter counts the warnings logged through it.
type warnCounter struct {
	mu sync.Mutex
	n  int
}

func (w *warnCounter) Enabled(context.Context, slog.Level) bool { return true }
func (w *warnCounter) Handle(_ context.Context, r slog.Record) error {
	if r.Level == slog.LevelWarn {
		w.mu.Lock()
		w.n++
		w.mu.Unlock()
	}
	return nil
}
func (w *warnCounter) WithAttrs([]slog.Attr) slog.Handler { return w }
func (w *warnCounter) WithGroup(string) slog.Handler      { return w }

// TestUnloadableZoneWarnsOnce: a stored zone the server cannot load is logged
// once per process, not on every apply that touches a firing all-day task.
func TestUnloadableZoneWarnsOnce(t *testing.T) {
	t.Parallel()
	e := newBareEnv(t, dbtest.Pool(t))
	w := &warnCounter{}
	e.eng.OnApply((&queue.Queue{Now: e.clk.now, Log: slog.New(w)}).Hook)
	id := e.create(e.allDay("2026-11-13", onDay(0, 540)))
	zone := "Mars/" + uuid.NewString() // its own name: the process warns once per zone
	if _, err := e.pool.Exec(e.ctx, `UPDATE user_settings SET timezone = $2 WHERE workspace_id = $1`, e.ws, zone); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{Title: fmt.Sprint(i)}, "title"))
	}
	wantRows(t, e.rowsOf(id))
	if w.n != 1 {
		t.Fatalf("%d warnings, want 1", w.n)
	}
}

// One push over several tasks takes the single-statement path (perf pass, no task can keep a due
// row): a dropped reminder's row goes, a moved task's rows move, a task that loses its last
// reminder loses its rows, a new task gets its rows, and a task untouched by the push keeps its own.
func TestOnePushOverSeveralTasks(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	drop := e.create(e.timed(at("2026-11-12", "15:00"), "", before(30), before(15)))
	move := e.create(e.timed(at("2026-11-12", "16:00"), "", before(10)))
	clear := e.create(e.timed(at("2026-11-12", "17:00"), "", before(5)))
	other := e.create(e.timed(at("2026-11-12", "18:00"), "", before(20)))
	fresh := uuid.New()

	e.apply(
		taskMut(pb.Op_OP_UPDATE, drop, &pb.Task{Reminders: []*pb.Reminder{before(15)}}, "reminders"),
		taskMut(pb.Op_OP_UPDATE, move, &pb.Task{StartAt: timestamppb.New(at("2026-11-13", "08:00")),
			EndAt: timestamppb.New(at("2026-11-13", "09:00"))}, "start_at", "end_at"),
		taskMut(pb.Op_OP_UPDATE, clear, &pb.Task{Reminders: nil}, "reminders"),
		taskMut(pb.Op_OP_CREATE, fresh, e.timed(at("2026-11-13", "12:00"), "", before(60)), createPaths...),
	)
	wantRows(t, e.rowsOf(drop), "b15 2026-11-12 2026-11-12T14:45Z")
	wantRows(t, e.rowsOf(move), "b10 2026-11-13 2026-11-13T07:50Z")
	wantRows(t, e.rowsOf(clear))
	wantRows(t, e.rowsOf(fresh), "b60 2026-11-13 2026-11-13T11:00Z")
	wantRows(t, e.rowsOf(other), "b20 2026-11-12 2026-11-12T17:40Z")
}

//go:build integration

package entity_test

import (
	"context"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/cover"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

func (e *env) loadTask(id uuid.UUID) task.Task {
	e.t.Helper()
	r, ok, err := e.tasksC.Load(e.ctx, e.tx, e.ws, id)
	if err != nil || !ok {
		e.t.Fatalf("load task %s: %v %v", id, err, ok)
	}
	return r.(entity.TaskRow).Task
}

func (e *env) validateTask(prev *task.Task, next task.Task, op planner.Op) (task.Task, error) {
	var p entity.Row
	if prev != nil {
		p = entity.TaskRow{Task: *prev}
	}
	r, err := e.tasksC.Validate(e.ctx, e.tx, e.ws, p, entity.TaskRow{Task: next}, op, e.now)
	if err != nil {
		return task.Task{}, err
	}
	return r.(entity.TaskRow).Task, nil
}

func TestTaskMoveCascadesSubtasks(t *testing.T) {
	e := newEnv(t)
	la := e.mkList(e.ws, nil, "A")
	lb := e.mkList(e.ws, nil, "B")
	parent := e.mkTask(e.ws, la.ID, nil, "parent")
	s1 := e.mkTask(e.ws, la.ID, &parent.ID, "s1")
	s2 := e.mkTask(e.ws, la.ID, &s1.ID, "s2 (nested)")
	dead := e.mkTask(e.ws, la.ID, &parent.ID, "trashed sub")
	e.trashTask(dead, uuid.New())
	stay := e.mkTask(e.ws, la.ID, nil, "unrelated")

	prev := e.loadTask(parent.ID)
	next := prev
	next.ListID = lb.ID
	norm, err := e.validateTask(&prev, next, planner.OpUpdate)
	if err != nil {
		t.Fatal(err)
	}
	if norm.ListID != lb.ID {
		t.Fatalf("list not moved: %+v", norm)
	}
	outs, err := e.tasksC.Cascade(e.ctx, e.tx, e.ws, entity.TaskRow{Task: prev}, entity.TaskRow{Task: norm}, planner.OpUpdate)
	if err != nil {
		t.Fatal(err)
	}
	rows := rowsOf(t, outs, planner.OpUpdate)
	got := map[uuid.UUID]task.Task{}
	for _, r := range rows {
		got[r.ID()] = r.(entity.TaskRow).Task
	}
	if len(rows) != 2 || got[s1.ID].ListID != lb.ID || got[s2.ID].ListID != lb.ID {
		t.Fatalf("want s1,s2 moved to B, got %v", got)
	}
	for _, x := range got {
		if x.DeletedAt != nil || !x.UpdatedAt.Equal(norm.UpdatedAt) {
			t.Fatalf("cascade row wrong: %+v", x)
		}
	}
	if _, ok := got[dead.ID]; ok {
		t.Fatal("trashed subtask must be untouched")
	}
	if _, ok := got[stay.ID]; ok {
		t.Fatal("unrelated task touched")
	}

	// no list change -> no cascade
	same := prev
	same.Title = "renamed"
	outs, err = e.tasksC.Cascade(e.ctx, e.tx, e.ws, entity.TaskRow{Task: prev}, entity.TaskRow{Task: same}, planner.OpUpdate)
	if err != nil || outs != nil {
		t.Fatalf("no-move cascade: %v %v", rows, err)
	}
}

func TestTaskDeleteCascade(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "L")
	root := e.mkTask(e.ws, l.ID, nil, "root")
	s1 := e.mkTask(e.ws, l.ID, &root.ID, "s1")
	s2 := e.mkTask(e.ws, l.ID, &s1.ID, "s2")
	old := e.mkTask(e.ws, l.ID, &root.ID, "old")
	oldBatch := uuid.New()
	e.trashTask(old, oldBatch)
	_ = e.mkTask(e.ws, l.ID, nil, "sibling")

	batch := uuid.New()
	prev := entity.TaskRow{Task: root}
	next, err := e.tasksC.SetTrash(prev, &e.now, &batch, e.now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.tasksC.Validate(e.ctx, e.tx, e.ws, prev, next, planner.OpDelete, e.now); err != nil {
		t.Fatal(err)
	}
	outs, err := e.tasksC.Cascade(e.ctx, e.tx, e.ws, prev, next, planner.OpDelete)
	if err != nil {
		t.Fatal(err)
	}
	rows := rowsOf(t, outs, planner.OpDelete)
	ids := map[uuid.UUID]bool{}
	for _, r := range rows {
		x := r.(entity.TaskRow).Task
		ids[x.ID] = true
		if x.DeletedAt == nil || !x.DeletedAt.Equal(e.now) || *x.TrashBatchID != batch {
			t.Fatalf("not trashed with root's batch: %+v", x)
		}
	}
	if len(rows) != 2 || !ids[s1.ID] || !ids[s2.ID] {
		t.Fatalf("want s1,s2 only, got %v", ids)
	}
	// delete of an already trashed task and restore of a live one are domain errors
	_, err = e.validateTask(ptr(e.loadTask(old.ID)), e.loadTask(old.ID), planner.OpDelete)
	wantCode(t, "delete trashed", err, code(planner.CodeDeleted))
}

func TestTaskValidateFacts(t *testing.T) {
	e := newEnv(t)
	la := e.mkList(e.ws, nil, "A")
	lb := e.mkList(e.ws, nil, "B")
	dead := e.mkList(e.ws, nil, "dead")
	e.trashList(dead, uuid.New())
	foreign := e.mkList(e.ws2, nil, "foreign")
	p := e.mkTask(e.ws, la.ID, nil, "p")
	foreignTask := e.mkTask(e.ws2, foreign.ID, nil, "ft")

	newTask := func(listID uuid.UUID, parent *uuid.UUID) task.Task {
		return task.Task{ID: uuid.New(), WorkspaceID: e.ws, ListID: listID, ParentTaskID: parent, Title: "n",
			Status: task.StatusTodo, SortKey: "a1", ScheduleKind: task.ScheduleNone}
	}
	// subtask normalization: list follows the parent
	got, err := e.validateTask(nil, newTask(lb.ID, &p.ID), planner.OpCreate)
	if err != nil || got.ListID != la.ID {
		t.Fatalf("subtask must take parent's list: %v %+v", err, got)
	}
	_, err = e.validateTask(nil, newTask(dead.ID, nil), planner.OpCreate)
	wantCode(t, "list trashed", err, code(planner.CodeDeleted))
	_, err = e.validateTask(nil, newTask(foreign.ID, nil), planner.OpCreate)
	wantCode(t, "list other ws", err, code(planner.CodeForbidden))
	_, err = e.validateTask(nil, newTask(la.ID, &foreignTask.ID), planner.OpCreate)
	wantCode(t, "parent other ws", err, code(planner.CodeForbidden))
	_, err = e.validateTask(nil, newTask(la.ID, ptr(uuid.New())), planner.OpCreate)
	wantCode(t, "parent missing", err, code(planner.CodeNotFound))
	dup := newTask(la.ID, nil)
	dup.ID = foreignTask.ID
	_, err = e.validateTask(nil, dup, planner.OpCreate)
	wantCode(t, "id of other ws", err, code(planner.CodeInvalid))
	if _, ok, _ := e.tasksC.Load(e.ctx, e.tx, e.ws, foreignTask.ID); ok {
		t.Fatal("cross-workspace load must be not found")
	}

	// completion stamping
	prev := e.loadTask(p.ID)
	done := prev
	done.Status = task.StatusDone
	got, err = e.validateTask(&prev, done, planner.OpUpdate)
	if err != nil || got.CompletedAt == nil || !got.CompletedAt.Equal(e.now) {
		t.Fatalf("completed_at: %v %+v", err, got)
	}
	// backlog + schedule becomes todo
	bl := prev
	bl.Status = task.StatusBacklog
	bl.ScheduleKind = task.ScheduleAllDay
	bl.StartDate, bl.EndDate = &task.Date{Year: 2026, Month: 5, Day: 1}, &task.Date{Year: 2026, Month: 5, Day: 1}
	got, err = e.validateTask(&prev, bl, planner.OpUpdate)
	if err != nil || got.Status != task.StatusTodo {
		t.Fatalf("backlog+schedule: %v %+v", err, got)
	}

	// purge with children / restore with trashed list in another batch
	child := e.mkTask(e.ws, la.ID, &p.ID, "child")
	_, err = e.validateTask(&prev, prev, planner.OpPurge)
	wantCode(t, "purge with children", err, code(planner.CodeHasChildren))
	_, err = e.validateTask(ptr(e.loadTask(child.ID)), e.loadTask(child.ID), planner.OpPurge)
	wantCode(t, "purge leaf", err, nil)
}

func TestTaskSubtreeDepth(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "L")
	var parent *uuid.UUID
	var chain []task.Task
	for i := 0; i < 8; i++ { // T1 > ... > T8 (T8 has 7 ancestors)
		x := e.mkTask(e.ws, l.ID, parent, "T")
		chain = append(chain, x)
		parent = &x.ID
	}
	root := e.mkTask(e.ws, l.ID, nil, "X")
	y := e.mkTask(e.ws, l.ID, &root.ID, "Y")
	_ = e.mkTask(e.ws, l.ID, &y.ID, "Z") // height 3
	move := func(to uuid.UUID) error {
		prev := e.loadTask(root.ID)
		next := prev
		next.ParentTaskID = &to
		_, err := e.validateTask(&prev, next, planner.OpUpdate)
		return err
	}
	wantCode(t, "height 3 under chain 7", move(chain[6].ID), nil)
	wantCode(t, "height 3 under chain 8", move(chain[7].ID), code(planner.CodeDepthExceeded))
	wantCode(t, "cycle", func() error {
		prev := e.loadTask(root.ID)
		next := prev
		next.ParentTaskID = &y.ID
		_, err := e.validateTask(&prev, next, planner.OpUpdate)
		return err
	}(), code(planner.CodeCycle))
}

func TestTaskWriteLoadEncode(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "L")
	start := e.now.Truncate(time.Second)
	x := task.Task{ID: uuid.New(), WorkspaceID: e.ws, ListID: l.ID, Title: "t", DescriptionMD: "d", Status: task.StatusDone,
		Priority: 3, SortKey: "a1", CompletedAt: &start, ScheduleKind: task.ScheduleTimed, StartAt: &start,
		EndAt: ptr(start.Add(time.Hour)), TZ: "Europe/Kyiv", CreatedAt: e.now, UpdatedAt: e.now}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpCreate, false); err != nil {
		t.Fatal(err)
	}
	got := e.loadTask(x.ID)
	if got.TZ != "Europe/Kyiv" || got.Priority != 3 || got.StartAt == nil || !got.StartAt.Equal(start) || got.StartDate != nil {
		t.Fatalf("loaded %+v", got)
	}
	// switch to all-day
	x.ScheduleKind, x.StartAt, x.EndAt, x.TZ = task.ScheduleAllDay, nil, nil, ""
	x.StartDate, x.EndDate = &task.Date{Year: 2026, Month: 5, Day: 1}, &task.Date{Year: 2026, Month: 5, Day: 2}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	got = e.loadTask(x.ID)
	if got.TZ != "" || got.StartAt != nil || got.StartDate == nil || got.StartDate.String() != "2026-05-01" || got.EndDate.String() != "2026-05-02" {
		t.Fatalf("loaded %+v", got)
	}
	b, err := e.tasksC.Encode(entity.TaskRow{Task: got})
	if err != nil || len(b) == 0 {
		t.Fatal(err)
	}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: got}, planner.OpPurge, true); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := e.tasksC.Load(e.ctx, e.tx, e.ws, x.ID); ok {
		t.Fatal("purged task still loads")
	}
}

func TestTaskRepeat(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "L")
	day := func(n int) *task.Date { return &task.Date{Year: 2026, Month: 5, Day: n} }
	x := task.Task{ID: uuid.New(), WorkspaceID: e.ws, ListID: l.ID, Title: "r", Status: task.StatusTodo, SortKey: "a1",
		ScheduleKind: task.ScheduleAllDay, StartDate: day(1), EndDate: day(1),
		RRule: "FREQ=WEEKLY;BYDAY=FR", RepeatMode: task.RepeatDue, Exdates: []task.Date{*day(8), *day(15)},
		CreatedAt: e.now, UpdatedAt: e.now}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpCreate, false); err != nil {
		t.Fatal(err)
	}
	got := e.loadTask(x.ID)
	if got.RRule != x.RRule || got.RepeatMode != task.RepeatDue || len(got.Exdates) != 2 || got.Exdates[1] != *day(15) {
		t.Fatalf("loaded %+v", got)
	}
	// an update replaces the list and the mode (the empty-mode default is the plain task below)
	x.RepeatMode, x.Exdates = task.RepeatCompletion, nil
	x.RRule = "FREQ=WEEKLY;INTERVAL=2"
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	if got = e.loadTask(x.ID); got.RepeatMode != task.RepeatCompletion || got.Exdates != nil || got.RRule != "FREQ=WEEKLY;INTERVAL=2" {
		t.Fatalf("updated %+v", got)
	}
	plain := e.mkTask(e.ws, l.ID, nil, "plain")
	if got = e.loadTask(plain.ID); got.RepeatMode != task.RepeatDue || got.RRule != "" || got.Exdates != nil {
		t.Fatalf("plain %+v", got)
	}

	// Normalize: a merge that clears the schedule clears the repeat
	prev := e.loadTask(x.ID)
	next := prev
	next.ScheduleKind, next.StartDate, next.EndDate = task.ScheduleNone, nil, nil
	norm, err := e.validateTask(&prev, next, planner.OpUpdate)
	if err != nil || norm.RRule != "" || norm.Exdates != nil || norm.RepeatMode != task.RepeatDue {
		t.Fatalf("schedule cleared: %v %+v", err, norm)
	}
	// a subtask repeats as a top-level task does (ADR 0068): a series nested keeps its rule, a subtask takes one
	nest := prev
	nest.ParentTaskID = &plain.ID
	if norm, err = e.validateTask(&prev, nest, planner.OpUpdate); err != nil || norm.RRule != prev.RRule || len(norm.Exdates) != len(prev.Exdates) {
		t.Fatalf("rule + parent: %v %+v", err, norm)
	}
	sub := e.mkTask(e.ws, l.ID, &plain.ID, "sub")
	subPrev := e.loadTask(sub.ID)
	subNext := subPrev
	subNext.ScheduleKind, subNext.StartDate, subNext.EndDate, subNext.RRule = task.ScheduleAllDay, day(1), day(1), "FREQ=DAILY"
	if norm, err = e.validateTask(&subPrev, subNext, planner.OpUpdate); err != nil {
		t.Fatalf("subtask gets a rule: %v", err)
	}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: norm}, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	if got = e.loadTask(sub.ID); got.RRule != "FREQ=DAILY" || got.ParentTaskID == nil || *got.ParentTaskID != plain.ID {
		t.Fatalf("repeating subtask %+v", got)
	}

	// the table's constraint is the backstop
	for name, sql := range map[string]string{
		"rule without a schedule": `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, rrule)
			VALUES ($1, $2, $3, 't', 'todo', 'a1', 'none', 'FREQ=DAILY')`,
		"exdates without a rule": `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, start_date, end_date, exdates)
			VALUES ($1, $2, $3, 't', 'todo', 'a1', 'all_day', '2026-05-01', '2026-05-01', '{2026-05-08}')`,
		"unknown mode": `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, repeat_mode)
			VALUES ($1, $2, $3, 't', 'todo', 'a1', 'none', 'sometimes')`,
	} {
		sp, err := e.tx.Begin(e.ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := sp.Exec(e.ctx, sql, uuid.New(), e.ws, l.ID); err == nil {
			t.Errorf("%s: the insert must fail", name)
		}
		if err := sp.Rollback(e.ctx); err != nil {
			t.Fatal(err)
		}
	}
}

// Reminders (M5c, spec §5.3, §5.4): the jsonb column round-trips both kinds in
// order ("[]" when empty); a merge that clears the schedule or switches its kind
// normalizes them (O2, A2); the table's constraint is the backstop.
func TestTaskRemindersStored(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "L")
	start := e.now.Truncate(time.Second)
	b := func(min int) reminder.Reminder { return reminder.Reminder{Kind: reminder.Timed, BeforeMin: min} }
	x := task.Task{ID: uuid.New(), WorkspaceID: e.ws, ListID: l.ID, Title: "r", Status: task.StatusTodo, SortKey: "a1",
		ScheduleKind: task.ScheduleTimed, StartAt: &start, EndAt: ptr(start.Add(time.Hour)), TZ: "Europe/Berlin",
		Reminders: []reminder.Reminder{b(30), b(15)}, CreatedAt: e.now, UpdatedAt: e.now}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpCreate, false); err != nil {
		t.Fatal(err)
	}
	stored := func(id uuid.UUID) string {
		t.Helper()
		var s string
		if err := e.tx.QueryRow(e.ctx, `SELECT reminders::text FROM task WHERE id = $1`, pgUUID(id)).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	if got := e.loadTask(x.ID); !reflect.DeepEqual(got.Reminders, x.Reminders) {
		t.Fatalf("loaded %+v", got.Reminders)
	}
	if s := stored(x.ID); s != `[{"before_min": 30}, {"before_min": 15}]` {
		t.Fatalf("stored %s", s)
	}
	plain := e.mkTask(e.ws, l.ID, nil, "plain")
	if s := stored(plain.ID); s != "[]" {
		t.Fatalf("no reminders are stored as [], got %s", s)
	}
	if got := e.loadTask(plain.ID); got.Reminders != nil {
		t.Fatalf("plain %+v", got.Reminders)
	}
	// an all-day list
	x.ScheduleKind, x.StartAt, x.EndAt, x.TZ = task.ScheduleAllDay, nil, nil, ""
	x.StartDate, x.EndDate = &task.Date{Year: 2026, Month: 5, Day: 1}, &task.Date{Year: 2026, Month: 5, Day: 1}
	x.Reminders = []reminder.Reminder{{Kind: reminder.AllDay, DaysBefore: 1, Minute: 540}, {Kind: reminder.AllDay, Minute: 0}}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	if got := e.loadTask(x.ID); !reflect.DeepEqual(got.Reminders, x.Reminders) {
		t.Fatalf("all-day loaded %+v", got.Reminders)
	}
	if s := stored(x.ID); s != `[{"minute": 540, "days_before": 1}, {"minute": 0, "days_before": 0}]` {
		t.Fatalf("stored %s", s)
	}

	// Normalize after the merge: the other kind is dropped, no schedule clears them
	prev := e.loadTask(x.ID)
	next := prev
	next.ScheduleKind, next.StartDate, next.EndDate = task.ScheduleTimed, nil, nil
	next.StartAt, next.EndAt, next.TZ = &start, ptr(start.Add(time.Hour)), "UTC"
	norm, err := e.validateTask(&prev, next, planner.OpUpdate)
	if err != nil || norm.Reminders != nil {
		t.Fatalf("kind switched: %v %+v", err, norm.Reminders)
	}
	next = prev
	next.ScheduleKind, next.StartDate, next.EndDate = task.ScheduleNone, nil, nil
	if norm, err = e.validateTask(&prev, next, planner.OpUpdate); err != nil || norm.Reminders != nil {
		t.Fatalf("schedule cleared: %v %+v", err, norm.Reminders)
	}
	next = prev
	next.Reminders = []reminder.Reminder{{Kind: reminder.AllDay, Minute: 0}, {Kind: reminder.AllDay, DaysBefore: 1, Minute: 540}}
	_, err = e.validateTask(&prev, next, planner.OpUpdate)
	wantCode(t, "unsorted", err, code(planner.CodeInvalid))

	// the table's constraints are the backstop
	for name, sql := range map[string]string{
		"reminders without a schedule": `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, reminders)
			VALUES ($1, $2, $3, 't', 'todo', 'a1', 'none', '[{"before_min": 15}]')`,
		"reminders not a list": `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, start_date, end_date, reminders)
			VALUES ($1, $2, $3, 't', 'todo', 'a1', 'all_day', '2026-05-01', '2026-05-01', '{"before_min": 15}')`,
		"six reminders": `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, start_date, end_date, reminders)
			VALUES ($1, $2, $3, 't', 'todo', 'a1', 'all_day', '2026-05-01', '2026-05-01', '[{},{},{},{},{},{}]')`,
	} {
		sp, err := e.tx.Begin(e.ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := sp.Exec(e.ctx, sql, uuid.New(), e.ws, l.ID); err == nil {
			t.Errorf("%s: the insert must fail", name)
		}
		if err := sp.Rollback(e.ctx); err != nil {
			t.Fatal(err)
		}
	}
	// a stored element of neither shape is an infrastructure error on load, never a reject
	if _, err := e.tx.Exec(e.ctx, `UPDATE task SET reminders = '[{"at": 5}]' WHERE id = $1`, pgUUID(x.ID)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := e.tasksC.Load(e.ctx, e.tx, e.ws, x.ID); err == nil {
		t.Fatal("a corrupt reminders column must fail the load")
	}
}

func TestTaskHeaderSortKey(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "L")
	x := task.Task{ID: uuid.New(), WorkspaceID: e.ws, ListID: l.ID, Title: "h", Status: task.StatusTodo, SortKey: "a1",
		HeaderSortKey: "a5", ScheduleKind: task.ScheduleNone, CreatedAt: e.now, UpdatedAt: e.now}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpCreate, false); err != nil {
		t.Fatal(err)
	}
	if got := e.loadTask(x.ID); got.HeaderSortKey != "a5" || got.SortKey != "a1" {
		t.Fatalf("loaded %+v", got)
	}
	x.HeaderSortKey = "a7"
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	if got := e.loadTask(x.ID); got.HeaderSortKey != "a7" {
		t.Fatalf("updated %+v", got)
	}
	if got := e.loadTask(e.mkTask(e.ws, l.ID, nil, "plain").ID); got.HeaderSortKey != "" {
		t.Fatalf("plain %+v", got)
	}
}

// goal_sort_key (ADR 0069) is stored and loaded as written, ” for a task created without one.
func TestTaskGoalSortKey(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "L")
	g := uuid.New()
	x := task.Task{ID: uuid.New(), WorkspaceID: e.ws, ListID: l.ID, Title: "s", Status: task.StatusTodo, SortKey: "a1",
		GoalID: &g, GoalSortKey: "a5", ScheduleKind: task.ScheduleNone, CreatedAt: e.now, UpdatedAt: e.now}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpCreate, false); err != nil {
		t.Fatal(err)
	}
	if got := e.loadTask(x.ID); got.GoalSortKey != "a5" || got.SortKey != "a1" {
		t.Fatalf("loaded %+v", got)
	}
	x.GoalSortKey = "a7"
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	if got := e.loadTask(x.ID); got.GoalSortKey != "a7" {
		t.Fatalf("updated %+v", got)
	}
	if got := e.loadTask(e.mkTask(e.ws, l.ID, nil, "plain").ID); got.GoalSortKey != "" {
		t.Fatalf("plain %+v", got)
	}
}

func coverOf(photo string) *cover.Cover {
	return &cover.Cover{Source: cover.Unsplash, Ref: "https://images.unsplash.com/photo-" + photo + "?ixid=abc&ixlib=rb-4.0.3",
		Color: "#c98a5a", FocusX: 50, FocusY: 40, PhotoID: photo, AuthorName: "Ana María", AuthorUsername: "ana_m"}
}

// The cover column (ADR 0020): written as canonical protojson, read back equal, replaced and
// cleared as a whole; the CHECK is the backstop; a corrupt stored value is an error, not a panic.
func TestTaskCover(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "L")
	stored := func(id uuid.UUID) *string {
		t.Helper()
		var s *string
		if err := e.tx.QueryRow(e.ctx, `SELECT cover::text FROM task WHERE id = $1`, id).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	x := task.Task{ID: uuid.New(), WorkspaceID: e.ws, ListID: l.ID, Title: "covered", Status: task.StatusTodo, SortKey: "a1",
		ScheduleKind: task.ScheduleNone, Cover: coverOf("one"), CreatedAt: e.now, UpdatedAt: e.now}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpCreate, false); err != nil {
		t.Fatal(err)
	}
	if got := e.loadTask(x.ID); got.Cover == nil || *got.Cover != *coverOf("one") {
		t.Fatalf("loaded %+v", got.Cover)
	}
	// the column holds the re-encoded message: proto names, enum by name, nothing else
	var same bool
	want, err := entity.CoverJSON(coverOf("one"))
	if err != nil {
		t.Fatal(err)
	}
	if err := e.tx.QueryRow(e.ctx, `SELECT cover = $2::jsonb FROM task WHERE id = $1`, x.ID, string(want)).Scan(&same); err != nil || !same {
		t.Fatalf("stored %v, want %s (%v)", *stored(x.ID), want, err)
	}
	if s := stored(x.ID); s == nil || *s != `{"ref": "https://images.unsplash.com/photo-one?ixid=abc&ixlib=rb-4.0.3", "color": "#c98a5a", "source": "COVER_SOURCE_UNSPLASH", "focus_x": 50, "focus_y": 40, "photo_id": "one", "author_name": "Ana María", "author_username": "ana_m"}` {
		t.Fatalf("stored text %v", *s)
	}
	// replace, then clear (NULL)
	x.Cover = coverOf("two")
	x.Cover.FocusX = 0
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	if got := e.loadTask(x.ID); got.Cover == nil || *got.Cover != *x.Cover {
		t.Fatalf("replaced %+v", got.Cover)
	}
	x.Cover = nil
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	if got := e.loadTask(x.ID); got.Cover != nil || stored(x.ID) != nil {
		t.Fatalf("cleared %+v", got.Cover)
	}

	// the largest valid cover fits the CHECK with room to spare
	big := &cover.Cover{Source: cover.Unsplash,
		Ref:   "https://images.unsplash.com/photo-1?ixid=" + strings.Repeat("%", 512-len("https://images.unsplash.com/photo-1?ixid=")),
		Color: "#FFFFFF", FocusX: 100, FocusY: 100, PhotoID: strings.Repeat("a", 64), AuthorUsername: strings.Repeat("b", 64),
		AuthorName: strings.Repeat("\U0001F600", 64) + strings.Repeat(`"`, 64)}
	y := e.mkTask(e.ws, l.ID, nil, "big")
	y.Cover = big
	if v, err := e.validateTask(&y, y, planner.OpUpdate); err != nil {
		t.Fatalf("the largest cover is valid: %v", err)
	} else if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: v}, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	if s := stored(y.ID); s == nil || len(*s) > 1600 {
		t.Fatalf("largest cover stored as %d bytes", len(*s))
	}
	if got := e.loadTask(y.ID); got.Cover == nil || *got.Cover != *big {
		t.Fatalf("big cover %+v", got.Cover)
	}

	// Validate refuses an UPLOAD (M5d) and an invalid cover; an update of a trashed task is DELETED
	up := y
	up.Cover = coverOf("three")
	up.Cover.Source = cover.Upload
	_, err = e.validateTask(&y, up, planner.OpUpdate)
	wantCode(t, "upload", err, code(planner.CodeInvalid))
	evil := y
	evil.Cover = coverOf("three")
	evil.Cover.Ref = "https://tracker.example/pixel.gif"
	_, err = e.validateTask(&y, evil, planner.OpUpdate)
	wantCode(t, "other host", err, code(planner.CodeInvalid))
	trashed := y
	trashed.DeletedAt = &e.now
	_, err = e.validateTask(&trashed, evil, planner.OpUpdate)
	wantCode(t, "trashed", err, code(planner.CodeDeleted))

	// the table's CHECK is the backstop
	ins := `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, cover)
		VALUES ($1, $2, $3, 't', 'todo', 'a1', 'none', $4::jsonb)`
	for name, v := range map[string]string{
		"array":     `[]`,
		"string":    `"https://images.unsplash.com/photo-1"`,
		"null json": `null`,
		"too large": `{"ref": "` + strings.Repeat("a", 2040) + `"}`,
	} {
		sp, err := e.tx.Begin(e.ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := sp.Exec(e.ctx, ins, uuid.New(), e.ws, l.ID, v); err == nil {
			t.Errorf("%s: the insert must fail", name)
		}
		if err := sp.Rollback(e.ctx); err != nil {
			t.Fatal(err)
		}
	}
	// a stored object the codec cannot decode is an error on load
	bad := uuid.New()
	if _, err := e.tx.Exec(e.ctx, ins, bad, e.ws, l.ID, `{"source": "COVER_SOURCE_UNSPLASH", "smuggled": 1}`); err != nil {
		t.Fatal(err)
	}
	if _, _, err := e.tasksC.Load(e.ctx, e.tx, e.ws, bad); err == nil {
		t.Fatal("a corrupt stored cover must be an error")
	}
}

// countingTx counts the statements a codec sends.
type countingTx struct {
	pgx.Tx
	n int
}

func (c *countingTx) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	c.n++
	return c.Tx.Exec(ctx, sql, args...)
}

func (c *countingTx) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	c.n++
	return c.Tx.Query(ctx, sql, args...)
}

func (c *countingTx) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	c.n++
	return c.Tx.QueryRow(ctx, sql, args...)
}

// A3: the reference bookkeeping costs nothing for a description without "att:" (before and
// after), nor for an UPDATE that leaves the description as it was; otherwise it keeps
// attachment_ref equal to the references.
func TestTaskCascadeReferences(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "L")
	x := e.mkTask(e.ws, l.ID, nil, "x")
	ctx := &countingTx{Tx: e.tx}
	cascade := func(prev, next task.Task, op planner.Op) []entity.Out {
		t.Helper()
		var p entity.Row
		if op != planner.OpCreate {
			p = entity.TaskRow{Task: prev}
		}
		out, err := e.tasksC.Cascade(e.ctx, ctx, e.ws, p, entity.TaskRow{Task: next}, op)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	with := func(md string) task.Task { y := x; y.DescriptionMD = md; return y }
	referring := with("att:" + uuid.NewString())
	renamed := referring
	renamed.Title = "renamed"
	for _, c := range []struct {
		name       string
		prev, next task.Task
		op         planner.Op
	}{
		{"create without references", task.Task{}, with("plain text"), planner.OpCreate},
		{"update without references", with("plain text"), with("other text"), planner.OpUpdate},
		{"update of another field", referring, renamed, planner.OpUpdate},
	} {
		ctx.n = 0
		if out := cascade(c.prev, c.next, c.op); out != nil || ctx.n != 0 {
			t.Fatalf("%s: %d statements, %v", c.name, ctx.n, out)
		}
	}
	a, b := uuid.New(), uuid.New()
	refs := func() []uuid.UUID {
		t.Helper()
		rows, err := e.tx.Query(e.ctx, `SELECT attachment_id FROM attachment_ref WHERE task_id = $1 AND workspace_id = $2`, x.ID, e.ws)
		if err != nil {
			t.Fatal(err)
		}
		got, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	ctx.n = 0
	cascade(with("plain"), with("![a](att:"+a.String()+") [b](att:"+b.String()+"?w=50)"), planner.OpUpdate)
	if got := refs(); len(got) != 2 || ctx.n == 0 {
		t.Fatalf("references after adding two: %v (%d statements)", got, ctx.n)
	}
	cascade(with("![a](att:"+a.String()+") [b](att:"+b.String()+"?w=50)"), with("`att:"+b.String()+"`"), planner.OpUpdate)
	if got := refs(); len(got) != 1 || got[0] != b {
		t.Fatalf("references after removing a: %v", got)
	}
	cascade(with("`att:"+b.String()+"`"), with("ATT:"+strings.ToUpper(b.String())), planner.OpUpdate)
	if got := refs(); len(got) != 0 {
		t.Fatalf("references after removing all: %v", got)
	}
}

// A create by the system actor keeps the source's history (ADR 0037): created_at and, for a closed
// status, completed_at. A client create or any update carrying them is refused.
func TestTaskCreateHistory(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "L")
	created := e.now.Add(-400 * 24 * time.Hour).Truncate(time.Second)
	closed := e.now.Add(-300 * 24 * time.Hour).Truncate(time.Second)

	create := func(ctx context.Context, status pb.TaskStatus, paths ...string) (task.Task, error) {
		patch := &pb.Task{ListId: l.ID.String(), Title: "t", Status: status, SortKey: "a1",
			ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE,
			CreatedAt:    timestamppb.New(created), CompletedAt: timestamppb.New(closed)}
		mask := append([]string{"list_id", "title", "status", "sort_key", "schedule_kind"}, paths...)
		row, err := e.tasksC.Merge(nil, patch, mask, e.ws, uuid.New())
		if err != nil {
			return task.Task{}, err
		}
		out, err := e.tasksC.Validate(ctx, e.tx, e.ws, nil, row, planner.OpCreate, e.now)
		if err != nil {
			return task.Task{}, err
		}
		return out.(entity.TaskRow).Task, nil
	}
	sys := entity.WithSystem(e.ctx)

	for _, paths := range [][]string{{"created_at"}, {"completed_at"}, {"created_at", "completed_at"}} {
		_, err := create(e.ctx, pb.TaskStatus_TASK_STATUS_DONE, paths...)
		wantCode(t, "client create with "+strings.Join(paths, ","), err, code(planner.CodeInvalid))
		if err == nil || !strings.Contains(err.Error(), "server-owned") {
			t.Fatalf("want the server-owned refusal, got %v", err)
		}
	}

	got, err := create(sys, pb.TaskStatus_TASK_STATUS_DONE, "created_at", "completed_at")
	if err != nil {
		t.Fatal(err)
	}
	if !got.CreatedAt.Equal(created) || got.CompletedAt == nil || !got.CompletedAt.Equal(closed) {
		t.Fatalf("system create lost the history: created %v completed %v", got.CreatedAt, got.CompletedAt)
	}
	if !got.UpdatedAt.Equal(e.now) {
		t.Fatalf("updated_at = %v, want now", got.UpdatedAt)
	}

	got, err = create(sys, pb.TaskStatus_TASK_STATUS_DONE, "created_at")
	if err != nil {
		t.Fatal(err)
	}
	if !got.CreatedAt.Equal(created) || got.CompletedAt == nil || !got.CompletedAt.Equal(e.now) {
		t.Fatalf("closed without completed_at: created %v completed %v, want now", got.CreatedAt, got.CompletedAt)
	}

	got, err = create(sys, pb.TaskStatus_TASK_STATUS_TODO, "created_at", "completed_at")
	if err != nil {
		t.Fatal(err)
	}
	if got.CompletedAt != nil {
		t.Fatalf("an open create keeps completed_at %v", got.CompletedAt)
	}

	got, err = create(sys, pb.TaskStatus_TASK_STATUS_DONE)
	if err != nil {
		t.Fatal(err)
	}
	if !got.CreatedAt.Equal(e.now) || got.CompletedAt == nil || !got.CompletedAt.Equal(e.now) {
		t.Fatalf("a system create without the paths takes now: %v %v", got.CreatedAt, got.CompletedAt)
	}

	// An update, even the system's, cannot set them.
	cur := e.mkTask(e.ws, l.ID, nil, "existing")
	for _, path := range []string{"created_at", "completed_at"} {
		_, err := e.tasksC.Merge(entity.TaskRow{Task: cur}, &pb.Task{CreatedAt: timestamppb.New(created), CompletedAt: timestamppb.New(closed)},
			[]string{path}, e.ws, cur.ID)
		wantCode(t, "update with "+path, err, code(planner.CodeInvalid))
	}
}

// pinned (ADR 0102) is stored and loaded as written, false for a task created without it; the codec's Validate clears it with
// the conversion to a task.
func TestTaskPinned(t *testing.T) {
	e := newEnv(t)
	l := e.mkList(e.ws, nil, "L")
	x := task.Task{ID: uuid.New(), WorkspaceID: e.ws, ListID: l.ID, Title: "n", Status: task.StatusNote, SortKey: "a1",
		Pinned: true, ScheduleKind: task.ScheduleNone, CreatedAt: e.now, UpdatedAt: e.now}
	if err := e.tasksC.Write(e.ctx, e.tx, entity.TaskRow{Task: x}, planner.OpCreate, false); err != nil {
		t.Fatal(err)
	}
	if got := e.loadTask(x.ID); !got.Pinned || got.Status != task.StatusNote {
		t.Fatalf("loaded %+v", got)
	}
	prev, _, err := e.tasksC.Load(e.ctx, e.tx, e.ws, x.ID)
	if err != nil {
		t.Fatal(err)
	}
	next := x
	next.Status = task.StatusTodo
	row, err := e.tasksC.Validate(e.ctx, e.tx, e.ws, prev, entity.TaskRow{Task: next}, planner.OpUpdate, e.now)
	if err != nil || row.(entity.TaskRow).Pinned {
		t.Fatalf("converted: %v %+v", err, row)
	}
	if err := e.tasksC.Write(e.ctx, e.tx, row, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	if got := e.loadTask(x.ID); got.Pinned {
		t.Fatalf("still pinned %+v", got)
	}
	if got := e.loadTask(e.mkTask(e.ws, l.ID, nil, "plain").ID); got.Pinned {
		t.Fatalf("plain %+v", got)
	}
}

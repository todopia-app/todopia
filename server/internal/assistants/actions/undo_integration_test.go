//go:build integration

package actions_test

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/planner/tasktag"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

// racer completes another undo of the same action right before it passes the push on: the undo it serves has read the
// action and its rows already, as the loser of two undos at once has.
type racer struct {
	e    *env
	id   uuid.UUID
	done bool
}

func (r *racer) Apply(ctx context.Context, ws, user uuid.UUID, muts []*pb.Mutation) ([]*pb.MutationResult, error) {
	if !r.done {
		r.done = true
		if _, err := r.e.undo(r.id); err != nil {
			r.e.t.Fatalf("the winning undo: %v", err)
		}
	}
	return r.e.eng.Apply(ctx, ws, user, muts)
}

// pushes counts the undo's pushes on its way to the engine.
type pushes struct {
	eng *engine.Engine
	mu  sync.Mutex
	n   int
}

func (p *pushes) Apply(ctx context.Context, ws, user uuid.UUID, muts []*pb.Mutation) ([]*pb.MutationResult, error) {
	p.mu.Lock()
	p.n++
	p.mu.Unlock()
	return p.eng.Apply(ctx, ws, user, muts)
}

// sent records every mutation the undo sends on its way to the engine.
type sent struct {
	eng  *engine.Engine
	muts []*pb.Mutation
}

func (s *sent) Apply(ctx context.Context, ws, user uuid.UUID, muts []*pb.Mutation) ([]*pb.MutationResult, error) {
	s.muts = append(s.muts, muts...)
	return s.eng.Apply(ctx, ws, user, muts)
}

// undo undoes action id as the account from Settings (any of its actions).
func (e *env) undo(id uuid.UUID) (actions.Outcome, error) {
	return actions.Undo(e.ctx, e.pool, e.eng, e.clk.now(), e.user, id, actions.Only{})
}

// record pushes muts as one assistant action and returns its id.
func (e *env) record(muts ...*pb.Mutation) uuid.UUID {
	e.t.Helper()
	m := e.meta("update_tasks", "Changed tasks")
	wantAcks(e.t, e.apply(actions.WithMeta(e.ctx, m), muts...))
	return m.ID
}

// task reads a task's title, status, start date, deleted and trash batch.
type taskState struct {
	title, status string
	start         *time.Time
	deleted       bool
	batch         *uuid.UUID
}

func (e *env) task(id uuid.UUID) (taskState, bool) {
	e.t.Helper()
	var s taskState
	var deleted *time.Time
	err := e.pool.QueryRow(e.ctx, `SELECT title, status, start_date, deleted_at, trash_batch_id FROM task WHERE id = $1`, id).
		Scan(&s.title, &s.status, &s.start, &deleted, &s.batch)
	if errors.Is(err, pgx.ErrNoRows) {
		return s, false
	}
	if err != nil {
		e.t.Fatal(err)
	}
	s.deleted = deleted != nil
	return s, true
}

func (e *env) mustTask(id uuid.UUID) taskState {
	e.t.Helper()
	s, ok := e.task(id)
	if !ok {
		e.t.Fatalf("task %s is gone", id)
	}
	return s
}

func (e *env) undoneAt(id uuid.UUID) *time.Time { return e.load(id).UndoneAt }

func (e *env) count(sql string, args ...any) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, sql, args...).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func taskUpdate(id uuid.UUID, t *pb.Task, paths ...string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: &fieldmaskpb.FieldMask{Paths: paths}, Patch: &pb.Mutation_Task{Task: t}}
}

func allDayOn(id uuid.UUID, day string) *pb.Mutation {
	return taskUpdate(id, &pb.Task{ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, StartDate: day, EndDate: day},
		"schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz")
}

func newTag(id uuid.UUID, name string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TAG, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("name", "color", "sort_key"), Patch: &pb.Mutation_Tag{Tag: &pb.Tag{Name: name, Color: "red", SortKey: "a1"}}}
}

func linkOf(taskID, tagID uuid.UUID) *pb.Mutation {
	id := tasktag.LinkID(taskID, tagID)
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK_TAG, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("task_id", "tag_id"), Patch: &pb.Mutation_TaskTag{TaskTag: &pb.TaskTag{Id: id.String(), TaskId: taskID.String(), TagId: tagID.String()}}}
}

func unlinkOf(taskID, tagID uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK_TAG, Id: tasktag.LinkID(taskID, tagID).String(),
		Op: pb.Op_OP_PURGE}
}

func trashTag(id, batch uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TAG, Id: id.String(), Op: pb.Op_OP_DELETE,
		TrashBatchId: batch.String()}
}

func wantOutcomeIs(t *testing.T, got actions.Outcome, undone, kept int, titles ...string) {
	t.Helper()
	if titles == nil {
		titles = []string{}
	}
	if got.Undone != undone || got.Kept != kept || !slices.Equal(got.KeptTitles, titles) {
		t.Fatalf("outcome %+v, want undone %d, kept %d %v", got, undone, kept, titles)
	}
}

// Each kind of change an assistant makes is undone through the engine, as the person: a create goes to Trash with
// what it created inside it (one batch), an update's groups go back (one the person changed since is kept, counted), a
// move to Trash is restored, a restore trashed again, a tag's deletion restored with its links, an unlink linked again.
// The undo marks the action undone and is no action itself.
func TestUndoEndToEnd(t *testing.T) {
	t.Parallel()
	t.Run("create", func(t *testing.T) {
		e := newEnv(t)
		trip, pack, travel := uuid.New(), uuid.New(), uuid.New()
		id := e.record(newTag(travel, "travel"), createTask(trip, e.inbox, "Trip"), createSubtask(pack, trip, e.inbox, "Pack"), linkOf(pack, travel))
		wantAcks(t, e.apply(e.ctx, renameTask(trip, "Trip to Rome"))) // the person's edit since
		actionsBefore := e.actionCount()

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 3, 0)
		tr, pk := e.mustTask(trip), e.mustTask(pack)
		if !tr.deleted || !pk.deleted || tr.batch == nil || pk.batch == nil || *tr.batch != *pk.batch || tr.title != "Trip to Rome" {
			t.Fatalf("trip %+v, pack %+v: want both in Trash in one batch, the person's title kept", tr, pk)
		}
		if e.count(`SELECT count(*) FROM tag WHERE id = $1 AND deleted_at IS NOT NULL`, travel) != 1 ||
			e.count(`SELECT count(*) FROM task_tag WHERE id = $1`, tasktag.LinkID(pack, travel)) != 1 {
			t.Fatal("want the tag in Trash and the link kept with its task")
		}
		if e.undoneAt(id) == nil || e.actionCount() != actionsBefore {
			t.Fatal("want the action marked undone and no new action")
		}
	})

	t.Run("update", func(t *testing.T) {
		e := newEnv(t)
		report, gym := uuid.New(), uuid.New()
		wantAcks(t, e.apply(e.ctx, createTask(report, e.inbox, "Report"), createTask(gym, e.inbox, "Gym"), allDayOn(gym, "2026-12-14")))
		id := e.record(taskUpdate(report, &pb.Task{Title: "Q4 report", Priority: 3}, "title", "priority"), allDayOn(gym, "2026-12-15"))
		// The person stretches the gym day since: one field of the schedule.
		wantAcks(t, e.apply(e.ctx, taskUpdate(gym, &pb.Task{EndDate: "2026-12-16"}, "end_date")))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 1, 1, "Gym")
		var title string
		var priority int
		if err := e.pool.QueryRow(e.ctx, `SELECT title, priority FROM task WHERE id = $1`, report).Scan(&title, &priority); err != nil {
			t.Fatal(err)
		}
		if title != "Report" || priority != 0 {
			t.Fatalf("report %q priority %d, want both back", title, priority)
		}
		var start, end time.Time
		if err := e.pool.QueryRow(e.ctx, `SELECT start_date, end_date FROM task WHERE id = $1`, gym).Scan(&start, &end); err != nil {
			t.Fatal(err)
		}
		if start.Format(time.DateOnly) != "2026-12-15" || end.Format(time.DateOnly) != "2026-12-16" {
			t.Fatalf("gym %s..%s, want the person's schedule kept whole", start, end)
		}
	})

	t.Run("trash and restore", func(t *testing.T) {
		e := newEnv(t)
		old, back := uuid.New(), uuid.New()
		batch := uuid.New()
		wantAcks(t, e.apply(e.ctx, createTask(old, e.inbox, "Old"), createTask(back, e.inbox, "Back"), trashTask(back, batch)))
		trashed := e.record(trashTask(old, uuid.New()))
		restored := e.record(restoreTask(back, batch))

		if _, err := e.undo(trashed); err != nil {
			t.Fatal(err)
		}
		if s := e.mustTask(old); s.deleted {
			t.Fatalf("old %+v, want restored", s)
		}
		if _, err := e.undo(restored); err != nil {
			t.Fatal(err)
		}
		if s := e.mustTask(back); !s.deleted || s.batch == nil || *s.batch == batch {
			t.Fatalf("back %+v, want in Trash again, in a new batch", s)
		}
	})

	t.Run("tags", func(t *testing.T) {
		e := newEnv(t)
		report, job, home := uuid.New(), uuid.New(), uuid.New()
		wantAcks(t, e.apply(e.ctx, createTask(report, e.inbox, "Report"), newTag(job, "job"), newTag(home, "home"), linkOf(report, job), linkOf(report, home)))
		id := e.record(trashTag(job, uuid.New()), unlinkOf(report, home))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 2, 0)
		if e.count(`SELECT count(*) FROM tag WHERE id = $1 AND deleted_at IS NULL`, job) != 1 ||
			e.count(`SELECT count(*) FROM task_tag WHERE id = ANY($1)`, []uuid.UUID{tasktag.LinkID(report, job), tasktag.LinkID(report, home)}) != 2 {
			t.Fatal("want the tag back with its link and the removed link made again")
		}
	})

	// Review Focus 3: a task the person moved to Trash after the assistant changed it stays there, its change kept.
	t.Run("trashed since", func(t *testing.T) {
		e := newEnv(t)
		draft := uuid.New()
		wantAcks(t, e.apply(e.ctx, createTask(draft, e.inbox, "Draft")))
		id := e.record(renameTask(draft, "Final"))
		wantAcks(t, e.apply(e.ctx, trashTask(draft, uuid.New())))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 0, 1, "Final")
		if s := e.mustTask(draft); !s.deleted || s.title != "Final" {
			t.Fatalf("draft %+v, want still in Trash as it was", s)
		}
		if e.undoneAt(id) == nil {
			t.Fatal("an undo that kept everything still marks the action undone")
		}
	})
}

func newList(id uuid.UUID, name string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("name", "color", "sort_key", "kind"), Patch: &pb.Mutation_List{List: &pb.List{Name: name, Color: "blue", SortKey: "a5",
			Kind: pb.ListKind_LIST_KIND_CUSTOM}}}
}

// A list, a parent task or a tag the assistant created or restored that the person filled since — a task put into the
// list, a subtask added, their own task tagged — is kept, counted with its title, never moved to Trash with the
// person's rows; what the assistant created inside it still goes (ruling R50).
func TestUndoKeepsContainersThePersonFilled(t *testing.T) {
	t.Parallel()
	t.Run("list", func(t *testing.T) {
		e := newEnv(t)
		q1, plan, mine := uuid.New(), uuid.New(), uuid.New()
		id := e.record(newList(q1, "Q1"), createTask(plan, q1, "Plan"))
		wantAcks(t, e.apply(e.ctx, createTask(mine, q1, "Mine")))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 1, 1, "Q1")
		if e.count(`SELECT count(*) FROM list WHERE id = $1 AND deleted_at IS NULL`, q1) != 1 || e.mustTask(mine).deleted || !e.mustTask(plan).deleted {
			t.Fatal("want Q1 and the person's task live, the assistant's task in Trash")
		}
	})

	t.Run("parent task", func(t *testing.T) {
		e := newEnv(t)
		trip, pack, tickets := uuid.New(), uuid.New(), uuid.New()
		id := e.record(createTask(trip, e.inbox, "Trip"), createSubtask(pack, trip, e.inbox, "Pack"))
		wantAcks(t, e.apply(e.ctx, createSubtask(tickets, pack, e.inbox, "Tickets"))) // under the assistant's subtask

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 0, 2, "Trip", "Pack")
		if e.mustTask(trip).deleted || e.mustTask(pack).deleted || e.mustTask(tickets).deleted {
			t.Fatal("want Trip, Pack and the person's subtask live")
		}
	})

	t.Run("tag", func(t *testing.T) {
		e := newEnv(t)
		travel, report, mine := uuid.New(), uuid.New(), uuid.New()
		wantAcks(t, e.apply(e.ctx, createTask(report, e.inbox, "Report"), createTask(mine, e.inbox, "Mine")))
		// The assistant renames the person's task and tags it with the tag it creates; the person tags it too, since.
		id := e.record(newTag(travel, "travel"), renameTask(report, "Q4 report"), linkOf(report, travel))
		wantAcks(t, e.apply(e.ctx, linkOf(mine, travel)))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 1, 1, "travel")
		if e.count(`SELECT count(*) FROM tag WHERE id = $1 AND deleted_at IS NULL`, travel) != 1 ||
			e.count(`SELECT count(*) FROM task_tag WHERE id = $1`, tasktag.LinkID(mine, travel)) != 1 ||
			e.count(`SELECT count(*) FROM task_tag WHERE id = $1`, tasktag.LinkID(report, travel)) != 0 {
			t.Fatal("want the tag live with the person's link, the assistant's link gone")
		}

		// Without the person's own link, the tag goes to Trash with the rest.
		e2 := newEnv(t)
		wantAcks(t, e2.apply(e2.ctx, createTask(report, e2.inbox, "Report")))
		id = e2.record(newTag(travel, "travel"), linkOf(report, travel))
		wantAcks(t, e2.apply(e2.ctx, linkOf(report, travel), renameTask(report, "Report!"))) // nothing new on the tag
		out, err = e2.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		if e2.count(`SELECT count(*) FROM tag WHERE id = $1 AND deleted_at IS NOT NULL`, travel) != 1 {
			t.Fatalf("outcome %+v: want the tag in Trash", out)
		}
	})

	t.Run("restored task", func(t *testing.T) {
		e := newEnv(t)
		project, step, added := uuid.New(), uuid.New(), uuid.New()
		batch := uuid.New()
		wantAcks(t, e.apply(e.ctx, createTask(project, e.inbox, "Project"), createSubtask(step, project, e.inbox, "Step"), trashTask(project, batch)))
		id := e.record(restoreTask(project, batch))
		wantAcks(t, e.apply(e.ctx, createSubtask(added, project, e.inbox, "Added")))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 0, 1, "Project")
		if e.mustTask(project).deleted || e.mustTask(step).deleted || e.mustTask(added).deleted {
			t.Fatal("want the project, its restored step and the person's subtask live")
		}

		// The rows the restore brought back are its own: with nothing added, the project goes to Trash again with them.
		e2 := newEnv(t)
		wantAcks(t, e2.apply(e2.ctx, createTask(project, e2.inbox, "Project"), createSubtask(step, project, e2.inbox, "Step"), trashTask(project, batch)))
		id = e2.record(restoreTask(project, batch))
		out, err = e2.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 1, 0)
		if !e2.mustTask(project).deleted || !e2.mustTask(step).deleted {
			t.Fatal("want the project and its step in Trash again")
		}
	})
}

// listUnder is newList nested in parent.
func listUnder(id, parent uuid.UUID, name string) *pb.Mutation {
	m := newList(id, name)
	m.Mask.Paths = append(m.Mask.Paths, "parent_id")
	m.GetList().ParentId = parent.String()
	return m
}

// moveList nests list id in parent at sortKey: manage_lists' move, one UPDATE of the list's place.
func moveList(id, parent uuid.UUID, sortKey string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask("parent_id", "sort_key"), Patch: &pb.Mutation_List{List: &pb.List{ParentId: parent.String(), SortKey: sortKey}}}
}

// moveTask puts task id into list, under parent unless uuid.Nil, at sortKey: update_tasks' move, one UPDATE of the
// task's place (the engine moves its subtasks to the list).
func moveTask(id, list, parent uuid.UUID, sortKey string) *pb.Mutation {
	t := &pb.Task{ListId: list.String(), SortKey: sortKey}
	if parent != uuid.Nil {
		t.ParentTaskId = parent.String()
	}
	return taskUpdate(id, t, "list_id", "parent_task_id", "sort_key")
}

// listAt reads a list's parent (uuid.Nil at the top level) and whether it is in Trash.
func (e *env) listAt(id uuid.UUID) (parent uuid.UUID, deleted bool) {
	e.t.Helper()
	var p *uuid.UUID
	var d *time.Time
	if err := e.pool.QueryRow(e.ctx, `SELECT parent_id, deleted_at FROM list WHERE id = $1`, id).Scan(&p, &d); err != nil {
		e.t.Fatal(err)
	}
	if p != nil {
		parent = *p
	}
	return parent, d != nil
}

// placeOf reads a task's list and parent (uuid.Nil at its list's top level).
func (e *env) placeOf(id uuid.UUID) (list, parent uuid.UUID) {
	e.t.Helper()
	var p *uuid.UUID
	if err := e.pool.QueryRow(e.ctx, `SELECT list_id, parent_task_id FROM task WHERE id = $1`, id).Scan(&list, &p); err != nil {
		e.t.Fatal(err)
	}
	if p != nil {
		parent = *p
	}
	return list, parent
}

// A row of the person's the action moved into a list or a task it created goes back out with everything below it — a
// list with its tasks and its own lists, a task with its subtasks (in the container's list since, the engine moving
// them with it) —, so the container it leaves is empty and goes to Trash, nothing of the person's with it (ruling R50,
// ledger I1). One the person moved within the container since stays there, with what is below it, and so does the
// container.
func TestUndoMovedInRowsLeaveTheirContainer(t *testing.T) {
	t.Parallel()
	t.Run("list", func(t *testing.T) {
		// One manage_lists call: Work created, the person's Projects (its task and subtask, its own list) moved into it.
		e := newEnv(t)
		projects, archive, spec, detail, work := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
		wantAcks(t, e.apply(e.ctx, newList(projects, "Projects"), listUnder(archive, projects, "Archive"), createTask(spec, projects, "Spec"),
			createSubtask(detail, spec, projects, "Detail")))
		id := e.record(newList(work, "Work"), moveList(projects, work, "a1"))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 2, 0)
		if _, deleted := e.listAt(work); !deleted {
			t.Fatal("want Work in Trash")
		}
		if parent, deleted := e.listAt(projects); deleted || parent != uuid.Nil {
			t.Fatalf("Projects under %s, deleted %v: want it back at the top level", parent, deleted)
		}
		if parent, deleted := e.listAt(archive); deleted || parent != projects {
			t.Fatalf("Archive under %s, deleted %v: want it live in Projects", parent, deleted)
		}
		if e.mustTask(spec).deleted || e.mustTask(detail).deleted {
			t.Fatal("want the person's tasks live")
		}
	})

	t.Run("task into a list", func(t *testing.T) {
		e := newEnv(t)
		report, draft, notes, work := uuid.New(), uuid.New(), uuid.New(), uuid.New()
		wantAcks(t, e.apply(e.ctx, createTask(report, e.inbox, "Report"), createSubtask(draft, report, e.inbox, "Draft"),
			createSubtask(notes, draft, e.inbox, "Notes")))
		id := e.record(newList(work, "Work"), moveTask(report, work, uuid.Nil, "a2"))
		if list, _ := e.placeOf(notes); list != work {
			t.Fatalf("the moved task's sub-subtask in %s, want in Work with it", list)
		}

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 2, 0)
		if _, deleted := e.listAt(work); !deleted {
			t.Fatal("want Work in Trash")
		}
		for _, x := range []uuid.UUID{report, draft, notes} {
			if list, _ := e.placeOf(x); list != e.inbox || e.mustTask(x).deleted {
				t.Fatalf("%s in %s, deleted %v: want it live in the Inbox", e.mustTask(x).title, list, e.mustTask(x).deleted)
			}
		}
	})

	t.Run("task under a task", func(t *testing.T) {
		e := newEnv(t)
		report, draft, trip := uuid.New(), uuid.New(), uuid.New()
		wantAcks(t, e.apply(e.ctx, createTask(report, e.inbox, "Report"), createSubtask(draft, report, e.inbox, "Draft")))
		id := e.record(createTask(trip, e.inbox, "Trip"), moveTask(report, e.inbox, trip, "a2"))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 2, 0)
		if !e.mustTask(trip).deleted || e.mustTask(report).deleted || e.mustTask(draft).deleted {
			t.Fatal("want Trip in Trash, the person's Report and its subtask live")
		}
		if _, parent := e.placeOf(report); parent != uuid.Nil {
			t.Fatalf("Report under %s, want it back at the top level", parent)
		}
	})

	t.Run("moved within since", func(t *testing.T) {
		// Work and Sub (in Work) created, Projects moved into Work; the person nests Projects in Sub since.
		e := newEnv(t)
		projects, spec, work, sub := uuid.New(), uuid.New(), uuid.New(), uuid.New()
		wantAcks(t, e.apply(e.ctx, newList(projects, "Projects"), createTask(spec, projects, "Spec")))
		id := e.record(newList(work, "Work"), listUnder(sub, work, "Sub"), moveList(projects, work, "a1"))
		wantAcks(t, e.apply(e.ctx, moveList(projects, sub, "a1")))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 0, 3, "Work", "Sub", "Projects")
		_, workDeleted := e.listAt(work)
		_, subDeleted := e.listAt(sub)
		if parent, deleted := e.listAt(projects); workDeleted || subDeleted || deleted || parent != sub || e.mustTask(spec).deleted {
			t.Fatal("want Work, Sub, Projects in Sub and its task live")
		}

		// A task with its subtask moved into Work, then under the assistant's task in Work by the person.
		e2 := newEnv(t)
		report, draft, plan := uuid.New(), uuid.New(), uuid.New()
		wantAcks(t, e2.apply(e2.ctx, createTask(report, e2.inbox, "Report"), createSubtask(draft, report, e2.inbox, "Draft")))
		id = e2.record(newList(work, "Work"), createTask(plan, work, "Plan"), moveTask(report, work, uuid.Nil, "a2"))
		wantAcks(t, e2.apply(e2.ctx, moveTask(report, work, plan, "a1")))

		out, err = e2.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 0, 3, "Work", "Plan", "Report")
		_, workDeleted = e2.listAt(work)
		if _, parent := e2.placeOf(report); workDeleted || e2.mustTask(plan).deleted || e2.mustTask(report).deleted || e2.mustTask(draft).deleted || parent != plan {
			t.Fatal("want Work, Plan, Report under Plan and its subtask live")
		}
	})
}

// A row the action moved into a container it created whose move back the engine would refuse — the container it was
// in is in Trash since, below the row now (a cycle), or too deep for it — keeps its place: no move back is sent, the
// row counts kept with its title, the container holds it and is kept, and the rest of the action is undone (review
// I-1, the coordinator's ruling: what the person changed since stays as they made it). It is never moved to Trash with
// the person's rows in it.
func TestUndoMovedInRowWhoseMoveBackIsRefused(t *testing.T) {
	t.Parallel()
	trashList := func(id uuid.UUID) *pb.Mutation {
		return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: id.String(), Op: pb.Op_OP_DELETE,
			TrashBatchId: uuid.NewString()}
	}
	// stays checks Work live with Projects in it and the action marked undone.
	stays := func(e *env, id, work, projects uuid.UUID) {
		t.Helper()
		_, workDeleted := e.listAt(work)
		if parent, deleted := e.listAt(projects); workDeleted || deleted || parent != work || e.undoneAt(id) == nil {
			t.Fatalf("Work deleted %v, Projects under %s deleted %v: want both live, Projects in Work, the action undone", workDeleted, parent, deleted)
		}
	}

	t.Run("old container in Trash since", func(t *testing.T) {
		e := newEnv(t)
		old, projects, spec, work := uuid.New(), uuid.New(), uuid.New(), uuid.New()
		wantAcks(t, e.apply(e.ctx, newList(old, "Old"), listUnder(projects, old, "Projects"), createTask(spec, projects, "Spec")))
		id := e.record(newList(work, "Work"), moveList(projects, work, "a1"))
		wantAcks(t, e.apply(e.ctx, trashList(old)))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 0, 2, "Work", "Projects")
		stays(e, id, work, projects)
		if e.mustTask(spec).deleted {
			t.Fatal("want the person's task live")
		}
	})

	t.Run("old container below it since", func(t *testing.T) {
		e := newEnv(t)
		old, projects, spec, work := uuid.New(), uuid.New(), uuid.New(), uuid.New()
		wantAcks(t, e.apply(e.ctx, newList(old, "Old"), listUnder(projects, old, "Projects"), createTask(spec, projects, "Spec")))
		id := e.record(newList(work, "Work"), moveList(projects, work, "a1"))
		wantAcks(t, e.apply(e.ctx, moveList(old, projects, "a2")))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 0, 2, "Work", "Projects")
		stays(e, id, work, projects)
		if parent, deleted := e.listAt(old); deleted || parent != projects || e.mustTask(spec).deleted {
			t.Fatal("want Old live in Projects and the person's task live")
		}
	})

	t.Run("too deep for its old place since", func(t *testing.T) {
		// Projects (with Sub) sat on the ninth level, as deep as two levels go; the person adds a level below Sub since.
		e := newEnv(t)
		var muts []*pb.Mutation
		parent := uuid.Nil
		for range 8 {
			l := uuid.New()
			if parent == uuid.Nil {
				muts = append(muts, newList(l, "Level"))
			} else {
				muts = append(muts, listUnder(l, parent, "Level"))
			}
			parent = l
		}
		projects, sub, deeper, work := uuid.New(), uuid.New(), uuid.New(), uuid.New()
		wantAcks(t, e.apply(e.ctx, append(muts, listUnder(projects, parent, "Projects"), listUnder(sub, projects, "Sub"))...))
		id := e.record(newList(work, "Work"), moveList(projects, work, "a1"))
		wantAcks(t, e.apply(e.ctx, listUnder(deeper, sub, "Deeper")))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 0, 2, "Work", "Projects")
		stays(e, id, work, projects)
		if _, deleted := e.listAt(deeper); deleted {
			t.Fatal("want the person's lists live")
		}
	})

	t.Run("task under a task in Trash since", func(t *testing.T) {
		e := newEnv(t)
		plan, report, draft, trip := uuid.New(), uuid.New(), uuid.New(), uuid.New()
		wantAcks(t, e.apply(e.ctx, createTask(plan, e.inbox, "Plan"), createSubtask(report, plan, e.inbox, "Report"),
			createSubtask(draft, report, e.inbox, "Draft")))
		id := e.record(createTask(trip, e.inbox, "Trip"), moveTask(report, e.inbox, trip, "a2"))
		wantAcks(t, e.apply(e.ctx, trashTask(plan, uuid.New())))

		out, err := e.undo(id)
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 0, 2, "Trip", "Report")
		if _, parent := e.placeOf(report); e.mustTask(trip).deleted || e.mustTask(report).deleted || e.mustTask(draft).deleted || parent != trip ||
			e.undoneAt(id) == nil {
			t.Fatal("want Trip, Report under it and its subtask live, the action undone")
		}
	})

	t.Run("the rest of the action is undone", func(t *testing.T) {
		// The same call also created a task in the Inbox: it goes to Trash, while Projects keeps its place in Work.
		e := newEnv(t)
		old, projects, spec, work, note := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
		wantAcks(t, e.apply(e.ctx, newList(old, "Old"), listUnder(projects, old, "Projects"), createTask(spec, projects, "Spec")))
		id := e.record(newList(work, "Work"), moveList(projects, work, "a1"), createTask(note, e.inbox, "Note"))
		wantAcks(t, e.apply(e.ctx, trashList(old)))

		rec := &sent{eng: e.eng}
		out, err := actions.Undo(e.ctx, e.pool, rec, e.clk.now(), e.user, id, actions.Only{})
		if err != nil {
			t.Fatal(err)
		}
		wantOutcomeIs(t, out, 1, 2, "Work", "Projects")
		stays(e, id, work, projects)
		if len(rec.muts) != 1 || rec.muts[0].GetId() != note.String() || rec.muts[0].GetOp() != pb.Op_OP_DELETE {
			t.Fatalf("sent %v: want only Note's move to Trash, no move back of Projects", rec.muts)
		}
		if !e.mustTask(note).deleted || e.mustTask(spec).deleted {
			t.Fatal("want the assistant's Note in Trash and the person's task live")
		}
	})
}

// An action is undone once: a second undo is refused (two at once: TestUndoLoserOfARace). An undo with nothing to
// send (everything kept) marks the action the same way.
func TestUndoTwiceRefused(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := uuid.New()
	first := e.record(createTask(a, e.inbox, "A"))
	if _, err := e.undo(first); err != nil {
		t.Fatal(err)
	}
	if _, err := e.undo(first); !errors.Is(err, actions.ErrAlreadyUndone) {
		t.Fatalf("second undo: %v, want ErrAlreadyUndone", err)
	}

	c := uuid.New()
	wantAcks(t, e.apply(e.ctx, createTask(c, e.inbox, "C")))
	kept := e.record(renameTask(c, "C2"))
	wantAcks(t, e.apply(e.ctx, renameTask(c, "C3")))
	counting := &pushes{eng: e.eng}
	out, err := actions.Undo(e.ctx, e.pool, counting, e.clk.now(), e.user, kept, actions.Only{})
	if err != nil {
		t.Fatal(err)
	}
	wantOutcomeIs(t, out, 0, 1, "C3")
	if counting.n != 0 || e.undoneAt(kept) == nil {
		t.Fatalf("%d pushes, undone at %v: want no push and the action marked", counting.n, e.undoneAt(kept))
	}
	if _, err := e.undo(kept); !errors.Is(err, actions.ErrAlreadyUndone) {
		t.Fatalf("second undo with nothing to send: %v, want ErrAlreadyUndone", err)
	}
}

// An action can be undone for 30 days from when it was made, on the engine's clock.
func TestUndoOlderThan30DaysRefused(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	old, recent := uuid.New(), uuid.New()
	oldID := e.record(createTask(old, e.inbox, "Old"))
	e.clk.add(24 * time.Hour)
	recentID := e.record(createTask(recent, e.inbox, "Recent"))
	e.clk.add(actions.Window - 24*time.Hour + time.Minute)

	if _, err := e.undo(oldID); !errors.Is(err, actions.ErrTooOld) {
		t.Fatalf("undo after 30 days: %v, want ErrTooOld", err)
	}
	if s := e.mustTask(old); s.deleted || e.undoneAt(oldID) != nil {
		t.Fatal("a refused undo changed something")
	}
	if _, err := e.undo(recentID); err != nil {
		t.Fatalf("undo within 30 days: %v", err)
	}
}

// Review Focus 4: without access (the trial over) the undo is paused like any change — nothing applied, the action
// still undoable once access returns; with billing off (no entitlement row) the other tests undo.
func TestUndoPaymentRequired(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	tk := uuid.New()
	id := e.record(createTask(tk, e.inbox, "Plan"))
	until := e.clk.now().Add(-time.Hour)
	setAccess := func(until time.Time) {
		op, m := pb.Op_OP_CREATE, mask("user_id", "plan", "access_until", "trial_ends_at")
		if e.count(`SELECT count(*) FROM entitlement WHERE id = $1`, e.user) == 1 {
			op, m = pb.Op_OP_UPDATE, mask("access_until", "trial_ends_at")
		}
		if err := e.eng.ApplySystemFn(e.ctx, e.ws, func(ctx context.Context, tx *engine.SystemTx) error {
			return tx.Apply(ctx, []*pb.Mutation{{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_ENTITLEMENT, Id: e.user.String(),
				Op: op, Mask: m, Patch: &pb.Mutation_Entitlement{Entitlement: &pb.Entitlement{
					UserId: e.user.String(), Plan: pb.Plan_PLAN_TRIAL, AccessUntil: timestamppb.New(until), TrialEndsAt: timestamppb.New(until)}}}})
		}); err != nil {
			t.Fatal(err)
		}
	}
	setAccess(until)
	if _, err := e.undo(id); !errors.Is(err, actions.ErrPaymentRequired) {
		t.Fatalf("undo without access: %v, want ErrPaymentRequired", err)
	}
	if s := e.mustTask(tk); s.deleted || e.undoneAt(id) != nil {
		t.Fatal("an undo without access changed something")
	}
	setAccess(e.clk.now().Add(24 * time.Hour))
	if _, err := e.undo(id); err != nil {
		t.Fatalf("undo once access returned: %v", err)
	}
}

// An inverse that would not fit one push is refused as a whole (ErrTooLarge), never applied in part. No tool records
// one (every step's inverse is at most one mutation, a push at most 100), so the test joins two actions' steps.
func TestUndoRefusesOver100(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	ids := make([]uuid.UUID, engine.MaxMutations+1)
	var creates, renames []*pb.Mutation
	for i := range ids {
		ids[i] = uuid.New()
		creates = append(creates, createTask(ids[i], e.inbox, "Task"))
		renames = append(renames, renameTask(ids[i], "Renamed"))
	}
	wantAcks(t, e.apply(e.ctx, creates[:engine.MaxMutations]...))
	wantAcks(t, e.apply(e.ctx, creates[engine.MaxMutations:]...))
	big := e.record(renames[:engine.MaxMutations]...)
	one := e.record(renames[engine.MaxMutations:]...)
	if _, err := e.pool.Exec(e.ctx, `UPDATE assistant_action SET steps = steps || (SELECT steps FROM assistant_action WHERE id = $2) WHERE id = $1`,
		big, one); err != nil {
		t.Fatal(err)
	}

	if _, err := e.undo(big); !errors.Is(err, actions.ErrTooLarge) {
		t.Fatalf("an undo of 101 mutations: %v, want ErrTooLarge", err)
	}
	if n := e.count(`SELECT count(*) FROM task WHERE workspace_id = $1 AND title = 'Renamed'`, e.ws); n != len(ids) || e.undoneAt(big) != nil {
		t.Fatalf("%d tasks still renamed, undone at %v: want nothing applied", n, e.undoneAt(big))
	}
}

// Whose actions an undo takes: Settings any of the account's; an assistant only its client's — a hosted one any of its
// grants, one on a computer only its own grant's (an action whose grant is gone is then undone from Settings). Another
// account's action is not found.
func TestUndoOnlyScope(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	const client = "https://claude.ai/client.json"
	mk := func() uuid.UUID { return e.record(createTask(uuid.New(), e.inbox, "T")) }

	if _, err := actions.Undo(e.ctx, e.pool, e.eng, e.clk.now(), e.user, mk(), actions.Only{ClientID: "https://chatgpt.com/client.json"}); !errors.Is(err, actions.ErrNotYours) {
		t.Fatalf("another client: %v, want ErrNotYours", err)
	}
	if _, err := actions.Undo(e.ctx, e.pool, e.eng, e.clk.now(), e.user, mk(), actions.Only{ClientID: client}); err != nil {
		t.Fatalf("the same client: %v", err)
	}
	if _, err := actions.Undo(e.ctx, e.pool, e.eng, e.clk.now(), e.user, mk(), actions.Only{ClientID: client, GrantID: uuid.New()}); !errors.Is(err, actions.ErrNotYours) {
		t.Fatalf("another grant of the client: %v, want ErrNotYours", err)
	}
	if _, err := actions.Undo(e.ctx, e.pool, e.eng, e.clk.now(), e.user, mk(), actions.Only{ClientID: client, GrantID: e.grant}); err != nil {
		t.Fatalf("its own grant: %v", err)
	}

	orphan, foreign := mk(), mk()
	if _, err := e.pool.Exec(e.ctx, `DELETE FROM assistant_grant WHERE id = $1`, e.grant); err != nil {
		t.Fatal(err)
	}
	if _, err := actions.Undo(e.ctx, e.pool, e.eng, e.clk.now(), e.user, orphan, actions.Only{ClientID: client, GrantID: e.grant}); !errors.Is(err, actions.ErrNotYours) {
		t.Fatalf("a gone grant's action from its old connection: %v, want ErrNotYours", err)
	}
	if _, err := e.undo(orphan); err != nil {
		t.Fatalf("a gone grant's action from Settings: %v", err)
	}

	other := e.newUser()
	if _, err := actions.Undo(e.ctx, e.pool, e.eng, e.clk.now(), other, foreign, actions.Only{}); !errors.Is(err, actions.ErrNotYours) {
		t.Fatalf("another account: %v, want ErrNotYours", err)
	}
	if _, err := e.undo(uuid.New()); !errors.Is(err, actions.ErrNotYours) {
		t.Fatalf("an unknown id: %v, want ErrNotYours", err)
	}
}

// A hosted assistant undoes the changes of every connection it has had (spec §4), and a vendor may register a new
// client on each (ruling R51): Only{Known} takes the actions any client recorded under the same known assistant's key,
// as well as its own client's; a key of another assistant, or none, does not.
func TestUndoOnlyKnownAssistant(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	const client, other = "https://claude.ai/client.json", "https://claude.ai/registered-again.json"
	mk := func(known string) uuid.UUID {
		m := e.meta("create_tasks", "Created 1 task")
		m.Known = known
		wantAcks(t, e.apply(actions.WithMeta(e.ctx, m), createTask(uuid.New(), e.inbox, "T")))
		return m.ID
	}
	undo := func(id uuid.UUID, only actions.Only) error {
		_, err := actions.Undo(e.ctx, e.pool, e.eng, e.clk.now(), e.user, id, only)
		return err
	}

	if err := undo(mk("claude"), actions.Only{ClientID: other, Known: "claude"}); err != nil {
		t.Fatalf("another client of the same known assistant: %v", err)
	}
	if err := undo(mk(""), actions.Only{ClientID: client, Known: "claude"}); err != nil {
		t.Fatalf("its own client's action without a key: %v", err)
	}
	for name, c := range map[string]struct {
		known string
		only  actions.Only
	}{
		"another client without a key":    {"claude", actions.Only{ClientID: other}},
		"another known assistant":         {"claude", actions.Only{ClientID: other, Known: "chatgpt"}},
		"another client's action, no key": {"", actions.Only{ClientID: other, Known: "claude"}},
	} {
		if err := undo(mk(c.known), c.only); !errors.Is(err, actions.ErrNotYours) {
			t.Fatalf("%s: %v, want ErrNotYours", name, err)
		}
	}
}

// Ruling R35: an undo whose every mutation the engine refuses (a subtask's restore while the person put its parent in
// Trash since) changes nothing and leaves the action undoable, saying what was refused; once the person restores the
// parent, the undo goes through.
func TestUndoRefusedWholeStaysUndoable(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	parent, sub := uuid.New(), uuid.New()
	wantAcks(t, e.apply(e.ctx, createTask(parent, e.inbox, "Project"), createSubtask(sub, parent, e.inbox, "Step")))
	id := e.record(trashTask(sub, uuid.New()))
	parentBatch := uuid.New()
	wantAcks(t, e.apply(e.ctx, trashTask(parent, parentBatch)))

	_, err := e.undo(id)
	var refused *actions.RefusedError
	if !errors.Is(err, actions.ErrRefused) || !errors.As(err, &refused) {
		t.Fatalf("an undo refused whole: %v, want ErrRefused", err)
	}
	if len(refused.Refused) != 1 || refused.Refused[0].Title != "Step" || refused.Refused[0].Kind != pb.EntityKind_ENTITY_KIND_TASK ||
		refused.Refused[0].Code != pb.RejectCode_REJECT_CODE_DELETED {
		t.Fatalf("refused %+v, want Step's restore refused as deleted", refused.Refused)
	}
	if s := e.mustTask(sub); !s.deleted || e.undoneAt(id) != nil {
		t.Fatalf("step %+v, undone at %v: want nothing changed and the action not undone", s, e.undoneAt(id))
	}

	wantAcks(t, e.apply(e.ctx, restoreTask(parent, parentBatch)))
	out, err := e.undo(id)
	if err != nil {
		t.Fatalf("the undo once the parent is back: %v", err)
	}
	wantOutcomeIs(t, out, 1, 0)
	if s := e.mustTask(sub); s.deleted || e.undoneAt(id) == nil {
		t.Fatalf("step %+v: want restored and the action undone", s)
	}
}

// Ruling R35: an undo the engine refuses in part applies the rest and marks the action undone; the refused item is
// reported not undone, counted with the kept ones by its title.
func TestUndoPartlyRefusedReportsKept(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	parent, sub, other := uuid.New(), uuid.New(), uuid.New()
	wantAcks(t, e.apply(e.ctx, createTask(parent, e.inbox, "Project"), createSubtask(sub, parent, e.inbox, "Step"), createTask(other, e.inbox, "Memo")))
	id := e.record(trashTask(sub, uuid.New()), renameTask(other, "Memo 2"))
	wantAcks(t, e.apply(e.ctx, trashTask(parent, uuid.New())))

	out, err := e.undo(id)
	if err != nil {
		t.Fatal(err)
	}
	wantOutcomeIs(t, out, 1, 1, "Step")
	if s, o := e.mustTask(sub), e.mustTask(other); !s.deleted || o.title != "Memo" || e.undoneAt(id) == nil {
		t.Fatalf("step %+v, memo %+v: want Step still in Trash, Memo back, the action undone", s, o)
	}
}

// A push is recorded as an action or marks one undone, never both: the context's latest says which.
func TestUndoAndMetaExclusive(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, b := uuid.New(), uuid.New()
	first := e.record(createTask(a, e.inbox, "A"))

	m := e.meta("create_tasks", "Created 1 task")
	wantAcks(t, e.apply(actions.WithUndo(actions.WithMeta(e.ctx, m), first), createTask(b, e.inbox, "B")))
	if e.undoneAt(first) == nil {
		t.Fatal("WithUndo over WithMeta: want the action marked undone")
	}
	if _, err := actions.Load(e.ctx, e.pool, e.user, m.ID); !errors.Is(err, actions.ErrNotFound) {
		t.Fatalf("WithUndo over WithMeta recorded the push as an action: %v", err)
	}

	second := e.record(createTask(uuid.New(), e.inbox, "C"))
	m2 := e.meta("create_tasks", "Created 1 task")
	wantAcks(t, e.apply(actions.WithMeta(actions.WithUndo(e.ctx, second), m2), createTask(uuid.New(), e.inbox, "D")))
	if e.undoneAt(second) != nil {
		t.Fatal("WithMeta over WithUndo marked the action undone")
	}
	e.load(m2.ID)
}

// The hook's own refusal, which makes two concurrent undos safe: an undo's push for an action undone already fails
// with ErrAlreadyUndone and rolls back whole.
func TestHookRefusesASecondUndo(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.record(createTask(uuid.New(), e.inbox, "A"))
	if _, err := e.undo(id); err != nil {
		t.Fatal(err)
	}
	other := uuid.New()
	before := e.count(`SELECT last_sync_id FROM workspace WHERE id = $1`, e.ws)
	if _, err := e.eng.Apply(actions.WithUndo(e.ctx, id), e.ws, e.user, []*pb.Mutation{createTask(other, e.inbox, "B")}); !errors.Is(err, actions.ErrAlreadyUndone) {
		t.Fatalf("a second undo's push: %v, want ErrAlreadyUndone", err)
	}
	if _, ok := e.task(other); ok || e.count(`SELECT last_sync_id FROM workspace WHERE id = $1`, e.ws) != before {
		t.Fatal("the refused push left a change")
	}
}

// Of two undos at once exactly one applies, and the other is told it was undone already — whether its push reaches the
// hook (an UPDATE that still applies: the hook refuses it and the push rolls back) or the engine refuses all of it (the
// create's row in Trash already, the batch restored already), in which case Undo reads the action again.
func TestUndoLoserOfARace(t *testing.T) {
	t.Parallel()
	for name, act := range map[string]func(e *env) (uuid.UUID, func()){
		"create": func(e *env) (uuid.UUID, func()) {
			tk := uuid.New()
			return e.record(createTask(tk, e.inbox, "A")), func() {
				if n := e.count(`SELECT count(DISTINCT trash_batch_id) FROM task WHERE id = $1 AND deleted_at IS NOT NULL`, tk); n != 1 {
					e.t.Fatalf("A in %d batches, want trashed once", n)
				}
			}
		},
		"trash": func(e *env) (uuid.UUID, func()) {
			tk := uuid.New()
			wantAcks(e.t, e.apply(e.ctx, createTask(tk, e.inbox, "B")))
			return e.record(trashTask(tk, uuid.New())), func() {
				if s := e.mustTask(tk); s.deleted {
					e.t.Fatal("want B restored once")
				}
			}
		},
		"rename": func(e *env) (uuid.UUID, func()) {
			tk := uuid.New()
			wantAcks(e.t, e.apply(e.ctx, createTask(tk, e.inbox, "C")))
			return e.record(renameTask(tk, "C2")), func() {
				if s := e.mustTask(tk); s.title != "C" {
					e.t.Fatalf("C is %q, want its title back", s.title)
				}
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := newEnv(t)
			id, check := act(e)
			_, err := actions.Undo(e.ctx, e.pool, &racer{e: e, id: id}, e.clk.now(), e.user, id, actions.Only{})
			if !errors.Is(err, actions.ErrAlreadyUndone) {
				t.Fatalf("the losing undo: %v, want ErrAlreadyUndone", err)
			}
			if e.undoneAt(id) == nil {
				t.Fatal("want the action undone by the winner")
			}
			check() // undone once: the loser's push changed nothing
		})
	}
}

// Ruling R37, through the engine: an undo never erases what the person set since in another group. The schedule put
// back to none would clear the repeat the person added (A5) or the one they changed; the reminder they added (O2);
// a note put back would clear the priority they set (ADR 0030). Each keeps the group that would erase it, counted.
func TestUndoKeepsWhatNormalizationWouldErase(t *testing.T) {
	t.Parallel()
	timed := func(id uuid.UUID, rs ...uint32) *pb.Mutation {
		t := &pb.Task{ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_TIMED, Tz: "Europe/Chisinau",
			StartAt: timestamppb.New(time.Date(2026, 12, 14, 8, 0, 0, 0, time.UTC)), EndAt: timestamppb.New(time.Date(2026, 12, 14, 9, 0, 0, 0, time.UTC))}
		for _, m := range rs {
			t.Reminders = append(t.Reminders, &pb.Reminder{Kind: &pb.Reminder_BeforeMin{BeforeMin: m}})
		}
		return taskUpdate(id, t, "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz", "reminders")
	}
	repeat := func(id uuid.UUID, rule string) *pb.Mutation {
		return taskUpdate(id, &pb.Task{Rrule: rule, RepeatMode: pb.RepeatMode_REPEAT_MODE_DUE}, "rrule", "repeat_mode")
	}
	state := func(e *env, id uuid.UUID) (kind, rrule string, reminders int, status string, priority int) {
		e.t.Helper()
		if err := e.pool.QueryRow(e.ctx, `SELECT schedule_kind, rrule, jsonb_array_length(reminders), status, priority FROM task WHERE id = $1`, id).
			Scan(&kind, &rrule, &reminders, &status, &priority); err != nil {
			e.t.Fatal(err)
		}
		return
	}
	for _, c := range []struct {
		name           string
		action, person func(id uuid.UUID) []*pb.Mutation
		note           bool
		kind, rrule    string
		reminders      int
		status         string
		priority       int
	}{
		{name: "a repeat added", action: func(id uuid.UUID) []*pb.Mutation { return []*pb.Mutation{allDayOn(id, "2026-12-14")} },
			person: func(id uuid.UUID) []*pb.Mutation { return []*pb.Mutation{repeat(id, "FREQ=WEEKLY")} },
			kind:   "all_day", rrule: "FREQ=WEEKLY", status: "todo"},
		{name: "a repeat changed", action: func(id uuid.UUID) []*pb.Mutation {
			return []*pb.Mutation{allDayOn(id, "2026-12-14"), repeat(id, "FREQ=DAILY")}
		}, person: func(id uuid.UUID) []*pb.Mutation { return []*pb.Mutation{repeat(id, "FREQ=WEEKLY")} },
			kind: "all_day", rrule: "FREQ=WEEKLY", status: "todo"},
		{name: "a reminder added", action: func(id uuid.UUID) []*pb.Mutation { return []*pb.Mutation{timed(id, 15)} },
			person: func(id uuid.UUID) []*pb.Mutation {
				return []*pb.Mutation{taskUpdate(id, &pb.Task{Reminders: []*pb.Reminder{{Kind: &pb.Reminder_BeforeMin{BeforeMin: 60}},
					{Kind: &pb.Reminder_BeforeMin{BeforeMin: 15}}}}, "reminders")}
			}, kind: "timed", reminders: 2, status: "todo"},
		{name: "a note's priority", note: true, action: func(id uuid.UUID) []*pb.Mutation {
			return []*pb.Mutation{taskUpdate(id, &pb.Task{Status: pb.TaskStatus_TASK_STATUS_TODO}, "status")}
		}, person: func(id uuid.UUID) []*pb.Mutation {
			return []*pb.Mutation{taskUpdate(id, &pb.Task{Priority: 3}, "priority")}
		},
			kind: "none", status: "todo", priority: 3},
	} {
		t.Run(c.name, func(t *testing.T) {
			e := newEnv(t)
			id := uuid.New()
			m := createTask(id, e.inbox, "Water")
			if c.note {
				m.GetTask().Status = pb.TaskStatus_TASK_STATUS_NOTE
			}
			wantAcks(t, e.apply(e.ctx, m))
			act := e.record(c.action(id)...)
			wantAcks(t, e.apply(e.ctx, c.person(id)...))

			out, err := e.undo(act)
			if err != nil {
				t.Fatal(err)
			}
			wantOutcomeIs(t, out, 0, 1, "Water")
			kind, rrule, reminders, status, priority := state(e, id)
			if kind != c.kind || rrule != c.rrule || reminders != c.reminders || status != c.status || priority != c.priority {
				t.Fatalf("task %s %q %d reminders %s priority %d, want %s %q %d %s %d: what the person set is kept", kind, rrule, reminders,
					status, priority, c.kind, c.rrule, c.reminders, c.status, c.priority)
			}
		})
	}
}

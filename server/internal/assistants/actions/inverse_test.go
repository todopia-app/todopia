package actions_test

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/planner/tasktag"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// The rows of these tests are built in memory: an action's steps (each root row's before and after, as the hook
// records them) and the rows as they are now.

var (
	inbox   = uuid.MustParse("01900000-0000-7000-8000-000000000001")
	trashed = timestamppb.New(time.Date(2026, 12, 14, 9, 0, 0, 0, time.UTC))
)

// names gives the tests' ids their names in the mutations' lines.
type names map[uuid.UUID]string

func (n names) id(name string) uuid.UUID {
	id := uuid.Must(uuid.NewV7())
	n[id] = name
	return id
}

func (n names) of(s string) string {
	if id, err := uuid.Parse(s); err == nil {
		if name, ok := n[id]; ok {
			return name
		}
	}
	return s
}

// line is a mutation as "TASK UPDATE Report [title priority]", a restore with its batch, a link with its ends.
func (n names) line(m *pb.Mutation) string {
	kind := strings.TrimPrefix(m.GetEntity().String(), "ENTITY_KIND_")
	s := fmt.Sprintf("%s %s %s", kind, strings.TrimPrefix(m.GetOp().String(), "OP_"), n.of(m.GetId()))
	if p := m.GetMask().GetPaths(); len(p) > 0 {
		s += " [" + strings.Join(p, " ") + "]"
	}
	if b := m.GetTrashBatchId(); b != "" {
		s += " batch " + n.of(b)
	}
	if l := m.GetTaskTag(); l != nil {
		s += " " + n.of(l.GetTaskId()) + "-" + n.of(l.GetTagId())
	}
	return s
}

func (n names) lines(muts []*pb.Mutation) []string {
	out := make([]string, len(muts))
	for i, m := range muts {
		out[i] = n.line(m)
	}
	return out
}

func wantLines(t *testing.T, n names, muts []*pb.Mutation, want ...string) {
	t.Helper()
	if want == nil {
		want = []string{}
	}
	if got := n.lines(muts); !slices.Equal(got, want) {
		t.Fatalf("inverse\n  %s\nwant\n  %s", strings.Join(got, "\n  "), strings.Join(want, "\n  "))
	}
}

func wantOutcome(t *testing.T, got, want actions.Outcome) {
	t.Helper()
	if got.Undone != want.Undone || got.Kept != want.Kept || !slices.Equal(got.KeptTitles, want.KeptTitles) || got.KeptKind != want.KeptKind {
		t.Fatalf("outcome %+v, want %+v", got, want)
	}
}

// inboxList is the Inbox row: where a task the tests move came from (Undo reads the container a move goes back to).
func inboxList() *pb.List {
	return &pb.List{Id: inbox.String(), Name: "Inbox", SortKey: "a0", Kind: pb.ListKind_LIST_KIND_INBOX}
}

func task(id uuid.UUID, title string) *pb.Task {
	return &pb.Task{Id: id.String(), ListId: inbox.String(), Title: title, Status: pb.TaskStatus_TASK_STATUS_TODO, SortKey: "a1",
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}
}

func subtask(id, parent uuid.UUID, title string) *pb.Task {
	t := task(id, title)
	t.ParentTaskId = parent.String()
	return t
}

// with is a copy of t changed by f.
func with[M proto.Message](m M, f func(M)) M {
	c := proto.Clone(m).(M)
	f(c)
	return c
}

func allDay(t *pb.Task, start, end string) {
	t.ScheduleKind, t.StartDate, t.EndDate = pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, start, end
}

func row(m proto.Message) *pb.Change {
	switch r := m.(type) {
	case *pb.Task:
		return &pb.Change{Entity: pb.EntityKind_ENTITY_KIND_TASK, EntityId: r.Id, Row: &pb.Change_Task{Task: r}}
	case *pb.List:
		return &pb.Change{Entity: pb.EntityKind_ENTITY_KIND_LIST, EntityId: r.Id, Row: &pb.Change_List{List: r}}
	case *pb.Tag:
		return &pb.Change{Entity: pb.EntityKind_ENTITY_KIND_TAG, EntityId: r.Id, Row: &pb.Change_Tag{Tag: r}}
	case *pb.TaskTag:
		return &pb.Change{Entity: pb.EntityKind_ENTITY_KIND_TASK_TAG, EntityId: r.Id, Row: &pb.Change_TaskTag{TaskTag: r}}
	}
	panic(fmt.Sprintf("no row for %T", m))
}

func stepOf(op pb.Op, before, after proto.Message) actions.Step {
	var c *pb.Change
	switch {
	case after != nil:
		c = row(after)
	default:
		c = row(before)
	}
	s := actions.Step{Entity: c.Entity, ID: uuid.MustParse(c.EntityId), Op: op}
	if before != nil {
		s.Before = row(before)
	}
	if after != nil {
		s.After = row(after)
	} else {
		s.After = &pb.Change{Entity: c.Entity, EntityId: c.EntityId, Op: op}
	}
	return s
}

func update(before, after proto.Message) actions.Step { return stepOf(pb.Op_OP_UPDATE, before, after) }
func create(after proto.Message) actions.Step         { return stepOf(pb.Op_OP_CREATE, nil, after) }
func restore(after proto.Message) actions.Step        { return stepOf(pb.Op_OP_RESTORE, nil, after) }
func unlink(before *pb.TaskTag) actions.Step          { return stepOf(pb.Op_OP_PURGE, before, nil) }

// trash is the DELETE step of a live row into batch.
func trash(before proto.Message, batch uuid.UUID) actions.Step {
	after := inTrash(before, batch)
	s := stepOf(pb.Op_OP_DELETE, before, after)
	s.TrashBatchID = batch.String()
	return s
}

// inTrash is a copy of a task, list or tag row moved to Trash in batch.
func inTrash[M proto.Message](m M, batch uuid.UUID) M {
	c := proto.Clone(m).(M)
	r := c.ProtoReflect()
	fields := r.Descriptor().Fields()
	r.Set(fields.ByName("deleted_at"), protoreflect.ValueOfMessage(proto.Clone(trashed).ProtoReflect()))
	r.Set(fields.ByName("trash_batch_id"), protoreflect.ValueOfString(batch.String()))
	return c
}

func link(n names, taskID, tagID uuid.UUID) *pb.TaskTag {
	id := tasktag.LinkID(taskID, tagID)
	n[id] = n[taskID] + "-" + n[tagID]
	return &pb.TaskTag{Id: id.String(), TaskId: taskID.String(), TagId: tagID.String()}
}

func now(rows ...proto.Message) map[uuid.UUID]*pb.Change {
	out := make(map[uuid.UUID]*pb.Change, len(rows))
	for _, r := range rows {
		c := row(r)
		out[uuid.MustParse(c.EntityId)] = c
	}
	return out
}

func action(steps ...actions.Step) actions.Action { return actions.Action{Steps: steps} }

// inverse is actions.Inverse, failing the test on an error.
func inverse(t *testing.T, a actions.Action, current map[uuid.UUID]*pb.Change) ([]*pb.Mutation, actions.Outcome) {
	t.Helper()
	return inverseHolding(t, a, current)
}

// inverseHolding is inverse with the containers that hold, now, a live row the action does not account for (Undo
// reads them: AssistantUndoHolding).
func inverseHolding(t *testing.T, a actions.Action, current map[uuid.UUID]*pb.Change, holding ...uuid.UUID) ([]*pb.Mutation, actions.Outcome) {
	t.Helper()
	h := map[uuid.UUID]bool{}
	for _, id := range holding {
		h[id] = true
	}
	muts, out, err := actions.Inverse(a, current, h, nil)
	if err != nil {
		t.Fatal(err)
	}
	return muts, out
}

// An update's groups that still hold what the action wrote go back to the row before, in one UPDATE per row of the
// groups the action changed (here two independent ones, a title and a priority): a field the person changed since that
// the action did not write (the description) is no reason to keep anything.
func TestInverseRestoresUntouchedGroup(t *testing.T) {
	n := names{}
	tk := task(n.id("Report"), "Report")
	done := with(tk, func(t *pb.Task) { t.Title, t.Priority = "Q4 report", 3 })
	l := &pb.List{Id: n.id("Work").String(), Name: "Work", Color: "blue", SortKey: "a1", Kind: pb.ListKind_LIST_KIND_CUSTOM}
	renamed := with(l, func(l *pb.List) { l.Name = "Job" })

	muts, out := inverse(t, action(update(tk, done), update(l, renamed)),
		now(with(done, func(t *pb.Task) { t.DescriptionMd = "the person's notes" }), renamed))

	wantLines(t, n, muts, "LIST UPDATE Work [name]", "TASK UPDATE Report [title priority]")
	if got := muts[1].GetTask(); got.GetTitle() != "Report" || got.GetPriority() != 0 {
		t.Fatalf("patch %v, want the row before's title and priority", got)
	}
	if got := muts[0].GetList().GetName(); got != "Work" {
		t.Fatalf("list name %q, want Work", got)
	}
	wantOutcome(t, out, actions.Outcome{Undone: 2})
}

// A group goes back only whole: one field of the schedule changed since (an all-day task's end date, a timed task's
// zone) keeps the whole schedule, counted by task; the title the action wrote, still as it was written, goes back. A
// group the person already put back as it was is undone with nothing to send.
func TestInverseKeepsGroupChangedSince(t *testing.T) {
	n := names{}
	gym := with(task(n.id("Gym"), "Gym"), func(t *pb.Task) { allDay(t, "2026-12-14", "2026-12-14") })
	gymAfter := with(gym, func(t *pb.Task) { allDay(t, "2026-12-15", "2026-12-15"); t.Title = "Gym!" })
	call := with(task(n.id("Call"), "Call"), func(t *pb.Task) {
		t.ScheduleKind, t.Tz = pb.ScheduleKind_SCHEDULE_KIND_TIMED, "Europe/Chisinau"
		t.StartAt = timestamppb.New(time.Date(2026, 12, 14, 8, 0, 0, 0, time.UTC))
		t.EndAt = timestamppb.New(time.Date(2026, 12, 14, 9, 0, 0, 0, time.UTC))
	})
	callAfter := with(call, func(t *pb.Task) {
		t.StartAt = timestamppb.New(time.Date(2026, 12, 15, 8, 0, 0, 0, time.UTC))
		t.EndAt = timestamppb.New(time.Date(2026, 12, 15, 9, 0, 0, 0, time.UTC))
	})
	memo := task(n.id("Memo"), "Memo")
	memoAfter := with(memo, func(t *pb.Task) { t.Priority = 2 })

	muts, out := inverse(t, action(update(gym, gymAfter), update(call, callAfter), update(memo, memoAfter)), now(
		with(gymAfter, func(t *pb.Task) { t.EndDate = "2026-12-16" }),
		with(callAfter, func(t *pb.Task) { t.Tz = "Europe/Berlin" }),
		memo, // the person set the priority back
	))

	wantLines(t, n, muts, "TASK UPDATE Gym [title]")
	if got := muts[0].GetTask().GetTitle(); got != "Gym" {
		t.Fatalf("title %q, want Gym", got)
	}
	wantOutcome(t, out, actions.Outcome{Undone: 1, Kept: 2, KeptTitles: []string{"Gym!", "Call"}, KeptKind: pb.EntityKind_ENTITY_KIND_TASK})
}

// A create goes to Trash even when the person edited it since, a new batch per root (the DELETE's batch is minted by
// Undo): a subtask created with its parent goes with it, not into a batch of its own, unless the person moved it out
// since; the links the action made on what it created go to Trash with their task; a row the person trashed since
// is left alone; a created tag goes to Trash too.
func TestInverseCreateTrashesEvenIfEdited(t *testing.T) {
	n := names{}
	tag := &pb.Tag{Id: n.id("travel").String(), Name: "travel", Color: "red", SortKey: "a1"}
	old := &pb.Tag{Id: n.id("old").String(), Name: "old", Color: "blue", SortKey: "a0"}
	trip := task(n.id("Trip"), "Trip")
	pack := subtask(n.id("Pack"), uuid.MustParse(trip.Id), "Pack")
	book := subtask(n.id("Book"), uuid.MustParse(trip.Id), "Book")
	draft := task(n.id("Draft"), "Draft")
	packTag, tripOld := link(n, uuid.MustParse(pack.Id), uuid.MustParse(tag.Id)), link(n, uuid.MustParse(trip.Id), uuid.MustParse(old.Id))

	muts, out := inverse(t, action(create(tag), create(trip), create(pack), create(packTag), create(tripOld), create(book), create(draft)), now(
		with(tag, func(g *pb.Tag) { g.Name = "travels" }),
		with(trip, func(t *pb.Task) { t.Title = "Trip to Rome"; t.DescriptionMd = "the person's plan" }),
		pack, packTag, tripOld, old,
		with(book, func(t *pb.Task) { t.ParentTaskId = "" }), // moved out of Trip by the person
		inTrash(draft, uuid.Must(uuid.NewV7())),              // trashed by the person
	))

	wantLines(t, n, muts, "TASK DELETE Book", "TASK DELETE Trip", "TAG DELETE travel")
	for _, m := range muts {
		if m.GetTrashBatchId() != "" {
			t.Fatalf("%s carries batch %s: Undo mints a new one per root", n.line(m), m.GetTrashBatchId())
		}
	}
	wantOutcome(t, out, actions.Outcome{Undone: 5})
}

// A created container — a list, a parent task, a tag — that now holds a live row the action does not account for (a
// task the person put into the list, a subtask the person added, the person's own task tagged with the tag: Undo reads
// them, holding) is kept, counted with its title, not moved to Trash with the person's rows (ruling R50); what the
// action created inside it still goes to Trash, each on its own.
func TestInverseKeepsCreatedContainersThePersonFilled(t *testing.T) {
	n := names{}
	q1 := &pb.List{Id: n.id("Q1").String(), Name: "Q1", Color: "blue", SortKey: "a1", Kind: pb.ListKind_LIST_KIND_CUSTOM}
	plan := with(task(n.id("Plan"), "Plan"), func(t *pb.Task) { t.ListId = q1.Id })
	trip := task(n.id("Trip"), "Trip")
	pack := subtask(n.id("Pack"), uuid.MustParse(trip.Id), "Pack")
	travel := &pb.Tag{Id: n.id("travel").String(), Name: "travel", Color: "red", SortKey: "a1"}
	act := action(create(q1), create(plan), create(trip), create(pack), create(travel))
	rows := now(q1, plan, trip, pack, travel)

	muts, out := inverseHolding(t, act, rows, uuid.MustParse(q1.Id), uuid.MustParse(trip.Id), uuid.MustParse(travel.Id))
	wantLines(t, n, muts, "TASK DELETE Pack", "TASK DELETE Plan")
	wantOutcome(t, out, actions.Outcome{Undone: 2, Kept: 3, KeptTitles: []string{"Q1", "Trip", "travel"}})

	// The person's subtask under Pack: Pack holds it, and Trip holds Pack.
	muts, out = inverseHolding(t, action(create(trip), create(pack)), now(trip, pack), uuid.MustParse(trip.Id), uuid.MustParse(pack.Id))
	wantLines(t, n, muts)
	wantOutcome(t, out, actions.Outcome{Kept: 2, KeptTitles: []string{"Trip", "Pack"}, KeptKind: pb.EntityKind_ENTITY_KIND_TASK})

	// Nothing of the person's in them: everything the action created goes to Trash, inside its container.
	muts, out = inverseHolding(t, act, rows)
	wantLines(t, n, muts, "TAG DELETE travel", "TASK DELETE Trip", "LIST DELETE Q1")
	wantOutcome(t, out, actions.Outcome{Undone: 5})
}

// A row of the person's the action moved into a list it created goes back out first, so the list goes to Trash; one
// the person moved within the list since (its place kept) stays in it, and so does the list (ruling R50).
func TestInverseKeepsCreatedListAMovedRowStaysIn(t *testing.T) {
	n := names{}
	q1 := &pb.List{Id: n.id("Q1").String(), Name: "Q1", Color: "blue", SortKey: "a1", Kind: pb.ListKind_LIST_KIND_CUSTOM}
	report := task(n.id("Report"), "Report")
	moved := with(report, func(t *pb.Task) { t.ListId, t.SortKey = q1.Id, "a5" })
	act := action(create(q1), update(report, moved))

	muts, out := inverse(t, act, now(inboxList(), q1, moved))
	wantLines(t, n, muts, "TASK UPDATE Report [list_id parent_task_id sort_key]", "LIST DELETE Q1")
	wantOutcome(t, out, actions.Outcome{Undone: 2})

	muts, out = inverse(t, act, now(q1, with(moved, func(t *pb.Task) { t.SortKey = "a7" })))
	wantLines(t, n, muts)
	wantOutcome(t, out, actions.Outcome{Kept: 2, KeptTitles: []string{"Q1", "Report"}})
}

// A subtask of a task the action moved into a list it created is in that list now (the engine moved it with its
// parent) and goes back out with its parent, though the undo's view of it keeps the list it has now: a subtask is in
// its parent, never in a list of its own (ledger I1). The action's rename of it goes back too, and the list goes to
// Trash.
func TestInverseMovedInSubtaskLeavesWithItsParent(t *testing.T) {
	n := names{}
	q1 := &pb.List{Id: n.id("Q1").String(), Name: "Q1", Color: "blue", SortKey: "a1", Kind: pb.ListKind_LIST_KIND_CUSTOM}
	report := task(n.id("Report"), "Report")
	moved := with(report, func(t *pb.Task) { t.ListId, t.SortKey = q1.Id, "a5" })
	draft := with(subtask(n.id("Draft"), uuid.MustParse(report.Id), "Draft"), func(t *pb.Task) { t.ListId = q1.Id })
	renamed := with(draft, func(t *pb.Task) { t.Title = "Final draft" })

	muts, out := inverse(t, action(create(q1), update(report, moved), update(draft, renamed)), now(inboxList(), q1, moved, renamed))
	wantLines(t, n, muts, "TASK UPDATE Draft [title]", "TASK UPDATE Report [list_id parent_task_id sort_key]", "LIST DELETE Q1")
	wantOutcome(t, out, actions.Outcome{Undone: 3})
}

// A task the action moved under a task it created (and renamed) goes back out only while the parent it had is live:
// one the person moved to Trash since would refuse it (the engine's CodeDeleted), so its place is kept — no move back
// is sent —, the task counts kept and stays under the created one, which stays with it; its title still goes back
// (review I-1).
func TestInverseKeepsAMovedTaskWhoseParentIsInTrash(t *testing.T) {
	n := names{}
	plan := task(n.id("Plan"), "Plan")
	report := subtask(n.id("Report"), uuid.MustParse(plan.Id), "Report")
	trip := task(n.id("Trip"), "Trip")
	moved := with(report, func(t *pb.Task) { t.ParentTaskId, t.SortKey, t.Title = trip.Id, "a5", "Final report" })
	act := action(create(trip), update(report, moved))

	muts, out := inverse(t, act, now(inboxList(), plan, trip, moved))
	wantLines(t, n, muts, "TASK UPDATE Report [list_id parent_task_id sort_key title]", "TASK DELETE Trip")
	wantOutcome(t, out, actions.Outcome{Undone: 2})

	muts, out = inverse(t, act, now(inboxList(), inTrash(plan, n.id("b")), trip, moved))
	wantLines(t, n, muts, "TASK UPDATE Report [title]")
	wantOutcome(t, out, actions.Outcome{Kept: 2, KeptTitles: []string{"Trip", "Final report"}, KeptKind: pb.EntityKind_ENTITY_KIND_TASK})
}

// A row the action moved into a list it created goes back only where the engine takes it — the planner's own rule
// (planner.CheckAncestry): no deeper than 10 levels with its live subtree (heights, Undo reads them). Projects came from
// the eighth level; with two levels of its own it fits back there and Work goes to Trash; with three the engine would
// refuse the move, so its place is kept (nothing sent), Projects stays in Work, counted kept, and Work stays with it
// (review I-1).
func TestInverseKeepsAMovedRowTheEngineWouldNotTakeBack(t *testing.T) {
	n := names{}
	var chain []proto.Message
	parent := ""
	for i := range 8 {
		l := &pb.List{Id: n.id(fmt.Sprintf("L%d", i+1)).String(), ParentId: parent, Name: fmt.Sprintf("L%d", i+1), Color: "blue", SortKey: "a1",
			Kind: pb.ListKind_LIST_KIND_CUSTOM}
		chain, parent = append(chain, l), l.Id
	}
	work := &pb.List{Id: n.id("Work").String(), Name: "Work", Color: "blue", SortKey: "a2", Kind: pb.ListKind_LIST_KIND_CUSTOM}
	projects := &pb.List{Id: n.id("Projects").String(), ParentId: parent, Name: "Projects", Color: "red", SortKey: "a1", Kind: pb.ListKind_LIST_KIND_CUSTOM}
	moved := with(projects, func(l *pb.List) { l.ParentId, l.SortKey = work.Id, "a5" })
	act := action(create(work), update(projects, moved))
	rows := now(append(chain, work, moved)...)
	id := uuid.MustParse(projects.Id)

	muts, out, err := actions.Inverse(act, rows, nil, map[uuid.UUID]int{id: 2})
	if err != nil {
		t.Fatal(err)
	}
	wantLines(t, n, muts, "LIST UPDATE Projects [parent_id sort_key]", "LIST DELETE Work")
	wantOutcome(t, out, actions.Outcome{Undone: 2})

	muts, out, err = actions.Inverse(act, rows, nil, map[uuid.UUID]int{id: 3})
	if err != nil {
		t.Fatal(err)
	}
	wantLines(t, n, muts)
	wantOutcome(t, out, actions.Outcome{Kept: 2, KeptTitles: []string{"Work", "Projects"}, KeptKind: pb.EntityKind_ENTITY_KIND_LIST})
}

// A restored container that now holds a live row the restore did not bring back (a subtask the person added since) is
// kept, counted, not moved to Trash again (ruling R50).
func TestInverseKeepsRestoredContainerThePersonFilled(t *testing.T) {
	n := names{}
	project := task(n.id("Project"), "Project")
	muts, out := inverseHolding(t, action(restore(project)), now(project), uuid.MustParse(project.Id))
	wantLines(t, n, muts)
	wantOutcome(t, out, actions.Outcome{Kept: 1, KeptTitles: []string{"Project"}, KeptKind: pb.EntityKind_ENTITY_KIND_TASK})
}

// The rows a restore brought back are its own, even when the action changed them too (restore_from_trash under a
// backlog parent puts the batch's to-do tasks into the backlog): they go back to Trash with their batch and never make
// the restored container hold (ledger M1).
func TestInverseRestoredRowsNeverHold(t *testing.T) {
	n := names{}
	someday := with(task(n.id("Someday"), "Someday"), func(t *pb.Task) { t.Status = pb.TaskStatus_TASK_STATUS_BACKLOG })
	project := subtask(n.id("Project"), uuid.MustParse(someday.Id), "Project")
	step := subtask(n.id("Step"), uuid.MustParse(project.Id), "Step")
	backlog := func(t *pb.Task) { t.Status = pb.TaskStatus_TASK_STATUS_BACKLOG }
	restored := restore(project)
	restored.Restored = []uuid.UUID{uuid.MustParse(step.Id)}
	act := action(restored, update(project, with(project, backlog)), update(step, with(step, backlog)))

	muts, out := inverse(t, act, now(someday, with(project, backlog), with(step, backlog)))
	wantLines(t, n, muts, "TASK UPDATE Step [status]", "TASK UPDATE Project [status]", "TASK DELETE Project")
	wantOutcome(t, out, actions.Outcome{Undone: 2})
}

// A move to Trash is undone by restoring its batch, only while the row is still in that batch: one the person restored
// since, or trashed again in another batch, or emptied from Trash, is kept, counted.
func TestInverseTrashRestoresBatch(t *testing.T) {
	n := names{}
	report := task(n.id("Report"), "Report")
	plan := &pb.List{Id: n.id("Plan").String(), Name: "Plan", Color: "blue", SortKey: "a1", Kind: pb.ListKind_LIST_KIND_CUSTOM}
	old, again := task(n.id("Old"), "Old"), task(n.id("Again"), "Again")
	b1, b2, b3, b4 := n.id("b1"), n.id("b2"), n.id("b3"), n.id("b4")

	muts, out := inverse(t, action(trash(report, b1), trash(plan, b2), trash(old, b3), trash(again, b4)), now(
		inTrash(report, b1),
		plan, // restored by the person
		// old: emptied from Trash
		inTrash(again, n.id("b5")), // restored and trashed again
	))

	wantLines(t, n, muts, "TASK RESTORE Report batch b1")
	wantOutcome(t, out, actions.Outcome{Undone: 1, Kept: 3, KeptTitles: []string{"Plan", "Old", "Again"}})
}

// A restore is undone by moving its root to Trash again, into a new batch, only while it is live; what the restore
// changed besides (its parent's reopen) goes back first. A root the person trashed since stays as it is.
func TestInverseRestoreTrashesAgain(t *testing.T) {
	n := names{}
	parent := with(task(n.id("Project"), "Project"), func(t *pb.Task) { t.Status = pb.TaskStatus_TASK_STATUS_DONE })
	reopened := with(parent, func(t *pb.Task) { t.Status = pb.TaskStatus_TASK_STATUS_TODO })
	root := subtask(n.id("Step"), uuid.MustParse(parent.Id), "Step")

	muts, out := inverse(t, action(restore(root), update(parent, reopened)), now(root, reopened))
	wantLines(t, n, muts, "TASK UPDATE Project [status]", "TASK DELETE Step")
	if got := muts[0].GetTask().GetStatus(); got != pb.TaskStatus_TASK_STATUS_DONE {
		t.Fatalf("status %v, want done again", got)
	}
	wantOutcome(t, out, actions.Outcome{Undone: 2})

	gone := task(n.id("Gone"), "Gone")
	muts, out = inverse(t, action(restore(gone)), now(inTrash(gone, uuid.Must(uuid.NewV7()))))
	wantLines(t, n, muts)
	wantOutcome(t, out, actions.Outcome{Undone: 1})
}

// A tag deleted by manage_tags went to Trash with its links in place (ruling R33): its undo restores the batch, which
// brings the links back with it — no link is created again.
func TestInverseTagDeleteRestoresItsBatch(t *testing.T) {
	n := names{}
	tag := &pb.Tag{Id: n.id("job").String(), Name: "job", Color: "red", SortKey: "a1"}
	tk := task(n.id("Report"), "Report")
	l := link(n, uuid.MustParse(tk.Id), uuid.MustParse(tag.Id))
	b := n.id("b")

	muts, out := inverse(t, action(trash(tag, b)), now(inTrash(tag, b), tk, l))
	wantLines(t, n, muts, "TAG RESTORE job batch b")
	wantOutcome(t, out, actions.Outcome{Undone: 1})
}

// A completed occurrence of a repeating task — the done copy, the series advanced, its done subtask reopened for the
// next occurrence — is one unit: undone together while the series' repeat and schedule still hold what the action
// wrote, else kept whole (the copy stays done, the series where the person put it). A "this and following" split (the
// occurrence detached into a new series with its copied checklist, the old series ended) is one unit likewise.
func TestInverseCompletedOccurrenceIsOneUnit(t *testing.T) {
	n := names{}
	tag := uuid.Must(uuid.NewV7())
	n[tag] = "daily"
	series := with(task(n.id("Standup"), "Standup"), func(t *pb.Task) {
		allDay(t, "2026-12-13", "2026-12-13")
		t.Rrule, t.RepeatMode = "FREQ=DAILY", pb.RepeatMode_REPEAT_MODE_DUE
	})
	advanced := with(series, func(t *pb.Task) { allDay(t, "2026-12-14", "2026-12-14") })
	notes := with(subtask(n.id("Notes"), uuid.MustParse(series.Id), "Notes"), func(t *pb.Task) { t.Status = pb.TaskStatus_TASK_STATUS_DONE })
	notesOpen := with(notes, func(t *pb.Task) { t.Status = pb.TaskStatus_TASK_STATUS_TODO })
	copied := with(task(n.id("copy"), "Standup"), func(t *pb.Task) {
		allDay(t, "2026-12-13", "2026-12-13")
		t.Status, t.SortKey = pb.TaskStatus_TASK_STATUS_DONE, "a2"
	})
	completed := action(create(copied), create(link(n, uuid.MustParse(copied.Id), tag)), update(series, advanced), update(notes, notesOpen))

	t.Run("held", func(t *testing.T) {
		muts, out := inverse(t, completed, now(advanced, notesOpen, copied))
		wantLines(t, n, muts, "TASK UPDATE Notes [status]",
			"TASK UPDATE Standup [schedule_kind start_date end_date start_at end_at tz]", "TASK DELETE copy")
		if got := muts[1].GetTask().GetStartDate(); got != "2026-12-13" {
			t.Fatalf("series back to %s, want 2026-12-13", got)
		}
		wantOutcome(t, out, actions.Outcome{Undone: 1})
	})
	for name, since := range map[string]*pb.Task{
		"repeat changed": with(advanced, func(t *pb.Task) { t.Rrule = "FREQ=WEEKLY" }),
		"schedule moved": with(advanced, func(t *pb.Task) { allDay(t, "2026-12-20", "2026-12-20") }),
	} {
		t.Run(name, func(t *testing.T) {
			muts, out := inverse(t, completed, now(since, notesOpen, copied))
			wantLines(t, n, muts)
			wantOutcome(t, out, actions.Outcome{Kept: 1, KeptTitles: []string{"Standup"}, KeptKind: pb.EntityKind_ENTITY_KIND_TASK})
		})
	}

	t.Run("following", func(t *testing.T) {
		split := with(task(n.id("new series"), "Standup"), func(t *pb.Task) { allDay(t, "2026-12-20", "2026-12-20"); t.SortKey = "a2" })
		splitRule := with(split, func(t *pb.Task) { t.Rrule, t.RepeatMode = "FREQ=DAILY", pb.RepeatMode_REPEAT_MODE_DUE })
		exdated := with(series, func(t *pb.Task) { t.Exdates = []string{"2026-12-20"} })
		ended := with(exdated, func(t *pb.Task) { t.Rrule = "FREQ=DAILY;UNTIL=20261219" })
		check := subtask(n.id("Notes copy"), uuid.MustParse(split.Id), "Notes")
		following := action(create(split), update(series, exdated), update(exdated, ended), update(split, splitRule), create(check))

		muts, out := inverse(t, following, now(ended, splitRule, check))
		wantLines(t, n, muts, "TASK UPDATE Standup [rrule repeat_mode exdates]", "TASK DELETE new series")
		if got := muts[0].GetTask(); got.GetRrule() != "FREQ=DAILY" || len(got.GetExdates()) != 0 {
			t.Fatalf("series back to %q %v, want FREQ=DAILY without exdates", got.GetRrule(), got.GetExdates())
		}
		wantOutcome(t, out, actions.Outcome{Undone: 1})

		muts, out = inverse(t, following, now(with(ended, func(t *pb.Task) { t.Exdates = nil }), splitRule, check))
		wantLines(t, n, muts)
		wantOutcome(t, out, actions.Outcome{Kept: 1, KeptTitles: []string{"Standup"}, KeptKind: pb.EntityKind_ENTITY_KIND_TASK})
	})
}

// A task the person moved to Trash after the assistant changed it stays in Trash (delete beats update): no UPDATE of
// the trashed row, no restore, no link put back on it — kept, counted.
func TestInverseSkipsRowsTrashedSince(t *testing.T) {
	n := names{}
	tk := task(n.id("Report"), "Report")
	renamed := with(tk, func(t *pb.Task) { t.Title = "Q4 report" })
	tag := &pb.Tag{Id: n.id("job").String(), Name: "job", Color: "red", SortKey: "a1"}
	l := link(n, uuid.MustParse(tk.Id), uuid.MustParse(tag.Id))

	muts, out := inverse(t, action(update(tk, renamed), unlink(l)), now(inTrash(renamed, uuid.Must(uuid.NewV7())), tag))
	wantLines(t, n, muts)
	wantOutcome(t, out, actions.Outcome{Kept: 1, KeptTitles: []string{"Q4 report"}, KeptKind: pb.EntityKind_ENTITY_KIND_TASK})
}

// A link the action made is unlinked while it is there; one it removed is made again with its own id while both its
// task and its tag are live and it is not back already; a link whose tag went to Trash since is kept. Each counts for
// its task.
func TestInverseLinks(t *testing.T) {
	n := names{}
	a, b, c := task(n.id("A"), "A"), task(n.id("B"), "B"), task(n.id("C"), "C")
	job, home, gone := &pb.Tag{Id: n.id("job").String(), Name: "job"}, &pb.Tag{Id: n.id("home").String(), Name: "home"},
		&pb.Tag{Id: n.id("gone").String(), Name: "gone"}
	aJob, aHome := link(n, uuid.MustParse(a.Id), uuid.MustParse(job.Id)), link(n, uuid.MustParse(a.Id), uuid.MustParse(home.Id))
	bJob, cGone := link(n, uuid.MustParse(b.Id), uuid.MustParse(job.Id)), link(n, uuid.MustParse(c.Id), uuid.MustParse(gone.Id))

	muts, out := inverse(t, action(create(aJob), create(aHome), unlink(bJob), unlink(cGone)),
		now(a, b, c, job, home, inTrash(gone, uuid.Must(uuid.NewV7())), aJob))
	wantLines(t, n, muts, "TASK_TAG CREATE B-job [task_id tag_id] B-job", "TASK_TAG PURGE A-job")
	wantOutcome(t, out, actions.Outcome{Undone: 2, Kept: 1, KeptTitles: []string{"C"}, KeptKind: pb.EntityKind_ENTITY_KIND_TASK})
}

// The inverse runs the action backwards: what it did last goes back first (a parent's reopen before the trash of the
// subtask that reopened it), and the updates of one row — two patches of the same task — go back as one UPDATE to the
// row as it was before the action.
func TestInverseReversesTheAction(t *testing.T) {
	n := names{}
	parent := with(task(n.id("Project"), "Project"), func(t *pb.Task) { t.Status = pb.TaskStatus_TASK_STATUS_DONE })
	reopened := with(parent, func(t *pb.Task) { t.Status = pb.TaskStatus_TASK_STATUS_TODO })
	sub := subtask(n.id("Step"), uuid.MustParse(parent.Id), "Step")
	tk := task(n.id("Report"), "Report")
	renamed := with(tk, func(t *pb.Task) { t.Title = "Q4 report" })
	urgent := with(renamed, func(t *pb.Task) { t.Priority = 3 })

	muts, out := inverse(t, action(create(sub), update(parent, reopened), update(tk, renamed), update(renamed, urgent)),
		now(sub, reopened, urgent))
	wantLines(t, n, muts, "TASK UPDATE Report [title priority]", "TASK UPDATE Project [status]", "TASK DELETE Step")
	if got := muts[0].GetTask(); got.GetTitle() != "Report" || got.GetPriority() != 0 {
		t.Fatalf("patch %v, want the row as it was before the action", got)
	}
	wantOutcome(t, out, actions.Outcome{Undone: 3})
}

// The groups are the web's masks (spec §4): every field of a task, a list and a tag that a mutation can write is in
// exactly one group, so a field a later proto adds fails here until it is given one.
// notUndone are the fields no tool writes: fixed at create, the service's own, no preference, or, of the settings, the two
// that say what assistants see (ADR 0103: no undo may open them either) and nav_hidden, which nobody reads since life_pages
// (ADR 0111).
var notUndone = map[pb.EntityKind][]string{
	pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN:      {"goal_id", "source"},
	pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR: {"account_id", "primary", "access", "load_state", "sort_key"},
	pb.EntityKind_ENTITY_KIND_USER_SETTINGS: {"user_id", "onboarding_pending", "done_keeps_date", "lifetime_offer_seen",
		"assistants_money", "assistants_journal", "nav_hidden"},
}

func TestGroupsCoverEveryField(t *testing.T) {
	owned := map[string]bool{"id": true, "workspace_id": true, "created_at": true, "updated_at": true, "deleted_at": true, "trash_batch_id": true}
	for kind, m := range map[pb.EntityKind]proto.Message{
		pb.EntityKind_ENTITY_KIND_TASK: &pb.Task{}, pb.EntityKind_ENTITY_KIND_LIST: &pb.List{}, pb.EntityKind_ENTITY_KIND_TAG: &pb.Tag{},
		pb.EntityKind_ENTITY_KIND_GOAL: &pb.Goal{}, pb.EntityKind_ENTITY_KIND_USER_SETTINGS: &pb.UserSettings{},
		pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN: &pb.GoalCheckin{}, pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR: &pb.ExternalCalendar{},
	} {
		seen := map[string]int{}
		for _, g := range actions.Groups[kind] {
			for _, p := range g {
				seen[p]++
			}
		}
		fields := m.ProtoReflect().Descriptor().Fields()
		for i := range fields.Len() {
			name := string(fields.Get(i).Name())
			switch {
			case owned[name] || (kind == pb.EntityKind_ENTITY_KIND_LIST && name == "kind") || slices.Contains(notUndone[kind], name):
				if seen[name] != 0 {
					t.Errorf("%v: %s is the server's (or fixed at create), in no group", kind, name)
				}
			case seen[name] != 1:
				t.Errorf("%v: %s in %d groups, want 1", kind, name, seen[name])
			}
			delete(seen, name)
		}
		for p := range seen {
			t.Errorf("%v: group path %s is no field", kind, p)
		}
	}
	want := map[string][]string{
		"schedule": {"schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"},
		"repeat":   {"rrule", "repeat_mode", "exdates"},
		"place":    {"list_id", "parent_task_id", "sort_key"},
		"status":   {"status", "completed_at"},
	}
	for name, paths := range want {
		if !slices.ContainsFunc(actions.Groups[pb.EntityKind_ENTITY_KIND_TASK], func(g []string) bool { return slices.Equal(g, paths) }) {
			t.Errorf("no task group %s %v", name, paths)
		}
	}
	if !slices.ContainsFunc(actions.Groups[pb.EntityKind_ENTITY_KIND_LIST], func(g []string) bool { return slices.Equal(g, []string{"parent_id", "sort_key"}) }) {
		t.Error("no list place group [parent_id sort_key]")
	}
}

// Ruling R37: a group goes back only if the planner's own normalization, applied to the row as it would be written,
// leaves every other field as it is — a field the person owns now is never erased by a group put back. Putting an
// undated task's schedule back to none would clear a repeat the person added since (A5), a reminder the person added
// (O2); putting a note back would clear the priority the person set since (ADR 0030): each such group is kept, and
// the row counted kept. Where nothing of the person's is in the way, the same groups go back.
func TestInverseKeepsGroupsNormalizationWouldErase(t *testing.T) {
	n := names{}
	at := func(t *pb.Task) {
		t.ScheduleKind, t.Tz = pb.ScheduleKind_SCHEDULE_KIND_TIMED, "Europe/Chisinau"
		t.StartAt = timestamppb.New(time.Date(2026, 12, 14, 8, 0, 0, 0, time.UTC))
		t.EndAt = timestamppb.New(time.Date(2026, 12, 14, 9, 0, 0, 0, time.UTC))
	}
	remind := func(mins ...uint32) []*pb.Reminder {
		var out []*pb.Reminder
		for _, m := range mins {
			out = append(out, &pb.Reminder{Kind: &pb.Reminder_BeforeMin{BeforeMin: m}})
		}
		return out
	}

	water := task(n.id("Water"), "Water")
	waterAfter := with(water, func(t *pb.Task) { allDay(t, "2026-12-14", "2026-12-14") })
	waterNow := with(waterAfter, func(t *pb.Task) { t.Rrule, t.RepeatMode = "FREQ=WEEKLY", pb.RepeatMode_REPEAT_MODE_DUE })

	plants := task(n.id("Plants"), "Plants")
	plantsAfter := with(plants, func(t *pb.Task) {
		allDay(t, "2026-12-14", "2026-12-14")
		t.Rrule, t.RepeatMode = "FREQ=DAILY", pb.RepeatMode_REPEAT_MODE_DUE
	})
	plantsNow := with(plantsAfter, func(t *pb.Task) { t.Rrule = "FREQ=WEEKLY" })

	call := task(n.id("Call"), "Call")
	callAfter := with(call, func(t *pb.Task) { at(t); t.Reminders = remind(15) })
	callNow := with(callAfter, func(t *pb.Task) { t.Reminders = remind(15, 60) })

	idea := with(task(n.id("Idea"), "Idea"), func(t *pb.Task) { t.Status = pb.TaskStatus_TASK_STATUS_NOTE })
	ideaAfter := with(idea, func(t *pb.Task) { t.Status = pb.TaskStatus_TASK_STATUS_TODO })
	ideaNow := with(ideaAfter, func(t *pb.Task) { t.Priority = 3 })

	meet := task(n.id("Meet"), "Meet")
	meetAfter := with(meet, func(t *pb.Task) { at(t); t.Reminders = remind(15) })

	muts, out := inverse(t, action(update(water, waterAfter), update(plants, plantsAfter), update(call, callAfter),
		update(idea, ideaAfter), update(meet, meetAfter)),
		now(waterNow, plantsNow, callNow, ideaNow, meetAfter))
	wantLines(t, n, muts, "TASK UPDATE Meet [schedule_kind start_date end_date start_at end_at tz reminders]")
	wantOutcome(t, out, actions.Outcome{Undone: 1, Kept: 4, KeptTitles: []string{"Water", "Plants", "Call", "Idea"},
		KeptKind: pb.EntityKind_ENTITY_KIND_TASK})

	// Keeping the trigger can make another group safe: the schedule (and with it the person's repeat) stays, the
	// default reminder the action added still goes.
	gym := task(n.id("Gym"), "Gym")
	gymAfter := with(gym, func(t *pb.Task) { at(t); t.Reminders = remind(15) })
	gymNow := with(gymAfter, func(t *pb.Task) { t.Rrule, t.RepeatMode = "FREQ=WEEKLY", pb.RepeatMode_REPEAT_MODE_DUE })
	muts, out = inverse(t, action(update(gym, gymAfter)), now(gymNow))
	wantLines(t, n, muts, "TASK UPDATE Gym [reminders]")
	wantOutcome(t, out, actions.Outcome{Kept: 1, KeptTitles: []string{"Gym"}, KeptKind: pb.EntityKind_ENTITY_KIND_TASK})
}

// A row purged since the assistant's UPDATE (the person moved it to Trash and emptied it, within the 30 days) is gone
// for good: nothing goes back, it is counted kept — and nothing panics on its absence (a task, a tag, a subtask the
// series' completed occurrence reopened).
func TestInverseKeepsRowsPurgedSince(t *testing.T) {
	n := names{}
	tk := task(n.id("Report"), "Report")
	renamed := with(tk, func(t *pb.Task) { t.Title = "Q4 report" })
	tag := &pb.Tag{Id: n.id("job").String(), Name: "job", Color: "red", SortKey: "a1"}
	recolored := with(tag, func(g *pb.Tag) { g.Color = "blue" })

	muts, out := inverse(t, action(update(tk, renamed), update(tag, recolored)), now())
	wantLines(t, n, muts)
	wantOutcome(t, out, actions.Outcome{Kept: 2, KeptTitles: []string{"Q4 report", "job"}})

	series := with(task(n.id("Standup"), "Standup"), func(t *pb.Task) {
		allDay(t, "2026-12-13", "2026-12-13")
		t.Rrule, t.RepeatMode = "FREQ=DAILY", pb.RepeatMode_REPEAT_MODE_DUE
	})
	advanced := with(series, func(t *pb.Task) { allDay(t, "2026-12-14", "2026-12-14") })
	notes := with(subtask(n.id("Notes"), uuid.MustParse(series.Id), "Notes"), func(t *pb.Task) { t.Status = pb.TaskStatus_TASK_STATUS_DONE })
	notesOpen := with(notes, func(t *pb.Task) { t.Status = pb.TaskStatus_TASK_STATUS_TODO })
	copied := with(task(n.id("copy"), "Standup"), func(t *pb.Task) { allDay(t, "2026-12-13", "2026-12-13"); t.Status = pb.TaskStatus_TASK_STATUS_DONE })
	// Notes is purged: it is no longer below the series, so it is no part of the unit, and kept on its own.
	muts, out = inverse(t, action(create(copied), update(series, advanced), update(notes, notesOpen)), now(advanced, copied))
	wantLines(t, n, muts, "TASK UPDATE Standup [schedule_kind start_date end_date start_at end_at tz]", "TASK DELETE copy")
	wantOutcome(t, out, actions.Outcome{Undone: 1, Kept: 1, KeptTitles: []string{"Notes"}, KeptKind: pb.EntityKind_ENTITY_KIND_TASK})
}

// A stored step whose row before or after is missing (bad stored data) never panics the inverse: its row is kept,
// counted, and nothing is written to it — a repeating task's run included (no unit), and a subtask's lone UPDATE.
func TestInverseKeepsMalformedSteps(t *testing.T) {
	n := names{}
	series := with(task(n.id("Standup"), "Standup"), func(t *pb.Task) {
		allDay(t, "2026-12-13", "2026-12-13")
		t.Rrule, t.RepeatMode = "FREQ=DAILY", pb.RepeatMode_REPEAT_MODE_DUE
	})
	advanced := with(series, func(t *pb.Task) { allDay(t, "2026-12-14", "2026-12-14") })
	copied := with(task(n.id("copy"), "Standup"), func(t *pb.Task) { allDay(t, "2026-12-13", "2026-12-13"); t.Status = pb.TaskStatus_TASK_STATUS_DONE })
	noAfter := actions.Step{Entity: pb.EntityKind_ENTITY_KIND_TASK, ID: uuid.MustParse(series.Id), Op: pb.Op_OP_UPDATE, Before: row(advanced),
		After: &pb.Change{Entity: pb.EntityKind_ENTITY_KIND_TASK, EntityId: series.Id}}
	notes := subtask(n.id("Notes"), uuid.MustParse(series.Id), "Notes")
	noBefore := actions.Step{Entity: pb.EntityKind_ENTITY_KIND_TASK, ID: uuid.MustParse(notes.Id), Op: pb.Op_OP_UPDATE, After: row(notes)}

	muts, out := inverse(t, action(create(copied), update(series, advanced), noAfter, noBefore), now(advanced, copied, notes))
	wantLines(t, n, muts, "TASK DELETE copy")
	wantOutcome(t, out, actions.Outcome{Undone: 1, Kept: 2, KeptTitles: []string{"Standup", "Notes"}, KeptKind: pb.EntityKind_ENTITY_KIND_TASK})
}

// A row that does not decode (bad stored data) is no reason to guess: the inverse fails, naming the row by its id, and
// nothing is to be applied. A candidate the codec refuses to merge is only kept (TestInverseKeepsGroupChangedSince
// and the others).
func TestInverseFailsOnARowThatDoesNotDecode(t *testing.T) {
	n := names{}
	tk := task(n.id("Report"), "Report")
	renamed := with(tk, func(t *pb.Task) { t.Title = "Q4 report" })
	muts, _, err := actions.Inverse(action(update(tk, renamed)), now(with(renamed, func(t *pb.Task) { t.ListId = "not-a-list-id" })), nil, nil)
	if err == nil || !strings.Contains(err.Error(), tk.Id) || muts != nil {
		t.Fatalf("inverse of a row that does not decode: %v, %v; want an error naming %s and no mutation", n.lines(muts), err, tk.Id)
	}
	if strings.Contains(err.Error(), "Report") {
		t.Fatalf("the error %q carries the title: ids only", err)
	}
}

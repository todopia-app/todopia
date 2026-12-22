//go:build integration

package tools_test

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/assistants/tools"
	"todopia/server/internal/planner"
	ptask "todopia/server/internal/planner/task"
	"todopia/server/internal/planner/tasktag"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// update calls update_tasks with these patches (and extra arguments) and fails unless it answers.
func (e *env) update(cs *mcp.ClientSession, ps []map[string]any, extra ...map[string]any) writeAnswer {
	e.t.Helper()
	var out writeAnswer
	e.read(cs, "update_tasks", updateArgs(ps, extra...), &out)
	return out
}

func updateArgs(ps []map[string]any, extra ...map[string]any) map[string]any {
	args := map[string]any{"tasks": ps}
	for _, x := range extra {
		for k, v := range x {
			args[k] = v
		}
	}
	return args
}

// pushed is a push as lines "entity op id [mask]" (the id named by names when it has a name there).
func pushed(muts []*pb.Mutation, names map[string]string) []string {
	out := make([]string, len(muts))
	for i, m := range muts {
		id := m.GetId()
		if n, ok := names[id]; ok {
			id = n
		}
		entity := strings.ToLower(strings.TrimPrefix(m.GetEntity().String(), "ENTITY_KIND_"))
		op := strings.ToLower(strings.TrimPrefix(m.GetOp().String(), "OP_"))
		out[i] = fmt.Sprintf("%s %s %s %v", entity, op, id, m.GetMask().GetPaths())
	}
	return out
}

var (
	schedulePaths = []string{"schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"}
	repeatPaths   = []string{"rrule", "repeat_mode", "exdates"}
)

func paths(groups ...[]string) string { return fmt.Sprint(slices.Concat(groups...)) }

// Each patch writes only the groups it gives, each with the web's mask, a row's groups in one UPDATE of their union
// (R27): a title, a description and a priority their own field; tags as links (a CREATE for a link that does not exist yet, the existing link's PURGE to remove one, a
// missing tag created); a schedule the web's SCHEDULE_PATHS (its reminders kept within their kind); a repeat the web's
// REPEAT_PATHS; reminders their field. A patch that changes nothing pushes nothing and claims no change.
func TestUpdateFieldsWithMasks(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	plan, home, errand := uuid.New(), uuid.New(), uuid.New()
	e.apply(a, newTag(home, "home", "", "a"), newTag(errand, "errand", "", "b"),
		task(plan, a.inbox, "Plan", onDays("2026-12-15", "2026-12-15"),
			reminding(&pb.Reminder{Kind: &pb.Reminder_Day{Day: &pb.DayReminder{DaysBefore: 0, Minute: 540}}})),
		link(plan, home))
	cs := e.connect(a.token, "")
	names := map[string]string{plan.String(): "plan", home.String(): "home", errand.String(): "errand",
		tasktag.LinkID(plan, home).String(): "plan+home", tasktag.LinkID(plan, errand).String(): "plan+errand"}

	out := e.update(cs, []map[string]any{{"id": plan.String(), "title": " Plan the week ", "description": "Mon to Fri", "priority": "high",
		"add_tags": []string{"Errand", "new"}, "remove_tags": []string{"HOME"}}})
	push, _ := e.spy.last()
	var newTagID string
	for _, m := range push {
		if m.GetEntity() == pb.EntityKind_ENTITY_KIND_TAG {
			newTagID = m.GetId()
		}
	}
	names[newTagID] = "new"
	names[tasktag.LinkID(plan, uuid.MustParse(newTagID)).String()] = "plan+new"
	want := []string{
		"tag create new [name color sort_key]",
		"task update plan [title description_md priority]",
		"task_tag create plan+errand [task_id tag_id]",
		"task_tag create plan+new [task_id tag_id]",
		"task_tag purge plan+home []",
	}
	if got := pushed(push, names); !slices.Equal(got, want) {
		t.Fatalf("push\n got %q\nwant %q", got, want)
	}
	if len(out.Done) != 1 || out.Summary != "Changed 1 task" || out.ActionID == "" || out.Undo != undoHint || len(out.Failed) != 0 {
		t.Fatalf("answer %+v", out)
	}
	d := out.Done[0]
	if d.Title != "Plan the week" || d.Priority != "high" || !slices.Equal(d.Tags, []string{"errand", "new"}) || d.Date != "2026-12-15" {
		t.Fatalf("done %+v", d)
	}
	if got := e.stored(plan.String()); got.DescriptionMD != "Mon to Fri" || len(got.Reminders) != 1 {
		t.Fatalf("stored %+v", got)
	}
	// The removed link is a step of the action with its row before, so the undo can recreate it.
	act, err := actions.Load(e.ctx, e.pool, a.user, uuid.MustParse(out.ActionID))
	if err != nil {
		t.Fatal(err)
	}
	var purged bool
	for _, st := range act.Steps {
		purged = purged || (st.Entity == pb.EntityKind_ENTITY_KIND_TASK_TAG && st.Op == pb.Op_OP_PURGE && st.ID == tasktag.LinkID(plan, home) &&
			st.Before.GetTaskTag().GetTagId() == home.String())
	}
	if !purged || len(act.Steps) != 5 {
		t.Fatalf("steps %d, the link's purge recorded %v", len(act.Steps), purged)
	}

	// A new day within the schedule's kind: the six schedule fields alone, the all-day reminder kept.
	e.update(cs, []map[string]any{{"id": plan.String(), "schedule": map[string]any{"date": "2026-12-16"}}})
	push, _ = e.spy.last()
	if got := pushed(push, names); !slices.Equal(got, []string{"task update plan " + paths(schedulePaths)}) {
		t.Fatalf("a schedule: %q", got)
	}
	// A rule its start (a Wednesday) already matches: the three repeat fields alone.
	out = e.update(cs, []map[string]any{{"id": plan.String(), "repeat": map[string]any{"rule": "FREQ=WEEKLY;BYDAY=WE"}}})
	push, _ = e.spy.last()
	if got := pushed(push, names); !slices.Equal(got, []string{"task update plan " + paths(repeatPaths)}) {
		t.Fatalf("a repeat: %q", got)
	}
	if out.Done[0].Repeat != "every week on Wed" || out.Done[0].Date != "2026-12-16" {
		t.Fatalf("the repeat: %+v", out.Done[0])
	}
	e.update(cs, []map[string]any{{"id": plan.String(), "reminders": []any{map[string]any{"days_before": 1, "at": "18:00"}}}})
	push, _ = e.spy.last()
	if got := pushed(push, names); !slices.Equal(got, []string{"task update plan [reminders]"}) {
		t.Fatalf("reminders: %q", got)
	}

	// What the task already has changes nothing: no push, no action, and the answer does not claim a change.
	_, pushes := e.spy.last()
	before := e.lastSync(a)
	out = e.update(cs, []map[string]any{{"id": plan.String(), "title": "Plan the week", "priority": "High", "add_tags": []string{"new"},
		"remove_tags": []string{"home"}, "schedule": map[string]any{"date": "2026-12-16"}}})
	if _, n := e.spy.last(); n != pushes || e.lastSync(a) != before {
		t.Fatal("a patch without a change pushed")
	}
	if out.Summary != "Nothing was changed" || out.ActionID != "" || out.Undo != "" || len(out.Done) != 1 || out.Done[0].ID != plan.String() {
		t.Fatalf("no change: %+v", out)
	}
}

// A move to a list puts the task at the end of that list's top level, after the last live task there (the web's move:
// a trashed row's key does not count), its subtasks following on the server; a move under a parent puts it after the
// parent's subtasks; parent "" takes a subtask out to its list's top level. A call's moves see each other. A task moved
// under a closed parent reopens it. Depth over 10, a cycle, an unknown list or a list a parent contradicts is refused.
func TestUpdateMoveListAndParent(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	work, first, parent, child, gone, goneChild := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	x, x1, y, w, closed := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	// The live siblings end at "c" (Work's top level) and "a2" (Parent's subtasks); trashed rows hold "x" and "m".
	e.apply(a, newList(work, uuid.Nil, "Work", "", "b"),
		task(first, work, "First", sortKey("a1")),
		task(parent, work, "Parent", sortKey("a3")),
		task(child, work, "Child", under(parent), sortKey("a2")),
		task(goneChild, work, "Gone child", under(parent), sortKey("m")),
		task(gone, work, "Gone", sortKey("x")),
		task(closed, work, "Closed", sortKey("c"), status(pb.TaskStatus_TASK_STATUS_DONE)),
		task(x, a.inbox, "X", sortKey("a1")),
		task(x1, a.inbox, "X1", under(x), sortKey("a1")),
		task(y, a.inbox, "Y", sortKey("a2")),
		task(w, a.inbox, "W", sortKey("a3")))
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_TASK, gone), trash(pb.EntityKind_ENTITY_KIND_TASK, goneChild))
	cs := e.connect(a.token, "")
	names := map[string]string{x.String(): "X", x1.String(): "X1", y.String(): "Y", w.String(): "W", closed.String(): "Closed"}

	out := e.update(cs, []map[string]any{
		{"id": x.String(), "list": "work"},
		{"id": y.String(), "parent": parent.String()},
		{"id": x1.String(), "parent": ""},
	})
	push, _ := e.spy.last()
	if got, want := pushed(push, names), []string{
		"task update X [list_id sort_key]",
		"task update Y [list_id parent_task_id sort_key]",
		"task update X1 [list_id parent_task_id sort_key]",
	}; !slices.Equal(got, want) {
		t.Fatalf("push\n got %q\nwant %q", got, want)
	}
	kx := planner.KeyBetween("c", "")
	for _, c := range []struct {
		id     uuid.UUID
		parent string
		key    string
	}{{x, "", kx}, {y, parent.String(), planner.KeyBetween("a2", "")}, {x1, "", planner.KeyBetween(kx, "")}} {
		got := e.stored(c.id.String())
		p := ""
		if got.ParentTaskID != nil {
			p = got.ParentTaskID.String()
		}
		if got.ListID != work || p != c.parent || got.SortKey != c.key {
			t.Errorf("%s: list %s parent %q key %q, want Work %q %q", names[c.id.String()], got.ListID, p, got.SortKey, c.parent, c.key)
		}
	}
	if len(out.Done) != 3 || out.Summary != "Changed 3 tasks" {
		t.Fatalf("answer %+v", out)
	}

	// Under a closed task: the parent reopens in the same change.
	e.update(cs, []map[string]any{{"id": w.String(), "parent": closed.String()}})
	push, _ = e.spy.last()
	if got, want := pushed(push, names), []string{"task update W [list_id parent_task_id sort_key]", "task update Closed [status]"}; !slices.Equal(got, want) {
		t.Fatalf("under a closed parent: %q", got)
	}
	if got := e.stored(closed.String()).Status; got != ptask.StatusTodo {
		t.Fatalf("Closed %q, want reopened", got)
	}

	// Under a backlog task: a dated task goes into the backlog with it, its date cleared (the web's placeTask, A9).
	someday, dated := uuid.New(), uuid.New()
	e.apply(a, task(someday, work, "Someday", status(pb.TaskStatus_TASK_STATUS_BACKLOG)), task(dated, a.inbox, "Dated", onDays("2026-12-20", "2026-12-20")))
	names[dated.String()] = "Dated"
	e.update(cs, []map[string]any{{"id": dated.String(), "parent": someday.String()}})
	push, _ = e.spy.last()
	if got, want := pushed(push, names), []string{"task update Dated [list_id parent_task_id sort_key]",
		"task update Dated " + paths([]string{"status"}, schedulePaths)}; !slices.Equal(got, want) {
		t.Fatalf("under a backlog parent: %q", got)
	}
	if d := e.stored(dated.String()); d.Status != ptask.StatusBacklog || d.ScheduleKind != ptask.ScheduleNone {
		t.Fatalf("Dated under a backlog parent: %q %v", d.Status, d.ScheduleKind)
	}

	// Nine levels, and a task with a subtask moved under the ninth: eleven.
	deep := []*pb.Mutation{task(uuid.New(), a.inbox, "Level 1")}
	for i := 2; i <= 9; i++ {
		deep = append(deep, task(uuid.New(), a.inbox, fmt.Sprintf("Level %d", i), under(uuid.MustParse(deep[len(deep)-1].Id))))
	}
	tall, tallChild := uuid.New(), uuid.New()
	e.apply(a, append(deep, task(tall, a.inbox, "Tall"), task(tallChild, a.inbox, "Tall child", under(tall)))...)
	before := e.lastSync(a)
	for _, c := range []struct {
		name  string
		patch map[string]any
		want  string
	}{
		{"too deep", map[string]any{"id": tall.String(), "parent": deep[8].Id}, "Task 1 (“Tall”): nesting deeper than 10 levels."},
		{"a cycle", map[string]any{"id": tall.String(), "parent": tallChild.String()}, "Task 1 (“Tall”): a task cannot go under itself or one of its subtasks."},
		{"itself", map[string]any{"id": tall.String(), "parent": tall.String()}, "Task 1 (“Tall”): a task cannot go under itself or one of its subtasks."},
		{"an unknown list", map[string]any{"id": tall.String(), "list": "Nowhere"}, "Task 1 (“Tall”): no list is called or has the id “Nowhere” (get_lists shows them)."},
		{"an unknown parent", map[string]any{"id": tall.String(), "parent": "p1"}, "Task 1 (“Tall”): parent: no task has the id “p1”."},
		{"a list the parent contradicts", map[string]any{"id": tall.String(), "list": "Inbox", "parent": parent.String()},
			"Task 1 (“Tall”): a subtask is in its parent's list: leave out list."},
	} {
		if got := e.refusal(cs, "update_tasks", updateArgs([]map[string]any{c.patch})); got != c.want {
			t.Errorf("%s: %q\n want %q", c.name, got, c.want)
		}
	}
	if e.lastSync(a) != before {
		t.Fatal("a refused move changed something")
	}
}

// Status changes are the web's: done closes the task with its open subtasks (a closed one keeps its status); to do
// reopens a closed task with its closed parents, takes a backlog task out with its backlog subtasks, makes a note a
// task; backlog clears the date, repeat and reminders of the task and its to-do subtasks; won't do closes as done
// does; note clears what a note cannot have. A note takes no date and is never done.
func TestUpdateStatus(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	write, draft, old, release, ship, maybe, part, someday, sub, idea, memo := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(),
		uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	done, backlog := status(pb.TaskStatus_TASK_STATUS_DONE), status(pb.TaskStatus_TASK_STATUS_BACKLOG)
	e.apply(a,
		task(write, a.inbox, "Write"), task(draft, a.inbox, "Draft", under(write)), task(old, a.inbox, "Old", under(write), done),
		task(release, a.inbox, "Release", done), task(ship, a.inbox, "Ship", under(release), done),
		task(maybe, a.inbox, "Maybe", onDays("2026-12-15", "2026-12-15"),
			reminding(&pb.Reminder{Kind: &pb.Reminder_Day{Day: &pb.DayReminder{DaysBefore: 0, Minute: 540}}})),
		task(part, a.inbox, "Part", under(maybe)),
		task(someday, a.inbox, "Someday", backlog), task(sub, a.inbox, "Sub", under(someday), backlog),
		task(idea, a.inbox, "Idea", status(pb.TaskStatus_TASK_STATUS_NOTE)),
		task(memo, a.inbox, "Memo", onDays("2026-12-15", "2026-12-15"), priority(2)))
	cs := e.connect(a.token, "")
	names := map[string]string{write.String(): "Write", draft.String(): "Draft", release.String(): "Release", ship.String(): "Ship",
		maybe.String(): "Maybe", part.String(): "Part", someday.String(): "Someday", sub.String(): "Sub", idea.String(): "Idea", memo.String(): "Memo"}

	out := e.update(cs, []map[string]any{
		{"id": write.String(), "status": "done"},
		{"id": ship.String(), "status": "todo"},
		{"id": maybe.String(), "status": "backlog"},
		{"id": someday.String(), "status": "TODO"},
		{"id": idea.String(), "status": "todo"},
		{"id": memo.String(), "status": "note"},
	})
	push, _ := e.spy.last()
	if got, want := pushed(push, names), []string{
		"task update Write [status]", "task update Draft [status]",
		"task update Ship [status]", "task update Release [status]",
		"task update Maybe " + paths([]string{"status"}, schedulePaths, []string{"reminders"}), "task update Part [status]",
		"task update Someday [status]", "task update Sub [status]",
		"task update Idea [status]",
		"task update Memo " + paths([]string{"status"}, schedulePaths, []string{"priority"}),
	}; !slices.Equal(got, want) {
		t.Fatalf("push\n got %q\nwant %q", got, want)
	}
	for id, want := range map[uuid.UUID]ptask.Status{write: ptask.StatusDone, draft: ptask.StatusDone, old: ptask.StatusDone,
		ship: ptask.StatusTodo, release: ptask.StatusTodo, maybe: ptask.StatusBacklog, part: ptask.StatusBacklog,
		someday: ptask.StatusTodo, sub: ptask.StatusTodo, idea: ptask.StatusTodo, memo: ptask.StatusNote} {
		if got := e.stored(id.String()).Status; got != want {
			t.Errorf("%s: %q, want %q", names[id.String()], got, want)
		}
	}
	if m := e.stored(maybe.String()); m.ScheduleKind != ptask.ScheduleNone || len(m.Reminders) != 0 {
		t.Fatalf("Maybe in the backlog kept %v %v", m.ScheduleKind, m.Reminders)
	}
	if m := e.stored(memo.String()); m.ScheduleKind != ptask.ScheduleNone || m.Priority != 0 {
		t.Fatalf("Memo as a note kept %v %d", m.ScheduleKind, m.Priority)
	}
	if len(out.Done) != 6 || out.Summary != "Changed 6 tasks" {
		t.Fatalf("answer %+v", out)
	}

	// A date takes a backlog task out with its backlog subtasks (the web's leavingBacklog).
	later, laterSub := uuid.New(), uuid.New()
	e.apply(a, task(later, a.inbox, "Later", backlog), task(laterSub, a.inbox, "Later sub", under(later), backlog))
	names[later.String()], names[laterSub.String()] = "Later", "Later sub"
	e.update(cs, []map[string]any{{"id": later.String(), "schedule": map[string]any{"date": "2026-12-18"}}})
	push, _ = e.spy.last()
	if got, want := pushed(push, names), []string{"task update Later " + paths(schedulePaths, []string{"status"}), "task update Later sub [status]"}; !slices.Equal(got, want) {
		t.Fatalf("a backlog task's date: %q", got)
	}
	if l, ls := e.stored(later.String()).Status, e.stored(laterSub.String()).Status; l != ptask.StatusTodo || ls != ptask.StatusTodo {
		t.Fatalf("Later %q, Later sub %q", l, ls)
	}

	// Won't do closes as done does: a done subtask stays done.
	e.update(cs, []map[string]any{{"id": write.String(), "status": "wont_do"}})
	if got, d := e.stored(write.String()).Status, e.stored(draft.String()).Status; got != ptask.StatusWontDo || d != ptask.StatusDone {
		t.Fatalf("Write %q, Draft %q", got, d)
	}

	before := e.lastSync(a)
	for _, c := range []struct {
		name  string
		patch map[string]any
		want  string
	}{
		{"a note's date", map[string]any{"id": memo.String(), "schedule": map[string]any{"date": "2026-12-16"}},
			"Task 1 (“Memo”): a note has no date, repeat, reminders or priority."},
		{"a note made with a date", map[string]any{"id": draft.String(), "status": "note", "schedule": map[string]any{"date": "2026-12-16"}},
			"Task 1 (“Draft”): a note has no date, repeat, reminders or priority."},
		{"a note done", map[string]any{"id": memo.String(), "status": "done"},
			"Task 1 (“Memo”): a note is never done: make it a task first (status todo)."},
		{"a backlog task with a date", map[string]any{"id": maybe.String(), "schedule": map[string]any{"date": "2026-12-16"}, "status": "backlog"},
			"Task 1 (“Maybe”): a backlog task has no date, repeat or reminders."},
		{"an unknown status", map[string]any{"id": maybe.String(), "status": "later"},
			"Task 1 (“Maybe”): status must be todo, done, wont_do, backlog or note."},
		{"a closed task into the backlog", map[string]any{"id": write.String(), "status": "backlog"},
			"Task 1 (“Write”): a done or won't-do task does not go to the backlog: reopen it first (status todo)."},
		{"a backlog subtask out alone", map[string]any{"id": part.String(), "status": "todo"},
			"Task 1 (“Part”): its parent is in the backlog: take the parent out first."},
	} {
		if got := e.refusal(cs, "update_tasks", updateArgs([]map[string]any{c.patch})); got != c.want {
			t.Errorf("%s: %q\n want %q", c.name, got, c.want)
		}
	}
	if e.lastSync(a) != before {
		t.Fatal("a refused status changed something")
	}
}

// A repeating step of a goal (goals spec §4.3): completing an occurrence makes a done copy that keeps the series' goal,
// as the app's copy does, so the completion counts on the goal's page; the same for a detached occurrence.
func TestUpdateRepeatingGoalStep(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	goal, walk := uuid.New(), uuid.New()
	e.apply(a,
		&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_GOAL, Id: goal.String(), Op: pb.Op_OP_CREATE,
			Mask:  mask("title", "color", "start_date", "target_value", "sort_key"),
			Patch: &pb.Mutation_Goal{Goal: &pb.Goal{Title: "Walk 100 km", Color: "green", StartDate: "2026-12-01", TargetValue: 100, SortKey: "a"}}},
		task(walk, a.inbox, "Walk", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", pb.RepeatMode_REPEAT_MODE_DUE), stepOf(goal)))
	cs := e.connect(a.token, "")
	for _, p := range []map[string]any{
		{"id": walk.String(), "status": "done"},
		{"id": walk.String(), "occurrence": "2026-12-17", "scope": "this", "title": "Walk (long)"},
	} {
		e.update(cs, []map[string]any{p})
		push, _ := e.spy.last()
		if len(push) == 0 || push[0].GetOp() != pb.Op_OP_CREATE || push[0].GetEntity() != pb.EntityKind_ENTITY_KIND_TASK {
			t.Fatalf("%v: no copy first in %v", p, push)
		}
		if c := e.stored(push[0].GetId()); c.GoalID == nil || *c.GoalID != goal {
			t.Fatalf("%v: the copy's goal %v, want %s", p, c.GoalID, goal)
		}
	}
	if s := e.stored(walk.String()); s.GoalID == nil || *s.GoalID != goal {
		t.Fatalf("the series' goal %v, want %s", s.GoalID, goal)
	}
}

// A repeating task's occurrence edits are the web's (planner/repeat): completing an occurrence is CloseOccurrence (a
// done copy, and the series' exdate or advance); scope "this" detaches the occurrence (DetachOccurrence) and the
// patch changes the copy; "following" ends the series before the occurrence (EndBefore) and makes the copy a new
// series with the rest of the rule (COUNT counted on, the later exdates); "all" changes the series.
func TestUpdateRepeatingScopes(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	gym, read, run, stretch, gone := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	due := pb.RepeatMode_REPEAT_MODE_DUE
	e.apply(a,
		task(gym, a.inbox, "Gym", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", due)),
		task(read, a.inbox, "Read", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", due)),
		task(run, a.inbox, "Run", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY;COUNT=10", due, "2026-12-15", "2026-12-19")),
		task(stretch, a.inbox, "Stretch", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", due)),
		task(gone, a.inbox, "Gone", sortKey("x")))
	// A copy goes after every row of the list, a trashed one's key included (the web's endSortKey).
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_TASK, gone))
	cs := e.connect(a.token, "")
	names := map[string]string{gym.String(): "Gym", read.String(): "Read", run.String(): "Run", stretch.String(): "Stretch"}
	created := func(push []*pb.Mutation, name string) string {
		for _, m := range push {
			if m.GetOp() == pb.Op_OP_CREATE && m.GetEntity() == pb.EntityKind_ENTITY_KIND_TASK {
				names[m.GetId()] = name
				return m.GetId()
			}
		}
		t.Fatalf("no copy in %q", pushed(push, names))
		return ""
	}

	// Complete a later occurrence: a done copy on its day and the series' exdate.
	out := e.update(cs, []map[string]any{{"id": gym.String(), "occurrence": "2026-12-16", "status": "done"}})
	push, _ := e.spy.last()
	c1 := created(push, "copy1")
	if got := pushed(push, names); len(got) != 2 || !strings.HasPrefix(got[0], "task create copy1 ") || got[1] != "task update Gym [exdates]" {
		t.Fatalf("complete an occurrence: %q", got)
	}
	if len(out.Done) != 2 || out.Done[0].ID != c1 || out.Done[0].Status != "done" || out.Done[0].Date != "2026-12-16" || out.Done[0].Repeat != "" ||
		out.Done[1].ID != gym.String() || out.Done[1].Date != "2026-12-14" {
		t.Fatalf("done %+v", out.Done)
	}
	k1 := e.stored(c1).SortKey
	if k1 != planner.KeyBetween("x", "") {
		t.Fatalf("the copy's key %q, want after the trashed row's", k1)
	}
	// Complete the current one: a done copy on it, the series advances; a second series' occurrence in the same call
	// gets its copy after the first (the builders read the call's projection).
	e.update(cs, []map[string]any{{"id": gym.String(), "status": "done"}, {"id": stretch.String(), "occurrence": "2026-12-15", "status": "wont_do"}})
	push, _ = e.spy.last()
	c2 := created(push, "copy2")
	c2b := ""
	for _, m := range push[1:] {
		if m.GetOp() == pb.Op_OP_CREATE {
			c2b, names[m.GetId()] = m.GetId(), "copy2b"
		}
	}
	if got := pushed(push, names); len(got) != 4 || !strings.HasPrefix(got[0], "task create copy2 ") ||
		got[1] != "task update Gym "+paths(schedulePaths) || !strings.HasPrefix(got[2], "task create copy2b ") || got[3] != "task update Stretch [exdates]" {
		t.Fatalf("complete the current occurrence: %q", got)
	}
	if g := e.stored(gym.String()); g.StartDate.String() != "2026-12-15" || g.Status != ptask.StatusTodo {
		t.Fatalf("Gym after its current occurrence %v %q", g.StartDate, g.Status)
	}
	if k2, k2b := e.stored(c2).SortKey, e.stored(c2b); k2 != planner.KeyBetween(k1, "") || k2b.SortKey != planner.KeyBetween(k2, "") ||
		k2b.Status != ptask.StatusWontDo {
		t.Fatalf("the copies' keys %q %q (%q), want each after the one before", k2, k2b.SortKey, k2b.Status)
	}

	// This occurrence: detached to its own task at a time, which takes the title; the series keeps its own.
	out = e.update(cs, []map[string]any{{"id": read.String(), "occurrence": "2026-12-17", "scope": "this", "title": "Read (long)",
		"schedule": map[string]any{"start": "2026-12-17T20:00", "duration_min": 90}}})
	push, _ = e.spy.last()
	c3 := created(push, "copy3")
	if got := pushed(push, names); len(got) != 3 || !strings.HasPrefix(got[0], "task create copy3 ") || got[1] != "task update Read [exdates]" ||
		got[2] != "task update copy3 [title]" {
		t.Fatalf("this occurrence: %q", got)
	}
	if d := out.Done[0]; d.ID != c3 || d.Title != "Read (long)" || d.Start != "2026-12-17T20:00" || d.End != "2026-12-17T21:30" || d.Status != "todo" || d.Repeat != "" {
		t.Fatalf("the detached occurrence %+v", d)
	}
	if r := e.stored(read.String()); r.Title != "Read" || len(r.Exdates) != 1 || r.Exdates[0].String() != "2026-12-17" {
		t.Fatalf("Read %q %v", r.Title, r.Exdates)
	}

	// This and following: the series ends the day before; the rest is a new series with the patch.
	out = e.update(cs, []map[string]any{{"id": run.String(), "occurrence": "2026-12-17", "scope": "following", "title": "Run 5k"}})
	push, _ = e.spy.last()
	c4 := created(push, "copy4")
	if got := pushed(push, names); len(got) != 5 || !strings.HasPrefix(got[0], "task create copy4 ") || got[1] != "task update Run [exdates]" ||
		got[2] != "task update Run [rrule repeat_mode]" || got[3] != "task update copy4 "+paths(repeatPaths) || got[4] != "task update copy4 [title]" {
		t.Fatalf("this and following: %q", got)
	}
	old, next := e.stored(run.String()), e.stored(c4)
	if old.RRule != "FREQ=DAILY;UNTIL=20261216" || old.Title != "Run" || old.StartDate.String() != "2026-12-14" {
		t.Fatalf("Run ends %q %q %v", old.RRule, old.Title, old.StartDate)
	}
	// COUNT=10 from the 14th: the 14th, 15th (exdated, counted) and 16th are the old series'; 7 are left.
	if next.Title != "Run 5k" || next.RRule != "FREQ=DAILY;COUNT=7" || next.RepeatMode != ptask.RepeatDue || next.StartDate.String() != "2026-12-17" ||
		len(next.Exdates) != 1 || next.Exdates[0].String() != "2026-12-19" || next.Status != ptask.StatusTodo {
		t.Fatalf("the new series %+v", next)
	}
	if len(out.Done) != 2 || out.Done[0].ID != c4 || out.Done[0].Repeat != "every day, 7 times" || out.Done[1].ID != run.String() {
		t.Fatalf("done %+v", out.Done)
	}

	// All: the series itself; "following" at its current occurrence is all of it too.
	e.update(cs, []map[string]any{{"id": stretch.String(), "scope": "all", "title": "Stretch well"},
		{"id": stretch.String(), "occurrence": "2026-12-14", "scope": "following", "priority": "high"}})
	push, _ = e.spy.last()
	if got := pushed(push, names); !slices.Equal(got, []string{"task update Stretch [title]", "task update Stretch [priority]"}) {
		t.Fatalf("all: %q", got)
	}

	before := e.lastSync(a)
	for _, c := range []struct {
		name  string
		patch map[string]any
		want  string
	}{
		{"following done", map[string]any{"id": stretch.String(), "occurrence": "2026-12-20", "scope": "following", "status": "done"},
			"Task 1 (“Stretch well”): a repeating task is completed one occurrence at a time: give its occurrence, with scope this or none."},
		{"not an occurrence", map[string]any{"id": read.String(), "occurrence": "2026-12-17", "title": "x"},
			"Task 1 (“Read”): 2026-12-17 is not an occurrence of this task (get_agenda lists them)."},
		{"an occurrence of a task that does not repeat", map[string]any{"id": c3, "occurrence": "2026-12-17", "title": "x"},
			"Task 1 (“Read (long)”): occurrence and the scopes this and following are for a repeating task."},
		{"an unknown scope", map[string]any{"id": stretch.String(), "scope": "some", "title": "x"},
			"Task 1 (“Stretch well”): scope must be this, following or all."},
		{"an occurrence without a date", map[string]any{"id": stretch.String(), "occurrence": "2026-12-20", "clear_schedule": true},
			"Task 1 (“Stretch well”): an occurrence of a repeating task keeps a date: give it another one, or change the whole task (scope all)."},
		{"a detached occurrence's schedule the planner refuses", map[string]any{"id": read.String(), "occurrence": "2026-12-18", "scope": "this",
			"schedule": map[string]any{"start": "2026-12-18T09:00", "end": "2027-01-05T09:00"}},
			"Task 1 (“Read”): a timed task may last at most 14 days."},
	} {
		if got := e.refusal(cs, "update_tasks", updateArgs([]map[string]any{c.patch})); got != c.want {
			t.Errorf("%s: %q\n want %q", c.name, got, c.want)
		}
	}
	if e.lastSync(a) != before {
		t.Fatal("a refused occurrence edit changed something")
	}
	act, err := actions.Load(e.ctx, e.pool, a.user, uuid.MustParse(out.ActionID))
	if err != nil || act.Tool != "update_tasks" || act.Summary != "Changed 1 task" {
		t.Fatalf("the following edit's action %+v %v", act, err)
	}
}

// An id the workspace does not have — made up, malformed or another account's — fails the whole call before the push,
// naming the item and never hinting that the task exists elsewhere; so do a trashed task, an empty patch and a call
// over 50 patches.
func TestUpdateUnknownIDFails(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, b := e.account(), e.account()
	mine, theirs, old := uuid.New(), uuid.New(), uuid.New()
	e.apply(a, task(mine, a.inbox, "Mine"), task(old, a.inbox, "Old"))
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_TASK, old))
	e.apply(b, task(theirs, b.inbox, "Theirs"))
	cs := e.connect(a.token, "")
	made := uuid.New()
	many := make([]map[string]any, 51)
	for i := range many {
		many[i] = map[string]any{"id": mine.String(), "title": "Mine"}
	}
	before := e.lastSync(a)
	for _, c := range []struct {
		name string
		args map[string]any
		want string
	}{
		{"made up", updateArgs([]map[string]any{{"id": mine.String(), "title": "Changed"}, {"id": made.String(), "title": "Y"}}),
			"Task 2: no task has the id “" + made.String() + "” (find_tasks and get_agenda give the ids)."},
		{"another account's", updateArgs([]map[string]any{{"id": theirs.String(), "title": "Mine now"}}),
			"Task 1: no task has the id “" + theirs.String() + "” (find_tasks and get_agenda give the ids)."},
		{"malformed", updateArgs([]map[string]any{{"id": "task-1", "title": "Y"}}),
			"Task 1: no task has the id “task-1” (find_tasks and get_agenda give the ids)."},
		{"trashed", updateArgs([]map[string]any{{"id": old.String(), "title": "Y"}}),
			"Task 1 (“Old”): it is in Trash: get_trash lists what can be restored."},
		{"nothing to change", updateArgs([]map[string]any{{"id": mine.String()}}),
			"Task 1 (“Mine”): nothing to change: give a field to change besides the id."},
		{"none", updateArgs([]map[string]any{}), "Give at least one task."},
		{"51", updateArgs(many), "At most 50 tasks in one call; this one has 51: send them in parts."},
	} {
		if got := e.refusal(cs, "update_tasks", c.args); got != c.want {
			t.Errorf("%s: %q\n want %q", c.name, got, c.want)
		}
	}
	if e.lastSync(a) != before || e.stored(mine.String()).Title != "Mine" || e.stored(theirs.String()).Title != "Theirs" {
		t.Fatal("a refused call changed something")
	}
	if n := e.count(`SELECT count(*) FROM assistant_action`); n != 0 {
		t.Fatalf("%d actions recorded, want none", n)
	}
}

// With no zone known, a change to a time refuses with the city question; an all-day one is made and answered in UTC.
func TestUpdateNeedsZone(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	e.setCaller(a, func(c *tools.Caller) { c.Zone = "" })
	plan, idea := uuid.New(), uuid.New()
	e.apply(a, task(plan, a.inbox, "Plan"), task(idea, a.inbox, "Idea"))
	cs := e.connect(a.token, "")
	const city = "I don't know your time zone yet — which city are you in?"
	for _, patch := range []map[string]any{
		{"id": plan.String(), "schedule": map[string]any{"start": "2026-12-14T18:00"}},
		{"id": idea.String(), "repeat": map[string]any{"rule": "FREQ=DAILY"}},
	} {
		if got := e.refusal(cs, "update_tasks", updateArgs([]map[string]any{{"id": plan.String(), "title": "Fine"}, patch})); got != city {
			t.Fatalf("%v: %q", patch, got)
		}
	}
	if e.stored(plan.String()).Title != "Plan" {
		t.Fatal("a refused call renamed the plan")
	}
	out := e.update(cs, []map[string]any{{"id": plan.String(), "schedule": map[string]any{"date": "2026-12-15"}}})
	if out.Zone != "UTC" || out.ZoneNote != zoneUnknown || out.Done[0].Date != "2026-12-15" {
		t.Fatalf("all-day without a zone: %+v", out)
	}
}

// When nothing of a push applied (the person trashed the task meanwhile), the answer names what failed and claims no
// change: no action id, no undo, the summary "Nothing was changed" — the assistant's own summary included.
func TestWritesNothingAppliedClaimsNoChange(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	plan, work := uuid.New(), uuid.New()
	e.apply(a, task(plan, a.inbox, "Plan"), newList(work, uuid.Nil, "Work", "", "b"))
	cs := e.connect(a.token, "")

	e.spy.around(func() { e.apply(a, trash(pb.EntityKind_ENTITY_KIND_TASK, plan)) }, nil)
	out := e.update(cs, []map[string]any{{"id": plan.String(), "title": "Plan it"}}, map[string]any{"summary": "Renamed the plan"})
	if out.Summary != "Nothing was changed" || out.ActionID != "" || out.Undo != "" || len(out.Done) != 0 || len(out.Failed) != 1 ||
		out.Failed[0].Item != "Task 1 (“Plan”)" || !strings.HasPrefix(out.Failed[0].Reason, "todopia did not take it: ") {
		t.Fatalf("update with nothing applied: %+v", out)
	}

	e.spy.around(func() { e.apply(a, trash(pb.EntityKind_ENTITY_KIND_LIST, work)) }, nil)
	out = e.create(cs, []map[string]any{{"title": "Draft", "list": "Work"}})
	if out.Summary != "Nothing was changed" || out.ActionID != "" || out.Undo != "" || len(out.Done) != 0 || len(out.Failed) != 1 {
		t.Fatalf("create with nothing applied: %+v", out)
	}
	if n := e.count(`SELECT count(*) FROM assistant_action`); n != 0 {
		t.Fatalf("%d actions recorded, want none", n)
	}
}

// A push that committed is answered as made even when its tasks cannot be read back: the action id, the summary and
// the undo hint, the tasks by id alone and a note saying so (never "try again", which would make it twice); the read's
// failure is logged.
func TestWritesAnswerIDsWhenReadBackFails(t *testing.T) {
	t.Parallel()
	for _, tool := range []string{"create_tasks", "update_tasks"} {
		t.Run(tool, func(t *testing.T) {
			e := newEnv(t, withToolsPool())
			a := e.account()
			plan := uuid.New()
			e.apply(a, task(plan, a.inbox, "Plan"))
			cs := e.connect(a.token, "")
			e.spy.around(nil, e.toolsPool.Close)
			var out writeAnswer
			if tool == "create_tasks" {
				out = e.create(cs, []map[string]any{{"title": "Call"}})
			} else {
				out = e.update(cs, []map[string]any{{"id": plan.String(), "title": "Plan it"}})
			}
			if out.ActionID == "" || out.Undo != undoHint || out.Note != "The change was made, but its tasks could not be read back: get_task shows them." ||
				len(out.Done) != 1 || out.Done[0].ID == "" || out.Done[0].Title != "" {
				t.Fatalf("answer %+v", out)
			}
			if tool == "create_tasks" && (out.Summary != "Created 1 task" || e.stored(out.Done[0].ID).Title != "Call") {
				t.Fatalf("created %+v", out)
			}
			if tool == "update_tasks" && (out.Summary != "Changed 1 task" || out.Done[0].ID != plan.String() || e.stored(plan.String()).Title != "Plan it") {
				t.Fatalf("updated %+v", out)
			}
			logs := e.logs.String()
			if !strings.Contains(logs, "assistants: read back") || !strings.Contains(logs, "tool="+tool) || !strings.Contains(logs, "outcome=ok") {
				t.Fatalf("log:\n%s", logs)
			}
			if _, err := actions.Load(e.ctx, e.pool, a.user, uuid.MustParse(out.ActionID)); err != nil {
				t.Fatalf("the action: %v", err)
			}
		})
	}
}

// A patch that opens a task (a note made a task, a done task reopened, a backlog task taken out) opens it before its
// other fields, so a note given a date, a repeat, reminders and a priority with status todo takes them; the field
// groups of one row go out as one UPDATE (R27), the opening apart.
func TestUpdateOpensBeforeFields(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	idea, memo, old, later := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	note := status(pb.TaskStatus_TASK_STATUS_NOTE)
	e.apply(a, task(idea, a.inbox, "Idea", note), task(memo, a.inbox, "Memo", note),
		task(old, a.inbox, "Old", onDays("2026-12-15", "2026-12-15"), status(pb.TaskStatus_TASK_STATUS_DONE)),
		task(later, a.inbox, "Later", status(pb.TaskStatus_TASK_STATUS_BACKLOG)))
	cs := e.connect(a.token, "")
	names := map[string]string{idea.String(): "Idea", memo.String(): "Memo", old.String(): "Old", later.String(): "Later"}

	e.update(cs, []map[string]any{
		{"id": idea.String(), "status": "todo", "priority": "high", "schedule": map[string]any{"date": "2026-12-16"},
			"reminders": []any{map[string]any{"days_before": 0}}},
		{"id": memo.String(), "status": "todo", "repeat": map[string]any{"rule": "FREQ=DAILY"}},
		{"id": old.String(), "status": "todo", "repeat": map[string]any{"rule": "FREQ=WEEKLY;BYDAY=TU"}},
		{"id": later.String(), "status": "todo", "schedule": map[string]any{"date": "2026-12-17"}},
	})
	push, _ := e.spy.last()
	if got, want := pushed(push, names), []string{
		"task update Idea [status]", "task update Idea " + paths([]string{"priority"}, schedulePaths, []string{"reminders"}),
		"task update Memo [status]", "task update Memo " + paths(schedulePaths, repeatPaths),
		"task update Old [status]", "task update Old " + paths(repeatPaths),
		"task update Later [status]", "task update Later " + paths(schedulePaths),
	}; !slices.Equal(got, want) {
		t.Fatalf("push\n got %q\nwant %q", got, want)
	}
	if got := e.stored(idea.String()); got.Status != ptask.StatusTodo || got.Priority != 3 || got.StartDate.String() != "2026-12-16" || len(got.Reminders) != 1 {
		t.Fatalf("Idea %+v", got)
	}
	// Undated, it starts today in the person's zone (the 13th in Chisinau).
	if got := e.stored(memo.String()); got.Status != ptask.StatusTodo || got.RRule != "FREQ=DAILY" || got.StartDate.String() != "2026-12-13" {
		t.Fatalf("Memo %+v", got)
	}
	if got := e.stored(old.String()); got.Status != ptask.StatusTodo || got.RRule != "FREQ=WEEKLY;BYDAY=TU" {
		t.Fatalf("Old %+v", got)
	}
	if got := e.stored(later.String()); got.Status != ptask.StatusTodo || got.StartDate.String() != "2026-12-17" {
		t.Fatalf("Later %+v", got)
	}
}

// "This and following" gives the new series the old one's checklist: its live subtree copied as open tasks (new ids,
// the titles, descriptions, priorities, tags and order, the depth; a closed one to do again, a note a note, a trashed
// one left out), while the old series keeps its own. A schedule anchors the new series off the split day, but never
// on or before an occurrence the old series keeps (R28). An UNTIL rule ends the old series earlier and stays the new
// one's.
func TestUpdateFollowingCopiesSubtasks(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	review, inbox0, plan, budget, notes, gone, deep, daily := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	due := pb.RepeatMode_REPEAT_MODE_DUE
	e.apply(a, newTag(deep, "deep", "", "a"),
		task(review, a.inbox, "Review", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=WEEKLY;BYDAY=MO", due)),
		task(inbox0, a.inbox, "Inbox zero", under(review), sortKey("a1"), described("Empty it"), priority(2)),
		task(plan, a.inbox, "Plan", under(review), sortKey("a2"), status(pb.TaskStatus_TASK_STATUS_DONE)),
		task(budget, a.inbox, "Budget", under(plan), sortKey("a1")),
		task(notes, a.inbox, "Notes", under(review), sortKey("a3"), status(pb.TaskStatus_TASK_STATUS_NOTE)),
		task(gone, a.inbox, "Gone", under(review), sortKey("a4")),
		link(plan, deep),
		task(daily, a.inbox, "Daily", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY;UNTIL=20261231", due)))
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_TASK, gone))
	cs := e.connect(a.token, "")

	before := e.lastSync(a)
	if got := e.refusal(cs, "update_tasks", updateArgs([]map[string]any{{"id": review.String(), "occurrence": "2026-12-28", "scope": "following",
		"schedule": map[string]any{"date": "2026-12-21"}}})); got != "Task 1 (“Review”): the new schedule starts on or before 2026-12-21, "+
		"an occurrence the task keeps: give it a later day." {
		t.Fatalf("a new series on a kept occurrence: %q", got)
	}
	if e.lastSync(a) != before {
		t.Fatal("a refused split changed something")
	}

	out := e.update(cs, []map[string]any{{"id": review.String(), "occurrence": "2026-12-28", "scope": "following", "title": "Review (Fri)",
		"schedule": map[string]any{"date": "2026-12-25"}, "repeat": map[string]any{"rule": "FREQ=WEEKLY;BYDAY=FR"}}})
	next := e.stored(out.Done[0].ID)
	if next.Title != "Review (Fri)" || next.StartDate.String() != "2026-12-25" || next.RRule != "FREQ=WEEKLY;BYDAY=FR" {
		t.Fatalf("the new series %+v", next)
	}
	if old := e.stored(review.String()); old.RRule != "FREQ=WEEKLY;UNTIL=20261227;BYDAY=MO" && old.RRule != "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261227" {
		t.Fatalf("the old series' rule %q", old.RRule)
	}
	type sub struct {
		title, status, desc string
		priority            int
		tags                []string
	}
	children := func(parent uuid.UUID, copied bool) []sub {
		var out []sub
		rows, err := e.pool.Query(e.ctx, `SELECT t.id, t.title, t.status, t.description_md, t.priority FROM task t
			WHERE t.parent_task_id = $1 AND t.deleted_at IS NULL ORDER BY t.sort_key, t.id`, parent)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var ids []uuid.UUID
		for rows.Next() {
			var id uuid.UUID
			var s sub
			if err := rows.Scan(&id, &s.title, &s.status, &s.desc, &s.priority); err != nil {
				t.Fatal(err)
			}
			ids, out = append(ids, id), append(out, s)
		}
		rows.Close()
		for k, id := range ids {
			tr, err := e.pool.Query(e.ctx, `SELECT g.name FROM task_tag tt JOIN tag g ON g.id = tt.tag_id WHERE tt.task_id = $1 ORDER BY g.name`, id)
			if err != nil {
				t.Fatal(err)
			}
			for tr.Next() {
				var n string
				if err := tr.Scan(&n); err != nil {
					t.Fatal(err)
				}
				out[k].tags = append(out[k].tags, n)
			}
			tr.Close()
			if copied && (id == inbox0 || id == plan || id == notes || id == budget || id == gone) {
				t.Fatalf("a copied subtask kept its original's id %s", id)
			}
		}
		return out
	}
	got := children(next.ID, true)
	want := []sub{{title: "Inbox zero", status: "todo", desc: "Empty it", priority: 2}, {title: "Plan", status: "todo", tags: []string{"deep"}},
		{title: "Notes", status: "note"}}
	if len(got) != len(want) {
		t.Fatalf("the new series' subtasks %+v, want %+v", got, want)
	}
	for k := range want {
		if got[k].title != want[k].title || got[k].status != want[k].status || got[k].desc != want[k].desc || got[k].priority != want[k].priority ||
			!slices.Equal(got[k].tags, want[k].tags) {
			t.Fatalf("subtask %d %+v, want %+v", k, got[k], want[k])
		}
	}
	var planCopy uuid.UUID
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM task WHERE parent_task_id = $1 AND title = 'Plan'`, next.ID).Scan(&planCopy); err != nil {
		t.Fatal(err)
	}
	if g := children(planCopy, true); len(g) != 1 || g[0].title != "Budget" || g[0].status != "todo" {
		t.Fatalf("Plan's copy's subtasks %+v", g)
	}
	if g := children(review, false); len(g) != 3 || g[1].title != "Plan" || g[1].status != "done" {
		t.Fatalf("the old series' subtasks %+v", g)
	}
	if len(out.Done) != 2 || out.Done[0].Subtasks != 3 || out.Done[1].ID != review.String() {
		t.Fatalf("done %+v", out.Done)
	}

	out = e.update(cs, []map[string]any{{"id": daily.String(), "occurrence": "2026-12-20", "scope": "following", "title": "Daily (new)"}})
	if old, nd := e.stored(daily.String()), e.stored(out.Done[0].ID); old.RRule != "FREQ=DAILY;UNTIL=20261219" || nd.RRule != "FREQ=DAILY;UNTIL=20261231" ||
		nd.StartDate.String() != "2026-12-20" || nd.Title != "Daily (new)" {
		t.Fatalf("an UNTIL rule split: %q, new %q from %v", old.RRule, nd.RRule, nd.StartDate)
	}
}

// clear_schedule removes a task's date with its reminders, and a series' repeat with it (A5); clear_repeat stops a
// repeat and keeps the date; a repeat given without a mode keeps the task's own.
func TestUpdateClearsAndKeeps(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	call, gym, run, water := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	due, completion := pb.RepeatMode_REPEAT_MODE_DUE, pb.RepeatMode_REPEAT_MODE_COMPLETION
	day := reminding(&pb.Reminder{Kind: &pb.Reminder_Day{Day: &pb.DayReminder{DaysBefore: 0, Minute: 540}}})
	e.apply(a, task(call, a.inbox, "Call", onDays("2026-12-15", "2026-12-15"), day),
		task(gym, a.inbox, "Gym", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", due, "2026-12-16"), day),
		task(run, a.inbox, "Run", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", due)),
		task(water, a.inbox, "Water", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", completion)))
	cs := e.connect(a.token, "")
	names := map[string]string{call.String(): "Call", gym.String(): "Gym", run.String(): "Run", water.String(): "Water"}
	e.update(cs, []map[string]any{
		{"id": call.String(), "clear_schedule": true},
		{"id": gym.String(), "clear_schedule": true},
		{"id": run.String(), "clear_repeat": true},
		{"id": water.String(), "repeat": map[string]any{"rule": "FREQ=WEEKLY"}},
	})
	push, _ := e.spy.last()
	if got, want := pushed(push, names), []string{
		"task update Call " + paths(schedulePaths, []string{"reminders"}),
		"task update Gym " + paths(schedulePaths, repeatPaths, []string{"reminders"}),
		"task update Run " + paths(repeatPaths),
		"task update Water " + paths(repeatPaths),
	}; !slices.Equal(got, want) {
		t.Fatalf("push\n got %q\nwant %q", got, want)
	}
	if c := e.stored(call.String()); c.ScheduleKind != ptask.ScheduleNone || len(c.Reminders) != 0 {
		t.Fatalf("Call %+v", c)
	}
	if g := e.stored(gym.String()); g.ScheduleKind != ptask.ScheduleNone || g.RRule != "" || len(g.Exdates) != 0 || len(g.Reminders) != 0 {
		t.Fatalf("Gym %+v", g)
	}
	if r := e.stored(run.String()); r.RRule != "" || r.StartDate.String() != "2026-12-14" {
		t.Fatalf("Run %+v", r)
	}
	if w := e.stored(water.String()); w.RRule != "FREQ=WEEKLY" || w.RepeatMode != ptask.RepeatCompletion {
		t.Fatalf("Water %q %q, want its own completion mode kept", w.RRule, w.RepeatMode)
	}
}

// One patch's field groups go out as one UPDATE of the row (R27), so 50 patches each with a priority, a description
// and an existing tag fit one push of 100; a patch that takes more than 100 changes along (a task with 120 open
// subtasks completed) is refused before the push.
func TestUpdateCaps(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	errand := uuid.New()
	ids := make([]uuid.UUID, 50)
	setup := []*pb.Mutation{newTag(errand, "errand", "", "a")}
	for i := range ids {
		ids[i] = uuid.New()
		setup = append(setup, task(ids[i], a.inbox, fmt.Sprintf("Task %d", i+1)))
	}
	e.apply(a, setup...)
	cs := e.connect(a.token, "")
	ps := make([]map[string]any, len(ids))
	for i, id := range ids {
		ps[i] = map[string]any{"id": id.String(), "priority": "low", "description": "Later", "add_tags": []string{"errand"}}
	}
	out := e.update(cs, ps)
	if push, _ := e.spy.last(); len(push) != 100 || len(out.Done) != 50 || len(out.Failed) != 0 {
		t.Fatalf("a push of %d, done %d, failed %+v", len(push), len(out.Done), out.Failed)
	}
	for _, id := range ids {
		if got := e.stored(id.String()); got.Priority != 1 || got.DescriptionMD != "Later" ||
			e.count(`SELECT count(*) FROM task_tag WHERE id = $1`, tasktag.LinkID(id, errand)) != 1 {
			t.Fatalf("%s: %+v", id, got)
		}
	}

	big := uuid.New()
	subs := []*pb.Mutation{task(big, a.inbox, "Big")}
	for i := range 120 {
		subs = append(subs, task(uuid.New(), a.inbox, fmt.Sprintf("Step %d", i+1), under(big)))
	}
	e.apply(a, subs[:61]...)
	e.apply(a, subs[61:]...)
	before := e.lastSync(a)
	if got := e.refusal(cs, "update_tasks", updateArgs([]map[string]any{{"id": big.String(), "status": "done"}})); got !=
		"These changes, with the subtasks and tags they take along, make 121 changes; one call makes at most 100: send fewer tasks at once." {
		t.Fatalf("over 100 changes: %q", got)
	}
	if e.lastSync(a) != before {
		t.Fatal("a refused call changed something")
	}
}

// A patch that reopens a task and moves it moves it first (R30): the reopen reopens the closed chain of its new
// parent, as the web's placeTask and reopenUp would after the move, and never its old parent's.
func TestUpdateReopenMovesFirst(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	release, ship, fix, project, launch, ops := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	done := status(pb.TaskStatus_TASK_STATUS_DONE)
	e.apply(a, task(release, a.inbox, "Release", done), task(ship, a.inbox, "Ship", under(release), done), task(fix, a.inbox, "Fix", under(release), done),
		task(project, a.inbox, "Project", done), task(launch, a.inbox, "Launch", under(project), done), task(ops, a.inbox, "Ops"))
	cs := e.connect(a.token, "")
	names := map[string]string{release.String(): "Release", ship.String(): "Ship", fix.String(): "Fix", project.String(): "Project",
		launch.String(): "Launch", ops.String(): "Ops"}
	e.update(cs, []map[string]any{
		{"id": ship.String(), "status": "todo", "parent": launch.String()},
		{"id": fix.String(), "status": "todo", "parent": ops.String()},
	})
	push, _ := e.spy.last()
	if got, want := pushed(push, names), []string{
		"task update Ship [list_id parent_task_id sort_key]", "task update Ship [status]", "task update Launch [status]", "task update Project [status]",
		"task update Fix [list_id parent_task_id sort_key]", "task update Fix [status]",
	}; !slices.Equal(got, want) {
		t.Fatalf("push\n got %q\nwant %q", got, want)
	}
	for id, want := range map[uuid.UUID]ptask.Status{release: ptask.StatusDone, ship: ptask.StatusTodo, launch: ptask.StatusTodo,
		project: ptask.StatusTodo, fix: ptask.StatusTodo, ops: ptask.StatusTodo} {
		if got := e.stored(id.String()).Status; got != want {
			t.Errorf("%s: %q, want %q", names[id.String()], got, want)
		}
	}
	if p := e.stored(ship.String()).ParentTaskID; p == nil || *p != launch {
		t.Fatalf("Ship's parent %v, want Launch", p)
	}
}

// update_tasks moving a task into a list with a goal links it to the goal unless it has a live goal of its own; a
// move within the list writes no goal (ADR 0076).
func TestUpdateMoveTakesTheListGoal(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	goal, other, launch, plain, owned, stays := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	mkGoal := func(id uuid.UUID, title string) *pb.Mutation {
		return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_GOAL, Id: id.String(), Op: pb.Op_OP_CREATE,
			Mask:  mask("title", "color", "start_date", "target_value", "sort_key"),
			Patch: &pb.Mutation_Goal{Goal: &pb.Goal{Title: title, Color: "green", StartDate: "2026-12-01", TargetValue: 100, SortKey: "a" + title}}}
	}
	l := newList(launch, uuid.Nil, "Launch", "", "b")
	l.GetList().GoalId = goal.String()
	l.Mask.Paths = append(l.Mask.Paths, "goal_id")
	e.apply(a, mkGoal(goal, "todopia"), mkGoal(other, "other"), l,
		task(plain, a.inbox, "Plain"), task(owned, a.inbox, "Owned", stepOf(other)), task(stays, launch, "Stays"))
	cs := e.connect(a.token, "")
	e.update(cs, []map[string]any{{"id": plain.String(), "list": "Launch"}, {"id": owned.String(), "list": "Launch"}})
	if g := e.stored(plain.String()).GoalID; g == nil || *g != goal {
		t.Fatalf("plain: goal %v, want the list's", g)
	}
	if g := e.stored(owned.String()).GoalID; g == nil || *g != other {
		t.Fatalf("owned: goal %v, want its own", g)
	}
	e.update(cs, []map[string]any{{"id": stays.String(), "list": "Launch", "parent": ""}})
	if g := e.stored(stays.String()).GoalID; g != nil {
		t.Fatalf("a task already in the list was linked: %v", g)
	}
}

// A parent update_tasks moves into a list with a goal takes it, and so do its live subtasks without a live goal of
// their own (they move with it); a note takes none (ADR 0076).
func TestUpdateMoveLinksSubtasksButNotNotes(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	goal, other, launch, p, k1, k2, note := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	mkGoal := func(id uuid.UUID, title string) *pb.Mutation {
		return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_GOAL, Id: id.String(), Op: pb.Op_OP_CREATE,
			Mask:  mask("title", "color", "start_date", "target_value", "sort_key"),
			Patch: &pb.Mutation_Goal{Goal: &pb.Goal{Title: title, Color: "green", StartDate: "2026-12-01", TargetValue: 100, SortKey: "a" + title}}}
	}
	l := newList(launch, uuid.Nil, "Launch", "", "b")
	l.GetList().GoalId = goal.String()
	l.Mask.Paths = append(l.Mask.Paths, "goal_id")
	e.apply(a, mkGoal(goal, "todopia"), mkGoal(other, "other"), l,
		task(p, a.inbox, "Parent"), task(k1, a.inbox, "Kid", under(p)), task(k2, a.inbox, "Owned kid", under(p), stepOf(other)),
		task(note, a.inbox, "A note", status(pb.TaskStatus_TASK_STATUS_NOTE)))
	cs := e.connect(a.token, "")
	e.update(cs, []map[string]any{{"id": p.String(), "list": "Launch"}, {"id": note.String(), "list": "Launch"}})
	for _, c := range []struct {
		id   uuid.UUID
		want *uuid.UUID
	}{{p, &goal}, {k1, &goal}, {k2, &other}, {note, nil}} {
		got := e.stored(c.id.String())
		if got.ListID != launch {
			t.Fatalf("%s not moved: %v", got.Title, got.ListID)
		}
		if (got.GoalID == nil) != (c.want == nil) || (got.GoalID != nil && *got.GoalID != *c.want) {
			t.Errorf("%s: goal %v, want %v", got.Title, got.GoalID, c.want)
		}
	}
}

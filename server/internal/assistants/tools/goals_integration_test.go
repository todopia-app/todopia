//go:build integration

package tools_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// get_goals' answer as an assistant reads it.
type goalAnswer struct {
	ID         string    `json:"id"`
	Title      string    `json:"title"`
	Start      float64   `json:"start"`
	Current    float64   `json:"current"`
	Target     float64   `json:"target"`
	Percent    int       `json:"percent"`
	Unit       string    `json:"unit"`
	Prefix     string    `json:"prefix"`
	StartDate  string    `json:"start_date"`
	Deadline   string    `json:"deadline"`
	Milestones []float64 `json:"milestones"`
	Color      string    `json:"color"`
	OpenSteps  int       `json:"open_steps"`
	DoneSteps  int       `json:"done_steps"`
	Measure    string    `json:"measure"`
	Why        string    `json:"why"`
	Area       string    `json:"area"`
}

func (e *env) getGoals(token string) []goalAnswer {
	e.t.Helper()
	var out struct {
		Goals []goalAnswer `json:"goals"`
	}
	e.read(e.connect(token, ""), "get_goals", map[string]any{}, &out)
	return out.Goals
}

// checkin is a number the person logs on a goal in the app.
func checkin(goal, date string, value float64) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN, Id: uuid.NewString(), Op: pb.Op_OP_CREATE,
		Mask: mask("goal_id", "date", "value", "source"), Patch: &pb.Mutation_GoalCheckin{GoalCheckin: &pb.GoalCheckin{GoalId: goal, Date: date,
			Value: value, Source: pb.CheckinSource_CHECKIN_SOURCE_MANUAL}}}
}

// "I want to open my own online shop, break it into small steps": a goal, then its steps as tasks with subtasks on it;
// the goal says where it is and how many steps it has, and each change is undone on its own.
func TestGoalBrokenIntoSteps(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")

	made := e.change(cs, "manage_goals", map[string]any{"create": []map[string]any{{"title": " Open my online shop ", "target": 10, "unit": "orders",
		"deadline": "2027-03-31", "milestones": []float64{5, 1, 5}}}, "summary": "Set the shop goal"})
	if made.Summary != "Set the shop goal" || len(made.Done) != 1 || made.Done[0].Kind != "goal" || made.Done[0].Name != "Open my online shop" {
		t.Fatalf("manage_goals %+v", made)
	}
	e.covers(a, made, "manage_goals")
	goal := made.Done[0].ID

	steps := e.create(cs, []map[string]any{
		{"ref": "pick", "title": "Pick one thing to sell", "goal": goal, "schedule": map[string]any{"start": "2026-12-14T17:00", "duration_min": 90}},
		{"title": "Write down ten ideas", "parent": "pick"},
		{"title": "Make a simple page", "goal": "open my ONLINE shop", "schedule": map[string]any{"date": "2026-12-15"}},
	})
	if len(steps.Done) != 3 || len(steps.Failed) != 0 {
		t.Fatalf("create_tasks %+v", steps)
	}
	for i, want := range []string{goal, "", goal} {
		got := ""
		if g := e.stored(steps.Done[i].ID).GoalID; g != nil {
			got = g.String()
		}
		if got != want {
			t.Errorf("%s: goal %q, want %q", steps.Done[i].Title, got, want)
		}
	}

	e.apply(a, checkin(goal, "2026-12-13", 2), setStatus(uuid.MustParse(steps.Done[2].ID), pb.TaskStatus_TASK_STATUS_DONE))
	gs := e.getGoals(a.token)
	if len(gs) != 1 {
		t.Fatalf("goals %+v, want one", gs)
	}
	g := gs[0]
	if g.ID != goal || g.Start != 0 || g.Current != 2 || g.Target != 10 || g.Percent != 20 || g.Unit != "orders" || g.StartDate != "2026-12-13" ||
		g.Deadline != "2027-03-31" || !slices.Equal(g.Milestones, []float64{1, 5}) || g.Color == "" || g.OpenSteps != 1 || g.DoneSteps != 1 {
		t.Fatalf("goal %+v", g)
	}

	if out := e.undoChange(cs, steps.ActionID); out.Kept != 0 {
		t.Fatalf("undo the steps: %+v", out)
	}
	for _, s := range steps.Done {
		if e.stored(s.ID).DeletedAt == nil {
			t.Errorf("%s is not in Trash", s.Title)
		}
	}
	// The person logged a number on it: the goal stays, and says so.
	if out := e.undoChange(cs, made.ActionID); out.Kept != 1 || !slices.Equal(out.KeptTitles, []string{"Open my online shop"}) ||
		!strings.Contains(out.Summary, "1 goal kept") {
		t.Fatalf("undo a goal with a number on it: %+v", out)
	}
	if b := e.batchOf("goal", uuid.MustParse(goal)); b != "" {
		t.Fatal("the goal went to Trash with the person's number")
	}
}

// An undone goal goes to Trash, where get_trash shows it and restore_from_trash brings it back; the person's own task on
// it stays where it is.
func TestUndoGoalCreation(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	made := e.change(cs, "manage_goals", map[string]any{"create": []map[string]any{{"title": "Run a half marathon", "target": 21.1, "unit": "km"}}})
	if made.Summary != "Created 1 goal" {
		t.Fatalf("summary %q", made.Summary)
	}
	goal := uuid.MustParse(made.Done[0].ID)
	mine := newTask(uuid.New(), a.inbox, uuid.Nil, "Buy shoes", pb.TaskStatus_TASK_STATUS_TODO)
	mine.GetTask().GoalId, mine.Mask.Paths = goal.String(), append(mine.Mask.Paths, "goal_id")
	e.apply(a, mine)

	if out := e.undoChange(cs, made.ActionID); out.Summary != "Undone." {
		t.Fatalf("undo %+v", out)
	}
	batch := e.batchOf("goal", goal)
	if batch == "" || len(e.getGoals(a.token)) != 0 {
		t.Fatal("the goal is not in Trash")
	}
	if e.stored(mine.Id).DeletedAt != nil {
		t.Fatal("the person's task went to Trash with the goal")
	}
	var trash struct {
		Batches []struct{ Batch, Kind, Title string } `json:"batches"`
	}
	e.read(cs, "get_trash", map[string]any{}, &trash)
	if len(trash.Batches) != 1 || trash.Batches[0].Kind != "goal" || trash.Batches[0].Batch != batch || trash.Batches[0].Title != "Run a half marathon" {
		t.Fatalf("get_trash %+v", trash)
	}
	back := e.change(cs, "restore_from_trash", map[string]any{"batch": batch})
	if back.Summary != "Restored 1 goal" || len(e.getGoals(a.token)) != 1 {
		t.Fatalf("restore %+v", back)
	}
	if out := e.undoChange(cs, back.ActionID); out.Summary != "Undone." || len(e.getGoals(a.token)) != 0 {
		t.Fatalf("undo the restore: %+v", out)
	}
}

// A change of a goal writes only what changes, and its undo puts back only what the person has not changed since.
func TestManageGoalsUpdate(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	made := e.change(cs, "manage_goals", map[string]any{"create": []map[string]any{
		{"title": "Save for a car", "target": 10000.005, "prefix": "$", "milestones": []float64{2500}, "color": "Red"},
		{"title": "Weigh less", "start": 92, "target": 80, "unit": "kg", "milestones": []float64{85, 90}}}})
	if made.Summary != "Created 2 goals" || made.Done[0].Color != "red" || made.Done[1].Color != "orange" {
		t.Fatalf("created %+v", made)
	}
	gs := e.getGoals(a.token)
	if gs[0].Target != 10000.01 && gs[0].Target != 10000 { // two decimals, whichever side the double falls
		t.Fatalf("target %v", gs[0].Target)
	}
	if !slices.Equal(gs[1].Milestones, []float64{90, 85}) {
		t.Fatalf("a goal that goes down: milestones %v", gs[1].Milestones)
	}

	out := e.change(cs, "manage_goals", map[string]any{"update": []map[string]any{{"goal": "save for a CAR", "target": 12000, "deadline": "2027-06-01",
		"title": "Save for a car", "milestones": []float64{}}}})
	act := e.covers(a, out, "manage_goals")
	if push, _ := e.spy.last(); !slices.Equal(push[0].GetMask().GetPaths(), []string{"target_value", "deadline", "milestones"}) {
		t.Fatalf("mask %v", push[0].GetMask().GetPaths())
	}
	// The person moves the deadline since.
	e.apply(a, &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_GOAL, Id: made.Done[0].ID, Op: pb.Op_OP_UPDATE,
		Mask: mask("deadline"), Patch: &pb.Mutation_Goal{Goal: &pb.Goal{Deadline: "2027-07-01"}}})
	if u := e.undoChange(cs, act.ID.String()); u.Kept != 1 {
		t.Fatalf("undo %+v", u)
	}
	if g := e.getGoals(a.token)[0]; g.Target == 12000 || !slices.Equal(g.Milestones, []float64{2500}) || g.Deadline != "2027-07-01" {
		t.Fatalf("after the undo %+v", g)
	}

	before := e.pushes()
	if same := e.change(cs, "manage_goals", map[string]any{"update": []map[string]any{{"goal": made.Done[1].ID, "unit": "kg"}}}); same.ActionID != "" ||
		same.Summary != "Nothing was changed" || e.pushes() != before {
		t.Fatalf("a change to what it is: %+v", same)
	}
}

// What manage_goals and a task's goal refuse, in words that name the item; nothing is written.
func TestGoalRefusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, b := e.account(), e.account()
	cs := e.connect(a.token, "")
	theirs := e.change(e.connect(b.token, ""), "manage_goals", map[string]any{"create": []map[string]any{{"title": "Theirs", "target": 1}}})
	e.change(cs, "manage_goals", map[string]any{"create": []map[string]any{{"title": "Twin", "target": 1}, {"title": "twin", "target": 1}, {"title": "Gone", "target": 1}}})
	gone := e.getGoals(a.token)[2].ID
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_GOAL, uuid.MustParse(gone)))
	before := e.pushes()
	create := func(g map[string]any) map[string]any { return map[string]any{"create": []map[string]any{g}} }
	task := func(x map[string]any) map[string]any { return map[string]any{"tasks": []map[string]any{x}} }
	for _, c := range []struct {
		name, tool string
		args       map[string]any
		want       string
	}{
		{"nothing", "manage_goals", map[string]any{}, "Give at least one goal to create or change, or a number to log."},
		{"no title", "manage_goals", create(map[string]any{"title": " ", "target": 1}), "New goal 1: title must be 1-200 characters."},
		{"no way to go", "manage_goals", create(map[string]any{"title": "X", "target": 0}), "New goal 1 (“X”): its target must differ from its start."},
		{"a past deadline", "manage_goals", create(map[string]any{"title": "X", "target": 1, "deadline": "2026-12-13"}),
			"New goal 1 (“X”): its deadline must be a day after 2026-12-13, the day it starts."},
		{"a milestone past the target", "manage_goals", create(map[string]any{"title": "X", "target": 5, "milestones": []float64{6}}), "strictly between"},
		{"by a number without a target", "manage_goals", create(map[string]any{"title": "X", "measure": "number"}), "New goal 1 (“X”): a goal by a number needs its target."},
		{"a number on steps", "manage_goals", create(map[string]any{"title": "X", "measure": "steps", "target": 5}), "it moves when its tasks are done (update_tasks)"},
		{"an unknown area", "manage_goals", create(map[string]any{"title": "X", "area": "soul"}), "“soul” is not a life area"},
		{"two of a name", "manage_goals", map[string]any{"update": []map[string]any{{"goal": "twin", "target": 2}}}, "2 goals are called “twin”"},
		{"in Trash", "manage_goals", map[string]any{"update": []map[string]any{{"goal": gone, "target": 2}}}, "it is in Trash already"},
		{"another account's", "manage_goals", map[string]any{"update": []map[string]any{{"goal": theirs.Done[0].ID, "target": 2}}}, "no goal is called"},
		{"nothing to change", "manage_goals", map[string]any{"update": []map[string]any{{"goal": gone}}}, "in Trash"},
		{"a task on no goal", "create_tasks", task(map[string]any{"title": "Step", "goal": "Nowhere"}), "Task 1 (“Step”): no goal is called or has the id “Nowhere”"},
		{"a task on a goal in Trash", "create_tasks", task(map[string]any{"title": "Step", "goal": gone}), "the goal “Gone” is in Trash"},
		{"a note", "create_tasks", task(map[string]any{"title": "Idea", "status": "note", "goal": theirs.Done[0].ID}), "a note is never a step of a goal"},
	} {
		if got := e.refusal(cs, c.tool, c.args); !strings.Contains(got, c.want) {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
	if n := e.pushes(); n != before {
		t.Fatalf("%d pushes after refusals, want %d", n, before)
	}
}

// update_tasks puts an existing task on a goal and takes it off again; each is undone.
func TestUpdateTaskGoal(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	goal := e.change(cs, "manage_goals", map[string]any{"create": []map[string]any{{"title": "Read 24 books", "target": 24}}}).Done[0].ID
	id := e.create(cs, []map[string]any{{"title": "Read 20 pages"}}).Done[0].ID
	on := e.update(cs, []map[string]any{{"id": id, "goal": "Read 24 books"}})
	if g := e.stored(id).GoalID; g == nil || g.String() != goal {
		t.Fatalf("goal %v, want %s", g, goal)
	}
	e.update(cs, []map[string]any{{"id": id, "goal": ""}})
	if g := e.stored(id).GoalID; g != nil {
		t.Fatalf("goal %v after unlinking", g)
	}
	// Unlinked since: the first change's undo leaves it so.
	if out := e.undoChange(cs, on.ActionID); out.Kept != 0 || e.stored(id).GoalID != nil {
		t.Fatalf("undo %+v", out)
	}
}

// A goal by its steps, made with them in one call (ADR 0100): each step is a task of the Inbox; the goal is as far as they
// are done, a repeating one and its completed occurrence uncounted; one undo takes all of it back.
func TestGoalBySteps(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	made := e.change(cs, "manage_goals", map[string]any{"create": []map[string]any{{"title": "Open my own studio", "why": " A door with my name ", "area": "Work",
		"steps": []string{"Pick the area", " Save the deposit "}}}})
	if len(made.Done) != 3 || made.Done[0].Color != "blue" || made.Done[2].Kind != "task" || made.Done[2].Name != "Save the deposit" {
		t.Fatalf("manage_goals %+v", made)
	}
	goal, walk := uuid.MustParse(made.Done[0].ID), uuid.New()
	e.apply(a, setStatus(uuid.MustParse(made.Done[1].ID), pb.TaskStatus_TASK_STATUS_DONE),
		task(walk, a.inbox, "Walk", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", pb.RepeatMode_REPEAT_MODE_DUE), stepOf(goal)))
	e.update(cs, []map[string]any{{"id": walk.String(), "status": "done"}})
	if g := e.getGoals(a.token)[0]; g.Measure != "steps" || g.Why != "A door with my name" || g.Area != "work" || g.Current != 1 || g.Target != 2 || g.Percent != 50 {
		t.Fatalf("goal %+v", g)
	}
	if out := e.undoChange(cs, made.ActionID); out.Kept != 0 || len(e.getGoals(a.token)) != 0 || e.stored(made.Done[2].ID).DeletedAt == nil {
		t.Fatalf("undo %+v", out)
	}
}

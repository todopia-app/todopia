//go:build integration

package tools_test

import (
	"context"
	"log/slog"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/assistants/tools"
	"todopia/server/internal/planner"
	ptask "todopia/server/internal/planner/task"
	"todopia/server/internal/planner/tasktag"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// A write tool's answer as an assistant reads it.
type failureAnswer struct {
	Item   string `json:"item"`
	Reason string `json:"reason"`
}

type writeAnswer struct {
	ActionID string          `json:"action_id"`
	Summary  string          `json:"summary"`
	Zone     string          `json:"zone"`
	ZoneNote string          `json:"zone_note"`
	Done     []taskAnswer    `json:"done"`
	Failed   []failureAnswer `json:"failed"`
	Undo     string          `json:"undo"`
	Note     string          `json:"note"`
}

const undoHint = "You can undo this in todopia: Settings → AI assistants."

// create calls create_tasks with these tasks (and extra arguments) and fails unless it answers.
func (e *env) create(cs *mcp.ClientSession, ts []map[string]any, extra ...map[string]any) writeAnswer {
	e.t.Helper()
	var out writeAnswer
	e.read(cs, "create_tasks", createArgs(ts, extra...), &out)
	return out
}

func createArgs(ts []map[string]any, extra ...map[string]any) map[string]any {
	args := map[string]any{"tasks": ts}
	for _, x := range extra {
		for k, v := range x {
			args[k] = v
		}
	}
	return args
}

// stored is task id as the database holds it.
func (e *env) stored(id string) ptask.Task {
	e.t.Helper()
	row, err := q.New(e.pool).GetTask(e.ctx, pgtype.UUID{Bytes: uuid.MustParse(id), Valid: true})
	if err != nil {
		e.t.Fatalf("task %s: %v", id, err)
	}
	t, err := entity.TaskFromDB(row)
	if err != nil {
		e.t.Fatal(err)
	}
	return t
}

func (e *env) count(sql string, args ...any) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, sql, args...).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func (e *env) lastSync(a account) int64 {
	e.t.Helper()
	var n int64
	if err := e.pool.QueryRow(e.ctx, `SELECT last_sync_id FROM workspace WHERE id = $1`, a.ws).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

// setCaller changes a's grant as the verifier sees it.
func (e *env) setCaller(a account, change func(*tools.Caller)) {
	e.mu.Lock()
	c := e.callers[a.token]
	change(&c)
	e.callers[a.token] = c
	e.mu.Unlock()
}

// settings updates a's user_settings through the engine (the codec's own encoding).
func (e *env) settings(a account, s *pb.UserSettings, paths ...string) {
	e.t.Helper()
	var id uuid.UUID
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM user_settings WHERE user_id = $1`, a.user).Scan(&id); err != nil {
		e.t.Fatal(err)
	}
	e.apply(a, &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: &fieldmaskpb.FieldMask{Paths: paths}, Patch: &pb.Mutation_UserSettings{UserSettings: s}})
}

func titlesOf(ts []taskAnswer) []string {
	out := make([]string, len(ts))
	for i, t := range ts {
		out[i] = t.Title
	}
	return out
}

// create_tasks writes an all-day day and span, a timed task by duration, by end and by the person's default length
// (user_settings.default_duration_min), and an undated one; times are local in the resolved zone (the grant's here),
// stored as instants with that zone.
func TestCreateTasksScheduledAndUnscheduled(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	e.settings(a, &pb.UserSettings{DefaultDurationMin: 45}, "default_duration_min")
	out := e.create(e.connect(a.token, ""), []map[string]any{
		{"title": "Dentist", "schedule": map[string]any{"date": "2026-12-15"}},
		{"title": "Trip", "schedule": map[string]any{"date": "2026-12-20", "end_date": "2026-12-22"}},
		{"title": "Call", "schedule": map[string]any{"start": "2026-12-14T18:00", "duration_min": 30}},
		{"title": "Meeting", "schedule": map[string]any{"start": "2026-12-14T09:00", "end": "2026-12-14T10:30"}},
		{"title": "Review", "schedule": map[string]any{"start": "2026-12-16T11:00"}},
		{"title": "Someday", "description": "Some *day*", "priority": "high"},
	})
	if out.Zone != "Europe/Chisinau" || out.ZoneNote != "" || len(out.Failed) != 0 {
		t.Fatalf("answer %+v", out)
	}
	type when struct {
		title            string
		allDay           bool
		date, end        string
		startAt, endAt   string
		status, priority string
		list             string
	}
	var got []when
	for _, d := range out.Done {
		w := when{title: d.Title, allDay: d.AllDay, status: d.Status, priority: d.Priority, list: d.List}
		if d.AllDay {
			w.date, w.end = d.Date, d.EndDate
		} else {
			w.startAt, w.endAt = d.Start, d.End
		}
		got = append(got, w)
	}
	want := []when{
		{title: "Dentist", allDay: true, date: "2026-12-15", status: "todo", priority: "none", list: "Inbox"},
		{title: "Trip", allDay: true, date: "2026-12-20", end: "2026-12-22", status: "todo", priority: "none", list: "Inbox"},
		{title: "Call", startAt: "2026-12-14T18:00", endAt: "2026-12-14T18:30", status: "todo", priority: "none", list: "Inbox"},
		{title: "Meeting", startAt: "2026-12-14T09:00", endAt: "2026-12-14T10:30", status: "todo", priority: "none", list: "Inbox"},
		{title: "Review", startAt: "2026-12-16T11:00", endAt: "2026-12-16T11:45", status: "todo", priority: "none", list: "Inbox"},
		{title: "Someday", status: "todo", priority: "high", list: "Inbox"},
	}
	if !slices.Equal(got, want) {
		t.Fatalf("done\n got %+v\nwant %+v", got, want)
	}

	call := e.stored(out.Done[2].ID)
	if call.ScheduleKind != ptask.ScheduleTimed || call.TZ != "Europe/Chisinau" || !call.StartAt.Equal(time.Date(2026, 12, 14, 16, 0, 0, 0, time.UTC)) {
		t.Fatalf("Call stored %v %q %v, want timed at 16:00 UTC in Europe/Chisinau", call.ScheduleKind, call.TZ, call.StartAt)
	}
	if someday := e.stored(out.Done[5].ID); someday.ScheduleKind != ptask.ScheduleNone || someday.DescriptionMD != "Some *day*" || someday.Priority != 3 {
		t.Fatalf("Someday stored %+v", someday)
	}
}

// New tasks go after every task of their list (the web's endSortKey: done, trashed and subtask rows included) and a
// subtask after its parent's subtasks, in the call's order: the call's earlier tasks count, so two never share a key.
func TestCreateTasksOrderAtEnd(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	work, plan, gone := uuid.New(), uuid.New(), uuid.New()
	e.apply(a, newList(work, uuid.Nil, "Work", "blue", "b"),
		task(plan, work, "Plan", sortKey("a1")),
		task(uuid.New(), work, "Ship", sortKey("a3")),
		task(uuid.New(), work, "Outline", under(plan), sortKey("a5")),
		task(gone, work, "Old", sortKey("a9")))
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_TASK, gone))

	out := e.create(e.connect(a.token, ""), []map[string]any{
		{"title": "First", "list": "Work"},
		{"title": "Sub", "parent": plan.String()},
		{"title": "Second", "list": work.String()},
		{"title": "Parent", "ref": "p", "list": "work"},
		{"title": "Child 1", "parent": "p"},
		{"title": "Child 2", "parent": "p"},
		{"title": "In the Inbox"},
	})
	if got := titlesOf(out.Done); !slices.Equal(got, []string{"First", "Sub", "Second", "Parent", "Child 1", "Child 2", "In the Inbox"}) {
		t.Fatalf("done %v", got)
	}
	keys := make([]string, len(out.Done))
	for i, d := range out.Done {
		keys[i] = e.stored(d.ID).SortKey
	}
	first := planner.KeyBetween("a9", "")
	sub := planner.KeyBetween("a5", "")
	second := planner.KeyBetween(max(first, sub), "")
	parent := planner.KeyBetween(second, "")
	child1 := planner.KeyBetween("", "")
	child2 := planner.KeyBetween(child1, "")
	if want := []string{first, sub, second, parent, child1, child2, planner.KeyBetween("", "")}; !slices.Equal(keys, want) {
		t.Fatalf("sort keys %v, want %v", keys, want)
	}
	// The list's top-level tasks in the person's order: the existing ones, then the call's, in its order.
	var order []string
	rows, err := e.pool.Query(e.ctx, `SELECT title FROM task WHERE list_id = $1 AND parent_task_id IS NULL AND deleted_at IS NULL
		ORDER BY sort_key, id`, work)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			t.Fatal(err)
		}
		order = append(order, s)
	}
	if want := []string{"Plan", "Ship", "First", "Second", "Parent"}; !slices.Equal(order, want) {
		t.Fatalf("Work's order %v, want %v", order, want)
	}
}

// A task names its parent by the ref of a task earlier in the call, or by an existing task's id; a subtask is in its
// parent's list.
func TestCreateTasksSubtaskByRef(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	home, hotel := uuid.New(), uuid.New()
	e.apply(a, newList(home, uuid.Nil, "Home", "", "b"), task(hotel, a.inbox, "Find a hotel"))
	out := e.create(e.connect(a.token, ""), []map[string]any{
		{"ref": "trip", "title": "Trip", "list": "Home"},
		{"title": "Pack", "parent": "trip"},
		{"ref": "docs", "title": "Documents", "parent": "trip", "list": "Home"},
		{"title": "Passport", "parent": "docs"},
		{"title": "Compare prices", "parent": hotel.String()},
	})
	if len(out.Done) != 5 {
		t.Fatalf("done %+v", out.Done)
	}
	trip, docs := out.Done[0], out.Done[2]
	for _, c := range []struct {
		d            taskAnswer
		parent, list string
	}{
		{out.Done[0], "", home.String()},
		{out.Done[1], trip.ID, home.String()},
		{out.Done[2], trip.ID, home.String()},
		{out.Done[3], docs.ID, home.String()},
		{out.Done[4], hotel.String(), a.inbox.String()},
	} {
		if c.d.Parent != c.parent || c.d.ListID != c.list {
			t.Errorf("%s: parent %q list %q, want %q %q", c.d.Title, c.d.Parent, c.d.ListID, c.parent, c.list)
		}
	}
	if trip.Subtasks != 2 || docs.Subtasks != 1 {
		t.Fatalf("subtask counts: Trip %d, Documents %d", trip.Subtasks, docs.Subtasks)
	}
}

// A new subtask under a closed parent reopens the parent's closed chain in the same change, as the app does (the web's
// reopenUnder): to do, or into the backlog (its date cleared) under a backlog task, where the new subtask is backlog
// too. A note reopens nothing. Two subtasks under one parent reopen it once.
func TestCreateTasksReopensClosedParent(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	plan, someday, step := uuid.New(), uuid.New(), uuid.New()
	e.apply(a, task(plan, a.inbox, "Plan", status(pb.TaskStatus_TASK_STATUS_DONE)),
		task(someday, a.inbox, "Someday", status(pb.TaskStatus_TASK_STATUS_BACKLOG)),
		task(step, a.inbox, "Step", under(someday), status(pb.TaskStatus_TASK_STATUS_DONE)))
	cs := e.connect(a.token, "")

	out := e.create(cs, []map[string]any{{"title": "Draft", "parent": plan.String()}, {"title": "Send", "parent": plan.String()}})
	if got := e.stored(plan.String()).Status; got != ptask.StatusTodo {
		t.Fatalf("Plan %q, want reopened to do", got)
	}
	if out.Done[0].Status != "todo" || out.Done[1].Status != "todo" {
		t.Fatalf("subtasks %+v", out.Done)
	}
	act, err := actions.Load(e.ctx, e.pool, a.user, uuid.MustParse(out.ActionID))
	if err != nil {
		t.Fatal(err)
	}
	var updates int
	for _, s := range act.Steps {
		if s.Op == pb.Op_OP_UPDATE {
			updates++
		}
	}
	if len(act.Steps) != 3 || updates != 1 {
		t.Fatalf("steps %d (updates %d), want two creates and one reopen", len(act.Steps), updates)
	}

	out = e.create(cs, []map[string]any{{"title": "Detail", "parent": step.String()}})
	if got := e.stored(step.String()); got.Status != ptask.StatusBacklog {
		t.Fatalf("Step %q, want reopened into the backlog", got.Status)
	}
	if out.Done[0].Status != "backlog" {
		t.Fatalf("Detail %q, want backlog under a backlog parent", out.Done[0].Status)
	}

	e.apply(a, &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: plan.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask("status"), Patch: &pb.Mutation_Task{Task: &pb.Task{Status: pb.TaskStatus_TASK_STATUS_DONE}}})
	out = e.create(cs, []map[string]any{{"title": "Idea", "parent": plan.String(), "status": "note"}})
	if got := e.stored(plan.String()).Status; got != ptask.StatusDone || out.Done[0].Status != "note" {
		t.Fatalf("Plan %q and its note %q: a note reopens nothing", got, out.Done[0].Status)
	}
}

// Tags are named: a live tag of that name in any case is used (the lowest id of a repeated name), a missing one created
// once per call with the hue after the newest tag's and the key after every tag's (Trash included); links take
// tasktag.LinkID.
func TestCreateTasksTagsByName(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	errand, gone := uuid.New(), uuid.New()
	e.apply(a, newTag(errand, "Errand", "amber", "b"), newTag(gone, "Gone", "", "c"))
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_TAG, gone))
	out := e.create(e.connect(a.token, ""), []map[string]any{
		{"title": "Buy milk", "tags": []string{"errand", "Shopping", "ERRAND"}},
		{"title": "Read", "tags": []string{"shopping", "Deep"}},
	})
	if got := out.Done[0].Tags; !slices.Equal(got, []string{"Errand", "Shopping"}) {
		t.Fatalf("Buy milk's tags %v", got)
	}
	if got := out.Done[1].Tags; !slices.Equal(got, []string{"Shopping", "Deep"}) {
		t.Fatalf("Read's tags %v", got)
	}
	type tagRow struct {
		id                    uuid.UUID
		name, color, sortKeyV string
	}
	var made []tagRow
	rows, err := e.pool.Query(e.ctx, `SELECT id, name, color, sort_key FROM tag WHERE workspace_id = $1 AND id NOT IN ($2, $3) ORDER BY sort_key`,
		a.ws, errand, gone)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var r tagRow
		if err := rows.Scan(&r.id, &r.name, &r.color, &r.sortKeyV); err != nil {
			t.Fatal(err)
		}
		made = append(made, r)
	}
	shopping := planner.KeyBetween("c", "")
	if len(made) != 2 || made[0].name != "Shopping" || made[0].color != "neutral" || made[0].sortKeyV != shopping ||
		made[1].name != "Deep" || made[1].color != "blue" || made[1].sortKeyV != planner.KeyBetween(shopping, "") {
		t.Fatalf("new tags %+v", made)
	}
	for _, l := range []struct{ task, tag uuid.UUID }{
		{uuid.MustParse(out.Done[0].ID), errand}, {uuid.MustParse(out.Done[0].ID), made[0].id},
		{uuid.MustParse(out.Done[1].ID), made[0].id}, {uuid.MustParse(out.Done[1].ID), made[1].id},
	} {
		if n := e.count(`SELECT count(*) FROM task_tag WHERE id = $1 AND task_id = $2 AND tag_id = $3`, tasktag.LinkID(l.task, l.tag), l.task, l.tag); n != 1 {
			t.Errorf("link %v: %d rows", l, n)
		}
	}
}

// A list is named by its id or its name in any case; a name two lists share is refused, naming the task.
func TestCreateTasksListByIdOrName(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	work, home1, home2 := uuid.New(), uuid.New(), uuid.New()
	e.apply(a, newList(work, uuid.Nil, "Work", "", "b"), newList(home1, uuid.Nil, "Home", "", "c"), newList(home2, work, "Home", "", "d"))
	cs := e.connect(a.token, "")
	out := e.create(cs, []map[string]any{{"title": "A", "list": work.String()}, {"title": "B", "list": " WORK "}, {"title": "C", "list": home2.String()}})
	if out.Done[0].ListID != work.String() || out.Done[1].ListID != work.String() || out.Done[2].ListID != home2.String() {
		t.Fatalf("lists %+v", out.Done)
	}
	before := e.lastSync(a)
	got := e.refusal(cs, "create_tasks", createArgs([]map[string]any{{"title": "Fine"}, {"title": "D", "list": "home"}}))
	if got != "Task 2 (“D”): 2 lists are called “home”: give the list's id (get_lists shows them)." {
		t.Fatalf("an ambiguous list: %q", got)
	}
	if e.lastSync(a) != before {
		t.Fatal("a refused call changed something")
	}
}

// Without reminders a dated task takes the person's default reminders of its kind, as the web's createTask with
// reminderDefaults; [] means none; given ones are kept in the planner's order.
func TestCreateTasksDefaultReminders(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	e.settings(a, &pb.UserSettings{
		DefaultRemindersTimed:  []*pb.Reminder{beforeMin(15)},
		DefaultRemindersAllDay: []*pb.Reminder{{Kind: &pb.Reminder_Day{Day: &pb.DayReminder{DaysBefore: 1, Minute: 540}}}},
	}, "default_reminders_timed", "default_reminders_all_day")
	out := e.create(e.connect(a.token, ""), []map[string]any{
		{"title": "Timed", "schedule": map[string]any{"start": "2026-12-14T18:00"}},
		{"title": "All day", "schedule": map[string]any{"date": "2026-12-15"}},
		{"title": "Undated"},
		{"title": "None", "schedule": map[string]any{"date": "2026-12-15"}, "reminders": []any{}},
		{"title": "Own", "schedule": map[string]any{"start": "2026-12-14T18:00"}, "reminders": []any{map[string]any{"minutes_before": 0}, map[string]any{"minutes_before": 60}}},
		{"title": "Own all day", "schedule": map[string]any{"date": "2026-12-15"}, "reminders": []any{map[string]any{"days_before": 2, "at": "17:30"}}},
	})
	want := [][]string{{"15 minutes before"}, {"1 day before at 09:00"}, {}, {}, {"1 hour before", "at the start"}, {"2 days before at 17:30"}}
	for i, d := range out.Done {
		if !slices.Equal(d.Reminders, want[i]) {
			t.Errorf("%s: reminders %q, want %q", d.Title, d.Reminders, want[i])
		}
	}
}

// Bad input is refused before the push with one plain sentence naming the item: nothing is applied, no action is
// recorded and no change is logged, even for the call's valid tasks.
func TestCreateTasksRefusesBadInputBeforePush(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, b := e.account(), e.account()
	theirs := uuid.New()
	e.apply(a, newList(uuid.New(), uuid.Nil, "Work", "", "b"))
	e.apply(b, task(theirs, b.inbox, "Their task"))
	cs := e.connect(a.token, "")
	many := make([]map[string]any, 51)
	for i := range many {
		many[i] = map[string]any{"title": "Task"}
	}
	// 40 tasks with two new tags each: 2 tags, 40 tasks and 80 links, more than one push takes.
	tagged := make([]map[string]any, 40)
	for i := range tagged {
		tagged[i] = map[string]any{"title": "Task", "tags": []string{"alpha", "beta"}}
	}
	before := e.lastSync(a)
	for _, c := range []struct {
		name string
		args map[string]any
		want string
	}{
		{"51 tasks", createArgs(many), "At most 50 tasks in one call; this one has 51: send them in parts."},
		{"none", createArgs([]map[string]any{}), "Give at least one task."},
		{"over 100 changes with the tags and links", createArgs(tagged),
			"These tasks with their tags make 122 changes; one call makes at most 100: send fewer tasks at once."},
		{"a 10 000-character title", createArgs([]map[string]any{{"title": strings.Repeat("a", 10000)}}),
			"Task 1 (“" + strings.Repeat("a", 40) + "…”): title must be at most 500 characters."},
		{"a blank title", createArgs([]map[string]any{{"title": "Fine"}, {"title": " "}}), "Task 2: a task needs a title."},
		{"an unknown list", createArgs([]map[string]any{{"title": "Fine"}, {"title": "Y", "list": "Nowhere"}}),
			"Task 2 (“Y”): no list is called or has the id “Nowhere” (get_lists shows them)."},
		{"another account's parent", createArgs([]map[string]any{{"title": "Sub", "parent": theirs.String()}}),
			"Task 1 (“Sub”): parent: no task earlier in this call has the ref “" + theirs.String() + "”, and no task has that id."},
		{"a later task's ref", createArgs([]map[string]any{{"title": "Sub", "parent": "p"}, {"title": "P", "ref": "p"}}),
			"Task 1 (“Sub”): parent: no task earlier in this call has the ref “p”, and no task has that id."},
		{"a repeated ref", createArgs([]map[string]any{{"title": "A", "ref": "p"}, {"title": "B", "ref": "p"}}),
			"Task 2 (“B”): the ref “p” is taken by an earlier task of this call."},
		{"an RRULE the planner refuses", createArgs([]map[string]any{{"title": "Gym", "schedule": map[string]any{"date": "2026-12-14"},
			"repeat": map[string]any{"rule": "FREQ=HOURLY"}}}),
			"Task 1 (“Gym”): repeat: todopia does not take the rule “FREQ=HOURLY”: unsupported FREQ \"HOURLY\"."},
		{"a tag with a space", createArgs([]map[string]any{{"title": "Read", "tags": []string{"deep work"}}}),
			"Task 1 (“Read”): a tag name has no spaces: “deep work” (deep-work, say)."},
		{"a dated note", createArgs([]map[string]any{{"title": "Idea", "status": "note", "schedule": map[string]any{"date": "2026-12-14"}}}),
			"Task 1 (“Idea”): a note has no date, repeat, reminders or priority."},
		{"a done task", createArgs([]map[string]any{{"title": "Old", "status": "done"}}),
			"Task 1 (“Old”): status must be todo, backlog or note (a new task is not done yet)."},
		{"a subtask in another list", createArgs([]map[string]any{{"title": "P", "ref": "p"}, {"title": "S", "parent": "p", "list": "Work"}}),
			"Task 2 (“S”): a subtask is in its parent's list: leave out list."},
		{"reminders of the other kind", createArgs([]map[string]any{{"title": "Call", "schedule": map[string]any{"date": "2026-12-14"},
			"reminders": []any{map[string]any{"minutes_before": 10}}}}),
			"Task 1 (“Call”): reminders: an all-day task takes days_before and at, not minutes_before."},
		{"a span over 14 days", createArgs([]map[string]any{{"title": "Long", "schedule": map[string]any{"start": "2026-12-14T09:00",
			"end": "2026-12-29T09:00"}}}), "Task 1 (“Long”): a timed task may last at most 14 days."},
		{"an unknown zone", createArgs([]map[string]any{{"title": "Call"}}, map[string]any{"zone": "Mars/Base"}),
			"“Mars/Base” is not a time zone todopia knows: give an IANA name such as Europe/Berlin."},
		{"a long summary", createArgs([]map[string]any{{"title": "Call"}}, map[string]any{"summary": strings.Repeat("s", 121)}),
			"The summary is at most 120 characters: say it shorter."},
	} {
		if got := e.refusal(cs, "create_tasks", c.args); got != c.want {
			t.Errorf("%s: %q\n want %q", c.name, got, c.want)
		}
	}

	if e.lastSync(a) != before {
		t.Fatal("a refused call logged a change")
	}

	// Eleven levels: the call's chain under an existing task nine deep is refused by the planner's depth rule.
	deep := []*pb.Mutation{task(uuid.New(), a.inbox, "Level 1")}
	for i := 2; i <= 9; i++ {
		parent := uuid.MustParse(deep[len(deep)-1].Id)
		deep = append(deep, task(uuid.New(), a.inbox, "Level", under(parent)))
	}
	e.apply(a, deep...)
	before = e.lastSync(a)
	nine := deep[len(deep)-1].Id
	if got := e.refusal(cs, "create_tasks", createArgs([]map[string]any{{"title": "Ten", "ref": "x", "parent": nine},
		{"title": "Eleven", "parent": "x"}})); got != "Task 2 (“Eleven”): nesting deeper than 10 levels." {
		t.Fatalf("too deep: %q", got)
	}

	if e.lastSync(a) != before {
		t.Fatal("a refused call logged a change")
	}
	if n := e.count(`SELECT count(*) FROM assistant_action`); n != 0 {
		t.Fatalf("%d actions recorded, want none", n)
	}
	if n := e.count(`SELECT count(*) FROM task WHERE workspace_id = $1`, a.ws); n != 9 {
		t.Fatalf("%d tasks, want the 9 the test made", n)
	}
	if n := e.count(`SELECT count(*) FROM tag WHERE workspace_id = $1`, a.ws); n != 0 {
		t.Fatalf("%d tags, want none", n)
	}
}

// With no zone anywhere (none passed, no user_settings.timezone, none on the grant, no timed task) a timed write, or an
// undated repeating one (it starts today), is refused with the city question; an all-day one is written and answered in
// UTC with the zone note. A zone the call passes is used, and the timed task it writes is the next call's zone.
func TestCreateTasksNeedsZone(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	e.setCaller(a, func(c *tools.Caller) { c.Zone = "" })
	cs := e.connect(a.token, "")
	const city = "I don't know your time zone yet — which city are you in?"
	if got := e.refusal(cs, "create_tasks", createArgs([]map[string]any{{"title": "Day"}, {"title": "Call", "schedule": map[string]any{"start": "2026-12-14T18:00"}}})); got != city {
		t.Fatalf("a timed task: %q", got)
	}
	if got := e.refusal(cs, "create_tasks", createArgs([]map[string]any{{"title": "Gym", "repeat": map[string]any{"rule": "FREQ=DAILY"}}})); got != city {
		t.Fatalf("an undated repeating task: %q", got)
	}
	if n := e.count(`SELECT count(*) FROM task WHERE workspace_id = $1`, a.ws); n != 0 {
		t.Fatalf("%d tasks written", n)
	}
	out := e.create(cs, []map[string]any{{"title": "Day", "schedule": map[string]any{"date": "2026-12-15"}}, {"title": "Undated"}})
	if out.Zone != "UTC" || out.ZoneNote != zoneUnknown || len(out.Done) != 2 {
		t.Fatalf("all-day without a zone: %+v", out)
	}
	out = e.create(cs, []map[string]any{{"title": "Call", "schedule": map[string]any{"start": "2026-12-14T18:00"}}}, map[string]any{"zone": "Europe/Berlin"})
	if out.Zone != "Europe/Berlin" || out.Done[0].Start != "2026-12-14T18:00" || e.stored(out.Done[0].ID).TZ != "Europe/Berlin" {
		t.Fatalf("with the call's zone: %+v", out)
	}
	out = e.create(cs, []map[string]any{{"title": "Later", "schedule": map[string]any{"start": "2026-12-15T09:00"}}})
	if out.Zone != "Europe/Berlin" || e.stored(out.Done[0].ID).StartAt.UTC().Hour() != 8 {
		t.Fatalf("the latest timed task's zone: %+v", out)
	}
}

// A wall time a spring-forward gap skips (02:30 on 14 March 2027 in New York) resolves as the web's scheduleFields
// writes it (atWallTime, Temporal's "compatible"): forward by the gap, 03:30 EDT, not time.Date's 01:30 EST.
func TestCreateTasksNonexistentWallTime(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	out := e.create(e.connect(a.token, ""), []map[string]any{
		{"title": "Gap", "schedule": map[string]any{"start": "2027-03-14T02:30", "duration_min": 60}},
		{"title": "Ends in the gap", "schedule": map[string]any{"start": "2027-03-14T01:00", "end": "2027-03-14T02:30"}},
	}, map[string]any{"zone": "America/New_York"})
	if d := out.Done[0]; d.Start != "2027-03-14T03:30" || d.End != "2027-03-14T04:30" {
		t.Fatalf("Gap %s–%s, want 03:30–04:30", d.Start, d.End)
	}
	if got := e.stored(out.Done[0].ID); !got.StartAt.Equal(time.Date(2027, 3, 14, 7, 30, 0, 0, time.UTC)) || got.TZ != "America/New_York" {
		t.Fatalf("Gap stored at %v in %q, want 07:30 UTC", got.StartAt, got.TZ)
	}
	if d := out.Done[1]; d.Start != "2027-03-14T01:00" || d.End != "2027-03-14T03:30" {
		t.Fatalf("Ends in the gap %s–%s, want 01:00–03:30", d.Start, d.End)
	}
}

// An account without access (its trial over) gets the plan message and nothing is written; with billing off (no
// entitlement row: self-host) writes work.
func TestCreateTasksPaymentRequired(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, b := e.account(), e.account()
	e.expire(a)
	before := e.lastSync(a)
	got := e.refusal(e.connect(a.token, ""), "create_tasks", createArgs([]map[string]any{{"title": "Plan", "tags": []string{"new"}}}))
	if want := "Your todopia trial has ended, so changes are paused. You can still ask about your plans. Choose a plan at todopia.app/app/settings/plan."; got != want {
		t.Fatalf("without access: %q", got)
	}
	if e.lastSync(a) != before || e.count(`SELECT count(*) FROM task WHERE workspace_id = $1`, a.ws) != 0 ||
		e.count(`SELECT count(*) FROM tag WHERE workspace_id = $1`, a.ws) != 0 || e.count(`SELECT count(*) FROM assistant_action`) != 0 {
		t.Fatal("a write without access left something")
	}
	if out := e.create(e.connect(b.token, ""), []map[string]any{{"title": "Plan"}}); len(out.Done) != 1 || out.ActionID == "" {
		t.Fatalf("billing off: %+v", out)
	}
}

// expire ends a's access, as a trial that is over.
func (e *env) expire(a account) {
	e.t.Helper()
	until := e.clk.now().Add(-time.Hour)
	if err := e.eng.ApplySystemFn(e.ctx, a.ws, func(ctx context.Context, tx *engine.SystemTx) error {
		return tx.Apply(ctx, []*pb.Mutation{{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_ENTITLEMENT, Id: a.user.String(),
			Op: pb.Op_OP_CREATE, Mask: mask("user_id", "plan", "access_until", "trial_ends_at"), Patch: &pb.Mutation_Entitlement{Entitlement: &pb.Entitlement{
				UserId: a.user.String(), Plan: pb.Plan_PLAN_TRIAL, AccessUntil: timestamppb.New(until), TrialEndsAt: timestamppb.New(until)}}}})
	}); err != nil {
		e.t.Fatal(err)
	}
}

// One call is one push and one action: its tool, client, grant and steps; the summary is the assistant's when it gives
// one (one line of plain text), else the server's count.
func TestCreateTasksRecordsOneAction(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	out := e.create(cs, []map[string]any{{"title": "Trip", "ref": "t", "tags": []string{"travel"}}, {"title": "Pack", "parent": "t"}, {"title": "Book"}})
	if out.Summary != "Created 3 tasks" || out.Undo != undoHint || len(out.Failed) != 0 {
		t.Fatalf("answer %+v", out)
	}
	act, err := actions.Load(e.ctx, e.pool, a.user, uuid.MustParse(out.ActionID))
	if err != nil {
		t.Fatal(err)
	}
	if act.Tool != "create_tasks" || act.Summary != "Created 3 tasks" || act.ClientName != "Claude" || act.GrantID == nil || *act.GrantID != a.grant ||
		act.WorkspaceID != a.ws {
		t.Fatalf("action %+v", act)
	}
	// The tag, three tasks and the link: every row a step, the tasks' and the tag's names among the titles.
	if len(act.Steps) != 5 || !slices.Contains(act.Titles, "Trip") || !slices.Contains(act.Titles, "travel") {
		t.Fatalf("steps %d, titles %v", len(act.Steps), act.Titles)
	}
	if n := e.count(`SELECT count(*) FROM assistant_action`); n != 1 {
		t.Fatalf("%d actions, want 1", n)
	}
	if n := e.count(`SELECT count(*) FROM assistant_action WHERE known = 'claude'`); n != 1 {
		t.Fatalf("the action does not carry the caller's known key (%d rows)", n)
	}
	var cmids int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(DISTINCT client_mut_id) FROM changes WHERE workspace_id = $1`, a.ws).Scan(&cmids); err != nil {
		t.Fatal(err)
	}
	if cmids != 5 {
		t.Fatalf("%d client_mut_ids, want one per mutation", cmids)
	}

	out = e.create(cs, []map[string]any{{"title": "Gym"}}, map[string]any{"summary": "  Planned\nthe week "})
	if act, err = actions.Load(e.ctx, e.pool, a.user, uuid.MustParse(out.ActionID)); err != nil || act.Summary != "Planned the week" || out.Summary != "Planned the week" {
		t.Fatalf("the assistant's summary: %q %q %v", out.Summary, act.Summary, err)
	}
	if out = e.create(cs, []map[string]any{{"title": "Run"}}); out.Summary != "Created 1 task" {
		t.Fatalf("one task: %q", out.Summary)
	}
}

// A write reaches the person's open apps at once: a hub subscriber of the workspace gets the push's delta.
func TestCreateTasksReachesOpenClients(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	sub, unsub := e.hub.Subscribe(a.ws)
	defer unsub()
	out := e.create(e.connect(a.token, ""), []map[string]any{{"title": "Call mum"}})
	select {
	case d := <-sub.C:
		if len(d.Changes) != 1 || d.Changes[0].GetEntityId() != out.Done[0].ID || d.Changes[0].GetTask().GetTitle() != "Call mum" {
			t.Fatalf("delta %v", d)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no delta published")
	}
}

// A grant without tasks:write writes nothing: every write tool answers the view-only sentence, reads still work.
func TestViewOnlyGrantCannotWrite(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	e.setCaller(a, func(c *tools.Caller) { c.Write = false })
	cs := e.connect(a.token, "")
	if got := e.refusal(cs, "create_tasks", createArgs([]map[string]any{{"title": "Plan"}})); got != "This assistant was connected with view-only access." {
		t.Fatalf("view-only: %q", got)
	}
	if e.count(`SELECT count(*) FROM task WHERE workspace_id = $1`, a.ws) != 0 || e.count(`SELECT count(*) FROM assistant_action`) != 0 {
		t.Fatal("a view-only grant wrote")
	}
	if got := e.getLists(cs); len(got.Lists) != 1 {
		t.Fatalf("reads: %+v", got)
	}
}

// Writes are limited per account (assistants.write, 30 a minute) besides the call limit: the 31st write answers the
// wait and writes nothing, while reads go on; the bucket refills.
func TestWritesRateLimited(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	for range 30 {
		e.create(cs, []map[string]any{{"title": "Task"}})
	}
	if got := e.refusal(cs, "create_tasks", createArgs([]map[string]any{{"title": "One more"}})); got != "Too many requests — try again in 2 seconds." {
		t.Fatalf("the 31st write: %q", got)
	}
	if n := e.count(`SELECT count(*) FROM task WHERE workspace_id = $1`, a.ws); n != 30 {
		t.Fatalf("%d tasks, want 30", n)
	}
	if got := e.getLists(cs); len(got.Lists) != 1 {
		t.Fatalf("a read after the write limit: %+v", got)
	}
	e.clk.add(2 * time.Second)
	e.create(cs, []map[string]any{{"title": "One more"}})
}

// The log of a write carries the tool, the account and the outcome: never a title, a description, a list, a tag or the
// token, nor the refusal that quotes a title.
func TestLogsCarryNoTaskText(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	hidden := uuid.New()
	e.apply(a, newList(hidden, uuid.Nil, "Hidden list", "", "b"))
	cs := e.connect(a.token, "")
	e.create(cs, []map[string]any{{"title": "Secret plan", "description": "my diary", "list": "Hidden list", "tags": []string{"private-tag"},
		"schedule": map[string]any{"start": "2026-12-14T18:00"}}}, map[string]any{"summary": "Covert summary"})
	e.refusal(cs, "create_tasks", createArgs([]map[string]any{{"title": "Top secret", "list": "Classified"}}))

	var outcomes []string
	for _, r := range e.recs.all() {
		attrs := map[string]string{"msg": r.Message}
		r.Attrs(func(at slog.Attr) bool {
			attrs[at.Key] = at.Value.String()
			return true
		})
		for k, v := range attrs {
			for _, secret := range []string{"Secret plan", "my diary", "Hidden list", "private-tag", "Covert", "Top secret", "Classified", a.token} {
				if strings.Contains(v, secret) {
					t.Errorf("log attr %s=%q carries %q", k, v, secret)
				}
			}
		}
		if attrs["tool"] == "create_tasks" {
			if attrs["user"] != a.user.String() || attrs["duration"] == "" {
				t.Errorf("record %v lacks the account or the duration", attrs)
			}
			outcomes = append(outcomes, attrs["outcome"])
		}
	}
	if !slices.Equal(outcomes, []string{"ok", "refused"}) {
		t.Fatalf("outcomes %v, want ok then refused", outcomes)
	}
}

// A repeat rule is written with its mode; the start snaps to the rule's first date on or after it (the web's
// setRepeat), and an undated repeating task starts today in the person's zone.
func TestCreateTasksRepeat(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	out := e.create(e.connect(a.token, ""), []map[string]any{
		{"title": "Gym", "schedule": map[string]any{"date": "2026-12-15"}, "repeat": map[string]any{"rule": "FREQ=WEEKLY;BYDAY=MO,WE"}},
		{"title": "Water plants", "schedule": map[string]any{"start": "2026-12-14T08:00"}, "repeat": map[string]any{"rule": "RRULE:FREQ=DAILY;INTERVAL=2", "mode": "completion"}},
		{"title": "Stretch", "repeat": map[string]any{"rule": "FREQ=DAILY"}},
	})
	for i, w := range []struct{ when, repeat, rule string }{
		{"2026-12-16", "every week on Mon, Wed", "FREQ=WEEKLY;BYDAY=MO,WE"},
		{"2026-12-14T08:00", "every 2 days after completion", "FREQ=DAILY;INTERVAL=2"},
		{"2026-12-13", "every day", "FREQ=DAILY"},
	} {
		d := out.Done[i]
		when := d.Date
		if !d.AllDay {
			when = d.Start
		}
		if when != w.when || d.Repeat != w.repeat || d.RepeatRule != w.rule {
			t.Errorf("%s: %s %q %q, want %s %q %q", d.Title, when, d.Repeat, d.RepeatRule, w.when, w.repeat, w.rule)
		}
	}
	if got := e.stored(out.Done[1].ID); got.RepeatMode != ptask.RepeatCompletion {
		t.Fatalf("Water plants' mode %q", got.RepeatMode)
	}
}

// A task create_tasks puts in a list with a goal takes the goal (ADR 0076): the list's own or its parent list's; a
// subtask too (it is in its parent's list); a list whose goal is in Trash links nothing.
func TestCreateTasksTakeTheListGoal(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	goal, old, launch, sub, quiet := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	mkGoal := func(id uuid.UUID, title string) *pb.Mutation {
		return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_GOAL, Id: id.String(), Op: pb.Op_OP_CREATE,
			Mask:  mask("title", "color", "start_date", "target_value", "sort_key"),
			Patch: &pb.Mutation_Goal{Goal: &pb.Goal{Title: title, Color: "green", StartDate: "2026-12-01", TargetValue: 100, SortKey: "a" + title}}}
	}
	withGoal := func(m *pb.Mutation, g uuid.UUID) *pb.Mutation {
		m.GetList().GoalId = g.String()
		m.Mask.Paths = append(m.Mask.Paths, "goal_id")
		return m
	}
	e.apply(a, mkGoal(goal, "todopia"), mkGoal(old, "old"),
		withGoal(newList(launch, uuid.Nil, "Launch", "", "b"), goal), newList(sub, launch, "Posts", "", "c"),
		withGoal(newList(quiet, uuid.Nil, "Quiet", "", "d"), old),
		&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_GOAL, Id: old.String(), Op: pb.Op_OP_DELETE, TrashBatchId: uuid.NewString()})
	out := e.create(e.connect(a.token, ""), []map[string]any{
		{"ref": "p", "title": "Release", "list": "Launch"},
		{"title": "Notes", "parent": "p"},
		{"title": "Post", "list": "Posts"},
		{"title": "Calm", "list": "Quiet"},
		{"title": "Elsewhere"},
		{"title": "A note", "list": "Launch", "status": "note"},
	})
	if len(out.Done) != 6 {
		t.Fatalf("done %+v", out.Done)
	}
	for i, want := range []*uuid.UUID{&goal, &goal, &goal, nil, nil, nil} {
		got := e.stored(out.Done[i].ID).GoalID
		if (got == nil) != (want == nil) || (got != nil && *got != *want) {
			t.Errorf("%s: goal %v, want %v", out.Done[i].Title, got, want)
		}
	}
}

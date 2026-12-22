//go:build integration

package tools_test

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/planner"
	ptask "todopia/server/internal/planner/task"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// The answer of move_to_trash, restore_from_trash, manage_lists and manage_tags as an assistant reads it.
type itemAnswer struct {
	Kind     string `json:"kind"`
	ID       string `json:"id"`
	Name     string `json:"name"`
	Color    string `json:"color"`
	ParentID string `json:"parent_id"`
	Batch    string `json:"batch"`
}

type changeAnswer struct {
	ActionID string          `json:"action_id"`
	Summary  string          `json:"summary"`
	Done     []itemAnswer    `json:"done"`
	Failed   []failureAnswer `json:"failed"`
	Undo     string          `json:"undo"`
}

// change calls a write tool of lists, tags or Trash and fails unless it answers.
func (e *env) change(cs *mcp.ClientSession, tool string, args map[string]any) changeAnswer {
	e.t.Helper()
	var out changeAnswer
	e.read(cs, tool, args, &out)
	return out
}

// covers checks that the answer's action records the tools' latest push step by step — one step per mutation, in
// order, with its entity, id and op, a DELETE with its batch — so the undo can reverse every change the call made.
func (e *env) covers(a account, out changeAnswer, tool string) actions.Action {
	e.t.Helper()
	if out.ActionID == "" || out.Undo != undoHint || len(out.Failed) != 0 {
		e.t.Fatalf("answer %+v: want an action, the undo hint and no failure", out)
	}
	act, err := actions.Load(e.ctx, e.pool, a.user, uuid.MustParse(out.ActionID))
	if err != nil {
		e.t.Fatal(err)
	}
	push, _ := e.spy.last()
	if act.Tool != tool || act.Summary != out.Summary || len(act.Steps) != len(push) {
		e.t.Fatalf("action %s %q with %d steps, want %s %q with a step per mutation of %v", act.Tool, act.Summary, len(act.Steps),
			tool, out.Summary, pushed(push, nil))
	}
	for i, m := range push {
		s := act.Steps[i]
		batch := ""
		if m.GetOp() == pb.Op_OP_DELETE {
			batch = m.GetTrashBatchId()
		}
		if s.Entity != m.GetEntity() || s.ID.String() != m.GetId() || s.Op != m.GetOp() || s.TrashBatchID != batch {
			e.t.Fatalf("step %d = %v %s %v batch %q, want the push's %v", i, s.Entity, s.ID, s.Op, s.TrashBatchID, pushed([]*pb.Mutation{m}, nil))
		}
	}
	return act
}

// pushes is how many pushes the tools made so far.
func (e *env) pushes() int {
	_, n := e.spy.last()
	return n
}

func setStatus(id uuid.UUID, s pb.TaskStatus) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask("status"), Patch: &pb.Mutation_Task{Task: &pb.Task{Status: s}}}
}

func ids(us ...uuid.UUID) []string {
	out := make([]string, len(us))
	for i, u := range us {
		out[i] = u.String()
	}
	return out
}

// batchOf reads a row's trash batch ("" when live).
func (e *env) batchOf(table string, id uuid.UUID) string {
	e.t.Helper()
	var b *uuid.UUID
	if err := e.pool.QueryRow(e.ctx, `SELECT trash_batch_id FROM `+table+` WHERE id = $1`, id).Scan(&b); err != nil {
		e.t.Fatal(err)
	}
	if b == nil {
		return ""
	}
	return b.String()
}

// move_to_trash puts each task or list it trashes into a batch of its own (ADR 0016: a restore takes a batch with a
// single root), its subtree with it: a subtask or a sublist named with its parent, and a task of a list it trashes, go
// in that one's batch, never a second. One call is one push of DELETEs and one action, a step per batch's root.
func TestMoveToTrashOneBatchWithSubtree(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, b := e.account(), e.account()
	work, old, older := uuid.New(), uuid.New(), uuid.New()
	report, outline, notes, call, box, deep := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	e.apply(a,
		newList(work, uuid.Nil, "Work", "blue", "b"),
		newList(old, uuid.Nil, "Old", "red", "c"),
		newList(older, old, "Older", "", "a1"),
		task(report, work, "Report"),
		task(outline, work, "Outline", under(report)),
		task(notes, work, "Notes", under(outline)),
		task(call, a.inbox, "Call"),
		task(box, old, "Box"),
		task(deep, older, "Deep"),
	)
	cs := e.connect(a.token, "")
	out := e.change(cs, "move_to_trash", map[string]any{"tasks": ids(outline, report, call, box), "lists": []string{"older", "OLD"}})
	push, _ := e.spy.last()
	names := map[string]string{report.String(): "Report", call.String(): "Call", old.String(): "Old"}
	if got := pushed(push, names); !slices.Equal(got, []string{"task delete Report []", "task delete Call []", "list delete Old []"}) {
		t.Fatalf("push %v, want a DELETE per root: Report (with Outline), Call, Old (with Older and Box)", got)
	}
	seen := map[uuid.UUID]bool{}
	for _, m := range push {
		bt, err := uuid.Parse(m.GetTrashBatchId())
		if err != nil || bt.Version() != 7 || seen[bt] {
			t.Fatalf("batch %q: want a fresh UUIDv7 per root", m.GetTrashBatchId())
		}
		seen[bt] = true
	}
	bReport, bCall, bOld := push[0].GetTrashBatchId(), push[1].GetTrashBatchId(), push[2].GetTrashBatchId()
	want := []itemAnswer{
		{Kind: "task", ID: outline.String(), Name: "Outline", Batch: bReport},
		{Kind: "task", ID: report.String(), Name: "Report", Batch: bReport},
		{Kind: "task", ID: call.String(), Name: "Call", Batch: bCall},
		{Kind: "task", ID: box.String(), Name: "Box", Batch: bOld},
		{Kind: "list", ID: older.String(), Name: "Older", ParentID: old.String(), Batch: bOld},
		{Kind: "list", ID: old.String(), Name: "Old", Color: "red", Batch: bOld},
	}
	if out.Summary != "Moved 6 items to Trash" || !slices.Equal(out.Done, want) {
		t.Fatalf("answer %q %+v\nwant %+v", out.Summary, out.Done, want)
	}
	e.covers(a, out, "move_to_trash")
	for _, c := range []struct {
		table string
		id    uuid.UUID
		batch string
	}{{"task", report, bReport}, {"task", outline, bReport}, {"task", notes, bReport}, {"task", call, bCall}, {"task", box, bOld},
		{"task", deep, bOld}, {"list", old, bOld}, {"list", older, bOld}, {"list", work, ""}} {
		if got := e.batchOf(c.table, c.id); got != c.batch {
			t.Errorf("%s %s in batch %q, want %q", c.table, c.id, got, c.batch)
		}
	}
	var trashed trashAnswer
	e.read(cs, "get_trash", map[string]any{}, &trashed)
	items := map[string]int{}
	for _, bt := range trashed.Batches {
		items[bt.Title] = bt.Items
	}
	if len(trashed.Batches) != 3 || items["Report"] != 3 || items["Call"] != 1 || items["Old"] != 4 {
		t.Fatalf("trash %+v, want three batches: Report 3, Call 1, Old 4", trashed.Batches)
	}

	// The summary counts what the call named, a repeat once, by kind; the assistant's own wins.
	x, y, z, w := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	e.apply(a, task(x, a.inbox, "X"), task(y, a.inbox, "Y"), newList(z, uuid.Nil, "Z", "", "d"), task(w, a.inbox, "W"))
	if out := e.change(cs, "move_to_trash", map[string]any{"tasks": ids(x, y, x)}); out.Summary != "Moved 2 tasks to Trash" || len(out.Done) != 2 {
		t.Fatalf("two tasks: %+v", out)
	}
	if out := e.change(cs, "move_to_trash", map[string]any{"lists": []string{z.String()}}); out.Summary != "Moved 1 list to Trash" {
		t.Fatalf("one list: %+v", out)
	}
	if out := e.change(cs, "move_to_trash", map[string]any{"tasks": ids(w), "summary": "Cleared the inbox"}); out.Summary != "Cleared the inbox" {
		t.Fatalf("the assistant's summary: %+v", out)
	}

	// The whole call is checked first: one problem, named, and nothing moves.
	live, theirs := uuid.New(), uuid.New()
	e.apply(a, task(live, a.inbox, "Live"))
	e.apply(b, task(theirs, b.inbox, "Theirs"))
	many := make([]string, 51)
	for i := range many {
		many[i] = uuid.NewString()
	}
	before := e.pushes()
	for _, c := range []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"tasks": ids(live, report)}, "Task 2 (“Report”): it is in Trash already (get_trash lists it)."},
		{map[string]any{"tasks": []string{live.String(), "nope"}}, "Task 2: no task has the id “nope” (find_tasks and get_agenda give the ids)."},
		{map[string]any{"tasks": ids(theirs)}, "Task 1: no task has the id “" + theirs.String() + "” (find_tasks and get_agenda give the ids)."},
		{map[string]any{"tasks": ids(live), "lists": []string{"Old"}}, "List 1: no list is called or has the id “Old” (get_lists shows them)."},
		{map[string]any{"lists": ids(old)}, "List 1 (“Old”): it is in Trash already (get_trash lists it)."},
		{map[string]any{}, "Give at least one task or list to move to Trash."},
		{map[string]any{"tasks": many}, "At most 50 tasks and lists in one call; this one has 51: send them in parts."},
	} {
		if got := e.refusal(cs, "move_to_trash", c.args); got != c.want {
			t.Errorf("%v: %q, want %q", c.args, got, c.want)
		}
	}
	if e.pushes() != before || e.stored(live.String()).DeletedAt != nil {
		t.Fatal("a refused call pushed")
	}
}

// restore_from_trash brings back a batch get_trash lists as a whole: one RESTORE of its root, recorded as the action's
// step (the action undoes it by trashing it again). A batch of another account, unknown or restored already is not
// found; one nested in a list or task that is in Trash too waits for that one (the engine's rule), refused in words.
func TestRestoreBatch(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, b := e.account(), e.account()
	projects, draft, party, cake, someday := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	e.apply(a,
		newList(projects, uuid.Nil, "Projects", "green", "b"),
		task(draft, projects, "Draft"),
		task(party, a.inbox, "Party"),
		task(cake, a.inbox, "Cake", under(party)),
		newTag(someday, "someday", "", "a"),
		link(cake, someday),
	)
	cs := e.connect(a.token, "")
	batch := e.change(cs, "move_to_trash", map[string]any{"tasks": ids(party)}).Done[0].Batch
	out := e.change(cs, "restore_from_trash", map[string]any{"batch": batch})
	push, _ := e.spy.last()
	if got := pushed(push, map[string]string{party.String(): "Party"}); !slices.Equal(got, []string{"task restore Party []"}) || push[0].GetTrashBatchId() != batch {
		t.Fatalf("push %v batch %q, want the root's RESTORE of %s", got, push[0].GetTrashBatchId(), batch)
	}
	if out.Summary != "Restored 1 task" || !slices.Equal(out.Done, []itemAnswer{{Kind: "task", ID: party.String(), Name: "Party"}}) {
		t.Fatalf("answer %+v", out)
	}
	e.covers(a, out, "restore_from_trash")
	for _, id := range []uuid.UUID{party, cake} {
		if s := e.stored(id.String()); s.DeletedAt != nil || s.TrashBatchID != nil {
			t.Fatalf("%s still in Trash", s.Title)
		}
	}

	gone := uuid.New()
	e.apply(b, task(gone, b.inbox, "Theirs"))
	theirs := uuid.New()
	e.apply(b, trashIn(pb.EntityKind_ENTITY_KIND_TASK, gone, theirs))
	before := e.pushes()
	const notFound = "No batch in Trash has that id: get_trash lists them."
	for _, id := range []string{batch, uuid.NewString(), "nope", theirs.String()} {
		if got := e.refusal(cs, "restore_from_trash", map[string]any{"batch": id}); got != notFound {
			t.Errorf("batch %q: %q, want %q", id, got, notFound)
		}
	}

	bd, bp := uuid.New(), uuid.New()
	e.apply(a, trashIn(pb.EntityKind_ENTITY_KIND_TASK, draft, bd))
	e.apply(a, trashIn(pb.EntityKind_ENTITY_KIND_LIST, projects, bp))
	if got := e.refusal(cs, "restore_from_trash", map[string]any{"batch": bd.String()}); got !=
		"“Draft” was in “Projects”, which is in Trash too: restore that one first (get_trash lists it)." {
		t.Fatalf("a nested batch: %q", got)
	}
	if e.pushes() != before {
		t.Fatal("a refused restore pushed")
	}
	out = e.change(cs, "restore_from_trash", map[string]any{"batch": bp.String()})
	if out.Summary != "Restored 1 list" || !slices.Equal(out.Done, []itemAnswer{{Kind: "list", ID: projects.String(), Name: "Projects"}}) {
		t.Fatalf("the list's batch: %+v", out)
	}
	e.covers(a, out, "restore_from_trash")
	if out = e.change(cs, "restore_from_trash", map[string]any{"batch": bd.String(), "summary": "Brought the draft back"}); out.Summary != "Brought the draft back" {
		t.Fatalf("the nested batch once its list is back: %+v", out)
	}
	if e.stored(draft.String()).DeletedAt != nil {
		t.Fatal("Draft still in Trash")
	}

	// A tag's batch brings the tag back with its tasks' links, which its trashing left in place.
	bt := uuid.New()
	e.apply(a, trashIn(pb.EntityKind_ENTITY_KIND_TAG, someday, bt))
	out = e.change(cs, "restore_from_trash", map[string]any{"batch": bt.String()})
	if out.Summary != "Restored 1 tag" || !slices.Equal(out.Done, []itemAnswer{{Kind: "tag", ID: someday.String(), Name: "someday"}}) {
		t.Fatalf("the tag's batch: %+v", out)
	}
	e.covers(a, out, "restore_from_trash")
	if n := e.count(`SELECT count(*) FROM tag WHERE id = $1 AND deleted_at IS NULL`, someday); n != 1 {
		t.Fatal("the tag is still in Trash")
	}
	if n := e.count(`SELECT count(*) FROM task_tag WHERE tag_id = $1`, someday); n != 1 {
		t.Fatalf("%d links, want the one it had", n)
	}
}

// A to-do task restored under a parent closed since reopens it in the same push, a step of the action (the web's
// restoreStep, A21); under a backlog parent it goes back into the backlog with its batch's to-do rows.
func TestRestoreReopensClosedParent(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	trip, pack, someday, idea, sub := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	e.apply(a,
		task(trip, a.inbox, "Trip"),
		task(pack, a.inbox, "Pack", under(trip)),
		task(someday, a.inbox, "Someday"),
		task(idea, a.inbox, "Idea", under(someday), onDays("2026-12-20", "2026-12-20")),
		task(sub, a.inbox, "Sub", under(idea)),
	)
	bp, bi := uuid.New(), uuid.New()
	e.apply(a, trashIn(pb.EntityKind_ENTITY_KIND_TASK, pack, bp), trashIn(pb.EntityKind_ENTITY_KIND_TASK, idea, bi))
	e.apply(a, setStatus(trip, pb.TaskStatus_TASK_STATUS_DONE), setStatus(someday, pb.TaskStatus_TASK_STATUS_BACKLOG))
	cs := e.connect(a.token, "")
	names := map[string]string{trip.String(): "Trip", pack.String(): "Pack", idea.String(): "Idea", sub.String(): "Sub"}

	out := e.change(cs, "restore_from_trash", map[string]any{"batch": bp.String()})
	push, _ := e.spy.last()
	if got := pushed(push, names); !slices.Equal(got, []string{"task restore Pack []", "task update Trip [status]"}) {
		t.Fatalf("push %v, want the RESTORE and the parent's reopen", got)
	}
	e.covers(a, out, "restore_from_trash")
	if s := e.stored(trip.String()); s.Status != ptask.StatusTodo {
		t.Fatalf("Trip is %s, want reopened", s.Status)
	}

	out = e.change(cs, "restore_from_trash", map[string]any{"batch": bi.String()})
	push, _ = e.spy.last()
	if got := pushed(push, names); !slices.Equal(got, []string{"task restore Idea []", "task update Idea " + paths([]string{"status"}, schedulePaths),
		"task update Sub [status]"}) {
		t.Fatalf("push %v, want the RESTORE and its to-do rows into the backlog", got)
	}
	e.covers(a, out, "restore_from_trash")
	for _, id := range []uuid.UUID{idea, sub} {
		if s := e.stored(id.String()); s.Status != ptask.StatusBacklog || s.ScheduleKind != ptask.ScheduleNone || s.DeletedAt != nil {
			t.Fatalf("%s is %s %s, want back in the backlog without a date", s.Title, s.Status, s.ScheduleKind)
		}
	}
}

// The Inbox keeps its name and place and never goes to Trash (planner: its name, parent and kind are immutable),
// refused before the push in plain words; no list nests in it; its colour may change, as in the app.
func TestInboxImmutable(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	work := uuid.New()
	e.apply(a, newList(work, uuid.Nil, "Work", "blue", "b"))
	cs := e.connect(a.token, "")
	before := e.pushes()
	const stays = "List change 1 (“Inbox”): the Inbox stays where it is: it cannot be nested or moved."
	for _, c := range []struct {
		tool string
		args map[string]any
		want string
	}{
		{"move_to_trash", map[string]any{"lists": []string{"inbox"}}, "List 1 (“Inbox”): the Inbox cannot be moved to Trash."},
		{"move_to_trash", map[string]any{"lists": ids(a.inbox)}, "List 1 (“Inbox”): the Inbox cannot be moved to Trash."},
		{"manage_lists", map[string]any{"update": []map[string]any{{"list": "Inbox", "name": "Stuff"}}}, "List change 1 (“Inbox”): the Inbox cannot be renamed."},
		{"manage_lists", map[string]any{"update": []map[string]any{{"list": a.inbox.String(), "parent": "Work"}}}, stays},
		{"manage_lists", map[string]any{"update": []map[string]any{{"list": "Inbox", "after": "Work"}}}, stays},
		{"manage_lists", map[string]any{"update": []map[string]any{{"list": "Work", "before": "Inbox"}}},
			"List change 1 (“Work”): the Inbox comes first: name another list to place it by."},
		{"manage_lists", map[string]any{"create": []map[string]any{{"name": "Sub", "parent": "Inbox"}}}, "New list 1 (“Sub”): a list cannot be nested in the Inbox."},
		{"manage_lists", map[string]any{"update": []map[string]any{{"list": "Work", "parent": "Inbox"}}}, "List change 1 (“Work”): a list cannot be nested in the Inbox."},
	} {
		if got := e.refusal(cs, c.tool, c.args); got != c.want {
			t.Errorf("%s %v: %q, want %q", c.tool, c.args, got, c.want)
		}
	}
	if e.pushes() != before {
		t.Fatal("a refused call pushed")
	}

	out := e.change(cs, "manage_lists", map[string]any{"update": []map[string]any{{"list": "Inbox", "color": "Red"}}})
	push, _ := e.spy.last()
	if got := pushed(push, map[string]string{a.inbox.String(): "Inbox"}); !slices.Equal(got, []string{"list update Inbox [color]"}) {
		t.Fatalf("push %v", got)
	}
	if out.Summary != "Changed 1 list" || !slices.Equal(out.Done, []itemAnswer{{Kind: "list", ID: a.inbox.String(), Name: "Inbox", Color: "red"}}) {
		t.Fatalf("answer %+v", out)
	}
	e.covers(a, out, "manage_lists")
	if n := e.count(`SELECT count(*) FROM list WHERE id = $1 AND color = 'red' AND name = 'Inbox' AND parent_id IS NULL`, a.inbox); n != 1 {
		t.Fatal("the Inbox's colour did not change, or more did")
	}
}

// manage_lists mirrors the web's list commands: a new list takes the hue after the newest list's (the web's nextHue,
// a trashed list's included) and goes after its parent's lists (endSortKey: trashed ones and the Inbox included); a
// reorder is one sort_key between the named neighbours (never a renumbering); a nest goes after the new parent's
// lists; a rename and a recolour are one UPDATE (R27). Lists nest at most 10 levels, never into themselves: refused
// before the push.
func TestListsCreateNestReorder(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	alpha, beta, gamma, home, old := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	e.apply(a, newList(alpha, uuid.Nil, "Alpha", "blue", "b"), newList(beta, uuid.Nil, "Beta", "green", "c"), newList(gamma, uuid.Nil, "Gamma", "", "d"))
	e.clk.add(time.Minute)
	e.apply(a, newList(home, uuid.Nil, "Home", "amber", "e"))
	e.clk.add(time.Minute)
	e.apply(a, newList(old, uuid.Nil, "Old", "orange", "f"))
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_LIST, old))
	cs := e.connect(a.token, "")
	const createMask = "[name parent_id color emoji sort_key kind]"

	out := e.change(cs, "manage_lists", map[string]any{"create": []map[string]any{
		{"name": " Work ", "ref": "w"}, {"name": "Clients", "parent": "w"}, {"name": "Errands", "parent": "home", "color": "Green"}}})
	if len(out.Done) != 3 {
		t.Fatalf("answer %+v", out)
	}
	work, clients, errands := out.Done[0].ID, out.Done[1].ID, out.Done[2].ID
	names := map[string]string{work: "Work", clients: "Clients", errands: "Errands", alpha.String(): "Alpha", beta.String(): "Beta",
		gamma.String(): "Gamma", home.String(): "Home"}
	push, _ := e.spy.last()
	if got := pushed(push, names); !slices.Equal(got, []string{"list create Work " + createMask, "list create Clients " + createMask, "list create Errands " + createMask}) {
		t.Fatalf("push %v", got)
	}
	for i, w := range []struct{ name, parent, color, key string }{
		{"Work", "", "purple", planner.KeyBetween("f", "")}, // after Old, the newest list (in Trash)
		{"Clients", work, "pink", planner.KeyBetween("", "")},
		{"Errands", home.String(), "green", planner.KeyBetween("", "")},
	} {
		l := push[i].GetList()
		if l.GetName() != w.name || l.GetParentId() != w.parent || l.GetColor() != w.color || l.GetSortKey() != w.key || l.GetEmoji() != "" ||
			l.GetKind() != pb.ListKind_LIST_KIND_CUSTOM {
			t.Errorf("create %d = %v, want %+v", i, l, w)
		}
	}
	want := []itemAnswer{{Kind: "list", ID: work, Name: "Work", Color: "purple"}, {Kind: "list", ID: clients, Name: "Clients", Color: "pink", ParentID: work},
		{Kind: "list", ID: errands, Name: "Errands", Color: "green", ParentID: home.String()}}
	if out.Summary != "Created 3 lists" || !slices.Equal(out.Done, want) {
		t.Fatalf("answer %q %+v\nwant %+v", out.Summary, out.Done, want)
	}
	e.covers(a, out, "manage_lists")

	out = e.change(cs, "manage_lists", map[string]any{"update": []map[string]any{
		{"list": "Gamma", "after": "alpha"},
		{"list": "Beta", "parent": "Alpha"},
		{"list": "Home", "name": "House", "color": "pink"},
		{"list": work, "before": "Alpha"},
	}})
	push, _ = e.spy.last()
	if got := pushed(push, names); !slices.Equal(got, []string{"list update Gamma [sort_key]", "list update Beta [parent_id sort_key]",
		"list update Home [name color]", "list update Work [sort_key]"}) {
		t.Fatalf("push %v", got)
	}
	if k := push[0].GetList().GetSortKey(); k != planner.KeyBetween("b", "c") {
		t.Errorf("Gamma's key %q, want between Alpha's and Beta's", k)
	}
	if l := push[1].GetList(); l.GetParentId() != alpha.String() || l.GetSortKey() != planner.KeyBetween("", "") {
		t.Errorf("Beta = %v, want under Alpha, its first list", l)
	}
	if l := push[2].GetList(); l.GetName() != "House" || l.GetColor() != "pink" {
		t.Errorf("Home = %v", l)
	}
	if k := push[3].GetList().GetSortKey(); k != planner.KeyBetween("", "b") {
		t.Errorf("Work's key %q, want before Alpha's", k)
	}
	if out.Summary != "Changed 4 lists" || len(out.Done) != 4 || out.Done[1] != (itemAnswer{Kind: "list", ID: beta.String(), Name: "Beta", Color: "green", ParentID: alpha.String()}) {
		t.Fatalf("answer %+v", out)
	}
	e.covers(a, out, "manage_lists")
	var tree []string
	for _, l := range e.getLists(cs).Lists {
		tree = append(tree, fmt.Sprintf("%s%s", strings.Repeat("-", l.Depth), l.Name))
	}
	if !slices.Equal(tree, []string{"Inbox", "Work", "-Clients", "Alpha", "-Beta", "Gamma", "House", "-Errands"}) {
		t.Fatalf("lists %v", tree)
	}

	out = e.change(cs, "manage_lists", map[string]any{"create": []map[string]any{{"name": "Later"}}, "update": []map[string]any{{"list": "Beta", "parent": ""}}})
	push, _ = e.spy.last()
	names[out.Done[0].ID] = "Later"
	if got := pushed(push, names); !slices.Equal(got, []string{"list create Later " + createMask, "list update Beta [parent_id sort_key]"}) ||
		out.Summary != "Created 1 list and changed 1 list" {
		t.Fatalf("push %v, summary %q", got, out.Summary)
	}
	if later, b := push[0].GetList().GetSortKey(), push[1].GetList(); later != planner.KeyBetween("f", "") || b.GetParentId() != "" ||
		b.GetSortKey() != planner.KeyBetween(later, "") {
		t.Fatalf("Later's key %q, Beta %v: want Later after every top-level list, Beta after the last live one", later, b)
	}
	e.covers(a, out, "manage_lists")

	before := e.pushes()
	out = e.change(cs, "manage_lists", map[string]any{"update": []map[string]any{{"list": "Gamma", "name": "Gamma", "after": "Alpha"}, {"list": "Alpha", "parent": ""}}})
	if out.Summary != "Nothing was changed" || out.ActionID != "" || out.Undo != "" || len(out.Done) != 2 || e.pushes() != before {
		t.Fatalf("a call that changes nothing: %+v", out)
	}

	chain := make([]*pb.Mutation, 10)
	parent := uuid.Nil
	for i := range chain {
		id := uuid.New()
		chain[i] = newList(id, parent, fmt.Sprintf("L%d", i+1), "", "a1")
		parent = id
	}
	e.apply(a, chain...)
	for _, c := range []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"create": []map[string]any{{"name": "Deep", "parent": "L10"}}}, "New list 1 (“Deep”): lists nest at most 10 levels deep, and in “L10” it would go deeper."},
		{map[string]any{"update": []map[string]any{{"list": "Work", "parent": "L9"}}}, "List change 1 (“Work”): lists nest at most 10 levels deep, and in “L9” it would go deeper."},
		{map[string]any{"update": []map[string]any{{"list": "L1", "parent": "L5"}}}, "List change 1 (“L1”): “L5” is inside it, and a list cannot go into its own sublist."},
		{map[string]any{"update": []map[string]any{{"list": "L3", "parent": "L3"}}}, "List change 1 (“L3”): a list cannot be nested in itself."},
		{map[string]any{"update": []map[string]any{{"list": "Work", "after": "Work"}}}, "List change 1 (“Work”): a list is not placed next to itself."},
		{map[string]any{"update": []map[string]any{{"list": "Work", "before": "Alpha", "after": "Gamma"}}}, "List change 1 (“Work”): give before or after, not both."},
		{map[string]any{"update": []map[string]any{{"list": "Work", "parent": "Alpha", "after": "Gamma"}}}, "List change 1 (“Work”): “Gamma” is not in “Alpha”."},
		{map[string]any{"update": []map[string]any{{"list": "Work"}}}, "List change 1 (“Work”): nothing to change: give a name, color, parent, before or after."},
		// A list the call creates takes its name, colour and parent with it: an update of it is refused, nothing written.
		{map[string]any{"create": []map[string]any{{"name": "Fresh"}}, "update": []map[string]any{{"list": "fresh", "color": "red"}}},
			"List change 1 (“Fresh”): it is created in this call: give its name, color and parent with it."},
		{map[string]any{"update": []map[string]any{{"list": "Work", "color": "teal"}}},
			"List change 1 (“Work”): color must be blue, green, red, orange, purple, pink, amber or neutral."},
		{map[string]any{"update": []map[string]any{{"list": "Work", "color": "red"}, {"list": "work", "color": "blue"}}},
			"List change 2 (“Work”): it is changed earlier in this call: give each list once."},
		{map[string]any{"update": []map[string]any{{"list": "Nope", "name": "A"}}}, "List change 1: no list is called or has the id “Nope” (get_lists shows them)."},
		{map[string]any{"create": []map[string]any{{"name": "  "}}}, "New list 1: a list needs a name."},
		{map[string]any{"create": []map[string]any{{"name": strings.Repeat("x", 201)}}}, "New list 1 (“" + strings.Repeat("x", 40) + "…”): a list name is at most 200 characters."},
		{map[string]any{"create": []map[string]any{{"name": "A", "ref": "r"}, {"name": "B", "ref": "r"}}}, "New list 2 (“B”): the ref “r” is taken by an earlier list of this call."},
		{map[string]any{}, "Give at least one list to create or change."},
	} {
		if got := e.refusal(cs, "manage_lists", c.args); got != c.want {
			t.Errorf("%v: %q, want %q", c.args, got, c.want)
		}
	}
	if e.pushes() != before {
		t.Fatal("a refused call pushed")
	}
	if n := e.count(`SELECT count(*) FROM list WHERE workspace_id = $1 AND name = 'Fresh'`, a.ws); n != 0 {
		t.Fatalf("%d lists Fresh after the refused call, want none", n)
	}
	out = e.change(cs, "manage_lists", map[string]any{"create": []map[string]any{{"name": "Tenth", "parent": "L9"}}})
	e.covers(a, out, "manage_lists")
	for _, l := range e.getLists(cs).Lists {
		if l.Name == "Tenth" && l.Depth != 9 {
			t.Fatalf("Tenth at depth %d, want the tenth level", l.Depth)
		}
	}
}

// manage_tags mirrors the web's tag commands: a new tag takes the hue after the newest live tag's (nextTagHue: a
// trashed one does not count) and the key after every tag's, Trash included; a rename and a recolour are one UPDATE
// (R27), never to another live tag's name; a delete moves the tag to Trash in a batch of its own (the web's
// tag.delete) and leaves its links in place, which its restore brings back: nothing is purged.
func TestTagsCreateRenameRecolourDelete(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	work, home, old, report, dup1, dup2 := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	e.apply(a, newTag(work, "work", "blue", "a"), task(report, a.inbox, "Report"), link(report, work), newTag(dup1, "dup", "", "a2"), newTag(dup2, "Dup", "", "a3"))
	e.clk.add(time.Minute)
	e.apply(a, newTag(home, "home", "amber", "b"), link(report, home))
	e.clk.add(time.Minute)
	e.apply(a, newTag(old, "old", "green", "c"))
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_TAG, old))
	cs := e.connect(a.token, "")
	const createMask = "[name color sort_key]"

	out := e.change(cs, "manage_tags", map[string]any{"create": []map[string]any{{"name": " errand "}, {"name": "deep", "color": "Purple"}, {"name": "next"}}})
	if len(out.Done) != 3 {
		t.Fatalf("answer %+v", out)
	}
	names := map[string]string{out.Done[0].ID: "errand", out.Done[1].ID: "deep", out.Done[2].ID: "next", work.String(): "work", home.String(): "home"}
	push, _ := e.spy.last()
	if got := pushed(push, names); !slices.Equal(got, []string{"tag create errand " + createMask, "tag create deep " + createMask, "tag create next " + createMask}) {
		t.Fatalf("push %v", got)
	}
	k1 := planner.KeyBetween("c", "")
	k2 := planner.KeyBetween(k1, "")
	for i, w := range []struct{ name, color, key string }{{"errand", "neutral", k1}, {"deep", "purple", k2}, {"next", "pink", planner.KeyBetween(k2, "")}} {
		if g := push[i].GetTag(); g.GetName() != w.name || g.GetColor() != w.color || g.GetSortKey() != w.key {
			t.Errorf("create %d = %v, want %+v", i, g, w)
		}
	}
	if out.Summary != "Created 3 tags" || out.Done[0] != (itemAnswer{Kind: "tag", ID: out.Done[0].ID, Name: "errand", Color: "neutral"}) {
		t.Fatalf("answer %+v", out)
	}
	e.covers(a, out, "manage_tags")

	out = e.change(cs, "manage_tags", map[string]any{"update": []map[string]any{{"tag": "WORK", "name": "job", "color": "red"}}, "delete": []string{"home"}})
	push, _ = e.spy.last()
	if got := pushed(push, names); !slices.Equal(got, []string{"tag update work [name color]", "tag delete home []"}) {
		t.Fatalf("push %v", got)
	}
	batch := push[1].GetTrashBatchId()
	if bt, err := uuid.Parse(batch); err != nil || bt.Version() != 7 {
		t.Fatalf("the delete's batch %q, want a fresh UUIDv7", batch)
	}
	want := []itemAnswer{{Kind: "tag", ID: work.String(), Name: "job", Color: "red"}, {Kind: "tag", ID: home.String(), Name: "home", Color: "amber", Batch: batch}}
	if out.Summary != "Changed 1 tag and deleted 1 tag" || !slices.Equal(out.Done, want) {
		t.Fatalf("answer %q %+v\nwant %+v", out.Summary, out.Done, want)
	}
	e.covers(a, out, "manage_tags")
	if n := e.count(`SELECT count(*) FROM tag WHERE id = $1 AND name = 'job' AND color = 'red'`, work); n != 1 {
		t.Fatal("work was not renamed and recoloured")
	}
	if e.batchOf("tag", home) != batch {
		t.Fatal("home is not in its batch")
	}
	if n := e.count(`SELECT count(*) FROM task_tag WHERE tag_id = $1`, home); n != 1 {
		t.Fatalf("home's links after its delete: %d, want 1 (left for its restore)", n)
	}
	out = e.change(cs, "restore_from_trash", map[string]any{"batch": batch})
	if out.Summary != "Restored 1 tag" || e.batchOf("tag", home) != "" {
		t.Fatalf("restore of the deleted tag: %+v", out)
	}

	before := e.pushes()
	for _, c := range []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"create": []map[string]any{{"name": "JOB"}}}, "New tag 1 (“JOB”): a tag called “job” exists already."},
		{map[string]any{"create": []map[string]any{{"name": "a b"}}}, "New tag 1 (“a b”): a tag name has no spaces: “a b” (deep-work, say)."},
		{map[string]any{"create": []map[string]any{{"name": "x"}, {"name": "X"}}}, "New tag 2 (“X”): a tag called “x” exists already."},
		{map[string]any{"create": []map[string]any{{"name": "y", "color": "teal"}}}, "New tag 1 (“y”): color must be blue, green, red, orange, purple, pink, amber or neutral."},
		{map[string]any{"update": []map[string]any{{"tag": "job", "name": "Errand"}}}, "Tag change 1 (“job”): a tag called “errand” exists already."},
		{map[string]any{"update": []map[string]any{{"tag": "job"}}}, "Tag change 1 (“job”): nothing to change: give a name or color."},
		{map[string]any{"update": []map[string]any{{"tag": "old", "color": "red"}}}, "Tag change 1: no tag is called or has the id “old” (get_lists shows them)."},
		{map[string]any{"delete": []string{"nope"}}, "Tag to delete 1: no tag is called or has the id “nope” (get_lists shows them)."},
		{map[string]any{"delete": []string{"DUP"}}, "Tag to delete 1: 2 tags are called “DUP”: give the tag's id (get_lists shows them)."},
		{map[string]any{"update": []map[string]any{{"tag": "job", "color": "blue"}}, "delete": []string{"job"}},
			"Tag to delete 1 (“job”): it is changed earlier in this call: give each tag once."},
		{map[string]any{}, "Give at least one tag to create, change or delete."},
		// A tag the call creates takes its name and colour with it: an update or a delete of it is refused, nothing written.
		{map[string]any{"create": []map[string]any{{"name": "fresh"}}, "update": []map[string]any{{"tag": "FRESH", "color": "red"}}},
			"Tag change 1 (“fresh”): it is created in this call: give its name and color there."},
		{map[string]any{"create": []map[string]any{{"name": "fresh"}}, "delete": []string{"fresh"}},
			"Tag to delete 1 (“fresh”): it is created in this call: give its name and color there."},
	} {
		if got := e.refusal(cs, "manage_tags", c.args); got != c.want {
			t.Errorf("%v: %q, want %q", c.args, got, c.want)
		}
	}
	if e.pushes() != before {
		t.Fatal("a refused call pushed")
	}
	if n := e.count(`SELECT count(*) FROM tag WHERE workspace_id = $1 AND name = 'fresh'`, a.ws); n != 0 {
		t.Fatalf("%d tags fresh after the refused calls, want none", n)
	}
	out = e.change(cs, "manage_tags", map[string]any{"update": []map[string]any{{"tag": "job", "name": "job", "color": "red"}}})
	if out.Summary != "Nothing was changed" || out.ActionID != "" || e.pushes() != before {
		t.Fatalf("a change to what the tag has: %+v", out)
	}
	// Two tags of one name (offline devices can leave such a pair) are named by id; neither takes the other's name.
	if got := e.refusal(cs, "manage_tags", map[string]any{"update": []map[string]any{{"tag": dup1.String(), "name": "DUP"}}}); got !=
		"Tag change 1 (“dup”): a tag called “Dup” exists already." {
		t.Fatalf("a rename to another tag's name: %q", got)
	}
	if out = e.change(cs, "manage_tags", map[string]any{"update": []map[string]any{{"tag": "job", "name": "Job"}}}); out.Summary != "Changed 1 tag" ||
		out.Done[0].Name != "Job" {
		t.Fatalf("a rename in another case: %+v", out)
	}
}

// A restore the engine refuses — a list's batch whose lists no longer fit under its parent, moved deeper since
// (CodeDepthExceeded, a rule the tool leaves to the engine) — is answered as such: the root named in failed, nothing
// changed, no action recorded, the batch still in Trash.
func TestRestoreRefusedByTheEngine(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	var muts []*pb.Mutation
	parent := uuid.Nil
	for i := range 8 {
		id := uuid.New()
		muts = append(muts, newList(id, parent, fmt.Sprintf("L%d", i+1), "", "a1"))
		parent = id
	}
	home, box, inner := uuid.New(), uuid.New(), uuid.New()
	e.apply(a, append(muts, newList(home, uuid.Nil, "Home", "", "b"), newList(box, home, "Box", "", "a1"), newList(inner, box, "Inner", "", "a1"))...)
	batch := uuid.New()
	e.apply(a, trashIn(pb.EntityKind_ENTITY_KIND_LIST, box, batch))
	// Home, without a live list in it now, goes to the ninth level, where Box with Inner would reach the eleventh.
	e.apply(a, &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: home.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask("parent_id", "sort_key"), Patch: &pb.Mutation_List{List: &pb.List{ParentId: parent.String(), SortKey: "a1"}}})
	cs := e.connect(a.token, "")
	before := e.pushes()
	out := e.change(cs, "restore_from_trash", map[string]any{"batch": batch.String()})
	if e.pushes() != before+1 {
		t.Fatal("no push: the engine decides this restore")
	}
	if out.Summary != "Nothing was changed" || out.ActionID != "" || out.Undo != "" || len(out.Done) != 0 || len(out.Failed) != 1 ||
		out.Failed[0].Item != "List 1 (“Box”)" || !strings.HasPrefix(out.Failed[0].Reason, "todopia did not take it: ") {
		t.Fatalf("answer %+v, want the root failed and nothing changed", out)
	}
	if n := e.count(`SELECT count(*) FROM assistant_action WHERE user_id = $1`, a.user); n != 0 {
		t.Fatalf("%d actions after a refused restore, want none", n)
	}
	if e.batchOf("list", box) != batch.String() || e.batchOf("list", inner) != batch.String() {
		t.Fatal("the refused batch left Trash")
	}
}

// A repeating task goes to Trash whole — the series, so every occurrence (the web's "All unfinished recurrences") —
// with its subtasks, in one batch, and the batch brings it back repeating.
func TestMoveToTrashTakesTheWholeSeries(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	gym, warmup := uuid.New(), uuid.New()
	e.apply(a, task(gym, a.inbox, "Gym", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", pb.RepeatMode_REPEAT_MODE_DUE)),
		task(warmup, a.inbox, "Warm-up", under(gym)))
	cs := e.connect(a.token, "")
	week := map[string]any{"from": "2026-12-14", "to": "2026-12-20"}
	occurrences := func() int {
		n := 0
		for _, d := range e.agenda(cs, week).Days {
			for _, tk := range d.Tasks {
				if tk.Title == "Gym" {
					n++
				}
			}
		}
		return n
	}
	if n := occurrences(); n != 7 {
		t.Fatalf("%d occurrences of Gym in the week, want 7", n)
	}
	out := e.change(cs, "move_to_trash", map[string]any{"tasks": ids(gym)})
	push, _ := e.spy.last()
	if got := pushed(push, map[string]string{gym.String(): "Gym"}); !slices.Equal(got, []string{"task delete Gym []"}) {
		t.Fatalf("push %v, want the series' DELETE", got)
	}
	e.covers(a, out, "move_to_trash")
	batch := out.Done[0].Batch
	if n := occurrences(); n != 0 {
		t.Fatalf("%d occurrences of Gym after its move to Trash, want none", n)
	}
	if e.batchOf("task", gym) != batch || e.batchOf("task", warmup) != batch {
		t.Fatal("the series and its subtask are not in one batch")
	}
	back := e.change(cs, "restore_from_trash", map[string]any{"batch": batch})
	e.covers(a, back, "restore_from_trash")
	if n := occurrences(); n != 7 {
		t.Fatalf("%d occurrences of Gym after the restore, want 7", n)
	}
	if s := e.stored(gym.String()); s.RRule != "FREQ=DAILY" || s.DeletedAt != nil || e.stored(warmup.String()).DeletedAt != nil {
		t.Fatalf("Gym after the restore: %q in Trash %v", s.RRule, s.DeletedAt != nil)
	}
}

// No tool deletes anything for good (spec §2 "Out of reach": Delete forever, Empty trash): across every write tool's
// paths, undo_change's undo of each of them included, no push carries a PURGE of a task, a list or a tag. A link's
// PURGE (update_tasks removing a tag, the web's unlink; the undo of a link it made) is the one purge a tool sends.
func TestNoPurgeReachable(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	made := e.create(cs, []map[string]any{{"title": "Trip", "ref": "t", "tags": []string{"travel"}}, {"title": "Pack", "parent": "t"},
		{"title": "Gym", "schedule": map[string]any{"date": "2026-12-14"}, "repeat": map[string]any{"rule": "FREQ=DAILY"}}})
	trip, pack, gym := made.Done[0].ID, made.Done[1].ID, made.Done[2].ID
	updated := e.update(cs, []map[string]any{{"id": trip, "remove_tags": []string{"travel"}, "add_tags": []string{"fun"}}, {"id": gym, "status": "done"},
		{"id": pack, "status": "wont_do"}})
	lists := e.change(cs, "manage_lists", map[string]any{"create": []map[string]any{{"name": "Work", "ref": "w"}, {"name": "Sub", "parent": "w"}},
		"update": []map[string]any{{"list": "Inbox", "color": "red"}}})
	tags := e.change(cs, "manage_tags", map[string]any{"create": []map[string]any{{"name": "deep"}}, "update": []map[string]any{{"tag": "fun", "name": "joy"}},
		"delete": []string{"travel"}})
	moved := e.change(cs, "move_to_trash", map[string]any{"tasks": []string{trip}, "lists": []string{"Work"}})
	done := []string{made.ActionID, updated.ActionID, lists.ActionID, tags.ActionID, moved.ActionID}
	for _, batch := range []string{moved.Done[0].Batch, moved.Done[1].Batch, tags.Done[2].Batch} {
		done = append(done, e.change(cs, "restore_from_trash", map[string]any{"batch": batch}).ActionID)
	}
	if n := e.pushes(); n != 8 {
		t.Fatalf("%d pushes, want one per write call", n)
	}
	for i := len(done) - 1; i >= 0; i-- {
		if out := e.undoChange(cs, done[i]); out.Summary == "" {
			t.Fatalf("undo of %s: %+v", done[i], out)
		}
	}

	e.spy.mu.Lock()
	defer e.spy.mu.Unlock()
	if len(e.spy.pushes) <= 8 {
		t.Fatalf("%d pushes: the undos pushed nothing", len(e.spy.pushes))
	}
	unlinked := false
	for _, push := range e.spy.pushes {
		for _, m := range push {
			if m.GetOp() != pb.Op_OP_PURGE {
				continue
			}
			if m.GetEntity() != pb.EntityKind_ENTITY_KIND_TASK_TAG {
				t.Errorf("a tool purged %v", pushed([]*pb.Mutation{m}, nil))
			}
			unlinked = true
		}
	}
	if !unlinked {
		t.Fatal("no link PURGE among the pushes: the walk missed update_tasks' remove_tags")
	}
}

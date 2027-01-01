//go:build integration

package tools_test

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/assistants/tools"
	ptask "todopia/server/internal/planner/task"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

// undo_change's answer as an assistant reads it.
type undoAnswer struct {
	Summary    string   `json:"summary"`
	Undone     int      `json:"undone"`
	Kept       int      `json:"kept"`
	KeptTitles []string `json:"kept_titles"`
}

const noAction = "No assistant made a change with that id: each change's answer and get_changes give its action_id."

func (e *env) undoChange(cs *mcp.ClientSession, action string) undoAnswer {
	e.t.Helper()
	var out undoAnswer
	e.read(cs, "undo_change", map[string]any{"action": action}, &out)
	return out
}

// connection gives a another connection of an assistant (client, with its known assistant's key, "" for none), hosted
// or on a computer: a grant row and its token.
func (e *env) connection(a account, client, name, known string, hosted bool) string {
	e.t.Helper()
	g := uuid.New()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO assistant_grant (id, user_id, workspace_id, client_id, client_name, known, hosted, scopes,
		zone, created_at, last_used_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, '{tasks:read,tasks:write}', 'Europe/Chisinau', now(),
		now(), now() + interval '90 days')`, g, a.user, a.ws, client, name, known, hosted); err != nil {
		e.t.Fatal(err)
	}
	token := "test-token-" + g.String()
	e.mu.Lock()
	e.callers[token] = tools.Caller{GrantID: g, UserID: a.user, WorkspaceID: a.ws, ClientID: client, ClientName: name, Known: known,
		Write: true, Hosted: hosted, Zone: "Europe/Chisinau"}
	e.mu.Unlock()
	return token
}

// An assistant undoes what any assistant did for the account (ADR 0103), a connection that is gone included, and lists it. A
// malformed id and another account's change read as unknown.
func TestUndoChangeOfAnyAssistant(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, b := e.account(), e.account()
	made := e.create(e.connect(a.token, ""), []map[string]any{{"title": "Plan"}})
	if _, err := e.pool.Exec(e.ctx, `DELETE FROM assistant_grant WHERE id = $1`, a.grant); err != nil {
		t.Fatal(err)
	}
	chatgpt := e.connect(e.connection(a, "https://chatgpt.com/oauth/client.json", "ChatGPT", "chatgpt", true), "")
	var got changesAnswer
	e.read(chatgpt, "get_changes", nil, &got)
	if len(got.Changes) != 1 || got.Changes[0].ActionID != made.ActionID || got.Changes[0].Assistant != "Claude" || got.Changes[0].Summary != "Created 1 task" ||
		got.Changes[0].Undone || got.Changes[0].When != "2026-12-13T12:00" {
		t.Fatalf("changes %+v", got.Changes)
	}
	stranger := e.connect(b.token, "")
	if got := e.refusal(stranger, "undo_change", map[string]any{"action": made.ActionID}); got != noAction {
		t.Fatalf("another account: %q", got)
	}
	e.read(stranger, "get_changes", nil, &got)
	if len(got.Changes) != 0 {
		t.Fatalf("another account sees %+v", got.Changes)
	}
	if got := e.refusal(chatgpt, "undo_change", map[string]any{"action": "the last one"}); got != noAction {
		t.Fatalf("a malformed id: %q", got)
	}
	if out := e.undoChange(chatgpt, made.ActionID); out.Summary != "Undone." {
		t.Fatalf("another assistant's change: %+v", out)
	}
	if s := e.stored(made.Done[0].ID); s.DeletedAt == nil {
		t.Fatal("want Plan in Trash")
	}
}

// undo_change undoes a create_tasks call through the engine: the tasks (a subtask with its parent, in one batch) and
// the tag it created go to Trash; the undo is no action and a second one is refused.
func TestUndoChange(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	made := e.create(cs, []map[string]any{{"title": "Trip", "ref": "t", "tags": []string{"travel"}}, {"title": "Pack", "parent": "t"}})
	actionsBefore := e.count(`SELECT count(*) FROM assistant_action`)

	out := e.undoChange(cs, made.ActionID)
	if out.Summary != "Undone." || out.Undone != 3 || out.Kept != 0 || len(out.KeptTitles) != 0 {
		t.Fatalf("answer %+v", out)
	}
	trip, pack := e.stored(made.Done[0].ID), e.stored(made.Done[1].ID)
	if trip.DeletedAt == nil || pack.DeletedAt == nil || *trip.TrashBatchID != *pack.TrashBatchID {
		t.Fatalf("Trip %v %v, Pack %v %v: want both in Trash in one batch", trip.DeletedAt, trip.TrashBatchID, pack.DeletedAt, pack.TrashBatchID)
	}
	if e.count(`SELECT count(*) FROM tag WHERE workspace_id = $1 AND deleted_at IS NOT NULL`, a.ws) != 1 {
		t.Fatal("want the created tag in Trash")
	}
	if e.count(`SELECT count(*) FROM assistant_action`) != actionsBefore ||
		e.count(`SELECT count(*) FROM assistant_action WHERE id = $1 AND undone_at IS NOT NULL`, uuid.MustParse(made.ActionID)) != 1 {
		t.Fatal("want the action marked undone and the undo no action of its own")
	}
	if got := e.refusal(cs, "undo_change", map[string]any{"action": made.ActionID}); got != "That change was undone already: a change is undone once." {
		t.Fatalf("a second undo: %q", got)
	}
}

// Review Focus 3, through the tools: what the person changed after the assistant is kept and counted — a schedule
// stretched since keeps the whole schedule, a task moved to Trash since stays there unchanged — and the rest goes back.
func TestUndoChangeKeepsWhatThePersonChanged(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	report, gym, draft := uuid.New(), uuid.New(), uuid.New()
	e.apply(a, task(report, a.inbox, "Report"), task(gym, a.inbox, "Gym", onDays("2026-12-14", "2026-12-14")), task(draft, a.inbox, "Draft"))
	upd := e.update(cs, []map[string]any{{"id": report.String(), "title": "Q4 report"}, {"id": gym.String(), "schedule": map[string]any{"date": "2026-12-15"}},
		{"id": draft.String(), "priority": "high"}})
	e.apply(a, &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: gym.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask("end_date"), Patch: &pb.Mutation_Task{Task: &pb.Task{EndDate: "2026-12-16"}}}, trash(pb.EntityKind_ENTITY_KIND_TASK, draft))

	out := e.undoChange(cs, upd.ActionID)
	if out.Summary != "Undone. 2 tasks kept the changes you made afterwards." || out.Undone != 1 || out.Kept != 2 ||
		!slices.Equal(out.KeptTitles, []string{"Gym", "Draft"}) {
		t.Fatalf("answer %+v", out)
	}
	if r := e.stored(report.String()); r.Title != "Report" {
		t.Fatalf("Report %q, want its title back", r.Title)
	}
	if g := e.stored(gym.String()); g.StartDate.String() != "2026-12-15" || g.EndDate.String() != "2026-12-16" {
		t.Fatalf("Gym %v..%v, want the person's schedule", g.StartDate, g.EndDate)
	}
	if d := e.stored(draft.String()); d.DeletedAt == nil || d.Priority != 3 {
		t.Fatalf("Draft deleted %v priority %d: want still in Trash as it was", d.DeletedAt, d.Priority)
	}
}

// A completed occurrence of a repeating task (update_tasks' done: a done copy, the series advanced) is undone as one:
// the series back on the occurrence, the copy in Trash; once the person changed the series' repeat since, both are
// kept as they are and the answer says so.
func TestUndoChangeCompletedOccurrence(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	gym, run := uuid.New(), uuid.New()
	due := pb.RepeatMode_REPEAT_MODE_DUE
	e.apply(a, task(gym, a.inbox, "Gym", onDays("2026-12-13", "2026-12-13"), repeating("FREQ=DAILY", due)),
		task(run, a.inbox, "Run", onDays("2026-12-13", "2026-12-13"), repeating("FREQ=DAILY", due)))
	copyOf := func(series uuid.UUID) uuid.UUID {
		push, _ := e.spy.last()
		for _, m := range push {
			if m.GetOp() == pb.Op_OP_CREATE && m.GetEntity() == pb.EntityKind_ENTITY_KIND_TASK {
				return uuid.MustParse(m.GetId())
			}
		}
		t.Fatalf("no copy of %s in the push", series)
		return uuid.Nil
	}

	done := e.update(cs, []map[string]any{{"id": gym.String(), "status": "done"}})
	c := copyOf(gym)
	if g := e.stored(gym.String()); g.StartDate.String() != "2026-12-14" {
		t.Fatalf("Gym advanced to %v", g.StartDate)
	}
	if out := e.undoChange(cs, done.ActionID); out.Summary != "Undone." || out.Undone != 1 {
		t.Fatalf("answer %+v", out)
	}
	if g, cp := e.stored(gym.String()), e.stored(c.String()); g.StartDate.String() != "2026-12-13" || g.Status != ptask.StatusTodo || cp.DeletedAt == nil {
		t.Fatalf("Gym on %v %q, copy deleted %v: want the occurrence back and the copy in Trash", g.StartDate, g.Status, cp.DeletedAt)
	}

	done = e.update(cs, []map[string]any{{"id": run.String(), "status": "done"}})
	c = copyOf(run)
	e.apply(a, &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: run.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask("rrule", "repeat_mode"), Patch: &pb.Mutation_Task{Task: &pb.Task{Rrule: "FREQ=WEEKLY", RepeatMode: due}}})
	if out := e.undoChange(cs, done.ActionID); out.Summary != "Nothing was undone: 1 task kept the changes you made afterwards." ||
		!slices.Equal(out.KeptTitles, []string{"Run"}) {
		t.Fatalf("answer %+v", out)
	}
	if r, cp := e.stored(run.String()), e.stored(c.String()); r.StartDate.String() != "2026-12-14" || cp.DeletedAt != nil || cp.Status != ptask.StatusDone {
		t.Fatalf("Run on %v, copy deleted %v %q: want both as they are", r.StartDate, cp.DeletedAt, cp.Status)
	}
}

// Review Focus 4: without access the undo answers the plan message and changes nothing; 30 days on it is refused.
func TestUndoChangePausedAndTooOld(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, b := e.account(), e.account()
	made := e.create(e.connect(a.token, ""), []map[string]any{{"title": "Plan"}})
	until := e.clk.now().Add(-time.Hour)
	if err := e.eng.ApplySystemFn(e.ctx, a.ws, func(ctx context.Context, tx *engine.SystemTx) error {
		return tx.Apply(ctx, []*pb.Mutation{{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_ENTITLEMENT, Id: a.user.String(),
			Op: pb.Op_OP_CREATE, Mask: mask("user_id", "plan", "access_until", "trial_ends_at"), Patch: &pb.Mutation_Entitlement{Entitlement: &pb.Entitlement{
				UserId: a.user.String(), Plan: pb.Plan_PLAN_TRIAL, AccessUntil: timestamppb.New(until), TrialEndsAt: timestamppb.New(until)}}}})
	}); err != nil {
		t.Fatal(err)
	}
	before := e.lastSync(a)
	if got := e.refusal(e.connect(a.token, ""), "undo_change", map[string]any{"action": made.ActionID}); got != "Your todopia trial has ended, so changes are paused, "+
		"undoing one too. You can still ask about your plans. Choose a plan at todopia.app/app/settings/plan." {
		t.Fatalf("without access: %q", got)
	}
	if e.lastSync(a) != before || e.stored(made.Done[0].ID).DeletedAt != nil {
		t.Fatal("an undo without access changed something")
	}

	old := e.create(e.connect(b.token, ""), []map[string]any{{"title": "Old"}})
	e.clk.add(actions.Window + time.Minute)
	if got := e.refusal(e.connect(b.token, ""), "undo_change", map[string]any{"action": old.ActionID}); got != "That change is more than 30 days old, so it can no longer be undone." {
		t.Fatalf("after 30 days: %q", got)
	}
}

// Ruling R35, through the tools: when todopia refuses every part of the undo (the subtask the assistant trashed cannot
// come back while the person has its parent in Trash), nothing changes, the answer says why in words — the reject's ids
// go to the log only — and the change stays undoable: once the parent is restored, the undo goes through.
func TestUndoChangeRefusedWholeStaysUndoable(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	project, step := uuid.New(), uuid.New()
	e.apply(a, task(project, a.inbox, "Project"), task(step, a.inbox, "Step", under(project)))
	moved := e.change(cs, "move_to_trash", map[string]any{"tasks": []string{step.String()}})
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_TASK, project))
	parentBatch := e.batchOf("task", project)
	before := e.lastSync(a)

	got := e.refusal(cs, "undo_change", map[string]any{"action": moved.ActionID})
	if want := "todopia could not undo that change right now, so nothing was changed: “Step” is in a list or task that is in Trash now " +
		"(restore that first). Once that is fixed, ask again: the change can still be undone."; got != want {
		t.Fatalf("refused whole: %q\n want %q", got, want)
	}
	if e.lastSync(a) != before || e.count(`SELECT count(*) FROM assistant_action WHERE id = $1 AND undone_at IS NULL`, uuid.MustParse(moved.ActionID)) != 1 {
		t.Fatal("a refused undo changed something or marked the action")
	}
	if logs := e.logs.String(); !strings.Contains(logs, "assistants: undo refused") || !strings.Contains(logs, project.String()) || strings.Contains(logs, "Step") {
		t.Fatalf("log %s: want the refusal with the engine's ids and no title", logs)
	}

	e.apply(a, &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: project.String(), Op: pb.Op_OP_RESTORE,
		TrashBatchId: parentBatch})
	if out := e.undoChange(cs, moved.ActionID); out.Summary != "Undone." || out.Undone != 1 {
		t.Fatalf("the undo once the parent is back: %+v", out)
	}
	if s := e.stored(step.String()); s.DeletedAt != nil {
		t.Fatal("want Step back from Trash")
	}
}

// Ledger M1, through the tools: restore_from_trash under a backlog parent puts the restored batch's to-do tasks into the
// backlog, so a restored subtask is a step of the action too; it is the restore's own row, never what makes the restored
// task hold: undo_change puts both back as they were and in Trash again.
func TestUndoChangeRestoreUnderBacklogParent(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	someday, idea, sub := uuid.New(), uuid.New(), uuid.New()
	e.apply(a, task(someday, a.inbox, "Someday"), task(idea, a.inbox, "Idea", under(someday), onDays("2026-12-20", "2026-12-20")),
		task(sub, a.inbox, "Sub", under(idea)))
	batch := uuid.New()
	e.apply(a, trashIn(pb.EntityKind_ENTITY_KIND_TASK, idea, batch), setStatus(someday, pb.TaskStatus_TASK_STATUS_BACKLOG))
	restored := e.change(cs, "restore_from_trash", map[string]any{"batch": batch.String()})
	if s := e.stored(sub.String()); s.Status != ptask.StatusBacklog || s.DeletedAt != nil {
		t.Fatalf("Sub %s, deleted %v: want restored into the backlog", s.Status, s.DeletedAt)
	}

	if out := e.undoChange(cs, restored.ActionID); out.Summary != "Undone." || out.Undone != 2 || out.Kept != 0 {
		t.Fatalf("answer %+v", out)
	}
	for _, id := range []uuid.UUID{idea, sub} {
		if s := e.stored(id.String()); s.DeletedAt == nil || s.Status != ptask.StatusTodo {
			t.Fatalf("%s %s, deleted %v: want to do and in Trash again", s.Title, s.Status, s.DeletedAt)
		}
	}
	if s := e.stored(idea.String()); s.StartDate == nil || s.StartDate.String() != "2026-12-20" {
		t.Fatalf("Idea on %v, want its date back", s.StartDate)
	}
}

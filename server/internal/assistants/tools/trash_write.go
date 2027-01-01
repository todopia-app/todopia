package tools

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/goal"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/repeat"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// The Trash tools' names.
const (
	toolMoveToTrash = "move_to_trash"
	toolRestore     = "restore_from_trash"
)

// trashKinds are what goes to Trash, as the tools and AssistantTrashRoots call it.
var trashKinds = map[string]pb.EntityKind{"task": pb.EntityKind_ENTITY_KIND_TASK, "list": pb.EntityKind_ENTITY_KIND_LIST, "tag": pb.EntityKind_ENTITY_KIND_TAG,
	"goal": pb.EntityKind_ENTITY_KIND_GOAL}

// TrashIn is move_to_trash's input.
type TrashIn struct {
	Tasks   []string `json:"tasks,omitempty" jsonschema:"The ids of tasks to move to Trash, each with its subtasks (find_tasks, get_agenda and get_task give them). A repeating task goes whole, with every occurrence."`
	Lists   []string `json:"lists,omitempty" jsonschema:"Lists to move to Trash, by id or name (get_lists), each with the lists and tasks in it. Not the Inbox."`
	Goals   []string `json:"goals,omitempty" jsonschema:"Goals to move to Trash, by id or title (get_goals), each with the numbers logged on it. Its tasks stay."`
	Summary string   `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia (Cleared out the old project); Moved N items to Trash when absent."`
}

// RestoreIn is restore_from_trash's input.
type RestoreIn struct {
	Batch   string `json:"batch" jsonschema:"The batch to bring back, as get_trash or move_to_trash gives it."`
	Summary string `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia; Restored 1 task (list, tag) when absent."`
}

func addMoveToTrash(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolMoveToTrash, "Move to Trash",
		"Moves tasks (each with its subtasks), lists (each with the lists and tasks in it) and goals to the person's Trash in one "+
			"change the person can undo, up to 50 at once; nothing is deleted for good: Trash keeps them 30 days and "+
			toolRestore+" brings them back. A repeating task goes whole, with every occurrence. The Inbox cannot go to "+
			"Trash. The whole call is checked first: a problem with any item changes nothing and names it. Answers each "+
			"item with the Trash batch it went in, and the change's id.", true), t.moveToTrash)
}

func addRestoreFromTrash(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolRestore, "Restore from Trash",
		"Brings one batch back from the person's Trash as a whole, in one change the person can undo: a task with its "+
			"subtasks, a list with its lists and tasks, a tag onto its tasks again, or a goal (get_trash lists the batches). A batch "+
			"that was in a list or task that is in Trash too waits for that one: restore that batch first. A to-do task "+
			"coming back under a done task reopens it, as in the app. Answers what came back and the change's id.", false), t.restoreFromTrash)
}

var (
	// errNoTrash answers a move_to_trash call without an item.
	errNoTrash error = &refusal{msg: "Give at least one task, list or goal to move to Trash."}
	// errNoBatch answers a batch that is not in the workspace's Trash: unknown, another account's, restored already or
	// corrupt (several roots: get_trash leaves it out, as the app does).
	errNoBatch error = &refusal{msg: "No batch in Trash has that id: get_trash lists them."}
)

// trashItem is a task or a list a move_to_trash call names.
type trashItem struct {
	kind, label string
	id          uuid.UUID
	// chain is a task's row and its ancestors, nearest first; l a list's row.
	chain []task.Task
	l     *list.List
	g     *goal.Goal
	// root is the named task or list it goes to Trash with: itself, or one above it.
	root uuid.UUID
}

func (it trashItem) out(batch string) ItemOut {
	if it.l != nil {
		o := listOutOf(it.l)
		o.Batch = batch
		return o
	}
	if it.g != nil {
		return ItemOut{Kind: "goal", ID: it.id.String(), Name: it.g.Title, Color: it.g.Color, Batch: batch}
	}
	return ItemOut{Kind: "task", ID: it.id.String(), Name: it.chain[0].Title, Batch: batch}
}

// moveToTrash is the web's task.delete and list.delete: one DELETE per root, each in a trash batch of its own (the
// runner's fresh trash_batch_id per DELETE), which the engine cascades to the live subtree. A named task or list under
// another named one (a subtask, a sublist, a task of a named list or of a list in it) is no root: it goes in that
// one's batch, as one batch has one root for its restore (ADR 0016).
func (t *toolset) moveToTrash(ctx context.Context, c Caller, in TrashIn) (ChangeOut, error) {
	n := len(in.Tasks) + len(in.Lists) + len(in.Goals)
	if n == 0 {
		return ChangeOut{}, errNoTrash
	}
	if n > maxOrganize {
		return ChangeOut{}, &refusal{msg: fmt.Sprintf("At most %d tasks, lists and goals in one call; this one has %d: send them in parts.", maxOrganize, n)}
	}
	summary, err := readSummary(in.Summary)
	if err != nil {
		return ChangeOut{}, err
	}
	b, err := t.readLists(ctx, c.WorkspaceID)
	if err != nil {
		return ChangeOut{}, fmt.Errorf("%s: %w", toolMoveToTrash, err)
	}
	ids := make([]uuid.UUID, len(in.Tasks))
	var params []pgtype.UUID
	for i, s := range in.Tasks {
		id, err := uuid.Parse(strings.TrimSpace(s))
		if err != nil {
			return ChangeOut{}, itemRefusal(toolMoveToTrash, numbered("Task", i, ""), noTask(s))
		}
		ids[i], params = id, append(params, pgUUID(id))
	}
	chains := map[uuid.UUID][]task.Task{}
	if len(params) > 0 {
		rows, err := t.q.AssistantTaskChains(ctx, q.AssistantTaskChainsParams{WorkspaceID: pgUUID(c.WorkspaceID), Ids: params})
		if err != nil {
			return ChangeOut{}, fmt.Errorf("%s: tasks: %w", toolMoveToTrash, err)
		}
		for _, r := range rows {
			tk, err := entity.TaskFromDB(r.Task)
			if err != nil {
				return ChangeOut{}, fmt.Errorf("%s: tasks: %w", toolMoveToTrash, err)
			}
			chains[r.Root.Bytes] = append(chains[r.Root.Bytes], tk)
		}
	}

	var items []trashItem
	named := map[uuid.UUID]bool{}
	for i, id := range ids {
		chain := chains[id]
		if len(chain) == 0 {
			return ChangeOut{}, itemRefusal(toolMoveToTrash, numbered("Task", i, ""), noTask(in.Tasks[i]))
		}
		label := numbered("Task", i, chain[0].Title)
		if chain[0].DeletedAt != nil {
			return ChangeOut{}, itemRefusal(toolMoveToTrash, label, errInTrash)
		}
		if !named[id] {
			named[id] = true
			items = append(items, trashItem{kind: "task", label: label, id: id, chain: chain})
		}
	}
	for i, arg := range in.Lists {
		l, err := b.find(arg)
		label := numbered("List", i, "")
		if l != nil {
			label = numbered("List", i, l.Name)
		}
		if err == nil && l.Kind == list.KindInbox {
			err = errors.New("the Inbox cannot be moved to Trash")
		}
		if err != nil {
			return ChangeOut{}, itemRefusal(toolMoveToTrash, label, err)
		}
		if !named[l.ID] {
			named[l.ID] = true
			items = append(items, trashItem{kind: "list", label: label, id: l.ID, l: l})
		}
	}

	if len(in.Goals) > 0 {
		goals, err := t.readGoals(ctx, c.WorkspaceID)
		if err != nil {
			return ChangeOut{}, fmt.Errorf("%s: %w", toolMoveToTrash, err)
		}
		for i, arg := range in.Goals {
			g, err := goals.find(arg)
			label := numbered("Goal", i, "")
			if g != nil {
				label = numbered("Goal", i, g.Title)
			}
			if err != nil {
				return ChangeOut{}, itemRefusal(toolMoveToTrash, label, err)
			}
			if !named[g.ID] {
				named[g.ID] = true
				items = append(items, trashItem{kind: "goal", label: label, id: g.ID, g: g, root: g.ID})
			}
		}
	}

	// The topmost named list at or above list id (uuid.Nil: none).
	topList := func(id uuid.UUID) uuid.UUID {
		var top uuid.UUID
		if named[id] {
			top = id
		}
		for _, a := range b.ancestors(id) {
			if named[a] {
				top = a
			}
		}
		return top
	}
	for i := range items {
		it := &items[i]
		if it.g != nil {
			continue
		}
		if it.l != nil {
			it.root = topList(it.id)
			continue
		}
		if it.root = topList(it.chain[0].ListID); it.root != uuid.Nil { // a subtask is in its parent's list
			continue
		}
		it.root = it.id
		for _, a := range it.chain[1:] {
			if named[a.ID] {
				it.root = a.ID
			}
		}
	}
	at := map[uuid.UUID]int{}
	var muts []*pb.Mutation
	for _, kind := range []string{"task", "list", "goal"} {
		for _, it := range items {
			if it.kind != kind || it.root != it.id {
				continue
			}
			batch, err := uuid.NewV7()
			if err != nil {
				return ChangeOut{}, fmt.Errorf("%s: batch id: %w", toolMoveToTrash, err)
			}
			at[it.id] = len(muts)
			muts = append(muts, &pb.Mutation{Entity: trashKinds[kind], Id: it.id.String(), Op: pb.Op_OP_DELETE, TrashBatchId: batch.String()})
		}
	}
	if summary == "" {
		unit := items[0].kind
		for _, it := range items {
			if it.kind != unit {
				unit = "item"
			}
		}
		summary = countSummary("Moved", len(items), unit) + " to Trash"
	}
	actionID, results, err := t.push(ctx, c, toolMoveToTrash, summary, muts)
	if err != nil {
		return ChangeOut{}, err
	}
	out := ChangeOut{Summary: summary, Done: []ItemOut{}, Failed: []Failure{}}
	for _, it := range items {
		k := at[it.root]
		if results[k].GetAck() == nil {
			why := strings.TrimSuffix(results[k].GetReject().GetMessage(), ".")
			out.Failed = append(out.Failed, Failure{Item: it.label, Reason: "todopia did not take it: " + why + "."})
			continue
		}
		out.Done = append(out.Done, it.out(muts[k].GetTrashBatchId()))
	}
	return changed(out, actionID), nil
}

// noTask refuses a task argument the workspace has no live or trashed task of.
func noTask(arg string) error {
	return fmt.Errorf("no task has the id “%s” (find_tasks and get_agenda give the ids)", clip(strings.TrimSpace(arg)))
}

// restoreFromTrash is the web's trash.restore: the batch's RESTORE (its root, which the engine restores with its
// rows) and, for a task, what reopening needs (restoreEdits). A batch nested in a list or task that is in Trash too
// is refused, as the engine would (CodeDeleted: restore the container first).
func (t *toolset) restoreFromTrash(ctx context.Context, c Caller, in RestoreIn) (ChangeOut, error) {
	summary, err := readSummary(in.Summary)
	if err != nil {
		return ChangeOut{}, err
	}
	batch, err := uuid.Parse(strings.TrimSpace(in.Batch))
	if err != nil {
		return ChangeOut{}, errNoBatch
	}
	rows, err := t.q.AssistantTrashRoots(ctx, pgUUID(c.WorkspaceID))
	if err != nil {
		return ChangeOut{}, fmt.Errorf("%s: trash: %w", toolRestore, err)
	}
	var root *q.AssistantTrashRootsRow
	roots := 0
	for i := range rows {
		if rows[i].Batch.Bytes == batch {
			root, roots = &rows[i], roots+1
		}
	}
	if roots != 1 {
		return ChangeOut{}, errNoBatch
	}
	if root.ContainerTrashed {
		return ChangeOut{}, &refusal{msg: fmt.Sprintf("“%s” was in “%s”, which is in Trash too: restore that one first (get_trash lists it).",
			clip(root.Title), clip(root.Container))}
	}
	id := uuid.UUID(root.ID.Bytes)
	muts := []*pb.Mutation{{Entity: trashKinds[root.Kind], Id: id.String(), Op: pb.Op_OP_RESTORE, TrashBatchId: batch.String()}}
	parts := []part{{item: 0}}
	if root.Kind == "task" {
		edits, whats, err := t.restoreEdits(ctx, c.WorkspaceID, id, batch)
		if err != nil {
			return ChangeOut{}, fmt.Errorf("%s: %w", toolRestore, err)
		}
		for k, e := range edits {
			m, err := editMutation(e)
			if err != nil {
				return ChangeOut{}, fmt.Errorf("%s: %w", toolRestore, err)
			}
			muts, parts = append(muts, m), append(parts, part{item: 0, what: whats[k]})
		}
	}
	if len(muts) > engine.MaxMutations {
		return ChangeOut{}, &refusal{msg: fmt.Sprintf("Bringing “%s” back makes %d changes; one call makes at most %d: restore it in todopia's Trash.",
			clip(root.Title), len(muts), engine.MaxMutations)}
	}
	if summary == "" {
		summary = countSummary("Restored", 1, root.Kind)
	}
	actionID, results, err := t.push(ctx, c, toolRestore, summary, muts)
	if err != nil {
		return ChangeOut{}, err
	}
	done, failed := failures(parts, results, []string{numbered(strings.ToUpper(root.Kind[:1])+root.Kind[1:], 0, root.Title)})
	out := ChangeOut{Summary: summary, Done: []ItemOut{}, Failed: failed}
	if done[0] {
		out.Done = append(out.Done, ItemOut{Kind: root.Kind, ID: id.String(), Name: root.Title})
	}
	return changed(out, actionID), nil
}

// restoreEdits are what the web's restoreStep adds to a task batch's RESTORE (A21): for an open root, the reopen of
// its parent's closed chain (none for a note: a note under a done task is a valid state) and, when it lands under a
// backlog parent as that will be, its batch's to-do tasks into the backlog (intoBacklog), the root first; each with
// the words of its failure.
func (t *toolset) restoreEdits(ctx context.Context, ws, rootID, batch uuid.UUID) ([]repeat.Edit, []string, error) {
	rows, err := t.q.TasksByTrashBatch(ctx, q.TasksByTrashBatchParams{WorkspaceID: pgUUID(ws), TrashBatchID: pgUUID(batch)})
	if err != nil {
		return nil, nil, fmt.Errorf("batch: %w", err)
	}
	var root *task.Task
	var rest []task.Task
	for _, r := range rows {
		tk, err := entity.TaskFromDB(r)
		if err != nil {
			return nil, nil, fmt.Errorf("batch: %w", err)
		}
		if tk.ID == rootID {
			root = &tk
		} else {
			rest = append(rest, tk)
		}
	}
	if root == nil {
		return nil, nil, fmt.Errorf("batch %s lacks its root %s", batch, rootID)
	}
	if root.Status.Closed() {
		return nil, nil, nil
	}
	under := task.StatusTodo
	var edits []repeat.Edit
	var whats []string
	if root.ParentTaskID != nil {
		crows, err := t.q.AssistantTaskChains(ctx, q.AssistantTaskChainsParams{WorkspaceID: pgUUID(ws), Ids: []pgtype.UUID{pgUUID(*root.ParentTaskID)}})
		if err != nil {
			return nil, nil, fmt.Errorf("parents: %w", err)
		}
		chain := make([]task.Task, 0, len(crows))
		for _, r := range crows {
			tk, err := entity.TaskFromDB(r.Task)
			if err != nil {
				return nil, nil, fmt.Errorf("parents: %w", err)
			}
			chain = append(chain, tk)
		}
		if len(chain) == 0 {
			return nil, nil, fmt.Errorf("the parent task %s of %s was not read", *root.ParentTaskID, rootID)
		}
		if root.Status == task.StatusNote {
			under = openUnder(chain[0].Status)
		} else {
			under, edits = reopenUpChain(chain)
			for _, e := range edits {
				whats = append(whats, "Its parent “"+clip(e.Task.Title)+"” was not reopened")
			}
		}
	}
	if under == task.StatusBacklog && root.Status != task.StatusBacklog {
		slices.SortFunc(rest, func(a, b task.Task) int { return bytes.Compare(a.ID[:], b.ID[:]) })
		for _, x := range append([]task.Task{*root}, rest...) {
			if x.Status == task.StatusTodo {
				edits = append(edits, reopenEdit(x, task.StatusBacklog))
				whats = append(whats, "“"+clip(x.Title)+"” did not go back into the backlog")
			}
		}
	}
	return edits, whats, nil
}

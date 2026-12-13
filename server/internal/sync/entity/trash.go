package entity

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/planner/trash"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

var trashKinds = map[pb.EntityKind]trash.Kind{
	pb.EntityKind_ENTITY_KIND_LIST: trash.KindList,
	pb.EntityKind_ENTITY_KIND_TASK: trash.KindTask,
	pb.EntityKind_ENTITY_KIND_TAG:  trash.KindTag,
	pb.EntityKind_ENTITY_KIND_GOAL: trash.KindGoal,
}

// PurgeSet returns the rows a PURGE with a trash batch writes (ADR 0016), in
// write order, each with its op: the batch rooted at id of kind and every row
// nested under its lists and tasks (older batches included), leaf first
// (trash.PurgeOrder), each task's and tag's task_tag links just before it (ADR
// 0007 rule 2; each link once), all OpPurge. Attachments (ADR 0022, A8): first
// the flips of surviving tasks' attachments that lose their last reference with
// the purged tasks (OpUpdate), and just before each purged task (after its
// links) its attachments, re-homed to the oldest task outside the purge that
// refers to them (OpUpdate) or purged (OpPurge). The push's clock is in ctx
// (WithNow). A goal's check-ins (OpPurge) and its linked tasks with goal_id
// cleared (OpUpdate, goals spec §4.4) go just before it. Domain rejections
// are the second value: a kind that is never trashed or a root that is not the batch's only root (CodeInvalid), an empty or foreign
// batch (CodeNotFound), a live row nested under the set (CodeHasChildren). A
// nested row or link of another workspace is corrupt data: an infrastructure
// error, as in Restore (skipped, ON DELETE CASCADE or a foreign key would act
// on it without a change).
func PurgeSet(ctx context.Context, tx pgx.Tx, ws uuid.UUID, kind pb.EntityKind, id, batch uuid.UUID) ([]Out, *planner.Error, error) {
	tk, ok := trashKinds[kind]
	if !ok {
		return nil, planner.Reject(planner.CodeInvalid, "a %s is never trashed", kind), nil
	}
	qs := q.New(tx)
	b, err := loadBatch(ctx, tx, ws, batch)
	if err != nil {
		return nil, nil, err
	}
	if b.empty() {
		return nil, planner.Reject(planner.CodeNotFound, "trash batch %s not found", batch), nil
	}

	// The candidate lists: the batch's and every descendant of its outermost lists.
	lists := make(map[uuid.UUID]list.List, len(b.lists))
	for _, l := range b.lists {
		lists[l.ID] = l
	}
	var more []uuid.UUID
	for _, l := range b.lists {
		if l.ParentID != nil {
			if _, in := lists[*l.ParentID]; in {
				continue
			}
		}
		desc, err := qs.ListDescendants(ctx, pgUUID(l.ID))
		if err != nil {
			return nil, nil, fmt.Errorf("list descendants: %w", err)
		}
		for _, d := range desc {
			if _, in := lists[goUUID(d.ID)]; !in {
				more = append(more, goUUID(d.ID))
			}
		}
	}
	if len(more) > 0 {
		rows, err := qs.ListsByIDs(ctx, pgUUIDs(more))
		if err != nil {
			return nil, nil, fmt.Errorf("lists by ids: %w", err)
		}
		for _, r := range rows {
			if goUUID(r.WorkspaceID) != ws {
				return nil, nil, fmt.Errorf("list %s of another workspace is nested under trash batch %s", goUUID(r.ID), batch)
			}
			l, err := listFromDB(r)
			if err != nil {
				return nil, nil, err
			}
			lists[goUUID(r.ID)] = l
		}
	}

	// The candidate tasks: the batch's, those of every candidate list, and every
	// subtask of those (a trashed subtask keeps its old list when its parent moves).
	tasks := make(map[uuid.UUID]task.Task, len(b.tasks))
	for _, x := range b.tasks {
		tasks[x.ID] = x
	}
	addTasks := func(rows []q.Task) error {
		for _, r := range rows {
			tid := goUUID(r.ID)
			if _, already := tasks[tid]; already {
				continue
			}
			if goUUID(r.WorkspaceID) != ws {
				return fmt.Errorf("task %s of another workspace is nested under trash batch %s", tid, batch)
			}
			t, err := TaskFromDB(r)
			if err != nil {
				return err
			}
			tasks[tid] = t
		}
		return nil
	}
	if len(lists) > 0 {
		ids := make([]uuid.UUID, 0, len(lists))
		for lid := range lists {
			ids = append(ids, lid)
		}
		// Skip tasks already loaded from this trash batch to avoid transferring
		// and decoding the whole batch a second time.
		rows, err := qs.TasksInListsOtherBatch(ctx, q.TasksInListsOtherBatchParams{ListIds: pgUUIDs(ids), Batch: pgUUID(batch)})
		if err != nil {
			return nil, nil, fmt.Errorf("tasks in lists: %w", err)
		}
		if err := addTasks(rows); err != nil {
			return nil, nil, err
		}
	}
	if len(tasks) > 0 {
		ids := make([]uuid.UUID, 0, len(tasks))
		for tid := range tasks {
			ids = append(ids, tid)
		}
		rows, err := qs.TaskSubtrees(ctx, pgUUIDs(ids))
		if err != nil {
			return nil, nil, fmt.Errorf("task subtrees: %w", err)
		}
		if err := addTasks(rows); err != nil {
			return nil, nil, err
		}
	}

	tags := make(map[uuid.UUID]Row, len(b.tags))
	goals := make(map[uuid.UUID]Row, len(b.goals))
	nodes := make([]trash.Node, 0, len(lists)+len(tasks)+len(b.tags)+len(b.goals))
	for _, l := range lists {
		nodes = append(nodes, trash.Node{Kind: trash.KindList, ID: l.ID, Parent: l.ParentID, Batch: l.TrashBatchID})
	}
	for _, x := range tasks {
		listID := x.ListID
		nodes = append(nodes, trash.Node{Kind: trash.KindTask, ID: x.ID, Parent: x.ParentTaskID, ListID: &listID, Batch: x.TrashBatchID})
	}
	for _, g := range b.tags {
		tags[g.ID] = TagRow{g}
		nodes = append(nodes, trash.Node{Kind: trash.KindTag, ID: g.ID, Batch: g.TrashBatchID})
	}
	for _, g := range b.goals {
		goals[g.ID] = GoalRow{g}
		nodes = append(nodes, trash.Node{Kind: trash.KindGoal, ID: g.ID, Batch: g.TrashBatchID})
	}
	order, pe := trash.PurgeOrder(tk, id, batch, nodes)
	if pe != nil {
		return nil, pe, nil
	}

	// The links of the purged tasks and tags, each written just before its row.
	links := map[uuid.UUID][]Row{} // task or tag id -> its links
	var taskIDs []uuid.UUID
	for _, n := range order {
		switch n.Kind {
		case trash.KindTask:
			taskIDs = append(taskIDs, n.ID)
		case trash.KindTag:
			stored, err := qs.TaskTagsByTag(ctx, pgUUID(n.ID))
			if err != nil {
				return nil, nil, fmt.Errorf("task tags by tag: %w", err)
			}
			if links[n.ID], err = linkRows(stored, ws, nil); err != nil {
				return nil, nil, err
			}
		}
	}
	if len(taskIDs) > 0 {
		stored, err := qs.TaskTagsByTasks(ctx, pgUUIDs(taskIDs))
		if err != nil {
			return nil, nil, fmt.Errorf("task tags by tasks: %w", err)
		}
		rows, err := linkRows(stored, ws, nil)
		if err != nil {
			return nil, nil, err
		}
		for _, r := range rows {
			tid := r.(TaskTagRow).TaskID
			links[tid] = append(links[tid], r)
		}
	}
	purged := make([]task.Task, len(taskIDs))
	for i, tid := range taskIDs {
		purged[i] = tasks[tid]
	}
	att, err := purgeAttachments(ctx, qs, ws, purged)
	if err != nil {
		return nil, nil, err
	}
	out := make([]Out, 0, len(order)+len(att.flips))
	out = append(out, att.flips...)
	seen := map[uuid.UUID]bool{}
	for _, n := range order {
		for _, l := range links[n.ID] {
			if !seen[l.ID()] {
				seen[l.ID()] = true
				out = append(out, Out{Row: l, Op: planner.OpPurge})
			}
		}
		switch n.Kind {
		case trash.KindList:
			out = append(out, Out{Row: ListRow{lists[n.ID]}, Op: planner.OpPurge})
		case trash.KindTask:
			out = append(out, att.byOwner[n.ID]...)
			out = append(out, Out{Row: TaskRow{Task: tasks[n.ID]}, Op: planner.OpPurge})
		case trash.KindTag:
			out = append(out, Out{Row: tags[n.ID], Op: planner.OpPurge})
		case trash.KindGoal:
			now, err := pushNow(ctx)
			if err != nil {
				return nil, nil, err
			}
			rows, err := goalPurgeRows(ctx, qs, ws, n.ID, micro(now))
			if err != nil {
				return nil, nil, err
			}
			out = append(out, rows...)
			out = append(out, Out{Row: goals[n.ID], Op: planner.OpPurge})
		}
	}
	return out, nil, nil
}

// BatchRoot is the root of a trash batch: the one row a PURGE of the batch names.
type BatchRoot struct {
	Kind pb.EntityKind
	ID   uuid.UUID
}

// BatchRoots returns the roots of a trash batch (the batch rows whose list or
// parent is not in the batch): none for an empty batch, one for a well-formed
// one, more for corrupt data that PurgeSet would refuse.
func BatchRoots(ctx context.Context, tx pgx.Tx, ws, batch uuid.UUID) ([]BatchRoot, error) {
	b, err := loadBatch(ctx, tx, ws, batch)
	if err != nil {
		return nil, err
	}
	kinds := make(map[uuid.UUID]pb.EntityKind, len(b.lists)+len(b.tasks)+len(b.tags)+len(b.goals))
	for _, l := range b.lists {
		kinds[l.ID] = pb.EntityKind_ENTITY_KIND_LIST
	}
	for _, x := range b.tasks {
		kinds[x.ID] = pb.EntityKind_ENTITY_KIND_TASK
	}
	for _, g := range b.tags {
		kinds[g.ID] = pb.EntityKind_ENTITY_KIND_TAG
	}
	for _, g := range b.goals {
		kinds[g.ID] = pb.EntityKind_ENTITY_KIND_GOAL
	}
	var out []BatchRoot
	for _, id := range b.roots() {
		out = append(out, BatchRoot{Kind: kinds[id], ID: id})
	}
	return out, nil
}

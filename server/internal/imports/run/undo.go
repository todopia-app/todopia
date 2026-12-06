package run

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/imports/plan"
	"todopia/server/internal/planner"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Undo deletes for good what run created in ws (spec §5.7, owner) and keeps the person's live
// rows, in one ApplySystemResetFn: the whole undo is planned inside the engine's transaction,
// after the workspace lock (R22), so no push commits between what it reads and what it deletes;
// all or nothing, the devices reset. First the person's own live tasks directly under the run's
// tasks move to the top level of their list, after its last top-level task. Then the Trash
// (R27): every trash batch rooted at one of the run's rows is purged, whatever else it holds,
// and so is every trashed row nested under a run row the undo deletes (ADR 0016's purge takes
// the batches nested in it); only the top-most such batches get a PURGE of their own, the
// nesting computed from each row's parent task and list. Then each live root to delete is
// trashed in a batch of its own and that batch purged (ADR 0016: a batch has one root): the
// run's lists that no longer hold anything live of the person's (a task, or a list of theirs, in
// them or a list below), the run's top-most tasks outside those lists, and the run's live tags no
// live task of the person's carries. The run is marked undone in the same transaction. A run
// whose entities are all gone is still marked undone, with zero counts. The user (who asked, for
// the API) does not change what is undone.
func (r *Runner) Undo(ctx context.Context, ws, _, run uuid.UUID) (UndoResult, error) {
	unlock, ok := r.lock(ws)
	if !ok {
		return UndoResult{}, ErrRunning
	}
	defer unlock()
	var res UndoResult
	_, err := r.Engine.ApplySystemResetFn(ctx, ws, func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error) {
		u, last, err := r.readUndo(ctx, qs, ws, run)
		if err != nil {
			return nil, err
		}
		res = u.result
		return u.mutations(last), nil
	})
	if errors.Is(err, ErrNotFound) || errors.Is(err, ErrAlreadyUndone) {
		return UndoResult{}, err
	}
	if err != nil {
		return UndoResult{}, fmt.Errorf("undo: %w", err)
	}
	return res, nil
}

// readUndo plans the undo of run with the transaction's queries and marks the run undone (rolled
// back with the transaction when its mutations fail): the plan and each move list's last
// top-level key.
func (r *Runner) readUndo(ctx context.Context, qs *q.Queries, ws, run uuid.UUID) (undo, []string, error) {
	w, rid := pgu(ws), pgu(run)
	row, err := qs.GetImportRun(ctx, q.GetImportRunParams{ID: rid, WorkspaceID: w})
	if errors.Is(err, pgx.ErrNoRows) {
		return undo{}, nil, ErrNotFound
	}
	if err != nil {
		return undo{}, nil, fmt.Errorf("get import run: %w", err)
	}
	if row.UndoneAt.Valid {
		return undo{}, nil, ErrAlreadyUndone
	}
	ents, err := qs.ImportEntitiesByRun(ctx, q.ImportEntitiesByRunParams{RunID: rid, WorkspaceID: w})
	if err != nil {
		return undo{}, nil, fmt.Errorf("run entities: %w", err)
	}
	foreign, err := qs.ImportForeignChildren(ctx, q.ImportForeignChildrenParams{WorkspaceID: w, RunID: rid})
	if err != nil {
		return undo{}, nil, fmt.Errorf("foreign children: %w", err)
	}
	lists, err := qs.LiveListsForImport(ctx, w)
	if err != nil {
		return undo{}, nil, fmt.Errorf("live lists: %w", err)
	}
	tagged, err := qs.ImportForeignTagged(ctx, q.ImportForeignTaggedParams{WorkspaceID: w, RunID: rid})
	if err != nil {
		return undo{}, nil, fmt.Errorf("foreign tagged: %w", err)
	}
	trashed, err := qs.ImportTrashedRows(ctx, q.ImportTrashedRowsParams{WorkspaceID: w, RunID: rid})
	if err != nil {
		return undo{}, nil, fmt.Errorf("trashed rows: %w", err)
	}
	u := planUndo(ents, foreign, lists, tagged, trashed)
	last := make([]string, len(u.moveLists))
	for i, l := range u.moveLists {
		if last[i], err = qs.LastTaskSortKey(ctx, q.LastTaskSortKeyParams{WorkspaceID: w, ListID: pgu(l)}); err != nil {
			return undo{}, nil, fmt.Errorf("last key: %w", err)
		}
	}
	if err := qs.MarkImportRunUndone(ctx, q.MarkImportRunUndoneParams{ID: rid, UndoneAt: pgTime(r.now())}); err != nil {
		return undo{}, nil, fmt.Errorf("mark the run undone: %w", err)
	}
	return u, last, nil
}

// undo is an undo's plan: the moves grouped by their list (moveLists, in first-seen order;
// moves[i] are the tasks moving to the top of moveLists[i], in their order), the roots to purge
// or delete and the counts.
type undo struct {
	moveLists []uuid.UUID
	moves     [][]uuid.UUID
	roots     []root
	result    UndoResult
}

// root is a root to delete: a live one (batch uuid.Nil: trashed in a fresh batch, then purged)
// or the root of a trashed batch (purged).
type root struct {
	kind  pb.EntityKind
	id    uuid.UUID
	batch uuid.UUID
}

var entityKinds = map[string]pb.EntityKind{plan.KindList: pb.EntityKind_ENTITY_KIND_LIST, plan.KindTask: pb.EntityKind_ENTITY_KIND_TASK, plan.KindTag: pb.EntityKind_ENTITY_KIND_TAG}

// planUndo decides an undo from the run's live entities, the live tasks not of the run in or
// under them (foreign), the workspace's live lists, the run's tags a live task not of the run
// carries (tagged) and the trashed rows (the workspace's tasks and lists, the run's tags).
func planUndo(ents []q.ImportEntitiesByRunRow, foreign []q.ImportForeignChildrenRow, lists []q.LiveListsForImportRow, tagged []pgtype.UUID, trashed []q.ImportTrashedRowsRow) undo {
	runTasks := map[uuid.UUID]q.ImportEntitiesByRunRow{}
	runLists := map[uuid.UUID]bool{}
	var tasks, ownLists, tags []uuid.UUID
	for _, e := range ents {
		id := goUUID(e.EntityID)
		switch e.Kind {
		case "task":
			runTasks[id] = e
			tasks = append(tasks, id)
		case "list":
			runLists[id] = true
			ownLists = append(ownLists, id)
		default:
			tags = append(tags, id)
		}
	}
	var u undo
	u.result.Tasks, u.result.Kept = len(tasks), len(foreign)

	// The moves, and the lists that hold something of the person's.
	parent := make(map[uuid.UUID]uuid.UUID, len(lists)) // a live list's parent (uuid.Nil at the top)
	var seeds []uuid.UUID
	for _, l := range lists {
		id := goUUID(l.ID)
		parent[id] = goUUID(l.ParentID)
		if !runLists[id] && l.ParentID.Valid {
			seeds = append(seeds, goUUID(l.ParentID)) // a list of the person's holds its parent
		}
	}
	group := map[uuid.UUID]int{}
	for _, f := range foreign {
		list := goUUID(f.ListID)
		seeds = append(seeds, list)
		if _, under := runTasks[goUUID(f.ParentTaskID)]; under {
			i, ok := group[list]
			if !ok {
				i = len(u.moveLists)
				group[list] = i
				u.moveLists = append(u.moveLists, list)
				u.moves = append(u.moves, nil)
			}
			u.moves[i] = append(u.moves[i], goUUID(f.ID))
		}
	}
	kept := map[uuid.UUID]bool{}
	for _, s := range seeds {
		for id := s; id != uuid.Nil && !kept[id]; id = parent[id] {
			kept[id] = true
		}
	}

	// The roots: the top-most deleted lists, the top-most tasks outside them, the tags.
	deleted := map[uuid.UUID]bool{}
	for _, id := range ownLists {
		if !kept[id] {
			deleted[id] = true
		}
	}
	for _, id := range ownLists {
		if deleted[id] && !deleted[parent[id]] {
			u.roots = append(u.roots, root{kind: pb.EntityKind_ENTITY_KIND_LIST, id: id})
		}
	}
	var taskRoots []root
	for _, id := range tasks {
		e := runTasks[id]
		if _, under := runTasks[goUUID(e.ParentID)]; !under && !deleted[goUUID(e.ListID)] {
			taskRoots = append(taskRoots, root{kind: pb.EntityKind_ENTITY_KIND_TASK, id: id})
		}
	}
	u.roots = append(append(u.trashedRoots(trashed, runTasks, deleted, parent), taskRoots...), u.roots...)
	for _, id := range tags {
		if !slices.Contains(tagged, pgu(id)) {
			u.roots = append(u.roots, root{kind: pb.EntityKind_ENTITY_KIND_TAG, id: id})
			u.result.Tags++
		}
	}
	u.result.Lists += len(deleted)
	return u
}

// trashedRoots are the top-most trash batches the undo purges (R27), each by its root: a batch
// whose only root is one of the run's rows, not nested under a row the undo deletes or purges
// (that purge takes it). It counts every trashed row that goes: the run's in Tasks / Lists /
// Tags, the person's in PurgedFromTrash. A row is nested under what it hangs on (a task on its
// parent task and its list, a list on its parent), through trashed rows and live lists, up to a
// row that goes (the run's live tasks, its deleted lists, a purged batch's root); a live task of
// the person's ends the chain (it is moved out, or never under the run).
func (u *undo) trashedRoots(rows []q.ImportTrashedRowsRow, runTasks map[uuid.UUID]q.ImportEntitiesByRunRow, deleted map[uuid.UUID]bool, listParent map[uuid.UUID]uuid.UUID) []root {
	trashed := make(map[uuid.UUID]q.ImportTrashedRowsRow, len(rows))
	rootsOf := map[uuid.UUID]int{} // roots per batch: a batch without exactly one is corrupt, PurgeSet refuses it
	for _, r := range rows {
		trashed[goUUID(r.ID)] = r
		if r.IsRoot {
			rootsOf[goUUID(r.Batch)]++
		}
	}
	batchRoot := func(r q.ImportTrashedRowsRow) bool { return r.OfRun && r.IsRoot && rootsOf[goUUID(r.Batch)] == 1 }
	parents := func(id uuid.UUID) []uuid.UUID {
		if r, ok := trashed[id]; ok {
			return []uuid.UUID{goUUID(r.ParentTaskID), goUUID(r.ContainerID)}
		}
		// A live list's parent; uuid.Nil for a live task of the person's (and for the run's, which go
		// themselves, so nothing asks what they hang on).
		return []uuid.UUID{listParent[id]}
	}
	goes := func(id uuid.UUID) bool { // deleted or purged by the undo in its own right
		_, task := runTasks[id]
		r, ok := trashed[id]
		return task || deleted[id] || ok && batchRoot(r)
	}
	memo := map[uuid.UUID]bool{}
	var nested func(id uuid.UUID) bool // id hangs, at any depth, on a row that goes
	nested = func(id uuid.UUID) bool {
		if v, ok := memo[id]; ok {
			return v // a cycle (corrupt data) counts as not nested
		}
		memo[id] = false
		for _, p := range parents(id) {
			if p != uuid.Nil && (goes(p) || nested(p)) {
				memo[id] = true
				break
			}
		}
		return memo[id]
	}
	var out []root
	for _, r := range rows {
		id := goUUID(r.ID)
		under := nested(id)
		if !under && !batchRoot(r) {
			continue
		}
		if !under {
			out = append(out, root{kind: entityKinds[r.Kind], id: id, batch: goUUID(r.Batch)})
		}
		switch {
		case !r.OfRun:
			u.result.PurgedFromTrash++
		case r.Kind == plan.KindTask:
			u.result.Tasks++
		case r.Kind == plan.KindList:
			u.result.Lists++
		default:
			u.result.Tags++
		}
	}
	return out
}

// mutations are the undo's writes given each move list's last top-level key: the moves, then a
// DELETE and a PURGE of a fresh batch per root.
func (u undo) mutations(last []string) []*pb.Mutation {
	var out []*pb.Mutation
	for i, ids := range u.moves {
		keys := planner.KeysAfter(last[i], len(ids))
		for j, id := range ids {
			out = append(out, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_UPDATE,
				Mask: &fieldmaskpb.FieldMask{Paths: []string{"parent_task_id", "sort_key"}}, Patch: &pb.Mutation_Task{Task: &pb.Task{SortKey: keys[j]}}})
		}
	}
	for _, rt := range u.roots {
		if rt.batch != uuid.Nil {
			out = append(out, &pb.Mutation{Entity: rt.kind, Id: rt.id.String(), Op: pb.Op_OP_PURGE, TrashBatchId: rt.batch.String()})
			continue
		}
		batch := newID().String()
		out = append(out,
			&pb.Mutation{Entity: rt.kind, Id: rt.id.String(), Op: pb.Op_OP_DELETE, TrashBatchId: batch},
			&pb.Mutation{Entity: rt.kind, Id: rt.id.String(), Op: pb.Op_OP_PURGE, TrashBatchId: batch})
	}
	return out
}

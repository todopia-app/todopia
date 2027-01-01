package entity

import (
	"context"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/attachment"
	"todopia/server/internal/planner/cover"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// TaskRow is the row type of the task entity.
type TaskRow struct {
	task.Task
	listFactsKnown bool
	listLive       bool
	listSameWS     bool
	// createdSupplied and completedSupplied record that the create's mask named created_at /
	// completed_at (the source's history, ADR 0037). Only the system actor may; Validate checks
	// it. They are never persisted and do not survive Validate.
	createdSupplied, completedSupplied bool
}

// ID implements Row.
func (r TaskRow) ID() uuid.UUID { return r.Task.ID }

// Kind implements Row.
func (TaskRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_TASK }

// TaskCodec is the Entity of kind task.
type TaskCodec struct{}

var taskMask = maskRules{
	allowed: set("list_id", "parent_task_id", "title", "description_md", "status", "priority", "sort_key",
		"schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz", "rrule", "repeat_mode", "exdates", "header_sort_key", "reminders", "cover", "goal_id", "goal_sort_key", "pinned"),
	// created_at and completed_at are create-only: only the system actor may supply them, on a create
	// (an import keeps the source's history, ADR 0037); Validate refuses a client's.
	createOnly: set("created_at", "completed_at"),
	owned:      set("id", "workspace_id", "updated_at", "deleted_at", "trash_batch_id"),
}

// Kind implements Entity.
func (TaskCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_TASK }

func pgDatep(d *task.Date) pgtype.Date {
	if d == nil {
		return pgtype.Date{}
	}
	return pgtype.Date{Time: time.Date(d.Year, d.Month, d.Day, 0, 0, 0, 0, time.UTC), Valid: true}
}

func pgTextp(s string) pgtype.Text { return pgtype.Text{String: s, Valid: s != ""} }

// pgDates encodes exdates; never nil (the column is NOT NULL, default '{}').
func pgDates(ds []task.Date) []pgtype.Date {
	out := make([]pgtype.Date, len(ds))
	for i := range ds {
		out[i] = pgDatep(&ds[i])
	}
	return out
}

func goDates(ds []pgtype.Date) []task.Date {
	if len(ds) == 0 {
		return nil
	}
	out := make([]task.Date, 0, len(ds))
	for _, d := range ds {
		if p := goDatep(d); p != nil {
			out = append(out, *p)
		}
	}
	return out
}

// repeatModeDB is the stored mode; an empty one is due (planner/task.Normalize writes it).
func repeatModeDB(m task.RepeatMode) string {
	if m == "" {
		return string(task.RepeatDue)
	}
	return string(m)
}

func asTask(r Row) (*task.Task, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case TaskRow:
		t := v.Task
		return &t, nil
	default:
		return nil, wrongRow("task", r)
	}
}

// TaskFromDB converts a stored row; a reminders column that is not a list of
// stored reminders, or a stored cover that does not decode, is an infrastructure
// error (only the codec writes them). Exported for notify (the reminder queue and
// loop read task rows).
func TaskFromDB(r q.Task) (task.Task, error) {
	rs, err := remindersFromJSON(r.Reminders)
	if err != nil {
		return task.Task{}, fmt.Errorf("task %s: %w", goUUID(r.ID), err)
	}
	cover, err := coverFromJSON(r.Cover)
	if err != nil {
		return task.Task{}, fmt.Errorf("task %s: %w", goUUID(r.ID), err)
	}
	return task.Task{
		ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), ListID: goUUID(r.ListID),
		ParentTaskID: goUUIDp(r.ParentTaskID), Title: r.Title, DescriptionMD: r.DescriptionMd,
		Status: task.Status(r.Status), Priority: int(r.Priority), SortKey: r.SortKey,
		CompletedAt: goTSp(r.CompletedAt), ScheduleKind: task.ScheduleKind(r.ScheduleKind),
		StartDate: goDatep(r.StartDate), EndDate: goDatep(r.EndDate),
		StartAt: goTSp(r.StartAt), EndAt: goTSp(r.EndAt), TZ: r.Tz.String,
		RRule: r.Rrule, RepeatMode: task.RepeatMode(r.RepeatMode), Exdates: goDates(r.Exdates), HeaderSortKey: r.HeaderSortKey, Reminders: rs,
		Cover: cover, GoalID: goUUIDp(r.GoalID), GoalSortKey: r.GoalSortKey, Pinned: r.Pinned,
		CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt),
		DeletedAt: goTSp(r.DeletedAt), TrashBatchID: goUUIDp(r.TrashBatchID),
	}, nil
}

// Load implements Entity.
func (TaskCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetTaskWithList(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load task: %w", err)
	}
	if goUUID(r.Task.WorkspaceID) != ws {
		return nil, false, nil
	}
	t, err := TaskFromDB(r.Task)
	if err != nil {
		return nil, false, err
	}
	return TaskRow{
		Task:           t,
		listFactsKnown: true,
		listLive:       !r.ListDeletedAt.Valid,
		listSameWS:     goUUID(r.ListWorkspaceID) == ws,
	}, true, nil
}

// Merge implements Entity.
func (TaskCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	t := task.Task{ID: id, WorkspaceID: ws}
	if !create {
		c, err := asTask(cur)
		if err != nil {
			return nil, err
		}
		t = *c
	}
	if e := taskMask.check("task", mask, create); e != nil {
		return nil, e
	}
	p, e := patchAs[*pb.Task]("task", patch, mask)
	if e != nil {
		return nil, e
	}
	bad := func(path string, err error) error {
		if err == nil {
			return planner.Reject(planner.CodeInvalid, "task field %q has an invalid value", path)
		}
		return planner.Reject(planner.CodeInvalid, "task field %q: %v", path, err)
	}
	var createdSupplied, completedSupplied bool
	for _, path := range mask {
		var err error
		switch path {
		case "created_at":
			if t.CreatedAt, err = tsOrZero(path, p.GetCreatedAt()); err != nil {
				return nil, bad(path, err)
			}
			createdSupplied = true
		case "completed_at":
			if t.CompletedAt, err = goTSpb(path, p.GetCompletedAt()); err != nil {
				return nil, bad(path, err)
			}
			completedSupplied = true
		case "list_id":
			if p.GetListId() == "" {
				return nil, planner.Reject(planner.CodeInvalid, "task field %q must not be empty", path)
			}
			if t.ListID, err = parseUUID(path, p.GetListId()); err != nil {
				return nil, bad(path, err)
			}
		case "parent_task_id":
			if t.ParentTaskID, err = parseUUIDp(path, p.GetParentTaskId()); err != nil {
				return nil, bad(path, err)
			}
		case "title":
			t.Title = p.GetTitle()
		case "description_md":
			t.DescriptionMD = p.GetDescriptionMd()
		case "status":
			s, ok := taskStatusFromPB(p.GetStatus())
			if !ok {
				return nil, bad(path, nil)
			}
			t.Status = s
		case "priority":
			if p.GetPriority() > 3 {
				return nil, planner.Reject(planner.CodeInvalid, "task field %q must be 0-3", path)
			}
			t.Priority = int(p.GetPriority())
		case "sort_key":
			t.SortKey = p.GetSortKey()
		case "header_sort_key":
			t.HeaderSortKey = p.GetHeaderSortKey()
		case "goal_sort_key":
			t.GoalSortKey = p.GetGoalSortKey()
		case "pinned":
			t.Pinned = p.GetPinned()
		case "schedule_kind":
			k, ok := scheduleKindFromPB(p.GetScheduleKind())
			if !ok {
				return nil, bad(path, nil)
			}
			t.ScheduleKind = k
		case "start_date":
			if t.StartDate, err = parseDatep(p.GetStartDate()); err != nil {
				return nil, bad(path, err)
			}
		case "end_date":
			if t.EndDate, err = parseDatep(p.GetEndDate()); err != nil {
				return nil, bad(path, err)
			}
		case "start_at":
			if t.StartAt, err = goTSpb(path, p.GetStartAt()); err != nil {
				return nil, bad(path, err)
			}
		case "end_at":
			if t.EndAt, err = goTSpb(path, p.GetEndAt()); err != nil {
				return nil, bad(path, err)
			}
		case "tz":
			t.TZ = p.GetTz()
		case "rrule":
			t.RRule = p.GetRrule()
		case "repeat_mode":
			m, ok := repeatModeFromPB(p.GetRepeatMode())
			if !ok {
				return nil, bad(path, nil)
			}
			t.RepeatMode = m
		case "exdates":
			if t.Exdates, err = parseDates(p.GetExdates()); err != nil {
				return nil, bad(path, err)
			}
		case "reminders":
			var e *planner.Error
			if t.Reminders, e = remindersFromPB(path, p.GetReminders()); e != nil {
				return nil, e
			}
		case "cover": // replaced as a whole; no cover in the patch clears it (A12)
			if t.Cover, err = coverFromPB(p.GetCover()); err != nil {
				return nil, bad(path, err)
			}
		case "goal_id": // "" unlinks
			if t.GoalID, err = parseUUIDp(path, p.GetGoalId()); err != nil {
				return nil, bad(path, err)
			}
		}
	}
	return TaskRow{Task: t, createdSupplied: createdSupplied, completedSupplied: completedSupplied}, nil
}

// SetTrash implements Entity.
func (TaskCodec) SetTrash(r Row, deletedAt *time.Time, batch *uuid.UUID, now time.Time) (Row, error) {
	t, err := asTask(r)
	if err != nil || t == nil {
		return nil, errors.Join(err, errors.New("entity: SetTrash needs a task row"))
	}
	if deletedAt != nil {
		d := micro(*deletedAt)
		deletedAt = &d
	}
	t.DeletedAt, t.TrashBatchID, t.UpdatedAt = deletedAt, batch, micro(now)
	return TaskRow{Task: *t}, nil
}

// Validate implements Entity.
func (TaskCodec) Validate(ctx context.Context, tx pgx.Tx, ws uuid.UUID, prev, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asTask(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs a task row"))
	}
	p, err := asTask(prev)
	if err != nil {
		return nil, err
	}
	qs := q.New(tx)
	f := task.Facts{Prev: p}
	var createdSupplied, completedSupplied bool
	if r, ok := next.(TaskRow); ok {
		createdSupplied, completedSupplied = r.createdSupplied, r.completedSupplied
	}
	switch op {
	case planner.OpCreate, planner.OpUpdate:
		if op == planner.OpUpdate && (p == nil || p.DeletedAt != nil) {
			break
		}
		now = micro(now)
		n.UpdatedAt = now
		if op == planner.OpCreate {
			if (createdSupplied || completedSupplied) && !IsSystem(ctx) {
				return nil, planner.Reject(planner.CodeInvalid, "task fields \"created_at\" and \"completed_at\" are server-owned and cannot be set")
			}
			supplied := n.CreatedAt
			n.CreatedAt = now
			if createdSupplied && !supplied.IsZero() {
				n.CreatedAt = micro(supplied) // the system's create keeps the source's history
			}
			if completedSupplied {
				f.ClosedAt = n.CompletedAt
			}
			n.DeletedAt, n.TrashBatchID, n.CompletedAt = nil, nil, nil
			if p == nil && n.ParentTaskID == nil {
				// Pipeline the id uniqueness check and list lookup in one round-trip
				// (Normalize never changes ListID when ParentTaskID is nil).
				task.Normalize(n, p, f, now)
				var (
					idErr, listErr, goalErr error
					lr                      q.List
					gr                      q.Goal
				)
				fns := []func(*q.Queries) error{
					func(bqs *q.Queries) error {
						_, idErr = bqs.GetTask(ctx, pgUUID(n.ID))
						return nil
					},
					func(bqs *q.Queries) error {
						lr, listErr = bqs.GetList(ctx, pgUUID(n.ListID))
						return nil
					},
				}
				if task.GoalChanged(p, n) {
					fns = append(fns, func(bqs *q.Queries) error {
						gr, goalErr = bqs.GetGoal(ctx, pgUUID(*n.GoalID))
						return nil
					})
				}
				err := db.RunBatch(ctx, tx, fns...)
				if err != nil {
					return nil, fmt.Errorf("validate task create: %w", err)
				}
				if idErr == nil {
					return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.ID)
				}
				if !errors.Is(idErr, pgx.ErrNoRows) {
					return nil, fmt.Errorf("check task id: %w", idErr)
				}
				switch {
				case listErr == nil:
					f.ListFound = true
					f.ListLive = !lr.DeletedAt.Valid
					f.ListSameWS = goUUID(lr.WorkspaceID) == ws
				case !errors.Is(listErr, pgx.ErrNoRows):
					return nil, fmt.Errorf("load task list: %w", listErr)
				}
				if task.GoalChanged(p, n) {
					if err := goalFacts(gr, goalErr, ws, &f); err != nil {
						return nil, err
					}
					task.NormalizeGoal(n, f)
				}
				break
			}
			if p == nil {
				if _, err := qs.GetTask(ctx, pgUUID(n.ID)); err == nil {
					return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.ID)
				} else if !errors.Is(err, pgx.ErrNoRows) {
					return nil, fmt.Errorf("check task id: %w", err)
				}
			}
		}
		if n.ParentTaskID != nil {
			moved := p != nil && !sameID(p.ParentTaskID, n.ParentTaskID)
			if err := loadTaskParentFacts(ctx, qs, ws, n, moved, &f); err != nil {
				return nil, err
			}
		}
		task.Normalize(n, p, f, now)
		if prevRow, ok := prev.(TaskRow); ok && prevRow.listFactsKnown && n.ListID == prevRow.ListID {
			f.ListFound = true
			f.ListLive = prevRow.listLive
			f.ListSameWS = prevRow.listSameWS
		} else {
			lr, err := qs.GetList(ctx, pgUUID(n.ListID))
			switch {
			case err == nil:
				f.ListFound = true
				f.ListLive = !lr.DeletedAt.Valid
				f.ListSameWS = goUUID(lr.WorkspaceID) == ws
			case !errors.Is(err, pgx.ErrNoRows):
				return nil, fmt.Errorf("load task list: %w", err)
			}
		}
		if task.GoalChanged(p, n) { // goals spec §4.3: an unchanged link is never re-checked
			gr, goalErr := qs.GetGoal(ctx, pgUUID(*n.GoalID))
			if err := goalFacts(gr, goalErr, ws, &f); err != nil {
				return nil, err
			}
			task.NormalizeGoal(n, f)
		}
	case planner.OpPurge:
		c, err := qs.CountTaskChildren(ctx, pgUUID(n.ID))
		if err != nil {
			return nil, fmt.Errorf("count task children: %w", err)
		}
		f.HasChildren = c > 0
	}
	live := op == planner.OpCreate || (op == planner.OpUpdate && p != nil && p.DeletedAt == nil)
	if live && task.GoalChanged(p, n) && !f.GoalChecked {
		return nil, fmt.Errorf("entity: task %s links goal %s whose facts were not loaded", n.ID, *n.GoalID)
	}
	if e := task.Validate(*n, op, f); e != nil {
		return nil, e
	}
	if op == planner.OpDelete {
		if rej, err := checkDeleteBatch(ctx, tx, ws, n.TrashBatchID); err != nil {
			return nil, err
		} else if rej != nil {
			return nil, rej
		}
	}
	return TaskRow{Task: *n}, nil
}

// goalFacts fills the facts of a task's goal from its lookup (GetGoal's row and error); the caller then runs
// task.NormalizeGoal (a create drops a goal that does not exist, Ruling R7).
func goalFacts(gr q.Goal, err error, ws uuid.UUID, f *task.Facts) error {
	f.GoalChecked = true
	f.GoalFound, f.GoalLive, f.GoalSameWS, err = goalLookup(gr, err, ws)
	if err != nil {
		return fmt.Errorf("load task goal: %w", err)
	}
	return nil
}

// goalLookup reads a linked goal's facts from GetGoal's row and error (a task's and a list's link, ADR 0076): not
// found is no error.
func goalLookup(gr q.Goal, err error, ws uuid.UUID) (found, live, sameWS bool, _ error) {
	switch {
	case err == nil:
		return true, !gr.DeletedAt.Valid, goUUID(gr.WorkspaceID) == ws, nil
	case errors.Is(err, pgx.ErrNoRows):
		return false, false, false, nil
	}
	return false, false, false, err
}

func loadTaskParentFacts(ctx context.Context, qs *q.Queries, ws uuid.UUID, n *task.Task, moved bool, f *task.Facts) error {
	pr, err := qs.GetTask(ctx, pgUUID(*n.ParentTaskID))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("load parent task: %w", err)
	}
	f.ParentFound = true
	f.ParentLive = !pr.DeletedAt.Valid
	f.ParentSameWS = goUUID(pr.WorkspaceID) == ws
	f.ParentListID = goUUID(pr.ListID)
	anc, err := qs.TaskAncestors(ctx, pr.ID)
	if err != nil {
		return fmt.Errorf("task ancestors: %w", err)
	}
	seen := map[uuid.UUID]bool{*n.ParentTaskID: true}
	f.AncestorIDs = []uuid.UUID{*n.ParentTaskID}
	for _, a := range anc {
		if goUUID(a.WorkspaceID) != ws {
			f.ParentSameWS = false
		}
		if id := goUUID(a.ID); !seen[id] {
			seen[id] = true
			f.AncestorIDs = append(f.AncestorIDs, id)
		}
	}
	if moved {
		desc, err := taskSubtree(ctx, qs, n.ID)
		if err != nil {
			return err
		}
		_, f.SubtreeHeight = liveSubtree(n.ID, desc)
	}
	return nil
}

func taskSubtree(ctx context.Context, qs *q.Queries, id uuid.UUID) ([]treeNode, error) {
	desc, err := qs.TaskDescendants(ctx, pgUUID(id))
	if err != nil {
		return nil, fmt.Errorf("task descendants: %w", err)
	}
	nodes := make([]treeNode, len(desc))
	for i, d := range desc {
		nodes[i] = treeNode{ID: goUUID(d.ID), Parent: goUUIDp(d.ParentTaskID), Live: !d.DeletedAt.Valid}
	}
	return nodes, nil
}

// MayCascade implements CascadeChecker.
func (TaskCodec) MayCascade(prev, next Row, op planner.Op) bool {
	if op == planner.OpPurge || op == planner.OpDelete {
		return true
	}
	n, err := asTask(next)
	if err != nil || n == nil {
		return true
	}
	p, err := asTask(prev)
	if err != nil {
		return true
	}
	if op == planner.OpCreate {
		return attachment.MayRefer(n.DescriptionMD)
	}
	if op == planner.OpUpdate {
		if task.ListMoved(p, n) {
			return true
		}
		if p != nil && p.DescriptionMD == n.DescriptionMD {
			return false
		}
		before := ""
		if p != nil {
			before = p.DescriptionMD
		}
		return attachment.MayRefer(before) || attachment.MayRefer(n.DescriptionMD)
	}
	return false
}

// Cascade implements Entity. DELETE trashes the live descendant subtasks
// (OpDelete), a list move moves them (OpUpdate), PURGE hard-deletes the task's
// links (ADR 0007) and purges or re-homes its attachments (ADR 0022, before the
// row: attachment.task_id is ON DELETE RESTRICT). A CREATE, and an UPDATE that
// changes the description, keeps attachment_ref and returns the reference flips
// (A3).
func (TaskCodec) Cascade(ctx context.Context, tx pgx.Tx, ws uuid.UUID, prev, next Row, op planner.Op) ([]Out, error) {
	n, err := asTask(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Cascade needs a task row"))
	}
	p, err := asTask(prev)
	if err != nil {
		return nil, err
	}
	qs := q.New(tx)
	if op == planner.OpPurge {
		links, err := qs.TaskTagsByTask(ctx, pgUUID(n.ID))
		if err != nil {
			return nil, fmt.Errorf("task tags by task: %w", err)
		}
		rows, err := linkRows(links, ws, nil)
		if err != nil {
			return nil, err
		}
		att, err := purgeAttachments(ctx, qs, ws, []task.Task{*n})
		if err != nil {
			return nil, err
		}
		out := append(outs(rows, planner.OpPurge), att.flips...)
		return append(out, att.byOwner[n.ID]...), nil
	}
	var out []Out
	del := op == planner.OpDelete
	move := op == planner.OpUpdate && task.ListMoved(p, n)
	if del || move {
		if out, err = taskSubtreeCascade(ctx, qs, ws, n, op); err != nil {
			return nil, err
		}
	}
	if op == planner.OpCreate || op == planner.OpUpdate {
		flips, err := referenceDiff(ctx, qs, ws, p, n)
		if err != nil {
			return nil, err
		}
		out = append(out, flips...)
	}
	return out, nil
}

// taskSubtreeCascade trashes (DELETE) or moves to n's list (UPDATE) n's live descendants.
func taskSubtreeCascade(ctx context.Context, qs *q.Queries, ws uuid.UUID, n *task.Task, op planner.Op) ([]Out, error) {
	del := op == planner.OpDelete
	if del && n.DeletedAt == nil {
		return nil, errors.New("entity: task delete cascade needs a trashed task row")
	}
	nodes, err := taskSubtree(ctx, qs, n.ID)
	if err != nil {
		return nil, err
	}
	ids, _ := liveSubtree(n.ID, nodes)
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := qs.TasksByIDs(ctx, pgUUIDs(ids))
	if err != nil {
		return nil, fmt.Errorf("tasks by ids: %w", err)
	}
	byID := make(map[uuid.UUID]q.Task, len(rows))
	for _, r := range rows {
		byID[goUUID(r.ID)] = r
	}
	var out []Out
	for _, id := range ids {
		r, ok := byID[id]
		if !ok || goUUID(r.WorkspaceID) != ws || r.DeletedAt.Valid {
			continue
		}
		t, err := TaskFromDB(r)
		if err != nil {
			return nil, err
		}
		if del {
			t.DeletedAt, t.TrashBatchID = n.DeletedAt, n.TrashBatchID
		} else {
			if t.ListID == n.ListID {
				continue
			}
			t.ListID = n.ListID
		}
		t.UpdatedAt = n.UpdatedAt
		out = append(out, Out{Row: TaskRow{Task: t}, Op: op})
	}
	return out, nil
}

// Write implements Entity.
func (c TaskCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter.
func (TaskCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error {
	t, err := asTask(r)
	if err != nil || t == nil {
		return errors.Join(err, errors.New("entity: Write needs a task row"))
	}
	if op == planner.OpPurge {
		if err := qs.DeleteTaskHard(ctx, pgUUID(t.ID)); err != nil {
			return fmt.Errorf("purge task: %w", err)
		}
		return nil
	}
	if t.CreatedAt.IsZero() || t.UpdatedAt.IsZero() {
		return errors.New("entity: task row has no created_at/updated_at")
	}
	rs, err := remindersJSON(t.Reminders)
	if err != nil {
		return err
	}
	cover, err := coverJSON(t.Cover)
	if err != nil {
		return err
	}
	if !existed {
		err = qs.InsertTask(ctx, q.InsertTaskParams{
			ID: pgUUID(t.ID), WorkspaceID: pgUUID(t.WorkspaceID), ListID: pgUUID(t.ListID),
			ParentTaskID: pgUUIDp(t.ParentTaskID), Title: t.Title, DescriptionMd: t.DescriptionMD,
			Status: string(t.Status), Priority: int16(t.Priority), SortKey: t.SortKey,
			CompletedAt: pgTSp(t.CompletedAt), ScheduleKind: string(t.ScheduleKind),
			StartDate: pgDatep(t.StartDate), EndDate: pgDatep(t.EndDate),
			StartAt: pgTSp(t.StartAt), EndAt: pgTSp(t.EndAt), Tz: pgTextp(t.TZ),
			CreatedAt: pgTS(t.CreatedAt), UpdatedAt: pgTS(t.UpdatedAt),
			Rrule: t.RRule, RepeatMode: repeatModeDB(t.RepeatMode), Exdates: pgDates(t.Exdates), HeaderSortKey: t.HeaderSortKey, Reminders: rs,
			Cover: cover, GoalID: pgUUIDp(t.GoalID), GoalSortKey: t.GoalSortKey, Pinned: t.Pinned,
		})
	} else {
		err = qs.UpdateTask(ctx, q.UpdateTaskParams{
			ID: pgUUID(t.ID), ListID: pgUUID(t.ListID), ParentTaskID: pgUUIDp(t.ParentTaskID),
			Title: t.Title, DescriptionMd: t.DescriptionMD, Status: string(t.Status),
			Priority: int16(t.Priority), SortKey: t.SortKey, CompletedAt: pgTSp(t.CompletedAt),
			ScheduleKind: string(t.ScheduleKind), StartDate: pgDatep(t.StartDate), EndDate: pgDatep(t.EndDate),
			StartAt: pgTSp(t.StartAt), EndAt: pgTSp(t.EndAt), Tz: pgTextp(t.TZ),
			UpdatedAt: pgTS(t.UpdatedAt), DeletedAt: pgTSp(t.DeletedAt), TrashBatchID: pgUUIDp(t.TrashBatchID),
			Rrule: t.RRule, RepeatMode: repeatModeDB(t.RepeatMode), Exdates: pgDates(t.Exdates), HeaderSortKey: t.HeaderSortKey, Reminders: rs,
			Cover: cover, GoalID: pgUUIDp(t.GoalID), GoalSortKey: t.GoalSortKey, Pinned: t.Pinned,
		})
	}
	if err != nil {
		return fmt.Errorf("write task: %w", err)
	}
	return nil
}

// Encode implements Entity.
func (TaskCodec) Encode(r Row) ([]byte, error) {
	t, err := asTask(r)
	if err != nil || t == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a task row"))
	}
	m, err := ToPBTask(*t)
	if err != nil {
		return nil, err
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(m)
}

// EncodeChange implements ChangeEncoder.
func (TaskCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	t, err := asTask(r)
	if err != nil || t == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a task row"))
	}
	m, err := ToPBTask(*t)
	if err != nil {
		return nil, err
	}
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_Task{Task: m}
	return b, nil
}

// Restore implements Entity.
func (TaskCodec) Restore(ctx context.Context, tx pgx.Tx, ws, id, batch uuid.UUID, now time.Time) ([]Row, *planner.Error, error) {
	qs := q.New(tx)
	b, err := loadBatch(ctx, tx, ws, batch)
	if err != nil {
		return nil, nil, err
	}
	if b.empty() {
		return nil, planner.Reject(planner.CodeNotFound, "trash batch %s not found", batch), nil
	}
	inBatch := make(map[uuid.UUID]bool, len(b.tasks))
	var root task.Task
	for _, x := range b.tasks {
		inBatch[x.ID] = true
		if x.ID == id {
			root = x
		}
	}
	if !inBatch[id] {
		return nil, planner.Reject(planner.CodeInvalid, "task %s is not part of trash batch %s", id, batch), nil
	}
	// A batch holding a list (or a tag) has another root: restore it through that row.
	if roots := b.roots(); len(roots) != 1 || roots[0] != id {
		return nil, planner.Reject(planner.CodeInvalid, "task %s is not the only root of trash batch %s", id, batch), nil
	}
	now = micro(now)
	restored, e, err := restoreTasks(ctx, qs, b.tasks, now)
	if e != nil || err != nil {
		return nil, e, err
	}
	// The root's final list (its parent's, for a subtask) must be live.
	rootList := root.ListID
	for _, x := range restored {
		if x.ID == id {
			rootList = x.ListID
		}
	}
	lr, err := qs.GetList(ctx, pgUUID(rootList))
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return nil, planner.Reject(planner.CodeNotFound, "list %s not found", rootList), nil
	case err != nil:
		return nil, nil, fmt.Errorf("load task list: %w", err)
	case lr.DeletedAt.Valid:
		return nil, planner.Reject(planner.CodeDeleted, "list %s is in the trash; restore it first", rootList), nil
	}
	// Depth of the restored subtree under the root's current ancestors.
	var anc []uuid.UUID
	if root.ParentTaskID != nil {
		if anc, err = taskAncestorChain(ctx, qs, *root.ParentTaskID); err != nil {
			return nil, nil, err
		}
	}
	nodes, err := taskSubtree(ctx, qs, id)
	if err != nil {
		return nil, nil, err
	}
	for i := range nodes {
		nodes[i].Live = nodes[i].Live || inBatch[nodes[i].ID]
	}
	_, height := liveSubtree(id, nodes)
	if e := planner.CheckAncestry(id, anc, height); e != nil {
		return nil, e, nil
	}
	out := make([]Row, len(restored))
	for i, x := range restored {
		out[i] = TaskRow{Task: x}
	}
	links, err := taskLinks(ctx, qs, ws, restored, now)
	if err != nil {
		return nil, nil, err
	}
	return append(out, links...), nil, nil
}

// restoreTasks clears the trash fields of a batch's tasks (updated_at = now),
// orders them parent first and normalizes every subtask to its parent's
// (post-restore) list. A parent outside the batch must be live, else CodeDeleted.
func restoreTasks(ctx context.Context, qs *q.Queries, tasks []task.Task, now time.Time) ([]task.Task, *planner.Error, error) {
	ordered := parentFirst(tasks, func(x task.Task) uuid.UUID { return x.ID }, func(x task.Task) *uuid.UUID { return x.ParentTaskID })
	listOf := make(map[uuid.UUID]uuid.UUID, len(ordered))
	for i := range ordered {
		x := &ordered[i]
		if x.ParentTaskID != nil {
			pl, ok := listOf[*x.ParentTaskID]
			if !ok {
				pr, err := qs.GetTask(ctx, pgUUID(*x.ParentTaskID))
				if errors.Is(err, pgx.ErrNoRows) {
					return nil, planner.Reject(planner.CodeNotFound, "parent task %s not found", *x.ParentTaskID), nil
				}
				if err != nil {
					return nil, nil, fmt.Errorf("load parent task: %w", err)
				}
				if pr.DeletedAt.Valid {
					return nil, planner.Reject(planner.CodeDeleted, "parent task %s is in the trash; restore it first", *x.ParentTaskID), nil
				}
				pl = goUUID(pr.ListID)
			}
			x.ListID = pl
		}
		listOf[x.ID] = x.ListID
		x.DeletedAt, x.TrashBatchID, x.UpdatedAt = nil, nil, now
	}
	return ordered, nil, nil
}

func taskAncestorChain(ctx context.Context, qs *q.Queries, parent uuid.UUID) ([]uuid.UUID, error) {
	anc, err := qs.TaskAncestors(ctx, pgUUID(parent))
	if err != nil {
		return nil, fmt.Errorf("task ancestors: %w", err)
	}
	seen := map[uuid.UUID]bool{parent: true}
	out := []uuid.UUID{parent}
	for _, a := range anc {
		if id := goUUID(a.ID); !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out, nil
}

func parseDatep(s string) (*task.Date, error) {
	if s == "" {
		return nil, nil
	}
	d, err := task.ParseDate(s)
	if err != nil {
		return nil, err
	}
	return &d, nil
}

// parseDates parses exdates (each YYYY-MM-DD); an empty list is nil.
func parseDates(ss []string) ([]task.Date, error) {
	if len(ss) == 0 {
		return nil, nil
	}
	out := make([]task.Date, len(ss))
	for i, s := range ss {
		d, err := task.ParseDate(s)
		if err != nil {
			return nil, err
		}
		out[i] = d
	}
	return out, nil
}

func dateStrings(ds []task.Date) []string {
	if len(ds) == 0 {
		return nil
	}
	out := make([]string, len(ds))
	for i, d := range ds {
		out[i] = d.String()
	}
	return out
}

// repeatModeFromPB reads UNSPECIFIED as due (proto3's zero is the default): a row a client
// created before the server's echo, or cached before M5b, carries no mode, and an undo
// masking it must not be refused.
func repeatModeFromPB(m pb.RepeatMode) (task.RepeatMode, bool) {
	switch m {
	case pb.RepeatMode_REPEAT_MODE_UNSPECIFIED, pb.RepeatMode_REPEAT_MODE_DUE:
		return task.RepeatDue, true
	case pb.RepeatMode_REPEAT_MODE_COMPLETION:
		return task.RepeatCompletion, true
	}
	return "", false
}

func repeatModeToPB(m task.RepeatMode) pb.RepeatMode {
	if m == task.RepeatCompletion {
		return pb.RepeatMode_REPEAT_MODE_COMPLETION
	}
	return pb.RepeatMode_REPEAT_MODE_DUE
}

// coverFromPB converts a protocol cover (a task's or a list's); nil is none, NONE is a task's explicit "no cover". The planner validates the values; this only
// refuses what the domain cannot hold (an unknown source, a focus that does not fit in a uint8,
// which would otherwise wrap into the valid range).
func coverFromPB(m *pb.TaskCover) (*cover.Cover, error) {
	if m == nil {
		return nil, nil
	}
	switch m.GetSource() {
	case pb.CoverSource_COVER_SOURCE_UNSPECIFIED, pb.CoverSource_COVER_SOURCE_UNSPLASH, pb.CoverSource_COVER_SOURCE_UPLOAD, pb.CoverSource_COVER_SOURCE_NONE:
	default:
		return nil, fmt.Errorf("source: unknown value %d", m.GetSource())
	}
	if m.GetFocusX() > math.MaxUint8 || m.GetFocusY() > math.MaxUint8 {
		return nil, errors.New("focus must be 0-100")
	}
	return &cover.Cover{
		Source: cover.Source(m.GetSource()), Ref: m.GetRef(), Color: m.GetColor(),
		FocusX: uint8(m.GetFocusX()), FocusY: uint8(m.GetFocusY()),
		PhotoID: m.GetPhotoId(), AuthorName: m.GetAuthorName(), AuthorUsername: m.GetAuthorUsername(),
	}, nil
}

func coverToPB(c *cover.Cover) *pb.TaskCover {
	if c == nil {
		return nil
	}
	return &pb.TaskCover{
		Source: pb.CoverSource(c.Source), Ref: c.Ref, Color: c.Color,
		FocusX: uint32(c.FocusX), FocusY: uint32(c.FocusY),
		PhotoId: c.PhotoID, AuthorName: c.AuthorName, AuthorUsername: c.AuthorUsername,
	}
}

// coverJSON is the stored form of a cover (spec task cover B11): protojson of the validated
// message with the proto field names, unpopulated fields omitted, re-encoded from the domain
// value (never the client's bytes); nil (SQL NULL) for none.
func coverJSON(c *cover.Cover) ([]byte, error) {
	if c == nil {
		return nil, nil
	}
	b, err := protojson.MarshalOptions{UseProtoNames: true}.Marshal(coverToPB(c))
	if err != nil {
		return nil, fmt.Errorf("encode cover: %w", err)
	}
	return b, nil
}

// coverFromJSON decodes the stored cover; an unknown field is an error (DiscardUnknown off).
func coverFromJSON(b []byte) (*cover.Cover, error) {
	if b == nil {
		return nil, nil
	}
	var m pb.TaskCover
	if err := (protojson.UnmarshalOptions{DiscardUnknown: false}).Unmarshal(b, &m); err != nil {
		return nil, fmt.Errorf("decode cover: %w", err)
	}
	return coverFromPB(&m)
}

func taskStatusFromPB(s pb.TaskStatus) (task.Status, bool) {
	switch s {
	case pb.TaskStatus_TASK_STATUS_BACKLOG:
		return task.StatusBacklog, true
	case pb.TaskStatus_TASK_STATUS_TODO:
		return task.StatusTodo, true
	case pb.TaskStatus_TASK_STATUS_DONE:
		return task.StatusDone, true
	case pb.TaskStatus_TASK_STATUS_NOTE:
		return task.StatusNote, true
	case pb.TaskStatus_TASK_STATUS_WONT_DO:
		return task.StatusWontDo, true
	}
	return "", false
}

func taskStatusToPB(s task.Status) pb.TaskStatus {
	switch s {
	case task.StatusBacklog:
		return pb.TaskStatus_TASK_STATUS_BACKLOG
	case task.StatusTodo:
		return pb.TaskStatus_TASK_STATUS_TODO
	case task.StatusDone:
		return pb.TaskStatus_TASK_STATUS_DONE
	case task.StatusNote:
		return pb.TaskStatus_TASK_STATUS_NOTE
	case task.StatusWontDo:
		return pb.TaskStatus_TASK_STATUS_WONT_DO
	}
	return pb.TaskStatus_TASK_STATUS_UNSPECIFIED
}

func scheduleKindFromPB(k pb.ScheduleKind) (task.ScheduleKind, bool) {
	switch k {
	case pb.ScheduleKind_SCHEDULE_KIND_NONE:
		return task.ScheduleNone, true
	case pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY:
		return task.ScheduleAllDay, true
	case pb.ScheduleKind_SCHEDULE_KIND_TIMED:
		return task.ScheduleTimed, true
	}
	return "", false
}

func scheduleKindToPB(k task.ScheduleKind) pb.ScheduleKind {
	switch k {
	case task.ScheduleNone:
		return pb.ScheduleKind_SCHEDULE_KIND_NONE
	case task.ScheduleAllDay:
		return pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY
	case task.ScheduleTimed:
		return pb.ScheduleKind_SCHEDULE_KIND_TIMED
	}
	return pb.ScheduleKind_SCHEDULE_KIND_UNSPECIFIED
}

func dateString(d *task.Date) string {
	if d == nil {
		return ""
	}
	return d.String()
}

// ToPBTask converts a domain task to its protocol message; a priority outside
// 0..3 is an error (validation guarantees it never happens for stored rows).
func ToPBTask(t task.Task) (*pb.Task, error) {
	if t.Priority < 0 || t.Priority > 3 {
		return nil, fmt.Errorf("task %s: priority %d outside 0..3", t.ID, t.Priority)
	}
	return &pb.Task{
		Id: t.ID.String(), WorkspaceId: t.WorkspaceID.String(), ListId: t.ListID.String(),
		ParentTaskId: pbUUIDp(t.ParentTaskID), Title: t.Title, DescriptionMd: t.DescriptionMD,
		Status: taskStatusToPB(t.Status), Priority: uint32(t.Priority), SortKey: t.SortKey,
		CompletedAt: pbTS(t.CompletedAt), ScheduleKind: scheduleKindToPB(t.ScheduleKind),
		StartDate: dateString(t.StartDate), EndDate: dateString(t.EndDate),
		StartAt: pbTS(t.StartAt), EndAt: pbTS(t.EndAt), Tz: t.TZ,
		CreatedAt: pbTSv(t.CreatedAt), UpdatedAt: pbTSv(t.UpdatedAt),
		DeletedAt: pbTS(t.DeletedAt), TrashBatchId: pbUUIDp(t.TrashBatchID),
		Rrule: t.RRule, RepeatMode: repeatModeToPB(t.RepeatMode), Exdates: dateStrings(t.Exdates), HeaderSortKey: t.HeaderSortKey,
		Reminders: remindersToPB(t.Reminders), Cover: coverToPB(t.Cover), GoalId: pbUUIDp(t.GoalID), GoalSortKey: t.GoalSortKey, Pinned: t.Pinned,
	}, nil
}

// FromPBTask converts a protocol task to the domain type; malformed ids, dates,
// timestamps or unknown enum values are an error. Empty ids decode to the zero UUID.
func FromPBTask(m *pb.Task) (task.Task, error) {
	var t task.Task
	var err error
	fail := func(err error) (task.Task, error) { return task.Task{}, err }
	if t.ID, err = parseUUID("id", m.GetId()); err != nil {
		return fail(err)
	}
	if t.WorkspaceID, err = parseUUID("workspace_id", m.GetWorkspaceId()); err != nil {
		return fail(err)
	}
	if t.ListID, err = parseUUID("list_id", m.GetListId()); err != nil {
		return fail(err)
	}
	if t.ParentTaskID, err = parseUUIDp("parent_task_id", m.GetParentTaskId()); err != nil {
		return fail(err)
	}
	if t.TrashBatchID, err = parseUUIDp("trash_batch_id", m.GetTrashBatchId()); err != nil {
		return fail(err)
	}
	if t.GoalID, err = parseUUIDp("goal_id", m.GetGoalId()); err != nil {
		return fail(err)
	}
	var ok bool
	if t.Status, ok = taskStatusFromPB(m.GetStatus()); !ok {
		return fail(fmt.Errorf("status: unknown value %v", m.GetStatus()))
	}
	if t.ScheduleKind, ok = scheduleKindFromPB(m.GetScheduleKind()); !ok {
		return fail(fmt.Errorf("schedule_kind: unknown value %v", m.GetScheduleKind()))
	}
	if t.StartDate, err = parseDatep(m.GetStartDate()); err != nil {
		return fail(fmt.Errorf("start_date: %w", err))
	}
	if t.EndDate, err = parseDatep(m.GetEndDate()); err != nil {
		return fail(fmt.Errorf("end_date: %w", err))
	}
	if t.RepeatMode, ok = repeatModeFromPB(m.GetRepeatMode()); !ok {
		return fail(fmt.Errorf("repeat_mode: unknown value %v", m.GetRepeatMode()))
	}
	if t.Exdates, err = parseDates(m.GetExdates()); err != nil {
		return fail(fmt.Errorf("exdates: %w", err))
	}
	var e *planner.Error
	if t.Reminders, e = remindersFromPB("reminders", m.GetReminders()); e != nil {
		return fail(e)
	}
	if t.Cover, err = coverFromPB(m.GetCover()); err != nil {
		return fail(fmt.Errorf("cover: %w", err))
	}
	t.Title, t.DescriptionMD, t.SortKey, t.TZ, t.RRule = m.GetTitle(), m.GetDescriptionMd(), m.GetSortKey(), m.GetTz(), m.GetRrule()
	t.HeaderSortKey, t.GoalSortKey, t.Pinned = m.GetHeaderSortKey(), m.GetGoalSortKey(), m.GetPinned()
	t.Priority = int(m.GetPriority())
	if t.CompletedAt, err = goTSpb("completed_at", m.GetCompletedAt()); err != nil {
		return fail(err)
	}
	if t.StartAt, err = goTSpb("start_at", m.GetStartAt()); err != nil {
		return fail(err)
	}
	if t.EndAt, err = goTSpb("end_at", m.GetEndAt()); err != nil {
		return fail(err)
	}
	if t.CreatedAt, err = tsOrZero("created_at", m.GetCreatedAt()); err != nil {
		return fail(err)
	}
	if t.UpdatedAt, err = tsOrZero("updated_at", m.GetUpdatedAt()); err != nil {
		return fail(err)
	}
	if t.DeletedAt, err = goTSpb("deleted_at", m.GetDeletedAt()); err != nil {
		return fail(err)
	}
	return t, nil
}

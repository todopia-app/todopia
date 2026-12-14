// Package entity holds the per-kind codecs of the sync engine: they translate
// between protobuf, the pure planner domain types and sqlc rows, load the facts
// the planner needs, compute cascades and write rows. The apply engine is
// generic and drives these codecs through the Entity interface.
package entity

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/attachment"
	"todopia/server/internal/planner/goal"
	"todopia/server/internal/planner/goalcheckin"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/tag"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Row is a full entity row; concrete types are ListRow, TaskRow, TagRow and
// TaskTagRow. Kind lets the engine route any emitted row (including cross-kind
// cascade rows, e.g. the tasks of a deleted list or the links of a purged task)
// to its codec with Registry.Get(row.Kind()).
type Row interface {
	ID() uuid.UUID
	Kind() pb.EntityKind
}

// Out is a row a cascade or a batch purge emits together with its own op (ADR 0022 decision 3), so
// an UPDATE (an attachment re-homed or flipped) can ride a purge. The engine writes it with Op
// (planner.OpPurge: a hard delete; any other op: an update of an existing row) and logs its change
// with Op. Existing cascades emit the mutation's op: a DELETE's trashed descendants carry OpDelete,
// a move's moved subtasks OpUpdate, a purge's links OpPurge.
type Out struct {
	Row Row
	Op  planner.Op
}

// outs pairs every row with op.
func outs(rows []Row, op planner.Op) []Out {
	if len(rows) == 0 {
		return nil
	}
	out := make([]Out, len(rows))
	for i, r := range rows {
		out[i] = Out{Row: r, Op: op}
	}
	return out
}

// Entity is the codec of one entity kind (spec §4.2).
//
// Error contract: domain rejections are returned as *planner.Error (the engine
// maps them to a pb.RejectCode); anything else is an infrastructure failure
// that aborts the push. Methods never panic on client input.
type Entity interface {
	Kind() pb.EntityKind

	// Load returns the stored row, trashed ones included. A row of another
	// workspace is reported as not found.
	Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error)

	// Merge applies the masked fields of patch onto cur (nil on create) and
	// returns a new row; cur is not modified. Mask paths outside the entity's
	// allowed set, and server-owned fields, are *planner.Error{CodeInvalid}.
	Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error)

	// SetTrash returns a copy of r with deleted_at and trash_batch_id set (DELETE)
	// and updated_at = now. RESTORE does not use it; see Restore.
	SetTrash(r Row, deletedAt *time.Time, batch *uuid.UUID, now time.Time) (Row, error)

	// Validate loads the facts, normalizes next (create/update only), stamps
	// created_at/updated_at from now, validates it against prev (the row from
	// Load, nil when absent) and returns the final row to write. It rejects a
	// CREATE of an id that exists in any workspace, except a task_tag CREATE of
	// an id in the same workspace, which is an idempotent ack (ADR 0007).
	Validate(ctx context.Context, tx pgx.Tx, ws uuid.UUID, prev, next Row, op planner.Op, now time.Time) (Row, error)

	// Cascade returns the extra full rows the mutation implies, each with its own
	// op (Out). For PURGE the engine calls it before writing anything and writes
	// its rows BEFORE next (hard deletes first, so the change log records each one
	// and the database's ON DELETE CASCADE or RESTRICT never acts on a row
	// silently); for every other op it writes next first, then calls Cascade (which
	// so sees next as stored) and writes its rows after next. DELETE trashes the
	// live descendants with next's deleted_at/trash_batch_id (OpDelete); a task
	// UPDATE that moves list moves its live descendants (OpUpdate); a task or tag
	// PURGE returns its task_tag links (OpPurge, ADR 0007); a task CREATE or a
	// description change keeps attachment_ref and returns the attachments whose
	// referenced state flips (OpUpdate); a task PURGE returns its attachments
	// purged (OpPurge) or re-homed (OpUpdate) and the flips (ADR 0022); a goal
	// DELETE trashes its live check-ins (OpDelete), a goal PURGE returns all its
	// check-ins (OpPurge) and its linked tasks with goal_id cleared (OpUpdate,
	// ADR 0069). Rows may be
	// of another kind (a list delete returns task rows): route them with
	// row.Kind(). RESTORE never reaches Cascade (it goes through Restore). The
	// push's clock is in ctx (WithNow).
	Cascade(ctx context.Context, tx pgx.Tx, ws uuid.UUID, prev, next Row, op planner.Op) ([]Out, error)

	// Write persists r: a hard delete for planner.OpPurge, otherwise an insert
	// when !existed and an update when existed (task_tag always upserts).
	// created_at and updated_at must already be set (Validate does it).
	Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error

	// Encode returns the pb-encoded full post-image stored in the change log.
	Encode(r Row) ([]byte, error)

	// Restore restores the trash batch whose root is the entity id of this
	// codec's kind, and returns EVERY row of the batch (lists, then the tasks
	// that were cascaded with them; or the one tag), parent first, with
	// deleted_at/trash_batch_id cleared and updated_at = now, followed by the
	// task_tag links of the restored tasks or tag with updated_at = now (ADR
	// 0007: a client that bootstrapped while they were trashed lacks them), ready
	// to Write as updates. Domain rejections are returned as the second value
	// (CodeNotFound: empty or foreign batch; CodeInvalid: id not the only root
	// of the batch, across every kind, or a kind that is never trashed;
	// CodeDeleted: the root's parent or list is not live; CodeDepthExceeded: the
	// restored subtree no longer fits). Subtasks are normalized to their parent's list.
	Restore(ctx context.Context, tx pgx.Tx, ws, id, batch uuid.UUID, now time.Time) ([]Row, *planner.Error, error)
}

// QueryWriter is an optional interface codecs implement so the apply engine can
// queue writes into a pgx.Batch through a batch-backed *q.Queries.
type QueryWriter interface {
	WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error
}

// ChangeEncoder is an optional interface codecs implement so the apply engine
// can encode a row's change-log bytes and populate pb.Change in one pass without
// round-tripping through proto.Unmarshal and reflection.
type ChangeEncoder interface {
	EncodeChange(r Row, into *pb.Change) ([]byte, error)
}

// CascadeChecker is an optional interface codecs implement to report when
// Cascade is guaranteed to return nil without touching the database.
type CascadeChecker interface {
	MayCascade(prev, next Row, op planner.Op) bool
}

// WritePurgeBatch queues bulk SQL statements into qs for a multi-row purge
// (batch purge or single-entity purge cascade: OpPurge rows plus any re-homed or
// flipped AttachmentRow OpUpdate rows). Returns false without writing when rows
// contains an unsupported kind/op so the caller falls back to per-row writes.
//
// Execution order preserves every FK and ADR 0007 / ADR 0022 invariant:
// attachment updates -> attachment purges (+ blob deletion outbox + notify) ->
// task_tag purges -> task purges -> tag purges -> list purges.
func WritePurgeBatch(ctx context.Context, qs *q.Queries, rows []Out) (bool, error) {
	if len(rows) <= 1 {
		return false, nil
	}
	var (
		attUpdates []AttachmentRow
		attPurges  []AttachmentRow
		taskTagIDs []uuid.UUID
		taskIDs    []uuid.UUID
		tagIDs     []uuid.UUID
		listIDs    []uuid.UUID
	)
	for _, o := range rows {
		switch r := o.Row.(type) {
		case AttachmentRow:
			switch o.Op {
			case planner.OpUpdate:
				attUpdates = append(attUpdates, r)
			case planner.OpPurge:
				attPurges = append(attPurges, r)
			default:
				return false, nil
			}
		case TaskTagRow:
			if o.Op != planner.OpPurge {
				return false, nil
			}
			taskTagIDs = append(taskTagIDs, r.ID())
		case TaskRow:
			if o.Op != planner.OpPurge {
				return false, nil
			}
			taskIDs = append(taskIDs, r.ID())
		case TagRow:
			if o.Op != planner.OpPurge {
				return false, nil
			}
			tagIDs = append(tagIDs, r.ID())
		case ListRow:
			if o.Op != planner.OpPurge {
				return false, nil
			}
			listIDs = append(listIDs, r.ID())
		default:
			return false, nil
		}
	}
	var attCodec AttachmentCodec
	for _, a := range attUpdates {
		if err := attCodec.WriteTo(ctx, qs, a, planner.OpUpdate, true); err != nil {
			return true, err
		}
	}
	if len(attPurges) > 0 {
		now, err := pushNow(ctx)
		if err != nil {
			return true, err
		}
		ids := make([]uuid.UUID, len(attPurges))
		prefixes := make([]string, len(attPurges))
		for i, a := range attPurges {
			ids[i] = a.Attachment.ID
			_, _, prefixes[i] = attachment.Keys(a.WorkspaceID, a.Attachment.ID)
		}
		if len(ids) == 1 {
			if err := qs.DeleteAttachment(ctx, pgUUID(ids[0])); err != nil {
				return true, fmt.Errorf("purge attachment: %w", err)
			}
		} else {
			if err := qs.DeleteAttachments(ctx, pgUUIDs(ids)); err != nil {
				return true, fmt.Errorf("purge attachments: %w", err)
			}
		}
		if err := qs.EnqueueBlobDeletion(ctx, q.EnqueueBlobDeletionParams{
			Prefixes: prefixes, Now: pgTS(now), Later: pgTS(now.Add(latePutWindow)),
		}); err != nil {
			return true, fmt.Errorf("enqueue blob deletion: %w", err)
		}
		if err := qs.NotifyBlobDeletion(ctx); err != nil {
			return true, fmt.Errorf("notify blob deletion: %w", err)
		}
	}
	if len(taskTagIDs) == 1 {
		if err := qs.DeleteTaskTag(ctx, pgUUID(taskTagIDs[0])); err != nil {
			return true, fmt.Errorf("purge task_tag: %w", err)
		}
	} else if len(taskTagIDs) > 1 {
		if err := qs.DeleteTaskTagsHard(ctx, pgUUIDs(taskTagIDs)); err != nil {
			return true, fmt.Errorf("purge task_tags: %w", err)
		}
	}
	if len(taskIDs) == 1 {
		if err := qs.DeleteTaskHard(ctx, pgUUID(taskIDs[0])); err != nil {
			return true, fmt.Errorf("purge task: %w", err)
		}
	} else if len(taskIDs) > 1 {
		if err := qs.DeleteTasksHard(ctx, pgUUIDs(taskIDs)); err != nil {
			return true, fmt.Errorf("purge tasks: %w", err)
		}
	}
	if len(tagIDs) == 1 {
		if err := qs.DeleteTag(ctx, pgUUID(tagIDs[0])); err != nil {
			return true, fmt.Errorf("purge tag: %w", err)
		}
	} else if len(tagIDs) > 1 {
		if err := qs.DeleteTagsHard(ctx, pgUUIDs(tagIDs)); err != nil {
			return true, fmt.Errorf("purge tags: %w", err)
		}
	}
	if len(listIDs) == 1 {
		if err := qs.DeleteListHard(ctx, pgUUID(listIDs[0])); err != nil {
			return true, fmt.Errorf("purge list: %w", err)
		}
	} else if len(listIDs) > 1 {
		if err := qs.DeleteListsHard(ctx, pgUUIDs(listIDs)); err != nil {
			return true, fmt.Errorf("purge lists: %w", err)
		}
	}
	return true, nil
}

var pbOps = map[pb.Op]planner.Op{
	pb.Op_OP_CREATE:  planner.OpCreate,
	pb.Op_OP_UPDATE:  planner.OpUpdate,
	pb.Op_OP_DELETE:  planner.OpDelete,
	pb.Op_OP_RESTORE: planner.OpRestore,
	pb.Op_OP_PURGE:   planner.OpPurge,
}

// OpFromPB maps a protocol operation to the planner's; false for OP_UNSPECIFIED
// and unknown values.
func OpFromPB(o pb.Op) (planner.Op, bool) {
	op, ok := pbOps[o]
	return op, ok
}

// OpToPB maps a planner operation to the protocol's (OP_UNSPECIFIED for an unknown one).
func OpToPB(op planner.Op) pb.Op {
	for k, v := range pbOps {
		if v == op {
			return k
		}
	}
	return pb.Op_OP_UNSPECIFIED
}

func wrongRow(want string, got any) error {
	return fmt.Errorf("entity: expected %s row, got %T", want, got)
}

// micro truncates t to the precision Postgres stores, in UTC, so a written
// post-image equals what is read back.
func micro(t time.Time) time.Time { return t.UTC().Truncate(time.Microsecond) }

// trashBatch is every row of one trash batch in a workspace, across the
// trashable kinds. Link rows are never trashed (ADR 0007).
type trashBatch struct {
	lists []list.List
	tasks []task.Task
	tags  []tag.Tag
	goals []goal.Goal
	// checkins are trashed only with their goal, in its batch; never a root.
	checkins []goalcheckin.Checkin
}

func loadBatch(ctx context.Context, tx pgx.Tx, ws, batch uuid.UUID) (trashBatch, error) {
	var (
		b     trashBatch
		lrows []q.List
		trows []q.Task
		grows []q.Tag
		orows []q.Goal
		crows []q.GoalCheckin
	)
	wsID, batchID := pgUUID(ws), pgUUID(batch)
	err := db.RunBatch(ctx, tx,
		func(qs *q.Queries) error {
			var err error
			lrows, err = qs.ListsByTrashBatch(ctx, q.ListsByTrashBatchParams{WorkspaceID: wsID, TrashBatchID: batchID})
			if err != nil {
				return fmt.Errorf("lists by trash batch: %w", err)
			}
			return nil
		},
		func(qs *q.Queries) error {
			var err error
			trows, err = qs.TasksByTrashBatch(ctx, q.TasksByTrashBatchParams{WorkspaceID: wsID, TrashBatchID: batchID})
			if err != nil {
				return fmt.Errorf("tasks by trash batch: %w", err)
			}
			return nil
		},
		func(qs *q.Queries) error {
			var err error
			grows, err = qs.TagsByTrashBatch(ctx, q.TagsByTrashBatchParams{WorkspaceID: wsID, TrashBatchID: batchID})
			if err != nil {
				return fmt.Errorf("tags by trash batch: %w", err)
			}
			return nil
		},
		func(qs *q.Queries) error {
			var err error
			orows, err = qs.GoalsByTrashBatch(ctx, q.GoalsByTrashBatchParams{WorkspaceID: wsID, TrashBatchID: batchID})
			if err != nil {
				return fmt.Errorf("goals by trash batch: %w", err)
			}
			return nil
		},
		func(qs *q.Queries) error {
			var err error
			crows, err = qs.GoalCheckinsByTrashBatch(ctx, q.GoalCheckinsByTrashBatchParams{WorkspaceID: wsID, TrashBatchID: batchID})
			if err != nil {
				return fmt.Errorf("check-ins by trash batch: %w", err)
			}
			return nil
		},
	)
	if err != nil {
		return b, err
	}
	for _, r := range lrows {
		l, err := listFromDB(r)
		if err != nil {
			return b, err
		}
		b.lists = append(b.lists, l)
	}
	for _, r := range trows {
		t, err := TaskFromDB(r)
		if err != nil {
			return b, err
		}
		b.tasks = append(b.tasks, t)
	}
	for _, r := range grows {
		b.tags = append(b.tags, tagFromDB(r))
	}
	for _, r := range orows {
		b.goals = append(b.goals, goalFromDB(r))
	}
	for _, r := range crows {
		b.checkins = append(b.checkins, goalCheckinFromDB(r))
	}
	return b, nil
}

func (b trashBatch) empty() bool {
	return len(b.lists)+len(b.tasks)+len(b.tags)+len(b.goals)+len(b.checkins) == 0
}

// roots returns the ids of the batch rows whose parent/list reference is not
// itself in the batch, across every kind (a tag or a goal has no parent, so it is
// always a root; a check-in is never one: it is trashed with its goal). A
// well-formed batch (one DELETE) has exactly one root.
func (b trashBatch) roots() []uuid.UUID {
	listIn := make(map[uuid.UUID]bool, len(b.lists))
	for _, l := range b.lists {
		listIn[l.ID] = true
	}
	taskIn := make(map[uuid.UUID]bool, len(b.tasks))
	for _, x := range b.tasks {
		taskIn[x.ID] = true
	}
	var roots []uuid.UUID
	for _, l := range b.lists {
		if l.ParentID == nil || !listIn[*l.ParentID] {
			roots = append(roots, l.ID)
		}
	}
	for _, x := range b.tasks {
		if !listIn[x.ListID] && (x.ParentTaskID == nil || !taskIn[*x.ParentTaskID]) {
			roots = append(roots, x.ID)
		}
	}
	for _, g := range b.tags {
		roots = append(roots, g.ID)
	}
	for _, g := range b.goals {
		roots = append(roots, g.ID)
	}
	return roots
}

// checkDeleteBatch validates the trash batch of a DELETE: it must be set and not
// yet used by any row of the workspace, of any kind (batch ids are
// client-generated; sharing one between two DELETEs would make RESTORE bring
// back unvalidated rows). The rows a DELETE cascades are written after this
// check, so they do not trip it.
func checkDeleteBatch(ctx context.Context, tx pgx.Tx, ws uuid.UUID, batch *uuid.UUID) (*planner.Error, error) {
	if batch == nil {
		return planner.Reject(planner.CodeInvalid, "a delete needs a trash batch id"), nil
	}
	b, err := loadBatch(ctx, tx, ws, *batch)
	if err != nil {
		return nil, err
	}
	if !b.empty() {
		return planner.Reject(planner.CodeInvalid, "trash batch %s already used", *batch), nil
	}
	return nil, nil
}

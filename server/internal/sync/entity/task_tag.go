package entity

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/planner/tasktag"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// TaskTagRow is the row type of the task_tag (link) entity.
type TaskTagRow struct{ tasktag.TaskTag }

// ID implements Row.
func (r TaskTagRow) ID() uuid.UUID { return r.TaskTag.ID }

// Kind implements Row.
func (TaskTagRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_TASK_TAG }

// TaskTagCodec is the Entity of kind task_tag. A link is immutable and never
// trashed (ADR 0007): CREATE (idempotent within a workspace) and PURGE only.
type TaskTagCodec struct{}

var taskTagMask = maskRules{
	createOnly: set("task_id", "tag_id"),
	owned:      set("id", "workspace_id", "created_at", "updated_at"),
}

// Kind implements Entity.
func (TaskTagCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_TASK_TAG }

func asTaskTag(r Row) (*tasktag.TaskTag, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case TaskTagRow:
		l := v.TaskTag
		return &l, nil
	default:
		return nil, wrongRow("task_tag", r)
	}
}

func taskTagFromDB(r q.TaskTag) tasktag.TaskTag {
	return tasktag.TaskTag{
		ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), TaskID: goUUID(r.TaskID), TagID: goUUID(r.TagID),
		CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt),
	}
}

// linkRows converts stored links to rows. A link of another workspace is a
// corrupt row (validation never lets one reference this workspace's rows) and
// an infrastructure error: skipping it would let a purge's ON DELETE CASCADE
// remove it without a change (ADR 0007 rule 2). A non-nil now stamps
// updated_at, for links a restore re-emits.
func linkRows(links []q.TaskTag, ws uuid.UUID, now *time.Time) ([]Row, error) {
	var out []Row
	for _, r := range links {
		if goUUID(r.WorkspaceID) != ws {
			return nil, fmt.Errorf("task_tag %s of workspace %s references a row of workspace %s", goUUID(r.ID), goUUID(r.WorkspaceID), ws)
		}
		l := taskTagFromDB(r)
		if now != nil {
			l.UpdatedAt = *now
		}
		out = append(out, TaskTagRow{l})
	}
	return out, nil
}

// taskLinks returns the links of tasks with updated_at = now, for a restore to
// re-emit: a client that bootstrapped while the tasks were trashed lacks them.
func taskLinks(ctx context.Context, qs *q.Queries, ws uuid.UUID, tasks []task.Task, now time.Time) ([]Row, error) {
	if len(tasks) == 0 {
		return nil, nil
	}
	ids := make([]uuid.UUID, len(tasks))
	for i, x := range tasks {
		ids[i] = x.ID
	}
	links, err := qs.TaskTagsByTasks(ctx, pgUUIDs(ids))
	if err != nil {
		return nil, fmt.Errorf("task tags by tasks: %w", err)
	}
	return linkRows(links, ws, &now)
}

// Load implements Entity.
func (TaskTagCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetTaskTag(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load task_tag: %w", err)
	}
	if goUUID(r.WorkspaceID) != ws {
		return nil, false, nil
	}
	return TaskTagRow{taskTagFromDB(r)}, true, nil
}

// Merge implements Entity.
func (TaskTagCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	l := tasktag.TaskTag{ID: id, WorkspaceID: ws}
	if !create {
		c, err := asTaskTag(cur)
		if err != nil {
			return nil, err
		}
		l = *c
	}
	if e := taskTagMask.check("task_tag", mask, create); e != nil {
		return nil, e
	}
	p, e := patchAs[*pb.TaskTag]("task_tag", patch, mask)
	if e != nil {
		return nil, e
	}
	for _, path := range mask {
		var s string
		switch path {
		case "task_id":
			s = p.GetTaskId()
		case "tag_id":
			s = p.GetTagId()
		}
		if s == "" {
			return nil, planner.Reject(planner.CodeInvalid, "task_tag field %q must not be empty", path)
		}
		u, err := parseUUID(path, s)
		if err != nil {
			return nil, planner.Reject(planner.CodeInvalid, "task_tag field %q: %v", path, err)
		}
		if path == "task_id" {
			l.TaskID = u
		} else {
			l.TagID = u
		}
	}
	return TaskTagRow{l}, nil
}

// SetTrash implements Entity: a link is never trashed.
func (TaskTagCodec) SetTrash(Row, *time.Time, *uuid.UUID, time.Time) (Row, error) {
	return nil, planner.Reject(planner.CodeInvalid, "a task-tag link is never trashed")
}

// Validate implements Entity. A CREATE of an id that already exists in this
// workspace is accepted (ADR 0007 rule 1): the usual create rules still apply
// and the row keeps its stored created_at, so the change carries what is
// stored after Write's upsert. An id of another workspace is CodeInvalid.
func (TaskTagCodec) Validate(ctx context.Context, tx pgx.Tx, ws uuid.UUID, _, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asTaskTag(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs a task_tag row"))
	}
	var f tasktag.Facts
	if op == planner.OpCreate {
		now = micro(now)
		n.CreatedAt, n.UpdatedAt = now, now
		var (
			cur     q.TaskTag
			curErr  error
			tr      q.Task
			taskErr error
			gr      q.Tag
			tagErr  error
		)
		if err := db.RunBatch(ctx, tx,
			func(qs *q.Queries) error {
				cur, curErr = qs.GetTaskTag(ctx, pgUUID(n.ID))
				return nil
			},
			func(qs *q.Queries) error {
				tr, taskErr = qs.GetTask(ctx, pgUUID(n.TaskID))
				return nil
			},
			func(qs *q.Queries) error {
				gr, tagErr = qs.GetTag(ctx, pgUUID(n.TagID))
				return nil
			},
		); err != nil {
			return nil, fmt.Errorf("validate task_tag create: %w", err)
		}
		switch {
		case curErr == nil:
			if goUUID(cur.WorkspaceID) != ws {
				return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.ID)
			}
			n.CreatedAt = goTS(cur.CreatedAt)
		case !errors.Is(curErr, pgx.ErrNoRows):
			return nil, fmt.Errorf("check task_tag id: %w", curErr)
		}
		switch {
		case taskErr == nil:
			f.TaskFound, f.TaskLive, f.TaskSameWS = true, !tr.DeletedAt.Valid, goUUID(tr.WorkspaceID) == ws
		case !errors.Is(taskErr, pgx.ErrNoRows):
			return nil, fmt.Errorf("load link task: %w", taskErr)
		}
		switch {
		case tagErr == nil:
			f.TagFound, f.TagLive, f.TagSameWS = true, !gr.DeletedAt.Valid, goUUID(gr.WorkspaceID) == ws
		case !errors.Is(tagErr, pgx.ErrNoRows):
			return nil, fmt.Errorf("load link tag: %w", tagErr)
		}
	}
	if e := tasktag.Validate(*n, op, f); e != nil {
		return nil, e
	}
	return TaskTagRow{*n}, nil
}

// MayCascade implements CascadeChecker.
func (TaskTagCodec) MayCascade(_, _ Row, _ planner.Op) bool { return false }

// Cascade implements Entity: a link has no dependents.
func (TaskTagCodec) Cascade(context.Context, pgx.Tx, uuid.UUID, Row, Row, planner.Op) ([]Out, error) {
	return nil, nil
}

// Write implements Entity. Anything but a purge is an upsert, whatever existed
// says: an idempotent re-create and a restore's re-emitted link only bump
// updated_at.
func (c TaskTagCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter.
func (TaskTagCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, _ bool) error {
	l, err := asTaskTag(r)
	if err != nil || l == nil {
		return errors.Join(err, errors.New("entity: Write needs a task_tag row"))
	}
	if op == planner.OpPurge {
		if err := qs.DeleteTaskTag(ctx, pgUUID(l.ID)); err != nil {
			return fmt.Errorf("purge task_tag: %w", err)
		}
		return nil
	}
	if l.CreatedAt.IsZero() || l.UpdatedAt.IsZero() {
		return errors.New("entity: task_tag row has no created_at/updated_at")
	}
	if err := qs.UpsertTaskTag(ctx, q.UpsertTaskTagParams{
		ID: pgUUID(l.ID), WorkspaceID: pgUUID(l.WorkspaceID), TaskID: pgUUID(l.TaskID), TagID: pgUUID(l.TagID),
		CreatedAt: pgTS(l.CreatedAt), UpdatedAt: pgTS(l.UpdatedAt),
	}); err != nil {
		return fmt.Errorf("write task_tag: %w", err)
	}
	return nil
}

// Encode implements Entity.
func (TaskTagCodec) Encode(r Row) ([]byte, error) {
	l, err := asTaskTag(r)
	if err != nil || l == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a task_tag row"))
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(ToPBTaskTag(*l))
}

// EncodeChange implements ChangeEncoder.
func (TaskTagCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	l, err := asTaskTag(r)
	if err != nil || l == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a task_tag row"))
	}
	m := ToPBTaskTag(*l)
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_TaskTag{TaskTag: m}
	return b, nil
}

// Restore implements Entity: a link is never trashed, so it has no batch of
// its own (the restore of its task or tag re-emits it).
func (TaskTagCodec) Restore(context.Context, pgx.Tx, uuid.UUID, uuid.UUID, uuid.UUID, time.Time) ([]Row, *planner.Error, error) {
	return nil, planner.Reject(planner.CodeInvalid, "a task-tag link is never trashed; restore its task or tag"), nil
}

// ToPBTaskTag converts a domain link to its protocol message.
func ToPBTaskTag(l tasktag.TaskTag) *pb.TaskTag {
	return &pb.TaskTag{
		Id: l.ID.String(), WorkspaceId: l.WorkspaceID.String(), TaskId: l.TaskID.String(), TagId: l.TagID.String(),
		CreatedAt: pbTSv(l.CreatedAt), UpdatedAt: pbTSv(l.UpdatedAt),
	}
}

// FromPBTaskTag converts a protocol link to the domain type; malformed ids or
// timestamps are an error. Empty ids decode to the zero UUID.
func FromPBTaskTag(m *pb.TaskTag) (tasktag.TaskTag, error) {
	var l tasktag.TaskTag
	var err error
	fail := func(err error) (tasktag.TaskTag, error) { return tasktag.TaskTag{}, err }
	if l.ID, err = parseUUID("id", m.GetId()); err != nil {
		return fail(err)
	}
	if l.WorkspaceID, err = parseUUID("workspace_id", m.GetWorkspaceId()); err != nil {
		return fail(err)
	}
	if l.TaskID, err = parseUUID("task_id", m.GetTaskId()); err != nil {
		return fail(err)
	}
	if l.TagID, err = parseUUID("tag_id", m.GetTagId()); err != nil {
		return fail(err)
	}
	if l.CreatedAt, err = tsOrZero("created_at", m.GetCreatedAt()); err != nil {
		return fail(err)
	}
	if l.UpdatedAt, err = tsOrZero("updated_at", m.GetUpdatedAt()); err != nil {
		return fail(err)
	}
	return l, nil
}

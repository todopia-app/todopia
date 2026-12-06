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
	"todopia/server/internal/planner/tag"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// TagRow is the row type of the tag entity.
type TagRow struct{ tag.Tag }

// ID implements Row.
func (r TagRow) ID() uuid.UUID { return r.Tag.ID }

// Kind implements Row.
func (TagRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_TAG }

// TagCodec is the Entity of kind tag.
type TagCodec struct{}

var tagMask = maskRules{
	allowed: set("name", "color", "sort_key"),
	owned:   set("id", "workspace_id", "created_at", "updated_at", "deleted_at", "trash_batch_id"),
}

// Kind implements Entity.
func (TagCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_TAG }

func asTag(r Row) (*tag.Tag, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case TagRow:
		t := v.Tag
		return &t, nil
	default:
		return nil, wrongRow("tag", r)
	}
}

func tagFromDB(r q.Tag) tag.Tag {
	return tag.Tag{
		ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), Name: r.Name, Color: r.Color, SortKey: r.SortKey,
		CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt),
		DeletedAt: goTSp(r.DeletedAt), TrashBatchID: goUUIDp(r.TrashBatchID),
	}
}

// Load implements Entity.
func (TagCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetTag(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load tag: %w", err)
	}
	if goUUID(r.WorkspaceID) != ws {
		return nil, false, nil
	}
	return TagRow{tagFromDB(r)}, true, nil
}

// Merge implements Entity.
func (TagCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	t := tag.Tag{ID: id, WorkspaceID: ws}
	if !create {
		c, err := asTag(cur)
		if err != nil {
			return nil, err
		}
		t = *c
	}
	if e := tagMask.check("tag", mask, create); e != nil {
		return nil, e
	}
	p, e := patchAs[*pb.Tag]("tag", patch, mask)
	if e != nil {
		return nil, e
	}
	for _, path := range mask {
		switch path {
		case "name":
			t.Name = p.GetName()
		case "color":
			t.Color = p.GetColor()
		case "sort_key":
			t.SortKey = p.GetSortKey()
		}
	}
	return TagRow{t}, nil
}

// SetTrash implements Entity.
func (TagCodec) SetTrash(r Row, deletedAt *time.Time, batch *uuid.UUID, now time.Time) (Row, error) {
	t, err := asTag(r)
	if err != nil || t == nil {
		return nil, errors.Join(err, errors.New("entity: SetTrash needs a tag row"))
	}
	if deletedAt != nil {
		d := micro(*deletedAt)
		deletedAt = &d
	}
	t.DeletedAt, t.TrashBatchID, t.UpdatedAt = deletedAt, batch, micro(now)
	return TagRow{*t}, nil
}

// Validate implements Entity.
func (TagCodec) Validate(ctx context.Context, tx pgx.Tx, ws uuid.UUID, prev, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asTag(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs a tag row"))
	}
	p, err := asTag(prev)
	if err != nil {
		return nil, err
	}
	qs := q.New(tx)
	if op == planner.OpCreate || op == planner.OpUpdate {
		now = micro(now)
		n.UpdatedAt = now
		if op == planner.OpCreate {
			n.CreatedAt = now
			n.DeletedAt, n.TrashBatchID = nil, nil
			if p == nil {
				if _, err := qs.GetTag(ctx, pgUUID(n.ID)); err == nil {
					return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.ID)
				} else if !errors.Is(err, pgx.ErrNoRows) {
					return nil, fmt.Errorf("check tag id: %w", err)
				}
			}
		}
		tag.Normalize(n)
	}
	if e := tag.Validate(*n, op, tag.Facts{Prev: p}); e != nil {
		return nil, e
	}
	if op == planner.OpDelete {
		if rej, err := checkDeleteBatch(ctx, tx, ws, n.TrashBatchID); err != nil {
			return nil, err
		} else if rej != nil {
			return nil, rej
		}
	}
	return TagRow{*n}, nil
}

// MayCascade implements CascadeChecker.
func (TagCodec) MayCascade(_, _ Row, op planner.Op) bool { return op == planner.OpPurge }

// Cascade implements Entity. A PURGE hard-deletes the tag's links (ADR 0007);
// trashing a tag leaves them untouched.
func (TagCodec) Cascade(ctx context.Context, tx pgx.Tx, ws uuid.UUID, _, next Row, op planner.Op) ([]Out, error) {
	if op != planner.OpPurge {
		return nil, nil
	}
	n, err := asTag(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Cascade needs a tag row"))
	}
	links, err := q.New(tx).TaskTagsByTag(ctx, pgUUID(n.ID))
	if err != nil {
		return nil, fmt.Errorf("task tags by tag: %w", err)
	}
	rows, err := linkRows(links, ws, nil)
	return outs(rows, planner.OpPurge), err
}

// Write implements Entity.
func (c TagCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter.
func (TagCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error {
	t, err := asTag(r)
	if err != nil || t == nil {
		return errors.Join(err, errors.New("entity: Write needs a tag row"))
	}
	if op == planner.OpPurge {
		if err := qs.DeleteTag(ctx, pgUUID(t.ID)); err != nil {
			return fmt.Errorf("purge tag: %w", err)
		}
		return nil
	}
	if t.CreatedAt.IsZero() || t.UpdatedAt.IsZero() {
		return errors.New("entity: tag row has no created_at/updated_at")
	}
	if !existed {
		err = qs.InsertTag(ctx, q.InsertTagParams{
			ID: pgUUID(t.ID), WorkspaceID: pgUUID(t.WorkspaceID), Name: t.Name, Color: t.Color, SortKey: t.SortKey,
			CreatedAt: pgTS(t.CreatedAt), UpdatedAt: pgTS(t.UpdatedAt),
		})
	} else {
		err = qs.UpdateTag(ctx, q.UpdateTagParams{
			ID: pgUUID(t.ID), Name: t.Name, Color: t.Color, SortKey: t.SortKey, UpdatedAt: pgTS(t.UpdatedAt),
			DeletedAt: pgTSp(t.DeletedAt), TrashBatchID: pgUUIDp(t.TrashBatchID),
		})
	}
	if err != nil {
		return fmt.Errorf("write tag: %w", err)
	}
	return nil
}

// Encode implements Entity.
func (TagCodec) Encode(r Row) ([]byte, error) {
	t, err := asTag(r)
	if err != nil || t == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a tag row"))
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(ToPBTag(*t))
}

// EncodeChange implements ChangeEncoder.
func (TagCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	t, err := asTag(r)
	if err != nil || t == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a tag row"))
	}
	m := ToPBTag(*t)
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_Tag{Tag: m}
	return b, nil
}

// Restore implements Entity. A tag batch holds exactly one tag (a tag has no
// parent and its DELETE cascades nothing); the restore re-emits the tag's links.
func (TagCodec) Restore(ctx context.Context, tx pgx.Tx, ws, id, batch uuid.UUID, now time.Time) ([]Row, *planner.Error, error) {
	qs := q.New(tx)
	b, err := loadBatch(ctx, tx, ws, batch)
	if err != nil {
		return nil, nil, err
	}
	if b.empty() {
		return nil, planner.Reject(planner.CodeNotFound, "trash batch %s not found", batch), nil
	}
	var root *tag.Tag
	for i := range b.tags {
		if b.tags[i].ID == id {
			root = &b.tags[i]
		}
	}
	if root == nil {
		return nil, planner.Reject(planner.CodeInvalid, "tag %s is not part of trash batch %s", id, batch), nil
	}
	if roots := b.roots(); len(roots) != 1 || roots[0] != id {
		return nil, planner.Reject(planner.CodeInvalid, "tag %s is not the only root of trash batch %s", id, batch), nil
	}
	now = micro(now)
	g := *root
	g.DeletedAt, g.TrashBatchID, g.UpdatedAt = nil, nil, now
	links, err := qs.TaskTagsByTag(ctx, pgUUID(id))
	if err != nil {
		return nil, nil, fmt.Errorf("task tags by tag: %w", err)
	}
	rows, err := linkRows(links, ws, &now)
	if err != nil {
		return nil, nil, err
	}
	return append([]Row{TagRow{g}}, rows...), nil, nil
}

// ToPBTag converts a domain tag to its protocol message.
func ToPBTag(t tag.Tag) *pb.Tag {
	return &pb.Tag{
		Id: t.ID.String(), WorkspaceId: t.WorkspaceID.String(), Name: t.Name, Color: t.Color, SortKey: t.SortKey,
		CreatedAt: pbTSv(t.CreatedAt), UpdatedAt: pbTSv(t.UpdatedAt),
		DeletedAt: pbTS(t.DeletedAt), TrashBatchId: pbUUIDp(t.TrashBatchID),
	}
}

// FromPBTag converts a protocol tag to the domain type; malformed ids or
// timestamps are an error. Empty ids decode to the zero UUID.
func FromPBTag(m *pb.Tag) (tag.Tag, error) {
	var t tag.Tag
	var err error
	fail := func(err error) (tag.Tag, error) { return tag.Tag{}, err }
	if t.ID, err = parseUUID("id", m.GetId()); err != nil {
		return fail(err)
	}
	if t.WorkspaceID, err = parseUUID("workspace_id", m.GetWorkspaceId()); err != nil {
		return fail(err)
	}
	if t.TrashBatchID, err = parseUUIDp("trash_batch_id", m.GetTrashBatchId()); err != nil {
		return fail(err)
	}
	t.Name, t.Color, t.SortKey = m.GetName(), m.GetColor(), m.GetSortKey()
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

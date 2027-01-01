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
	"todopia/server/internal/planner/liferecord"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// LifeRecordRow is the row type of the life_record entity.
type LifeRecordRow struct{ liferecord.Record }

// ID implements Row.
func (r LifeRecordRow) ID() uuid.UUID { return r.Record.ID }

// Kind implements Row.
func (LifeRecordRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_LIFE_RECORD }

// LifeRecordCodec is the Entity of kind life_record (ADR 0096): a client CREATEs, UPDATEs and PURGEs one. It is never
// trashed, so a DELETE or RESTORE is INVALID. A second record of one collection and key is accepted.
type LifeRecordCodec struct{}

var lifeRecordMask = maskRules{
	allowed:    set("data"),
	createOnly: set("collection", "key"),
	owned:      set("id", "workspace_id", "created_at", "updated_at"),
}

// Kind implements Entity.
func (LifeRecordCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_LIFE_RECORD }

func asLifeRecord(r Row) (*liferecord.Record, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case LifeRecordRow:
		x := v.Record
		return &x, nil
	default:
		return nil, wrongRow("life_record", r)
	}
}

func lifeRecordFromDB(r q.LifeRecord) liferecord.Record {
	return liferecord.Record{ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), Collection: r.Collection, Key: r.Key, Data: r.Data,
		CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt)}
}

// Load implements Entity.
func (LifeRecordCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetLifeRecord(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load life_record: %w", err)
	}
	if goUUID(r.WorkspaceID) != ws {
		return nil, false, nil
	}
	return LifeRecordRow{lifeRecordFromDB(r)}, true, nil
}

// Merge implements Entity.
func (LifeRecordCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	r := liferecord.Record{ID: id, WorkspaceID: ws}
	if !create {
		c, err := asLifeRecord(cur)
		if err != nil {
			return nil, err
		}
		r = *c
	}
	if e := lifeRecordMask.check("life_record", mask, create); e != nil {
		return nil, e
	}
	p, e := patchAs[*pb.LifeRecord]("life_record", patch, mask)
	if e != nil {
		return nil, e
	}
	for _, path := range mask {
		switch path {
		case "collection":
			r.Collection = p.GetCollection()
		case "key":
			r.Key = p.GetKey()
		case "data":
			r.Data = p.GetData()
		}
	}
	return LifeRecordRow{r}, nil
}

// SetTrash implements Entity: a life record is never trashed.
func (LifeRecordCodec) SetTrash(Row, *time.Time, *uuid.UUID, time.Time) (Row, error) {
	return nil, planner.Reject(planner.CodeInvalid, "a life record is never in the trash; delete it with a purge")
}

// Validate implements Entity.
func (LifeRecordCodec) Validate(ctx context.Context, tx pgx.Tx, _ uuid.UUID, prev, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asLifeRecord(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs a life_record row"))
	}
	p, err := asLifeRecord(prev)
	if err != nil {
		return nil, err
	}
	if e := liferecord.Validate(*n, op, liferecord.Facts{Prev: p}); e != nil {
		return nil, e
	}
	switch op {
	case planner.OpCreate:
		// The id may be in use in another workspace, which Load does not tell.
		_, err := q.New(tx).GetLifeRecord(ctx, pgUUID(n.ID))
		if err == nil {
			return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.ID)
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("check life_record id: %w", err)
		}
		n.CreatedAt = micro(now)
		n.UpdatedAt = n.CreatedAt
	case planner.OpUpdate:
		n.UpdatedAt = micro(now)
	}
	return LifeRecordRow{*n}, nil
}

// MayCascade implements CascadeChecker.
func (LifeRecordCodec) MayCascade(_, _ Row, _ planner.Op) bool { return false }

// Cascade implements Entity: a life record has no dependents (its pictures go with the photos' daily job).
func (LifeRecordCodec) Cascade(context.Context, pgx.Tx, uuid.UUID, Row, Row, planner.Op) ([]Out, error) {
	return nil, nil
}

// Write implements Entity.
func (c LifeRecordCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter.
func (LifeRecordCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error {
	x, err := asLifeRecord(r)
	if err != nil || x == nil {
		return errors.Join(err, errors.New("entity: Write needs a life_record row"))
	}
	if op == planner.OpPurge {
		if err := qs.DeleteLifeRecord(ctx, pgUUID(x.ID)); err != nil {
			return fmt.Errorf("purge life_record: %w", err)
		}
		return nil
	}
	if x.CreatedAt.IsZero() || x.UpdatedAt.IsZero() {
		return errors.New("entity: life_record row has no created_at/updated_at")
	}
	if !existed {
		err = qs.InsertLifeRecord(ctx, q.InsertLifeRecordParams{ID: pgUUID(x.ID), WorkspaceID: pgUUID(x.WorkspaceID),
			Collection: x.Collection, Key: x.Key, Data: x.Data, CreatedAt: pgTS(x.CreatedAt), UpdatedAt: pgTS(x.UpdatedAt)})
	} else {
		err = qs.UpdateLifeRecord(ctx, q.UpdateLifeRecordParams{ID: pgUUID(x.ID), Data: x.Data, UpdatedAt: pgTS(x.UpdatedAt)})
	}
	if err != nil {
		return fmt.Errorf("write life_record: %w", err)
	}
	return nil
}

// Encode implements Entity.
func (LifeRecordCodec) Encode(r Row) ([]byte, error) {
	x, err := asLifeRecord(r)
	if err != nil || x == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a life_record row"))
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(ToPBLifeRecord(*x))
}

// EncodeChange implements ChangeEncoder.
func (LifeRecordCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	x, err := asLifeRecord(r)
	if err != nil || x == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a life_record row"))
	}
	m := ToPBLifeRecord(*x)
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_LifeRecord{LifeRecord: m}
	return b, nil
}

// Restore implements Entity: a life record is never trashed.
func (LifeRecordCodec) Restore(context.Context, pgx.Tx, uuid.UUID, uuid.UUID, uuid.UUID, time.Time) ([]Row, *planner.Error, error) {
	return nil, planner.Reject(planner.CodeInvalid, "a life record is never in the trash"), nil
}

// ToPBLifeRecord converts a domain record to its protocol message.
func ToPBLifeRecord(r liferecord.Record) *pb.LifeRecord {
	return &pb.LifeRecord{Id: r.ID.String(), WorkspaceId: r.WorkspaceID.String(), Collection: r.Collection, Key: r.Key, Data: r.Data,
		CreatedAt: pbTSv(r.CreatedAt), UpdatedAt: pbTSv(r.UpdatedAt)}
}

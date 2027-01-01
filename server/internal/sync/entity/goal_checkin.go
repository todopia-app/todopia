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
	"todopia/server/internal/planner/goal"
	"todopia/server/internal/planner/goalcheckin"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// GoalCheckinRow is the row type of the goal_checkin entity.
type GoalCheckinRow struct{ goalcheckin.Checkin }

// ID implements Row.
func (r GoalCheckinRow) ID() uuid.UUID { return r.Checkin.ID }

// Kind implements Row.
func (GoalCheckinRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN }

// GoalCheckinCodec is the Entity of kind goal_checkin (goals spec §4.2): a client CREATEs, UPDATEs and PURGEs one
// (a single delete is a hard delete, as a task_tag link); it is trashed and restored only with its goal (GoalCodec's
// cascade and Restore), so a client DELETE or RESTORE of one is INVALID.
type GoalCheckinCodec struct{}

var goalCheckinMask = maskRules{
	allowed:    set("date", "value", "source"),
	createOnly: set("goal_id"),
	owned:      set("id", "workspace_id", "created_at", "updated_at", "deleted_at", "trash_batch_id"),
}

// checkinSourceDB is the stored form of goalcheckin.SourceManual (the column's CHECK allows only it).
const checkinSourceDB = "manual"

// Kind implements Entity.
func (GoalCheckinCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN }

func asGoalCheckin(r Row) (*goalcheckin.Checkin, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case GoalCheckinRow:
		c := v.Checkin
		return &c, nil
	default:
		return nil, wrongRow("goal_checkin", r)
	}
}

func goalCheckinFromDB(r q.GoalCheckin) goalcheckin.Checkin {
	var source int32 // the column's CHECK allows only 'manual'
	if r.Source == checkinSourceDB {
		source = goalcheckin.SourceManual
	}
	return goalcheckin.Checkin{
		ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), GoalID: goUUID(r.GoalID), Date: pbDatepg(r.Date),
		Value: r.Value, Source: source, CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt),
		DeletedAt: goTSp(r.DeletedAt), TrashBatchID: goUUIDp(r.TrashBatchID),
	}
}

// checkinRows converts a goal's stored check-ins to rows. A check-in of another workspace is a corrupt row and an
// infrastructure error, as in linkRows: skipping it would leave the goal's purge failing on its foreign key.
func checkinRows(rs []q.GoalCheckin, ws uuid.UUID) ([]Row, error) {
	out := make([]Row, 0, len(rs))
	for _, r := range rs {
		if goUUID(r.WorkspaceID) != ws {
			return nil, fmt.Errorf("goal_checkin %s of workspace %s references a goal of workspace %s", goUUID(r.ID), goUUID(r.WorkspaceID), ws)
		}
		out = append(out, GoalCheckinRow{goalCheckinFromDB(r)})
	}
	return out, nil
}

// Load implements Entity.
func (GoalCheckinCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetGoalCheckin(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load goal_checkin: %w", err)
	}
	if goUUID(r.WorkspaceID) != ws {
		return nil, false, nil
	}
	return GoalCheckinRow{goalCheckinFromDB(r)}, true, nil
}

// Merge implements Entity.
func (GoalCheckinCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	c := goalcheckin.Checkin{ID: id, WorkspaceID: ws}
	if !create {
		p, err := asGoalCheckin(cur)
		if err != nil {
			return nil, err
		}
		c = *p
	}
	if e := goalCheckinMask.check("goal_checkin", mask, create); e != nil {
		return nil, e
	}
	p, e := patchAs[*pb.GoalCheckin]("goal_checkin", patch, mask)
	if e != nil {
		return nil, e
	}
	for _, path := range mask {
		switch path {
		case "goal_id":
			if p.GetGoalId() == "" {
				return nil, planner.Reject(planner.CodeInvalid, "goal_checkin field %q must not be empty", path)
			}
			g, err := parseUUID(path, p.GetGoalId())
			if err != nil {
				return nil, planner.Reject(planner.CodeInvalid, "goal_checkin field %q: %v", path, err)
			}
			c.GoalID = g
		case "date":
			c.Date = p.GetDate()
		case "value":
			c.Value = p.GetValue()
		case "source":
			c.Source = int32(p.GetSource())
		}
	}
	return GoalCheckinRow{c}, nil
}

// SetTrash implements Entity. The engine calls it for a client DELETE, which Validate then refuses; the goal's
// cascade stamps its check-ins itself.
func (GoalCheckinCodec) SetTrash(r Row, deletedAt *time.Time, batch *uuid.UUID, now time.Time) (Row, error) {
	c, err := asGoalCheckin(r)
	if err != nil || c == nil {
		return nil, errors.Join(err, errors.New("entity: SetTrash needs a goal_checkin row"))
	}
	if deletedAt != nil {
		d := micro(*deletedAt)
		deletedAt = &d
	}
	c.DeletedAt, c.TrashBatchID, c.UpdatedAt = deletedAt, batch, micro(now)
	return GoalCheckinRow{*c}, nil
}

// Validate implements Entity. A CREATE pipelines the id check and the goal's lookup; an UPDATE reads the goal (its
// start date bounds the date, and it must be live). The date is bounded by the push's UTC date + 1 day, as a goal's
// start date (goalcheckin.Facts.ClientToday).
func (GoalCheckinCodec) Validate(ctx context.Context, tx pgx.Tx, ws uuid.UUID, prev, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asGoalCheckin(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs a goal_checkin row"))
	}
	p, err := asGoalCheckin(prev)
	if err != nil {
		return nil, err
	}
	f := goalcheckin.Facts{Prev: p}
	if op == planner.OpCreate || op == planner.OpUpdate {
		now = micro(now)
		n.UpdatedAt = now
		f.ClientToday = now.AddDate(0, 0, 1).Format(time.DateOnly)
		var (
			gr             q.Goal
			goalErr, idErr error
		)
		fns := []func(*q.Queries) error{func(qs *q.Queries) error {
			gr, goalErr = qs.GetGoal(ctx, pgUUID(n.GoalID))
			return nil
		}}
		if op == planner.OpCreate {
			n.CreatedAt = now
			n.DeletedAt, n.TrashBatchID = nil, nil
			if p == nil {
				fns = append(fns, func(qs *q.Queries) error {
					_, idErr = qs.GetGoalCheckin(ctx, pgUUID(n.ID))
					return nil
				})
			}
		}
		if err := db.RunBatch(ctx, tx, fns...); err != nil {
			return nil, fmt.Errorf("validate goal_checkin: %w", err)
		}
		if op == planner.OpCreate && p == nil {
			if idErr == nil {
				return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.ID)
			}
			if !errors.Is(idErr, pgx.ErrNoRows) {
				return nil, fmt.Errorf("check goal_checkin id: %w", idErr)
			}
		}
		switch {
		case goalErr == nil:
			f.GoalFound, f.GoalLive, f.GoalSameWS = true, !gr.DeletedAt.Valid, goUUID(gr.WorkspaceID) == ws
			f.GoalStartDate = pbDatepg(gr.StartDate)
			f.GoalBySteps = gr.Measure == string(goal.MeasureSteps)
		case !errors.Is(goalErr, pgx.ErrNoRows):
			return nil, fmt.Errorf("load check-in goal: %w", goalErr)
		}
	}
	if e := goalcheckin.Validate(*n, op, f); e != nil {
		return nil, e
	}
	return GoalCheckinRow{*n}, nil
}

// MayCascade implements CascadeChecker.
func (GoalCheckinCodec) MayCascade(_, _ Row, _ planner.Op) bool { return false }

// Cascade implements Entity: a check-in has no dependents.
func (GoalCheckinCodec) Cascade(context.Context, pgx.Tx, uuid.UUID, Row, Row, planner.Op) ([]Out, error) {
	return nil, nil
}

// Write implements Entity.
func (c GoalCheckinCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter.
func (GoalCheckinCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error {
	c, err := asGoalCheckin(r)
	if err != nil || c == nil {
		return errors.Join(err, errors.New("entity: Write needs a goal_checkin row"))
	}
	if op == planner.OpPurge {
		if err := qs.DeleteGoalCheckin(ctx, pgUUID(c.ID)); err != nil {
			return fmt.Errorf("purge goal_checkin: %w", err)
		}
		return nil
	}
	if c.CreatedAt.IsZero() || c.UpdatedAt.IsZero() {
		return errors.New("entity: goal_checkin row has no created_at/updated_at")
	}
	if c.Source != goalcheckin.SourceManual {
		return fmt.Errorf("entity: goal_checkin %s has source %d", c.ID, c.Source)
	}
	date, err := pgDate(c.Date)
	if err != nil || !date.Valid {
		return errors.Join(err, fmt.Errorf("entity: goal_checkin %s has no date", c.ID))
	}
	if !existed {
		err = qs.InsertGoalCheckin(ctx, q.InsertGoalCheckinParams{
			ID: pgUUID(c.ID), WorkspaceID: pgUUID(c.WorkspaceID), GoalID: pgUUID(c.GoalID), Date: date, Value: c.Value,
			Source: checkinSourceDB, CreatedAt: pgTS(c.CreatedAt), UpdatedAt: pgTS(c.UpdatedAt),
		})
	} else {
		err = qs.UpdateGoalCheckin(ctx, q.UpdateGoalCheckinParams{
			ID: pgUUID(c.ID), Date: date, Value: c.Value, Source: checkinSourceDB, UpdatedAt: pgTS(c.UpdatedAt),
			DeletedAt: pgTSp(c.DeletedAt), TrashBatchID: pgUUIDp(c.TrashBatchID),
		})
	}
	if err != nil {
		return fmt.Errorf("write goal_checkin: %w", err)
	}
	return nil
}

// Encode implements Entity.
func (GoalCheckinCodec) Encode(r Row) ([]byte, error) {
	c, err := asGoalCheckin(r)
	if err != nil || c == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a goal_checkin row"))
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(ToPBGoalCheckin(*c))
}

// EncodeChange implements ChangeEncoder.
func (GoalCheckinCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	c, err := asGoalCheckin(r)
	if err != nil || c == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a goal_checkin row"))
	}
	m := ToPBGoalCheckin(*c)
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_GoalCheckin{GoalCheckin: m}
	return b, nil
}

// Restore implements Entity: a check-in has no batch of its own (its goal's restore brings it back).
func (GoalCheckinCodec) Restore(context.Context, pgx.Tx, uuid.UUID, uuid.UUID, uuid.UUID, time.Time) ([]Row, *planner.Error, error) {
	return nil, planner.Reject(planner.CodeInvalid, "a check-in is restored with its goal"), nil
}

// ToPBGoalCheckin converts a domain check-in to its protocol message.
func ToPBGoalCheckin(c goalcheckin.Checkin) *pb.GoalCheckin {
	return &pb.GoalCheckin{
		Id: c.ID.String(), WorkspaceId: c.WorkspaceID.String(), GoalId: c.GoalID.String(), Date: c.Date, Value: c.Value,
		Source: pb.CheckinSource(c.Source), CreatedAt: pbTSv(c.CreatedAt), UpdatedAt: pbTSv(c.UpdatedAt),
		DeletedAt: pbTS(c.DeletedAt), TrashBatchId: pbUUIDp(c.TrashBatchID),
	}
}

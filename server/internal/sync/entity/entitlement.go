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
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// EntitlementData is one account's access (billing spec §5.2, ADR 0064). The id is the user id; AccessUntil nil =
// no end (LIFETIME, UNLIMITED, an account with Chill); FullUntil is the end of the full version where the access goes
// on after it (ADR 0110), nil = full while there is access.
type EntitlementData struct {
	ID, WorkspaceID, UserID uuid.UUID
	Plan                    pb.Plan
	AccessUntil             *time.Time
	Renews, PaymentFailed   bool
	TrialEndsAt             *time.Time
	FullUntil               *time.Time
}

// EntitlementRow is the row type of the entitlement entity.
type EntitlementRow struct {
	EntitlementData
	CreatedAt, UpdatedAt time.Time
}

// ID implements Row.
func (r EntitlementRow) ID() uuid.UUID { return r.EntitlementData.ID }

// Kind implements Row.
func (EntitlementRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_ENTITLEMENT }

// EntitlementCodec is the Entity of kind entitlement: only the server writes it (WithSystem); every client
// mutation is CodeForbidden. It is never trashed and never purged: the row goes with the account (the
// database's cascades), as user_settings does.
type EntitlementCodec struct{}

var entitlementMask = maskRules{
	createOnly: set("user_id"),
	allowed:    set("plan", "access_until", "renews", "payment_failed", "trial_ends_at", "full_until"),
	owned:      set("id", "workspace_id", "updated_at"),
}

// entitlementPlans maps pb.Plan to the stored string (migration 00041's CHECK, 00058's year_pass, 00080's chill).
var entitlementPlans = newEnumMap(map[pb.Plan]string{
	pb.Plan_PLAN_TRIAL:       "trial",
	pb.Plan_PLAN_PRO_MONTHLY: "pro_monthly",
	pb.Plan_PLAN_PRO_YEARLY:  "pro_yearly",
	pb.Plan_PLAN_LIFETIME:    "lifetime",
	pb.Plan_PLAN_UNLIMITED:   "unlimited",
	pb.Plan_PLAN_YEAR_PASS:   "year_pass",
	pb.Plan_PLAN_CHILL:       "chill",
})

// Kind implements Entity.
func (EntitlementCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_ENTITLEMENT }

func asEntitlement(r Row) (*EntitlementRow, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case EntitlementRow:
		return &v, nil
	default:
		return nil, wrongRow("entitlement", r)
	}
}

func entitlementFromDB(r q.Entitlement) EntitlementRow {
	return EntitlementRow{
		EntitlementData: EntitlementData{
			ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), UserID: goUUID(r.UserID), Plan: entitlementPlans.pb(r.Plan),
			AccessUntil: goTSp(r.AccessUntil), Renews: r.Renews, PaymentFailed: r.PaymentFailed, TrialEndsAt: goTSp(r.TrialEndsAt),
			FullUntil: goTSp(r.FullUntil),
		},
		CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt),
	}
}

// Load implements Entity.
func (EntitlementCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetEntitlement(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load entitlement: %w", err)
	}
	if goUUID(r.WorkspaceID) != ws {
		return nil, false, nil
	}
	return entitlementFromDB(r), true, nil
}

// Merge implements Entity.
func (EntitlementCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	e := EntitlementRow{EntitlementData: EntitlementData{ID: id, WorkspaceID: ws}}
	if !create {
		c, err := asEntitlement(cur)
		if err != nil {
			return nil, err
		}
		e = *c
	}
	if pe := entitlementMask.check("entitlement", mask, create); pe != nil {
		return nil, pe
	}
	p, pe := patchAs[*pb.Entitlement]("entitlement", patch, mask)
	if pe != nil {
		return nil, pe
	}
	for _, path := range mask {
		switch path {
		case "user_id":
			u, err := parseUUID(path, p.GetUserId())
			if err != nil {
				return nil, planner.Reject(planner.CodeInvalid, "entitlement field %q: %v", path, err)
			}
			e.UserID = u
		case "plan":
			e.Plan = p.GetPlan()
		case "access_until", "trial_ends_at", "full_until":
			ts, dst := p.GetAccessUntil(), &e.AccessUntil
			switch path {
			case "trial_ends_at":
				ts, dst = p.GetTrialEndsAt(), &e.TrialEndsAt
			case "full_until":
				ts, dst = p.GetFullUntil(), &e.FullUntil
			}
			t, err := goTSpb(path, ts)
			if err != nil {
				return nil, planner.Reject(planner.CodeInvalid, "entitlement field %q: %v", path, err)
			}
			*dst = t
		case "renews":
			e.Renews = p.GetRenews()
		case "payment_failed":
			e.PaymentFailed = p.GetPaymentFailed()
		}
	}
	return e, nil
}

// SetTrash implements Entity: never trashed.
func (EntitlementCodec) SetTrash(Row, *time.Time, *uuid.UUID, time.Time) (Row, error) {
	return nil, neverTrashed("entitlement")
}

// Validate implements Entity.
func (EntitlementCodec) Validate(ctx context.Context, tx pgx.Tx, ws uuid.UUID, _, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asEntitlement(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs an entitlement row"))
	}
	if e := externalOp(ctx, "entitlement", op); e != nil {
		return nil, e
	}
	if op == planner.OpPurge {
		return nil, planner.Reject(planner.CodeInvalid, "entitlement rows are never purged: they go with the account")
	}
	id := n.EntitlementData.ID
	if n.UserID != id {
		return nil, planner.Reject(planner.CodeInvalid, "entitlement %s: the id must be its user's id, got user %s", id, n.UserID)
	}
	if entitlementPlans.db(n.Plan) == "" {
		return nil, planner.Reject(planner.CodeInvalid, "entitlement %s: unknown plan %v", id, n.Plan)
	}
	if op == planner.OpCreate {
		// The engine loads no prev for a CREATE: an id in use (in any workspace) or a workspace that already has its
		// row is a reject, not a constraint error.
		qs := q.New(tx)
		if _, err := qs.GetEntitlement(ctx, pgUUID(id)); err == nil {
			return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", id)
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("check entitlement id: %w", err)
		}
		if _, err := qs.GetEntitlementByWorkspace(ctx, pgUUID(ws)); err == nil {
			return nil, planner.Reject(planner.CodeInvalid, "workspace %s already has an entitlement", ws)
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("check workspace entitlement: %w", err)
		}
	}
	stamp(&n.CreatedAt, &n.UpdatedAt, op, now)
	return *n, nil
}

// MayCascade implements CascadeChecker.
func (EntitlementCodec) MayCascade(_, _ Row, _ planner.Op) bool { return false }

// Cascade implements Entity: none.
func (EntitlementCodec) Cascade(context.Context, pgx.Tx, uuid.UUID, Row, Row, planner.Op) ([]Out, error) {
	return nil, nil
}

// Write implements Entity.
func (c EntitlementCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter. A PURGE never gets here (Validate refuses it).
func (EntitlementCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error {
	e, err := asEntitlement(r)
	if err != nil || e == nil {
		return errors.Join(err, errors.New("entity: Write needs an entitlement row"))
	}
	switch {
	case op == planner.OpPurge:
		return errors.New("entity: entitlement rows are never purged")
	case !existed:
		err = qs.InsertEntitlement(ctx, q.InsertEntitlementParams{
			ID: pgUUID(e.EntitlementData.ID), WorkspaceID: pgUUID(e.WorkspaceID), UserID: pgUUID(e.UserID), Plan: entitlementPlans.db(e.Plan),
			AccessUntil: pgTSp(e.AccessUntil), Renews: e.Renews, PaymentFailed: e.PaymentFailed, TrialEndsAt: pgTSp(e.TrialEndsAt),
			FullUntil: pgTSp(e.FullUntil), CreatedAt: pgTS(e.CreatedAt), UpdatedAt: pgTS(e.UpdatedAt),
		})
	default:
		err = qs.UpdateEntitlement(ctx, q.UpdateEntitlementParams{
			ID: pgUUID(e.EntitlementData.ID), Plan: entitlementPlans.db(e.Plan), AccessUntil: pgTSp(e.AccessUntil), Renews: e.Renews,
			PaymentFailed: e.PaymentFailed, TrialEndsAt: pgTSp(e.TrialEndsAt), FullUntil: pgTSp(e.FullUntil), UpdatedAt: pgTS(e.UpdatedAt),
		})
	}
	if err != nil {
		return fmt.Errorf("write entitlement: %w", err)
	}
	return nil
}

// Encode implements Entity.
func (EntitlementCodec) Encode(r Row) ([]byte, error) {
	e, err := asEntitlement(r)
	if err != nil || e == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs an entitlement row"))
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(toPBEntitlement(*e))
}

// EncodeChange implements ChangeEncoder.
func (EntitlementCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	e, err := asEntitlement(r)
	if err != nil || e == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs an entitlement row"))
	}
	m := toPBEntitlement(*e)
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_Entitlement{Entitlement: m}
	return b, nil
}

// Restore implements Entity: never trashed.
func (EntitlementCodec) Restore(context.Context, pgx.Tx, uuid.UUID, uuid.UUID, uuid.UUID, time.Time) ([]Row, *planner.Error, error) {
	return nil, neverTrashed("entitlement"), nil
}

func toPBEntitlement(e EntitlementRow) *pb.Entitlement {
	return &pb.Entitlement{
		Id: e.EntitlementData.ID.String(), WorkspaceId: e.WorkspaceID.String(), UserId: e.UserID.String(), Plan: e.Plan,
		AccessUntil: pbTS(e.AccessUntil), Renews: e.Renews, PaymentFailed: e.PaymentFailed, TrialEndsAt: pbTS(e.TrialEndsAt),
		FullUntil: pbTS(e.FullUntil), UpdatedAt: pbTSv(e.UpdatedAt),
	}
}

// EntitlementToPB converts a stored row to its protocol message (bootstrap).
func EntitlementToPB(r q.Entitlement) *pb.Entitlement {
	return toPBEntitlement(entitlementFromDB(r))
}

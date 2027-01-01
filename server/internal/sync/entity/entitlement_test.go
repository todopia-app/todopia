package entity_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/planner"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

func wantPlannerCode(t *testing.T, err error, code planner.Code) {
	t.Helper()
	var pe *planner.Error
	if !errors.As(err, &pe) || pe.Code != code {
		t.Fatalf("got %v, want planner code %d", err, code)
	}
}

func TestEntitlementMergeMask(t *testing.T) {
	c := entity.EntitlementCodec{}
	ws, user := uuid.New(), uuid.New()
	until := time.Date(2026, 12, 18, 10, 0, 0, 123456789, time.UTC)
	patch := &pb.Entitlement{UserId: user.String(), Plan: pb.Plan_PLAN_PRO_YEARLY, AccessUntil: timestamppb.New(until),
		Renews: true, PaymentFailed: true, TrialEndsAt: timestamppb.New(until)}
	got, err := c.Merge(nil, patch, []string{"user_id", "plan", "access_until", "renews", "payment_failed", "trial_ends_at"}, ws, user)
	if err != nil {
		t.Fatal(err)
	}
	r := got.(entity.EntitlementRow)
	micro := until.Truncate(time.Microsecond)
	if r.ID() != user || r.WorkspaceID != ws || r.UserID != user || r.Plan != pb.Plan_PLAN_PRO_YEARLY || !r.Renews || !r.PaymentFailed ||
		r.AccessUntil == nil || !r.AccessUntil.Equal(micro) || r.TrialEndsAt == nil || !r.TrialEndsAt.Equal(micro) {
		t.Fatalf("merged row = %+v", r)
	}
	// An UPDATE that names access_until without a value clears it (no end).
	got, err = c.Merge(r, &pb.Entitlement{Plan: pb.Plan_PLAN_LIFETIME}, []string{"plan", "access_until", "renews"}, ws, user)
	if err != nil {
		t.Fatal(err)
	}
	if u := got.(entity.EntitlementRow); u.Plan != pb.Plan_PLAN_LIFETIME || u.AccessUntil != nil || u.Renews || !u.PaymentFailed {
		t.Fatalf("updated row = %+v", u)
	}
	for _, bad := range []struct {
		path   string
		create bool
	}{{"id", true}, {"workspace_id", true}, {"updated_at", false}, {"user_id", false}, {"created_at", true}, {"nope", false}} {
		var cur entity.Row
		if !bad.create {
			cur = r
		}
		if _, err := c.Merge(cur, patch, []string{bad.path}, ws, user); err == nil {
			t.Errorf("mask %q (create %v) was merged", bad.path, bad.create)
		} else {
			wantPlannerCode(t, err, planner.CodeInvalid)
		}
	}
}

// Validate refuses a client before it reads anything, and refuses trash ops to everyone.
func TestEntitlementValidateWhoMayWrite(t *testing.T) {
	c := entity.EntitlementCodec{}
	user := uuid.New()
	row := entity.EntitlementRow{EntitlementData: entity.EntitlementData{ID: user, WorkspaceID: uuid.New(), UserID: user, Plan: pb.Plan_PLAN_TRIAL}}
	client := entity.WithActor(context.Background(), user)
	for _, op := range []planner.Op{planner.OpCreate, planner.OpUpdate, planner.OpPurge} {
		_, err := c.Validate(client, nil, row.WorkspaceID, nil, row, op, time.Now())
		wantPlannerCode(t, err, planner.CodeForbidden)
	}
	sys := entity.WithSystem(context.Background())
	for _, op := range []planner.Op{planner.OpDelete, planner.OpRestore, planner.OpPurge} {
		_, err := c.Validate(sys, nil, row.WorkspaceID, row, row, op, time.Now())
		wantPlannerCode(t, err, planner.CodeInvalid)
	}
	if _, err := c.SetTrash(row, nil, nil, time.Now()); err == nil {
		t.Fatal("an entitlement was trashed")
	}
	// The pure checks come before the database: an UPDATE without a plan or with a foreign id needs no tx.
	noPlan := row
	noPlan.Plan = pb.Plan_PLAN_UNSPECIFIED
	_, err := c.Validate(sys, nil, row.WorkspaceID, row, noPlan, planner.OpUpdate, time.Now())
	wantPlannerCode(t, err, planner.CodeInvalid)
	foreign := row
	foreign.UserID = uuid.New()
	_, err = c.Validate(sys, nil, row.WorkspaceID, row, foreign, planner.OpUpdate, time.Now())
	wantPlannerCode(t, err, planner.CodeInvalid)
	now := time.Date(2026, 12, 4, 10, 0, 0, 999, time.UTC)
	got, err := c.Validate(sys, nil, row.WorkspaceID, row, row, planner.OpUpdate, now)
	if err != nil {
		t.Fatal(err)
	}
	if u := got.(entity.EntitlementRow).UpdatedAt; !u.Equal(now.Truncate(time.Microsecond)) {
		t.Fatalf("updated_at = %v, want %v", u, now.Truncate(time.Microsecond))
	}
}

// Every plan survives the stored string and back; the wire row carries no created_at.
func TestEntitlementToPB(t *testing.T) {
	user, ws := uuid.New(), uuid.New()
	at := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	ts := pgtype.Timestamptz{Time: at, Valid: true}
	stores := map[pb.Plan]string{pb.Plan_PLAN_TRIAL: "trial", pb.Plan_PLAN_PRO_MONTHLY: "pro_monthly",
		pb.Plan_PLAN_PRO_YEARLY: "pro_yearly", pb.Plan_PLAN_LIFETIME: "lifetime", pb.Plan_PLAN_UNLIMITED: "unlimited",
		pb.Plan_PLAN_YEAR_PASS: "year_pass", pb.Plan_PLAN_CHILL: "chill"}
	// Every plan the wire knows is stored (a new enum value without a mapping would read back as unspecified).
	for v := range pb.Plan_name {
		if p := pb.Plan(v); p != pb.Plan_PLAN_UNSPECIFIED && stores[p] == "" {
			t.Errorf("plan %s has no stored string", p)
		}
	}
	for plan, stored := range stores {
		got := entity.EntitlementToPB(q.Entitlement{ID: pgtype.UUID{Bytes: user, Valid: true}, WorkspaceID: pgtype.UUID{Bytes: ws, Valid: true},
			UserID: pgtype.UUID{Bytes: user, Valid: true}, Plan: stored, AccessUntil: ts, Renews: true, TrialEndsAt: pgtype.Timestamptz{},
			CreatedAt: ts, UpdatedAt: ts})
		want := &pb.Entitlement{Id: user.String(), WorkspaceId: ws.String(), UserId: user.String(), Plan: plan,
			AccessUntil: timestamppb.New(at), Renews: true, UpdatedAt: timestamppb.New(at)}
		if !proto.Equal(got, want) {
			t.Errorf("%s: got %v, want %v", stored, got, want)
		}
	}
}

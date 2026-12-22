//go:build integration

package engine_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/planner"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// The entitlement kind (billing spec §5.2, ADR 0064): one row per account, id = the user id, written only by the
// server through ApplySystemFn, change-logged and in the snapshot; every client mutation is refused.

const kindEnt = pb.EntityKind_ENTITY_KIND_ENTITLEMENT

func entCreate(user uuid.UUID, plan pb.Plan, until *time.Time) *pb.Mutation {
	e := &pb.Entitlement{UserId: user.String(), Plan: plan, TrialEndsAt: timestamppb.New(time.Date(2026, 11, 26, 10, 0, 0, 0, time.UTC))}
	if until != nil {
		e.AccessUntil = timestamppb.New(*until)
	}
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindEnt, Id: user.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("user_id", "plan", "access_until", "trial_ends_at"), Patch: &pb.Mutation_Entitlement{Entitlement: e}}
}

func entUpdate(user uuid.UUID, e *pb.Entitlement, paths ...string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindEnt, Id: user.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask(paths...), Patch: &pb.Mutation_Entitlement{Entitlement: e}}
}

func TestEntitlementClientWriteForbidden(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	until := e.clk.now().Add(14 * 24 * time.Hour)
	wantReject(t, e.apply(entCreate(e.user, pb.Plan_PLAN_LIFETIME, nil))[0], pb.RejectCode_REJECT_CODE_FORBIDDEN)
	if err := e.system(entCreate(e.user, pb.Plan_PLAN_TRIAL, &until)); err != nil {
		t.Fatal(err)
	}
	upd := entUpdate(e.user, &pb.Entitlement{Plan: pb.Plan_PLAN_LIFETIME}, "plan", "access_until")
	wantReject(t, e.apply(upd)[0], pb.RejectCode_REJECT_CODE_FORBIDDEN)
	// Never trashed, never purged: not by a client, not by the server (the row goes with the account).
	wantReject(t, e.apply(delMut(kindEnt, e.user, uuid.New()))[0], pb.RejectCode_REJECT_CODE_INVALID)
	if err := e.system(delMut(kindEnt, e.user, uuid.New())); err == nil {
		t.Fatal("the server trashed an entitlement")
	} else {
		wantCode(t, err, planner.CodeInvalid)
	}
	if err := e.system(purgeMut(kindEnt, e.user)); err == nil {
		t.Fatal("the server purged an entitlement")
	} else {
		wantCode(t, err, planner.CodeInvalid)
	}
	r, err := e.qs.GetEntitlement(e.ctx, pgu(e.user))
	if err != nil || r.Plan != "trial" || !r.AccessUntil.Valid || !r.AccessUntil.Time.Equal(until) {
		t.Fatalf("stored row = %+v (%v), want the server's trial untouched", r, err)
	}
	if n := len(e.changes(provisioned)); n != 1 {
		t.Fatalf("changes = %d, want only the server's create", n)
	}
}

func TestEntitlementSystemWriteInSnapshotAndDelta(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	until := e.clk.now().Add(14 * 24 * time.Hour)
	if err := e.system(entCreate(e.user, pb.Plan_PLAN_TRIAL, &until)); err != nil {
		t.Fatal(err)
	}
	created := e.clk.now()
	e.clk.set(created.Add(time.Hour))
	// Lifetime: access without an end (access_until cleared).
	if err := e.system(entUpdate(e.user, &pb.Entitlement{Plan: pb.Plan_PLAN_LIFETIME}, "plan", "access_until")); err != nil {
		t.Fatal(err)
	}
	want := &pb.Entitlement{Id: e.user.String(), WorkspaceId: e.ws.String(), UserId: e.user.String(), Plan: pb.Plan_PLAN_LIFETIME,
		TrialEndsAt: timestamppb.New(time.Date(2026, 11, 26, 10, 0, 0, 0, time.UTC)), UpdatedAt: timestamppb.New(e.clk.now())}

	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Entitlements) != 1 || !proto.Equal(snap.Entitlements[0], want) {
		t.Fatalf("snapshot entitlements = %v, want [%v]", snap.Entitlements, want)
	}
	if snap.SyncId != provisioned+2 {
		t.Fatalf("snapshot sync_id = %d, want %d", snap.SyncId, provisioned+2)
	}

	chs := e.changes(provisioned)
	if len(chs) != 2 {
		t.Fatalf("changes = %v, want the create and the update", chs)
	}
	c, u := chs[0], chs[1]
	if c.Entity != kindEnt || c.Op != pb.Op_OP_CREATE || c.EntityId != e.user.String() || c.GetEntitlement().GetPlan() != pb.Plan_PLAN_TRIAL ||
		!c.GetEntitlement().GetAccessUntil().AsTime().Equal(until) || !c.GetEntitlement().GetUpdatedAt().AsTime().Equal(created) {
		t.Fatalf("create change = %v", c)
	}
	if u.Entity != kindEnt || u.Op != pb.Op_OP_UPDATE || !proto.Equal(u.GetEntitlement(), want) {
		t.Fatalf("update change = %v, want row %v", u, want)
	}
	if len(e.pub.got) != 2 || e.pub.got[1][0].GetEntitlement() == nil {
		t.Fatalf("published = %v, want both changes delivered as deltas", e.pub.got)
	}
}

// The server's own mistakes are rejects, not constraint errors: an id that is not the user's, a second row for the
// account (in its workspace or another), a row without a plan.
func TestEntitlementOnePerWorkspace(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	m := entCreate(e.user, pb.Plan_PLAN_UNLIMITED, nil)
	m.Id = uuid.NewString()
	wantRefused(t, e.system(m), "the id must be its user's id")
	wantRefused(t, e.system(entCreate(e.user, pb.Plan_PLAN_UNSPECIFIED, nil)), "unknown plan")
	if err := e.system(entCreate(e.user, pb.Plan_PLAN_UNLIMITED, nil)); err != nil {
		t.Fatal(err)
	}
	wantRefused(t, e.system(entCreate(e.user, pb.Plan_PLAN_TRIAL, nil)), "already in use")
	wantRefused(t, e.system(entUpdate(e.user, &pb.Entitlement{}, "plan")), "unknown plan")
	// Another account's workspace cannot hold this account's row, nor reach it.
	e2 := e.otherWorkspace()
	wantRefused(t, e2.system(entCreate(e.user, pb.Plan_PLAN_TRIAL, nil)), "already in use")
	if err := e2.system(entCreate(e2.user, pb.Plan_PLAN_TRIAL, nil)); err != nil {
		t.Fatal(err)
	}
	if err := e2.system(entUpdate(e.user, &pb.Entitlement{Plan: pb.Plan_PLAN_LIFETIME}, "plan")); err == nil {
		t.Fatal("a workspace updated another account's entitlement")
	} else {
		wantCode(t, err, planner.CodeNotFound)
	}
}

func wantRefused(t *testing.T, err error, msg string) {
	t.Helper()
	var pe *planner.Error
	if !errors.As(err, &pe) || pe.Code != planner.CodeInvalid || !strings.Contains(pe.Message, msg) {
		t.Fatalf("got %v, want an INVALID reject saying %q", err, msg)
	}
}

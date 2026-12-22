//go:build integration

package engine_test

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/timestamppb"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// The push gate (billing spec §5.3, ADR 0064): a workspace without access (its entitlement's access_until at or
// before the engine's clock) has its user_settings mutations applied and every other mutation refused with
// PAYMENT_REQUIRED: nothing written, nothing logged, not recorded for dedupe, so the held mutation is accepted under
// the same client_mut_id once access returns. No row, or an access_until of NULL, is access.

// expire gives the workspace a trial that ended an hour ago.
func (e *env) expire() {
	e.t.Helper()
	until := e.clk.now().Add(-time.Hour)
	if err := e.system(entCreate(e.user, pb.Plan_PLAN_TRIAL, &until)); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) appliedCount(cmid string) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM applied_mutation WHERE client_mut_id = $1`, cmid).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func TestPushNoAccessRejectsData(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.expire()
	before := e.lastSync()
	task := uuid.New()
	m := newTaskMut(task, e.inbox(), "held", "a")
	wantReject(t, e.apply(m)[0], pb.RejectCode_REJECT_CODE_PAYMENT_REQUIRED)
	if e.exists(task) {
		t.Fatal("a refused task was written")
	}
	if got := e.lastSync(); got != before {
		t.Fatalf("last_sync_id = %d, want %d: a refused push logged a change", got, before)
	}
	if chs := e.changes(before); len(chs) != 0 {
		t.Fatalf("changes after the refusal = %v, want none", chs)
	}
	if n := e.appliedCount(m.ClientMutId); n != 0 {
		t.Fatalf("applied_mutation rows = %d, want none: PAYMENT_REQUIRED is not a final result", n)
	}
	if len(e.pub.got) != 1 { // only the server's entitlement create
		t.Fatalf("published = %v, want nothing from the refused push", e.pub.got)
	}

	// Access ends at access_until itself: a row ending exactly now is no access.
	e2 := e.otherWorkspace()
	now := e.clk.now()
	if err := e2.system(entCreate(e2.user, pb.Plan_PLAN_PRO_MONTHLY, &now)); err != nil {
		t.Fatal(err)
	}
	wantReject(t, e2.apply(newListMut(uuid.New(), "l", "a"))[0], pb.RejectCode_REJECT_CODE_PAYMENT_REQUIRED)
}

func TestPushNoAccessAppliesSettings(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.expire()
	s := e.settings()
	task := uuid.New()
	res := e.apply(
		newTaskMut(task, e.inbox(), "held", "a"),
		settingsMut(s.Id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 1}, "week_start"),
	)
	wantReject(t, res[0], pb.RejectCode_REJECT_CODE_PAYMENT_REQUIRED)
	if id := ackID(t, res[1]); id != e.lastSync() {
		t.Fatalf("settings ack sync_id = %d, want the workspace's last %d", id, e.lastSync())
	}
	if got := e.settings(); got.WeekStart != 1 {
		t.Fatalf("settings week_start = %d, want 1", got.WeekStart)
	}
	if e.exists(task) {
		t.Fatal("a refused task was written")
	}
}

// A mutation applied before access ended keeps its stored result on a resend: dedupe runs before the gate.
func TestPushNoAccessResendGetsStoredResult(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	m := newTaskMut(uuid.New(), e.inbox(), "before", "a")
	id := ackID(t, e.apply(m)[0])
	e.expire()
	if got := ackID(t, e.apply(m)[0]); got != id {
		t.Fatalf("resend ack sync_id = %d, want the stored %d", got, id)
	}
}

func TestPushAccessRestoredAccepts(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.expire()
	task := uuid.New()
	m := newTaskMut(task, e.inbox(), "held", "a")
	wantReject(t, e.apply(m)[0], pb.RejectCode_REJECT_CODE_PAYMENT_REQUIRED)

	// The payment moves access_until into the future; the held mutation is resent unchanged.
	paid := e.clk.now().Add(30 * 24 * time.Hour)
	if err := e.system(entUpdate(e.user, &pb.Entitlement{Plan: pb.Plan_PLAN_PRO_MONTHLY, AccessUntil: timestamppb.New(paid)}, "plan", "access_until")); err != nil {
		t.Fatal(err)
	}
	if id := ackID(t, e.apply(m)[0]); id != e.lastSync() {
		t.Fatalf("ack sync_id = %d, want %d", id, e.lastSync())
	}
	if !e.exists(task) {
		t.Fatal("the restored push did not write the task")
	}
	if n := e.appliedCount(m.ClientMutId); n != 1 {
		t.Fatalf("applied_mutation rows = %d, want 1", n)
	}

	// Lifetime: access_until NULL is access whatever the clock says.
	if err := e.system(entUpdate(e.user, &pb.Entitlement{Plan: pb.Plan_PLAN_LIFETIME}, "plan", "access_until")); err != nil {
		t.Fatal(err)
	}
	e.clk.set(paid.Add(365 * 24 * time.Hour))
	ackID(t, e.apply(newTaskMut(uuid.New(), e.inbox(), "lifetime", "b"))[0])
}

func TestPushMissingEntitlementAccepts(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	task := uuid.New()
	ackID(t, e.apply(newTaskMut(task, e.inbox(), "free", "a"))[0])
	if !e.exists(task) {
		t.Fatal("task not written")
	}
}

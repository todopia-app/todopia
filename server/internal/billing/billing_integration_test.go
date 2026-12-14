//go:build integration

package billing_test

import (
	"context"
	"errors"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/billing"
	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/oauth"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

type recPub struct {
	mu        sync.Mutex
	published int
}

func (p *recPub) Publish(uuid.UUID, []*pb.Change) { p.mu.Lock(); p.published++; p.mu.Unlock() }
func (*recPub) Reset(uuid.UUID)                   {}

const day = 24 * time.Hour

type env struct {
	t    *testing.T
	ctx  context.Context
	pool *pgxpool.Pool
	qs   *q.Queries
	clk  *clock
	pub  *recPub
	eng  *engine.Engine
	on   *billing.Service // billing on, a 14-day trial
	off  *billing.Service // billing off
}

func newEnv(t *testing.T) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	e := &env{t: t, ctx: context.Background(), pool: pool, qs: q.New(pool), pub: &recPub{},
		clk: &clock{t: time.Date(2026, 12, 4, 10, 0, 0, 123456000, time.UTC)}}
	e.eng = engine.New(pool, entity.Default(entity.Options{}), e.pub, e.clk.now)
	e.on = billing.New(billing.Deps{Pool: pool, Engine: e.eng, Now: e.clk.now, Config: &config.Billing{Env: "sandbox", TrialDays: 14}})
	e.off = billing.New(billing.Deps{Pool: pool, Engine: e.eng, Now: e.clk.now})
	return e
}

// signUp creates an account the way identity does, with cmd/server's CreateWorkspace hook: the engine's
// workspace, then svc.StartTx, in the account's transaction.
func (e *env) signUp(svc *billing.Service, email string) (user, ws uuid.UUID) {
	e.t.Helper()
	accounts := account.New(account.Deps{Pool: e.pool, Sessions: session.NewStore(e.pool, e.clk.now), Grants: grant.NewStore(e.pool, e.clk.now),
		CreateWorkspace: func(ctx context.Context, tx pgx.Tx, u uuid.UUID) (uuid.UUID, error) {
			ws, err := e.eng.CreatePersonalWorkspaceTx(ctx, tx, u)
			if err != nil {
				return uuid.Nil, err
			}
			return ws, svc.StartTx(ctx, tx, u, ws)
		}})
	res, err := accounts.OAuthSignIn(e.ctx, "google", oauth.Claims{Subject: "sub-" + email, Email: email}, attribution.Touch{})
	if err != nil {
		e.t.Fatal(err)
	}
	return res.Me.UserID, res.Me.WorkspaceID
}

// existing creates an account as before billing: its workspace and no billing rows.
func (e *env) existing(email string) (user, ws uuid.UUID) {
	e.t.Helper()
	user = uuid.New()
	if _, err := e.qs.CreateUser(e.ctx, q.CreateUserParams{ID: pgu(user), Email: email}); err != nil {
		e.t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspace(e.ctx, user)
	if err != nil {
		e.t.Fatal(err)
	}
	return user, ws
}

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func (e *env) ent(user uuid.UUID) (q.Entitlement, bool) {
	e.t.Helper()
	r, err := e.qs.GetEntitlement(e.ctx, pgu(user))
	if errors.Is(err, pgx.ErrNoRows) {
		return q.Entitlement{}, false
	}
	if err != nil {
		e.t.Fatal(err)
	}
	return r, true
}

func (e *env) account(user uuid.UUID) (q.BillingAccount, bool) {
	e.t.Helper()
	r, err := e.qs.GetBillingAccount(e.ctx, pgu(user))
	if errors.Is(err, pgx.ErrNoRows) {
		return q.BillingAccount{}, false
	}
	if err != nil {
		e.t.Fatal(err)
	}
	return r, true
}

// lastSyncID is the workspace's last_sync_id; changes the count of its change log.
func (e *env) lastSyncID(ws uuid.UUID) int64 {
	e.t.Helper()
	var n int64
	if err := e.pool.QueryRow(e.ctx, "SELECT last_sync_id FROM workspace WHERE id = $1", ws).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func (e *env) changes(ws uuid.UUID) int64 {
	e.t.Helper()
	var n int64
	if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM changes WHERE workspace_id = $1", ws).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func wantTrial(t *testing.T, r q.Entitlement, until time.Time) {
	t.Helper()
	if r.Plan != "trial" || !r.AccessUntil.Valid || !r.AccessUntil.Time.Equal(until) || !r.TrialEndsAt.Valid ||
		!r.TrialEndsAt.Time.Equal(until) || r.Renews || r.PaymentFailed {
		t.Fatalf("entitlement = %+v, want a trial until %v", r, until)
	}
}

func wantUnlimited(t *testing.T, r q.Entitlement) {
	t.Helper()
	if r.Plan != "unlimited" || r.AccessUntil.Valid || r.TrialEndsAt.Valid || r.Renews || r.PaymentFailed {
		t.Fatalf("entitlement = %+v, want unlimited", r)
	}
}

func TestSignUpStartsTrial(t *testing.T) {
	e := newEnv(t)
	user, ws := e.signUp(e.on, "new@example.test")
	trialEnd := e.clk.now().Truncate(time.Microsecond).Add(14 * day)

	snap, err := e.eng.Bootstrap(e.ctx, ws)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.GetEntitlements()) != 1 {
		t.Fatalf("snapshot entitlements = %v, want the account's one", snap.GetEntitlements())
	}
	got := snap.GetEntitlements()[0]
	if got.GetId() != user.String() || got.GetUserId() != user.String() || got.GetWorkspaceId() != ws.String() ||
		got.GetPlan() != pb.Plan_PLAN_TRIAL || !got.GetAccessUntil().AsTime().Equal(trialEnd) ||
		!got.GetTrialEndsAt().AsTime().Equal(trialEnd) || got.GetRenews() || got.GetPaymentFailed() {
		t.Fatalf("snapshot entitlement = %v, want a trial until %v", got, trialEnd)
	}
	// The row is provisioned like the Inbox and the settings: the third change, sync_id gapless.
	if snap.GetSyncId() != 3 || e.lastSyncID(ws) != 3 || e.changes(ws) != 3 {
		t.Fatalf("sync id = %d (stored %d), changes = %d; want 3, 3", snap.GetSyncId(), e.lastSyncID(ws), e.changes(ws))
	}
	pull, err := e.eng.Pull(e.ctx, ws, 2, 10)
	if err != nil {
		t.Fatal(err)
	}
	if cs := pull.GetChanges(); len(cs) != 1 || cs[0].GetSyncId() != 3 || cs[0].GetEntity() != pb.EntityKind_ENTITY_KIND_ENTITLEMENT ||
		cs[0].GetOp() != pb.Op_OP_CREATE || cs[0].GetEntitlement().GetPlan() != pb.Plan_PLAN_TRIAL {
		t.Fatalf("pull since 2 = %v, want the entitlement's CREATE at 3", cs)
	}
	a, ok := e.account(user)
	if !ok || a.Source != "signup" || !a.TrialEndsAt.Time.Equal(trialEnd) || a.CompLifetime || a.PaddleCustomerID.Valid ||
		!a.CreatedAt.Time.Equal(e.clk.now().Truncate(time.Microsecond)) {
		t.Fatalf("billing_account = %+v (%v), want a sign-up's with the trial's end", a, ok)
	}
}

func TestSignUpOffIsUnlimited(t *testing.T) {
	e := newEnv(t)
	user, ws := e.signUp(e.off, "self@example.test")
	r, ok := e.ent(user)
	if !ok {
		t.Fatal("no entitlement row")
	}
	wantUnlimited(t, r)
	if _, ok := e.account(user); ok {
		t.Fatal("billing off wrote a billing_account row")
	}
	if e.lastSyncID(ws) != 3 || e.changes(ws) != 3 {
		t.Fatalf("sync id = %d, changes = %d; want 3, 3", e.lastSyncID(ws), e.changes(ws))
	}
}

func TestReconcileExistingAccounts(t *testing.T) {
	e := newEnv(t)
	older, olderWS := e.existing("older@example.test") // before billing: no rows at all
	selfHosted, _ := e.existing("off@example.test")
	if err := e.off.Reconcile(e.ctx); err != nil { // an off period: UNLIMITED rows, no billing_account
		t.Fatal(err)
	}
	r, _ := e.ent(selfHosted)
	wantUnlimited(t, r)
	signedUp, _ := e.signUp(e.on, "trial@example.test")
	signUpEnd := e.clk.now().Truncate(time.Microsecond).Add(14 * day)

	e.clk.add(3 * day) // the first billing-on start
	start := e.clk.now().Truncate(time.Microsecond)
	if err := e.on.Reconcile(e.ctx); err != nil {
		t.Fatal(err)
	}
	for _, u := range []uuid.UUID{older, selfHosted} {
		r, ok := e.ent(u)
		if !ok {
			t.Fatalf("%s: no entitlement", u)
		}
		wantTrial(t, r, start.Add(14*day))
		a, ok := e.account(u)
		if !ok || a.Source != "reconcile" || !a.TrialEndsAt.Time.Equal(start.Add(14*day)) {
			t.Fatalf("%s: billing_account = %+v (%v), want the reconcile's", u, a, ok)
		}
	}
	// An account that signed up with billing on keeps its trial.
	r, _ = e.ent(signedUp)
	wantTrial(t, r, signUpEnd)
	if a, _ := e.account(signedUp); a.Source != "signup" {
		t.Fatalf("signed-up account's source = %q", a.Source)
	}

	// Idempotent: a second start writes nothing.
	before, pubs := e.lastSyncID(olderWS), e.pub.published
	e.clk.add(day)
	if err := e.on.Reconcile(e.ctx); err != nil {
		t.Fatal(err)
	}
	if e.lastSyncID(olderWS) != before || e.pub.published != pubs {
		t.Fatalf("a second reconcile wrote: sync id %d → %d, publishes %d → %d", before, e.lastSyncID(olderWS), pubs, e.pub.published)
	}
}

func TestReconcileOffMakesUnlimited(t *testing.T) {
	e := newEnv(t)
	trial, trialWS := e.signUp(e.on, "trial@example.test")
	comped, _ := e.signUp(e.on, "comp@example.test")
	if err := e.on.GrantLifetime(e.ctx, "comp@example.test"); err != nil {
		t.Fatal(err)
	}
	bare, _ := e.existing("bare@example.test")

	if err := e.off.Reconcile(e.ctx); err != nil {
		t.Fatal(err)
	}
	for _, u := range []uuid.UUID{trial, comped, bare} {
		r, ok := e.ent(u)
		if !ok {
			t.Fatalf("%s: no entitlement", u)
		}
		wantUnlimited(t, r)
	}
	// The billing facts stay for a later billing-on start; off writes none.
	if a, ok := e.account(trial); !ok || a.Source != "signup" {
		t.Fatalf("trial's billing_account = %+v (%v), want it kept", a, ok)
	}
	if _, ok := e.account(bare); ok {
		t.Fatal("billing off wrote a billing_account row")
	}
	before := e.lastSyncID(trialWS)
	if err := e.off.Reconcile(e.ctx); err != nil {
		t.Fatal(err)
	}
	if e.lastSyncID(trialWS) != before {
		t.Fatal("a second off reconcile wrote")
	}

	// Billing on again: the trial comes back (its end as stored), the comp stays a lifetime.
	if err := e.on.Reconcile(e.ctx); err != nil {
		t.Fatal(err)
	}
	a, _ := e.account(trial)
	r, _ := e.ent(trial)
	wantTrial(t, r, a.TrialEndsAt.Time)
	if r, _ := e.ent(comped); r.Plan != "lifetime" || r.AccessUntil.Valid {
		t.Fatalf("comped = %+v, want lifetime", r)
	}
}

func TestRecomputeWritesOnlyOnChange(t *testing.T) {
	e := newEnv(t)
	user, ws := e.signUp(e.on, "sub@example.test")
	before, pubs := e.lastSyncID(ws), e.pub.published
	if err := e.on.Recompute(e.ctx, user); err != nil {
		t.Fatal(err)
	}
	if e.lastSyncID(ws) != before || e.pub.published != pubs {
		t.Fatal("an unchanged recompute wrote a change")
	}

	periodEnd := e.clk.now().Truncate(time.Microsecond).Add(30 * day)
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO billing_subscription
		(paddle_subscription_id, user_id, product, status, period_ends_at, last_event_at) VALUES ('sub_1', $1, 'pro-monthly', 'active', $2, $3)`,
		user, periodEnd, e.clk.now()); err != nil {
		t.Fatal(err)
	}
	if err := e.on.Recompute(e.ctx, user); err != nil {
		t.Fatal(err)
	}
	r, _ := e.ent(user)
	if r.Plan != "pro_monthly" || !r.AccessUntil.Time.Equal(periodEnd) || !r.Renews || r.PaymentFailed || !r.TrialEndsAt.Valid {
		t.Fatalf("entitlement = %+v, want pro_monthly until %v renewing", r, periodEnd)
	}
	if e.lastSyncID(ws) != before+1 || e.pub.published != pubs+1 {
		t.Fatalf("sync id %d → %d, publishes %d → %d; want one change", before, e.lastSyncID(ws), pubs, e.pub.published)
	}
	pull, err := e.eng.Pull(e.ctx, ws, uint64(before), 10)
	if err != nil {
		t.Fatal(err)
	}
	if cs := pull.GetChanges(); len(cs) != 1 || cs[0].GetOp() != pb.Op_OP_UPDATE || cs[0].GetEntitlement().GetPlan() != pb.Plan_PLAN_PRO_MONTHLY {
		t.Fatalf("pull = %v, want one UPDATE to pro_monthly", cs)
	}

	e.clk.add(time.Hour)
	if err := e.on.Recompute(e.ctx, user); err != nil {
		t.Fatal(err)
	}
	if e.lastSyncID(ws) != before+1 {
		t.Fatal("a second, unchanged recompute wrote a change")
	}

	// past_due: the grace and the flag, one more change.
	if _, err := e.pool.Exec(e.ctx, `UPDATE billing_subscription SET status = 'past_due' WHERE paddle_subscription_id = 'sub_1'`); err != nil {
		t.Fatal(err)
	}
	if err := e.on.Recompute(e.ctx, user); err != nil {
		t.Fatal(err)
	}
	r, _ = e.ent(user)
	if r.Plan != "pro_monthly" || !r.AccessUntil.Time.Equal(periodEnd.Add(72*time.Hour)) || !r.PaymentFailed || e.lastSyncID(ws) != before+2 {
		t.Fatalf("past_due: %+v, sync id %d", r, e.lastSyncID(ws))
	}

	// An account without a row (created before billing, before a reconcile) gets one.
	bare, _ := e.existing("bare@example.test")
	if err := e.on.Recompute(e.ctx, bare); err != nil {
		t.Fatal(err)
	}
	if r, ok := e.ent(bare); !ok || r.Plan != "trial" {
		t.Fatalf("bare = %+v (%v), want a trial", r, ok)
	}
	if a, ok := e.account(bare); !ok || a.Source != "reconcile" {
		t.Fatalf("bare billing_account = %+v (%v)", a, ok)
	}
}

func TestGrantLifetime(t *testing.T) {
	e := newEnv(t)
	user, ws := e.signUp(e.on, "friend@example.test")
	before := e.lastSyncID(ws)
	if err := e.on.GrantLifetime(e.ctx, "  Friend@Example.TEST "); err != nil {
		t.Fatal(err)
	}
	r, _ := e.ent(user)
	if r.Plan != "lifetime" || r.AccessUntil.Valid || r.Renews || r.PaymentFailed {
		t.Fatalf("entitlement = %+v, want lifetime", r)
	}
	if a, _ := e.account(user); !a.CompLifetime {
		t.Fatal("comp_lifetime not set")
	}
	if e.lastSyncID(ws) != before+1 {
		t.Fatalf("sync id %d → %d, want one change", before, e.lastSyncID(ws))
	}
	// Again: nothing changes.
	if err := e.on.GrantLifetime(e.ctx, "friend@example.test"); err != nil || e.lastSyncID(ws) != before+1 {
		t.Fatalf("second grant: %v, sync id %d", err, e.lastSyncID(ws))
	}
	// An account from before billing gets its billing row and the lifetime.
	bare, _ := e.existing("bare@example.test")
	if err := e.on.GrantLifetime(e.ctx, "bare@example.test"); err != nil {
		t.Fatal(err)
	}
	if r, _ := e.ent(bare); r.Plan != "lifetime" {
		t.Fatalf("bare = %+v, want lifetime", r)
	}
	if a, ok := e.account(bare); !ok || !a.CompLifetime || a.Source != "reconcile" {
		t.Fatalf("bare billing_account = %+v (%v)", a, ok)
	}

	if err := e.on.GrantLifetime(e.ctx, "nobody@example.test"); !errors.Is(err, billing.ErrUnknownUser) {
		t.Fatalf("unknown address: %v, want ErrUnknownUser", err)
	}
	if err := e.off.GrantLifetime(e.ctx, "friend@example.test"); !errors.Is(err, billing.ErrBillingOff) {
		t.Fatalf("billing off: %v, want ErrBillingOff", err)
	}
}

// Reconcile writes in the account's own workspace (its entitlement's), as Recompute does, not in whichever personal
// workspace a list query names: here an older personal workspace without the row is listed first.
func TestReconcileUsesTheEntitlementsWorkspace(t *testing.T) {
	e := newEnv(t)
	user, ws := e.existing("two@example.test")
	if err := e.off.Reconcile(e.ctx); err != nil {
		t.Fatal(err)
	}
	older := uuid.New()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO workspace (id, name, kind, owner_id, created_at)
		VALUES ($1, 'older', 'personal', $2, now() - interval '1 day')`, older, user); err != nil {
		t.Fatal(err)
	}
	before, olderBefore := e.lastSyncID(ws), e.lastSyncID(older)

	if err := e.on.Reconcile(e.ctx); err != nil {
		t.Fatal(err)
	}
	r, ok := e.ent(user)
	if !ok || r.Plan != "trial" || uuid.UUID(r.WorkspaceID.Bytes) != ws {
		t.Fatalf("entitlement = %+v (%v), want a trial in %s", r, ok, ws)
	}
	if e.lastSyncID(ws) != before+1 || e.lastSyncID(older) != olderBefore {
		t.Fatalf("sync ids: own %d → %d, older %d → %d; want the change in the own workspace only",
			before, e.lastSyncID(ws), olderBefore, e.lastSyncID(older))
	}
}

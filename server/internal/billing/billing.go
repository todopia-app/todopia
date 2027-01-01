package billing

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/billing/access"
	"todopia/server/internal/billing/dodo"
	"todopia/server/internal/billing/paddle"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/mail"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/site"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// ErrBillingOff is a billing action (a comp) asked of a server with billing off: every account is UNLIMITED.
var ErrBillingOff = errors.New("billing: billing is off (every account is unlimited)")

// ErrUnknownUser is an e-mail address that names no account.
var ErrUnknownUser = errors.New("billing: no account with that email address")

// Deps are the Service's collaborators.
type Deps struct {
	Pool   *pgxpool.Pool
	Engine *engine.Engine
	// Config is config.Config.Billing: nil = billing off.
	Config *config.Billing
	// Now is the clock (time.Now when nil).
	Now func() time.Time
	// Log gets ids and counts only (slog.Default when nil).
	Log *slog.Logger
	// Paddle is the API client (PaddleClient(Config)); the checkout, the portal, the switch and a Lifetime's cancel of
	// a running subscription need it.
	Paddle *paddle.Client
	// Dodo is the API client of the second site's till (DodoClient(Config)); nil = that till is off.
	Dodo *dodo.Client
	// Mail sends the one mail of a purchase made before there is an account, in the name of PayFirstSite, the site that
	// sells that way; without either no such mail goes.
	Mail         mail.Sender
	PayFirstSite site.Site
	// Funnel records the checkout, the payments and the refunds (NopFunnel when nil).
	Funnel FunnelRecorder
}

// Service is the billing block's core: the trial's start, the entitlement's recompute, the start's reconcile, the
// comp, the checkout and Paddle's events.
type Service struct {
	d Deps
	// dodoShut: Dodo's products are not what this server sells (CheckDodo): its till opens no checkout.
	dodoShut atomic.Bool
	// offer caches the Lifetime ladder's count for the public offer (offerTTL).
	offer struct {
		mu   sync.Mutex
		at   time.Time
		sold int
		ok   bool
	}
}

// PaddleClient is the Paddle client of b: the API at b.APIBase when set (a fake Paddle in e2e), else b.Env's.
func PaddleClient(b *config.Billing) *paddle.Client {
	if b.APIBase != "" {
		return paddle.NewAt(b.APIBase, b.APIKey, nil)
	}
	return paddle.New(b.Env, b.APIKey, nil)
}

// New builds a Service.
func New(d Deps) *Service {
	if d.Now == nil {
		d.Now = time.Now
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Funnel == nil {
		d.Funnel = NopFunnel{}
	}
	return &Service{d: d}
}

// Enabled reports whether billing is on.
func (s *Service) Enabled() bool { return s.d.Config != nil }

// now is the clock in UTC, cut to the microseconds Postgres stores, so a computed row compares equal to its stored
// self.
func (s *Service) now() time.Time { return s.d.Now().UTC().Truncate(time.Microsecond) }

func (s *Service) trialEnd(now time.Time) time.Time { return now.AddDate(0, 0, s.d.Config.TrialDays) }

// StartTx starts a new account's billing inside identity's account-creation transaction, after the engine's
// CreatePersonalWorkspaceTx (cmd/server's CreateWorkspace hook): billing on, a billing_account (source signup, the
// trial until now + TrialDays) and the TRIAL entitlement; off, the UNLIMITED entitlement alone. The row is
// provisioned as the workspace's next change (Engine.ProvisionTx), so the first snapshot has it.
func (s *Service) StartTx(ctx context.Context, tx pgx.Tx, userID, ws uuid.UUID) error {
	return s.start(ctx, tx, userID, ws, false)
}

// StartPayFirstTx is StartTx for an account of a site that sells before there is an account (ADR 0111): no trial (source
// pay_first, the trial's end is now). Where Chill is not sold there is nothing to pay first, and it is StartTx.
func (s *Service) StartPayFirstTx(ctx context.Context, tx pgx.Tx, userID, ws uuid.UUID) error {
	return s.start(ctx, tx, userID, ws, s.PayFirst(true))
}

// PayFirst reports whether a site that wants to sell before there is an account (site.Site.PayFirst) does: only where its
// till sells Chill.
func (s *Service) PayFirst(site bool) bool { return site && s.sells(s.d.PayFirstSite.Till) }

func (s *Service) start(ctx context.Context, tx pgx.Tx, userID, ws uuid.UUID, payFirst bool) error {
	now := s.now()
	f := access.Facts{Enabled: s.Enabled()}
	if f.Enabled {
		source := "signup"
		f.TrialEndsAt = s.trialEnd(now)
		if payFirst {
			source, f.TrialEndsAt = "pay_first", now
		}
		if _, err := q.New(tx).InsertBillingAccount(ctx, q.InsertBillingAccountParams{
			UserID: pgUUID(userID), TrialEndsAt: pgTS(f.TrialEndsAt), Source: source, CreatedAt: pgTS(now),
		}); err != nil {
			return fmt.Errorf("billing: insert billing account: %w", err)
		}
		qs := q.New(tx)
		if err := s.takeWaiting(ctx, qs, userID); err != nil {
			return err
		}
		if err := s.facts(ctx, qs, userID, &f); err != nil {
			return err
		}
	}
	row := entity.EntitlementRow{EntitlementData: rowOf(userID, ws, f, access.Compute(f)), CreatedAt: now, UpdatedAt: now}
	if err := s.d.Engine.ProvisionTx(ctx, tx, ws, row); err != nil {
		return fmt.Errorf("billing: provision entitlement: %w", err)
	}
	return nil
}

// Recompute computes the account's entitlement from its billing facts and writes it through the sync engine
// (Engine.ApplySystemFn) only when it differs from the stored row: an UPDATE of the changed fields, or a CREATE when
// the account has none. Billing on, an account without a billing_account row gets one first (source reconcile, the
// trial from now).
func (s *Service) Recompute(ctx context.Context, userID uuid.UUID) error {
	ws, err := s.workspaceOf(ctx, userID)
	if err != nil {
		return err
	}
	return s.recompute(ctx, userID, ws, nil)
}

// Reconcile brings every account's entitlement in line with the billing switch at start (billing spec §5.2, ruling
// R5). Billing on: every account without a billing_account row gets one (source reconcile, the trial until now +
// TrialDays) and every account without an entitlement or with an UNLIMITED one (an off period's) is recomputed.
// Billing off: every account without an entitlement or with any other plan becomes UNLIMITED; the billing rows stay
// for a later billing-on start. An account's failure stops the run and is returned.
func (s *Service) Reconcile(ctx context.Context) error {
	qs := q.New(s.d.Pool)
	var todo []uuid.UUID
	seen := map[uuid.UUID]bool{}
	// The lists name a personal workspace; the recompute writes in the account's own (workspaceOf: its
	// entitlement's first), as Recompute does.
	add := func(user pgtype.UUID) {
		u := uuid.UUID(user.Bytes)
		if !seen[u] {
			seen[u] = true
			todo = append(todo, u)
		}
	}
	missing, err := qs.UsersWithoutEntitlement(ctx)
	if err != nil {
		return fmt.Errorf("billing: accounts without an entitlement: %w", err)
	}
	for _, r := range missing {
		add(r.UserID)
	}
	if s.Enabled() {
		noAccount, err := qs.UsersWithoutBillingAccount(ctx)
		if err != nil {
			return fmt.Errorf("billing: accounts without billing: %w", err)
		}
		for _, r := range noAccount {
			add(r.UserID)
		}
		unlimited, err := qs.UnlimitedEntitlements(ctx)
		if err != nil {
			return fmt.Errorf("billing: unlimited entitlements: %w", err)
		}
		for _, r := range unlimited {
			add(r.UserID)
		}
	} else {
		limited, err := qs.EntitlementsNotUnlimited(ctx)
		if err != nil {
			return fmt.Errorf("billing: entitlements not unlimited: %w", err)
		}
		for _, r := range limited {
			add(r.UserID)
		}
	}
	for _, user := range todo {
		if err := s.Recompute(ctx, user); err != nil {
			return fmt.Errorf("billing: reconcile account %s: %w", user, err)
		}
	}
	if len(todo) > 0 {
		s.d.Log.Info("billing reconcile", "enabled", s.Enabled(), "accounts", len(todo))
	}
	return nil
}

// GrantLifetime comps a Lifetime to the account with this e-mail address (worker billing-grant): comp_lifetime on
// its billing_account (made first when missing), then the recompute. ErrBillingOff when billing is off,
// ErrUnknownUser when no account has the address.
func (s *Service) GrantLifetime(ctx context.Context, email string) error {
	if !s.Enabled() {
		return ErrBillingOff
	}
	userID, ws, err := s.accountOf(ctx, email)
	if err != nil {
		return err
	}
	return s.recompute(ctx, userID, ws, func(ctx context.Context, qs *q.Queries) error {
		if err := qs.SetBillingCompLifetime(ctx, pgUUID(userID)); err != nil {
			return fmt.Errorf("billing: set comp lifetime: %w", err)
		}
		return nil
	})
}

// DevSetAccess writes the account's entitlement as given, past its billing facts (worker dev-billing-set, ruling R9:
// dev and the e2e suites expire and restore accounts), billing on or off: a TRIAL until until (its trial end too),
// or for nil a LIFETIME without an end. One system apply, so devices get the change; nothing is written when the row
// already says so. The next recompute (a webhook, a start's reconcile of a row the switch disagrees with) computes
// the row from the facts again. ErrUnknownUser for an unknown address.
func (s *Service) DevSetAccess(ctx context.Context, email string, until *time.Time) error {
	userID, ws, err := s.accountOf(ctx, email)
	if err != nil {
		return err
	}
	d := entity.EntitlementData{ID: userID, WorkspaceID: ws, UserID: userID, Plan: pb.Plan_PLAN_LIFETIME}
	if until != nil {
		end := until.UTC().Truncate(time.Microsecond)
		d.Plan, d.AccessUntil, d.TrialEndsAt = pb.Plan_PLAN_TRIAL, &end, &end
	}
	return s.d.Engine.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
		return write(ctx, tx, userID, toPB(d))
	})
}

// accountOf is the account with this e-mail address (trimmed, lower-cased) and its personal workspace;
// ErrUnknownUser when no account has it.
func (s *Service) accountOf(ctx context.Context, email string) (uuid.UUID, uuid.UUID, error) {
	u, err := q.New(s.d.Pool).GetUserByEmail(ctx, strings.ToLower(strings.TrimSpace(email)))
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, uuid.Nil, ErrUnknownUser
	}
	if err != nil {
		return uuid.Nil, uuid.Nil, fmt.Errorf("billing: user: %w", err)
	}
	userID := uuid.UUID(u.ID.Bytes)
	ws, err := s.workspaceOf(ctx, userID)
	if err != nil {
		return uuid.Nil, uuid.Nil, err
	}
	return userID, ws, nil
}

// workspaceOf is the account's personal workspace: its entitlement's, else the one it is a member of.
func (s *Service) workspaceOf(ctx context.Context, userID uuid.UUID) (uuid.UUID, error) {
	qs := q.New(s.d.Pool)
	if e, err := qs.GetEntitlement(ctx, pgUUID(userID)); err == nil {
		return uuid.UUID(e.WorkspaceID.Bytes), nil
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, fmt.Errorf("billing: entitlement: %w", err)
	}
	w, err := qs.GetPersonalWorkspaceForUser(ctx, pgUUID(userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, ErrUnknownUser
	}
	if err != nil {
		return uuid.Nil, fmt.Errorf("billing: personal workspace: %w", err)
	}
	return uuid.UUID(w.ID.Bytes), nil
}

// recompute runs in one system apply on ws: the billing_account made when missing (billing on), before (the caller's
// change of the facts), the facts read, the row computed and, when it differs from the stored one, one mutation.
func (s *Service) recompute(ctx context.Context, userID, ws uuid.UUID, before func(ctx context.Context, qs *q.Queries) error) error {
	return s.d.Engine.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
		qs := tx.Queries()
		now := s.now()
		f := access.Facts{Enabled: s.Enabled()}
		if f.Enabled {
			if _, err := qs.InsertBillingAccount(ctx, q.InsertBillingAccountParams{
				UserID: pgUUID(userID), TrialEndsAt: pgTS(s.trialEnd(now)), Source: "reconcile", CreatedAt: pgTS(now),
			}); err != nil {
				return fmt.Errorf("billing: insert billing account: %w", err)
			}
		}
		if before != nil {
			if err := before(ctx, qs); err != nil {
				return err
			}
		}
		if f.Enabled {
			if err := s.facts(ctx, qs, userID, &f); err != nil {
				return err
			}
		}
		return write(ctx, tx, userID, toPB(rowOf(userID, ws, f, access.Compute(f))))
	})
}

// write makes the account's stored entitlement into want inside the system apply tx: one mutation of what differs,
// or nothing.
func write(ctx context.Context, tx *engine.SystemTx, userID uuid.UUID, want *pb.Entitlement) error {
	var cur *pb.Entitlement
	switch r, err := tx.Queries().GetEntitlement(ctx, pgUUID(userID)); {
	case err == nil:
		cur = entity.EntitlementToPB(r)
	case !errors.Is(err, pgx.ErrNoRows):
		return fmt.Errorf("billing: entitlement: %w", err)
	}
	m := mutation(userID, cur, want)
	if m == nil {
		return nil
	}
	return tx.Apply(ctx, []*pb.Mutation{m})
}

// facts reads the account's billing facts (billing on) into f.
func (s *Service) facts(ctx context.Context, qs *q.Queries, userID uuid.UUID, f *access.Facts) error {
	a, err := qs.GetBillingAccount(ctx, pgUUID(userID))
	if err != nil {
		return fmt.Errorf("billing: billing account: %w", err)
	}
	f.TrialEndsAt = a.TrialEndsAt.Time
	f.Lifetime = a.CompLifetime
	if !f.Lifetime {
		if f.Lifetime, err = qs.HasPaidLifetime(ctx, pgUUID(userID)); err != nil {
			return fmt.Errorf("billing: lifetime purchase: %w", err)
		}
	}
	switch _, err := qs.PaidChillOfUser(ctx, pgUUID(userID)); {
	case err == nil:
		f.Chill = true
	case !errors.Is(err, pgx.ErrNoRows):
		return fmt.Errorf("billing: Chill purchase: %w", err)
	}
	passes, err := qs.PaidPassTimes(ctx, pgUUID(userID))
	if err != nil {
		return fmt.Errorf("billing: year passes: %w", err)
	}
	for _, p := range passes {
		f.Passes = append(f.Passes, p.Time)
	}
	subs, err := qs.BillingSubscriptionsOfUser(ctx, pgUUID(userID))
	if err != nil {
		return fmt.Errorf("billing: subscriptions: %w", err)
	}
	for _, sub := range subs {
		f.Subs = append(f.Subs, access.Sub{Product: sub.Product, Status: sub.Status, PeriodEndsAt: sub.PeriodEndsAt.Time,
			CancelAt: sub.CancelAt.Time, ScheduledCancel: sub.ScheduledCancel})
	}
	return nil
}

// rowOf is the entitlement row of a computed access; the trial's end rides along while billing is on.
func rowOf(userID, ws uuid.UUID, f access.Facts, r access.Result) entity.EntitlementData {
	d := entity.EntitlementData{ID: userID, WorkspaceID: ws, UserID: userID, Plan: r.Plan, AccessUntil: r.AccessUntil,
		FullUntil: r.FullUntil, Renews: r.Renews, PaymentFailed: r.PaymentFailed}
	if f.Enabled {
		end := f.TrialEndsAt
		d.TrialEndsAt = &end
	}
	return d
}

// toPB is the row as the wire's entitlement. Its fields, and mutation's mask paths, follow the codec's list in
// sync/entity/entitlement.go: keep them in step.
func toPB(d entity.EntitlementData) *pb.Entitlement {
	ts := func(t *time.Time) *timestamppb.Timestamp {
		if t == nil {
			return nil
		}
		return timestamppb.New(*t)
	}
	return &pb.Entitlement{Id: d.ID.String(), WorkspaceId: d.WorkspaceID.String(), UserId: d.UserID.String(), Plan: d.Plan,
		AccessUntil: ts(d.AccessUntil), Renews: d.Renews, PaymentFailed: d.PaymentFailed, TrialEndsAt: ts(d.TrialEndsAt),
		FullUntil: ts(d.FullUntil)}
}

// mutation is the system mutation that makes cur (nil = no row) into want: a CREATE of every field, an UPDATE of the
// changed ones, or nil when nothing differs. The paths are sync/entity/entitlement.go's fields: keep them in step.
func mutation(userID uuid.UUID, cur, want *pb.Entitlement) *pb.Mutation {
	m := &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_ENTITLEMENT, Id: userID.String(), Patch: &pb.Mutation_Entitlement{Entitlement: want}}
	if cur == nil {
		m.Op = pb.Op_OP_CREATE
		m.Mask = &fieldmaskpb.FieldMask{Paths: []string{"user_id", "plan", "access_until", "renews", "payment_failed", "trial_ends_at", "full_until"}}
		return m
	}
	var paths []string
	if cur.GetPlan() != want.GetPlan() {
		paths = append(paths, "plan")
	}
	if !sameTS(cur.GetAccessUntil(), want.GetAccessUntil()) {
		paths = append(paths, "access_until")
	}
	if cur.GetRenews() != want.GetRenews() {
		paths = append(paths, "renews")
	}
	if cur.GetPaymentFailed() != want.GetPaymentFailed() {
		paths = append(paths, "payment_failed")
	}
	if !sameTS(cur.GetTrialEndsAt(), want.GetTrialEndsAt()) {
		paths = append(paths, "trial_ends_at")
	}
	if !sameTS(cur.GetFullUntil(), want.GetFullUntil()) {
		paths = append(paths, "full_until")
	}
	if len(paths) == 0 {
		return nil
	}
	m.Op = pb.Op_OP_UPDATE
	m.Mask = &fieldmaskpb.FieldMask{Paths: paths}
	return m
}

func sameTS(a, b *timestamppb.Timestamp) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return a.AsTime().Equal(b.AsTime())
}

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func pgTS(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

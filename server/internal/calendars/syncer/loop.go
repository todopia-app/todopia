package syncer

import (
	"context"
	crand "crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"math/rand/v2"
	"runtime"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/calendars/provider"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// The calendars job loop (spec 2026-11-27 §5.6, §5.7, §6.4): due calendar_job rows claimed under
// a lease (FOR UPDATE SKIP LOCKED, as the reminder queue's), run Workers at a time, finished with
// their next due time; LISTEN tp_calendar_jobs wakes it; Maintain runs the time rules (hidden 30
// days, reconnect 7 days, unreachable 6 hours), the revocation outbox and the expired connects.

// Defaults of the loop and the rules of the spec.
const (
	DefaultWorkers  = 8
	DefaultLease    = 2 * time.Minute
	DefaultMaxSleep = 60 * time.Second
	// PollWithChannel and PollWithoutChannel are the safety polls (spec §5.6).
	PollWithChannel    = 2 * time.Hour
	PollWithoutChannel = 15 * time.Minute
	// StaleAfter is how old a person's last fetch may be before a device's return refreshes it.
	StaleAfter = 10 * time.Minute
	// RefusedAfter and refusedTries: an address that refused this often in a row, this long after its last success, is
	// taken for dead (spec 2026-12-20 §3.4).
	RefusedAfter = time.Hour
	refusedTries = 3
	// HiddenDrop, ReconnectDrop and UnreachableAfter are the time rules of §5.7 and §5.9.
	HiddenDrop       = 30 * 24 * time.Hour
	ReconnectDrop    = 7 * 24 * time.Hour
	UnreachableAfter = 6 * time.Hour
	// renewBefore: a channel that expires sooner is made anew by the next sync.
	renewBefore      = 24 * time.Hour
	maintainEvery    = 10 * time.Minute
	revocationTries  = 5
	backoffMin       = time.Minute
	backoffMax       = time.Hour
	listenBackoffMin = time.Second
	listenBackoffMax = 30 * time.Second
)

// Loop runs the jobs. S is required; Public is the https origin providers push to ("" = no
// channels); Poll, when > 0, replaces the safety poll (dev). Use it by pointer.
type Loop struct {
	S                         *Syncer
	Public                    string
	Poll                      time.Duration
	Workers                   int
	Lease, MaxSleep           time.Duration
	mu                        sync.Mutex
	lastMaintain, lastQuotaAt time.Time
	lastCalls                 map[string]int64
}

func pgTS(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

func (l *Loop) now() time.Time { return l.S.Now() }

func (l *Loop) workers() int {
	if l.Workers > 0 {
		return l.Workers
	}
	return DefaultWorkers
}

func (l *Loop) lease() time.Duration {
	if l.Lease > 0 {
		return l.Lease
	}
	return DefaultLease
}

func (l *Loop) maxSleep() time.Duration {
	if l.MaxSleep > 0 {
		return l.MaxSleep
	}
	return DefaultMaxSleep
}

// backoff is the wait after the n-th failure in a row: a minute doubling to an hour, ±50 %.
func backoff(n int) time.Duration {
	d := backoffMin
	for i := 1; i < n && d < backoffMax; i++ {
		d *= 2
	}
	d = min(d, backoffMax)
	return time.Duration(float64(d) * (0.5 + rand.Float64())) //nolint:gosec // jitter, not a secret
}

// Pass claims the due jobs and runs them, again while a claim comes back with jobs (a list sync
// makes its new calendars' events jobs due within the same pass); it returns how many ran.
func (l *Loop) Pass(ctx context.Context) (int, error) {
	ran := 0
	for ctx.Err() == nil {
		token, now := uuid.New(), l.now()
		jobs, err := q.New(l.S.Pool).ClaimCalendarJobs(ctx, q.ClaimCalendarJobsParams{ClaimedUntil: pgTS(now.Add(l.lease())),
			LeaseToken: pgtype.UUID{Bytes: token, Valid: true}, Now: pgTS(now), Batch: int32(l.workers() * 4)})
		if err != nil {
			return ran, fmt.Errorf("claim calendar jobs: %w", err)
		}
		if len(jobs) == 0 {
			return ran, nil
		}
		sem := make(chan struct{}, l.workers())
		var wg sync.WaitGroup
		for _, j := range jobs {
			sem <- struct{}{}
			wg.Add(1)
			go func() {
				defer func() { <-sem; wg.Done() }()
				l.run(ctx, j)
			}()
		}
		wg.Wait()
		ran += len(jobs)
	}
	return ran, nil
}

// sync runs a claimed job's work. A panic inside it (provider data no reader foresaw, a library's bug) is recovered
// as the job's failure: one job never takes the server down. The error names the panic's runtime error or its type,
// never a value that could hold data.
func (l *Loop) sync(ctx context.Context, j q.CalendarJob, target uuid.UUID) (err error) {
	defer func() {
		if r := recover(); r != nil {
			if re, ok := r.(runtime.Error); ok {
				err = fmt.Errorf("calendar job panicked: %s", re.Error())
			} else {
				err = fmt.Errorf("calendar job panicked: %T", r)
			}
		}
	}()
	switch j.Kind {
	case "list":
		if err = l.S.SyncAccount(ctx, target); err == nil {
			l.ensureListChannel(ctx, target)
		}
	case "events":
		if err = l.S.SyncCalendar(ctx, target); err == nil {
			l.ensureCalendarChannel(ctx, target)
		}
	case "roll":
		err = l.S.Roll(ctx, target)
	}
	return err
}

// run runs one claimed job and finishes it with its next due time (or deletes it).
func (l *Loop) run(ctx context.Context, j q.CalendarJob) {
	target := uuid.UUID(j.TargetID.Bytes)
	err := l.sync(ctx, j, target)
	qs := q.New(l.S.Pool)
	now := l.now()
	attempts := int32(0)
	var next time.Time
	switch {
	case errors.Is(err, ErrGone):
		if derr := qs.DeleteCalendarJob(ctx, q.DeleteCalendarJobParams{TargetID: j.TargetID, Kind: j.Kind}); derr != nil {
			l.S.log().Warn("calendar job not deleted", "target", target, "kind", j.Kind, "err", derr)
		}
		return
	case errors.Is(err, ErrReconnect):
		next = now.Add(time.Hour) // cheap: no provider call while the account waits for a reconnect
	case errors.Is(err, provider.ErrRefused) && j.Attempts+1 >= refusedTries && l.S.refused(ctx, err):
		next = now.Add(time.Hour)
	case err != nil:
		attempts = j.Attempts + 1
		next = now.Add(backoff(int(attempts)))
		l.S.log().Warn("calendar job failed", "target", target, "kind", j.Kind, "attempts", attempts, "err", err)
	case j.Kind == "roll":
		next = l.S.NextRoll(ctx, j.WorkspaceID)
	default:
		next = now.Add(l.pollAfter(ctx, j))
	}
	if _, err := qs.FinishCalendarJob(ctx, q.FinishCalendarJobParams{Now: pgTS(now), NextDue: pgTS(next), Attempts: attempts,
		TargetID: j.TargetID, Kind: j.Kind, LeaseToken: j.LeaseToken}); err != nil {
		l.S.log().Warn("calendar job not finished", "target", target, "kind", j.Kind, "err", err)
	}
}

// pollAfter is the safety poll of a job that just succeeded.
func (l *Loop) pollAfter(ctx context.Context, j q.CalendarJob) time.Duration {
	if l.Public == "" {
		if l.Poll > 0 {
			return l.Poll
		}
		return PollWithoutChannel
	}
	qs := q.New(l.S.Pool)
	var exp pgtype.Timestamptz
	if j.Kind == "list" {
		if sec, err := qs.GetCalendarAccountSecret(ctx, j.TargetID); err == nil {
			exp = sec.ChannelExpiresAt
		}
	} else if src, err := qs.GetExternalCalendarSource(ctx, j.TargetID); err == nil {
		exp = src.ChannelExpiresAt
	}
	if exp.Valid && exp.Time.After(l.now()) {
		return PollWithChannel
	}
	return PollWithoutChannel
}

func (l *Loop) channel(w provider.Watcher) (provider.Channel, error) {
	b := make([]byte, 32)
	if _, err := cryptoRand(b); err != nil {
		return provider.Channel{}, err
	}
	return provider.Channel{ID: uuid.New(), Token: hex.EncodeToString(b), Address: l.Public + w.WebhookPath()}, nil
}

// watcher is a session of the account that can push; false when its provider has no push (it is polled) or the
// account cannot be opened now.
func (l *Loop) watcher(ctx context.Context, account pgtype.UUID) (provider.Watcher, bool) {
	acc, err := q.New(l.S.Pool).GetCalendarAccount(ctx, account)
	if err != nil {
		return nil, false
	}
	sess, err := l.S.open(ctx, acc)
	if err != nil {
		return nil, false
	}
	w, ok := sess.Session.(provider.Watcher)
	return w, ok
}

var cryptoRand = crand.Read

// live reports whether a stored channel still has more than renewBefore to run.
func (l *Loop) live(exp pgtype.Timestamptz) bool {
	return exp.Valid && exp.Time.After(l.now().Add(renewBefore))
}

// ensureListChannel makes the account's calendar list channel when it has none or it expires soon,
// stopping the old one. Failures only log: the safety poll covers them.
func (l *Loop) ensureListChannel(ctx context.Context, account uuid.UUID) {
	if l.Public == "" {
		return
	}
	qs := q.New(l.S.Pool)
	sec, err := qs.GetCalendarAccountSecret(ctx, pgtype.UUID{Bytes: account, Valid: true})
	if err != nil || l.live(sec.ChannelExpiresAt) {
		return
	}
	w, ok := l.watcher(ctx, sec.AccountID)
	if !ok {
		return
	}
	ch, err := l.channel(w)
	if err != nil {
		return
	}
	made, err := w.WatchCalendars(ctx, ch)
	if err != nil {
		l.S.log().Warn("calendar list channel not made", "account", account, "err", err)
		return
	}
	if err := qs.SetAccountChannel(ctx, q.SetAccountChannelParams{AccountID: sec.AccountID, ChannelID: pgtype.UUID{Bytes: made.ID, Valid: true},
		ChannelResource: pgtype.Text{String: made.ResourceID, Valid: true}, ChannelToken: pgtype.Text{String: made.Token, Valid: true},
		ChannelExpiresAt: pgTS(made.Expires)}); err != nil {
		l.S.log().Warn("calendar list channel not stored", "account", account, "err", err)
		return
	}
	l.stopOld(ctx, w, sec.ChannelID, sec.ChannelResource)
}

// ensureCalendarChannel is ensureListChannel for a calendar's events.
func (l *Loop) ensureCalendarChannel(ctx context.Context, calendarID uuid.UUID) {
	if l.Public == "" {
		return
	}
	qs := q.New(l.S.Pool)
	src, err := qs.GetExternalCalendarSource(ctx, pgtype.UUID{Bytes: calendarID, Valid: true})
	if err != nil || l.live(src.ChannelExpiresAt) {
		return
	}
	w, ok := l.watcher(ctx, src.AccountID)
	if !ok {
		return
	}
	ch, err := l.channel(w)
	if err != nil {
		return
	}
	made, err := w.WatchEvents(ctx, src.ProviderID, ch)
	if err != nil {
		l.S.log().Warn("calendar channel not made", "calendar", calendarID, "err", err)
		return
	}
	if err := qs.SetCalendarChannel(ctx, q.SetCalendarChannelParams{CalendarID: src.CalendarID, ChannelID: pgtype.UUID{Bytes: made.ID, Valid: true},
		ChannelResource: pgtype.Text{String: made.ResourceID, Valid: true}, ChannelToken: pgtype.Text{String: made.Token, Valid: true},
		ChannelExpiresAt: pgTS(made.Expires)}); err != nil {
		l.S.log().Warn("calendar channel not stored", "calendar", calendarID, "err", err)
		return
	}
	l.stopOld(ctx, w, src.ChannelID, src.ChannelResource)
}

func (l *Loop) stopOld(ctx context.Context, w provider.Watcher, id pgtype.UUID, resource pgtype.Text) {
	if !id.Valid {
		return
	}
	if err := w.Stop(ctx, provider.Channel{ID: uuid.UUID(id.Bytes), ResourceID: resource.String}); err != nil {
		l.S.log().Info("an old calendar channel was not stopped (it expires)", "err", err)
	}
}

// due makes a job due now and wakes the loop (delivered on commit when qs is a transaction's).
func due(ctx context.Context, qs *q.Queries, target, account, ws pgtype.UUID, kind string, now time.Time) error {
	if err := qs.UpsertCalendarJob(ctx, q.UpsertCalendarJobParams{TargetID: target, Kind: kind, WorkspaceID: ws,
		AccountID: account, DueAt: pgTS(now)}); err != nil {
		return fmt.Errorf("calendar job due: %w", err)
	}
	return qs.NotifyCalendarJobsWake(ctx)
}

// MakeDue makes every job of the account due now, its list sync created if missing (a connect or a reconnect;
// connect.Jobs): after a reconnect the calendars' events jobs, put off by an hour while it waited, fetch at once.
func (l *Loop) MakeDue(ctx context.Context, account uuid.UUID) error {
	qs := q.New(l.S.Pool)
	acc, err := qs.GetCalendarAccount(ctx, pgtype.UUID{Bytes: account, Valid: true})
	if err != nil {
		return fmt.Errorf("calendar account: %w", err)
	}
	if _, err := qs.MakeCalendarJobsDue(ctx, q.MakeCalendarJobsDueParams{Now: pgTS(l.now()), AccountID: acc.ID}); err != nil {
		return fmt.Errorf("calendar jobs due: %w", err)
	}
	return due(ctx, qs, acc.ID, acc.ID, acc.WorkspaceID, "list", l.now())
}

// OnConnect is a device's return (its WebSocket Hello): the person's accounts in ws whose last
// fetch is older than StaleAfter get their list and events jobs due now. Errors only log.
func (l *Loop) OnConnect(ctx context.Context, ws, user uuid.UUID) {
	qs := q.New(l.S.Pool)
	now := l.now()
	ids, err := qs.StaleCalendarAccounts(ctx, q.StaleCalendarAccountsParams{WorkspaceID: pgtype.UUID{Bytes: ws, Valid: true},
		UserID: pgtype.UUID{Bytes: user, Valid: true}, Before: pgTS(now.Add(-StaleAfter))})
	if err != nil {
		l.S.log().Warn("calendar accounts on connect", "err", err)
		return
	}
	for _, id := range ids {
		if _, err := qs.MakeCalendarJobsDue(ctx, q.MakeCalendarJobsDueParams{Now: pgTS(now), AccountID: id}); err != nil {
			l.S.log().Warn("calendar jobs on connect", "account", uuid.UUID(id.Bytes), "err", err)
		}
	}
	if len(ids) > 0 {
		_ = qs.NotifyCalendarJobsWake(ctx)
	}
}

// Refresh makes every job of user's account in ws due now (the account's Refresh: the API allows it
// once a minute). ErrGone when the account is not the user's in ws.
func (l *Loop) Refresh(ctx context.Context, ws, user, account uuid.UUID) error {
	qs := q.New(l.S.Pool)
	acc, err := qs.GetCalendarAccount(ctx, pgtype.UUID{Bytes: account, Valid: true})
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && (uuid.UUID(acc.WorkspaceID.Bytes) != ws || uuid.UUID(acc.UserID.Bytes) != user)) {
		return ErrGone
	}
	if err != nil {
		return fmt.Errorf("calendar account: %w", err)
	}
	if _, err := qs.MakeCalendarJobsDue(ctx, q.MakeCalendarJobsDueParams{Now: pgTS(l.now()), AccountID: acc.ID}); err != nil {
		return fmt.Errorf("calendar jobs due: %w", err)
	}
	return qs.NotifyCalendarJobsWake(ctx)
}

// Webhook handles Google's push (spec §6.4): the channel's token is compared in constant time; a
// change (any state but "sync") makes the channel's list or events job due now. It reports whether
// the channel is one of ours.
func (l *Loop) Webhook(ctx context.Context, channelID uuid.UUID, token, state string) bool {
	qs := q.New(l.S.Pool)
	id := pgtype.UUID{Bytes: channelID, Valid: true}
	same := func(stored pgtype.Text) bool {
		return stored.Valid && subtle.ConstantTimeCompare([]byte(stored.String), []byte(token)) == 1
	}
	if a, err := qs.CalendarChannelAccount(ctx, id); err == nil {
		if !same(a.ChannelToken) {
			return false
		}
		if state != "sync" {
			_ = due(ctx, qs, a.AccountID, a.AccountID, a.WorkspaceID, "list", l.now())
		}
		return true
	}
	c, err := qs.CalendarChannelCalendar(ctx, id)
	if err != nil || !same(c.ChannelToken) {
		return false
	}
	if state != "sync" {
		_ = due(ctx, qs, c.CalendarID, c.AccountID, c.WorkspaceID, "events", l.now())
	}
	return true
}

// Maintain applies the time rules and drains the outbox; Run calls it every ten minutes.
func (l *Loop) Maintain(ctx context.Context) error {
	now := l.now()
	qs := q.New(l.S.Pool)
	var errs []error
	// Hidden for 30 days: stop syncing, events off the devices (spec §5.9).
	hidden, err := qs.CalendarsHiddenBefore(ctx, pgTS(now.Add(-HiddenDrop)))
	errs = append(errs, err)
	for _, c := range hidden {
		errs = append(errs, l.unload(ctx, c.ID, c.WorkspaceID))
	}
	// No access for 7 days: events off the devices, calendars kept for a reconnect (spec §5.7).
	stale, err := qs.StaleReconnectAccounts(ctx, pgTS(now.Add(-ReconnectDrop)))
	errs = append(errs, err)
	for _, a := range stale {
		cals, err := qs.CalendarIDsOfAccount(ctx, a.ID)
		errs = append(errs, err)
		for _, c := range cals {
			errs = append(errs, l.S.purgeCalendar(ctx, uuid.UUID(a.WorkspaceID.Bytes), c, false))
		}
	}
	// 6 hours of failed attempts: unreachable (spec §5.7).
	unreachable, err := qs.AccountsToMarkUnreachable(ctx, pgTS(now.Add(-UnreachableAfter)))
	errs = append(errs, err)
	for _, a := range unreachable {
		errs = append(errs, l.S.Engine.ApplySystemFn(ctx, uuid.UUID(a.WorkspaceID.Bytes), func(ctx context.Context, tx *engine.SystemTx) error {
			return tx.Apply(ctx, []*pb.Mutation{accountUpdate(uuid.UUID(a.ID.Bytes),
				&pb.CalendarAccount{State: pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_UNREACHABLE}, "state")})
		}))
	}
	errs = append(errs, l.revoke(ctx))
	_, err = qs.PruneCalendarConnect(ctx, pgTS(now))
	errs = append(errs, err)
	l.quotaLine()
	return errors.Join(errs...)
}

// unload stops a calendar's syncing: load state off, events purged, its job, sync token, channel
// and source events gone (a later show fetches everything).
func (l *Loop) unload(ctx context.Context, cal, ws pgtype.UUID) error {
	if err := l.S.purgeCalendar(ctx, uuid.UUID(ws.Bytes), cal, false); err != nil {
		return err
	}
	return l.S.Engine.ApplySystemFn(ctx, uuid.UUID(ws.Bytes), func(ctx context.Context, tx *engine.SystemTx) error {
		if err := tx.Apply(ctx, []*pb.Mutation{{Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR, Id: uuid.UUID(cal.Bytes).String(),
			Op: pb.Op_OP_UPDATE, Mask: &fieldmaskpb.FieldMask{Paths: []string{"load_state"}},
			Patch: &pb.Mutation_ExternalCalendar{ExternalCalendar: &pb.ExternalCalendar{LoadState: pb.CalendarLoadState_CALENDAR_LOAD_STATE_OFF}}}}); err != nil {
			return err
		}
		qs := tx.Queries()
		if err := qs.DeleteCalendarJob(ctx, q.DeleteCalendarJobParams{TargetID: cal, Kind: "events"}); err != nil {
			return err
		}
		if err := qs.ClearCalendarSource(ctx, cal); err != nil {
			return err
		}
		return qs.DeleteAllSourceEvents(ctx, cal)
	})
}

// revoke drains the revocation outbox: each token opened with its account id and revoked at its provider;
// a failure retries with backoff, up to five attempts.
func (l *Loop) revoke(ctx context.Context) error {
	qs := q.New(l.S.Pool)
	now := l.now()
	rows, err := qs.ClaimCalendarRevocations(ctx, q.ClaimCalendarRevocationsParams{RetryAt: pgTS(now.Add(5 * time.Minute)), Now: pgTS(now)})
	if err != nil {
		return fmt.Errorf("claim revocations: %w", err)
	}
	for _, r := range rows {
		account := uuid.UUID(r.AccountID.Bytes)
		known, ok := l.S.Providers[r.Provider]
		if !ok { // not configured now: the token waits until it is
			continue
		}
		plain, err := l.S.Box.Open(r.RefreshToken, r.TokenKeyID, account[:])
		// A provider without a way to revoke leaves nothing to do.
		if p, ok := known.(provider.Revoker); ok && err == nil {
			err = p.Revoke(ctx, plain)
		}
		if err == nil || r.Attempts+1 >= revocationTries {
			if err != nil {
				l.S.log().Warn("calendar token not revoked; giving up", "account", account, "err", err)
			}
			if derr := qs.DeleteCalendarRevocation(ctx, r.ID); derr != nil {
				return derr
			}
			continue
		}
		if err := qs.RetryCalendarRevocation(ctx, q.RetryCalendarRevocationParams{ID: r.ID, NotBefore: pgTS(now.Add(backoff(int(r.Attempts) + 1)))}); err != nil {
			return err
		}
	}
	return nil
}

// quotaLine logs each provider's calls of the day, once a day (spec §7.1).
func (l *Loop) quotaLine() {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if !l.lastQuotaAt.IsZero() && now.Sub(l.lastQuotaAt) < 24*time.Hour {
		return
	}
	calls := map[string]int64{}
	for name, p := range l.S.Providers {
		c, ok := p.(provider.Counter)
		if !ok {
			continue
		}
		calls[name] = c.Calls()
		if !l.lastQuotaAt.IsZero() {
			l.S.log().Info("calendar provider calls", "provider", name, "calls", calls[name]-l.lastCalls[name], "since", l.lastQuotaAt)
		}
	}
	l.lastQuotaAt, l.lastCalls = now, calls
}

// Hook is the engine.OnApply hook of the calendars block (wired by cmd/server): a calendar shown
// while its load state is off gets its events job due now; a change of the owner's zone makes the
// workspace's rolls due now. It runs in the apply transaction.
func Hook(ctx context.Context, tx pgx.Tx, changes []engine.Change) error {
	var qs *q.Queries
	now, ok := entity.NowFrom(ctx)
	if !ok {
		now = time.Now()
	}
	for _, c := range changes {
		switch row := c.Row.(type) {
		case entity.ExternalCalendarRow:
			if row.Hidden || row.LoadState != calendar.LoadOff {
				continue
			}
			if qs == nil {
				qs = q.New(tx)
			}
			if err := due(ctx, qs, pgtype.UUID{Bytes: row.Calendar.ID, Valid: true}, pgtype.UUID{Bytes: row.AccountID, Valid: true},
				pgtype.UUID{Bytes: row.WorkspaceID, Valid: true}, "events", now); err != nil {
				return err
			}
		case entity.UserSettingsRow:
			prev, ok := c.Prev.(entity.UserSettingsRow)
			if !ok || prev.Timezone == row.Timezone {
				continue
			}
			if qs == nil {
				qs = q.New(tx)
			}
			if err := qs.MakeRollJobsDue(ctx, q.MakeRollJobsDueParams{Now: pgTS(now),
				WorkspaceID: pgtype.UUID{Bytes: c.WorkspaceID, Valid: true}}); err != nil {
				return fmt.Errorf("calendar rolls due: %w", err)
			}
			if err := qs.NotifyCalendarJobsWake(ctx); err != nil {
				return err
			}
		}
	}
	return nil
}

// Run passes at once, then sleeps until the next job is due (or its lease ends), a NOTIFY on
// tp_calendar_jobs or MaxSleep, and passes again; Maintain runs every ten minutes. It returns when
// ctx ends.
func (l *Loop) Run(ctx context.Context) error {
	wake := make(chan struct{}, 1)
	var wg sync.WaitGroup
	wg.Add(1)
	go func() { defer wg.Done(); l.listen(ctx, wake) }()
	defer wg.Wait()
	for {
		if _, err := l.Pass(ctx); err != nil && ctx.Err() == nil {
			l.S.log().Error("calendars: pass failed", "err", err)
		}
		if ctx.Err() != nil {
			return nil
		}
		if l.now().Sub(l.lastMaintain) >= maintainEvery {
			if err := l.Maintain(ctx); err != nil && ctx.Err() == nil {
				l.S.log().Error("calendars: maintenance failed", "err", err)
			}
			l.lastMaintain = l.now()
		}
		d := l.maxSleep()
		if w, err := q.New(l.S.Pool).NextCalendarJobWake(ctx, pgTS(l.now())); err == nil && w.Valid {
			d = min(d, max(w.Time.Sub(l.now()), 10*time.Millisecond))
		}
		t := time.NewTimer(d)
		select {
		case <-ctx.Done():
			t.Stop()
			return nil
		case <-wake:
			t.Stop()
		case <-t.C:
		}
	}
}

func (l *Loop) listen(ctx context.Context, wake chan<- struct{}) {
	wait := listenBackoffMin
	for ctx.Err() == nil {
		err := l.listenOnce(ctx, wake, &wait)
		if ctx.Err() != nil {
			return
		}
		l.S.log().Warn("calendars: listen connection lost", "err", err, "retry_in", wait)
		t := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			t.Stop()
			return
		case <-t.C:
		}
		wait = min(wait*2, listenBackoffMax)
	}
}

func (l *Loop) listenOnce(ctx context.Context, wake chan<- struct{}, wait *time.Duration) error {
	pc, err := l.S.Pool.Acquire(ctx)
	if err != nil {
		return err
	}
	conn := pc.Hijack()
	defer func() {
		cctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
		defer cancel()
		_ = conn.Close(cctx)
	}()
	if err := q.New(conn).ListenCalendarJobs(ctx); err != nil {
		return err
	}
	*wait = listenBackoffMin
	poke(wake)
	for {
		if _, err := conn.WaitForNotification(ctx); err != nil {
			return err
		}
		poke(wake)
	}
}

func poke(wake chan<- struct{}) {
	select {
	case wake <- struct{}{}:
	default:
	}
}

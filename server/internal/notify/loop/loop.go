package loop

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/notify/device"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/push"
	"todopia/server/internal/sync/entity"
)

// The loop's limits (spec §5.6, plan Global Constraints); a zero field of Loop
// takes its default.
const (
	DefaultBatch    = 100
	DefaultLease    = 2 * time.Minute
	DefaultMaxSleep = 60 * time.Second
	DefaultWorkers  = 8
)

const (
	// minSleep keeps the loop from spinning on a due row it cannot claim (held
	// for a moment by an apply or another loop's claim).
	minSleep = 10 * time.Millisecond
	// errorSleep is the least wait after a failed pass (the database is away).
	errorSleep = time.Second
	// listenBackoff bounds the waits between LISTEN reconnections.
	listenBackoffMin = time.Second
	listenBackoffMax = 30 * time.Second
)

// Loop sends the reminders that come due (spec §5.6).
type Loop struct {
	Pool    *pgxpool.Pool
	Deliver *device.Deliverer
	Now     func() time.Time
	Log     *slog.Logger
	// Batch is the most rows one claim leases (100).
	Batch int
	// Lease is how long a claim holds its rows (2 min): a crash between the
	// send and the finalize lets them be claimed again after it (A14).
	Lease time.Duration
	// MaxSleep is the longest wait between passes (60 s).
	MaxSleep time.Duration
	// Workers is how many rows are sent and finalized at once (8).
	Workers int
}

// New is a Loop with the default limits.
func New(pool *pgxpool.Pool, deliver *device.Deliverer, now func() time.Time, log *slog.Logger) *Loop {
	return &Loop{Pool: pool, Deliver: deliver, Now: now, Log: log,
		Batch: DefaultBatch, Lease: DefaultLease, MaxSleep: DefaultMaxSleep, Workers: DefaultWorkers}
}

// Run makes a first pass at once (rows that came due while no loop ran are
// sent if less than an hour late), then sleeps until the next row comes due or
// its lease runs out, a NOTIFY on tp_reminders, or MaxSleep, whichever is
// first, and passes again. It blocks until ctx ends, then returns once the
// sends in flight are done (each bounded by the Deliverer's timeout); rows it
// claimed and did not finalize are claimed again after their lease.
func (l *Loop) Run(ctx context.Context) error {
	wake := make(chan struct{}, 1)
	var wg sync.WaitGroup
	wg.Add(1)
	go func() { defer wg.Done(); l.listen(ctx, wake) }()
	defer wg.Wait()
	for {
		_, err := l.Pass(ctx)
		if ctx.Err() != nil {
			return nil
		}
		if err != nil {
			l.log().ErrorContext(ctx, "reminders: pass failed", "err", err)
		}
		d, werr := l.untilWake(ctx)
		if werr != nil && ctx.Err() == nil {
			l.log().ErrorContext(ctx, "reminders: next wake", "err", werr)
		}
		d = max(d, minSleep)
		if err != nil || werr != nil {
			d = max(d, errorSleep)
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

// untilWake is how long to sleep: until the earliest due or lease end, at most
// MaxSleep (an empty queue, or an error, sleeps MaxSleep).
func (l *Loop) untilWake(ctx context.Context) (time.Duration, error) {
	w, err := q.New(l.Pool).NextReminderWake(ctx, pgTS(l.Now()))
	if err != nil {
		return l.maxSleep(), fmt.Errorf("next reminder wake: %w", err)
	}
	if !w.Valid {
		return l.maxSleep(), nil
	}
	return min(w.Time.Sub(l.Now()), l.maxSleep()), nil
}

// listen holds a connection of its own on LISTEN tp_reminders and pokes wake
// on every notification; a lost connection is reopened with backoff (the timer
// keeps the loop going meanwhile), and each (re)connection pokes once for the
// notifications it may have missed.
func (l *Loop) listen(ctx context.Context, wake chan<- struct{}) {
	backoff := listenBackoffMin
	for {
		err := l.listenOnce(ctx, wake, &backoff)
		if ctx.Err() != nil {
			return
		}
		l.log().WarnContext(ctx, "reminders: listen connection lost", "err", err, "retry_in", backoff)
		t := time.NewTimer(backoff)
		select {
		case <-ctx.Done():
			t.Stop()
			return
		case <-t.C:
		}
		backoff = min(backoff*2, listenBackoffMax)
	}
}

func (l *Loop) listenOnce(ctx context.Context, wake chan<- struct{}, backoff *time.Duration) error {
	pc, err := l.Pool.Acquire(ctx)
	if err != nil {
		return err
	}
	// Out of the pool: the connection is the loop's for its life (A13), and the
	// pool may open another in its place.
	conn := pc.Hijack()
	defer func() {
		cctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
		defer cancel()
		_ = conn.Close(cctx)
	}()
	if err := q.New(conn).ListenReminders(ctx); err != nil {
		return err
	}
	*backoff = listenBackoffMin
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

// Pass claims due rows, sends them and finalizes them, again while a claim
// comes back full; sent counts the rows handed to the Deliverer. Once ctx
// ends no new claim and no new row starts; a row already started finishes its
// send (bounded by the Deliverer's timeout) and its finalize, and the rows not
// started stay claimed until their lease ends (A14).
func (l *Loop) Pass(ctx context.Context) (sent int, err error) {
	for ctx.Err() == nil {
		claim, now := uuid.New(), l.Now()
		rows, err := q.New(l.Pool).ClaimDueReminders(ctx, q.ClaimDueRemindersParams{
			Claim: pgUUID(claim), ClaimedUntil: pgTS(now.Add(l.lease())), Now: pgTS(now), Batch: int32(l.batch()),
		})
		if err != nil {
			return sent, fmt.Errorf("claim due reminders: %w", err)
		}
		if len(rows) == 0 {
			return sent, nil
		}
		n, err := l.batchOf(ctx, claim, now, rows)
		sent += n
		if err != nil {
			return sent, err
		}
		if len(rows) < l.batch() {
			return sent, nil
		}
	}
	return sent, nil
}

// batchOf sends and finalizes one claim's rows, earliest first, Workers at a
// time. Once ctx ends it starts no more rows (they stay claimed until their
// lease ends); a started row's send and finalize run to their end on a context
// without cancellation, the send bounded by the Deliverer's timeout. Its error
// is only from the reads of the owners' settings and of the workspaces without
// access (the rows then stay claimed); a finalize that fails is logged and its
// row is claimed again after the lease. A row of a workspace without access at
// the claim's now (billing spec §5.3) is finalized without a send: it does not
// fire late after payment, and its next fire is sent once access is back.
func (l *Loop) batchOf(ctx context.Context, claim uuid.UUID, now time.Time, rows []q.ClaimDueRemindersRow) (int, error) {
	wsIDs := workspacesOf(rows)
	settings, err := l.ownerSettings(ctx, wsIDs)
	if err != nil {
		return 0, err
	}
	paused, err := l.withoutAccess(ctx, wsIDs, now)
	if err != nil {
		return 0, err
	}
	// RETURNING has no order.
	sort.Slice(rows, func(i, j int) bool { return rows[i].FireAt.Time.Before(rows[j].FireAt.Time) })
	var (
		wg   sync.WaitGroup
		mu   sync.Mutex
		sent int
	)
	work := context.WithoutCancel(ctx)
	sem := make(chan struct{}, l.workers())
start:
	for _, r := range rows {
		select {
		case <-ctx.Done():
			break start
		case sem <- struct{}{}:
		}
		if ctx.Err() != nil { // both were ready: select picked the slot
			break
		}
		wg.Add(1)
		go func() {
			defer func() { <-sem; wg.Done() }()
			if paused[r.WorkspaceID.Bytes] {
				l.log().InfoContext(work, "reminders: skipped, no access", "task", uuid.UUID(r.TaskID.Bytes), "reminder", r.Reminder)
			} else if l.send(work, claim, settings[r.WorkspaceID.Bytes], r) {
				mu.Lock()
				sent++
				mu.Unlock()
			}
			if err := l.finalize(work, claim, r); err != nil {
				l.log().ErrorContext(work, "reminders: finalize failed", "task", uuid.UUID(r.TaskID.Bytes), "reminder", r.Reminder, "err", err)
			}
		}()
	}
	wg.Wait()
	return sent, nil
}

// workspacesOf is the claimed rows' workspaces, each once.
func workspacesOf(rows []q.ClaimDueRemindersRow) []pgtype.UUID {
	wsIDs := make([]pgtype.UUID, 0, 1)
	seen := map[uuid.UUID]bool{}
	for _, r := range rows {
		if ws := uuid.UUID(r.WorkspaceID.Bytes); !seen[ws] {
			seen[ws] = true
			wsIDs = append(wsIDs, r.WorkspaceID)
		}
	}
	return wsIDs
}

// withoutAccess is the set of the claimed rows' workspaces whose entitlement
// ended at or before now (billing spec §5.3), once per claim.
func (l *Loop) withoutAccess(ctx context.Context, wsIDs []pgtype.UUID, now time.Time) (map[uuid.UUID]bool, error) {
	ids, err := q.New(l.Pool).WorkspacesWithoutAccess(ctx, q.WorkspacesWithoutAccessParams{Ids: wsIDs, Now: pgTS(now)})
	if err != nil {
		return nil, fmt.Errorf("reminder workspaces without access: %w", err)
	}
	out := make(map[uuid.UUID]bool, len(ids))
	for _, id := range ids {
		out[id.Bytes] = true
	}
	return out, nil
}

// ownerSettings reads the claimed rows' workspaces' owner settings (the
// payload's clock, an all-day reminder's zone), once per claim.
func (l *Loop) ownerSettings(ctx context.Context, wsIDs []pgtype.UUID) (map[uuid.UUID]q.OwnerSettingsForWorkspacesRow, error) {
	srs, err := q.New(l.Pool).OwnerSettingsForWorkspaces(ctx, wsIDs)
	if err != nil {
		return nil, fmt.Errorf("reminder owner settings: %w", err)
	}
	out := make(map[uuid.UUID]q.OwnerSettingsForWorkspacesRow, len(srs))
	for _, sr := range srs {
		out[sr.WorkspaceID.Bytes] = sr
	}
	return out, nil
}

// send hands r's push to the Deliverer and reports whether it did. Right
// before it, the task is read again (no lock) only while the row is still
// under claim: an apply that recomputed the row since the claim cleared its
// lease (its fire moved, or the task was completed, trashed or lost the
// reminder), and another process may have re-claimed it after the lease ran
// out — either way this loop does not send it, and its finalize does nothing.
// Not sent either: a row more than an hour late (O9, A7), or one whose task,
// as read, takes it no more. The row's instant is not compared with the task:
// an apply that moves it clears the claim, and worker dev-reminders-due moves
// it to now under no claim (A38).
func (l *Loop) send(ctx context.Context, claim uuid.UUID, st q.OwnerSettingsForWorkspacesRow, r q.ClaimDueRemindersRow) bool {
	now := l.Now()
	fireAt := r.FireAt.Time
	if now.After(fireAt.Add(lateCut)) {
		l.log().InfoContext(ctx, "reminders: skipped, more than an hour late", "task", uuid.UUID(r.TaskID.Bytes), "reminder", r.Reminder, "fire_at", fireAt)
		return false
	}
	row, err := q.New(l.Pool).ClaimedReminderTask(ctx, q.ClaimedReminderTaskParams{TaskID: r.TaskID, Reminder: r.Reminder, Claim: pgUUID(claim)})
	if errors.Is(err, pgx.ErrNoRows) {
		return false
	}
	if err != nil {
		l.log().ErrorContext(ctx, "reminders: read the task", "task", uuid.UUID(r.TaskID.Bytes), "err", err)
		return false
	}
	t, err := entity.TaskFromDB(row.Task)
	if err != nil {
		l.log().ErrorContext(ctx, "reminders: task does not decode; not sent", "task", uuid.UUID(r.TaskID.Bytes), "err", err)
		return false
	}
	rem, ok := reminderOf(t, r.Reminder)
	if !ok {
		return false
	}
	var zone *time.Location
	if rem.Kind == reminder.AllDay {
		zone = loadZone(st.Timezone)
	}
	occ := dayOf(r.Occurrence)
	if _, ok := series.FireAt(t, occ, rem, zone); !ok {
		return false
	}
	p, ok := NewPayload(t, occ, fireAt, row.ListName, st.TimeFormat)
	if !ok {
		return false
	}
	payload, err := p.Encode()
	if err != nil {
		l.log().ErrorContext(ctx, "reminders: encode payload", "task", t.ID, "err", err)
		return false
	}
	msg := device.Message{Payload: payload, Options: push.Options{TTL: TTL(fireAt, now), Urgency: "high", Topic: Topic(t.ID, r.Reminder)}}
	if err := l.Deliver.ToWorkspace(ctx, r.WorkspaceID.Bytes, msg); err != nil {
		// A14: not retried; the reminder still moves on.
		l.log().ErrorContext(ctx, "reminders: deliver", "task", t.ID, "err", err)
		return false
	}
	return true
}

// finalize stores r's next fire after max(fire_at, now − 1 h), or deletes the
// row when there is none, in one short transaction holding the row's lock —
// only while the row's lease is still claim: an apply that recomputed the row
// meanwhile cleared or replaced it, and its row stands. The task is read after
// the row lock, so an apply that locked the row first is read as committed;
// one that changes the task after this read waits for the row and corrects it
// (spec §5.6, lock order).
func (l *Loop) finalize(ctx context.Context, claim uuid.UUID, r q.ClaimDueRemindersRow) error {
	return pgx.BeginFunc(ctx, l.Pool, func(tx pgx.Tx) error {
		qs := q.New(tx)
		cur, err := qs.LockReminderRow(ctx, q.LockReminderRowParams{TaskID: r.TaskID, Reminder: r.Reminder})
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("lock reminder row: %w", err)
		}
		if !cur.Claim.Valid || uuid.UUID(cur.Claim.Bytes) != claim {
			return nil
		}
		next, ok, err := l.next(ctx, qs, r, cur.FireAt.Time)
		if err != nil {
			return err
		}
		if !ok {
			if _, err := qs.DeleteClaimedReminder(ctx, q.DeleteClaimedReminderParams{TaskID: r.TaskID, Reminder: r.Reminder, Claim: pgUUID(claim)}); err != nil {
				return fmt.Errorf("delete claimed reminder: %w", err)
			}
			return nil
		}
		if _, err := qs.RescheduleClaimedReminder(ctx, q.RescheduleClaimedReminderParams{
			Occurrence: pgDate(next.Occurrence), FireAt: pgTS(next.FireAt), TaskID: r.TaskID, Reminder: r.Reminder, Claim: pgUUID(claim),
		}); err != nil {
			return fmt.Errorf("reschedule claimed reminder: %w", err)
		}
		return nil
	})
}

// next is the row's next fire after max(fireAt, now − 1 h) for the task as
// stored now; false when the task, or its reminder, has none.
func (l *Loop) next(ctx context.Context, qs *q.Queries, r q.ClaimDueRemindersRow, fireAt time.Time) (series.Entry, bool, error) {
	tr, err := qs.GetTask(ctx, r.TaskID)
	if errors.Is(err, pgx.ErrNoRows) {
		return series.Entry{}, false, nil
	}
	if err != nil {
		return series.Entry{}, false, fmt.Errorf("reminder task: %w", err)
	}
	t, err := entity.TaskFromDB(tr)
	if err != nil {
		// It can never fire as stored: the row goes (left, it would be claimed
		// and logged every lease); the task's next apply recomputes its rows.
		l.log().ErrorContext(ctx, "reminders: task does not decode; its row is deleted", "task", uuid.UUID(r.TaskID.Bytes), "reminder", r.Reminder, "err", err)
		return series.Entry{}, false, nil
	}
	rem, ok := reminderOf(t, r.Reminder)
	if !ok {
		return series.Entry{}, false, nil
	}
	var zone *time.Location
	if rem.Kind == reminder.AllDay {
		name, err := qs.OwnerTimezone(ctx, r.WorkspaceID)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return series.Entry{}, false, fmt.Errorf("owner timezone: %w", err)
		}
		zone = loadZone(name)
	}
	e, ok := series.NextFire(t, rem, zone, maxTime(fireAt, l.Now().Add(-lateCut)))
	return e, ok, nil
}

// reminderOf is t's reminder with code; false when t no longer has it.
func reminderOf(t task.Task, code string) (reminder.Reminder, bool) {
	for _, r := range t.Reminders {
		if r.Code() == code {
			return r, true
		}
	}
	return reminder.Reminder{}, false
}

// loadZone is the zone named name; nil for "" or one the server cannot load
// (an all-day reminder then has no fire, A5; notify/queue logs it).
func loadZone(name string) *time.Location {
	if name == "" {
		return nil
	}
	loc, ok := planner.LoadZone(name)
	if !ok {
		return nil
	}
	return loc
}

func (l *Loop) log() *slog.Logger {
	if l.Log == nil {
		return slog.Default()
	}
	return l.Log
}

func (l *Loop) batch() int {
	if l.Batch <= 0 {
		return DefaultBatch
	}
	return l.Batch
}

func (l *Loop) lease() time.Duration {
	if l.Lease <= 0 {
		return DefaultLease
	}
	return l.Lease
}

func (l *Loop) maxSleep() time.Duration {
	if l.MaxSleep <= 0 {
		return DefaultMaxSleep
	}
	return l.MaxSleep
}

func (l *Loop) workers() int {
	if l.Workers <= 0 {
		return DefaultWorkers
	}
	return l.Workers
}

func maxTime(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}
	return b
}

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func pgTS(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

func pgDate(d recurrence.Day) pgtype.Date {
	y, m, dd := d.Civil()
	return pgtype.Date{Time: time.Date(y, time.Month(m), dd, 0, 0, 0, 0, time.UTC), Valid: true}
}

func dayOf(d pgtype.Date) recurrence.Day {
	return recurrence.DayOf(d.Time.Year(), int(d.Time.Month()), d.Time.Day())
}

//go:build integration

package loop_test

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/identity/session"
	"todopia/server/internal/notify/device"
	"todopia/server/internal/notify/loop"
	"todopia/server/internal/notify/queue"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/push"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time  { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) set(t time.Time) { c.mu.Lock(); c.t = t; c.mu.Unlock() }

// t0 is the test clock's start: Thursday 2026-11-12 10:00 UTC.
var t0 = time.Date(2026, 11, 12, 10, 0, 0, 0, time.UTC)

func at(day, hhmm string) time.Time {
	v, err := time.Parse("2006-01-02 15:04", day+" "+hhmm)
	if err != nil {
		panic(err)
	}
	return v
}

// send is one push the fake transport was handed.
type send struct {
	Sub     uuid.UUID
	Payload loop.Payload
	Options push.Options
	At      time.Time
}

// fake is a device.Transport that records every send; err (nil = success)
// answers, and during (if set) runs inside the send, outside any transaction.
type fake struct {
	mu     sync.Mutex
	sends  []send
	err    error
	during func(loop.Payload)
}

func (f *fake) Send(_ context.Context, s device.Subscription, payload []byte, o push.Options) error {
	var p loop.Payload
	if err := json.Unmarshal(payload, &p); err != nil {
		return err
	}
	if len(payload) > push.MaxPayload {
		return fmt.Errorf("payload of %d bytes", len(payload))
	}
	f.mu.Lock()
	f.sends = append(f.sends, send{Sub: s.ID, Payload: p, Options: o, At: time.Now()})
	during, err := f.during, f.err
	f.mu.Unlock()
	if during != nil {
		during(p)
	}
	return err
}

func (f *fake) all() []send {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]send(nil), f.sends...)
}

type env struct {
	t        testing.TB
	ctx      context.Context
	pool     *pgxpool.Pool
	clk      *clock
	eng      *engine.Engine
	user, ws uuid.UUID
	inbox    uuid.UUID
	settings string
	sub      uuid.UUID
	fake     *fake
	loop     *loop.Loop
}

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

// newEnv is a fresh database with one workspace (its engine running the queue's
// hook on the test clock), one browser subscribed for the user, and a loop on
// the test clock sending to a fake transport.
func newEnv(t *testing.T) *env {
	t.Helper()
	return newEnvIn(t, dbtest.Pool(t), &clock{t: t0})
}

func newEnvIn(t testing.TB, pool *pgxpool.Pool, clk *clock) *env {
	t.Helper()
	ctx := context.Background()
	e := &env{t: t, ctx: ctx, pool: pool, clk: clk, fake: &fake{}}
	e.eng = engine.New(pool, entity.Default(entity.Options{}), nil, clk.now)
	e.eng.OnApply(queue.New(clk.now).Hook)
	e.user = uuid.New()
	if _, err := q.New(pool).CreateUser(ctx, q.CreateUserParams{ID: pgu(e.user), Email: e.user.String() + "@example.com"}); err != nil {
		t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspace(ctx, e.user)
	if err != nil {
		t.Fatal(err)
	}
	e.ws = ws
	snap, err := e.eng.Bootstrap(ctx, ws)
	if err != nil {
		t.Fatal(err)
	}
	for _, l := range snap.Lists {
		if l.Kind == pb.ListKind_LIST_KIND_INBOX {
			e.inbox = uuid.MustParse(l.Id)
		}
	}
	e.settings = snap.UserSettings[0].Id
	// The session is on the real clock: the subscriptions' join compares its expiry with now().
	tok, err := session.NewStore(pool, time.Now).Create(ctx, e.user)
	if err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256([]byte(tok))
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	store := device.NewStore(pool, time.Now)
	in := device.Input{Endpoint: "https://fcm.googleapis.com/fcm/send/" + e.user.String(),
		P256dh: base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes()), Auth: base64.RawURLEncoding.EncodeToString(make([]byte, 16))}
	if err := store.Register(ctx, e.user, hash[:], in); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, "SELECT id FROM push_subscription WHERE user_id = $1", e.user).Scan(&e.sub); err != nil {
		t.Fatal(err)
	}
	e.loop = e.newLoop(e.fake, clk.now)
	return e
}

// newLoop is a loop on now over the env's database sending to tr.
func (e *env) newLoop(tr device.Transport, now func() time.Time) *loop.Loop {
	d := &device.Deliverer{Store: device.NewStore(e.pool, now), Transports: map[string]device.Transport{"webpush": tr}, Log: quiet}
	return loop.New(e.pool, d, now, quiet)
}

func (e *env) apply(muts ...*pb.Mutation) {
	e.t.Helper()
	res, err := e.eng.Apply(e.ctx, e.ws, e.user, muts)
	if err != nil {
		e.t.Fatalf("apply: %v", err)
	}
	for i, r := range res {
		if r.GetAck() == nil {
			e.t.Fatalf("mutation %d rejected: %v", i, r)
		}
	}
}

func mask(p ...string) *fieldmaskpb.FieldMask { return &fieldmaskpb.FieldMask{Paths: p} }

func taskMut(op pb.Op, id uuid.UUID, row *pb.Task, paths ...string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: op,
		Mask: mask(paths...), Patch: &pb.Mutation_Task{Task: row}}
}

func before(min uint32) *pb.Reminder {
	return &pb.Reminder{Kind: &pb.Reminder_BeforeMin{BeforeMin: min}}
}

var createPaths = []string{"list_id", "title", "status", "sort_key", "schedule_kind", "start_date", "end_date",
	"start_at", "end_at", "tz", "rrule", "repeat_mode", "exdates", "reminders"}

// timed is a to-do task of the inbox from start for an hour in Europe/Berlin.
func (e *env) timed(start time.Time, rrule string, rs ...*pb.Reminder) *pb.Task {
	return &pb.Task{ListId: e.inbox.String(), Title: "Stand-up", Status: pb.TaskStatus_TASK_STATUS_TODO, SortKey: "a1",
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_TIMED, StartAt: timestamppb.New(start),
		EndAt: timestamppb.New(start.Add(time.Hour)), Tz: "Europe/Berlin", Rrule: rrule, Reminders: rs}
}

func (e *env) create(row *pb.Task) uuid.UUID {
	e.t.Helper()
	id := uuid.New()
	e.apply(taskMut(pb.Op_OP_CREATE, id, row, createPaths...))
	return id
}

// rowsOf is task id's queue rows as "code occurrence fire[ claimed]".
func (e *env) rowsOf(id uuid.UUID) []string {
	e.t.Helper()
	rs, err := e.pool.Query(e.ctx, `SELECT reminder, occurrence, fire_at, claim IS NOT NULL FROM reminder_queue WHERE task_id = $1 ORDER BY reminder`, id)
	if err != nil {
		e.t.Fatal(err)
	}
	out, err := pgx.CollectRows(rs, func(r pgx.CollectableRow) (string, error) {
		var code string
		var occ, fire time.Time
		var claimed bool
		err := r.Scan(&code, &occ, &fire, &claimed)
		s := code + " " + occ.Format(time.DateOnly) + " " + fire.UTC().Format("2006-01-02T15:04Z")
		if claimed {
			s += " claimed"
		}
		return s, err
	})
	if err != nil {
		e.t.Fatal(err)
	}
	return out
}

func wantRows(t *testing.T, got []string, want ...string) {
	t.Helper()
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("rows\n got %v\nwant %v", got, want)
	}
}

func (e *env) pass(want int) {
	e.t.Helper()
	n, err := e.loop.Pass(e.ctx)
	if err != nil {
		e.t.Fatalf("pass: %v", err)
	}
	if n != want {
		e.t.Fatalf("pass sent %d, want %d", n, want)
	}
}

func TestDueRowSentOnceAndRescheduled(t *testing.T) {
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "11:00"), "FREQ=DAILY", before(15)))
	wantRows(t, e.rowsOf(id), "b15 2026-11-12 2026-11-12T10:45Z")

	e.clk.set(at("2026-11-12", "10:44"))
	e.pass(0) // not yet due

	e.clk.set(at("2026-11-12", "10:46"))
	e.pass(1)
	sends := e.fake.all()
	if len(sends) != 1 {
		t.Fatalf("sends = %d", len(sends))
	}
	s := sends[0]
	want := loop.Payload{V: 1, Task: id.String(), Occ: "2026-11-12", Title: "Stand-up", List: "Inbox", Kind: "timed",
		Start: "2026-11-12T11:00:00Z", Clock: "locale", FireAt: "2026-11-12T10:45:00Z"}
	if s.Payload != want || s.Sub != e.sub {
		t.Fatalf("send %+v to %v\nwant %+v to %v", s.Payload, s.Sub, want, e.sub)
	}
	if s.Options != (push.Options{TTL: 59 * time.Minute, Urgency: "high", Topic: loop.Topic(id, "b15")}) {
		t.Fatalf("options %+v", s.Options)
	}
	// Rescheduled to the next occurrence, the lease cleared.
	wantRows(t, e.rowsOf(id), "b15 2026-11-13 2026-11-13T10:45Z")
	e.pass(0)
	if n := len(e.fake.all()); n != 1 {
		t.Fatalf("sent again: %d sends", n)
	}
}

func TestPayloadCarriesTheOwnersClockAndList(t *testing.T) {
	e := newEnv(t)
	if _, err := e.pool.Exec(e.ctx, `UPDATE user_settings SET time_format = 2 WHERE workspace_id = $1`, e.ws); err != nil {
		t.Fatal(err)
	}
	list := uuid.New()
	e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: list.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("name", "sort_key", "kind"), Patch: &pb.Mutation_List{List: &pb.List{Name: "Work", SortKey: "a2", Kind: pb.ListKind_LIST_KIND_CUSTOM}}})
	row := e.timed(at("2026-11-12", "11:00"), "", before(0))
	row.ListId = list.String()
	id := e.create(row)
	e.clk.set(at("2026-11-12", "11:00"))
	e.pass(1)
	p := e.fake.all()[0].Payload
	if p.Clock != "12h" || p.List != "Work" || p.Occ != "" {
		t.Fatalf("payload %+v", p)
	}
	wantRows(t, e.rowsOf(id))
}

func TestPlainTaskRowDeletedAfterSending(t *testing.T) {
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "11:00"), "", before(15), before(0)))
	e.clk.set(at("2026-11-12", "10:45"))
	e.pass(1)
	wantRows(t, e.rowsOf(id), "b0 2026-11-12 2026-11-12T11:00Z")
	e.clk.set(at("2026-11-12", "11:00").Add(30 * time.Second))
	e.pass(1)
	wantRows(t, e.rowsOf(id))
}

func TestLateRowsAreNotSent(t *testing.T) {
	e := newEnv(t)
	series := e.create(e.timed(at("2026-11-12", "11:00"), "FREQ=DAILY", before(15)))
	plain := e.create(e.timed(at("2026-11-12", "11:00"), "", before(15)))
	e.clk.set(at("2026-11-12", "11:46")) // 61 min late
	e.pass(0)
	if n := len(e.fake.all()); n != 0 {
		t.Fatalf("a late row was sent: %d sends", n)
	}
	wantRows(t, e.rowsOf(series), "b15 2026-11-13 2026-11-13T10:45Z")
	wantRows(t, e.rowsOf(plain))
}

// A row exactly an hour late is still sent, with the shortest TTL.
func TestARowAnHourLateIsSent(t *testing.T) {
	e := newEnv(t)
	e.create(e.timed(at("2026-11-12", "11:00"), "", before(15)))
	e.clk.set(at("2026-11-12", "11:45"))
	e.pass(1)
	if ttl := e.fake.all()[0].Options.TTL; ttl != time.Minute {
		t.Fatalf("TTL = %v", ttl)
	}
}

// A series down for days moves to its first fire after now − 1 h, which is
// then sent; the older ones are skipped.
func TestDowntimeSendsOnlyTheRecentFire(t *testing.T) {
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "11:00"), "FREQ=DAILY", before(15)))
	e.clk.set(at("2026-11-15", "11:00")) // the 15th's fire was 15 min ago
	e.pass(0)
	wantRows(t, e.rowsOf(id), "b15 2026-11-15 2026-11-15T10:45Z")
	e.pass(1)
	if p := e.fake.all()[0].Payload; p.Occ != "2026-11-15" || p.FireAt != "2026-11-15T10:45:00Z" {
		t.Fatalf("payload %+v", p)
	}
	wantRows(t, e.rowsOf(id), "b15 2026-11-16 2026-11-16T10:45Z")
}

func TestGoneSubscriptionIsDeleted(t *testing.T) {
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "11:00"), "", before(15)))
	e.fake.err = push.ErrGone
	e.clk.set(at("2026-11-12", "10:45"))
	e.pass(1)
	var n int
	if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM push_subscription").Scan(&n); err != nil || n != 0 {
		t.Fatalf("subscriptions = %d, %v", n, err)
	}
	wantRows(t, e.rowsOf(id)) // the reminder still moves on (A14)
}

// A failing send is not retried; the reminder moves on (A14).
func TestFailedSendIsNotRetried(t *testing.T) {
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "11:00"), "FREQ=DAILY", before(15)))
	e.fake.err = &push.StatusError{Code: 503}
	e.clk.set(at("2026-11-12", "10:45"))
	e.pass(1)
	wantRows(t, e.rowsOf(id), "b15 2026-11-13 2026-11-13T10:45Z")
	e.pass(0)
}

// A crash after the send leaves the row claimed and never finalized: it is
// sent again once the lease (2 min) has run out (at least once, A14).
func TestCrashedLeaseIsSentAgain(t *testing.T) {
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "11:00"), "", before(15)))
	crash := at("2026-11-12", "10:45")
	rows, err := q.New(e.pool).ClaimDueReminders(e.ctx, q.ClaimDueRemindersParams{Claim: pgu(uuid.New()),
		ClaimedUntil: pgtype.Timestamptz{Time: crash.Add(loop.DefaultLease), Valid: true}, Now: pgtype.Timestamptz{Time: crash, Valid: true}, Batch: 100})
	if err != nil || len(rows) != 1 {
		t.Fatalf("claim = %d rows, %v", len(rows), err)
	}
	wantRows(t, e.rowsOf(id), "b15 2026-11-12 2026-11-12T10:45Z claimed")

	e.clk.set(crash.Add(loop.DefaultLease - time.Second))
	e.pass(0)
	e.clk.set(crash.Add(loop.DefaultLease + time.Second))
	e.pass(1)
	wantRows(t, e.rowsOf(id))
}

// Two loops on one database (two processes) never send one row twice.
func TestTwoLoopsNeverSendARowTwice(t *testing.T) {
	e := newEnv(t)
	const n = 60
	var muts []*pb.Mutation
	for i := 0; i < n; i++ {
		muts = append(muts, taskMut(pb.Op_OP_CREATE, uuid.New(), e.timed(at("2026-11-12", "11:00").Add(time.Duration(i)*time.Second), "", before(15)), createPaths...))
	}
	e.apply(muts...)
	e.clk.set(at("2026-11-12", "11:00"))
	other := &fake{}
	a, b := e.loop, e.newLoop(other, e.clk.now)
	a.Batch, b.Batch = 7, 7
	a.Workers, b.Workers = 3, 3
	var wg sync.WaitGroup
	var na, nb int
	var ea, eb error
	wg.Add(2)
	go func() { defer wg.Done(); na, ea = a.Pass(e.ctx) }()
	go func() { defer wg.Done(); nb, eb = b.Pass(e.ctx) }()
	wg.Wait()
	if ea != nil || eb != nil {
		t.Fatalf("passes: %v, %v", ea, eb)
	}
	seen := map[string]int{}
	for _, s := range append(e.fake.all(), other.all()...) {
		seen[s.Payload.Task]++
	}
	if na+nb != n || len(seen) != n {
		t.Fatalf("sent %d + %d, %d distinct tasks; want %d", na, nb, len(seen), n)
	}
	for task, c := range seen {
		if c != 1 {
			t.Fatalf("task %s sent %d times", task, c)
		}
	}
	t.Logf("loop a sent %d, loop b %d", na, nb)
}

// An apply that recomputes a claimed row (here between the send and the
// finalize) wins: the finalize sees the lease gone and leaves the row as the
// apply wrote it. Moving the series 3 minutes later puts today's new fire
// (10:48) between the sent fire (10:45) and now (10:50): the apply stores
// tomorrow's (A6), while a finalize that ignored the claim would store today's
// next fire after 10:45 and send today's occurrence a second time.
func TestApplyRecomputingAClaimedRowWins(t *testing.T) {
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "11:00"), "FREQ=DAILY", before(15)))
	e.clk.set(at("2026-11-12", "10:50"))
	var once sync.Once
	e.fake.during = func(loop.Payload) {
		once.Do(func() {
			s := at("2026-11-12", "11:03")
			e.apply(taskMut(pb.Op_OP_UPDATE, id, &pb.Task{StartAt: timestamppb.New(s), EndAt: timestamppb.New(s.Add(time.Hour))}, "start_at", "end_at"))
		})
	}
	e.pass(1)
	wantRows(t, e.rowsOf(id), "b15 2026-11-13 2026-11-13T10:48Z")
	e.pass(0)
}

// I1: the task is read again just before each send, with the row's claim. Row
// A's send moves row B's task later the same day: the hook stores B's new fire
// and clears its lease, and B — claimed in the same batch, its task read
// before the move — is not sent at its old instant ("Stand-up · 11:00" at
// 09:45). Then, within the batch, row C is re-claimed by another process (its
// lease ran out): C is not sent by this loop either (M1).
func TestTaskIsReadAgainBeforeEachSend(t *testing.T) {
	e := newEnv(t)
	a := e.create(e.timed(at("2026-11-12", "10:59"), "", before(15)))
	b := e.create(e.timed(at("2026-11-12", "11:00"), "", before(15)))
	c := e.create(e.timed(at("2026-11-12", "11:01"), "", before(15)))
	e.clk.set(at("2026-11-12", "10:47"))
	var once sync.Once
	e.fake.during = func(p loop.Payload) {
		once.Do(func() {
			if p.Task != a.String() {
				t.Errorf("first send %s, want row A (fire_at order)", p.Task)
				return
			}
			s := at("2026-11-12", "12:00")
			e.apply(taskMut(pb.Op_OP_UPDATE, b, &pb.Task{StartAt: timestamppb.New(s), EndAt: timestamppb.New(s.Add(time.Hour))}, "start_at", "end_at"))
			if _, err := e.pool.Exec(e.ctx, `UPDATE reminder_queue SET claim = $1 WHERE task_id = $2`, uuid.New(), c); err != nil {
				t.Error(err)
			}
		})
	}
	e.loop.Workers = 1
	e.pass(1)
	if sends := e.fake.all(); len(sends) != 1 || sends[0].Payload.Task != a.String() {
		t.Fatalf("sends %+v", sends)
	}
	wantRows(t, e.rowsOf(b), "b15 2026-11-12 2026-11-12T11:45Z")
	wantRows(t, e.rowsOf(c), "b15 2026-11-12 2026-11-12T10:46Z claimed") // the other process's
}

// M2: a task row that does not decode fails neither the batch nor the loop:
// its row is not sent and is deleted (it can never fire); the others are sent.
func TestUndecodableTaskIsSkipped(t *testing.T) {
	e := newEnv(t)
	bad := e.create(e.timed(at("2026-11-12", "11:00"), "", before(15)))
	good := e.create(e.timed(at("2026-11-12", "11:00"), "", before(15)))
	// A shape the codec refuses, written behind the planner's back.
	if _, err := e.pool.Exec(e.ctx, `UPDATE task SET reminders = '[{"before_min":15,"minute":3}]' WHERE id = $1`, bad); err != nil {
		t.Fatal(err)
	}
	e.clk.set(at("2026-11-12", "10:45"))
	e.pass(1)
	if p := e.fake.all()[0].Payload; p.Task != good.String() {
		t.Fatalf("sent %s", p.Task)
	}
	wantRows(t, e.rowsOf(bad))
	wantRows(t, e.rowsOf(good))
}

// I2: on shutdown, Run stops starting the rows of its batch and returns once
// the sends in flight end (each bounded by the Deliverer's timeout); the rows
// it did not start stay claimed and are claimed again after their lease.
func TestRunStopsMidBatch(t *testing.T) {
	e := newEnv(t)
	const n = 20
	var muts []*pb.Mutation
	for i := 0; i < n; i++ {
		muts = append(muts, taskMut(pb.Op_OP_CREATE, uuid.New(), e.timed(at("2026-11-12", "11:00").Add(time.Duration(i)*time.Second), "", before(15)), createPaths...))
	}
	e.apply(muts...)
	e.clk.set(at("2026-11-12", "11:00"))
	slow := &blocking{started: make(chan struct{}, n)}
	d := &device.Deliverer{Store: device.NewStore(e.pool, e.clk.now), Transports: map[string]device.Transport{"webpush": slow}, Log: quiet, Timeout: 300 * time.Millisecond}
	l := loop.New(e.pool, d, e.clk.now, quiet)
	l.Workers = 2
	ctx, cancel := context.WithCancel(e.ctx)
	done := make(chan error, 1)
	go func() { done <- l.Run(ctx) }()
	<-slow.started
	cancel()
	stopped := time.Now()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second): // the whole batch would take 20 / 2 × 300 ms = 3 s
		t.Fatal("run did not return")
	}
	if took := time.Since(stopped); took > time.Second {
		t.Fatalf("run returned %v after cancel; the whole batch would take 3 s", took)
	}
	var claimed int
	if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM reminder_queue WHERE claim IS NOT NULL").Scan(&claimed); err != nil {
		t.Fatal(err)
	}
	started := len(slow.started) + 1 // one was read above
	if started > l.Workers+1 || claimed != n-started {
		t.Fatalf("started %d sends, %d rows left claimed; want ≤ %d started, the rest claimed", started, claimed, l.Workers+1)
	}
}

// blocking is a transport whose sends wait until their context ends.
type blocking struct{ started chan struct{} }

func (b *blocking) Send(ctx context.Context, _ device.Subscription, _ []byte, _ push.Options) error {
	b.started <- struct{}{}
	<-ctx.Done()
	return ctx.Err()
}

// M3: NextReminderWake is the earliest free row's fire or claimed row's lease end.
func TestNextReminderWake(t *testing.T) {
	e := newEnv(t)
	qs := q.New(e.pool)
	wake := func(now time.Time) string {
		t.Helper()
		w, err := qs.NextReminderWake(e.ctx, pgtype.Timestamptz{Time: now, Valid: true})
		if err != nil {
			t.Fatal(err)
		}
		if !w.Valid {
			return "none"
		}
		return w.Time.UTC().Format("15:04")
	}
	now := at("2026-11-12", "10:50")
	if got := wake(now); got != "none" {
		t.Fatalf("empty queue: %s", got)
	}
	a := e.create(e.timed(at("2026-11-12", "11:00"), "", before(15)))
	e.create(e.timed(at("2026-11-12", "12:00"), "", before(15)))
	if got := wake(now); got != "10:45" {
		t.Fatalf("free rows: %s", got)
	}
	if _, err := e.pool.Exec(e.ctx, `UPDATE reminder_queue SET claim = $1, claimed_until = $2 WHERE task_id = $3`, uuid.New(), at("2026-11-12", "10:52"), a); err != nil {
		t.Fatal(err)
	}
	if got := wake(now); got != "10:52" {
		t.Fatalf("a claimed row: %s", got)
	}
	if _, err := e.pool.Exec(e.ctx, `UPDATE reminder_queue SET claimed_until = $1 WHERE task_id = $2`, at("2026-11-12", "12:30"), a); err != nil {
		t.Fatal(err)
	}
	if got := wake(now); got != "11:45" {
		t.Fatalf("a long lease: %s", got)
	}
}

// A row whose task takes it no more (written without the hook, or claimed
// just before an apply changed the task) is not sent, and goes.
func TestUnwantedRowIsNotSent(t *testing.T) {
	e := newEnv(t)
	gone := e.create(e.timed(at("2026-11-12", "11:00"), "", before(15)))
	done := e.create(e.timed(at("2026-11-12", "11:00"), "FREQ=DAILY", before(15)))
	if _, err := e.pool.Exec(e.ctx, `UPDATE reminder_queue SET reminder = 'b30' WHERE task_id = $1`, gone); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `UPDATE task SET status = 'done', completed_at = $2 WHERE id = $1`, done, t0); err != nil {
		t.Fatal(err)
	}
	e.clk.set(at("2026-11-12", "10:46"))
	e.pass(0)
	wantRows(t, e.rowsOf(gone))
	wantRows(t, e.rowsOf(done))
}

// worker dev-reminders-due moves a row's instant to now (A38): it is sent as
// it is, with the occurrence's real start, then goes back to its real fire.
func TestARowMadeDueNowIsSent(t *testing.T) {
	e := newEnv(t)
	id := e.create(e.timed(at("2026-11-12", "11:00"), "", before(15)))
	now := at("2026-11-12", "10:05")
	e.clk.set(now)
	if _, err := q.New(e.pool).DevMakeRemindersDue(e.ctx, q.DevMakeRemindersDueParams{Now: pgtype.Timestamptz{Time: now, Valid: true}, TaskID: pgu(id)}); err != nil {
		t.Fatal(err)
	}
	e.pass(1)
	if p := e.fake.all()[0].Payload; p.FireAt != "2026-11-12T10:05:00Z" || p.Start != "2026-11-12T11:00:00Z" {
		t.Fatalf("payload %+v", p)
	}
	wantRows(t, e.rowsOf(id), "b15 2026-11-12 2026-11-12T10:45Z")
}

// Review Focus 3: rows that came due while no loop ran. A row 5 min late is
// sent by Run's first pass with no NOTIFY to wake it; one 2 h late is skipped
// (a plain task's row deleted).
func TestRunSendsWhatCameDueWhileDown(t *testing.T) {
	pool := dbtest.Pool(t)
	real := time.Now().UTC().Truncate(time.Second)
	// The tasks were created three hours ago (the hook's clock then; its NOTIFY went to no one).
	e := newEnvIn(t, pool, &clock{t: real.Add(-3 * time.Hour)})
	recent := e.create(e.timed(real.Add(-5*time.Minute), "", before(0)))
	old := e.create(e.timed(real.Add(-2*time.Hour), "", before(0)))

	l := e.newLoop(e.fake, time.Now)
	l.MaxSleep = time.Minute
	ctx, cancel := context.WithCancel(e.ctx)
	done := make(chan error, 1)
	start := time.Now()
	go func() { done <- l.Run(ctx) }()
	deadline := start.Add(5 * time.Second)
	for len(e.fake.all()) == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	took := time.Since(start)
	// Give the first pass time to finish the old row too.
	waitFor(t, func() bool { return len(e.rowsOf(old)) == 0 && len(e.rowsOf(recent)) == 0 })
	cancel()
	if err := <-done; err != nil {
		t.Fatalf("run: %v", err)
	}
	sends := e.fake.all()
	if len(sends) != 1 || sends[0].Payload.Task != recent.String() {
		t.Fatalf("sends %+v", sends)
	}
	if took > 2*time.Second {
		t.Fatalf("the first send came after %v: not the first pass", took)
	}
}

func waitFor(t *testing.T, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatal("condition not reached in 5 s")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// Run wakes on the NOTIFY of an apply, long before MaxSleep, and stops when
// its context ends.
func TestRunWakesOnNotify(t *testing.T) {
	e := newEnv(t)
	e.clk.set(time.Now())
	l := e.newLoop(e.fake, time.Now)
	l.MaxSleep = time.Minute
	ctx, cancel := context.WithCancel(e.ctx)
	done := make(chan error, 1)
	go func() { done <- l.Run(ctx) }()
	time.Sleep(200 * time.Millisecond) // the first pass is done and the loop sleeps
	// A reminder 1.5 s ahead: the NOTIFY makes the loop re-read its next wake.
	start := time.Now().Add(1500 * time.Millisecond)
	e.clk.set(time.Now())
	e.create(e.timed(start, "", before(0)))
	waitFor(t, func() bool { return len(e.fake.all()) == 1 })
	if late := e.fake.all()[0].At.Sub(start); late > time.Second {
		t.Fatalf("sent %v after the fire", late)
	}
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("run did not stop")
	}
}

// The budgets (spec §11.2). They count only when rerun alone.

// TestFireLatencyBudget: fire latency, due row → handed to the transport,
// ≤ 2 s p99 — real clock, Run, rows inserted through Apply firing over 20 s.
func TestFireLatencyBudget(t *testing.T) {
	if testing.Short() {
		t.Skip("budget")
	}
	pool := dbtest.Pool(t)
	clk := &clock{t: time.Now()}
	e := newEnvIn(t, pool, clk)
	l := e.newLoop(e.fake, time.Now)
	ctx, cancel := context.WithCancel(e.ctx)
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- l.Run(ctx) }()

	const n = 100
	base := time.Now().Add(2 * time.Second)
	fires := map[string]time.Time{}
	for i := 0; i < n; i++ {
		f := base.Add(time.Duration(i) * 200 * time.Millisecond) // over 20 s
		clk.set(time.Now())
		id := e.create(e.timed(f, "", before(0)))
		fires[id.String()] = f
	}
	deadline := base.Add(30 * time.Second)
	for len(e.fake.all()) < n && time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatalf("run: %v", err)
	}
	sends := e.fake.all()
	if len(sends) != n {
		t.Fatalf("sent %d of %d", len(sends), n)
	}
	lat := make([]time.Duration, 0, n)
	for _, s := range sends {
		lat = append(lat, s.At.Sub(fires[s.Payload.Task]))
	}
	sort.Slice(lat, func(i, j int) bool { return lat[i] < lat[j] })
	p99 := lat[(len(lat)*99+99)/100-1]
	t.Logf("fire latency p50 %v, p99 %v, max %v", lat[len(lat)/2], p99, lat[len(lat)-1])
	if p99 > 2*time.Second {
		t.Fatalf("fire latency p99 %v > 2 s", p99)
	}
}

// TestThousandDueRowsBudget: 1 000 rows due at once are sent within 10 s
// (fake transport).
func TestThousandDueRowsBudget(t *testing.T) {
	if testing.Short() {
		t.Skip("budget")
	}
	e := newEnv(t)
	const n = 1000
	for b := 0; b < n/100; b++ {
		var muts []*pb.Mutation
		for i := 0; i < 100; i++ {
			muts = append(muts, taskMut(pb.Op_OP_CREATE, uuid.New(), e.timed(at("2026-11-12", "11:00").Add(time.Duration(b*100+i)*time.Second), "", before(0)), createPaths...))
		}
		e.apply(muts...)
	}
	e.clk.set(at("2026-11-12", "11:30"))
	start := time.Now()
	sent, err := e.loop.Pass(e.ctx)
	took := time.Since(start)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%d rows sent in %v", sent, took)
	if sent != n || len(e.fake.all()) != n {
		t.Fatalf("sent %d (%d sends), want %d", sent, len(e.fake.all()), n)
	}
	if took > 10*time.Second {
		t.Fatalf("1 000 due rows took %v > 10 s", took)
	}
	var left int
	if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM reminder_queue").Scan(&left); err != nil || left != 0 {
		t.Fatalf("rows left %d, %v", left, err)
	}
}

// setAccessUntil writes the workspace's entitlement row as the billing block would: a trial ending at until, or
// (nil) a lifetime.
func (e *env) setAccessUntil(until *time.Time) {
	e.t.Helper()
	plan := "lifetime"
	if until != nil {
		plan = "trial"
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan, access_until) VALUES ($1, $2, $1, $3, $4)
		ON CONFLICT (id) DO UPDATE SET plan = EXCLUDED.plan, access_until = EXCLUDED.access_until`, e.user, e.ws, plan, until); err != nil {
		e.t.Fatal(err)
	}
}

// A workspace without access (billing spec §5.3) has its due reminders finalized without a send: a plain task's row
// goes, a series' takes its next fire, so nothing fires late after payment. Once access returns the next fire is
// sent. A workspace with access in the same claim is sent as usual.
func TestExpiredWorkspaceRemindersNotSent(t *testing.T) {
	e := newEnv(t)
	other := newEnvIn(t, e.pool, e.clk)
	series := e.create(e.timed(at("2026-11-12", "11:00"), "FREQ=DAILY", before(15)))
	plain := e.create(e.timed(at("2026-11-12", "11:00"), "", before(15)))
	theirs := other.create(other.timed(at("2026-11-12", "11:00"), "", before(15)))
	ended := at("2026-11-12", "10:30")
	e.setAccessUntil(&ended)

	e.clk.set(at("2026-11-12", "10:46"))
	e.pass(1)
	sends := e.fake.all()
	if len(sends) != 1 || sends[0].Payload.Task != theirs.String() || sends[0].Sub != other.sub {
		t.Fatalf("sends = %+v, want only the other workspace's", sends)
	}
	wantRows(t, e.rowsOf(series), "b15 2026-11-13 2026-11-13T10:45Z")
	wantRows(t, e.rowsOf(plain))
	wantRows(t, other.rowsOf(theirs))

	// Paid: the series' next fire is sent.
	e.setAccessUntil(nil)
	e.clk.set(at("2026-11-13", "10:46"))
	e.pass(1)
	if sends := e.fake.all(); len(sends) != 2 || sends[1].Payload.Task != series.String() || sends[1].Sub != e.sub {
		t.Fatalf("sends after payment = %+v", sends)
	}
	wantRows(t, e.rowsOf(series), "b15 2026-11-14 2026-11-14T10:45Z")
}

//go:build integration

package queue_test

import (
	"context"
	"sort"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/notify/queue"
	"todopia/server/internal/platform/db/dbtest"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

// The queue's budgets (spec M5c §11.2, plan R4: here, not in sync/engine, which
// may not import notify even in tests). A budget counts only when rerun alone.

func p50(d []time.Duration) time.Duration {
	s := append([]time.Duration(nil), d...)
	sort.Slice(s, func(i, j int) bool { return s[i] < s[j] })
	return s[len(s)/2]
}

// timedHook is the queue's hook wrapped so each call's duration is recorded.
func timedHook(h engine.Hook, into *[]time.Duration) engine.Hook {
	return func(ctx context.Context, tx pgx.Tx, ch []engine.Change) error {
		start := time.Now()
		err := h(ctx, tx, ch)
		*into = append(*into, time.Since(start))
		return err
	}
}

// moves applies n UPDATEs moving the series by a minute back and forth (each
// moves both rows) and returns the apply durations.
func moves(e *env, id uuid.UUID, start time.Time, n int) []time.Duration {
	var d []time.Duration
	for i := 0; i < n; i++ {
		s := start.Add(time.Duration(i%2) * time.Minute)
		m := taskMut(pb.Op_OP_UPDATE, id, &pb.Task{StartAt: timestamppb.New(s), EndAt: timestamppb.New(s.Add(time.Hour))}, "start_at", "end_at")
		began := time.Now()
		e.apply(m)
		d = append(d, time.Since(began))
	}
	return d
}

// TestHookBudgetSeriesUpdate: one task UPDATE with 2 reminders on a weekly
// series — apply ≤ 5 ms p50 overall, the hook ≤ 0.5 ms p50; the same applies on
// an engine without the hook are logged for comparison.
func TestHookBudgetSeriesUpdate(t *testing.T) {
	pool := dbtest.Pool(t)
	start := at("2026-11-12", "15:00")

	bare := newBareEnv(t, pool)
	bareID := bare.create(bare.timed(start, "FREQ=WEEKLY", before(30), before(15)))
	without := p50(moves(bare, bareID, start, 200))

	e := newBareEnv(t, pool)
	var hook []time.Duration
	e.eng.OnApply(timedHook(queue.New(e.clk.now).Hook, &hook))
	id := e.create(e.timed(start, "FREQ=WEEKLY", before(30), before(15)))
	if got := e.rowsOf(id); len(got) != 2 {
		t.Fatalf("rows: %v", got)
	}
	hook = hook[:0]
	apply := p50(moves(e, id, start, 200))
	h := p50(hook)
	t.Logf("series UPDATE with 2 reminders: apply p50 = %v (without the hook %v), hook p50 = %v over %d applies", apply, without, h, len(hook))
	if apply > 5*time.Millisecond {
		t.Errorf("apply p50 %v exceeds 5ms", apply)
	}
	if h > 500*time.Microsecond {
		t.Errorf("hook p50 %v exceeds 0.5ms", h)
	}
}

// TestHookBudgetNoReminders: a push of tasks without reminders — the hook ≤
// 0.1 ms p50 (one statement).
func TestHookBudgetNoReminders(t *testing.T) {
	e := newBareEnv(t, dbtest.Pool(t))
	var hook []time.Duration
	e.eng.OnApply(timedHook(queue.New(e.clk.now).Hook, &hook))
	ids := []uuid.UUID{
		e.create(e.timed(at("2026-11-12", "15:00"), "")),
		e.create(e.allDay("2026-11-13")),
		e.create(e.timed(at("2026-11-13", "15:00"), "FREQ=DAILY")),
	}
	hook = hook[:0]
	for i := 0; i < 200; i++ {
		muts := make([]*pb.Mutation, len(ids))
		for j, id := range ids {
			muts[j] = taskMut(pb.Op_OP_UPDATE, id, &pb.Task{Title: "t" + string(rune('a'+i%26))}, "title")
		}
		e.apply(muts...)
	}
	h := p50(hook)
	t.Logf("push of 3 tasks without reminders: hook p50 = %v over %d applies", h, len(hook))
	if h > 100*time.Microsecond {
		t.Errorf("hook p50 %v exceeds 0.1ms", h)
	}
}

// TestZoneChangeBudget: a zone change with 1 000 all-day tasks with reminders
// ≤ 100 ms (the whole apply, p50; every row moves each time).
func TestZoneChangeBudget(t *testing.T) {
	e := newEnv(t)
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind,
			start_date, end_date, reminders, created_at, updated_at)
		SELECT gen_random_uuid(), $1, $2, 'task ' || g, 'todo', 'a1', 'all_day',
			DATE '2026-11-14' + g % 60, DATE '2026-11-14' + g % 60,
			'[{"days_before":1,"minute":540},{"days_before":0,"minute":540}]', now(), now()
		FROM generate_series(1, 1000) g`, e.ws, e.inbox); err != nil {
		t.Fatal(err)
	}
	e.apply(settingsMut(e.settings, "Europe/Berlin"))
	if n := len(e.rows()); n != 2000 {
		t.Fatalf("%d rows, want 2000", n)
	}
	var d []time.Duration
	for i := 0; i < 9; i++ {
		zone := "America/New_York"
		if i%2 == 1 {
			zone = "Europe/Berlin"
		}
		start := time.Now()
		e.apply(settingsMut(e.settings, zone))
		d = append(d, time.Since(start))
	}
	got := p50(d)
	t.Logf("zone change, 1000 all-day tasks with 2 reminders each: apply p50 = %v over %d runs", got, len(d))
	if got > 100*time.Millisecond {
		t.Errorf("zone change p50 %v exceeds 100ms", got)
	}
}

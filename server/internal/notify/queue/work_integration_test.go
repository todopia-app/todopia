//go:build integration

package queue_test

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/notify/queue"
	"todopia/server/internal/platform/db/dbtest"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// What the queue adds to a push (spec M5c §11.2, plan R4: here, not in sync/engine, which may not import notify even in
// tests), counted (ADR 0090).

// hookWork is what the queue's hook adds to a push that apply makes on a task of seed's: the push with the hook less the
// same push without it.
func hookWork(t *testing.T, seed func(e *env) uuid.UUID, push func(id uuid.UUID) []*pb.Mutation) dbtest.Work {
	t.Helper()
	measure := func(hook bool) dbtest.Work {
		e := newBareEnv(t, dbtest.Pool(t))
		if hook {
			e.eng.OnApply(queue.New(e.clk.now).Hook)
		}
		id := seed(e)
		return dbtest.Measure(t, e.pool, func() { e.apply(push(id)...) })
	}
	with, without := measure(true), measure(false)
	t.Logf("with the hook %+v, without %+v", with, without)
	return dbtest.Work{Statements: with.Statements - without.Statements, Rows: with.Rows - without.Rows}
}

// TestHookWorkSeriesUpdate: moving a weekly series with 2 reminders moves both rows in one statement.
func TestHookWorkSeriesUpdate(t *testing.T) {
	t.Parallel()
	start := at("2026-11-12", "15:00")
	w := hookWork(t, func(e *env) uuid.UUID { return e.create(e.timed(start, "FREQ=WEEKLY", before(30), before(15))) },
		func(id uuid.UUID) []*pb.Mutation {
			s := start.Add(time.Minute)
			return []*pb.Mutation{taskMut(pb.Op_OP_UPDATE, id, &pb.Task{StartAt: timestamppb.New(s), EndAt: timestamppb.New(s.Add(time.Hour))}, "start_at", "end_at")}
		})
	if w.Statements > 1 || w.Rows > 2 {
		t.Errorf("the hook adds %+v", w)
	}
}

// TestHookWorkNoReminders: a push of tasks without reminders costs nothing more.
func TestHookWorkNoReminders(t *testing.T) {
	t.Parallel()
	var ids []uuid.UUID
	w := hookWork(t, func(e *env) uuid.UUID {
		ids = []uuid.UUID{
			e.create(e.timed(at("2026-11-12", "15:00"), "")),
			e.create(e.allDay("2026-11-13")),
			e.create(e.timed(at("2026-11-13", "15:00"), "FREQ=DAILY")),
		}
		return ids[0]
	}, func(uuid.UUID) []*pb.Mutation {
		var muts []*pb.Mutation
		for _, id := range ids {
			muts = append(muts, taskMut(pb.Op_OP_UPDATE, id, &pb.Task{Title: "renamed"}, "title"))
		}
		return muts
	})
	if w.Statements > 0 || w.Rows > 0 {
		t.Errorf("the hook adds %+v", w)
	}
}

// TestZoneChangeWork: a zone change moves the rows of 1 000 all-day tasks in as many statements as those of 10.
func TestZoneChangeWork(t *testing.T) {
	t.Parallel()
	change := func(tasks int) dbtest.Work {
		e := newEnv(t)
		if _, err := e.pool.Exec(e.ctx, `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind,
				start_date, end_date, reminders, created_at, updated_at)
			SELECT gen_random_uuid(), $1, $2, 'task ' || g, 'todo', 'a1', 'all_day',
				DATE '2026-11-14' + g % 60, DATE '2026-11-14' + g % 60,
				'[{"days_before":1,"minute":540},{"days_before":0,"minute":540}]', now(), now()
			FROM generate_series(1, $3) g`, e.ws, e.inbox, tasks); err != nil {
			t.Fatal(err)
		}
		e.apply(settingsMut(e.settings, "Europe/Berlin"))
		if n := len(e.rows()); n != 2*tasks {
			t.Fatalf("%d rows, want %d", n, 2*tasks)
		}
		return dbtest.Measure(t, e.pool, func() { e.apply(settingsMut(e.settings, "America/New_York")) })
	}
	few, many := change(10), change(1000)
	t.Logf("10 tasks %+v, 1000 tasks %+v", few, many)
	if many.Statements > few.Statements {
		t.Errorf("a zone change over 1000 tasks took %d statements, over 10 %d", many.Statements, few.Statements)
	}
}

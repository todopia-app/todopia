//go:build integration

package engine_test

import (
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/platform/db/dbtest"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// The work of the hot calls, counted: the same number on every machine (ADR 0089); their time is a target of foundation
// spec §12.1. Each limit is the count of the day it was written.

// TestApplyWork: a mutation costs the same few statements and rows in an empty workspace and in one of 5 000 tasks.
func TestApplyWork(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	task := uuid.New()
	e.applyAll(newTaskMut(task, inbox, "t", "a2"))
	cases := []struct {
		name string
		mut  func() *pb.Mutation
		max  dbtest.Work
	}{
		{"a new list", func() *pb.Mutation { return newListMut(uuid.New(), "l", "a2") }, dbtest.Work{Statements: 13, Rows: 6}},
		{"a new task", func() *pb.Mutation { return newTaskMut(uuid.New(), inbox, "t", "a2") }, dbtest.Work{Statements: 14, Rows: 8}},
		{"a task's description", func() *pb.Mutation { return descMut(task, "text") }, dbtest.Work{Statements: 13, Rows: 8}},
	}
	check := func(size string) {
		t.Helper()
		for _, c := range cases {
			m := c.mut()
			w := dbtest.Measure(t, e.pool, func() { e.applyAll(m) })
			t.Logf("%s, %s: %+v", c.name, size, w)
			if w.Statements > c.max.Statements || w.Rows > c.max.Rows {
				t.Errorf("%s, %s: %+v, at most %+v", c.name, size, w, c.max)
			}
		}
	}
	check("empty")
	seedTasks(t, e, inbox)
	check("5000 tasks")
}

// seedTasks writes 5 000 tasks, 50 tags and 3 000 links (the first 3 000 tasks, one tag each).
func seedTasks(t *testing.T, e *env, inbox uuid.UUID) {
	t.Helper()
	for _, q := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, created_at, updated_at)
			SELECT gen_random_uuid(), $1, $2, 'task ' || g, 'todo', 'a1', 'none', now(), now() FROM generate_series(1, 5000) g`, []any{e.ws, inbox}},
		{`INSERT INTO tag (id, workspace_id, name, sort_key)
			SELECT gen_random_uuid(), $1, 'tag' || g, 'a1' FROM generate_series(1, 50) g`, []any{e.ws}},
		{`INSERT INTO task_tag (id, workspace_id, task_id, tag_id)
			SELECT gen_random_uuid(), $1, t.id, g.id
			FROM (SELECT id, row_number() OVER (ORDER BY id) - 1 AS n FROM task WHERE workspace_id = $1 ORDER BY id LIMIT 3000) t
			JOIN (SELECT id, row_number() OVER (ORDER BY id) - 1 AS n FROM tag WHERE workspace_id = $1) g ON g.n = t.n % 50`, []any{e.ws}},
		{`ANALYZE task, tag, task_tag`, nil},
	} {
		if _, err := e.pool.Exec(e.ctx, q.sql, q.args...); err != nil {
			t.Fatal(err)
		}
	}
}

// TestBootstrapWork: the snapshot is a fixed number of statements, and each row is read once.
func TestBootstrapWork(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	seedTasks(t, e, e.inbox())
	w := dbtest.Measure(t, e.pool, func() {
		snap, err := e.eng.Bootstrap(e.ctx, e.ws)
		if err != nil || len(snap.Tasks) != 5000 || len(snap.Tags) != 50 || len(snap.TaskTags) != 3000 {
			t.Fatalf("bootstrap: %v (tasks %d, tags %d, links %d)", err, len(snap.GetTasks()), len(snap.GetTags()), len(snap.GetTaskTags()))
		}
	})
	t.Logf("%+v", w)
	if limit := (dbtest.Work{Statements: 15, Rows: 8100}); w.Statements > limit.Statements || w.Rows > limit.Rows {
		t.Errorf("bootstrap = %+v, at most %+v", w, limit)
	}
}

// TestBatchPurgeWork is spec M5a §8.4: purging a list of 1 000 tasks and 1 000 links writes 2 001 changes in one
// transaction that holds the workspace lock, so its statements do not grow with the rows.
func TestBatchPurgeWork(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	g := uuid.New()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO tag (id, workspace_id, name, sort_key) VALUES ($1, $2, 'g', 'a1')`, g, e.ws); err != nil {
		t.Fatal(err)
	}
	purge := func(tasks int) dbtest.Work {
		l, batch := uuid.New(), uuid.New()
		e.applyAll(newListMut(l, "l", "a2"))
		if _, err := e.pool.Exec(e.ctx, `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, created_at, updated_at)
			SELECT gen_random_uuid(), $1, $2, 'task ' || n, 'todo', 'a1', 'none', now(), now() FROM generate_series(1, $3) n`, e.ws, l, tasks); err != nil {
			t.Fatal(err)
		}
		if _, err := e.pool.Exec(e.ctx, `INSERT INTO task_tag (id, workspace_id, task_id, tag_id)
			SELECT gen_random_uuid(), $1, id, $2 FROM task WHERE list_id = $3`, e.ws, g, l); err != nil {
			t.Fatal(err)
		}
		del := ackID(t, e.apply(delMut(kindList, l, batch))[0])
		var ack int64
		w := dbtest.Measure(t, e.pool, func() { ack = int64(ackID(t, e.apply(batchPurgeMut(kindList, l, batch))[0])) })
		if got, want := ack-int64(del), int64(2*tasks+1); got != want {
			t.Fatalf("%d changes, want %d", got, want)
		}
		return w
	}
	few, many := purge(10), purge(1000)
	t.Logf("10 tasks %+v, 1000 tasks %+v", few, many)
	if many.Statements > few.Statements {
		t.Errorf("purging 1000 tasks took %d statements, 10 tasks %d", many.Statements, few.Statements)
	}
}

// TestApplyReferenceWork is spec M5d §11.2: a description save that adds one reference (one attachment_ref row, one
// attachment flip) costs a few statements more than a plain save, whatever the workspace holds.
func TestApplyReferenceWork(t *testing.T) {
	t.Parallel()
	e := newAttEnv(t)
	inbox := e.inbox()
	task := uuid.New()
	e.applyAll(newTaskMut(task, inbox, "t", "a1"))
	for i := 0; i < 2000; i += 50 {
		var muts []*pb.Mutation
		for range 50 {
			muts = append(muts, attMut(uuid.Must(uuid.NewV7()), task))
		}
		e.applyAll(muts...)
	}
	if _, err := e.pool.Exec(e.ctx, `ANALYZE attachment`); err != nil {
		t.Fatal(err)
	}
	att := uuid.Must(uuid.NewV7())
	e.applyAll(attMut(att, task))
	plain := dbtest.Measure(t, e.pool, func() { e.applyAll(descMut(task, "text")) })
	adding := dbtest.Measure(t, e.pool, func() { e.applyAll(descMut(task, ref(att))) })
	t.Logf("a plain save %+v, one adding a reference %+v", plain, adding)
	if limit := (dbtest.Work{Statements: 3, Rows: 6}); adding.Statements-plain.Statements > limit.Statements || adding.Rows-plain.Rows > limit.Rows {
		t.Errorf("a reference adds %+v to %+v, at most %+v", adding, plain, limit)
	}
}

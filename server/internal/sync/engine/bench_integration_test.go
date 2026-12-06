//go:build integration

package engine_test

import (
	"sort"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

func p50(d []time.Duration) time.Duration {
	sort.Slice(d, func(i, j int) bool { return d[i] < d[j] })
	return d[len(d)/2]
}

func TestApplyBudget(t *testing.T) {
	e := newEnv(t)
	inbox := e.inbox()
	var d []time.Duration
	for i := 0; i < 200; i++ {
		m := newListMut(uuid.New(), "l", "a2")
		if i%2 == 1 {
			m = newTaskMut(uuid.New(), inbox, "t", "a2")
		}
		start := time.Now()
		res, err := e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{m})
		d = append(d, time.Since(start))
		if err != nil || res[0].GetAck() == nil {
			t.Fatalf("apply: %v %v", err, res)
		}
	}
	got := p50(d)
	t.Logf("apply p50 = %v over %d applies", got, len(d))
	if got > 5*time.Millisecond {
		t.Fatalf("apply p50 %v exceeds 5ms", got)
	}
}

func TestBootstrapBudget(t *testing.T) {
	e := newEnv(t)
	inbox := e.inbox()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, created_at, updated_at)
		SELECT gen_random_uuid(), $1, $2, 'task ' || g, 'todo', 'a1', 'none', now(), now() FROM generate_series(1, 5000) g`, e.ws, inbox); err != nil {
		t.Fatal(err)
	}
	// 50 tags and 3000 links (the first 3000 tasks, one tag each), so the
	// bootstrap's tag and task_tag reads return rows.
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO tag (id, workspace_id, name, sort_key)
		SELECT gen_random_uuid(), $1, 'tag' || g, 'a1' FROM generate_series(1, 50) g`, e.ws); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO task_tag (id, workspace_id, task_id, tag_id)
		SELECT gen_random_uuid(), $1, t.id, g.id
		FROM (SELECT id, row_number() OVER (ORDER BY id) - 1 AS n FROM task WHERE workspace_id = $1 ORDER BY id LIMIT 3000) t
		JOIN (SELECT id, row_number() OVER (ORDER BY id) - 1 AS n FROM tag WHERE workspace_id = $1) g ON g.n = t.n % 50`, e.ws); err != nil {
		t.Fatal(err)
	}
	var d []time.Duration
	for i := 0; i < 10; i++ {
		start := time.Now()
		snap, err := e.eng.Bootstrap(e.ctx, e.ws)
		d = append(d, time.Since(start))
		if err != nil || len(snap.Tasks) != 5000 || len(snap.Tags) != 50 || len(snap.TaskTags) != 3000 {
			t.Fatalf("bootstrap: %v (tasks %d, tags %d, links %d)", err, len(snap.GetTasks()), len(snap.GetTags()), len(snap.GetTaskTags()))
		}
	}
	got := p50(d)
	t.Logf("bootstrap(5000 tasks, 50 tags, 3000 links) p50 = %v over %d runs", got, len(d))
	if got > 100*time.Millisecond {
		t.Fatalf("bootstrap p50 %v exceeds 100ms", got)
	}
}

// TestBatchPurgeBench is spec M5a §8.4: a batch purge of a list holding 1 000 tasks and 1 000
// links through Apply, p50 printed (no binding target: the 5 ms apply budget is for ordinary
// mutations; this is one long transaction holding the workspace lock).
func TestBatchPurgeBench(t *testing.T) {
	e := newEnv(t)
	g := uuid.New()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO tag (id, workspace_id, name, sort_key) VALUES ($1, $2, 'g', 'a1')`, g, e.ws); err != nil {
		t.Fatal(err)
	}
	var d []time.Duration
	for i := 0; i < 7; i++ {
		l, batch := uuid.New(), uuid.New()
		e.applyAll(newListMut(l, "l", "a2"))
		if _, err := e.pool.Exec(e.ctx, `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, created_at, updated_at)
			SELECT gen_random_uuid(), $1, $2, 'task ' || n, 'todo', 'a1', 'none', now(), now() FROM generate_series(1, 1000) n`, e.ws, l); err != nil {
			t.Fatal(err)
		}
		if _, err := e.pool.Exec(e.ctx, `INSERT INTO task_tag (id, workspace_id, task_id, tag_id)
			SELECT gen_random_uuid(), $1, id, $2 FROM task WHERE list_id = $3`, e.ws, g, l); err != nil {
			t.Fatal(err)
		}
		del := ackID(t, e.apply(delMut(kindList, l, batch))[0])
		start := time.Now()
		ack := ackID(t, e.apply(batchPurgeMut(kindList, l, batch))[0])
		d = append(d, time.Since(start))
		if ack-del != 2001 {
			t.Fatalf("%d changes, want 2001", ack-del)
		}
	}
	t.Logf("batch purge (1 list, 1000 tasks, 1000 links = 2001 changes) p50 = %v over %d runs", p50(d), len(d))
}

// TestApplyReferenceBudget is spec M5d §11.2: a description save that adds one reference (one
// attachment_ref row, one attachment flip) applies in <= 5 ms p50, and the task codec's Cascade
// step (the reference diff) takes <= 0.3 ms p50.
func TestApplyReferenceBudget(t *testing.T) {
	e := newAttEnv(t)
	inbox := e.inbox()
	const n = 200
	tasks, atts := make([]uuid.UUID, n), make([]uuid.UUID, n)
	for i := range tasks {
		tasks[i], atts[i] = uuid.New(), uuid.Must(uuid.NewV7())
	}
	for i := 0; i < n; i += 50 {
		var muts []*pb.Mutation
		for j := i; j < i+50; j++ {
			muts = append(muts, newTaskMut(tasks[j], inbox, "t", "a1"), attMut(atts[j], tasks[j]))
		}
		e.applyAll(muts...)
	}

	// The Cascade step alone, in a transaction rolled back afterwards.
	tx, err := e.pool.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	ctx := entity.WithNow(e.ctx, e.clk.now())
	codec := entity.TaskCodec{}
	var d []time.Duration
	for i := range tasks {
		prev, ok, err := codec.Load(ctx, tx, e.ws, tasks[i])
		if err != nil || !ok {
			t.Fatalf("load: %v %v", ok, err)
		}
		next := prev.(entity.TaskRow)
		next.DescriptionMD = ref(atts[i])
		start := time.Now()
		out, err := codec.Cascade(ctx, tx, e.ws, prev, next, planner.OpUpdate)
		d = append(d, time.Since(start))
		if err != nil || len(out) != 1 {
			t.Fatalf("cascade: %v %v", out, err)
		}
	}
	_ = tx.Rollback(e.ctx)
	cascade := p50(d)

	d = d[:0]
	for i := range tasks {
		start := time.Now()
		res, err := e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{descMut(tasks[i], ref(atts[i]))})
		d = append(d, time.Since(start))
		if err != nil || res[0].GetAck() == nil {
			t.Fatalf("apply: %v %v", err, res)
		}
	}
	apply := p50(d)
	t.Logf("description save adding one reference: apply p50 = %v, Cascade p50 = %v over %d saves", apply, cascade, n)
	if apply > 5*time.Millisecond {
		t.Fatalf("apply p50 %v exceeds 5ms", apply)
	}
	if cascade > 300*time.Microsecond {
		t.Fatalf("Cascade p50 %v exceeds 0.3ms", cascade)
	}
}

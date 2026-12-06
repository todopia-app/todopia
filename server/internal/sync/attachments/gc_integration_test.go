//go:build integration

package attachments_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/attachments"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

type recPub struct{}

func (recPub) Publish(uuid.UUID, []*pb.Change) {}
func (recPub) Reset(uuid.UUID)                 {}

// gcEnv is an engine on the clock t0 with one workspace and a task to own attachments.
type gcEnv struct {
	t    *testing.T
	pool *pgxpool.Pool
	eng  *engine.Engine
	ws   uuid.UUID
	task uuid.UUID
}

func newGCEnv(t *testing.T) *gcEnv {
	t.Helper()
	pool := dbtest.Pool(t)
	eng := engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: 1 << 30}), recPub{}, func() time.Time { return t0 })
	e := &gcEnv{t: t, pool: pool, eng: eng}
	e.ws, e.task = e.workspace()
	return e
}

// workspace creates a user with a personal workspace and one task in its inbox.
func (e *gcEnv) workspace() (ws, task uuid.UUID) {
	e.t.Helper()
	ctx := context.Background()
	user := uuid.New()
	if _, err := q.New(e.pool).CreateUser(ctx, q.CreateUserParams{ID: pgUUID(user), Email: user.String() + "@example.test"}); err != nil {
		e.t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspace(ctx, user)
	if err != nil {
		e.t.Fatal(err)
	}
	snap, err := e.eng.Bootstrap(ctx, ws)
	if err != nil {
		e.t.Fatal(err)
	}
	var inbox string
	for _, l := range snap.Lists {
		if l.Kind == pb.ListKind_LIST_KIND_INBOX {
			inbox = l.Id
		}
	}
	task = uuid.New()
	res, err := e.eng.Apply(ctx, ws, user, []*pb.Mutation{{
		ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: task.String(), Op: pb.Op_OP_CREATE,
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"list_id", "title", "status", "sort_key", "schedule_kind"}},
		Patch: &pb.Mutation_Task{Task: &pb.Task{ListId: inbox, Title: "t", Status: pb.TaskStatus_TASK_STATUS_TODO,
			SortKey: "a1", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}},
	}})
	if err != nil || res[0].GetAck() == nil {
		e.t.Fatalf("create task: %v %v", res, err)
	}
	return ws, task
}

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

// insert stores an attachment row of ws directly with the given state: unref is when it lost its last
// reference (zero = referenced), created is its creation, pending its upload state.
func (e *gcEnv) insert(ws, task uuid.UUID, unref, created time.Time, pending bool) uuid.UUID {
	e.t.Helper()
	id := uuid.Must(uuid.NewV7())
	state, ready := "ready", &created
	if pending {
		state, ready = "pending", nil
	}
	var unrefAt *time.Time
	if !unref.IsZero() {
		unrefAt = &unref
	}
	_, err := e.pool.Exec(context.Background(), `INSERT INTO attachment
		(id, workspace_id, task_id, kind, name, mime, size_bytes, upload_state, referenced, unreferenced_since, ready_at, created_at, updated_at)
		VALUES ($1, $2, $3, 'file', 'a.pdf', 'application/pdf', 10, $4, $5, $6, $7, $8, $8)`,
		id, ws, task, state, unrefAt == nil, unrefAt, ready, created)
	if err != nil {
		e.t.Fatal(err)
	}
	return id
}

func (e *gcEnv) has(id uuid.UUID) bool {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(context.Background(), `SELECT count(*) FROM attachment WHERE id = $1`, id).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n == 1
}

func (e *gcEnv) purgeChanges(ws uuid.UUID) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(context.Background(), `SELECT count(*) FROM changes WHERE workspace_id = $1 AND entity = 6 AND op = 5`, ws).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func (e *gcEnv) prefixRows(ws, id uuid.UUID) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(context.Background(), `SELECT count(*) FROM blob_deletion WHERE prefix = $1`, "ws/"+ws.String()+"/"+id.String()+"/").Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

// A7: unreferenced for more than 30 days (on the given clock), or pending for more than 30 days; each
// purge is a change, enqueues its prefix twice and wakes the loop.
func TestGC(t *testing.T) {
	e := newGCEnv(t)
	day30 := 30 * 24 * time.Hour
	old := e.insert(e.ws, e.task, t0.Add(-day30-time.Second), t0.Add(-40*24*time.Hour), false)
	edge := e.insert(e.ws, e.task, t0.Add(-day30+time.Second), t0.Add(-40*24*time.Hour), false)
	referenced := e.insert(e.ws, e.task, time.Time{}, t0.Add(-90*24*time.Hour), false)
	stalePending := e.insert(e.ws, e.task, t0.Add(-31*24*time.Hour), t0.Add(-31*24*time.Hour), true)
	freshPending := e.insert(e.ws, e.task, t0.Add(-2*24*time.Hour), t0.Add(-2*24*time.Hour), true)
	// A pending row that is referenced (its description saved, its upload never finished) goes too.
	stalePendingRef := e.insert(e.ws, e.task, time.Time{}, t0.Add(-31*24*time.Hour), true)

	// A listener proves the wake-up: pg_notify is delivered on commit.
	ctx := context.Background()
	conn, err := e.pool.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Release()
	if _, err := conn.Exec(ctx, "LISTEN tp_blobs"); err != nil {
		t.Fatal(err)
	}

	n, err := attachments.GC(ctx, e.eng, e.pool, t0)
	if err != nil || n != 3 {
		t.Fatalf("GC = %d, %v; want 3", n, err)
	}
	for name, id := range map[string]uuid.UUID{"old": old, "stale pending": stalePending, "stale pending referenced": stalePendingRef} {
		if e.has(id) || e.prefixRows(e.ws, id) != 2 {
			t.Errorf("%s: row kept %v or outbox rows %d, want purged and 2", name, e.has(id), e.prefixRows(e.ws, id))
		}
	}
	for name, id := range map[string]uuid.UUID{"edge": edge, "referenced": referenced, "fresh pending": freshPending} {
		if !e.has(id) || e.prefixRows(e.ws, id) != 0 {
			t.Errorf("%s: purged or enqueued, want kept", name)
		}
	}
	if got := e.purgeChanges(e.ws); got != 3 {
		t.Errorf("purge changes = %d, want 3", got)
	}
	wctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if _, err := conn.Conn().WaitForNotification(wctx); err != nil {
		t.Errorf("no tp_blobs notification: %v", err)
	}

	// The second run has nothing to do.
	if n, err := attachments.GC(ctx, e.eng, e.pool, t0); err != nil || n != 0 {
		t.Fatalf("second GC = %d, %v", n, err)
	}
	// 31 days later the edge row has aged out.
	if n, err := attachments.GC(ctx, e.eng, e.pool, t0.Add(24*time.Hour)); err != nil || n != 1 || e.has(edge) {
		t.Fatalf("GC a day later = %d, %v, edge kept %v", n, err, e.has(edge))
	}
}

// The candidates are read in batches (keyset pages of the select's LIMIT); each purge is a transaction of
// its own, so every row is purged whatever the batch size.
func TestGCBatches(t *testing.T) {
	e := newGCEnv(t)
	ws2, task2 := e.workspace()
	var ids []uuid.UUID
	for i := range 7 {
		ws, task := e.ws, e.task
		if i%2 == 1 {
			ws, task = ws2, task2
		}
		ids = append(ids, e.insert(ws, task, t0.Add(-31*24*time.Hour), t0.Add(-40*24*time.Hour), false))
	}
	var sizes []int
	e.eng.OnApply(func(_ context.Context, _ pgx.Tx, chs []engine.Change) error {
		sizes = append(sizes, len(chs))
		return nil
	})
	var pages []int
	n, err := attachments.GCWith(context.Background(), e.eng, e.pool, t0, 3, func(c []q.AttachmentsToCollectRow) { pages = append(pages, len(c)) })
	if err != nil || n != 7 {
		t.Fatalf("GC = %d, %v", n, err)
	}
	if len(pages) != 3 || pages[0] != 3 || pages[1] != 3 || pages[2] != 1 {
		t.Fatalf("pages %v, want 3, 3, 1", pages)
	}
	if len(sizes) != 7 {
		t.Fatalf("transactions %v, want 7 of one change", sizes)
	}
	for _, id := range ids {
		if e.has(id) {
			t.Fatal("a row is left")
		}
	}
}

// The race between the GC's select and its purge (final review, T5): the purge re-checks the row under the
// workspace lock. A row re-referenced, or completed, in the window is kept; a row that vanished (purged with
// its task meanwhile) is skipped, never an error, and the rest still go.
func TestGCRace(t *testing.T) {
	e := newGCEnv(t)
	day31 := t0.Add(-31 * 24 * time.Hour)
	reref := e.insert(e.ws, e.task, day31, t0.Add(-40*24*time.Hour), false)
	completed := e.insert(e.ws, e.task, time.Time{}, day31, true) // referenced, its upload never finished
	vanished := e.insert(e.ws, e.task, day31, t0.Add(-40*24*time.Hour), false)
	stale := e.insert(e.ws, e.task, day31, t0.Add(-40*24*time.Hour), false)
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := e.pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	n, err := attachments.GCWith(ctx, e.eng, e.pool, t0, 100, func(c []q.AttachmentsToCollectRow) {
		if len(c) != 4 {
			t.Errorf("selected %d, want 4", len(c))
		}
		// Between the select and the purges: a description refers to one again, an upload completes,
		// a row goes with its task.
		exec(`UPDATE attachment SET referenced = true, unreferenced_since = NULL WHERE id = $1`, reref)
		exec(`UPDATE attachment SET upload_state = 'ready', ready_at = $2 WHERE id = $1`, completed, t0)
		exec(`DELETE FROM attachment WHERE id = $1`, vanished)
	})
	if err != nil || n != 1 {
		t.Fatalf("GC = %d, %v; want 1 and no error", n, err)
	}
	if !e.has(reref) || !e.has(completed) || e.prefixRows(e.ws, reref) != 0 || e.prefixRows(e.ws, completed) != 0 {
		t.Errorf("re-referenced kept %v, completed kept %v: want both kept and not enqueued", e.has(reref), e.has(completed))
	}
	if e.has(stale) || e.prefixRows(e.ws, stale) != 2 {
		t.Errorf("stale kept %v: want purged", e.has(stale))
	}
	if got := e.purgeChanges(e.ws); got != 1 {
		t.Errorf("purge changes = %d, want 1", got)
	}
}

// One failing purge is logged and skipped; the others (another workspace) still go, and GC returns the
// number purged and the error.
func TestGCFailingPurge(t *testing.T) {
	e := newGCEnv(t)
	ws2, task2 := e.workspace()
	bad := e.insert(e.ws, e.task, t0.Add(-31*24*time.Hour), t0.Add(-40*24*time.Hour), false)
	good := e.insert(ws2, task2, t0.Add(-31*24*time.Hour), t0.Add(-40*24*time.Hour), false)
	e.eng.OnApply(func(_ context.Context, _ pgx.Tx, chs []engine.Change) error {
		for _, c := range chs {
			if c.Msg.EntityId == bad.String() {
				return errors.New("hook refuses")
			}
		}
		return nil
	})
	n, err := attachments.GC(context.Background(), e.eng, e.pool, t0)
	if n != 1 || err == nil {
		t.Fatalf("GC = %d, %v; want 1 and an error", n, err)
	}
	if !e.has(bad) || e.has(good) || e.prefixRows(e.ws, bad) != 0 || e.prefixRows(ws2, good) != 2 {
		t.Fatalf("bad kept %v, good kept %v", e.has(bad), e.has(good))
	}
}

// setAccessUntil writes ws's entitlement row as the billing block would: a trial ending at until, or (nil) a lifetime.
func (e *gcEnv) setAccessUntil(ws uuid.UUID, until *time.Time) {
	e.t.Helper()
	plan := "lifetime"
	if until != nil {
		plan = "trial"
	}
	if _, err := e.pool.Exec(context.Background(), `INSERT INTO entitlement (id, workspace_id, user_id, plan, access_until)
		SELECT owner_id, id, owner_id, $2, $3 FROM workspace WHERE id = $1
		ON CONFLICT (id) DO UPDATE SET plan = EXCLUDED.plan, access_until = EXCLUDED.access_until`, ws, plan, until); err != nil {
		e.t.Fatal(err)
	}
}

// A workspace without access at the run's now (billing spec §5.3) keeps its unreferenced and stale pending
// attachments past the 30 days ("nothing is deleted"); another workspace's are purged; once access returns the next
// run purges them.
func TestGCSkipsExpired(t *testing.T) {
	e := newGCEnv(t)
	otherWS, otherTask := e.workspace()
	old := t0.Add(-31 * 24 * time.Hour)
	unref := e.insert(e.ws, e.task, old, old, false)
	pending := e.insert(e.ws, e.task, old, old, true)
	theirs := e.insert(otherWS, otherTask, old, old, false)
	ended := t0.Add(-time.Hour)
	e.setAccessUntil(e.ws, &ended)

	ctx := context.Background()
	if n, err := attachments.GC(ctx, e.eng, e.pool, t0); err != nil || n != 1 {
		t.Fatalf("GC = %d, %v; want only the other workspace's", n, err)
	}
	if !e.has(unref) || !e.has(pending) || e.has(theirs) {
		t.Fatalf("kept unref %v, pending %v, theirs %v", e.has(unref), e.has(pending), e.has(theirs))
	}

	e.setAccessUntil(e.ws, nil)
	if n, err := attachments.GC(ctx, e.eng, e.pool, t0); err != nil || n != 2 || e.has(unref) || e.has(pending) {
		t.Fatalf("GC after payment = %d, %v", n, err)
	}
}

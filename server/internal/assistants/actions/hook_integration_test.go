//go:build integration

package actions_test

import (
	"context"
	"errors"
	"os"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/platform/db/dbtest"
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

type env struct {
	t     *testing.T
	ctx   context.Context
	pool  *pgxpool.Pool
	clk   *clock
	eng   *engine.Engine
	user  uuid.UUID
	ws    uuid.UUID
	inbox uuid.UUID
	grant uuid.UUID
}

// newEnv builds an engine with the action log's hook, then the extra hooks, and an account with a workspace and an
// assistant's grant.
func newEnv(t *testing.T, extra ...engine.Hook) *env {
	t.Helper()
	ctx := context.Background()
	pool := dbtest.Pool(t)
	reg := entity.Default(entity.Options{})
	e := &env{t: t, ctx: ctx, pool: pool, clk: &clock{t: time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC)}}
	e.eng = engine.New(pool, reg, nil, e.clk.now)
	e.eng.OnApply(actions.NewRecorder(reg).Hook)
	for _, h := range extra {
		e.eng.OnApply(h)
	}
	e.user = e.newUser()
	var err error
	if e.ws, err = e.eng.CreatePersonalWorkspace(ctx, e.user); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT id FROM list WHERE workspace_id = $1 AND kind = 'inbox'`, e.ws).Scan(&e.inbox); err != nil {
		t.Fatal(err)
	}
	e.grant = e.newGrant(e.user, e.ws)
	return e
}

func (e *env) newUser() uuid.UUID {
	e.t.Helper()
	u := uuid.New()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO app_user (id, email) VALUES ($1, $2)`, u, u.String()+"@example.com"); err != nil {
		e.t.Fatal(err)
	}
	return u
}

func (e *env) newGrant(user, ws uuid.UUID) uuid.UUID {
	e.t.Helper()
	g := uuid.New()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO assistant_grant (id, user_id, workspace_id, client_id, client_name, hosted, scopes, created_at, last_used_at, expires_at)
		VALUES ($1, $2, $3, 'https://claude.ai/client.json', 'Claude', true, '{tasks:read,tasks:write}', now(), now(), now() + interval '90 days')`, g, user, ws); err != nil {
		e.t.Fatal(err)
	}
	return g
}

func (e *env) meta(tool, summary string) actions.Meta {
	return actions.Meta{ID: uuid.Must(uuid.NewV7()), GrantID: e.grant, ClientID: "https://claude.ai/client.json", ClientName: "Claude",
		Tool: tool, Summary: summary}
}

// apply pushes muts as the account with ctx (a plain push, or one WithMeta) and fails on an error.
func (e *env) apply(ctx context.Context, muts ...*pb.Mutation) []*pb.MutationResult {
	e.t.Helper()
	res, err := e.eng.Apply(ctx, e.ws, e.user, muts)
	if err != nil {
		e.t.Fatalf("apply: %v", err)
	}
	return res
}

func (e *env) actionCount() int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM assistant_action`).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func (e *env) load(id uuid.UUID) actions.Action {
	e.t.Helper()
	a, err := actions.Load(e.ctx, e.pool, e.user, id)
	if err != nil {
		e.t.Fatalf("load %s: %v", id, err)
	}
	return a
}

func mask(p ...string) *fieldmaskpb.FieldMask { return &fieldmaskpb.FieldMask{Paths: p} }

func createTask(id, list uuid.UUID, title string) *pb.Mutation {
	return &pb.Mutation{
		ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("list_id", "title", "status", "sort_key", "schedule_kind"),
		Patch: &pb.Mutation_Task{Task: &pb.Task{ListId: list.String(), Title: title, Status: pb.TaskStatus_TASK_STATUS_TODO,
			SortKey: "a1", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}},
	}
}

func createSubtask(id, parent, list uuid.UUID, title string) *pb.Mutation {
	m := createTask(id, list, title)
	m.Mask.Paths = append(m.Mask.Paths, "parent_task_id")
	m.GetTask().ParentTaskId = parent.String()
	return m
}

func renameTask(id uuid.UUID, title string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask("title"), Patch: &pb.Mutation_Task{Task: &pb.Task{Title: title}}}
}

func trashTask(id, batch uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_DELETE,
		TrashBatchId: batch.String()}
}

func restoreTask(id, batch uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_RESTORE,
		TrashBatchId: batch.String()}
}

func purgeBatch(id, batch uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_PURGE,
		TrashBatchId: batch.String()}
}

func wantAcks(t *testing.T, res []*pb.MutationResult) {
	t.Helper()
	for i, r := range res {
		if r.GetAck() == nil {
			t.Fatalf("mutation %d: %v, want an ack", i, r)
		}
	}
}

// Every codec the engine ships encodes its change rows in one pass: the hook encodes a pre-image with the same
// function the engine fills Change.Msg's row with.
func TestEveryCodecEncodesChanges(t *testing.T) {
	t.Parallel()
	reg := entity.Default(entity.Options{})
	for k := range pb.EntityKind_name {
		kind := pb.EntityKind(k)
		codec, ok := reg.Get(kind)
		if !ok {
			continue
		}
		if _, ok := codec.(entity.ChangeEncoder); !ok {
			t.Errorf("the %s codec is not an entity.ChangeEncoder", kind)
		}
	}
}

func TestHookIgnoresPushesWithoutMeta(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := uuid.New()
	wantAcks(t, e.apply(e.ctx, createTask(id, e.inbox, "Plain")))
	wantAcks(t, e.apply(e.ctx, renameTask(id, "Still plain"), trashTask(id, uuid.New())))
	if n := e.actionCount(); n != 0 {
		t.Fatalf("assistant_action rows after plain pushes = %d, want 0", n)
	}
}

func TestHookRecordsUpdateBeforeAndAfter(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := uuid.New()
	wantAcks(t, e.apply(e.ctx, createTask(id, e.inbox, "Old")))
	e.clk.add(time.Minute)
	m := e.meta("update_tasks", "Renamed a task")
	wantAcks(t, e.apply(actions.WithMeta(e.ctx, m), renameTask(id, "New")))

	if n := e.actionCount(); n != 1 {
		t.Fatalf("assistant_action rows = %d, want 1", n)
	}
	a := e.load(m.ID)
	if a.ID != m.ID || a.UserID != e.user || a.WorkspaceID != e.ws || a.GrantID == nil || *a.GrantID != e.grant ||
		a.ClientID != m.ClientID || a.ClientName != "Claude" || a.Tool != "update_tasks" || a.Summary != "Renamed a task" ||
		!a.CreatedAt.Equal(e.clk.now()) || a.UndoneAt != nil {
		t.Fatalf("action = %+v", a)
	}
	if !slices.Equal(a.Titles, []string{"New"}) {
		t.Fatalf("titles = %q, want [New]", a.Titles)
	}
	if len(a.Steps) != 1 {
		t.Fatalf("steps = %d, want 1: %+v", len(a.Steps), a.Steps)
	}
	s := a.Steps[0]
	if s.Entity != pb.EntityKind_ENTITY_KIND_TASK || s.ID != id || s.Op != pb.Op_OP_UPDATE || s.TrashBatchID != "" {
		t.Fatalf("step = %+v", s)
	}
	if s.Before.GetEntity() != pb.EntityKind_ENTITY_KIND_TASK || s.Before.GetEntityId() != id.String() ||
		s.Before.GetTask().GetTitle() != "Old" || s.Before.GetTask().GetId() != id.String() {
		t.Fatalf("before = %v, want the row titled Old", s.Before)
	}
	if s.After.GetTask().GetTitle() != "New" || s.After.GetOp() != pb.Op_OP_UPDATE ||
		!s.After.GetTask().GetUpdatedAt().AsTime().Equal(e.clk.now()) {
		t.Fatalf("after = %v, want the row titled New", s.After)
	}
}

func TestHookRecordsCreateAndTrash(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	parent, child := uuid.New(), uuid.New()
	wantAcks(t, e.apply(e.ctx, createTask(parent, e.inbox, "Parent"), createSubtask(child, parent, e.inbox, "Child")))
	created, batch := uuid.New(), uuid.New()
	m := e.meta("add_tasks", "")
	wantAcks(t, e.apply(actions.WithMeta(e.ctx, m), createTask(created, e.inbox, "Created"), trashTask(parent, batch)))

	a := e.load(m.ID)
	if !slices.Equal(a.Titles, []string{"Created", "Parent"}) {
		t.Fatalf("titles = %q", a.Titles)
	}
	// The subtask trashed with its parent is a cascade: the root's restore brings it back, so it is no step.
	if len(a.Steps) != 2 {
		t.Fatalf("steps = %d, want 2 (the create, the root of the trash): %+v", len(a.Steps), a.Steps)
	}
	c, d := a.Steps[0], a.Steps[1]
	if c.Op != pb.Op_OP_CREATE || c.ID != created || c.Before != nil || c.After.GetTask().GetTitle() != "Created" || c.TrashBatchID != "" {
		t.Fatalf("create step = %+v", c)
	}
	if d.Op != pb.Op_OP_DELETE || d.ID != parent || d.TrashBatchID != batch.String() {
		t.Fatalf("trash step = %+v, want the parent into batch %s", d, batch)
	}
	if d.Before.GetTask().GetDeletedAt() != nil || d.Before.GetTask().GetTitle() != "Parent" {
		t.Fatalf("trash step before = %v, want the live row", d.Before)
	}
	if d.After.GetTask().GetDeletedAt() == nil || d.After.GetTask().GetTrashBatchId() != batch.String() {
		t.Fatalf("trash step after = %v, want the trashed row", d.After)
	}
}

// A restore's rows carry no pre-image; its root (the batch's single root, which Entity.Restore returns first) is the
// step, so the action's inverse can trash it again. The subtask it restored is no step.
func TestHookRecordsRestoreRoot(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	parent, child, batch := uuid.New(), uuid.New(), uuid.New()
	wantAcks(t, e.apply(e.ctx, createTask(parent, e.inbox, "Parent"), createSubtask(child, parent, e.inbox, "Child")))
	wantAcks(t, e.apply(e.ctx, trashTask(parent, batch)))
	m := e.meta("restore_from_trash", "")
	wantAcks(t, e.apply(actions.WithMeta(e.ctx, m), restoreTask(parent, batch)))

	a := e.load(m.ID)
	if len(a.Steps) != 1 {
		t.Fatalf("steps = %d, want 1 (the restored root): %+v", len(a.Steps), a.Steps)
	}
	s := a.Steps[0]
	if s.Op != pb.Op_OP_RESTORE || s.Entity != pb.EntityKind_ENTITY_KIND_TASK || s.ID != parent || s.Before != nil ||
		s.After.GetTask().GetDeletedAt() != nil || s.After.GetTask().GetTitle() != "Parent" {
		t.Fatalf("restore step = %+v", s)
	}
	if !slices.Equal(a.Titles, []string{"Parent"}) {
		t.Fatalf("titles = %q", a.Titles)
	}
	// The rows the restore brought back with its root are named on its step: its undo tells them from the person's
	// rows added since (ruling R50).
	if !slices.Equal(s.Restored, []uuid.UUID{child}) {
		t.Fatalf("restored = %v, want the child", s.Restored)
	}
}

func TestHookWritesNothingWhenPushRollsBack(t *testing.T) {
	t.Parallel()
	boom := errors.New("boom")
	e := newEnv(t, func(context.Context, pgx.Tx, []engine.Change) error { return boom })
	id := uuid.New()
	_, err := e.eng.Apply(actions.WithMeta(e.ctx, e.meta("add_tasks", "")), e.ws, e.user, []*pb.Mutation{createTask(id, e.inbox, "Lost")})
	if !errors.Is(err, boom) {
		t.Fatalf("apply = %v, want the failing hook's error", err)
	}
	if n := e.actionCount(); n != 0 {
		t.Fatalf("assistant_action rows after a rolled back push = %d, want 0", n)
	}
	var tasks int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM task WHERE id = $1`, id).Scan(&tasks); err != nil || tasks != 0 {
		t.Fatalf("tasks after a rolled back push = %d (%v), want 0", tasks, err)
	}
}

// A batch purge's rows carry no pre-image and none is a mutation's own row: such a push would change rows with no step
// to undo them by, so a recorded one is refused and rolls back, the batch untouched.
func TestHookRefusesAPushWithoutSteps(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	parent, child, batch := uuid.New(), uuid.New(), uuid.New()
	wantAcks(t, e.apply(e.ctx, createTask(parent, e.inbox, "Parent"), createSubtask(child, parent, e.inbox, "Child")))
	wantAcks(t, e.apply(e.ctx, trashTask(parent, batch)))
	if _, err := e.eng.Apply(actions.WithMeta(e.ctx, e.meta("move_to_trash", "")), e.ws, e.user,
		[]*pb.Mutation{purgeBatch(parent, batch)}); err == nil {
		t.Fatal("a recorded batch purge applied, want an error")
	}
	if n := e.actionCount(); n != 0 {
		t.Fatalf("assistant_action rows after a refused push = %d, want 0", n)
	}
	var rows int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM task WHERE trash_batch_id = $1`, batch).Scan(&rows); err != nil || rows != 2 {
		t.Fatalf("rows of the batch after a refused purge = %d (%v), want 2", rows, err)
	}
}

// The guard is per mutation, not per push: a batch purge mixed with an update that does record a step still leaves
// the purge unrecorded, so the whole push is refused and rolled back (ADR 0072: no assistant change goes unrecorded).
func TestHookRefusesAMutationWithoutSteps(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	parent, child, other, batch := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	wantAcks(t, e.apply(e.ctx, createTask(parent, e.inbox, "Parent"), createSubtask(child, parent, e.inbox, "Child"),
		createTask(other, e.inbox, "Other")))
	wantAcks(t, e.apply(e.ctx, trashTask(parent, batch)))
	if _, err := e.eng.Apply(actions.WithMeta(e.ctx, e.meta("update_tasks", "")), e.ws, e.user,
		[]*pb.Mutation{renameTask(other, "Renamed"), purgeBatch(parent, batch)}); err == nil {
		t.Fatal("a recorded push with a batch purge applied, want an error")
	}
	if n := e.actionCount(); n != 0 {
		t.Fatalf("assistant_action rows after a refused push = %d, want 0", n)
	}
	if s := e.mustTask(other); s.title != "Other" {
		t.Fatalf("other %+v: want the rename rolled back", s)
	}
	if n := e.count(`SELECT count(*) FROM task WHERE trash_batch_id = $1`, batch); n != 2 {
		t.Fatalf("rows of the batch after a refused purge = %d, want 2", n)
	}
}

func TestHookSkipsRejectedMutations(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := uuid.New()
	wantAcks(t, e.apply(e.ctx, createTask(id, e.inbox, "Old")))
	m := e.meta("update_tasks", "")
	res := e.apply(actions.WithMeta(e.ctx, m), renameTask(id, "New"), renameTask(uuid.New(), "Nobody"))
	if res[0].GetAck() == nil || res[1].GetReject().GetCode() != pb.RejectCode_REJECT_CODE_NOT_FOUND {
		t.Fatalf("results = %v, want an ack and a NOT_FOUND", res)
	}
	a := e.load(m.ID)
	if len(a.Steps) != 1 || a.Steps[0].ID != id || !slices.Equal(a.Titles, []string{"New"}) {
		t.Fatalf("action = %+v, want the applied update's step only", a)
	}

	// A push whose every mutation is refused changed nothing: no action.
	none := e.meta("update_tasks", "")
	e.apply(actions.WithMeta(e.ctx, none), renameTask(uuid.New(), "Nobody"))
	if _, err := actions.Load(e.ctx, e.pool, e.user, none.ID); !errors.Is(err, actions.ErrNotFound) {
		t.Fatalf("load of an all-refused push = %v, want ErrNotFound", err)
	}
}

// A hosted assistant's reconnect deletes its old grant: the actions stay, with their client, for the undo.
func TestActionOutlivesItsGrant(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	m := e.meta("add_tasks", "")
	wantAcks(t, e.apply(actions.WithMeta(e.ctx, m), createTask(uuid.New(), e.inbox, "Kept")))
	if _, err := e.pool.Exec(e.ctx, `DELETE FROM assistant_grant WHERE id = $1`, e.grant); err != nil {
		t.Fatal(err)
	}
	a := e.load(m.ID)
	if a.GrantID != nil || a.ClientID != m.ClientID || a.ClientName != "Claude" || len(a.Steps) != 1 {
		t.Fatalf("action after its grant went = %+v", a)
	}
}

func TestLoadIsTheAccountsOwn(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	var ids []uuid.UUID
	for _, title := range []string{"One", "Two", "Three"} {
		m := e.meta("add_tasks", "")
		wantAcks(t, e.apply(actions.WithMeta(e.ctx, m), createTask(uuid.New(), e.inbox, title)))
		ids = append(ids, m.ID)
		e.clk.add(time.Second)
	}
	other := e.newUser()
	if _, err := actions.Load(e.ctx, e.pool, other, ids[0]); !errors.Is(err, actions.ErrNotFound) {
		t.Fatalf("load of another account's action = %v, want ErrNotFound", err)
	}
}

// An assistant's push (the before-rows encoded, one action row in the push's transaction) keeps the apply budget:
// 5 ms p50 (foundation spec §12.1, AI assistants spec §5).
func TestRecordedApplyBudget(t *testing.T) {
	e := newEnv(t)
	const n = 200
	ids := make([]uuid.UUID, n)
	for i := 0; i < n; i += 50 {
		var muts []*pb.Mutation
		for j := i; j < i+50; j++ {
			ids[j] = uuid.New()
			muts = append(muts, createTask(ids[j], e.inbox, "t"))
		}
		wantAcks(t, e.apply(e.ctx, muts...))
	}
	d := make([]time.Duration, 0, n)
	for _, id := range ids {
		ctx := actions.WithMeta(e.ctx, e.meta("update_tasks", ""))
		start := time.Now()
		res, err := e.eng.Apply(ctx, e.ws, e.user, []*pb.Mutation{renameTask(id, "renamed")})
		d = append(d, time.Since(start))
		if err != nil || res[0].GetAck() == nil {
			t.Fatalf("apply: %v %v", err, res)
		}
	}
	if got := e.actionCount(); got != n {
		t.Fatalf("assistant_action rows = %d, want %d", got, n)
	}
	slices.Sort(d)
	p50 := d[len(d)/2]
	t.Logf("recorded apply p50 = %v over %d pushes", p50, n)
	if p50 > 5*time.Millisecond {
		t.Fatalf("recorded apply p50 %v exceeds 5ms", p50)
	}
}

func TestPageKeysetAndCutoff(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	var ids []uuid.UUID
	var times []time.Time
	for _, title := range []string{"Old", "One", "Two", "Three"} {
		m := e.meta("add_tasks", "")
		wantAcks(t, e.apply(actions.WithMeta(e.ctx, m), createTask(uuid.New(), e.inbox, title)))
		ids = append(ids, m.ID)
		times = append(times, e.clk.now())
		e.clk.add(time.Hour)
	}
	since := times[1] // "Old" is before the cutoff
	first, err := actions.Page(e.ctx, e.pool, e.user, since, nil, 2)
	if err != nil || len(first) != 2 || first[0].ID != ids[3] || first[1].ID != ids[2] || first[0].Titles[0] != "Three" {
		t.Fatalf("first page = %+v (%v), want Three, Two", first, err)
	}
	cur := &actions.Cursor{CreatedAt: first[1].CreatedAt, ID: first[1].ID}
	// The cursor's own action is pruned: the page after it is unchanged.
	if _, err := e.pool.Exec(e.ctx, `DELETE FROM assistant_action WHERE id = $1`, first[1].ID); err != nil {
		t.Fatal(err)
	}
	rest, err := actions.Page(e.ctx, e.pool, e.user, since, cur, 2)
	if err != nil || len(rest) != 1 || rest[0].ID != ids[1] {
		t.Fatalf("page after a pruned cursor = %+v (%v), want One only (Old is past the cutoff)", rest, err)
	}
	if got, err := actions.Page(e.ctx, e.pool, e.newUser(), since, nil, 5); err != nil || len(got) != 0 {
		t.Fatalf("another account's page = %v (%v), want none", got, err)
	}
}

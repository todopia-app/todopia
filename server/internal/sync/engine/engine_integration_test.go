//go:build integration

package engine_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/planner/tasktag"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time  { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) set(t time.Time) { c.mu.Lock(); c.t = t; c.mu.Unlock() }

type recPub struct {
	mu     sync.Mutex
	got    [][]*pb.Change
	resets []uuid.UUID
}

func (p *recPub) Publish(_ uuid.UUID, ch []*pb.Change) {
	p.mu.Lock()
	p.got = append(p.got, ch)
	p.mu.Unlock()
}

func (p *recPub) Reset(ws uuid.UUID) {
	p.mu.Lock()
	p.resets = append(p.resets, ws)
	p.mu.Unlock()
}

type env struct {
	t    *testing.T
	ctx  context.Context
	pool *pgxpool.Pool
	qs   *q.Queries
	clk  *clock
	pub  *recPub
	eng  *engine.Engine
	user uuid.UUID
	ws   uuid.UUID
}

// provisioned is the last sync_id of a new workspace: the Inbox's change (1) and the owner's
// settings row's (2).
const provisioned = 2

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func newUser(t *testing.T, qs *q.Queries) uuid.UUID {
	u := uuid.New()
	if _, err := qs.CreateUser(context.Background(), q.CreateUserParams{ID: pgu(u), Email: u.String() + "@example.com"}); err != nil {
		t.Fatal(err)
	}
	return u
}

func newEnv(t *testing.T) *env {
	t.Helper()
	ctx := context.Background()
	pool := dbtest.Pool(t)
	e := &env{t: t, ctx: ctx, pool: pool, qs: q.New(pool), clk: &clock{t: time.Date(2026, 11, 12, 10, 0, 0, 0, time.UTC)}, pub: &recPub{}}
	e.eng = engine.New(pool, entity.Default(entity.Options{}), e.pub, e.clk.now)
	e.user = newUser(t, e.qs)
	ws, err := e.eng.CreatePersonalWorkspace(ctx, e.user)
	if err != nil {
		t.Fatal(err)
	}
	e.ws = ws
	return e
}

func (e *env) inbox() uuid.UUID {
	e.t.Helper()
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		e.t.Fatal(err)
	}
	for _, l := range snap.Lists {
		if l.Kind == pb.ListKind_LIST_KIND_INBOX {
			return uuid.MustParse(l.Id)
		}
	}
	e.t.Fatal("no inbox")
	return uuid.Nil
}

func (e *env) apply(muts ...*pb.Mutation) []*pb.MutationResult {
	e.t.Helper()
	res, err := e.eng.Apply(e.ctx, e.ws, e.user, muts)
	if err != nil {
		e.t.Fatalf("apply: %v", err)
	}
	if len(res) != len(muts) {
		e.t.Fatalf("got %d results for %d mutations", len(res), len(muts))
	}
	return res
}

func mask(p ...string) *fieldmaskpb.FieldMask { return &fieldmaskpb.FieldMask{Paths: p} }

func newListMut(id uuid.UUID, name, key string) *pb.Mutation {
	return &pb.Mutation{
		ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask:  mask("name", "sort_key", "kind"),
		Patch: &pb.Mutation_List{List: &pb.List{Name: name, SortKey: key, Kind: pb.ListKind_LIST_KIND_CUSTOM}},
	}
}

func newTaskMut(id, list uuid.UUID, title, key string) *pb.Mutation {
	return &pb.Mutation{
		ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("list_id", "title", "status", "sort_key", "schedule_kind"),
		Patch: &pb.Mutation_Task{Task: &pb.Task{ListId: list.String(), Title: title, Status: pb.TaskStatus_TASK_STATUS_TODO,
			SortKey: key, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}},
	}
}

func delMut(kind pb.EntityKind, id, batch uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kind, Id: id.String(), Op: pb.Op_OP_DELETE, TrashBatchId: batch.String()}
}

func restoreMut(kind pb.EntityKind, id, batch uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kind, Id: id.String(), Op: pb.Op_OP_RESTORE, TrashBatchId: batch.String()}
}

func ackID(t *testing.T, r *pb.MutationResult) uint64 {
	t.Helper()
	if r.GetAck() == nil {
		t.Fatalf("expected ack, got %v", r)
	}
	return r.GetAck().SyncId
}

func wantReject(t *testing.T, r *pb.MutationResult, code pb.RejectCode) {
	t.Helper()
	if r.GetReject() == nil || r.GetReject().Code != code || r.GetReject().Message == "" {
		t.Fatalf("expected reject %v with a message, got %v", code, r)
	}
}

func (e *env) changes(since uint64) []*pb.Change {
	e.t.Helper()
	res, err := e.eng.Pull(e.ctx, e.ws, since, 1000)
	if err != nil {
		e.t.Fatal(err)
	}
	return res.Changes
}

func TestCreatePersonalWorkspace(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	ch := e.changes(0)
	if len(ch) != 2 || ch[0].SyncId != 1 || ch[0].Op != pb.Op_OP_CREATE || ch[0].GetList().GetKind() != pb.ListKind_LIST_KIND_INBOX {
		t.Fatalf("changes: %v", ch)
	}
	prefs := ch[1].GetUserSettings()
	if ch[1].SyncId != 2 || ch[1].Op != pb.Op_OP_CREATE || ch[1].Entity != pb.EntityKind_ENTITY_KIND_USER_SETTINGS ||
		ch[1].EntityId != prefs.GetId() || prefs.GetWorkspaceId() != e.ws.String() || prefs.GetUserId() != e.user.String() ||
		prefs.GetWeekStart() != 0 || prefs.GetTimeFormat() != pb.TimeFormat_TIME_FORMAT_UNSPECIFIED || prefs.GetDefaultDurationMin() != 60 || prefs.GetTitleCase() ||
		prefs.GetCreatedAt().AsTime() != e.clk.now() || prefs.GetUpdatedAt().AsTime() != e.clk.now() {
		t.Fatalf("settings change: %v", ch[1])
	}
	var last int64
	if err := e.pool.QueryRow(e.ctx, `SELECT last_sync_id FROM workspace WHERE id=$1`, e.ws).Scan(&last); err != nil || last != provisioned {
		t.Fatalf("last_sync_id = %d (%v), want %d", last, err, provisioned)
	}
	var rows int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM user_settings WHERE workspace_id=$1 AND user_id=$2`, e.ws, e.user).Scan(&rows); err != nil || rows != 1 {
		t.Fatalf("user_settings rows = %d (%v)", rows, err)
	}
	ok, err := e.eng.IsMember(e.ctx, e.ws, e.user)
	if err != nil || !ok {
		t.Fatalf("member: %v %v", ok, err)
	}
	ok, _ = e.eng.IsMember(e.ctx, e.ws, uuid.New())
	if ok {
		t.Fatal("stranger is a member")
	}
}

func TestCreatePersonalWorkspaceTxRolledBack(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	u := newUser(t, e.qs)
	tx, err := e.pool.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspaceTx(e.ctx, tx, u)
	if err != nil {
		t.Fatal(err)
	}
	if err := tx.Rollback(e.ctx); err != nil {
		t.Fatal(err)
	}
	if ok, err := e.eng.WorkspaceExists(e.ctx, ws); err != nil || ok {
		t.Fatalf("workspace after rollback: exists=%v err=%v", ok, err)
	}
	if wss, err := e.qs.ListWorkspacesForUser(e.ctx, pgu(u)); err != nil || len(wss) != 0 {
		t.Fatalf("memberships after rollback: %v err=%v", wss, err)
	}
	var lists int
	if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM list WHERE workspace_id = $1", pgu(ws)).Scan(&lists); err != nil || lists != 0 {
		t.Fatalf("lists after rollback: %d err=%v", lists, err)
	}
}

func TestApplyCreateUpdate(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := uuid.New()
	create := newListMut(id, "Work", "a2")
	cmid := create.ClientMutId
	if got := ackID(t, e.apply(create)[0]); got != provisioned+1 {
		t.Fatalf("create sync_id = %d", got)
	}
	e.clk.set(e.clk.now().Add(time.Hour))
	upd := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask("name"), Patch: &pb.Mutation_List{List: &pb.List{Name: "Job"}}}
	if got := ackID(t, e.apply(upd)[0]); got != provisioned+2 {
		t.Fatalf("update sync_id = %d", got)
	}
	ch := e.changes(provisioned)
	if len(ch) != 2 {
		t.Fatalf("changes: %v", ch)
	}
	l := ch[0].GetList()
	if ch[0].SyncId != provisioned+1 || ch[0].ClientMutId != cmid || l.Name != "Work" || l.SortKey != "a2" || l.WorkspaceId != e.ws.String() ||
		l.CreatedAt.AsTime() != time.Date(2026, 11, 12, 10, 0, 0, 0, time.UTC) {
		t.Fatalf("create change: %v", ch[0])
	}
	l = ch[1].GetList()
	if ch[1].SyncId != provisioned+2 || ch[1].Op != pb.Op_OP_UPDATE || l.Name != "Job" || l.SortKey != "a2" ||
		l.UpdatedAt.AsTime() != time.Date(2026, 11, 12, 11, 0, 0, 0, time.UTC) || l.CreatedAt.AsTime() != time.Date(2026, 11, 12, 10, 0, 0, 0, time.UTC) {
		t.Fatalf("update change must carry the full row: %v", ch[1])
	}
	e.pub.mu.Lock()
	defer e.pub.mu.Unlock()
	if len(e.pub.got) != 2 || e.pub.got[0][0].SyncId != provisioned+1 {
		t.Fatalf("published: %v", e.pub.got)
	}
}

func TestApplyGaplessConcurrent(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	var wg sync.WaitGroup
	var mu sync.Mutex
	var got []uint64
	errs := make(chan error, 8)
	for g := 0; g < 8; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			var prev uint64
			for i := 0; i < 25; i++ {
				res, err := e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{newListMut(uuid.New(), "l", "a2")})
				if err != nil || res[0].GetAck() == nil {
					errs <- fmt.Errorf("apply: %v %v", err, res)
					return
				}
				if res[0].GetAck().SyncId <= prev {
					errs <- fmt.Errorf("acks not increasing: %d after %d", res[0].GetAck().SyncId, prev)
					return
				}
				prev = res[0].GetAck().SyncId
				mu.Lock()
				got = append(got, res[0].GetAck().SyncId)
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
	seen := map[uint64]bool{}
	for _, s := range got {
		seen[s] = true
	}
	for s := uint64(provisioned + 1); s <= provisioned+200; s++ {
		if !seen[s] {
			t.Fatalf("sync_id %d missing", s)
		}
	}
	if len(got) != 200 {
		t.Fatalf("got %d acks", len(got))
	}
	e.pub.mu.Lock()
	var pubIDs []uint64
	for _, batch := range e.pub.got {
		for _, c := range batch {
			pubIDs = append(pubIDs, c.SyncId)
		}
	}
	e.pub.mu.Unlock()
	if len(pubIDs) != 200 {
		t.Fatalf("published %d changes", len(pubIDs))
	}
	for i, id := range pubIDs {
		if id != uint64(i+provisioned+1) {
			t.Fatalf("publish order broken at %d: %d", i, id)
		}
	}
	ch := e.changes(provisioned)
	if len(ch) != 200 {
		t.Fatalf("changes: %d", len(ch))
	}
	for i, c := range ch {
		if c.SyncId != uint64(i+provisioned+1) {
			t.Fatalf("changes[%d].sync_id = %d", i, c.SyncId)
		}
	}
}

func TestApplyDedupe(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	m := newListMut(uuid.New(), "A", "a2")
	r1 := e.apply(m)[0]
	r2 := e.apply(m)[0]
	if ackID(t, r1) != ackID(t, r2) {
		t.Fatalf("%v vs %v", r1, r2)
	}
	if n := len(e.changes(provisioned)); n != 1 {
		t.Fatalf("change rows: %d", n)
	}
	bad := newListMut(uuid.New(), "", "a2") // empty name
	b1 := e.apply(bad)[0]
	wantReject(t, b1, pb.RejectCode_REJECT_CODE_INVALID)
	b2 := e.apply(bad)[0]
	if b1.GetReject().Code != b2.GetReject().Code || b1.GetReject().Message != b2.GetReject().Message {
		t.Fatalf("%v vs %v", b1, b2)
	}
	// duplicate inside one push
	m2 := newListMut(uuid.New(), "B", "a3")
	res := e.apply(m2, m2)
	if ackID(t, res[0]) != ackID(t, res[1]) {
		t.Fatalf("in-push dup: %v", res)
	}
}

func TestApplyRejectDoesNotAbortBatch(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	res := e.apply(newListMut(uuid.New(), "A", "a2"), newListMut(uuid.New(), "", "a3"), newListMut(uuid.New(), "C", "a4"))
	s1 := ackID(t, res[0])
	wantReject(t, res[1], pb.RejectCode_REJECT_CODE_INVALID)
	if s3 := ackID(t, res[2]); s1 != provisioned+1 || s3 != provisioned+2 {
		t.Fatalf("ack ids %d %d", s1, s3)
	}
}

func TestEnvelopeValidation(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	good := newListMut(uuid.New(), "A", "a2")
	mk := func(f func(m *pb.Mutation)) *pb.Mutation {
		m := newListMut(uuid.New(), "A", "a2")
		f(m)
		return m
	}
	cases := map[string]*pb.Mutation{
		"unknown kind":    mk(func(m *pb.Mutation) { m.Entity = 99 }),
		"bad id":          mk(func(m *pb.Mutation) { m.Id = "nope" }),
		"unspec op":       mk(func(m *pb.Mutation) { m.Op = pb.Op_OP_UNSPECIFIED }),
		"bad op":          mk(func(m *pb.Mutation) { m.Op = 77 }),
		"patch kind":      mk(func(m *pb.Mutation) { m.Patch = &pb.Mutation_Task{Task: &pb.Task{}} }),
		"bad batch":       mk(func(m *pb.Mutation) { m.Op = pb.Op_OP_DELETE; m.TrashBatchId = "x" }),
		"restore nobatch": mk(func(m *pb.Mutation) { m.Op = pb.Op_OP_RESTORE; m.TrashBatchId = "" }),
	}
	for name, m := range cases {
		t.Run(name, func(t *testing.T) {
			wantReject(t, e.apply(m)[0], pb.RejectCode_REJECT_CODE_INVALID)
		})
	}
	// malformed client_mut_id: INVALID, not recorded
	bad := mk(func(m *pb.Mutation) { m.ClientMutId = "zzz" })
	wantReject(t, e.apply(bad)[0], pb.RejectCode_REJECT_CODE_INVALID)
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM applied_mutation WHERE workspace_id=$1`, e.ws).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != len(cases) {
		t.Fatalf("applied_mutation rows = %d, want %d", n, len(cases))
	}
	// nil mutation does not panic
	res, err := e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{nil, good})
	if err != nil || res[0].GetReject() == nil || res[1].GetAck() == nil {
		t.Fatalf("%v %v", res, err)
	}
	if _, err := e.eng.Apply(e.ctx, e.ws, e.user, make([]*pb.Mutation, 101)); !errors.Is(err, engine.ErrTooManyMutations) {
		t.Fatalf("101 mutations: %v", err)
	}
}

func TestUnknownRowNotFound(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	upd := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: uuid.NewString(), Op: pb.Op_OP_UPDATE,
		Mask: mask("name"), Patch: &pb.Mutation_List{List: &pb.List{Name: "x"}}}
	wantReject(t, e.apply(upd)[0], pb.RejectCode_REJECT_CODE_NOT_FOUND)
	wantReject(t, e.apply(delMut(pb.EntityKind_ENTITY_KIND_LIST, uuid.New(), uuid.New()))[0], pb.RejectCode_REJECT_CODE_NOT_FOUND)
}

func TestDeleteRestoreBatch(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	root, child, t1, t2 := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	childMut := newListMut(child, "child", "a2")
	childMut.Mask = mask("name", "sort_key", "kind", "parent_id")
	childMut.GetList().ParentId = root.String()
	res := e.apply(newListMut(root, "root", "a2"), childMut, newTaskMut(t1, root, "t1", "a2"), newTaskMut(t2, child, "t2", "a3"))
	last := ackID(t, res[3])
	batch := uuid.New()
	del := delMut(pb.EntityKind_ENTITY_KIND_LIST, root, batch)
	r := e.apply(del)[0]
	if got := ackID(t, r); got != last+4 {
		t.Fatalf("delete ack %d, want %d", got, last+4)
	}
	ch := e.changes(last)
	if len(ch) != 4 {
		t.Fatalf("delete changes: %d", len(ch))
	}
	for _, c := range ch {
		if c.ClientMutId != del.ClientMutId || c.Op != pb.Op_OP_DELETE {
			t.Fatalf("change: %v", c)
		}
		var b string
		var da any
		if c.GetList() != nil {
			b, da = c.GetList().TrashBatchId, c.GetList().DeletedAt
		} else {
			b, da = c.GetTask().TrashBatchId, c.GetTask().DeletedAt
		}
		if b != batch.String() || da == nil {
			t.Fatalf("not trashed in batch: %v", c)
		}
	}
	// The bootstrap carries the trash (ADR 0016): the Inbox and the trashed lists and tasks.
	if snap, _ := e.eng.Bootstrap(e.ctx, e.ws); len(snap.Lists) != 3 || len(snap.Tasks) != 2 {
		t.Fatalf("after delete: %d lists %d tasks", len(snap.Lists), len(snap.Tasks))
	}
	// reuse of the batch id is rejected
	other := uuid.New()
	e.apply(newListMut(other, "other", "a9"))
	wantReject(t, e.apply(delMut(pb.EntityKind_ENTITY_KIND_LIST, other, batch))[0], pb.RejectCode_REJECT_CODE_INVALID)

	rest := restoreMut(pb.EntityKind_ENTITY_KIND_LIST, root, batch)
	rr := e.apply(rest)[0]
	if got := ackID(t, rr); got != last+9 {
		t.Fatalf("restore ack %d", got)
	}
	rc := e.changes(last + 5)
	if len(rc) != 4 {
		t.Fatalf("restore changes: %d", len(rc))
	}
	if rc[0].GetList().GetId() != root.String() {
		t.Fatalf("parent must come first: %v", rc[0])
	}
	for _, c := range rc {
		if c.Op != pb.Op_OP_RESTORE || c.ClientMutId != rest.ClientMutId {
			t.Fatalf("change: %v", c)
		}
	}
	if snap, _ := e.eng.Bootstrap(e.ctx, e.ws); len(snap.Lists) != 4 || len(snap.Tasks) != 2 {
		t.Fatalf("live after restore: %d lists %d tasks", len(snap.Lists), len(snap.Tasks))
	}
	wantReject(t, e.apply(restoreMut(pb.EntityKind_ENTITY_KIND_LIST, root, uuid.New()))[0], pb.RejectCode_REJECT_CODE_NOT_FOUND)
}

func TestPurgeHasChildren(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	l, tk := uuid.New(), uuid.New()
	e.apply(newListMut(l, "l", "a2"), newTaskMut(tk, l, "t", "a2"))
	purge := func(kind pb.EntityKind, id uuid.UUID) *pb.Mutation {
		return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kind, Id: id.String(), Op: pb.Op_OP_PURGE}
	}
	wantReject(t, e.apply(purge(pb.EntityKind_ENTITY_KIND_LIST, l))[0], pb.RejectCode_REJECT_CODE_HAS_CHILDREN)
	pm := purge(pb.EntityKind_ENTITY_KIND_TASK, tk)
	s := ackID(t, e.apply(pm)[0])
	ch := e.changes(s - 1)
	if len(ch) != 1 || ch[0].Op != pb.Op_OP_PURGE || ch[0].EntityId != tk.String() || ch[0].Row != nil || ch[0].ClientMutId != pm.ClientMutId {
		t.Fatalf("purge change: %v", ch)
	}
	if _, err := e.qs.GetTask(e.ctx, pgu(tk)); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("task still there: %v", err)
	}
	ackID(t, e.apply(purge(pb.EntityKind_ENTITY_KIND_LIST, l))[0])
}

func TestCreateUnderTrashed(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	l := uuid.New()
	e.apply(newListMut(l, "l", "a2"))
	ackID(t, e.apply(delMut(pb.EntityKind_ENTITY_KIND_LIST, l, uuid.New()))[0])
	wantReject(t, e.apply(newTaskMut(uuid.New(), l, "t", "a2"))[0], pb.RejectCode_REJECT_CODE_DELETED)
}

func TestForbidden(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	other := newUser(t, e.qs)
	m1, m2 := newListMut(uuid.New(), "A", "a2"), newListMut(uuid.New(), "B", "a3")
	res, err := e.eng.Apply(e.ctx, e.ws, other, []*pb.Mutation{m1, m2})
	if err != nil {
		t.Fatal(err)
	}
	for i, r := range res {
		wantReject(t, r, pb.RejectCode_REJECT_CODE_FORBIDDEN)
		if r.ClientMutId != []string{m1.ClientMutId, m2.ClientMutId}[i] {
			t.Fatalf("client_mut_id: %v", r)
		}
	}
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM applied_mutation`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 || len(e.changes(provisioned)) != 0 {
		t.Fatalf("nothing may be recorded: %d", n)
	}
}

func TestBootstrapWindow(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	now := e.clk.now()
	mk := func(title string, doneAt *time.Time, status string) uuid.UUID {
		id := uuid.New()
		var c pgtype.Timestamptz
		if doneAt != nil {
			c = pgtype.Timestamptz{Time: *doneAt, Valid: true}
		}
		if _, err := e.pool.Exec(e.ctx, `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, completed_at, created_at, updated_at)
			VALUES ($1,$2,$3,$4,$5,'a1','none',$6,$7,$7)`, id, e.ws, inbox, title, status, c, now); err != nil {
			t.Fatal(err)
		}
		return id
	}
	d89, d91 := now.Add(-89*24*time.Hour), now.Add(-91*24*time.Hour)
	in := mk("done89", &d89, "done")
	mk("done91", &d91, "done")
	open := mk("open", nil, "todo")
	// Won't do (ADR 0035) is windowed like done: closed 10 days ago in, 100 days ago out, and a
	// won't-do parent closed 100 days ago comes in as the ancestor of an open child.
	d10, d100 := now.Add(-10*24*time.Hour), now.Add(-100*24*time.Hour)
	wontIn := mk("wont10", &d10, "wont_do")
	mk("wont100", &d100, "wont_do")
	wontParent := mk("wontParent", &d100, "wont_do")
	child := mk("child", nil, "todo")
	if _, err := e.pool.Exec(e.ctx, `UPDATE task SET parent_task_id=$1 WHERE id=$2`, wontParent, child); err != nil {
		t.Fatal(err)
	}
	trashed := mk("trashed", nil, "todo")
	if _, err := e.pool.Exec(e.ctx, `UPDATE task SET deleted_at=now(), trash_batch_id=gen_random_uuid() WHERE id=$1`, trashed); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `UPDATE workspace SET last_sync_id = 7 WHERE id=$1`, e.ws); err != nil {
		t.Fatal(err)
	}
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, tk := range snap.Tasks {
		got[tk.Id] = true
	}
	if len(got) != 6 || !got[in.String()] || !got[open.String()] || !got[trashed.String()] ||
		!got[wontIn.String()] || !got[wontParent.String()] || !got[child.String()] {
		t.Fatalf("tasks: %v", snap.Tasks)
	}
	if snap.SyncId != 7 || snap.Workspace.Id != e.ws.String() || snap.Workspace.Kind != "personal" || len(snap.Lists) != 1 {
		t.Fatalf("snapshot: %v", snap)
	}
}

func (e *env) bulkChanges(n int) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO changes (workspace_id, sync_id, entity, entity_id, op, row)
		SELECT $1, g, 1, gen_random_uuid(), 2, NULL FROM generate_series($2::int, $3::int) g`, e.ws, provisioned+1, provisioned+n); err != nil {
		e.t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `UPDATE workspace SET last_sync_id=$2 WHERE id=$1`, e.ws, provisioned+n); err != nil {
		e.t.Fatal(err)
	}
}

func TestPullPaging(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.bulkChanges(2500 - provisioned) // sync ids 1..2500
	var more []bool
	var counts []int
	since := uint64(0)
	for i := 0; i < 5; i++ {
		res, err := e.eng.Pull(e.ctx, e.ws, since, 1000)
		if err != nil {
			t.Fatal(err)
		}
		more, counts = append(more, res.HasMore), append(counts, len(res.Changes))
		since = res.ToSyncId
		if !res.HasMore {
			break
		}
	}
	if fmt.Sprint(more) != "[true true false]" || fmt.Sprint(counts) != "[1000 1000 500]" || since != 2500 {
		t.Fatalf("more %v counts %v since %d", more, counts, since)
	}
	res, _ := e.eng.Pull(e.ctx, e.ws, 2500, 1000)
	if len(res.Changes) != 0 || res.HasMore || res.ToSyncId != 2500 {
		t.Fatalf("caught up: %v", res)
	}
}

func TestResetRequired(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.bulkChanges(50)
	if _, err := e.pool.Exec(e.ctx, `DELETE FROM changes WHERE workspace_id=$1 AND sync_id < 20`, e.ws); err != nil {
		t.Fatal(err)
	}
	if _, err := e.eng.Pull(e.ctx, e.ws, 19, 1000); err != nil {
		t.Fatalf("since == min-1 must work: %v", err)
	}
	if _, err := e.eng.Pull(e.ctx, e.ws, 18, 1000); !errors.Is(err, engine.ErrResetRequired) {
		t.Fatalf("pruned history: %v", err)
	}
	e2 := newEnv(t)
	e2.bulkChanges(10_003 - provisioned) // last = 10003
	if _, err := e2.eng.Pull(e2.ctx, e2.ws, 2, 1000); !errors.Is(err, engine.ErrResetRequired) {
		t.Fatalf("gap > 10000: %v", err)
	}
	if _, err := e2.eng.Pull(e2.ctx, e2.ws, 3, 1000); err != nil {
		t.Fatalf("gap == 10000: %v", err)
	}
}

func TestOnApplyHookRuns(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	var seen []engine.Change
	e.eng.OnApply(func(ctx context.Context, tx pgx.Tx, ch []engine.Change) error {
		var n int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM changes WHERE workspace_id=$1`, e.ws).Scan(&n); err != nil {
			return err
		}
		if uint64(n) != ch[len(ch)-1].Msg.SyncId {
			return fmt.Errorf("hook does not see the writes of the tx: %d", n)
		}
		seen = append(seen, ch...)
		return nil
	})
	e.apply(newListMut(uuid.New(), "A", "a2"))
	if len(seen) != 1 || seen[0].WorkspaceID != e.ws || seen[0].Msg.SyncId != provisioned+1 {
		t.Fatalf("seen: %v", seen)
	}
	fail := errors.New("boom")
	e.eng.OnApply(func(context.Context, pgx.Tx, []engine.Change) error { return fail })
	m := newListMut(uuid.New(), "B", "a3")
	if _, err := e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{m}); !errors.Is(err, fail) {
		t.Fatalf("err: %v", err)
	}
	if n := len(e.changes(provisioned)); n != 1 {
		t.Fatalf("hook error must roll back, changes = %d", n)
	}
	var last int64
	if err := e.pool.QueryRow(e.ctx, `SELECT last_sync_id FROM workspace WHERE id=$1`, e.ws).Scan(&last); err != nil {
		t.Fatal(err)
	}
	e.pub.mu.Lock()
	defer e.pub.mu.Unlock()
	if last != provisioned+1 || len(e.pub.got) != 1 {
		t.Fatalf("last_sync_id %d, publishes %d", last, len(e.pub.got))
	}
	var rec int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM applied_mutation WHERE client_mut_id=$1`, m.ClientMutId).Scan(&rec); err != nil {
		t.Fatal(err)
	}
	if rec != 0 {
		t.Fatal("applied_mutation must roll back too")
	}
}

// A hook reads the push's clock from its context (entity.NowFrom), as the codecs do: the engine's
// clock, both for a client's Apply and a system ApplySystemFn.
func TestOnApplyHookSeesThePushClock(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	var seen []time.Time
	e.eng.OnApply(func(ctx context.Context, _ pgx.Tx, _ []engine.Change) error {
		now, ok := entity.NowFrom(ctx)
		if !ok {
			return errors.New("the hook's context has no push clock")
		}
		seen = append(seen, now)
		return nil
	})
	e.apply(newListMut(uuid.New(), "A", "a2"))
	if err := e.eng.ApplySystemFn(e.ctx, e.ws, func(ctx context.Context, tx *engine.SystemTx) error {
		return tx.Apply(ctx, []*pb.Mutation{newListMut(uuid.New(), "B", "a3")})
	}); err != nil {
		t.Fatal(err)
	}
	if len(seen) != 2 || !seen[0].Equal(e.clk.now()) || !seen[1].Equal(e.clk.now()) {
		t.Fatalf("hook clocks = %v, want %v twice", seen, e.clk.now())
	}
}

func TestPoisonMutationIsRejectedNotFatal(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	if _, err := e.pool.Exec(e.ctx, `ALTER TABLE list ADD CONSTRAINT no_poison CHECK (name <> 'poison')`); err != nil {
		t.Fatal(err)
	}
	m1, m2, m3 := newListMut(uuid.New(), "A", "a2"), newListMut(uuid.New(), "poison", "a3"), newListMut(uuid.New(), "C", "a4")
	res := e.apply(m1, m2, m3)
	s1 := ackID(t, res[0])
	wantReject(t, res[1], pb.RejectCode_REJECT_CODE_INVALID)
	if s3 := ackID(t, res[2]); s1 != provisioned+1 || s3 != provisioned+2 {
		t.Fatalf("sync ids must stay gapless: %d %d", s1, s3)
	}
	if n := len(e.changes(provisioned)); n != 2 {
		t.Fatalf("changes: %d", n)
	}
	retry := e.apply(m1, m2, m3)
	if retry[1].GetReject() == nil || retry[1].GetReject().Message != res[1].GetReject().Message || ackID(t, retry[0]) != provisioned+1 || ackID(t, retry[2]) != provisioned+2 {
		t.Fatalf("retry: %v", retry)
	}
	e.pub.mu.Lock()
	defer e.pub.mu.Unlock()
	if len(e.pub.got) != 1 || len(e.pub.got[0]) != 2 {
		t.Fatalf("published: %v", e.pub.got)
	}
}

func TestBootstrapIncludesOldAncestors(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	now := e.clk.now()
	old := now.Add(-120 * 24 * time.Hour)
	parent, child := uuid.New(), uuid.New()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, completed_at, created_at, updated_at)
		VALUES ($1,$2,$3,'parent','done','a1','none',$4,$5,$5)`, parent, e.ws, inbox, old, now); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO task (id, workspace_id, list_id, parent_task_id, title, status, sort_key, schedule_kind, created_at, updated_at)
		VALUES ($1,$2,$3,$4,'child','todo','a1','none',$5,$5)`, child, e.ws, inbox, parent, now); err != nil {
		t.Fatal(err)
	}
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Tasks) != 2 {
		t.Fatalf("tasks: %v", snap.Tasks)
	}
}

func TestRetryMixesRecordedAndNew(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, b := newListMut(uuid.New(), "A", "a2"), newListMut(uuid.New(), "B", "a3")
	sa := ackID(t, e.apply(a)[0])
	res := e.apply(a, b)
	if ackID(t, res[0]) != sa || ackID(t, res[1]) != sa+1 {
		t.Fatalf("results: %v", res)
	}
	if n := len(e.changes(provisioned)); n != 2 {
		t.Fatalf("changes: %d", n)
	}
}

func TestStoredRejectReplayedAfterWorldChanged(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := uuid.New()
	upd := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask("name"), Patch: &pb.Mutation_List{List: &pb.List{Name: "x"}}}
	wantReject(t, e.apply(upd)[0], pb.RejectCode_REJECT_CODE_NOT_FOUND)
	ackID(t, e.apply(newListMut(id, "now exists", "a2"))[0])
	wantReject(t, e.apply(upd)[0], pb.RejectCode_REJECT_CODE_NOT_FOUND)
}

func TestPullEdges(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	if _, err := e.eng.Pull(e.ctx, e.ws, 5, 10); !errors.Is(err, engine.ErrResetRequired) {
		t.Fatalf("since > head: %v", err)
	}
	if _, err := e.pool.Exec(e.ctx, `DELETE FROM changes WHERE workspace_id=$1`, e.ws); err != nil {
		t.Fatal(err)
	}
	if _, err := e.eng.Pull(e.ctx, e.ws, 0, 10); !errors.Is(err, engine.ErrResetRequired) {
		t.Fatalf("empty log, head 2, since 0: %v", err)
	}
	res, err := e.eng.Pull(e.ctx, e.ws, provisioned, 10)
	if err != nil || len(res.Changes) != 0 || res.ToSyncId != provisioned {
		t.Fatalf("caught up on empty log: %v %v", res, err)
	}
	if _, err := e.eng.Pull(e.ctx, uuid.New(), 0, 10); !errors.Is(err, engine.ErrWorkspaceNotFound) {
		t.Fatalf("unknown ws pull: %v", err)
	}
	if _, err := e.eng.Bootstrap(e.ctx, uuid.New()); !errors.Is(err, engine.ErrWorkspaceNotFound) {
		t.Fatalf("unknown ws bootstrap: %v", err)
	}
}

func TestPullPagingExact(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.bulkChanges(2000 - provisioned) // 1..2000
	r1, err := e.eng.Pull(e.ctx, e.ws, 0, 1000)
	if err != nil || !r1.HasMore || len(r1.Changes) != 1000 {
		t.Fatalf("page 1: %v %v", r1, err)
	}
	r2, err := e.eng.Pull(e.ctx, e.ws, r1.ToSyncId, 1000)
	if err != nil || r2.HasMore || len(r2.Changes) != 1000 || r2.ToSyncId != 2000 {
		t.Fatalf("page 2: %v %v", r2, err)
	}
}

// TestApplyWorkspaceDeletedWhileWaiting: a push that passed the membership check and then
// waited on the workspace lock held by a transaction deleting the workspace (account
// deletion) gets ErrWorkspaceNotFound and writes nothing.
func TestApplyWorkspaceDeletedWhileWaiting(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	del, err := e.pool.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = del.Rollback(e.ctx) }()
	for _, sql := range []string{
		`SELECT 1 FROM workspace WHERE id = $1 FOR UPDATE`,
		`DELETE FROM changes WHERE workspace_id = $1`,
		`DELETE FROM list WHERE workspace_id = $1`,
		`DELETE FROM member WHERE workspace_id = $1`,
		`DELETE FROM workspace WHERE id = $1`,
	} {
		if _, err := del.Exec(e.ctx, sql, e.ws); err != nil {
			t.Fatal(err)
		}
	}
	done := make(chan error, 1)
	go func() {
		_, err := e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{newListMut(uuid.New(), "late", "b")})
		done <- err
	}()
	deadline := time.Now().Add(10 * time.Second)
	for {
		var n int
		if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n == 1 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("push never waited on the workspace lock")
		}
		time.Sleep(5 * time.Millisecond)
	}
	if err := del.Commit(e.ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; !errors.Is(err, engine.ErrWorkspaceNotFound) {
		t.Fatalf("apply = %v, want ErrWorkspaceNotFound", err)
	}
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT (SELECT count(*) FROM list) + (SELECT count(*) FROM changes) + (SELECT count(*) FROM applied_mutation)`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("rows written = %d, err = %v", n, err)
	}
	if got := len(e.pub.got); got != 0 {
		t.Fatalf("published %d batches", got)
	}
}

func batchPurgeMut(kind pb.EntityKind, id, batch uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kind, Id: id.String(), Op: pb.Op_OP_PURGE, TrashBatchId: batch.String()}
}

func subListMut(id, parent uuid.UUID, name, key string) *pb.Mutation {
	m := newListMut(id, name, key)
	m.Mask = mask("name", "sort_key", "kind", "parent_id")
	m.GetList().ParentId = parent.String()
	return m
}

func subTaskMut(id, list, parent uuid.UUID, title, key string) *pb.Mutation {
	m := newTaskMut(id, list, title, key)
	m.Mask = mask("list_id", "parent_task_id", "title", "status", "sort_key", "schedule_kind")
	m.GetTask().ParentTaskId = parent.String()
	return m
}

func (e *env) applyAll(muts ...*pb.Mutation) {
	e.t.Helper()
	for _, r := range e.apply(muts...) {
		ackID(e.t, r)
	}
}

// The bootstrap carries every trashed list, task and tag (ADR 0016), the links of
// the trashed tasks and the live ancestor of a trashed subtask, and still leaves
// out live done tasks older than 90 days.
func TestBootstrapCarriesTrash(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	l, s, tk, ts, g, g2 := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	e.applyAll(newListMut(l, "l", "a2"), subListMut(s, l, "s", "a2"), newTaskMut(tk, s, "t", "a2"), subTaskMut(ts, s, tk, "ts", "a2"),
		newTagMut(g, "g", "a2"), newTagMut(g2, "g2", "a3"), newLinkMut(tk, g), newLinkMut(ts, g))
	e.applyAll(delMut(kindList, l, uuid.New()), delMut(kindTag, g2, uuid.New()))

	now := e.clk.now()
	old := now.Add(-120 * 24 * time.Hour)
	parent, child, done := uuid.New(), uuid.New(), uuid.New()
	ins := `INSERT INTO task (id, workspace_id, list_id, parent_task_id, title, status, sort_key, schedule_kind, completed_at, created_at, updated_at, deleted_at, trash_batch_id)
		VALUES ($1, $2, $3, $4, $5, $6, 'a1', 'none', $7, $8, $8, $9, $10)`
	for _, r := range [][]any{
		{parent, e.ws, inbox, nil, "old done parent", "done", old, now, nil, nil},
		{child, e.ws, inbox, parent, "trashed child", "todo", nil, now, now, uuid.New()},
		{done, e.ws, inbox, nil, "old done", "done", old, now, nil, nil},
	} {
		if _, err := e.pool.Exec(e.ctx, ins, r...); err != nil {
			t.Fatal(err)
		}
	}

	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	ids := func(n int, id func(i int) string) map[string]bool {
		out := map[string]bool{}
		for i := 0; i < n; i++ {
			out[id(i)] = true
		}
		return out
	}
	lists := ids(len(snap.Lists), func(i int) string { return snap.Lists[i].Id })
	tasks := ids(len(snap.Tasks), func(i int) string { return snap.Tasks[i].Id })
	tags := ids(len(snap.Tags), func(i int) string { return snap.Tags[i].Id })
	links := ids(len(snap.TaskTags), func(i int) string { return snap.TaskTags[i].Id })
	if len(lists) != 3 || !lists[inbox.String()] || !lists[l.String()] || !lists[s.String()] {
		t.Fatalf("lists: %v", lists)
	}
	if len(tasks) != 4 || !tasks[tk.String()] || !tasks[ts.String()] || !tasks[parent.String()] || !tasks[child.String()] {
		t.Fatalf("tasks (the old live done task stays out): %v", tasks)
	}
	if len(tags) != 2 || !tags[g.String()] || !tags[g2.String()] {
		t.Fatalf("tags: %v", tags)
	}
	if len(links) != 2 {
		t.Fatalf("links of the trashed tasks: %v", links)
	}
	for _, x := range snap.Tasks {
		if (x.Id == tk.String() || x.Id == ts.String() || x.Id == child.String()) && x.DeletedAt == nil {
			t.Fatalf("trashed task without deleted_at: %v", x)
		}
	}
}

// A PURGE with a trash batch purges the batch and every row nested under it,
// leaf first, links before their task, one PURGE change per row (ADR 0016).
func TestBatchPurge(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	r, s, t1, t1a, t2, o, oa, g := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	e.applyAll(newListMut(r, "r", "a2"), subListMut(s, r, "s", "a2"), newTaskMut(t1, r, "t1", "a2"), subTaskMut(t1a, r, t1, "t1a", "a2"),
		newTaskMut(t2, s, "t2", "a3"), subTaskMut(o, s, t2, "o", "a2"), subTaskMut(oa, s, o, "oa", "a2"), newTagMut(g, "g", "a2"),
		newLinkMut(t1a, g), newLinkMut(oa, g), newLinkMut(t1, g))
	e.applyAll(delMut(kindTask, o, uuid.New())) // an older batch nested in the list's tasks
	batch := uuid.New()
	e.applyAll(delMut(kindList, r, batch))
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	last := snap.SyncId

	pm := batchPurgeMut(kindList, r, batch)
	ack := ackID(t, e.apply(pm)[0])
	links := []uuid.UUID{tasktag.LinkID(t1a, g), tasktag.LinkID(oa, g), tasktag.LinkID(t1, g)}
	want := append([]uuid.UUID{r, s, t1, t1a, t2, o, oa}, links...)
	if ack != last+uint64(len(want)) {
		t.Fatalf("ack %d, want %d (one change per row)", ack, last+uint64(len(want)))
	}
	ch := e.changes(last)
	pos := map[string]int{}
	for i, c := range ch {
		if c.Op != pb.Op_OP_PURGE || c.Row != nil || c.ClientMutId != pm.ClientMutId || c.SyncId != last+uint64(i)+1 {
			t.Fatalf("change %d: %v", i, c)
		}
		if _, dup := pos[c.EntityId]; dup {
			t.Fatalf("two changes for %s", c.EntityId)
		}
		pos[c.EntityId] = i
	}
	if len(ch) != len(want) {
		t.Fatalf("%d changes, want %d: %v", len(ch), len(want), ch)
	}
	before := func(a, b uuid.UUID, what string) {
		t.Helper()
		ia, oka := pos[a.String()]
		ib, okb := pos[b.String()]
		if !oka || !okb || ia >= ib {
			t.Fatalf("%s (%v %v)", what, a, b)
		}
	}
	before(links[0], t1a, "link before its task")
	before(links[1], oa, "link before its task")
	before(links[2], t1, "link before its task")
	before(oa, o, "subtask before its parent")
	before(o, t2, "nested older subtask before its parent")
	before(t1a, t1, "subtask before its parent")
	before(t2, s, "task before its list")
	before(s, r, "sublist before its parent")
	for _, id := range want {
		var n int
		if err := e.pool.QueryRow(e.ctx, `SELECT (SELECT count(*) FROM list WHERE id = $1) + (SELECT count(*) FROM task WHERE id = $1)
			+ (SELECT count(*) FROM task_tag WHERE id = $1)`, id).Scan(&n); err != nil || n != 0 {
			t.Fatalf("row %s still there: %d %v", id, n, err)
		}
	}
	if _, err := e.qs.GetTag(e.ctx, pgu(g)); err != nil {
		t.Fatalf("the tag of a purged link stays: %v", err)
	}
	after, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	if after.SyncId != ack || len(after.Lists) != 1 || len(after.Tasks) != 0 || len(after.TaskTags) != 0 {
		t.Fatalf("after the purge: sync %d, %d lists, %d tasks, %d links", after.SyncId, len(after.Lists), len(after.Tasks), len(after.TaskTags))
	}
	// A resend is deduped.
	if got := ackID(t, e.apply(pm)[0]); got != ack {
		t.Fatalf("resend ack %d, want %d", got, ack)
	}
}

func TestBatchPurgeRejects(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	r, x, xa, g := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	e.applyAll(newListMut(r, "r", "a2"), newTaskMut(x, r, "x", "a2"), subTaskMut(xa, r, x, "xa", "a2"), newTagMut(g, "g", "a2"), newLinkMut(x, g))
	batch := uuid.New()
	e.applyAll(delMut(kindList, r, batch))
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	res := e.apply(
		batchPurgeMut(kindTask, xa, batch),                               // a subtask of the batch
		batchPurgeMut(kindTask, x, batch),                                // a task of a list batch
		batchPurgeMut(kindList, r, uuid.New()),                           // an unknown batch
		batchPurgeMut(kindLink, tasktag.LinkID(x, g), batch),             // a link
		purgeMut(kindTask, x),                                            // a per-row PURGE of a task with a subtask
		batchPurgeMut(pb.EntityKind_ENTITY_KIND_USER_SETTINGS, r, batch), // never trashed
	)
	wantReject(t, res[0], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, res[1], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, res[2], pb.RejectCode_REJECT_CODE_NOT_FOUND)
	wantReject(t, res[3], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, res[4], pb.RejectCode_REJECT_CODE_HAS_CHILDREN)
	wantReject(t, res[5], pb.RejectCode_REJECT_CODE_INVALID)
	if ch := e.changes(snap.SyncId); len(ch) != 0 {
		t.Fatalf("a reject wrote changes: %v", ch)
	}
	// A batch RESTORE is unchanged.
	ackID(t, e.apply(restoreMut(kindList, r, batch))[0])
	if l, err := e.qs.GetList(e.ctx, pgu(r)); err != nil || l.DeletedAt.Valid {
		t.Fatalf("restored list: %+v %v", l, err)
	}
}

func taskUpd(id uuid.UUID, t *pb.Task, paths ...string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask(paths...), Patch: &pb.Mutation_Task{Task: t}}
}

// The repeat fields (ADR 0017) round-trip through Apply, the change log and the
// bootstrap; a schedule cleared by an UPDATE clears the repeat in the emitted
// change, a task without a rule drops exdates; a rule on a subtask is refused.
func TestApplyRepeat(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	id := uuid.New()
	create := newTaskMut(id, inbox, "standup", "a1")
	create.Mask.Paths = append(create.Mask.Paths, "start_date", "end_date", "rrule", "repeat_mode", "exdates")
	ct := create.GetTask()
	ct.ScheduleKind, ct.StartDate, ct.EndDate = pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, "2026-11-16", "2026-11-16"
	ct.Rrule, ct.RepeatMode, ct.Exdates = "FREQ=WEEKLY;BYDAY=MO,TH", pb.RepeatMode_REPEAT_MODE_DUE, []string{"2026-11-19"}
	e.applyAll(create)
	last := func() *pb.Task {
		t.Helper()
		ch := e.changes(0)
		return ch[len(ch)-1].GetTask()
	}
	if got := last(); got.Rrule != ct.Rrule || got.RepeatMode != pb.RepeatMode_REPEAT_MODE_DUE || len(got.Exdates) != 1 || got.Exdates[0] != "2026-11-19" {
		t.Fatalf("create change: %v", got)
	}

	// each path alone
	e.applyAll(taskUpd(id, &pb.Task{Rrule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU"}, "rrule"))
	if got := last(); got.Rrule != "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU" || len(got.Exdates) != 1 {
		t.Fatalf("rrule update: %v", got)
	}
	e.applyAll(taskUpd(id, &pb.Task{Exdates: []string{"2026-11-23", "2026-11-26"}}, "exdates"))
	if got := last(); len(got.Exdates) != 2 || got.Exdates[0] != "2026-11-23" || got.Rrule == "" {
		t.Fatalf("exdates replaced: %v", got)
	}
	e.applyAll(taskUpd(id, &pb.Task{}, "exdates"))
	if got := last(); got.Exdates != nil {
		t.Fatalf("exdates cleared: %v", got)
	}
	wantReject(t, e.apply(taskUpd(id, &pb.Task{RepeatMode: pb.RepeatMode_REPEAT_MODE_COMPLETION}, "repeat_mode"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	e.applyAll(taskUpd(id, &pb.Task{Rrule: "FREQ=WEEKLY;INTERVAL=2", RepeatMode: pb.RepeatMode_REPEAT_MODE_COMPLETION}, "rrule", "repeat_mode"))
	if got := last(); got.RepeatMode != pb.RepeatMode_REPEAT_MODE_COMPLETION || got.Rrule != "FREQ=WEEKLY;INTERVAL=2" {
		t.Fatalf("mode update: %v", got)
	}

	// an unspecified mode under a mask is due (a row made on a device before the echo, or cached before M5b)
	e.applyAll(taskUpd(id, &pb.Task{}, "repeat_mode"))
	if got := last(); got.RepeatMode != pb.RepeatMode_REPEAT_MODE_DUE {
		t.Fatalf("unspecified mode: %v", got)
	}
	e.applyAll(taskUpd(id, &pb.Task{RepeatMode: pb.RepeatMode_REPEAT_MODE_COMPLETION}, "repeat_mode"))

	// refusals: a bad rule, an unknown mode, a bad exdate
	wantReject(t, e.apply(taskUpd(id, &pb.Task{Rrule: "FREQ=DAILY;INTERVAL=1"}, "rrule"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, e.apply(taskUpd(id, &pb.Task{RepeatMode: pb.RepeatMode(7)}, "repeat_mode"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, e.apply(taskUpd(id, &pb.Task{Exdates: []string{"2026-11-31"}}, "exdates"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, e.apply(taskUpd(id, &pb.Task{Exdates: []string{"2026-11-26", "2026-11-23"}}, "exdates"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	parent := uuid.New()
	e.applyAll(newTaskMut(parent, inbox, "parent", "a2"))
	// a series nested under a task keeps its rule (a subtask repeats, ADR 0068), and moves out again
	e.applyAll(taskUpd(id, &pb.Task{ParentTaskId: parent.String()}, "parent_task_id"))
	if got := last(); got.ParentTaskId != parent.String() || got.Rrule != "FREQ=WEEKLY;INTERVAL=2" || got.RepeatMode != pb.RepeatMode_REPEAT_MODE_COMPLETION {
		t.Fatalf("repeating subtask: %v", got)
	}
	e.applyAll(taskUpd(id, &pb.Task{}, "parent_task_id"))
	plain := uuid.New()
	e.applyAll(newTaskMut(plain, inbox, "plain", "a3"))
	dated := taskUpd(plain, &pb.Task{ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, StartDate: "2026-11-16", EndDate: "2026-11-16"},
		"schedule_kind", "start_date", "end_date")
	e.applyAll(dated)
	// exdates without a rule are dropped, not refused (a skip merged after another device's "Don't repeat")
	e.applyAll(taskUpd(plain, &pb.Task{Exdates: []string{"2026-11-23"}}, "exdates"))
	if got := last(); got.Id != plain.String() || got.Rrule != "" || len(got.Exdates) != 0 {
		t.Fatalf("exdates without a rule: %v", got)
	}
	e.applyAll(taskUpd(plain, &pb.Task{ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}, "schedule_kind", "start_date", "end_date"))

	// the bootstrap carries the fields
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	for _, x := range snap.Tasks {
		switch x.Id {
		case id.String():
			if x.Rrule != "FREQ=WEEKLY;INTERVAL=2" || x.RepeatMode != pb.RepeatMode_REPEAT_MODE_COMPLETION {
				t.Fatalf("bootstrap: %v", x)
			}
		case plain.String():
			if x.Rrule != "" || x.RepeatMode != pb.RepeatMode_REPEAT_MODE_DUE || x.Exdates != nil {
				t.Fatalf("bootstrap plain: %v", x)
			}
		}
	}

	// clearing the schedule clears the repeat (A5)
	e.applyAll(taskUpd(id, &pb.Task{Exdates: []string{"2026-11-30"}}, "exdates"))
	e.applyAll(taskUpd(id, &pb.Task{ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}, "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"))
	if got := last(); got.Rrule != "" || got.Exdates != nil || got.RepeatMode != pb.RepeatMode_REPEAT_MODE_DUE {
		t.Fatalf("schedule cleared: %v", got)
	}
	// a rule set on a task with no schedule is dropped
	e.applyAll(taskUpd(id, &pb.Task{ParentTaskId: parent.String()}, "parent_task_id"))
	e.applyAll(taskUpd(plain, &pb.Task{Rrule: "FREQ=DAILY"}, "rrule"))
	if got := last(); got.Id != plain.String() || got.Rrule != "" {
		t.Fatalf("rule on an unscheduled task: %v", got)
	}
}

// Reminders (M5c, spec §5.1, §5.3) round-trip through Apply, the change log
// and the bootstrap in their canonical order; a schedule-only UPDATE (an old
// client's drag between grid and header) drops the other kind and emits
// reminders: [] in the change; clearing the date clears them (O2, A2).
func TestApplyReminders(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	id := uuid.New()
	start := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	create := newTaskMut(id, inbox, "standup", "a1")
	create.Mask.Paths = append(create.Mask.Paths, "start_at", "end_at", "tz", "reminders")
	ct := create.GetTask()
	ct.ScheduleKind, ct.StartAt, ct.EndAt, ct.Tz = pb.ScheduleKind_SCHEDULE_KIND_TIMED, timestamppb.New(start), timestamppb.New(start.Add(time.Hour)), "Europe/Berlin"
	ct.Reminders = []*pb.Reminder{pbBefore(30), pbBefore(15)}
	e.applyAll(create)
	last := func() *pb.Task {
		t.Helper()
		ch := e.changes(0)
		return ch[len(ch)-1].GetTask()
	}
	inOrder := func(got []*pb.Reminder, want ...uint32) bool {
		if len(got) != len(want) {
			return false
		}
		for i, w := range want {
			if got[i].GetBeforeMin() != w || got[i].GetDay() != nil {
				return false
			}
		}
		return true
	}
	if got := last(); !inOrder(got.Reminders, 30, 15) {
		t.Fatalf("create change: %v", got.Reminders)
	}
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, x := range snap.Tasks {
		if x.Id == id.String() {
			found = true
			if !inOrder(x.Reminders, 30, 15) {
				t.Fatalf("bootstrap: %v", x.Reminders)
			}
		}
	}
	if !found {
		t.Fatal("bootstrap lacks the task")
	}

	// the path alone replaces the list; refusals: not canonical, six, an arm-less reminder
	e.applyAll(taskUpd(id, &pb.Task{Reminders: []*pb.Reminder{pbBefore(1440), pbBefore(0)}}, "reminders"))
	if got := last(); !inOrder(got.Reminders, 1440, 0) {
		t.Fatalf("reminders update: %v", got.Reminders)
	}
	wantReject(t, e.apply(taskUpd(id, &pb.Task{Reminders: []*pb.Reminder{pbBefore(15), pbBefore(30)}}, "reminders"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, e.apply(taskUpd(id, &pb.Task{Reminders: []*pb.Reminder{pbBefore(60), pbBefore(50), pbBefore(40), pbBefore(30), pbBefore(20), pbBefore(10)}}, "reminders"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	wantReject(t, e.apply(taskUpd(id, &pb.Task{Reminders: []*pb.Reminder{{}}}, "reminders"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	// reminders of the other kind are dropped, not refused (a merge pairs one device's schedule with another's reminders)
	e.applyAll(taskUpd(id, &pb.Task{Reminders: []*pb.Reminder{pbDay(0, 540)}}, "reminders"))
	if got := last(); got.Reminders != nil {
		t.Fatalf("other kind kept: %v", got.Reminders)
	}
	e.applyAll(taskUpd(id, &pb.Task{Reminders: []*pb.Reminder{pbBefore(15)}}, "reminders"))

	// an old client's drag into the header: the schedule paths only, no reminders
	allDay := &pb.Task{ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, StartDate: "2026-12-01", EndDate: "2026-12-01"}
	e.applyAll(taskUpd(id, allDay, "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"))
	if got := last(); got.ScheduleKind != pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY || got.Reminders != nil {
		t.Fatalf("schedule-only kind switch: %v", got)
	}
	// a kind switch writing the new kind's list in the same mutation keeps it
	allDay.Reminders = []*pb.Reminder{pbDay(1, 540), pbDay(0, 540)}
	e.applyAll(taskUpd(id, allDay, "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz", "reminders"))
	if got := last(); len(got.Reminders) != 2 || got.Reminders[0].GetDay().GetDaysBefore() != 1 || got.Reminders[1].GetDay().GetMinute() != 540 {
		t.Fatalf("kind switch with reminders: %v", got.Reminders)
	}
	// clearing the date clears them
	e.applyAll(taskUpd(id, &pb.Task{ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}, "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"))
	if got := last(); got.Reminders != nil {
		t.Fatalf("date cleared: %v", got.Reminders)
	}
	// reminders set on an unscheduled task are dropped
	e.applyAll(taskUpd(id, &pb.Task{Reminders: []*pb.Reminder{pbBefore(15)}}, "reminders"))
	if got := last(); got.Reminders != nil {
		t.Fatalf("reminders without a schedule: %v", got.Reminders)
	}
}

func unsplashCover(photo string) *pb.TaskCover {
	return &pb.TaskCover{Source: pb.CoverSource_COVER_SOURCE_UNSPLASH, Ref: "https://images.unsplash.com/photo-" + photo + "?ixid=abc",
		Color: "#c98a5a", FocusX: 50, FocusY: 50, PhotoId: photo, AuthorName: "Ana", AuthorUsername: "ana_m"}
}

// The cover (ADR 0020) round-trips through Apply, the change log and the bootstrap; it is
// replaced and cleared as a whole under its one path; trash and restore carry it; an upload
// (M5d) and a foreign host are refused.
func TestApplyCover(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	id, other := uuid.New(), uuid.New()
	create := newTaskMut(id, inbox, "covered", "a1")
	create.Mask.Paths = append(create.Mask.Paths, "cover")
	create.GetTask().Cover = unsplashCover("one")
	e.applyAll(create, newTaskMut(other, inbox, "plain", "a2"))
	last := func() *pb.Task {
		t.Helper()
		ch := e.changes(0)
		return ch[len(ch)-1].GetTask()
	}
	ch := e.changes(0)
	if got := ch[len(ch)-2].GetTask(); got.Id != id.String() || !proto.Equal(got.Cover, unsplashCover("one")) {
		t.Fatalf("create change: %v", got)
	}
	if got := last(); got.Id != other.String() || got.Cover != nil {
		t.Fatalf("a task without a cover: %v", got)
	}

	// replace as a whole: the new cover's empty fields do not keep the old values
	repl := unsplashCover("two")
	repl.AuthorName, repl.FocusY = "", 0
	e.applyAll(taskUpd(id, &pb.Task{Cover: repl}, "cover"))
	if got := last(); !proto.Equal(got.Cover, repl) {
		t.Fatalf("replaced: %v", got.Cover)
	}
	// another path leaves it
	e.applyAll(taskUpd(id, &pb.Task{Title: "renamed"}, "title"))
	if got := last(); got.Title != "renamed" || !proto.Equal(got.Cover, repl) {
		t.Fatalf("unmasked: %v", got)
	}

	// refusals
	up := unsplashCover("three")
	up.Source = pb.CoverSource_COVER_SOURCE_UPLOAD
	wantReject(t, e.apply(taskUpd(id, &pb.Task{Cover: up}, "cover"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	evil := unsplashCover("three")
	evil.Ref = "https://tracker.example/pixel.gif"
	wantReject(t, e.apply(taskUpd(id, &pb.Task{Cover: evil}, "cover"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	wide := unsplashCover("three")
	wide.FocusX = 356 // would wrap to 100 in a uint8
	wantReject(t, e.apply(taskUpd(id, &pb.Task{Cover: wide}, "cover"))[0], pb.RejectCode_REJECT_CODE_INVALID)

	// trash and restore carry it; an update while trashed is DELETED
	batch := uuid.New()
	e.applyAll(delMut(pb.EntityKind_ENTITY_KIND_TASK, id, batch))
	if got := last(); got.DeletedAt == nil || !proto.Equal(got.Cover, repl) {
		t.Fatalf("trashed: %v", got)
	}
	wantReject(t, e.apply(taskUpd(id, &pb.Task{Cover: unsplashCover("four")}, "cover"))[0], pb.RejectCode_REJECT_CODE_DELETED)
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, x := range snap.Tasks {
		if x.Id == id.String() {
			found = true
			if x.DeletedAt == nil || !proto.Equal(x.Cover, repl) {
				t.Fatalf("bootstrap of the trashed task: %v", x)
			}
		}
		if x.Id == other.String() && x.Cover != nil {
			t.Fatalf("bootstrap of a plain task: %v", x)
		}
	}
	if !found {
		t.Fatal("bootstrap lost the trashed task")
	}
	e.applyAll(restoreMut(pb.EntityKind_ENTITY_KIND_TASK, id, batch))
	if got := last(); got.DeletedAt != nil || !proto.Equal(got.Cover, repl) {
		t.Fatalf("restored: %v", got)
	}

	// clear: the path without a cover
	e.applyAll(taskUpd(id, &pb.Task{}, "cover"))
	if got := last(); got.Cover != nil {
		t.Fatalf("cleared: %v", got.Cover)
	}
	snap, err = e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	for _, x := range snap.Tasks {
		if x.Id == id.String() && x.Cover != nil {
			t.Fatalf("bootstrap after clear: %v", x)
		}
	}
}

// A note (ADR 0030) persists (the CHECK accepts it), rides the change log and the bootstrap, and
// never reaches the done archive; a merge that gives a note a date makes it a todo that keeps the
// date, and a merge that gives it a priority drops the priority.
func TestApplyNote(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	stored := func(id uuid.UUID) (status string, priority int, kind string) {
		t.Helper()
		if err := e.pool.QueryRow(e.ctx, `SELECT status, priority, schedule_kind FROM task WHERE id = $1`, id).Scan(&status, &priority, &kind); err != nil {
			t.Fatal(err)
		}
		return
	}
	last := func() *pb.Task {
		t.Helper()
		ch := e.changes(0)
		return ch[len(ch)-1].GetTask()
	}
	// scheduled returns a todo with an all-day schedule and a priority.
	scheduled := func(title string) uuid.UUID {
		id := uuid.New()
		m := newTaskMut(id, inbox, title, "a1")
		m.Mask.Paths = append(m.Mask.Paths, "start_date", "end_date", "priority")
		x := m.GetTask()
		x.ScheduleKind, x.StartDate, x.EndDate, x.Priority = pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, "2026-12-01", "2026-12-01", 2
		e.applyAll(m)
		return id
	}
	convert := func(id uuid.UUID) *pb.Mutation { // device A: Convert to note
		return taskUpd(id, &pb.Task{Status: pb.TaskStatus_TASK_STATUS_NOTE, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE},
			"status", "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz", "priority")
	}

	// a CREATE of a note persists, in the change log and the bootstrap
	noteID := uuid.New()
	create := newTaskMut(noteID, inbox, "a thought", "a2")
	create.GetTask().Status = pb.TaskStatus_TASK_STATUS_NOTE
	e.applyAll(create)
	if s, p, k := stored(noteID); s != "note" || p != 0 || k != "none" {
		t.Fatalf("stored: %s %d %s", s, p, k)
	}
	if got := last(); got.Id != noteID.String() || got.Status != pb.TaskStatus_TASK_STATUS_NOTE {
		t.Fatalf("create change: %v", got)
	}
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, x := range snap.Tasks {
		found = found || (x.Id == noteID.String() && x.Status == pb.TaskStatus_TASK_STATUS_NOTE)
	}
	if !found {
		t.Fatal("bootstrap lacks the live note")
	}

	// the archive pages the old done tasks and never a note
	e.clk.set(e.clk.now().Add(-120 * 24 * time.Hour))
	doneID := uuid.New()
	e.applyAll(statusTaskMut(doneID, inbox, nil, pb.TaskStatus_TASK_STATUS_DONE))
	e.clk.set(e.clk.now().Add(120 * 24 * time.Hour))
	pages, err := archiveAll(e.ctx, e.eng, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	if ids := pageTaskIDs(pages); len(ids) != 1 || ids[0] != doneID.String() {
		t.Fatalf("archive: %v, want only %s", ids, doneID)
	}

	// A converts, B sets a date (B arrives second): a todo with B's schedule, in the emitted change
	a := scheduled("convert vs date")
	e.applyAll(convert(a))
	if s, p, k := stored(a); s != "note" || p != 0 || k != "none" {
		t.Fatalf("converted: %s %d %s", s, p, k)
	}
	b := &pb.Task{ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, StartDate: "2026-12-05", EndDate: "2026-12-06"}
	e.applyAll(taskUpd(a, b, "schedule_kind", "start_date", "end_date"))
	if s, _, k := stored(a); s != "todo" || k != "all_day" {
		t.Fatalf("merged: %s %s", s, k)
	}
	if got := last(); got.Id != a.String() || got.Status != pb.TaskStatus_TASK_STATUS_TODO ||
		got.ScheduleKind != pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY || got.StartDate != "2026-12-05" || got.EndDate != "2026-12-06" {
		t.Fatalf("emitted change: %v", got)
	}

	// A converts, B sets a priority: still a note, no priority
	p := scheduled("convert vs priority")
	e.applyAll(convert(p))
	e.applyAll(taskUpd(p, &pb.Task{Priority: 3}, "priority"))
	if s, pr, k := stored(p); s != "note" || pr != 0 || k != "none" {
		t.Fatalf("priority merge: %s %d %s", s, pr, k)
	}
	if got := last(); got.Id != p.String() || got.Status != pb.TaskStatus_TASK_STATUS_NOTE || got.Priority != 0 {
		t.Fatalf("emitted change: %v", got)
	}
}

// Concurrent closes of one task (Won't do 2026-11-22, ADR 0035, spec §7): devices A and B start from the same task and
// B's UPDATE arrives second. The stored row and the emitted change are B's status; completed_at follows Normalize:
// closed -> the other closed status keeps A's closing time, a reopen clears it, and a close after A's reopen stamps B's
// arrival.
func TestApplyWontDoConcurrent(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	const (
		todo   = pb.TaskStatus_TASK_STATUS_TODO
		done   = pb.TaskStatus_TASK_STATUS_DONE
		wontDo = pb.TaskStatus_TASK_STATUS_WONT_DO
	)
	// at: whose time completed_at holds ("A", "B") or "" for NULL.
	cases := []struct {
		name       string
		base, a, b pb.TaskStatus
		want, at   string
	}{
		{"A won't do, B completes", todo, wontDo, done, "done", "A"},
		{"A completes, B won't do", todo, done, wontDo, "wont_do", "A"},
		{"A won't do, B reopens", todo, wontDo, todo, "todo", ""},
		{"A reopens, B won't do", done, todo, wontDo, "wont_do", "B"},
	}
	for _, c := range cases {
		id := uuid.New()
		e.applyAll(statusTaskMut(id, inbox, nil, c.base))
		atA := e.clk.now().Add(time.Hour)
		e.clk.set(atA)
		e.applyAll(taskUpd(id, &pb.Task{Status: c.a}, "status"))
		atB := atA.Add(time.Hour)
		e.clk.set(atB)
		e.applyAll(taskUpd(id, &pb.Task{Status: c.b}, "status"))

		var s string
		var at *time.Time
		if err := e.pool.QueryRow(e.ctx, `SELECT status, completed_at FROM task WHERE id = $1`, id).Scan(&s, &at); err != nil {
			t.Fatal(err)
		}
		want := map[string]*time.Time{"A": &atA, "B": &atB, "": nil}[c.at]
		if s != c.want || (at == nil) != (want == nil) || (at != nil && !at.Equal(*want)) {
			t.Fatalf("%s: stored %q at %v, want %q at %v", c.name, s, at, c.want, want)
		}
		ch := e.changes(0)
		got := ch[len(ch)-1].GetTask()
		if got.GetId() != id.String() || got.GetStatus() != c.b || (got.GetCompletedAt() == nil) != (want == nil) ||
			(want != nil && !got.GetCompletedAt().AsTime().Equal(*want)) {
			t.Fatalf("%s: emitted change %v", c.name, got)
		}
	}
}

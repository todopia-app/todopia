//go:build integration

package engine_test

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

const kindAtt = pb.EntityKind_ENTITY_KIND_ATTACHMENT

// newAttEnv is newEnv with a storage quota, so attachments can be created (entity.Options{}
// refuses every one).
func newAttEnv(t *testing.T) *env {
	t.Helper()
	e := newEnv(t)
	e.eng = engine.New(e.pool, entity.Default(entity.Options{StorageQuotaDefault: 1 << 30}), e.pub, e.clk.now)
	return e
}

func attMut(id, task uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindAtt, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("task_id", "kind", "name", "mime", "size_bytes"),
		Patch: &pb.Mutation_Attachment{Attachment: &pb.Attachment{TaskId: task.String(), Kind: pb.AttachmentKind_ATTACHMENT_KIND_FILE,
			Name: "a.pdf", Mime: "application/pdf", SizeBytes: 10}}}
}

func descMut(task uuid.UUID, md string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindTask, Id: task.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask("description_md"), Patch: &pb.Mutation_Task{Task: &pb.Task{DescriptionMd: md}}}
}

func ref(ids ...uuid.UUID) string {
	md := "Notes\n"
	for _, id := range ids {
		md += "\n![shot.png](att:" + id.String() + ")\n"
	}
	return md
}

// attRow is the stored attachment's owner and reference state.
type attRow struct {
	exists     bool
	task       uuid.UUID
	referenced bool
	unrefSince *time.Time
}

func (e *env) att(id uuid.UUID) attRow {
	e.t.Helper()
	var r attRow
	err := e.pool.QueryRow(e.ctx, `SELECT task_id, referenced, unreferenced_since FROM attachment WHERE id = $1`, id).
		Scan(&r.task, &r.referenced, &r.unrefSince)
	if errors.Is(err, pgx.ErrNoRows) {
		return r
	}
	if err != nil {
		e.t.Fatal(err)
	}
	r.exists = true
	return r
}

// blobDeletions returns the not_before of every outbox row of prefix, oldest first.
func (e *env) blobDeletions(prefix string) []time.Time {
	e.t.Helper()
	rows, err := e.pool.Query(e.ctx, `SELECT not_before FROM blob_deletion WHERE prefix = $1 ORDER BY not_before`, prefix)
	if err != nil {
		e.t.Fatal(err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowTo[time.Time])
	if err != nil {
		e.t.Fatal(err)
	}
	return out
}

func (e *env) wantPurgedBlob(ws, id uuid.UUID, at time.Time) {
	e.t.Helper()
	prefix := "ws/" + ws.String() + "/" + id.String() + "/"
	got := e.blobDeletions(prefix)
	if len(got) != 2 || !got[0].Equal(at) || !got[1].Equal(at.Add(2*time.Hour)) {
		e.t.Fatalf("blob_deletion of %s: %v, want %v and +2h", prefix, got, at)
	}
}

// attChange returns the attachment change of id among chs (nil when none).
func attChange(chs []*pb.Change, id uuid.UUID) (int, *pb.Change) {
	for i, c := range chs {
		if c.Entity == kindAtt && c.EntityId == id.String() {
			return i, c
		}
	}
	return -1, nil
}

func indexOf(chs []*pb.Change, kind pb.EntityKind, id uuid.UUID) int {
	for i, c := range chs {
		if c.Entity == kind && c.EntityId == id.String() {
			return i
		}
	}
	return -1
}

// A3: references kept from task descriptions, flips emitted as attachment UPDATEs on the push's
// clock; a reference may precede the CREATE; another workspace's id never counts.
func TestAttachmentReferences(t *testing.T) {
	t.Parallel()
	e := newAttEnv(t)
	inbox := e.inbox()
	task, a, b := uuid.New(), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	e.applyAll(newTaskMut(task, inbox, "t", "a1"))

	// The description saved with att:A before A's CREATE: A is created referenced.
	e.applyAll(descMut(task, ref(a)))
	since := e.lastSync()
	e.applyAll(attMut(a, task))
	chs := e.changes(since)
	if len(chs) != 1 || !chs[0].GetAttachment().GetReferenced() {
		t.Fatalf("CREATE after the reference: %v", chs)
	}
	if r := e.att(a); !r.referenced || r.unrefSince != nil {
		t.Fatalf("A stored %+v", r)
	}

	// B created first (unreferenced), then the description: an UPDATE flips it, after the task's change.
	e.applyAll(attMut(b, task))
	if r := e.att(b); r.referenced || r.unrefSince == nil {
		t.Fatalf("B before its reference: %+v", r)
	}
	e.clk.set(e.clk.now().Add(time.Minute))
	since = e.lastSync()
	m := descMut(task, ref(a, b))
	e.applyAll(m)
	chs = e.changes(since)
	if len(chs) != 2 || chs[0].Entity != kindTask {
		t.Fatalf("description adding B: %v", chs)
	}
	if c := chs[1]; c.Entity != kindAtt || c.EntityId != b.String() || c.Op != pb.Op_OP_UPDATE || c.ClientMutId != m.ClientMutId ||
		!c.GetAttachment().GetReferenced() || !c.GetAttachment().GetUpdatedAt().AsTime().Equal(e.clk.now()) {
		t.Fatalf("B flip: %v", c)
	}
	if r := e.att(b); !r.referenced || r.unrefSince != nil {
		t.Fatalf("B referenced: %+v", r)
	}

	// The reference removed: B unreferenced since the push's clock; A untouched.
	e.clk.set(e.clk.now().Add(time.Hour))
	removed := e.clk.now()
	since = e.lastSync()
	e.applyAll(descMut(task, ref(a)))
	chs = e.changes(since)
	if len(chs) != 2 || chs[1].EntityId != b.String() || chs[1].Op != pb.Op_OP_UPDATE || chs[1].GetAttachment().GetReferenced() {
		t.Fatalf("description removing B: %v", chs)
	}
	if r := e.att(b); r.referenced || r.unrefSince == nil || !r.unrefSince.Equal(removed) {
		t.Fatalf("B unreferenced: %+v, want since %v", r, removed)
	}

	// Re-added: referenced again.
	e.applyAll(descMut(task, ref(b, a)+"and again att:"+b.String()))
	if r := e.att(b); !r.referenced || r.unrefSince != nil {
		t.Fatalf("B re-added: %+v", r)
	}

	// A reference from another workspace never counts: o's task names A and B, ws drops both.
	o := e.otherWorkspace()
	ot := uuid.New()
	o.applyAll(newTaskMut(ot, o.inbox(), "o", "a1"))
	since = o.lastSync()
	o.applyAll(descMut(ot, ref(a, b)))
	if chs := o.changes(since); len(chs) != 1 {
		t.Fatalf("a foreign reference changed something in o: %v", chs)
	}
	since = e.lastSync()
	e.applyAll(descMut(task, "nothing here"))
	chs = e.changes(since)
	if len(chs) != 3 {
		t.Fatalf("dropping both: %v", chs)
	}
	for _, id := range []uuid.UUID{a, b} {
		if r := e.att(id); r.referenced {
			t.Fatalf("%s still referenced through another workspace: %+v", id, r)
		}
	}
	// And ws naming o's attachment flips nothing in o.
	oa := uuid.Must(uuid.NewV7())
	o.applyAll(attMut(oa, ot))
	since = e.lastSync()
	e.applyAll(descMut(task, ref(oa)))
	if chs := e.changes(since); len(chs) != 1 {
		t.Fatalf("a reference to another workspace's id emitted %v", chs)
	}
	if r := e.att(oa); r.referenced {
		t.Fatalf("o's attachment flipped by ws: %+v", r)
	}

	// A task CREATE carrying references counts too.
	t2 := uuid.New()
	c := newTaskMut(t2, inbox, "t2", "a2")
	c.Mask.Paths = append(c.Mask.Paths, "description_md")
	c.GetTask().DescriptionMd = ref(a)
	since = e.lastSync()
	e.applyAll(c)
	chs = e.changes(since)
	if len(chs) != 2 || chs[1].EntityId != a.String() || chs[1].Op != pb.Op_OP_UPDATE || !chs[1].GetAttachment().GetReferenced() {
		t.Fatalf("CREATE with a reference: %v", chs)
	}
}

// A8: purging an owner purges its attachments, or re-homes one that a task outside the purge
// references (the oldest such task); attachments that lose their last reference flip.
func TestAttachmentPurgeRehoming(t *testing.T) {
	t.Parallel()
	e := newAttEnv(t)
	inbox := e.inbox()
	start := e.clk.now()

	// T owns A and refers to it; U (older) and W (newer) refer to it too: A goes to U.
	owner, u, w, a := uuid.New(), uuid.New(), uuid.New(), uuid.Must(uuid.NewV7())
	e.applyAll(newTaskMut(u, inbox, "u", "a1"))
	e.clk.set(start.Add(time.Second))
	e.applyAll(newTaskMut(owner, inbox, "owner", "a2"), newTaskMut(w, inbox, "w", "a3"))
	e.applyAll(attMut(a, owner), descMut(owner, ref(a)), descMut(w, ref(a)), descMut(u, ref(a)))
	bt := uuid.New()
	e.applyAll(delMut(kindTask, owner, bt))
	e.clk.set(start.Add(time.Minute))
	since := e.lastSync()
	pm := batchPurgeMut(kindTask, owner, bt)
	e.applyAll(pm)
	chs := e.changes(since)
	if len(chs) != 2 {
		t.Fatalf("purge with re-homing: %v", chs)
	}
	if c := chs[0]; c.Entity != kindAtt || c.Op != pb.Op_OP_UPDATE || c.ClientMutId != pm.ClientMutId || c.GetAttachment().GetTaskId() != u.String() ||
		!c.GetAttachment().GetReferenced() {
		t.Fatalf("re-homing change: %v", c)
	}
	if c := chs[1]; c.Entity != kindTask || c.EntityId != owner.String() || c.Op != pb.Op_OP_PURGE || c.Row != nil {
		t.Fatalf("owner's purge: %v", c)
	}
	if r := e.att(a); !r.exists || r.task != u || !r.referenced {
		t.Fatalf("A after re-homing: %+v", r)
	}

	// A reference held only by a task trashed in another batch keeps it too.
	owner2, v, b := uuid.New(), uuid.New(), uuid.Must(uuid.NewV7())
	e.applyAll(newTaskMut(owner2, inbox, "o2", "a4"), newTaskMut(v, inbox, "v", "a5"))
	e.applyAll(attMut(b, owner2), descMut(v, ref(b)))
	bv, bo := uuid.New(), uuid.New()
	e.applyAll(delMut(kindTask, v, bv), delMut(kindTask, owner2, bo))
	e.applyAll(batchPurgeMut(kindTask, owner2, bo))
	if r := e.att(b); !r.exists || r.task != v {
		t.Fatalf("B after its owner's purge, referenced from another batch: %+v", r)
	}

	// The referrer in the same batch (a subtask of the owner): purged with it, before the owner,
	// its prefix enqueued twice; B owned by live X and referred to only by the owner flips.
	owner3, sub, x, c, bx := uuid.New(), uuid.New(), uuid.New(), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	e.applyAll(newTaskMut(owner3, inbox, "o3", "a6"), newTaskMut(x, inbox, "x", "a7"))
	e.applyAll(subTaskMut(sub, inbox, owner3, "sub", "a1"))
	e.applyAll(attMut(c, owner3), attMut(bx, x), descMut(sub, ref(c)), descMut(owner3, ref(bx)))
	if r := e.att(bx); !r.referenced {
		t.Fatalf("BX before: %+v", r)
	}
	b3 := uuid.New()
	e.applyAll(delMut(kindTask, owner3, b3))
	e.clk.set(start.Add(time.Hour))
	at := e.clk.now()
	since = e.lastSync()
	e.applyAll(batchPurgeMut(kindTask, owner3, b3))
	chs = e.changes(since)
	ic, cc := attChange(chs, c)
	ib, cb := attChange(chs, bx)
	if len(chs) != 4 || cc == nil || cc.Op != pb.Op_OP_PURGE || cc.Row != nil || ic > indexOf(chs, kindTask, owner3) ||
		cb == nil || cb.Op != pb.Op_OP_UPDATE || cb.GetAttachment().GetReferenced() || ib < 0 || indexOf(chs, kindTask, sub) > indexOf(chs, kindTask, owner3) {
		t.Fatalf("purge with the referrer in the batch: %v", chs)
	}
	if r := e.att(c); r.exists {
		t.Fatalf("C survived: %+v", r)
	}
	e.wantPurgedBlob(e.ws, c, at)
	if r := e.att(bx); !r.exists || r.task != x || r.referenced || r.unrefSince == nil || !r.unrefSince.Equal(at) {
		t.Fatalf("BX after the purge: %+v", r)
	}

	// A single-row PURGE (the undo of a create) purges the owner's attachment.
	t4, d := uuid.New(), uuid.Must(uuid.NewV7())
	e.applyAll(newTaskMut(t4, inbox, "t4", "a8"), attMut(d, t4))
	e.applyAll(purgeMut(kindTask, t4))
	if r := e.att(d); r.exists {
		t.Fatalf("D survived the undo of its task's create: %+v", r)
	}
	e.wantPurgedBlob(e.ws, d, at)
}

// The 30-day job and Empty trash (several batch PURGEs in one push) take the same path; the
// RESTRICT key makes a direct delete of an owner fail.
func TestAttachmentPurgePaths(t *testing.T) {
	t.Parallel()
	e := newAttEnv(t)
	inbox := e.inbox()
	now := e.clk.now()
	e.clk.set(now.Add(-31 * 24 * time.Hour))
	owner, u, a := uuid.New(), uuid.New(), uuid.Must(uuid.NewV7())
	lone, b := uuid.New(), uuid.Must(uuid.NewV7())
	e.applyAll(newTaskMut(u, inbox, "u", "a1"), newTaskMut(owner, inbox, "o", "a2"), newTaskMut(lone, inbox, "l", "a3"))
	e.applyAll(attMut(a, owner), attMut(b, lone), descMut(u, ref(a)))

	if _, err := e.pool.Exec(e.ctx, `DELETE FROM task WHERE id = $1`, owner); err == nil {
		t.Fatal("a direct delete of an owner task must fail on the RESTRICT key")
	} else if pg := (*pgconn.PgError)(nil); !errors.As(err, &pg) || pg.Code != "23503" {
		t.Fatalf("direct delete: %v", err)
	}

	e.applyAll(delMut(kindTask, owner, uuid.New()), delMut(kindTask, lone, uuid.New()))
	e.clk.set(now)
	st, err := e.eng.PurgeExpiredTrash(e.ctx, now.Add(-30*24*time.Hour))
	if err != nil || st.Batches != 2 {
		t.Fatalf("trash purge: %+v %v", st, err)
	}
	if r := e.att(a); !r.exists || r.task != u {
		t.Fatalf("A after the 30-day purge: %+v", r)
	}
	if r := e.att(b); r.exists {
		t.Fatalf("B after the 30-day purge: %+v", r)
	}
	e.wantPurgedBlob(e.ws, b, now)

	// Empty trash: two batch purges in one push.
	o1, o2, c1, c2 := uuid.New(), uuid.New(), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	e.applyAll(newTaskMut(o1, inbox, "o1", "a4"), newTaskMut(o2, inbox, "o2", "a5"))
	e.applyAll(attMut(c1, o1), attMut(c2, o2), descMut(o2, ref(c1)))
	b1, b2 := uuid.New(), uuid.New()
	e.applyAll(delMut(kindTask, o1, b1), delMut(kindTask, o2, b2))
	e.applyAll(batchPurgeMut(kindTask, o1, b1), batchPurgeMut(kindTask, o2, b2))
	for _, id := range []uuid.UUID{c1, c2} {
		if r := e.att(id); r.exists {
			t.Fatalf("%s survived Empty trash: %+v", id, r)
		}
	}
	if n := len(e.blobDeletions("ws/" + e.ws.String() + "/" + c1.String() + "/")); n != 2 {
		t.Fatalf("c1 enqueued %d times (re-homed to o2, then purged with it)", n)
	}
}

// The reference diff's fast paths (perf pass): a text edit that keeps the same set of references
// touches no attachment, whatever the order or repetition; clearing the last reference flips the
// attachment unreferenced; naming it again from a description that had none flips it back.
func TestAttachmentReferencesSameSetAndFastPaths(t *testing.T) {
	t.Parallel()
	e := newAttEnv(t)
	inbox := e.inbox()
	task, a, b := uuid.New(), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	e.applyAll(newTaskMut(task, inbox, "t", "a1"), attMut(a, task), attMut(b, task), descMut(task, ref(a, b)))
	if !e.att(a).referenced || !e.att(b).referenced {
		t.Fatal("both referenced after the first description")
	}

	since := e.lastSync()
	e.applyAll(descMut(task, "Other words\n"+ref(b, a)+"\nand att:"+a.String()+" again"))
	if chs := e.changes(since); len(chs) != 1 || chs[0].Entity != kindTask {
		t.Fatalf("same set, other text: %v (want the task's change alone)", chs)
	}

	e.clk.set(e.clk.now().Add(time.Minute))
	since = e.lastSync()
	e.applyAll(descMut(task, "no references left"))
	if chs := e.changes(since); len(chs) != 3 {
		t.Fatalf("clearing: %d changes, want the task and two flips", len(chs))
	}
	if r := e.att(a); r.referenced || r.unrefSince == nil {
		t.Fatalf("A after clearing: %+v", r)
	}

	since = e.lastSync()
	e.applyAll(descMut(task, ref(b)))
	if chs := e.changes(since); len(chs) != 2 || !chs[1].GetAttachment().GetReferenced() {
		t.Fatalf("naming B again: %v", chs)
	}
	if e.att(a).referenced || !e.att(b).referenced {
		t.Fatal("only B is referenced again")
	}
}

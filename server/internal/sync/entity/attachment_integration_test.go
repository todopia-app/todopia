//go:build integration

package entity_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/attachment"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

const (
	kindAttachment = pb.EntityKind_ENTITY_KIND_ATTACHMENT
	gib            = int64(1) << 30
	mb600          = 600 << 20
)

// attEnv is a real engine over a migrated database: one user with a personal workspace and a task.
type attEnv struct {
	t    *testing.T
	ctx  context.Context
	pool *pgxpool.Pool
	now  time.Time
	eng  *engine.Engine
	user uuid.UUID
	ws   uuid.UUID
	task uuid.UUID
}

func newAttEnv(t *testing.T) *attEnv {
	t.Helper()
	e := &attEnv{t: t, ctx: context.Background(), pool: dbtest.Pool(t), now: time.Date(2026, 11, 18, 10, 0, 0, 0, time.UTC)}
	e.eng = engine.New(e.pool, entity.Default(entity.Options{StorageQuotaDefault: gib}), nil, func() time.Time { return e.now })
	e.user, e.ws, e.task = e.newAccount()
	return e
}

// newAccount creates a user, their personal workspace and one task in its Inbox.
func (e *attEnv) newAccount() (user, ws, task uuid.UUID) {
	e.t.Helper()
	user = uuid.New()
	if _, err := q.New(e.pool).CreateUser(e.ctx, q.CreateUserParams{ID: pgUUID(user), Email: user.String() + "@example.com"}); err != nil {
		e.t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspace(e.ctx, user)
	if err != nil {
		e.t.Fatal(err)
	}
	snap, err := e.eng.Bootstrap(e.ctx, ws)
	if err != nil {
		e.t.Fatal(err)
	}
	task = uuid.New()
	m := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: task.String(), Op: pb.Op_OP_CREATE,
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"list_id", "title", "status", "sort_key", "schedule_kind"}},
		Patch: &pb.Mutation_Task{Task: &pb.Task{ListId: snap.Lists[0].Id, Title: "t", Status: pb.TaskStatus_TASK_STATUS_TODO,
			SortKey: "a1", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}}}
	e.ack(e.applyAs(ws, user, m)[0])
	return user, ws, task
}

func (e *attEnv) applyAs(ws, user uuid.UUID, muts ...*pb.Mutation) []*pb.MutationResult {
	e.t.Helper()
	res, err := e.eng.Apply(e.ctx, ws, user, muts)
	if err != nil {
		e.t.Fatal(err)
	}
	return res
}

func (e *attEnv) apply(muts ...*pb.Mutation) []*pb.MutationResult {
	e.t.Helper()
	return e.applyAs(e.ws, e.user, muts...)
}

func (e *attEnv) ack(r *pb.MutationResult) uint64 {
	e.t.Helper()
	if r.GetAck() == nil {
		e.t.Fatalf("want ack, got %v", r)
	}
	return r.GetAck().SyncId
}

func (e *attEnv) reject(r *pb.MutationResult, c pb.RejectCode) {
	e.t.Helper()
	if r.GetReject().GetCode() != c || r.GetReject().GetMessage() == "" {
		e.t.Fatalf("want reject %v, got %v", c, r)
	}
}

func attCreate(id, task uuid.UUID, a *pb.Attachment) *pb.Mutation {
	a.TaskId = task.String()
	paths := []string{"task_id", "kind", "name", "mime", "size_bytes"}
	if a.Kind == pb.AttachmentKind_ATTACHMENT_KIND_AUDIO {
		paths = append(paths, "duration_ms", "waveform")
	}
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindAttachment, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: &fieldmaskpb.FieldMask{Paths: paths}, Patch: &pb.Mutation_Attachment{Attachment: a}}
}

func file(size uint64) *pb.Attachment {
	return &pb.Attachment{Kind: pb.AttachmentKind_ATTACHMENT_KIND_FILE, Name: "big.zip", Mime: "application/zip", SizeBytes: size}
}

func (e *attEnv) snapshotAttachments() []*pb.Attachment {
	e.t.Helper()
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		e.t.Fatal(err)
	}
	return snap.Attachments
}

func TestAttachmentCreateRoundTrip(t *testing.T) {
	e := newAttEnv(t)
	wave := make([]byte, attachment.WaveformLen)
	for i := range wave {
		wave[i] = byte(i * 5)
	}
	audio, image := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	ma := attCreate(audio, e.task, &pb.Attachment{Kind: pb.AttachmentKind_ATTACHMENT_KIND_AUDIO, Name: "Voice note · 0:42",
		Mime: "audio/webm;codecs=opus", SizeBytes: 336_000, DurationMs: 42_000, Waveform: wave})
	mi := attCreate(image, e.task, &pb.Attachment{Kind: pb.AttachmentKind_ATTACHMENT_KIND_IMAGE, Name: `résumé "final" [1].png`,
		Mime: "image/png", SizeBytes: 12})
	res := e.apply(ma, mi)
	before := e.ack(res[0]) - 1

	ch, err := e.eng.Pull(e.ctx, e.ws, before, 100)
	if err != nil {
		t.Fatal(err)
	}
	if len(ch.Changes) != 2 {
		t.Fatalf("changes: %v", ch.Changes)
	}
	wantA := &pb.Attachment{Id: audio.String(), WorkspaceId: e.ws.String(), TaskId: e.task.String(), Kind: pb.AttachmentKind_ATTACHMENT_KIND_AUDIO,
		Name: "Voice note · 0:42", Mime: "audio/webm;codecs=opus", SizeBytes: 336_000, DurationMs: 42_000, Waveform: wave,
		UploadState: pb.UploadState_UPLOAD_STATE_PENDING, Referenced: false}
	wantI := &pb.Attachment{Id: image.String(), WorkspaceId: e.ws.String(), TaskId: e.task.String(), Kind: pb.AttachmentKind_ATTACHMENT_KIND_IMAGE,
		Name: `résumé "final" [1].png`, Mime: "image/png", SizeBytes: 12, UploadState: pb.UploadState_UPLOAD_STATE_PENDING}
	for i, want := range []*pb.Attachment{wantA, wantI} {
		c := ch.Changes[i]
		got := c.GetAttachment()
		if c.Entity != kindAttachment || c.Op != pb.Op_OP_CREATE || c.EntityId != want.Id || got == nil {
			t.Fatalf("change %d: %v", i, c)
		}
		if got.CreatedAt.AsTime() != e.now || got.UpdatedAt.AsTime() != e.now {
			t.Fatalf("change %d timestamps: %v", i, got)
		}
		want.CreatedAt, want.UpdatedAt = got.CreatedAt, got.UpdatedAt
		if !proto.Equal(got, want) {
			t.Fatalf("change %d post-image %v, want %v", i, got, want)
		}
	}
	// The bootstrap carries every attachment, equal to the change log's post-images.
	snap := e.snapshotAttachments()
	if len(snap) != 2 {
		t.Fatalf("snapshot attachments: %v", snap)
	}
	byID := map[string]*pb.Attachment{snap[0].Id: snap[0], snap[1].Id: snap[1]}
	if !proto.Equal(byID[audio.String()], wantA) || !proto.Equal(byID[image.String()], wantI) {
		t.Fatalf("snapshot %v, want %v and %v", snap, wantA, wantI)
	}
	// Server-only columns: never referenced, so unreferenced_since = created_at; not ready.
	var unref, created time.Time
	var readyNull bool
	if err := e.pool.QueryRow(e.ctx, `SELECT unreferenced_since, created_at, ready_at IS NULL FROM attachment WHERE id = $1`, audio).
		Scan(&unref, &created, &readyNull); err != nil {
		t.Fatal(err)
	}
	if !unref.Equal(created) || !created.Equal(e.now) || !readyNull {
		t.Fatalf("unreferenced_since %v, created_at %v, ready_at null %v", unref, created, readyNull)
	}
	// A file without a waveform stores an empty one, not NULL.
	var waveLen int
	if err := e.pool.QueryRow(e.ctx, `SELECT length(waveform) FROM attachment WHERE id = $1`, image).Scan(&waveLen); err != nil || waveLen != 0 {
		t.Fatalf("image waveform length %d (%v)", waveLen, err)
	}
}

func TestAttachmentQuota(t *testing.T) {
	e := newAttEnv(t)
	first := uuid.Must(uuid.NewV7())
	e.ack(e.apply(attCreate(first, e.task, file(mb600)))[0])
	e.reject(e.apply(attCreate(uuid.Must(uuid.NewV7()), e.task, file(mb600)))[0], pb.RejectCode_REJECT_CODE_QUOTA_EXCEEDED)

	// A per-user override replaces the default.
	if _, err := e.pool.Exec(e.ctx, `UPDATE app_user SET storage_quota_bytes = $2 WHERE id = $1`, e.user, 2*gib); err != nil {
		t.Fatal(err)
	}
	e.ack(e.apply(attCreate(uuid.Must(uuid.NewV7()), e.task, file(mb600)))[0])
	e.reject(e.apply(attCreate(uuid.Must(uuid.NewV7()), e.task, file(mb600+1<<30)))[0], pb.RejectCode_REJECT_CODE_QUOTA_EXCEEDED)
	if _, err := e.pool.Exec(e.ctx, `UPDATE app_user SET storage_quota_bytes = NULL WHERE id = $1`, e.user); err != nil {
		t.Fatal(err)
	}

	// Usage (spec A6) on the push's clock: a never-referenced row stops counting a day after its
	// creation; a referenced one always counts.
	e.now = e.now.Add(24*time.Hour + time.Second)
	e.ack(e.apply(attCreate(uuid.Must(uuid.NewV7()), e.task, file(mb600)))[0])
	if _, err := e.pool.Exec(e.ctx, `UPDATE attachment SET referenced = true, unreferenced_since = NULL WHERE id = $1`, first); err != nil {
		t.Fatal(err)
	}
	e.now = e.now.Add(48 * time.Hour)
	e.reject(e.apply(attCreate(uuid.Must(uuid.NewV7()), e.task, file(mb600)))[0], pb.RejectCode_REJECT_CODE_QUOTA_EXCEEDED)
	e.ack(e.apply(attCreate(uuid.Must(uuid.NewV7()), e.task, file(uint64(gib-mb600))))[0])

	// Another user's attachments never count against this one.
	u2, ws2, task2 := e.newAccount()
	e.ack(e.applyAs(ws2, u2, attCreate(uuid.Must(uuid.NewV7()), task2, file(uint64(gib))))[0])

	// Above 5 GiB is INVALID whatever the quota.
	e.reject(e.apply(attCreate(uuid.Must(uuid.NewV7()), e.task, file(attachment.MaxSize+1)))[0], pb.RejectCode_REJECT_CODE_INVALID)
}

func TestAttachmentClientRules(t *testing.T) {
	e := newAttEnv(t)
	id := uuid.Must(uuid.NewV7())
	e.ack(e.apply(attCreate(id, e.task, file(10)))[0])

	// The owner task must be a task of this workspace.
	_, ws2, task2 := e.newAccount()
	e.reject(e.apply(attCreate(uuid.Must(uuid.NewV7()), task2, file(10)))[0], pb.RejectCode_REJECT_CODE_INVALID)
	e.reject(e.apply(attCreate(uuid.Must(uuid.NewV7()), uuid.New(), file(10)))[0], pb.RejectCode_REJECT_CODE_INVALID)

	// An id in use (here or in another workspace) is INVALID.
	e.reject(e.apply(attCreate(id, e.task, file(10)))[0], pb.RejectCode_REJECT_CODE_INVALID)
	u2 := uuid.Nil
	if err := e.pool.QueryRow(e.ctx, `SELECT owner_id FROM workspace WHERE id = $1`, ws2).Scan(&u2); err != nil {
		t.Fatal(err)
	}
	e.reject(e.applyAs(ws2, u2, attCreate(id, task2, file(10)))[0], pb.RejectCode_REJECT_CODE_INVALID)

	// A client never changes, trashes, restores or purges an attachment.
	upd := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindAttachment, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask:  &fieldmaskpb.FieldMask{Paths: []string{"upload_state"}},
		Patch: &pb.Mutation_Attachment{Attachment: &pb.Attachment{UploadState: pb.UploadState_UPLOAD_STATE_READY}}}
	rename := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindAttachment, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"name"}}, Patch: &pb.Mutation_Attachment{Attachment: &pb.Attachment{Name: "x"}}}
	batch := uuid.NewString()
	del := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindAttachment, Id: id.String(), Op: pb.Op_OP_DELETE, TrashBatchId: batch}
	restore := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindAttachment, Id: id.String(), Op: pb.Op_OP_RESTORE, TrashBatchId: batch}
	purge := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindAttachment, Id: id.String(), Op: pb.Op_OP_PURGE}
	ready := attCreate(uuid.Must(uuid.NewV7()), e.task, file(10))
	ready.Mask.Paths = append(ready.Mask.Paths, "upload_state")
	ready.GetAttachment().UploadState = pb.UploadState_UPLOAD_STATE_READY
	res := e.apply(upd, rename, del, restore, purge, ready)
	for _, r := range res {
		e.reject(r, pb.RejectCode_REJECT_CODE_INVALID)
	}
	if snap := e.snapshotAttachments(); len(snap) != 1 || snap[0].UploadState != pb.UploadState_UPLOAD_STATE_PENDING || snap[0].Name != "big.zip" {
		t.Fatalf("snapshot after rejected changes: %v", snap)
	}
}

// The server's own writes (WithSystem): an UPDATE may set the server fields and stamps ready_at
// when the upload becomes ready; a system PURGE is accepted.
func TestAttachmentSystemValidate(t *testing.T) {
	e := newAttEnv(t)
	id := uuid.Must(uuid.NewV7())
	e.ack(e.apply(attCreate(id, e.task, &pb.Attachment{Kind: pb.AttachmentKind_ATTACHMENT_KIND_IMAGE, Name: "s.png", Mime: "image/png", SizeBytes: 100}))[0])
	tx, err := e.pool.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(e.ctx) }()
	c := entity.AttachmentCodec{DefaultQuota: gib}
	prev, ok, err := c.Load(e.ctx, tx, e.ws, id)
	if err != nil || !ok {
		t.Fatalf("load: %v %v", ok, err)
	}
	if _, ok, _ := c.Load(e.ctx, tx, uuid.New(), id); ok {
		t.Fatal("a row of another workspace must be not found")
	}
	next, err := c.Merge(prev, &pb.Attachment{UploadState: pb.UploadState_UPLOAD_STATE_READY, PreviewMime: "image/webp", PreviewBytes: 50,
		Width: 800, Height: 600}, []string{"upload_state", "preview_mime", "preview_bytes", "width", "height"}, e.ws, id)
	if err != nil {
		t.Fatal(err)
	}
	later := e.now.Add(time.Minute)
	if _, err := c.Validate(e.ctx, tx, e.ws, prev, next, planner.OpUpdate, later); err == nil {
		t.Fatal("a client UPDATE must be refused")
	}
	out, err := c.Validate(entity.WithSystem(e.ctx), tx, e.ws, prev, next, planner.OpUpdate, later)
	if err != nil {
		t.Fatal(err)
	}
	row := out.(entity.AttachmentRow)
	if !row.Ready || row.ReadyAt == nil || !row.ReadyAt.Equal(later) || !row.UpdatedAt.Equal(later) || !row.CreatedAt.Equal(e.now) ||
		row.UnreferencedSince == nil || !row.UnreferencedSince.Equal(e.now) {
		t.Fatalf("system update row: %+v", row)
	}
	if err := c.Write(e.ctx, tx, out, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	got, _, err := c.Load(e.ctx, tx, e.ws, id)
	if err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(entity.ToPBAttachment(got.(entity.AttachmentRow)), entity.ToPBAttachment(row)) || got.(entity.AttachmentRow).ReadyAt == nil {
		t.Fatalf("stored %+v, want %+v", got, row)
	}
	if _, err := c.Validate(entity.WithSystem(e.ctx), tx, e.ws, got, got, planner.OpPurge, later); err != nil {
		t.Fatalf("system purge: %v", err)
	}
	if err := c.Write(entity.WithNow(e.ctx, later), tx, got, planner.OpPurge, true); err != nil {
		t.Fatal(err)
	}
	if _, ok, err := c.Load(e.ctx, tx, e.ws, id); err != nil || ok {
		t.Fatalf("after purge: %v %v", ok, err)
	}
}

// The quota by plan (billing spec §5.3, ruling R4): the default during the trial or without an entitlement row, the
// paid quota with Pro, the year pass (ADR 0088), Lifetime or Unlimited, the per-user override above both. Storage and a CREATE's check agree.
func TestStorageQuotaByPlan(t *testing.T) {
	e := newAttEnv(t)
	quota := entity.Quota{Default: gib, Paid: 3 * gib}
	e.eng = engine.New(e.pool, entity.Default(entity.Options{StorageQuotaDefault: quota.Default, StorageQuotaPaid: quota.Paid}), nil,
		func() time.Time { return e.now })
	later := e.now.Add(14 * 24 * time.Hour)
	setPlan := func(plan string, until *time.Time) {
		t.Helper()
		if _, err := e.pool.Exec(e.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan, access_until) VALUES ($1, $2, $1, $3, $4)
			ON CONFLICT (id) DO UPDATE SET plan = EXCLUDED.plan, access_until = EXCLUDED.access_until`, e.user, e.ws, plan, until); err != nil {
			t.Fatal(err)
		}
	}
	wantQuota := func(name string, want int64) {
		t.Helper()
		_, got, err := entity.Storage(e.ctx, q.New(e.pool), e.user, quota, e.now)
		if err != nil || got != want {
			t.Fatalf("%s: quota = %d (%v), want %d", name, got, err, want)
		}
	}

	wantQuota("no entitlement row", gib)
	setPlan("trial", &later)
	wantQuota("trial", gib)
	e.reject(e.apply(attCreate(uuid.Must(uuid.NewV7()), e.task, file(uint64(2*gib))))[0], pb.RejectCode_REJECT_CODE_QUOTA_EXCEEDED)
	for _, plan := range []string{"pro_monthly", "pro_yearly", "year_pass"} {
		setPlan(plan, &later)
		wantQuota(plan, 3*gib)
	}
	for _, plan := range []string{"lifetime", "unlimited"} {
		setPlan(plan, nil)
		wantQuota(plan, 3*gib)
	}
	e.ack(e.apply(attCreate(uuid.Must(uuid.NewV7()), e.task, file(uint64(2*gib))))[0])

	// The override wins over both.
	if _, err := e.pool.Exec(e.ctx, `UPDATE app_user SET storage_quota_bytes = $2 WHERE id = $1`, e.user, 5*gib); err != nil {
		t.Fatal(err)
	}
	wantQuota("override with lifetime", 5*gib)
	setPlan("trial", &later)
	wantQuota("override with trial", 5*gib)
	e.ack(e.apply(attCreate(uuid.Must(uuid.NewV7()), e.task, file(uint64(2*gib))))[0])
}

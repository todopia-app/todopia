package entity_test

import (
	"context"
	"math"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner/attachment"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

var attachmentCreateMask = []string{"task_id", "kind", "name", "mime", "size_bytes", "duration_ms", "waveform"}

func TestAttachmentMergeCreate(t *testing.T) {
	c := entity.AttachmentCodec{DefaultQuota: 1 << 30}
	ws, id, task := uuid.New(), uuid.New(), uuid.New()
	wave := make([]byte, attachment.WaveformLen)
	wave[3] = 200
	patch := &pb.Attachment{
		Id: uuid.NewString(), WorkspaceId: uuid.NewString(), TaskId: task.String(), Kind: pb.AttachmentKind_ATTACHMENT_KIND_AUDIO,
		Name: "Voice note · 0:42", Mime: "audio/webm;codecs=opus", SizeBytes: 12345, DurationMs: 42_000, Waveform: wave,
		PreviewMime: "image/webp", Width: 5, // unmasked: ignored
	}
	got, err := c.Merge(nil, patch, attachmentCreateMask, ws, id)
	if err != nil {
		t.Fatal(err)
	}
	want := attachment.Attachment{ID: id, WorkspaceID: ws, TaskID: task, Kind: attachment.KindAudio, Name: "Voice note · 0:42",
		Mime: "audio/webm;codecs=opus", SizeBytes: 12345, DurationMs: 42_000, Waveform: wave}
	if g := got.(entity.AttachmentRow).Attachment; !reflect.DeepEqual(g, want) {
		t.Fatalf("create: got %+v want %+v", g, want)
	}

	// Server fields merge (the planner decides who may set them); upload_state maps to Ready.
	got, err = c.Merge(nil, &pb.Attachment{UploadState: pb.UploadState_UPLOAD_STATE_READY, PreviewMime: "image/png", PreviewBytes: 7,
		Width: 3, Height: 4, Referenced: true}, []string{"upload_state", "preview_mime", "preview_bytes", "width", "height", "referenced"}, ws, id)
	if err != nil {
		t.Fatal(err)
	}
	if g := got.(entity.AttachmentRow).Attachment; !g.Ready || g.PreviewMime != "image/png" || g.PreviewBytes != 7 || g.Width != 3 || g.Height != 4 || !g.Referenced {
		t.Fatalf("server fields: %+v", g)
	}
}

func TestAttachmentMergeRejects(t *testing.T) {
	c := entity.AttachmentCodec{}
	ws, id := uuid.New(), uuid.New()
	cur := entity.AttachmentRow{Attachment: attachment.Attachment{ID: id, WorkspaceID: ws, TaskID: uuid.New(), Kind: attachment.KindFile,
		Name: "a", Mime: "a/b", SizeBytes: 1}}
	patch := &pb.Attachment{Name: "b", Kind: pb.AttachmentKind_ATTACHMENT_KIND_FILE, TaskId: uuid.NewString()}
	for _, p := range []string{"id", "workspace_id", "created_at", "updated_at", "deleted_at", "trash_batch_id", "unreferenced_since", "ready_at", "nope"} {
		_, err := c.Merge(nil, patch, []string{p}, ws, id)
		wantInvalid(t, err, p)
	}
	// Client fields are create-only.
	for _, p := range attachmentCreateMask {
		_, err := c.Merge(cur, patch, []string{p}, ws, id)
		wantInvalid(t, err, p)
	}
	for name, m := range map[string]*pb.Attachment{
		"kind":          {Kind: pb.AttachmentKind_ATTACHMENT_KIND_UNSPECIFIED},
		"kind ":         {Kind: pb.AttachmentKind(9)},
		"upload_state":  {UploadState: pb.UploadState_UPLOAD_STATE_UNSPECIFIED},
		"task_id":       {TaskId: "zzz"},
		"size_bytes":    {SizeBytes: math.MaxUint64},
		"preview_bytes": {PreviewBytes: math.MaxInt64 + 1},
	} {
		path := name
		if path == "kind " {
			path = "kind"
		}
		_, err := c.Merge(nil, m, []string{path}, ws, id)
		wantInvalid(t, err, path)
	}
	_, err := c.Merge(nil, &pb.Tag{}, []string{"name"}, ws, id)
	wantInvalid(t, err, "")

	// Never trashed, never restored.
	now := time.Now()
	_, err = c.SetTrash(cur, &now, &id, now)
	wantInvalid(t, err, "")
	if _, rej, err := c.Restore(context.Background(), nil, ws, id, id, now); err != nil || rej == nil {
		t.Fatalf("restore: %v %v", rej, err)
	}
}

func TestAttachmentToPB(t *testing.T) {
	created := time.Date(2026, 11, 18, 10, 0, 0, 0, time.UTC)
	a := attachment.Attachment{ID: uuid.New(), WorkspaceID: uuid.New(), TaskID: uuid.New(), Kind: attachment.KindImage, Name: "s.png",
		Mime: "image/png", SizeBytes: 99, PreviewMime: "image/webp", PreviewBytes: 9, Width: 10, Height: 20, Ready: true, Referenced: true}
	got := entity.ToPBAttachment(entity.AttachmentRow{Attachment: a, CreatedAt: created, UpdatedAt: created.Add(time.Hour)})
	want := &pb.Attachment{Id: a.ID.String(), WorkspaceId: a.WorkspaceID.String(), TaskId: a.TaskID.String(),
		Kind: pb.AttachmentKind_ATTACHMENT_KIND_IMAGE, Name: "s.png", Mime: "image/png", SizeBytes: 99, PreviewMime: "image/webp",
		PreviewBytes: 9, Width: 10, Height: 20, UploadState: pb.UploadState_UPLOAD_STATE_READY, Referenced: true}
	want.CreatedAt, want.UpdatedAt = got.CreatedAt, got.UpdatedAt
	if !proto.Equal(got, want) || got.CreatedAt.AsTime() != created || got.UpdatedAt.AsTime() != created.Add(time.Hour) {
		t.Fatalf("ToPBAttachment = %v, want %v", got, want)
	}
	a.Ready = false
	if s := entity.ToPBAttachment(entity.AttachmentRow{Attachment: a}).UploadState; s != pb.UploadState_UPLOAD_STATE_PENDING {
		t.Fatalf("pending: %v", s)
	}
}

func TestRegistryHasAttachment(t *testing.T) {
	r := entity.Default(entity.Options{StorageQuotaDefault: 1})
	if e, ok := r.Get(pb.EntityKind_ENTITY_KIND_ATTACHMENT); !ok || e.Kind() != pb.EntityKind_ENTITY_KIND_ATTACHMENT {
		t.Fatalf("attachment codec: %v %v", e, ok)
	}
}

func TestSystemContext(t *testing.T) {
	ctx := context.Background()
	if entity.IsSystem(ctx) {
		t.Fatal("a plain context is not the system")
	}
	if !entity.IsSystem(entity.WithSystem(ctx)) {
		t.Fatal("WithSystem")
	}
}

// The GC's re-check under the workspace lock (final review, T5): unreferenced since before the cutoff,
// or pending and created before it.
func TestAttachmentCollectable(t *testing.T) {
	cut := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	before, after := cut.Add(-time.Second), cut.Add(time.Second)
	row := func(ready bool, created time.Time, unref *time.Time) entity.AttachmentRow {
		r := entity.AttachmentRow{CreatedAt: created, UnreferencedSince: unref}
		r.Ready, r.Referenced = ready, unref == nil
		return r
	}
	cases := []struct {
		name string
		row  entity.AttachmentRow
		want bool
	}{
		{"unreferenced before the cutoff", row(true, before, &before), true},
		{"unreferenced after the cutoff", row(true, before, &after), false},
		{"referenced again", row(true, before, nil), false},
		{"pending, created before the cutoff, referenced", row(false, before, nil), true},
		{"pending, created after the cutoff", row(false, after, &after), false},
		{"completed, referenced", row(true, before, nil), false},
	}
	for _, c := range cases {
		if got := entity.Collectable(c.row, cut); got != c.want {
			t.Errorf("%s: collectable = %v, want %v", c.name, got, c.want)
		}
	}
}

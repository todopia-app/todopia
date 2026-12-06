package attachments

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/planner/attachment"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

const (
	// PutTTL is how long a presigned PUT stays valid (A12); api/attachmentapi signs with it.
	PutTTL = time.Hour
	// orphanPass is when the pass of a missing attachment's prefix runs (A10: the late-PUT window).
	orphanPass = 2 * time.Hour
)

// ErrNotFound means the attachment does not exist in any workspace the user is a member of.
var ErrNotFound = errors.New("attachments: not found")

// Uploads answers the attachment HTTP routes (M5d spec §5.8, A10–A12, A38): it finds a user's
// attachment, makes an upload ready through Engine.ApplySystem, queues the prefix of an id that
// does not exist, and reports a user's usage and quota.
type Uploads struct {
	pool  *pgxpool.Pool
	eng   *engine.Engine
	quota entity.Quota
	now   func() time.Time
}

// NewUploads is an Uploads on pool and eng; quota is TP_STORAGE_QUOTA_BYTES and
// TP_STORAGE_QUOTA_PAID_BYTES (billing spec §5.3).
func NewUploads(pool *pgxpool.Pool, eng *engine.Engine, quota entity.Quota, now func() time.Time) *Uploads {
	return &Uploads{pool: pool, eng: eng, quota: quota, now: now}
}

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

// Find returns the attachment id when it is in a workspace user is a member of, else ErrNotFound
// (a missing id and another user's are indistinguishable).
func (u *Uploads) Find(ctx context.Context, user, id uuid.UUID) (attachment.Attachment, error) {
	r, err := q.New(u.pool).GetMemberAttachment(ctx, q.GetMemberAttachmentParams{UserID: pgUUID(user), ID: pgUUID(id)})
	if errors.Is(err, pgx.ErrNoRows) {
		return attachment.Attachment{}, ErrNotFound
	}
	if err != nil {
		return attachment.Attachment{}, fmt.Errorf("find attachment: %w", err)
	}
	row, err := entity.AttachmentFromDB(r)
	if err != nil {
		return attachment.Attachment{}, err
	}
	return row.Attachment, nil
}

// EnqueueMissing queues the prefix ws/<user's personal workspace>/<id>/ for one deletion pass two
// hours from now (A10: a presign or complete for an attachment that no longer exists), unless a pass
// of that prefix is already queued an hour or more from now (it catches every upload of a URL
// presigned before now). Only the user's own workspace is ever named, so a foreign id deletes
// nothing of anyone else's.
func (u *Uploads) EnqueueMissing(ctx context.Context, user, id uuid.UUID) error {
	qs := q.New(u.pool)
	ws, err := qs.GetPersonalWorkspaceForUser(ctx, pgUUID(user))
	if err != nil {
		return fmt.Errorf("personal workspace: %w", err)
	}
	now := u.now().UTC()
	_, _, prefix := attachment.Keys(uuid.UUID(ws.ID.Bytes), id)
	err = qs.EnqueueBlobDeletionOnce(ctx, q.EnqueueBlobDeletionOnceParams{
		Prefix:      prefix,
		NotBefore:   pgtype.Timestamptz{Time: now.Add(orphanPass), Valid: true},
		CoveredFrom: pgtype.Timestamptz{Time: now.Add(PutTTL), Valid: true},
	})
	if err != nil {
		return fmt.Errorf("enqueue missing attachment prefix: %w", err)
	}
	return nil
}

// Completion is what an upload's completion writes (A11): the preview's mime (empty = none; the
// original's own mime with PreviewBytes 0 = the original is its own preview, A14), its size and the
// image's dimensions (both 0 = unknown or not an image).
type Completion struct {
	PreviewMime   string
	PreviewBytes  int64
	Width, Height uint32
}

// Complete makes a ready by one system UPDATE (upload_state, the preview fields, the dimensions)
// through Engine.ApplySystem, so every client sees the change. A domain rejection (a preview or
// dimensions the planner refuses) is returned as the *planner.Error; a workspace deleted meanwhile
// as engine.ErrWorkspaceNotFound.
func (u *Uploads) Complete(ctx context.Context, a attachment.Attachment, c Completion) error {
	return u.eng.ApplySystem(ctx, a.WorkspaceID, []*pb.Mutation{{
		Entity: pb.EntityKind_ENTITY_KIND_ATTACHMENT, Id: a.ID.String(), Op: pb.Op_OP_UPDATE,
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"upload_state", "preview_mime", "preview_bytes", "width", "height"}},
		Patch: &pb.Mutation_Attachment{Attachment: &pb.Attachment{
			UploadState: pb.UploadState_UPLOAD_STATE_READY, PreviewMime: c.PreviewMime, PreviewBytes: uint64(max(c.PreviewBytes, 0)),
			Width: c.Width, Height: c.Height,
		}},
	}})
}

// Usage is user's attachment usage now and quota (entity.Storage, spec A6, A38).
func (u *Uploads) Usage(ctx context.Context, user uuid.UUID) (used, quota int64, err error) {
	return entity.Storage(ctx, q.New(u.pool), user, u.quota, u.now())
}

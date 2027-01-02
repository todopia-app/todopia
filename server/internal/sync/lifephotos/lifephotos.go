package lifephotos

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/sync/entity"
)

// MaxSize is the largest photo in bytes (5 MB), mirrored by the migration's CHECK constraint.
const MaxSize = 5 << 20

// MaxBook is the largest file of a book in bytes (200 MB), mirrored there too.
const MaxBook = 200 << 20

// bookMimes are the formats of a book's file (ADR 0114), mirrored by the migration. A zipped FB2 is an FB2.
var bookMimes = map[string]bool{"application/pdf": true, "application/epub+zip": true, "application/x-fictionbook+xml": true, "text/plain": true}

// IsBook reports whether mime is a book's file's, and not a picture's.
func IsBook(mime string) bool { return bookMimes[mime] }

// gracePeriod is how long a photo no record mentions is kept, the same as an unreferenced attachment.
const gracePeriod = 30 * 24 * time.Hour

var (
	// ErrNotFound means the photo is in no workspace of the user's: missing, or another user's.
	ErrNotFound = errors.New("lifephotos: not found")
	// ErrQuota means the photo does not fit the user's storage quota.
	ErrQuota = errors.New("lifephotos: over the storage quota")
)

// Photo is one stored picture, or the file of a book.
type Photo struct {
	ID, WorkspaceID uuid.UUID
	Mime            string // the type its bytes have
	Size            int64
}

// Key is the object key of a photo. It lies under the workspace's prefix, which an account's deletion removes whole.
func Key(ws, id uuid.UUID) string { return prefix(ws, id) + "o" }

// prefix is the unit of deletion; DeleteUnusedLifePhotos builds the same one in SQL.
func prefix(ws, id uuid.UUID) string { return "ws/" + ws.String() + "/life/" + id.String() + "/" }

// Photos answers the photo routes of api/lifeapi.
type Photos struct {
	pool  *pgxpool.Pool
	quota entity.Quota
	now   func() time.Time
}

// New is a Photos on pool; quota is the attachments' (one storage quota for both).
func New(pool *pgxpool.Pool, quota entity.Quota, now func() time.Time) *Photos {
	return &Photos{pool: pool, quota: quota, now: now}
}

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func pgTS(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t.UTC(), Valid: true} }

// Workspace is the workspace user's photos go to: their personal one.
func (p *Photos) Workspace(ctx context.Context, user uuid.UUID) (uuid.UUID, error) {
	ws, err := q.New(p.pool).GetPersonalWorkspaceForUser(ctx, pgUUID(user))
	if err != nil {
		return uuid.Nil, fmt.Errorf("personal workspace: %w", err)
	}
	return uuid.UUID(ws.ID.Bytes), nil
}

// Find returns the photo id when it is in a workspace user is a member of, else ErrNotFound.
func (p *Photos) Find(ctx context.Context, user, id uuid.UUID) (Photo, error) {
	r, err := q.New(p.pool).GetMemberLifePhoto(ctx, q.GetMemberLifePhotoParams{UserID: pgUUID(user), ID: pgUUID(id)})
	if errors.Is(err, pgx.ErrNoRows) {
		return Photo{}, ErrNotFound
	}
	if err != nil {
		return Photo{}, fmt.Errorf("find life photo: %w", err)
	}
	return Photo{ID: uuid.UUID(r.ID.Bytes), WorkspaceID: uuid.UUID(r.WorkspaceID.Bytes), Mime: r.Mime, Size: r.SizeBytes}, nil
}

// Keep reports whether ws has the photo id, and restarts its unused time: an upload of it again means that a record
// mentioning it is on its way.
func (p *Photos) Keep(ctx context.Context, ws, id uuid.UUID) (bool, error) {
	n, err := q.New(p.pool).KeepLifePhoto(ctx, q.KeepLifePhotoParams{ID: pgUUID(id), WorkspaceID: pgUUID(ws)})
	if err != nil {
		return false, fmt.Errorf("keep life photo: %w", err)
	}
	return n > 0, nil
}

// Reserve writes ph's row before its object is stored, so that no object is ever without a row: an upload that fails
// after it leaves a row a retry fills, or GC takes. user owns ph's workspace. ErrQuota when it does not fit, ErrNotFound
// when the id is another workspace's or of the other kind (a picture, a book). The workspace is locked, as by a push, so two uploads cannot both take the last
// free bytes, and an account's deletion does not interleave.
func (p *Photos) Reserve(ctx context.Context, user uuid.UUID, ph Photo) error {
	return pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		qs := q.New(tx)
		if _, err := qs.LockWorkspace(ctx, pgUUID(ph.WorkspaceID)); err != nil {
			return fmt.Errorf("lock workspace: %w", err)
		}
		now := p.now()
		n, err := qs.UpsertLifePhoto(ctx, q.UpsertLifePhotoParams{ID: pgUUID(ph.ID), WorkspaceID: pgUUID(ph.WorkspaceID),
			Mime: ph.Mime, SizeBytes: ph.Size, CreatedAt: pgTS(now)})
		if err != nil {
			return fmt.Errorf("write life photo: %w", err)
		}
		if n == 0 {
			return ErrNotFound
		}
		used, limit, err := entity.Storage(ctx, qs, user, p.quota, now) // ph included
		if err != nil {
			return err
		}
		if used > limit {
			return ErrQuota
		}
		if err := qs.CancelBlobDeletion(ctx, prefix(ph.WorkspaceID, ph.ID)); err != nil {
			return fmt.Errorf("cancel the photo's deletion: %w", err)
		}
		return nil
	})
}

// GC is the daily check: it dates every photo that no record of its workspace mentions any more, clears the date of one
// mentioned again, and deletes the photos unused for longer than the grace period, their objects through the deletion
// outbox (sync/attachments' Loop). A workspace without access at now loses nothing. It returns how many were deleted.
func GC(ctx context.Context, pool *pgxpool.Pool, now time.Time) (deleted int64, err error) {
	err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		qs := q.New(tx)
		if _, err := qs.MarkLifePhotos(ctx, pgTS(now)); err != nil {
			return fmt.Errorf("mark unused life photos: %w", err)
		}
		if deleted, err = qs.DeleteUnusedLifePhotos(ctx, q.DeleteUnusedLifePhotosParams{Cutoff: pgTS(now.Add(-gracePeriod)), Now: pgTS(now)}); err != nil {
			return fmt.Errorf("delete unused life photos: %w", err)
		}
		if deleted == 0 {
			return nil
		}
		if err := qs.NotifyBlobDeletion(ctx); err != nil { // delivered on commit
			return fmt.Errorf("notify blob deletion: %w", err)
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return deleted, nil
}

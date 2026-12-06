package attachments

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/planner"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

const (
	// gracePeriod is how long an attachment may stay unreferenced, or pending, before the GC purges it
	// (A7), the same as the trash.
	gracePeriod = 30 * 24 * time.Hour
	// gcBatch is how many candidates one select reads (a keyset page).
	gcBatch = 500
)

// GC purges, through the sync engine, every attachment that has been unreferenced for longer than the
// grace period and every one still pending that long after its creation, as of now (A7). Each purge is
// a system PURGE of its own change and transaction, so clients and later pulls see it, and enqueues its
// prefix in the outbox (the Loop deletes the objects). The candidates are read in keyset pages of 500;
// each purge re-checks its row under the workspace lock (entity.WithCollectBefore), so a row
// re-referenced or completed since the select is kept, and a row gone meanwhile (purged with its task)
// is skipped, neither an error. Any other failure is skipped too and the rest go on. A workspace without
// access at now (billing spec §5.3) is not selected: nothing is deleted while its owner cannot write. It
// returns how many rows were purged and the joined errors.
func GC(ctx context.Context, eng *engine.Engine, pool *pgxpool.Pool, now time.Time) (purged int, err error) {
	return gc(ctx, eng, pool, now, gcBatch, nil)
}

// gc is GC with the page size and a hook called with each page before its purges (the tests' window
// between the select and the purges).
func gc(ctx context.Context, eng *engine.Engine, pool *pgxpool.Pool, now time.Time, batch int32, selected func([]q.AttachmentsToCollectRow)) (purged int, err error) {
	cutoff := now.Add(-gracePeriod)
	sys := entity.WithCollectBefore(ctx, cutoff)
	var errs []error
	after := q.AttachmentsToCollectRow{WorkspaceID: pgtype.UUID{Valid: true}, ID: pgtype.UUID{Valid: true}}
	for {
		rows, err := q.New(pool).AttachmentsToCollect(ctx, q.AttachmentsToCollectParams{
			Cutoff: pgtype.Timestamptz{Time: cutoff, Valid: true}, Now: pgtype.Timestamptz{Time: now, Valid: true}, AfterWorkspace: after.WorkspaceID, AfterID: after.ID, Batch: batch,
		})
		if err != nil {
			return purged, errors.Join(append(errs, fmt.Errorf("select attachments to collect: %w", err))...)
		}
		if selected != nil {
			selected(rows)
		}
		for _, r := range rows {
			if ctx.Err() != nil {
				return purged, errors.Join(append(errs, ctx.Err())...)
			}
			ws, id := uuid.UUID(r.WorkspaceID.Bytes), uuid.UUID(r.ID.Bytes)
			err := eng.ApplySystem(sys, ws, []*pb.Mutation{{Entity: pb.EntityKind_ENTITY_KIND_ATTACHMENT, Id: id.String(), Op: pb.Op_OP_PURGE}})
			var pe *planner.Error
			switch {
			case err == nil:
				purged++
			case errors.As(err, &pe) && pe.Code == planner.CodeNotFound:
				// gone, or no longer collectable: nothing to do
			default:
				errs = append(errs, fmt.Errorf("workspace %s: purge attachment %s: %w", ws, id, err))
			}
		}
		if len(rows) < int(batch) {
			return purged, errors.Join(errs...)
		}
		after = rows[len(rows)-1]
	}
}

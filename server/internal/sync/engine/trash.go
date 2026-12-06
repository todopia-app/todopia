package engine

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

// PurgeStats is what one PurgeExpiredTrash run did: the workspaces it purged
// something in, the batches it purged and the rows (one change each) it deleted.
type PurgeStats struct{ Workspaces, Batches, Rows int }

// PurgeExpiredTrash purges every trash batch with a row trashed before cutoff
// (ADR 0016, the 30-day purge): per workspace one transaction under the
// workspace lock, oldest batch first, each batch as a batch PURGE with a fresh
// client_mut_id, emitting one PURGE change per row. A batch already gone (purged
// with its container earlier in the run) is skipped, and so is one whose root is
// ambiguous (logged; PurgeSet would refuse it). Changes are published after each
// workspace's commit. A workspace that fails is rolled back, logged and skipped:
// the run goes on with the others and returns the errors joined, and the stats
// count what was committed. A workspace without access on the engine's clock
// (billing spec §5.3) is skipped: nothing is purged while its owner cannot
// restore.
func (e *Engine) PurgeExpiredTrash(ctx context.Context, cutoff time.Time) (PurgeStats, error) {
	expired, err := q.New(e.pool).ExpiredTrashBatches(ctx, q.ExpiredTrashBatchesParams{
		Cutoff: pgtype.Timestamptz{Time: cutoff, Valid: true}, Now: pgtype.Timestamptz{Time: e.now(), Valid: true},
	})
	if err != nil {
		return PurgeStats{}, fmt.Errorf("expired trash batches: %w", err)
	}
	var (
		stats PurgeStats
		errs  []error
	)
	for start := 0; start < len(expired); {
		end := start
		for end < len(expired) && expired[end].WorkspaceID == expired[start].WorkspaceID {
			end++
		}
		ws := uuid.UUID(expired[start].WorkspaceID.Bytes)
		batches := make([]uuid.UUID, 0, end-start)
		for _, r := range expired[start:end] {
			batches = append(batches, uuid.UUID(r.TrashBatchID.Bytes))
		}
		start = end

		n, rows, err := e.purgeBatches(ctx, ws, batches)
		if err != nil {
			// One workspace's failure (corrupt data, a lost connection) must not keep the
			// others' trash from being purged: log it, go on, report it at the end.
			e.log.ErrorContext(ctx, "trash purge of a workspace failed", "workspace", ws, "error", err)
			errs = append(errs, fmt.Errorf("purge trash of workspace %s: %w", ws, err))
			continue
		}
		if n > 0 {
			stats.Workspaces++
			stats.Batches += n
			stats.Rows += rows
		}
	}
	return stats, errors.Join(errs...)
}

// purgeBatches purges the batches of one workspace in one transaction and
// returns how many it purged and how many rows that deleted.
func (e *Engine) purgeBatches(ctx context.Context, ws uuid.UUID, batches []uuid.UUID) (int, int, error) {
	var purged, rowsTotal int
	_, err := e.serverTx(ctx, ws, publishChanges, func(ctx context.Context, p *push) error {
		for _, batch := range batches {
			roots, err := entity.BatchRoots(ctx, p.tx, ws, batch)
			if err != nil {
				return err
			}
			if len(roots) == 0 {
				continue // purged with its container earlier in this run
			}
			if len(roots) > 1 {
				e.log.ErrorContext(ctx, "trash batch with more than one root, skipped", "workspace", ws, "trash_batch", batch, "roots", len(roots))
				continue
			}
			outs, pe, err := entity.PurgeSet(ctx, p.tx, ws, roots[0].Kind, roots[0].ID, batch)
			if err != nil {
				return err
			}
			if pe != nil {
				e.log.ErrorContext(ctx, "trash batch not purgeable, skipped", "workspace", ws, "trash_batch", batch, "reason", pe.Message)
				continue
			}
			cmid, err := uuid.NewV7()
			if err != nil {
				return fmt.Errorf("client_mut_id: %w", err)
			}
			if _, err := p.emitRows(ctx, cascadeRows(outs), cmid, emitOpts{}); err != nil {
				return err
			}
			purged++
			rowsTotal += len(outs)
		}
		return nil
	})
	if errors.Is(err, ErrWorkspaceNotFound) {
		return 0, 0, nil // the workspace was deleted since the listing
	}
	if err != nil {
		return 0, 0, err
	}
	return purged, rowsTotal, nil
}

// ApplySystem applies the server's own mutations to a workspace (ADR 0022, A11: an upload's
// completion, the attachment GC's purges) through the push path: the workspace mutex and row lock,
// one transaction, the system actor in the context (entity.WithSystem: only it may write server
// fields), one minted UUIDv7 client_mut_id per mutation (the caller's is ignored and its messages
// are not modified), the OnApply hooks and the publish after commit. Nothing is recorded in
// applied_mutation (a server mutation is never resent). A domain rejection of any mutation rolls
// the whole call back and is returned as the *planner.Error (errors.As; wrapped with the
// mutation's op, entity kind and id); an unknown workspace is
// ErrWorkspaceNotFound.
func (e *Engine) ApplySystem(ctx context.Context, ws uuid.UUID, muts []*pb.Mutation) error {
	if len(muts) == 0 {
		return nil
	}
	_, err := e.serverTx(entity.WithSystem(ctx), ws, publishChanges, systemMutations(muts))
	return err
}

// ApplySystemReset is ApplySystem for the server's bulk writes (an import and its undo, ADR 0037):
// the same transaction, which also sets the workspace's reset_floor to its last change, and after
// the commit Publisher.Reset instead of Publish, so live subscribers re-bootstrap (and a device
// offline meanwhile does on its next Pull) instead of receiving the changes. It returns the
// workspace's last_sync_id after the call. With no mutations it writes nothing, resets no one and
// returns the current last_sync_id.
func (e *Engine) ApplySystemReset(ctx context.Context, ws uuid.UUID, muts []*pb.Mutation) (lastSyncID uint64, err error) {
	return e.ApplySystemResetFn(ctx, ws, func(context.Context, *q.Queries) ([]*pb.Mutation, error) { return muts, nil })
}

// ApplySystemResetFn is ApplySystemReset whose mutations build computes inside the transaction,
// after the workspace mutex and row lock are taken, with the transaction's queries (ADR 0037: an
// undo plans against exactly the rows it deletes, no push committing in between). build may also
// write server-only rows through qs; they commit with the mutations. An error from build, or a
// domain rejection of its mutations, rolls everything back and is returned (no floor, no reset);
// zero mutations write no change, set no floor and reset no one.
func (e *Engine) ApplySystemResetFn(ctx context.Context, ws uuid.UUID, build func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error)) (lastSyncID uint64, err error) {
	return e.serverTx(entity.WithSystem(ctx), ws, resetSubscribers, func(ctx context.Context, p *push) error {
		muts, err := build(ctx, p.qs)
		if err != nil {
			return err
		}
		return systemMutations(muts)(ctx, p)
	})
}

// SystemTx is the server's own writes to one workspace inside one apply transaction
// (ApplySystemFn): system mutations, and the writing block's side rows in between them.
type SystemTx struct{ p *push }

// Apply executes muts as the system actor, in order, as ApplySystem does; the first domain rejection
// is returned (wrapped, *planner.Error through errors.As) and the caller's fn should return it, so
// the whole transaction rolls back.
func (t *SystemTx) Apply(ctx context.Context, muts []*pb.Mutation) error {
	return systemMutations(muts)(ctx, t.p)
}

// Queries are the transaction's queries, for the caller's own server-only rows (ADR 0045: the
// calendars block's side tables), which commit with the mutations.
func (t *SystemTx) Queries() *q.Queries { return t.p.qs }

// ApplySystemFn is ApplySystem whose writes fn makes inside the transaction, after the workspace
// mutex and row lock, interleaving system mutations (SystemTx.Apply) with the caller's server-only
// rows (SystemTx.Queries), so a side row can follow the synced row it references (ADR 0045). The
// changes are published after the commit, as a push's are (no reset). An error from fn rolls
// everything back and is returned.
func (e *Engine) ApplySystemFn(ctx context.Context, ws uuid.UUID, fn func(ctx context.Context, tx *SystemTx) error) error {
	_, err := e.serverTx(entity.WithSystem(ctx), ws, publishChanges, func(ctx context.Context, p *push) error {
		return fn(ctx, &SystemTx{p: p})
	})
	return err
}

// systemMutations executes muts in order, each with a minted UUIDv7 client_mut_id; the first
// domain rejection rolls the transaction back and is returned as the *planner.Error (errors.As)
// wrapped with the mutation's op, entity kind and id: ids only, never content, so a caller may log
// it (an import's rejected row, spec 2026-11-22-ticktick-import §5.4).
func systemMutations(muts []*pb.Mutation) func(ctx context.Context, p *push) error {
	return func(ctx context.Context, p *push) error {
		for _, m := range muts {
			cmid, err := uuid.NewV7()
			if err != nil {
				return fmt.Errorf("client_mut_id: %w", err)
			}
			_, pe, err := p.execute(ctx, m, cmid)
			if err != nil {
				return err
			}
			if pe != nil {
				return fmt.Errorf("%s of %s %s refused: %w", m.GetOp(), m.GetEntity(), m.GetId(), pe)
			}
		}
		return nil
	}
}

// afterCommit is what serverTx tells the subscribers once its transaction committed.
type afterCommit int

const (
	// publishChanges publishes the changes, as a push does.
	publishChanges afterCommit = iota
	// resetSubscribers sets the reset floor in the transaction and resets the subscribers
	// instead of publishing (ApplySystemReset).
	resetSubscribers
)

// serverTx runs fn, the server's own writes to ws, the way Apply runs a push: under the workspace
// mutex (held through the publish, so the publish order is the commit order) and in one
// transaction holding the workspace row lock, with the push's clock in the context; then it stores
// last_sync_id (and with resetSubscribers the reset floor, both only when fn wrote a change), runs
// the OnApply hooks and, after commit, publishes the changes or resets the subscribers. It returns
// the workspace's last_sync_id after fn. A workspace that no longer exists is ErrWorkspaceNotFound.
func (e *Engine) serverTx(ctx context.Context, ws uuid.UUID, after afterCommit, fn func(ctx context.Context, p *push) error) (uint64, error) {
	mu := e.wsLock(ws)
	mu.Lock()
	defer mu.Unlock()

	var (
		changes []Change
		lastID  uint64
	)
	err := e.inTx(ctx, pgx.TxOptions{}, func(tx pgx.Tx) error {
		qs := q.New(tx)
		last, err := qs.LockWorkspace(ctx, pgUUID(ws))
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrWorkspaceNotFound
		}
		if err != nil {
			return fmt.Errorf("lock workspace: %w", err)
		}
		p := &push{e: e, tx: tx, qs: qs, ws: ws, now: e.now().UTC(), syncID: last}
		pctx := entity.WithNow(ctx, p.now)
		if err := fn(pctx, p); err != nil {
			return err
		}
		if p.syncID != last {
			if err := qs.SetWorkspaceSyncID(ctx, q.SetWorkspaceSyncIDParams{ID: pgUUID(ws), LastSyncID: p.syncID}); err != nil {
				return fmt.Errorf("set last_sync_id: %w", err)
			}
			if after == resetSubscribers {
				if err := qs.SetWorkspaceResetFloor(ctx, q.SetWorkspaceResetFloorParams{ID: pgUUID(ws), ResetFloor: p.syncID}); err != nil {
					return fmt.Errorf("set reset_floor: %w", err)
				}
			}
		}
		if len(p.changes) > 0 {
			for _, h := range e.hooks {
				if err := h(pctx, tx, p.changes); err != nil {
					return fmt.Errorf("on-apply hook: %w", err)
				}
			}
		}
		changes, lastID = p.changes, uint64(p.syncID)
		return nil
	})
	if err != nil {
		return 0, err
	}
	if e.pub != nil && len(changes) > 0 {
		if after == resetSubscribers {
			e.pub.Reset(ws)
			return lastID, nil
		}
		msgs := make([]*pb.Change, len(changes))
		for i, c := range changes {
			msgs[i] = c.Msg
		}
		e.pub.Publish(ws, msgs)
	}
	return lastID, nil
}

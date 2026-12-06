package engine

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/sync/entity"
)

// ProvisionTx inserts row, one more row the server creates with a new workspace, inside the caller's transaction
// (account creation, after CreatePersonalWorkspaceTx: billing's entitlement row, ADR 0064), as
// CreatePersonalWorkspaceTx provisions the Inbox and the settings: its CREATE change at the workspace's next sync id,
// which becomes last_sync_id, so the row is in the first snapshot and sync_id stays gapless. The row goes in as
// given (no Validate: the caller builds a complete row, stamps included), no hook runs and nothing is published:
// there are no subscribers to a workspace that does not exist yet. Later writes go through ApplySystemFn.
func (e *Engine) ProvisionTx(ctx context.Context, tx pgx.Tx, ws uuid.UUID, row entity.Row) error {
	qs := q.New(tx)
	last, err := qs.LockWorkspace(ctx, pgUUID(ws))
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrWorkspaceNotFound
	}
	if err != nil {
		return fmt.Errorf("lock workspace: %w", err)
	}
	if err := e.provision(ctx, tx, ws, last+1, row); err != nil {
		return err
	}
	if err := qs.SetWorkspaceSyncID(ctx, q.SetWorkspaceSyncIDParams{ID: pgUUID(ws), LastSyncID: last + 1}); err != nil {
		return fmt.Errorf("set workspace sync id: %w", err)
	}
	return nil
}

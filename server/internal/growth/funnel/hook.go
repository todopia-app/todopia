package funnel

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"todopia/server/internal/planner/task"
	q "todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// Hook is the engine.OnApply hook of activation (spec §5.4, wired by cmd/server): the first apply
// that leaves a non-note, live task with a schedule in a workspace marks its owner activated,
// once, and records the goal. It runs inside the apply transaction; a workspace already known to
// be activated costs a map lookup. Only the database can make it fail, which rolls the push back.
//
// The goal is queued before the commit: a push rolled back after this hook may, rarely, count an
// activation that a later push counts again. Accepted (spec §5.4).
func (r *Recorder) Hook(ctx context.Context, tx pgx.Tx, changes []engine.Change) error {
	var pending []uuid.UUID
	for _, c := range changes {
		if c.Msg.GetEntity() != pb.EntityKind_ENTITY_KIND_TASK {
			continue
		}
		tr, ok := c.Row.(entity.TaskRow)
		if !ok || !activates(tr.Task) {
			continue
		}
		if _, known := r.activated.Load(c.WorkspaceID); known {
			continue
		}
		pending = append(pending, c.WorkspaceID)
	}
	if len(pending) == 0 {
		return nil
	}
	now, ok := entity.NowFrom(ctx)
	if !ok {
		now = r.now()
	}
	seen := map[uuid.UUID]bool{}
	for _, ws := range pending {
		if seen[ws] {
			continue
		}
		seen[ws] = true
		owner, err := q.New(tx).ActivateOwner(ctx, q.ActivateOwnerParams{ID: pgID(ws), ActivatedAt: pgTime(now)})
		switch {
		case errors.Is(err, pgx.ErrNoRows): // already activated (or the workspace is gone): never ask again
			r.activated.Store(ws, true)
		case err != nil:
			return fmt.Errorf("funnel: activate owner of %s: %w", ws, err)
		default:
			// Not cached yet: this transaction may still roll back. The next push finds the row set.
			r.goal(ctx, tx, uuid.UUID(owner.Bytes), GoalActivated, nil)
		}
	}
	return nil
}

// activates reports whether t, as the apply left it, activates its owner: a live task (not a note)
// with a date or a time.
func activates(t task.Task) bool {
	return t.DeletedAt == nil && t.Status != task.StatusNote && t.ScheduleKind != task.ScheduleNone && t.ScheduleKind != ""
}

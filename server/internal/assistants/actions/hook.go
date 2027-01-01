package actions

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/planner/life"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// Recorder writes the action log from the engine's apply.
type Recorder struct{ reg *entity.Registry }

// NewRecorder returns a Recorder encoding the rows before with reg's codecs (the engine's registry).
func NewRecorder(reg *entity.Registry) *Recorder { return &Recorder{reg: reg} }

// Hook implements engine.Hook (cmd/server registers it with Engine.OnApply). A push whose context carries neither a
// Meta nor an undo, any client's, costs one context lookup and records nothing. An undo's push (WithUndo) marks its
// action undone (markUndone) and records nothing else. Otherwise it writes the push as Meta's action, one INSERT in
// the push's transaction: the account is the push's actor, the time its clock, and every root row a Step. A mutation
// of the push that changed rows but has no root row (a batch purge) is an error, whatever the push's other mutations
// recorded: no assistant change may go unrecorded. An error rolls the push back.
func (r *Recorder) Hook(ctx context.Context, tx pgx.Tx, changes []engine.Change) error {
	rec, ok := recordFrom(ctx)
	if !ok || len(changes) == 0 {
		return nil
	}
	if rec.undo != uuid.Nil {
		user, ok := entity.ActorFrom(ctx)
		if !ok {
			return fmt.Errorf("actions: the undo of %s has no user", rec.undo)
		}
		now, ok := entity.NowFrom(ctx)
		if !ok {
			return fmt.Errorf("actions: the undo of %s has no clock", rec.undo)
		}
		return markUndone(ctx, q.New(tx), rec.undo, user, now)
	}
	m := *rec.meta
	if m.ID == uuid.Nil {
		return errors.New("actions: a recorded push needs its action id")
	}
	user, ok := entity.ActorFrom(ctx)
	if !ok {
		return fmt.Errorf("actions: action %s: the push has no user", m.ID)
	}
	now, ok := entity.NowFrom(ctx)
	if !ok {
		return fmt.Errorf("actions: action %s: the push has no clock", m.ID)
	}
	var err error
	steps, called := []Step{}, m.Titles
	if !Final(m.Tool) {
		if steps, err = r.steps(changes); err != nil {
			return fmt.Errorf("actions: action %s: %w", m.ID, err)
		}
		if cmid, ok := unrecorded(changes, steps); ok {
			return fmt.Errorf("actions: action %s: mutation %s changed rows and has no step", m.ID, cmid)
		}
		called = titles(steps)
	}
	if called == nil {
		called = []string{}
	}
	raw, err := encodeSteps(steps)
	if err != nil {
		return fmt.Errorf("actions: action %s: %w", m.ID, err)
	}
	var grant pgtype.UUID
	if m.GrantID != uuid.Nil {
		grant = pgID(m.GrantID)
	}
	if err := q.New(tx).CreateAssistantAction(ctx, q.CreateAssistantActionParams{
		ID: pgID(m.ID), UserID: pgID(user), WorkspaceID: pgID(changes[0].WorkspaceID), GrantID: grant,
		ClientID: m.ClientID, ClientName: m.ClientName, Known: m.Known, Tool: m.Tool, Summary: m.Summary,
		Titles: called, Steps: raw, CreatedAt: pgtype.Timestamptz{Time: now, Valid: true},
	}); err != nil {
		return fmt.Errorf("actions: record action %s: %w", m.ID, err)
	}
	return nil
}

// steps returns the push's root rows in apply order. The engine sets Prev (the row it loaded) or Created on a
// mutation's own row only; a restore's rows carry neither, and its root is the first of them (Entity.Restore returns
// the batch's single root first, its rows parent first): the others are listed on the root's step (Restored).
func (r *Recorder) steps(changes []engine.Change) ([]Step, error) {
	var (
		steps    []Step
		restores map[string]int // client_mut_id → the step of its restore root
	)
	for _, c := range changes {
		id, err := uuid.Parse(c.Msg.GetEntityId())
		if err != nil {
			return nil, fmt.Errorf("change %d: entity id: %w", c.Msg.GetSyncId(), err)
		}
		root := c.Prev != nil || c.Created
		if !root && c.Msg.GetOp() == pb.Op_OP_RESTORE {
			if at, ok := restores[c.Msg.GetClientMutId()]; ok {
				steps[at].Restored = append(steps[at].Restored, id)
				continue
			}
			if restores == nil {
				restores = map[string]int{}
			}
			restores[c.Msg.GetClientMutId()] = len(steps)
			root = true
		}
		if !root {
			continue
		}
		s := Step{Entity: c.Msg.GetEntity(), ID: id, Op: c.Msg.GetOp(), After: c.Msg}
		if c.Prev != nil {
			if s.Before, err = r.encode(c.Prev); err != nil {
				return nil, err
			}
		}
		if s.Op == pb.Op_OP_DELETE {
			s.TrashBatchID = trashBatch(c.Msg)
		}
		steps = append(steps, s)
	}
	return steps, nil
}

// encode returns row as a change carries it, with the function the engine fills Change.Msg's row with
// (entity.ChangeEncoder, which every shipped codec implements).
func (r *Recorder) encode(row entity.Row) (*pb.Change, error) {
	codec, ok := r.reg.Get(row.Kind())
	if !ok {
		return nil, fmt.Errorf("no codec for %s", row.Kind())
	}
	ce, ok := codec.(entity.ChangeEncoder)
	if !ok {
		return nil, fmt.Errorf("the %s codec is not an entity.ChangeEncoder", row.Kind())
	}
	out := &pb.Change{Entity: row.Kind(), EntityId: row.ID().String()}
	if _, err := ce.EncodeChange(row, out); err != nil {
		return nil, fmt.Errorf("encode %s %s before: %w", row.Kind(), row.ID(), err)
	}
	return out, nil
}

// unrecorded returns the client_mut_id of a mutation among changes that has no step (a batch purge: no root row).
func unrecorded(changes []engine.Change, steps []Step) (string, bool) {
	recorded := make(map[string]bool, len(steps))
	for _, s := range steps {
		recorded[s.After.GetClientMutId()] = true
	}
	for _, c := range changes {
		if cmid := c.Msg.GetClientMutId(); !recorded[cmid] {
			return cmid, true
		}
	}
	return "", false
}

func trashBatch(c *pb.Change) string {
	switch {
	case c.GetTask() != nil:
		return c.GetTask().GetTrashBatchId()
	case c.GetList() != nil:
		return c.GetList().GetTrashBatchId()
	case c.GetTag() != nil:
		return c.GetTag().GetTrashBatchId()
	case c.GetGoal() != nil:
		return c.GetGoal().GetTrashBatchId()
	}
	return ""
}

// titles returns the steps' task titles and list and tag names, one per row (its last value), in step order, and what a
// life record is called (life.Title: of a journal page its day, never its words); links, settings and untitled rows have
// none. Never nil: the column is NOT NULL.
func titles(steps []Step) []string {
	out := make([]string, 0, len(steps))
	at := make(map[[2]string]int, len(steps))
	for _, s := range steps {
		t := title(s.After)
		if t == "" {
			t = title(s.Before)
		}
		if t == "" {
			continue
		}
		key := [2]string{s.Entity.String(), s.ID.String()}
		if i, ok := at[key]; ok {
			out[i] = t
			continue
		}
		at[key] = len(out)
		out = append(out, t)
	}
	return out
}

func title(c *pb.Change) string {
	switch {
	case c.GetTask() != nil:
		return c.GetTask().GetTitle()
	case c.GetList() != nil:
		return c.GetList().GetName()
	case c.GetTag() != nil:
		return c.GetTag().GetName()
	case c.GetGoal() != nil:
		return c.GetGoal().GetTitle()
	case c.GetLifeRecord() != nil:
		return life.Title(c.GetLifeRecord().GetCollection(), c.GetLifeRecord().GetKey(), c.GetLifeRecord().GetData())
	}
	return ""
}

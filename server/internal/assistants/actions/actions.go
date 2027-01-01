// Package actions is the AI assistants' action log (spec 2026-12-13-ai-assistants-design.md §4, ADR 0072): an engine
// hook (Recorder.Hook) writes one assistant_action row per assistant push that changed something, with every root
// row's before and after, in the push's own transaction; Load and List read the rows back; Undo reverts an action
// through the engine as the person, by field group (Inverse), keeping what was changed since.
package actions

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/encoding/protojson"

	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// ErrNotFound is returned by Load for an unknown action and for one of another account.
var ErrNotFound = errors.New("actions: action not found")

// Meta is the tool call a push carries out. A tool puts it in the context it passes to Engine.Apply (WithMeta); the
// hook records the push as the action Meta.ID. A push without one, every client's, is not recorded.
type Meta struct {
	// ID is the action's id, minted by the tool (UUIDv7) so it can name the action to the assistant.
	ID uuid.UUID
	// GrantID is the grant the call came through; uuid.Nil stores none.
	GrantID uuid.UUID
	// ClientID and ClientName are the assistant's client id and its name at the time: the row keeps them when its
	// grant goes (a hosted assistant's reconnect replaces it), so the action stays undoable by its client.
	ClientID, ClientName string
	// Known is the known assistant's key (grant.Known) at the time, "" when none: kept like ClientName, so the mark
	// outlives the grant.
	Known string
	// Tool is the tool's name; Summary the one-line summary shown with the action.
	Tool, Summary string
	// Titles are what a change that deletes for good (Final) deleted: it has no steps to take them from.
	Titles []string
}

// ToolDeleteForever is the one tool whose change cannot be undone.
const ToolDeleteForever = "delete_forever"

// Final reports whether tool's changes are for good: they are recorded, so the person sees what an assistant deleted, without
// steps, and never undone.
func Final(tool string) bool { return tool == ToolDeleteForever }

// recordKey is the context key of what a push is to the hook: one key, so a push is an action or an undo, never both
// (the later of WithMeta and WithUndo wins), and a client's push costs one lookup.
type recordKey struct{}

// record is a push's part in the log: the action it is (meta), or the action it undoes (undo set).
type record struct {
	meta *Meta
	undo uuid.UUID
}

// WithMeta returns ctx carrying m: an Engine.Apply with it is recorded as m's action. It replaces an undo the context
// carried (WithUndo).
func WithMeta(ctx context.Context, m Meta) context.Context {
	return context.WithValue(ctx, recordKey{}, record{meta: &m})
}

// WithMetaRef is WithMeta for a push whose mutations are made inside it (engine.ApplyFn): m is read when the push is
// recorded, so its Summary may be written while they are made.
func WithMetaRef(ctx context.Context, m *Meta) context.Context {
	return context.WithValue(ctx, recordKey{}, record{meta: m})
}

// WithUndo returns ctx carrying the undo of the action id (Undo's push): the hook marks that action undone in the push's
// own transaction, and refuses — rolling the push back — when it already is (ErrAlreadyUndone), so two undos of one
// action never both apply. The push itself is no action (there is no redo). It replaces a Meta the context carried.
func WithUndo(ctx context.Context, id uuid.UUID) context.Context {
	return context.WithValue(ctx, recordKey{}, record{undo: id})
}

func recordFrom(ctx context.Context) (record, bool) {
	r, ok := ctx.Value(recordKey{}).(record)
	return r, ok
}

// Step is one row an action changed as a mutation's own row: the root of a create, an update, a move to Trash or a
// purge, and the root of a restored batch. A cascade's rows (a trashed subtree, moved subtasks, a purge's links,
// attachment flips) and a restore's other rows are no steps: the root's inverse (a restore, a re-trash) covers them.
type Step struct {
	Entity pb.EntityKind
	ID     uuid.UUID
	Op     pb.Op
	// TrashBatchID is the batch a DELETE trashed the row and its cascade into; "" for every other op. A restore's
	// batch is in none of its changes (the engine loads no pre-image for a restore): its inverse trashes the root into
	// a new batch.
	TrashBatchID string
	// Before is the row before the push, encoded as the change log encodes rows (Entity, EntityId and the row); nil for
	// a create and a restore.
	Before *pb.Change
	// After is the change the push emitted for the row: its post-image (no row on a purge).
	After *pb.Change
	// Restored are the other rows a RESTORE step's batch brought back with its root (its subtree, a tag's links), in
	// the engine's order; nil for every other op. Its undo tells them from the rows the person added since (R50).
	Restored []uuid.UUID
}

// Action is one assistant push that changed something.
type Action struct {
	ID, UserID, WorkspaceID uuid.UUID
	// GrantID is nil once the grant is gone.
	GrantID                                    *uuid.UUID
	ClientID, ClientName, Known, Tool, Summary string
	// Titles are the steps' task titles and list and tag names, one per row, in step order.
	Titles    []string
	Steps     []Step
	CreatedAt time.Time
	UndoneAt  *time.Time
}

// Load returns user's action id; ErrNotFound when there is none (another account's included).
func Load(ctx context.Context, db q.DBTX, user, id uuid.UUID) (Action, error) {
	row, err := q.New(db).GetAssistantAction(ctx, q.GetAssistantActionParams{ID: pgID(id), UserID: pgID(user)})
	if errors.Is(err, pgx.ErrNoRows) {
		return Action{}, ErrNotFound
	}
	if err != nil {
		return Action{}, fmt.Errorf("actions: load %s: %w", id, err)
	}
	return fromRow(row)
}

// Entry is an action as Settings lists it: no steps, which a list does not show and an undo loads itself.
type Entry struct {
	ID                                         uuid.UUID
	ClientID, ClientName, Known, Tool, Summary string
	Titles                                     []string
	CreatedAt                                  time.Time
	UndoneAt                                   *time.Time
}

// Cursor is a position in a user's action list: the (created_at, id) of the last entry of a page. A page after it
// starts below that key, so an action pruned or undone since never breaks paging (ruling R40).
type Cursor struct {
	CreatedAt time.Time
	ID        uuid.UUID
}

// Page returns at most limit of user's actions made at or after since, newest first by (created_at, id); with after,
// those below that key.
func Page(ctx context.Context, db q.DBTX, user uuid.UUID, since time.Time, after *Cursor, limit int) ([]Entry, error) {
	p := q.ListAssistantActionsPageParams{UserID: pgID(user), Since: pgtype.Timestamptz{Time: since, Valid: true}, Lim: int32(limit)}
	if after != nil {
		p.BeforeAt = pgtype.Timestamptz{Time: after.CreatedAt, Valid: true}
		p.BeforeID = pgID(after.ID)
	}
	rows, err := q.New(db).ListAssistantActionsPage(ctx, p)
	if err != nil {
		return nil, fmt.Errorf("actions: page: %w", err)
	}
	out := make([]Entry, len(rows))
	for i, r := range rows {
		e := Entry{
			ID: uuid.UUID(r.ID.Bytes), ClientID: r.ClientID, ClientName: r.ClientName, Known: r.Known, Tool: r.Tool, Summary: r.Summary,
			Titles: r.Titles, CreatedAt: r.CreatedAt.Time,
		}
		if r.UndoneAt.Valid {
			t := r.UndoneAt.Time
			e.UndoneAt = &t
		}
		out[i] = e
	}
	return out, nil
}

func fromRow(r q.AssistantAction) (Action, error) {
	a := Action{
		ID: uuid.UUID(r.ID.Bytes), UserID: uuid.UUID(r.UserID.Bytes), WorkspaceID: uuid.UUID(r.WorkspaceID.Bytes),
		ClientID: r.ClientID, ClientName: r.ClientName, Known: r.Known, Tool: r.Tool, Summary: r.Summary, Titles: r.Titles,
		CreatedAt: r.CreatedAt.Time,
	}
	if r.GrantID.Valid {
		g := uuid.UUID(r.GrantID.Bytes)
		a.GrantID = &g
	}
	if r.UndoneAt.Valid {
		t := r.UndoneAt.Time
		a.UndoneAt = &t
	}
	var err error
	if a.Steps, err = decodeSteps(r.Steps); err != nil {
		return Action{}, fmt.Errorf("actions: action %s: %w", a.ID, err)
	}
	return a, nil
}

// stepJSON is a step as stored in assistant_action.steps: the row messages as protojson.
type stepJSON struct {
	Entity       pb.EntityKind   `json:"entity"`
	ID           uuid.UUID       `json:"id"`
	Op           pb.Op           `json:"op"`
	TrashBatchID string          `json:"trash_batch_id,omitempty"`
	Before       json.RawMessage `json:"before,omitempty"`
	After        json.RawMessage `json:"after,omitempty"`
	Restored     []uuid.UUID     `json:"restored,omitempty"`
}

func encodeSteps(steps []Step) ([]byte, error) {
	out := make([]stepJSON, len(steps))
	for i, s := range steps {
		out[i] = stepJSON{Entity: s.Entity, ID: s.ID, Op: s.Op, TrashBatchID: s.TrashBatchID, Restored: s.Restored}
		var err error
		if s.Before != nil {
			if out[i].Before, err = protojson.Marshal(s.Before); err != nil {
				return nil, fmt.Errorf("actions: encode step %d before: %w", i, err)
			}
		}
		if s.After != nil {
			if out[i].After, err = protojson.Marshal(s.After); err != nil {
				return nil, fmt.Errorf("actions: encode step %d after: %w", i, err)
			}
		}
	}
	return json.Marshal(out)
}

// decodeSteps reads the stored steps; fields a later schema added are skipped (a row written by a newer server).
func decodeSteps(raw []byte) ([]Step, error) {
	var in []stepJSON
	if err := json.Unmarshal(raw, &in); err != nil {
		return nil, fmt.Errorf("decode steps: %w", err)
	}
	opts := protojson.UnmarshalOptions{DiscardUnknown: true}
	steps := make([]Step, len(in))
	for i, s := range in {
		steps[i] = Step{Entity: s.Entity, ID: s.ID, Op: s.Op, TrashBatchID: s.TrashBatchID, Restored: s.Restored}
		if len(s.Before) > 0 {
			steps[i].Before = new(pb.Change)
			if err := opts.Unmarshal(s.Before, steps[i].Before); err != nil {
				return nil, fmt.Errorf("decode step %d before: %w", i, err)
			}
		}
		if len(s.After) > 0 {
			steps[i].After = new(pb.Change)
			if err := opts.Unmarshal(s.After, steps[i].After); err != nil {
				return nil, fmt.Errorf("decode step %d after: %w", i, err)
			}
		}
	}
	return steps, nil
}

func pgID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

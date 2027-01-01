package actions

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/reflect/protoreflect"

	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// Window is how long an action can be undone, from when it was made (spec §4): its row is kept as long.
const Window = 30 * 24 * time.Hour

var (
	// ErrNotYours is an action Undo may not take: unknown or another account's.
	ErrNotYours = errors.New("actions: no such action of this account")
	// ErrAlreadyUndone is an action undone already: there is one undo per action and no redo.
	ErrAlreadyUndone = errors.New("actions: the action is undone already")
	// ErrTooOld is an action older than Window.
	ErrTooOld = errors.New("actions: the action is older than 30 days")
	// ErrPaymentRequired is an undo the account's entitlement pauses, as any change (billing spec §5.3, ADR 0064):
	// nothing was applied and the action stays undoable.
	ErrPaymentRequired = errors.New("actions: changes are paused without access")
	// ErrFinal is an action that deleted for good (Final).
	ErrFinal = errors.New("actions: the action deleted for good")
	// ErrTooLarge is an inverse that does not fit one push (engine.MaxMutations): refused whole, never applied in part.
	ErrTooLarge = errors.New("actions: the undo needs more than one push")
	// ErrRefused is an undo whose every mutation the engine refused (ruling R35): nothing changed and the action stays
	// undoable, so the person can try again once what blocked it is fixed (a parent restored from Trash, say). Undo
	// returns it as a *RefusedError, which says what was refused.
	ErrRefused = errors.New("actions: the engine refused every change of the undo")
)

// RefusedError is ErrRefused with what the engine refused: one Refusal per item, in the inverse's order.
type RefusedError struct{ Refused []Refusal }

// Refusal is an item an undo could not put back: its kind and title (as it is now) and the engine's reject. The
// reject's message names ids, not words for the person: log it, never show it.
type Refusal struct {
	Kind    pb.EntityKind
	Title   string
	Code    pb.RejectCode
	Message string
}

func (e *RefusedError) Error() string {
	msgs := make([]string, len(e.Refused))
	for i, r := range e.Refused {
		msgs[i] = r.Code.String() + ": " + r.Message
	}
	return ErrRefused.Error() + " (" + strings.Join(msgs, "; ") + ")"
}

// Is makes a *RefusedError match ErrRefused.
func (e *RefusedError) Is(target error) bool { return target == ErrRefused }

// Applier applies a push as the person (sync/engine.Engine): the method set of tools.Applier, which this package cannot
// import.
type Applier interface {
	Apply(ctx context.Context, ws, user uuid.UUID, muts []*pb.Mutation) ([]*pb.MutationResult, error)
}

// Only narrows which of the account's actions an undo may take; the zero value takes any, whichever assistant made it.
type Only struct {
	// Allow has the last word on an action once it is known to be the account's: its error refuses the undo and is returned
	// as it is. nil allows all. undo_change refuses an action on a page the person has closed (ADR 0101).
	Allow func(Action) error
}

// Undo undoes user's action id (spec §4) as of now (the engine's clock: the 30 days are counted on it) and answers
// what it did, counted by item: ErrNotYours, ErrAlreadyUndone, ErrTooOld, ErrPaymentRequired, ErrTooLarge and
// ErrRefused (a *RefusedError) refuse it with nothing changed, the last three leaving the action undoable. It reads the
// action's rows as they are now (workspace-scoped) and which of what it created or restored the person has filled
// since (readHolding), computes the Inverse and applies it as the person in one
// Engine.Apply (the payment gate applies) under WithUndo, whose hook marks the action undone in that push's
// transaction. An inverse with nothing to send (everything kept: nothing left to undo) is marked with the same
// conditional UPDATE outside a push; one whose every mutation the engine refused is not marked (ruling R35). In a push
// partly refused, a refused mutation counts its item kept (not undone). UUIDv7 client_mut_ids; each DELETE (a create's
// or a restore's undo) goes into a trash batch of its own, minted here.
//
// The rows are read before the push, outside the workspace lock: a change of the person's that lands in the
// milliseconds between the read and the push is overwritten where the inverse writes the same group, as with the app's
// own undo, whose inverse is computed before its push too.
func Undo(ctx context.Context, db *pgxpool.Pool, e Applier, now time.Time, user, id uuid.UUID, only Only) (Outcome, error) {
	a, err := Load(ctx, db, user, id)
	if errors.Is(err, ErrNotFound) {
		return Outcome{}, ErrNotYours
	}
	if err != nil {
		return Outcome{}, err
	}
	switch {
	case Final(a.Tool):
		return Outcome{}, ErrFinal
	case a.UndoneAt != nil:
		return Outcome{}, ErrAlreadyUndone
	case now.Sub(a.CreatedAt) > Window:
		return Outcome{}, ErrTooOld
	}
	if only.Allow != nil {
		if err := only.Allow(a); err != nil {
			return Outcome{}, err
		}
	}
	current, err := readCurrent(ctx, q.New(db), a)
	if err != nil {
		return Outcome{}, fmt.Errorf("actions: undo %s: %w", id, err)
	}
	heights, err := readHeights(ctx, q.New(db), a)
	if err != nil {
		return Outcome{}, fmt.Errorf("actions: undo %s: %w", id, err)
	}
	holding, err := readHolding(ctx, q.New(db), a, current, heights)
	if err != nil {
		return Outcome{}, fmt.Errorf("actions: undo %s: %w", id, err)
	}
	p, err := newPlan(a, current, holding, heights)
	if err != nil {
		return Outcome{}, fmt.Errorf("actions: undo %s: %w", id, err)
	}
	if len(p.muts) > engine.MaxMutations {
		return Outcome{}, ErrTooLarge
	}
	if len(p.muts) == 0 {
		if err := markUndone(ctx, q.New(db), id, user, now); err != nil {
			return Outcome{}, err
		}
		return p.outcome(), nil
	}
	for _, m := range p.muts {
		cmid, err := uuid.NewV7()
		if err != nil {
			return Outcome{}, fmt.Errorf("actions: undo %s: client_mut_id: %w", id, err)
		}
		m.ClientMutId = cmid.String()
		if m.GetOp() == pb.Op_OP_DELETE {
			b, err := uuid.NewV7()
			if err != nil {
				return Outcome{}, fmt.Errorf("actions: undo %s: trash batch: %w", id, err)
			}
			m.TrashBatchId = b.String()
		}
	}
	res, err := e.Apply(WithUndo(ctx, id), a.WorkspaceID, user, p.muts)
	if errors.Is(err, ErrAlreadyUndone) {
		return Outcome{}, ErrAlreadyUndone
	}
	if err != nil {
		return Outcome{}, fmt.Errorf("actions: undo %s: apply: %w", id, err)
	}
	applied := false
	var refused []Refusal
	seen := map[uuid.UUID]bool{}
	for i, r := range res {
		switch {
		case r.GetReject().GetCode() == pb.RejectCode_REJECT_CODE_PAYMENT_REQUIRED:
			return Outcome{}, ErrPaymentRequired // the gate refuses every mutation of the push: nothing applied
		case r.GetAck() != nil:
			applied = true // an applied mutation emitted a change, so the hook marked the action in the push
		default:
			owner := p.owner[i]
			p.kept(owner)
			if !seen[owner] {
				seen[owner] = true
				f := Refusal{Code: r.GetReject().GetCode(), Message: r.GetReject().GetMessage()}
				if it := p.items[owner]; it != nil {
					f.Kind, f.Title = it.kind, it.title
				}
				refused = append(refused, f)
			}
		}
	}
	if !applied {
		// Refused whole, nothing changed and no hook ran: an undo that won a race against this one leaves the rows so
		// that every mutation planned before it fails (the create's row in Trash already, the batch restored already).
		again, err := Load(ctx, db, user, id)
		if err != nil {
			return Outcome{}, fmt.Errorf("actions: undo %s: read the action again: %w", id, err)
		}
		if again.UndoneAt != nil {
			return Outcome{}, ErrAlreadyUndone
		}
		return Outcome{}, &RefusedError{Refused: refused}
	}
	return p.outcome(), nil
}

// markUndone marks user's action id undone at now unless it already is (ErrAlreadyUndone): in an undo's push (the hook)
// or, for an undo with nothing to send, alone.
func markUndone(ctx context.Context, qs *q.Queries, id, user uuid.UUID, now time.Time) error {
	n, err := qs.MarkAssistantActionUndone(ctx, q.MarkAssistantActionUndoneParams{UndoneAt: pgtype.Timestamptz{Time: now, Valid: true},
		ID: pgID(id), UserID: pgID(user)})
	if err != nil {
		return fmt.Errorf("actions: mark %s undone: %w", id, err)
	}
	if n == 0 {
		return fmt.Errorf("actions: action %s: %w", id, ErrAlreadyUndone)
	}
	return nil
}

// readCurrent reads the rows the action's inverse decides on, as they are now, from the action's workspace: its
// tasks with their ancestors (whose parents place a reopened subtask under its series), lists with theirs, tags and
// links, every link's task and tag, and the container each row the action moved was in before (a task's parent task
// and list, a list's parent) with its ancestors: where a revert takes the row back to (returns); trashed rows included,
// a purged row absent. Each is encoded as the change log encodes rows.
func readCurrent(ctx context.Context, qs *q.Queries, a Action) (map[uuid.UUID]*pb.Change, error) {
	var tasks, lists, tags, links, goals, checkins, prefs, calendars []pgtype.UUID
	var lives []string
	seen := map[uuid.UUID]bool{}
	add := func(to *[]pgtype.UUID, id uuid.UUID) {
		if id != uuid.Nil && !seen[id] {
			seen[id] = true
			*to = append(*to, pgID(id))
		}
	}
	addID := func(to *[]pgtype.UUID, s string) {
		if id, err := uuid.Parse(s); err == nil {
			add(to, id)
		}
	}
	for _, s := range a.Steps {
		switch s.Entity {
		case pb.EntityKind_ENTITY_KIND_TASK:
			add(&tasks, s.ID)
			if moves(s) {
				addID(&tasks, s.Before.GetTask().GetParentTaskId())
				addID(&lists, s.Before.GetTask().GetListId())
			}
		case pb.EntityKind_ENTITY_KIND_LIST:
			add(&lists, s.ID)
			if moves(s) {
				addID(&lists, s.Before.GetList().GetParentId())
			}
		case pb.EntityKind_ENTITY_KIND_TAG:
			add(&tags, s.ID)
		case pb.EntityKind_ENTITY_KIND_GOAL:
			add(&goals, s.ID)
		case pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN:
			add(&checkins, s.ID)
			add(&goals, goalOf(s))
		case pb.EntityKind_ENTITY_KIND_USER_SETTINGS:
			add(&prefs, s.ID)
		case pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR:
			add(&calendars, s.ID)
		case pb.EntityKind_ENTITY_KIND_TASK_TAG:
			add(&links, s.ID)
			t, g := linkEnds(s)
			add(&tasks, t)
			add(&tags, g)
		case pb.EntityKind_ENTITY_KIND_LIFE_RECORD:
			lives = append(lives, lifeName(lifeRowOf(s)))
		}
	}
	ws := pgID(a.WorkspaceID)
	out := map[uuid.UUID]*pb.Change{}
	put := func(kind pb.EntityKind, id pgtype.UUID, c *pb.Change) {
		c.Entity, c.EntityId = kind, uuid.UUID(id.Bytes).String()
		out[id.Bytes] = c
	}
	if len(tasks) > 0 {
		rows, err := qs.AssistantTaskChains(ctx, q.AssistantTaskChainsParams{WorkspaceID: ws, Ids: tasks})
		if err != nil {
			return nil, fmt.Errorf("tasks: %w", err)
		}
		for _, r := range rows {
			t, err := entity.TaskToPB(r.Task)
			if err != nil {
				return nil, err
			}
			put(pb.EntityKind_ENTITY_KIND_TASK, r.Task.ID, &pb.Change{Row: &pb.Change_Task{Task: t}})
		}
	}
	if len(lists) > 0 {
		rows, err := qs.AssistantUndoLists(ctx, q.AssistantUndoListsParams{WorkspaceID: ws, Ids: lists})
		if err != nil {
			return nil, fmt.Errorf("lists: %w", err)
		}
		for _, r := range rows {
			l, err := entity.ListToPB(r)
			if err != nil {
				return nil, err
			}
			put(pb.EntityKind_ENTITY_KIND_LIST, r.ID, &pb.Change{Row: &pb.Change_List{List: l}})
		}
	}
	if len(tags) > 0 {
		rows, err := qs.AssistantUndoTags(ctx, q.AssistantUndoTagsParams{WorkspaceID: ws, Ids: tags})
		if err != nil {
			return nil, fmt.Errorf("tags: %w", err)
		}
		for _, r := range rows {
			put(pb.EntityKind_ENTITY_KIND_TAG, r.ID, &pb.Change{Row: &pb.Change_Tag{Tag: entity.TagToPB(r)}})
		}
	}
	if len(goals) > 0 {
		rows, err := qs.AssistantUndoGoals(ctx, q.AssistantUndoGoalsParams{WorkspaceID: ws, Ids: goals})
		if err != nil {
			return nil, fmt.Errorf("goals: %w", err)
		}
		for _, r := range rows {
			put(pb.EntityKind_ENTITY_KIND_GOAL, r.ID, &pb.Change{Row: &pb.Change_Goal{Goal: entity.GoalToPB(r)}})
		}
	}
	if len(checkins) > 0 {
		rows, err := qs.AssistantUndoCheckins(ctx, q.AssistantUndoCheckinsParams{WorkspaceID: ws, Ids: checkins})
		if err != nil {
			return nil, fmt.Errorf("check-ins: %w", err)
		}
		for _, r := range rows {
			put(pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN, r.ID, &pb.Change{Row: &pb.Change_GoalCheckin{GoalCheckin: entity.GoalCheckinToPB(r)}})
		}
	}
	if len(prefs) > 0 {
		rows, err := qs.AssistantUndoSettings(ctx, q.AssistantUndoSettingsParams{WorkspaceID: ws, Ids: prefs})
		if err != nil {
			return nil, fmt.Errorf("settings: %w", err)
		}
		for _, r := range rows {
			s, err := entity.UserSettingsToPB(r)
			if err != nil {
				return nil, err
			}
			put(pb.EntityKind_ENTITY_KIND_USER_SETTINGS, r.ID, &pb.Change{Row: &pb.Change_UserSettings{UserSettings: s}})
		}
	}
	if len(calendars) > 0 {
		rows, err := qs.AssistantUndoCalendars(ctx, q.AssistantUndoCalendarsParams{WorkspaceID: ws, Ids: calendars})
		if err != nil {
			return nil, fmt.Errorf("calendars: %w", err)
		}
		for _, r := range rows {
			c, err := entity.ExternalCalendarToPB(r)
			if err != nil {
				return nil, err
			}
			put(pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR, r.ID, &pb.Change{Row: &pb.Change_ExternalCalendar{ExternalCalendar: c}})
		}
	}
	if len(lives) > 0 { // every row of each name: the one that counts may be another than the action wrote
		rows, err := qs.AssistantLifeRecords(ctx, q.AssistantLifeRecordsParams{WorkspaceID: ws, Collections: []string{}, Names: lives})
		if err != nil {
			return nil, fmt.Errorf("life records: %w", err)
		}
		for _, r := range rows {
			put(pb.EntityKind_ENTITY_KIND_LIFE_RECORD, r.ID, &pb.Change{Row: &pb.Change_LifeRecord{LifeRecord: entity.LifeRecordToPB(r)}})
		}
	}
	if len(links) > 0 {
		rows, err := qs.AssistantUndoLinks(ctx, q.AssistantUndoLinksParams{WorkspaceID: ws, Ids: links})
		if err != nil {
			return nil, fmt.Errorf("links: %w", err)
		}
		for _, r := range rows {
			put(pb.EntityKind_ENTITY_KIND_TASK_TAG, r.ID, &pb.Change{Row: &pb.Change_TaskTag{TaskTag: entity.TaskTagToPB(r)}})
		}
	}
	return out, nil
}

// moves reports whether step s moved its row: an UPDATE of a task's or a list's place group.
func moves(s Step) bool {
	before, after := rowOf(s.Before), rowOf(s.After)
	return s.Op == pb.Op_OP_UPDATE && placePaths[s.Entity] != nil && before != nil && after != nil && !sameGroup(before, after, placePaths[s.Entity])
}

// readHeights reads the height of the live subtree of each row action a moved and did not create (1 for a leaf): how
// deep it takes what is below it when the undo moves it back (Inverse's heights). nil when a moved none.
func readHeights(ctx context.Context, qs *q.Queries, a Action) (map[uuid.UUID]int, error) {
	p := q.AssistantUndoHeightsParams{Tasks: []pgtype.UUID{}, Lists: []pgtype.UUID{}}
	created, seen := map[uuid.UUID]bool{}, map[uuid.UUID]bool{}
	for _, s := range a.Steps {
		if s.Op == pb.Op_OP_CREATE {
			created[s.ID] = true
		}
		if !moves(s) || created[s.ID] || seen[s.ID] {
			continue
		}
		seen[s.ID] = true
		if s.Entity == pb.EntityKind_ENTITY_KIND_TASK {
			p.Tasks = append(p.Tasks, pgID(s.ID))
		} else {
			p.Lists = append(p.Lists, pgID(s.ID))
		}
	}
	if len(seen) == 0 {
		return nil, nil
	}
	p.WorkspaceID = pgID(a.WorkspaceID)
	rows, err := qs.AssistantUndoHeights(ctx, p)
	if err != nil {
		return nil, fmt.Errorf("heights: %w", err)
	}
	out := make(map[uuid.UUID]int, len(rows))
	for _, r := range rows {
		out[r.ID.Bytes] = int(r.Height)
	}
	return out, nil
}

// readHolding reads which of the tasks, lists and tags action a created or restored hold, now, a live row its steps
// never touched and its restores did not bring back (Inverse's holding, ruling R50): a task or list below one (any
// depth), a link of a tag on a live task a did not create, a number the person logged on a goal — not what is below a row a moved in that the undo moves back
// out (movedBack, over current — the rows as they are now, readCurrent — and heights), which leaves with it (ledger
// I1). nil when a created and restored none.
func readHolding(ctx context.Context, qs *q.Queries, a Action, current map[uuid.UUID]*pb.Change, heights map[uuid.UUID]int) (map[uuid.UUID]bool, error) {
	p := q.AssistantUndoHoldingParams{Moved: []pgtype.UUID{}, Created: []pgtype.UUID{}}
	var goals []pgtype.UUID
	moved, err := movedBack(a, current, heights)
	if err != nil {
		return nil, fmt.Errorf("holding: %w", err)
	}
	for _, id := range moved {
		p.Moved = append(p.Moved, pgID(id))
	}
	for _, s := range a.Steps {
		p.Excluded = append(p.Excluded, pgID(s.ID))
		for _, r := range s.Restored {
			p.Excluded = append(p.Excluded, pgID(r))
		}
		if s.Op != pb.Op_OP_CREATE && s.Op != pb.Op_OP_RESTORE {
			continue
		}
		switch s.Entity {
		case pb.EntityKind_ENTITY_KIND_TASK:
			p.Tasks = append(p.Tasks, pgID(s.ID))
			if s.Op == pb.Op_OP_CREATE {
				p.Created = append(p.Created, pgID(s.ID))
			}
		case pb.EntityKind_ENTITY_KIND_LIST:
			p.Lists = append(p.Lists, pgID(s.ID))
		case pb.EntityKind_ENTITY_KIND_TAG:
			p.Tags = append(p.Tags, pgID(s.ID))
		case pb.EntityKind_ENTITY_KIND_GOAL:
			goals = append(goals, pgID(s.ID))
		}
	}
	if len(p.Tasks)+len(p.Lists)+len(p.Tags)+len(goals) == 0 {
		return nil, nil
	}
	p.WorkspaceID = pgID(a.WorkspaceID)
	var ids []pgtype.UUID
	if len(p.Tasks)+len(p.Lists)+len(p.Tags) > 0 {
		if ids, err = qs.AssistantUndoHolding(ctx, p); err != nil {
			return nil, fmt.Errorf("holding: %w", err)
		}
	}
	if len(goals) > 0 {
		logged, err := qs.AssistantUndoGoalHolding(ctx, q.AssistantUndoGoalHoldingParams{WorkspaceID: p.WorkspaceID, Ids: goals, Excluded: p.Excluded})
		if err != nil {
			return nil, fmt.Errorf("holding: goals: %w", err)
		}
		ids = append(ids, logged...)
	}
	out := make(map[uuid.UUID]bool, len(ids))
	for _, id := range ids {
		out[id.Bytes] = true
	}
	return out, nil
}

// movedBack is which rows of action a's steps the undo moves back where they were, with everything below them: the
// tasks and lists whose last run of UPDATE steps the inverse's revert takes back to their place before — revertOf, the
// decision revert itself makes, over the rows as they are now (current) — neither one a created (its create goes to
// Trash) nor one its restores brought back (it was in the restored container before: its place goes back inside it).
// A row the engine will not take back (the container it was in gone, in Trash, below it now or too deep: returns)
// stays, and so does what is below it. Where the inverse, running over the rows as its earlier steps leave them, ends
// up deciding otherwise, holds() has the last word on the row itself, and a container is kept rather than trashed.
func movedBack(a Action, current map[uuid.UUID]*pb.Change, heights map[uuid.UUID]int) ([]uuid.UUID, error) {
	logs, created, restored := logsOf(a)
	rows := func(id uuid.UUID) protoreflect.Message { return rowOf(current[id]) }
	var out []uuid.UUID
	seen := map[uuid.UUID]bool{}
	for _, s := range a.Steps {
		l := logs[s.ID]
		if seen[s.ID] || created[s.ID] || restored[s.ID] || placePaths[l.kind] == nil {
			continue
		}
		seen[s.ID] = true
		last := l.steps[len(l.steps)-1]
		if a.Steps[last].Op != pb.Op_OP_UPDATE {
			continue
		}
		run := runOf(a, l.steps, last)
		before, after := rowOf(a.Steps[run[0]].Before), rowOf(a.Steps[run[len(run)-1]].After)
		if before == nil || after == nil {
			continue
		}
		r, err := revertOf(l.kind, s.ID, before, after, rows(s.ID), nil, nil, rows, heights[s.ID])
		if err != nil {
			return nil, err
		}
		if r.leaves(l.kind) {
			out = append(out, s.ID)
		}
	}
	return out, nil
}

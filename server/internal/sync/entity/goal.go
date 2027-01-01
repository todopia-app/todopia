package entity

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/goal"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// GoalRow is the row type of the goal entity.
type GoalRow struct{ goal.Goal }

// ID implements Row.
func (r GoalRow) ID() uuid.UUID { return r.Goal.ID }

// Kind implements Row.
func (GoalRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_GOAL }

// GoalCodec is the Entity of kind goal (goals spec §4.1): trashable, always the root of its trash batch (it has no
// parent), like a tag.
type GoalCodec struct{}

var goalMask = maskRules{
	allowed: set("title", "color", "unit", "prefix", "start_value", "start_date", "target_value", "deadline", "milestones", "sort_key",
		"measure", "why", "area"),
	owned: set("id", "workspace_id", "created_at", "updated_at", "deleted_at", "trash_batch_id"),
}

// Kind implements Entity.
func (GoalCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_GOAL }

func asGoal(r Row) (*goal.Goal, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case GoalRow:
		g := v.Goal
		return &g, nil
	default:
		return nil, wrongRow("goal", r)
	}
}

// GoalFromDB converts a stored row to a domain goal (the assistants' tools read goals by it, as tasks by TaskFromDB).
func GoalFromDB(r q.Goal) goal.Goal { return goalFromDB(r) }

func goalFromDB(r q.Goal) goal.Goal {
	g := goal.Goal{
		ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), Title: r.Title, Color: r.Color, Unit: r.Unit, Prefix: r.Prefix,
		StartValue: r.StartValue, StartDate: pbDatepg(r.StartDate), TargetValue: r.TargetValue, Deadline: pbDatepg(r.Deadline),
		SortKey: r.SortKey, Measure: goal.Measure(r.Measure), Why: r.Why, Area: r.Area, CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt),
		DeletedAt: goTSp(r.DeletedAt), TrashBatchID: goUUIDp(r.TrashBatchID),
	}
	if len(r.Milestones) > 0 {
		g.Milestones = r.Milestones
	}
	return g
}

// Load implements Entity.
func (GoalCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetGoal(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load goal: %w", err)
	}
	if goUUID(r.WorkspaceID) != ws {
		return nil, false, nil
	}
	return GoalRow{goalFromDB(r)}, true, nil
}

// Merge implements Entity. Milestones are replaced as a whole (spec §4.1).
func (GoalCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	g := goal.Goal{ID: id, WorkspaceID: ws}
	if !create {
		c, err := asGoal(cur)
		if err != nil {
			return nil, err
		}
		g = *c
	}
	if e := goalMask.check("goal", mask, create); e != nil {
		return nil, e
	}
	p, e := patchAs[*pb.Goal]("goal", patch, mask)
	if e != nil {
		return nil, e
	}
	for _, path := range mask {
		switch path {
		case "title":
			g.Title = p.GetTitle()
		case "color":
			g.Color = p.GetColor()
		case "unit":
			g.Unit = p.GetUnit()
		case "prefix":
			g.Prefix = p.GetPrefix()
		case "start_value":
			g.StartValue = p.GetStartValue()
		case "start_date":
			g.StartDate = p.GetStartDate()
		case "target_value":
			g.TargetValue = p.GetTargetValue()
		case "deadline":
			g.Deadline = p.GetDeadline()
		case "milestones":
			g.Milestones = slices.Clone(p.GetMilestones())
		case "sort_key":
			g.SortKey = p.GetSortKey()
		case "measure":
			m, e := measureFromPB(p.GetMeasure())
			if e != nil {
				return nil, e
			}
			g.Measure = m
		case "why":
			g.Why = p.GetWhy()
		case "area":
			g.Area = p.GetArea()
		}
	}
	return GoalRow{g}, nil
}

func measureFromPB(m pb.GoalMeasure) (goal.Measure, *planner.Error) {
	switch m {
	case pb.GoalMeasure_GOAL_MEASURE_UNSPECIFIED:
		return goal.MeasureNumber, nil
	case pb.GoalMeasure_GOAL_MEASURE_STEPS:
		return goal.MeasureSteps, nil
	}
	return "", planner.Reject(planner.CodeInvalid, "goal field \"measure\": unknown value %d", m)
}

func measureToPB(m goal.Measure) pb.GoalMeasure {
	if m == goal.MeasureSteps {
		return pb.GoalMeasure_GOAL_MEASURE_STEPS
	}
	return pb.GoalMeasure_GOAL_MEASURE_UNSPECIFIED
}

// SetTrash implements Entity.
func (GoalCodec) SetTrash(r Row, deletedAt *time.Time, batch *uuid.UUID, now time.Time) (Row, error) {
	g, err := asGoal(r)
	if err != nil || g == nil {
		return nil, errors.Join(err, errors.New("entity: SetTrash needs a goal row"))
	}
	if deletedAt != nil {
		d := micro(*deletedAt)
		deletedAt = &d
	}
	g.DeletedAt, g.TrashBatchID, g.UpdatedAt = deletedAt, batch, micro(now)
	return GoalRow{*g}, nil
}

// Validate implements Entity. The server cannot know a client's today (its zone), so a start date is bounded by the
// push's UTC date + 1 day (goal.Facts.ClientToday). The earliest live check-in is read only when an UPDATE moves the
// start date.
func (GoalCodec) Validate(ctx context.Context, tx pgx.Tx, ws uuid.UUID, prev, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asGoal(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs a goal row"))
	}
	p, err := asGoal(prev)
	if err != nil {
		return nil, err
	}
	qs := q.New(tx)
	f := goal.Facts{Prev: p}
	if op == planner.OpCreate || op == planner.OpUpdate {
		now = micro(now)
		n.UpdatedAt = now
		f.ClientToday = now.AddDate(0, 0, 1).Format(time.DateOnly)
		if op == planner.OpCreate {
			n.CreatedAt = now
			n.DeletedAt, n.TrashBatchID = nil, nil
			if p == nil {
				if _, err := qs.GetGoal(ctx, pgUUID(n.ID)); err == nil {
					return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.ID)
				} else if !errors.Is(err, pgx.ErrNoRows) {
					return nil, fmt.Errorf("check goal id: %w", err)
				}
			}
		}
		if op == planner.OpUpdate && p != nil && p.DeletedAt == nil && n.StartDate != p.StartDate {
			d, err := qs.EarliestLiveCheckinDate(ctx, pgUUID(n.ID))
			if err != nil {
				return nil, fmt.Errorf("earliest check-in of goal: %w", err)
			}
			f.EarliestCheckin = pbDatepg(d)
		}
		goal.Normalize(n)
	}
	if e := goal.Validate(*n, op, f); e != nil {
		return nil, e
	}
	if op == planner.OpDelete {
		if rej, err := checkDeleteBatch(ctx, tx, ws, n.TrashBatchID); err != nil {
			return nil, err
		} else if rej != nil {
			return nil, rej
		}
	}
	return GoalRow{*n}, nil
}

// MayCascade implements CascadeChecker: a DELETE trashes the goal's check-ins, a PURGE removes them and the links, an
// UPDATE that measures the goal by its steps from now on sends its done steps again.
func (GoalCodec) MayCascade(prev, next Row, op planner.Op) bool {
	return op == planner.OpDelete || op == planner.OpPurge || (op == planner.OpUpdate && turnsToSteps(prev, next))
}

func turnsToSteps(prev, next Row) bool {
	p, ok := prev.(GoalRow)
	n, ok2 := next.(GoalRow)
	return ok && ok2 && p.Measure != goal.MeasureSteps && n.Measure == goal.MeasureSteps
}

// Cascade implements Entity (goals spec §4.4). A DELETE trashes the goal's live check-ins in its batch (OpDelete); its
// tasks keep goal_id. A PURGE hard-deletes every check-in of the goal (before it: goal_checkin.goal_id has no ON DELETE
// action) and clears goal_id on every task and list linked to it, live or trashed (OpUpdate), so no link dangles forever.
// An UPDATE that turns a number into steps sends the goal's done steps again as they are (OpUpdate, ADR 0100): a device
// counts the steps it holds, and one done more than 90 days ago may be in its archive only; a change brings it out.
func (GoalCodec) Cascade(ctx context.Context, tx pgx.Tx, ws uuid.UUID, prev, next Row, op planner.Op) ([]Out, error) {
	n, err := asGoal(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Cascade needs a goal row"))
	}
	qs := q.New(tx)
	switch op {
	case planner.OpDelete:
		if n.DeletedAt == nil {
			return nil, errors.New("entity: goal delete cascade needs a trashed goal row")
		}
		live, err := qs.LiveGoalCheckinsByGoal(ctx, pgUUID(n.ID))
		if err != nil {
			return nil, fmt.Errorf("live check-ins of goal: %w", err)
		}
		rows, err := checkinRows(live, ws)
		if err != nil {
			return nil, err
		}
		for i, r := range rows {
			c := r.(GoalCheckinRow)
			c.DeletedAt, c.TrashBatchID, c.UpdatedAt = n.DeletedAt, n.TrashBatchID, n.UpdatedAt
			rows[i] = c
		}
		return outs(rows, planner.OpDelete), nil
	case planner.OpPurge:
		now, err := pushNow(ctx)
		if err != nil {
			return nil, err
		}
		return goalPurgeRows(ctx, qs, ws, n.ID, micro(now))
	case planner.OpUpdate:
		if !turnsToSteps(prev, next) {
			return nil, nil
		}
		return doneStepRows(ctx, qs, ws, n.ID)
	}
	return nil, nil
}

// doneStepRows are a goal's live done steps as they are stored (OpUpdate).
func doneStepRows(ctx context.Context, qs *q.Queries, ws, id uuid.UUID) ([]Out, error) {
	steps, err := qs.DoneStepsByGoal(ctx, pgUUID(id))
	if err != nil {
		return nil, fmt.Errorf("done steps of goal: %w", err)
	}
	out := make([]Out, 0, len(steps))
	for _, r := range steps {
		if goUUID(r.WorkspaceID) != ws {
			return nil, fmt.Errorf("task %s of workspace %s is linked to goal %s of workspace %s", goUUID(r.ID), goUUID(r.WorkspaceID), id, ws)
		}
		t, err := TaskFromDB(r)
		if err != nil {
			return nil, err
		}
		out = append(out, Out{Row: TaskRow{Task: t}, Op: planner.OpUpdate})
	}
	return out, nil
}

// goalPurgeRows returns what a goal's purge writes before the goal itself: every check-in of the goal (OpPurge) and
// every task and every list linked to it with goal_id cleared and updated_at = now (OpUpdate). A row of another workspace is corrupt
// data and an infrastructure error.
func goalPurgeRows(ctx context.Context, qs *q.Queries, ws, id uuid.UUID, now time.Time) ([]Out, error) {
	stored, err := qs.GoalCheckinsByGoal(ctx, pgUUID(id))
	if err != nil {
		return nil, fmt.Errorf("check-ins of goal: %w", err)
	}
	checkins, err := checkinRows(stored, ws)
	if err != nil {
		return nil, err
	}
	linked, err := qs.TasksByGoal(ctx, pgUUID(id))
	if err != nil {
		return nil, fmt.Errorf("tasks of goal: %w", err)
	}
	out := outs(checkins, planner.OpPurge)
	for _, r := range linked {
		if goUUID(r.WorkspaceID) != ws {
			return nil, fmt.Errorf("task %s of workspace %s is linked to goal %s of workspace %s", goUUID(r.ID), goUUID(r.WorkspaceID), id, ws)
		}
		t, err := TaskFromDB(r)
		if err != nil {
			return nil, err
		}
		t.GoalID, t.UpdatedAt = nil, now
		out = append(out, Out{Row: TaskRow{Task: t}, Op: planner.OpUpdate})
	}
	lists, err := qs.ListsByGoal(ctx, pgUUID(id))
	if err != nil {
		return nil, fmt.Errorf("lists of goal: %w", err)
	}
	for _, r := range lists { // a list's default goal (ADR 0076), live or trashed
		if goUUID(r.WorkspaceID) != ws {
			return nil, fmt.Errorf("list %s of workspace %s is linked to goal %s of workspace %s", goUUID(r.ID), goUUID(r.WorkspaceID), id, ws)
		}
		l, err := listFromDB(r)
		if err != nil {
			return nil, err
		}
		l.GoalID, l.UpdatedAt = nil, now
		out = append(out, Out{Row: ListRow{List: l}, Op: planner.OpUpdate})
	}
	return out, nil
}

// Write implements Entity.
func (c GoalCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter.
func (GoalCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error {
	g, err := asGoal(r)
	if err != nil || g == nil {
		return errors.Join(err, errors.New("entity: Write needs a goal row"))
	}
	if op == planner.OpPurge {
		if err := qs.DeleteGoal(ctx, pgUUID(g.ID)); err != nil {
			return fmt.Errorf("purge goal: %w", err)
		}
		return nil
	}
	if g.CreatedAt.IsZero() || g.UpdatedAt.IsZero() {
		return errors.New("entity: goal row has no created_at/updated_at")
	}
	start, err := pgDate(g.StartDate)
	if err != nil || !start.Valid {
		return errors.Join(err, fmt.Errorf("entity: goal %s has no start_date", g.ID))
	}
	deadline, err := pgDate(g.Deadline)
	if err != nil {
		return err
	}
	measure := g.Measure
	if measure == "" {
		measure = goal.MeasureNumber
	}
	milestones := g.Milestones
	if milestones == nil {
		milestones = []float64{} // the column is NOT NULL; pgx writes a nil slice as NULL
	}
	if !existed {
		err = qs.InsertGoal(ctx, q.InsertGoalParams{
			ID: pgUUID(g.ID), WorkspaceID: pgUUID(g.WorkspaceID), Title: g.Title, Color: g.Color, Unit: g.Unit, Prefix: g.Prefix,
			StartValue: g.StartValue, StartDate: start, TargetValue: g.TargetValue, Deadline: deadline, Milestones: milestones,
			SortKey: g.SortKey, CreatedAt: pgTS(g.CreatedAt), UpdatedAt: pgTS(g.UpdatedAt), Measure: string(measure), Why: g.Why, Area: g.Area,
		})
	} else {
		err = qs.UpdateGoal(ctx, q.UpdateGoalParams{
			ID: pgUUID(g.ID), Title: g.Title, Color: g.Color, Unit: g.Unit, Prefix: g.Prefix,
			StartValue: g.StartValue, StartDate: start, TargetValue: g.TargetValue, Deadline: deadline, Milestones: milestones,
			SortKey: g.SortKey, UpdatedAt: pgTS(g.UpdatedAt), DeletedAt: pgTSp(g.DeletedAt), TrashBatchID: pgUUIDp(g.TrashBatchID),
			Measure: string(measure), Why: g.Why, Area: g.Area,
		})
	}
	if err != nil {
		return fmt.Errorf("write goal: %w", err)
	}
	return nil
}

// pgDate converts a validated YYYY-MM-DD date ("" = NULL).
func pgDate(s string) (pgtype.Date, error) {
	if s == "" {
		return pgtype.Date{}, nil
	}
	t, err := time.Parse(time.DateOnly, s)
	if err != nil {
		return pgtype.Date{}, fmt.Errorf("entity: date %q: %w", s, err)
	}
	return pgtype.Date{Time: t, Valid: true}, nil
}

// Encode implements Entity.
func (GoalCodec) Encode(r Row) ([]byte, error) {
	g, err := asGoal(r)
	if err != nil || g == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a goal row"))
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(ToPBGoal(*g))
}

// EncodeChange implements ChangeEncoder.
func (GoalCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	g, err := asGoal(r)
	if err != nil || g == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a goal row"))
	}
	m := ToPBGoal(*g)
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_Goal{Goal: m}
	return b, nil
}

// Restore implements Entity. A goal batch holds the one goal and the check-ins its DELETE trashed; the restore returns
// the goal, then its check-ins. Its tasks kept goal_id, so their links come back as they were.
func (GoalCodec) Restore(ctx context.Context, tx pgx.Tx, ws, id, batch uuid.UUID, now time.Time) ([]Row, *planner.Error, error) {
	b, err := loadBatch(ctx, tx, ws, batch)
	if err != nil {
		return nil, nil, err
	}
	if b.empty() {
		return nil, planner.Reject(planner.CodeNotFound, "trash batch %s not found", batch), nil
	}
	var root *goal.Goal
	for i := range b.goals {
		if b.goals[i].ID == id {
			root = &b.goals[i]
		}
	}
	if root == nil {
		return nil, planner.Reject(planner.CodeInvalid, "goal %s is not part of trash batch %s", id, batch), nil
	}
	if roots := b.roots(); len(roots) != 1 || roots[0] != id {
		return nil, planner.Reject(planner.CodeInvalid, "goal %s is not the only root of trash batch %s", id, batch), nil
	}
	now = micro(now)
	g := *root
	g.DeletedAt, g.TrashBatchID, g.UpdatedAt = nil, nil, now
	out := []Row{GoalRow{g}}
	for _, c := range b.checkins {
		if c.GoalID != id {
			return nil, nil, fmt.Errorf("trash batch %s holds check-in %s of another goal %s", batch, c.ID, c.GoalID)
		}
		c.DeletedAt, c.TrashBatchID, c.UpdatedAt = nil, nil, now
		out = append(out, GoalCheckinRow{c})
	}
	return out, nil, nil
}

// ToPBGoal converts a domain goal to its protocol message.
func ToPBGoal(g goal.Goal) *pb.Goal {
	return &pb.Goal{
		Id: g.ID.String(), WorkspaceId: g.WorkspaceID.String(), Title: g.Title, Color: g.Color, Unit: g.Unit, Prefix: g.Prefix,
		StartValue: g.StartValue, StartDate: g.StartDate, TargetValue: g.TargetValue, Deadline: g.Deadline,
		Milestones: g.Milestones, SortKey: g.SortKey, Measure: measureToPB(g.Measure), Why: g.Why, Area: g.Area, CreatedAt: pbTSv(g.CreatedAt), UpdatedAt: pbTSv(g.UpdatedAt),
		DeletedAt: pbTS(g.DeletedAt), TrashBatchId: pbUUIDp(g.TrashBatchID),
	}
}

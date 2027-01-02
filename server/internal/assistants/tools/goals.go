package tools

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/goal"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

// toolGetGoals is get_goals' name.
const toolGetGoals = "get_goals"

// getGoalsIn is get_goals' input.
type getGoalsIn struct {
	Goal string `json:"goal,omitempty" jsonschema:"One goal's id or title: only it, with the numbers logged on it."`
}

// CheckinOut is a number logged on a goal.
type CheckinOut struct {
	ID    string  `json:"id"`
	Date  string  `json:"date"`
	Value float64 `json:"value"`
}

// GoalOut is a goal as the tools answer it.
type GoalOut struct {
	ID         string    `json:"id"`
	Title      string    `json:"title"`
	Why        string    `json:"why,omitempty" jsonschema:"Its description in the person's words: what they mean by it, why they want it."`
	Area       string    `json:"area,omitempty" jsonschema:"The life area it belongs to: body, mind, work, money, home, social or growth; absent without one."`
	Measure    string    `json:"measure" jsonschema:"number: it moves from start to target; steps: it is as far as its done tasks are of all its tasks."`
	Start      float64   `json:"start" jsonschema:"The number it starts from; 0 by steps."`
	Current    float64   `json:"current" jsonschema:"The number it is at: the last one the person logged, else its start; by steps, how many are done."`
	Target     float64   `json:"target" jsonschema:"The number it is reached at; below the start for a goal that goes down; by steps, how many there are (a repeating one never ends and is not counted)."`
	Percent    int       `json:"percent" jsonschema:"How far from the start to the target it is, 0 to 100."`
	Prefix     string    `json:"prefix,omitempty" jsonschema:"Written before its numbers ($)."`
	Unit       string    `json:"unit,omitempty" jsonschema:"Written after its numbers (km, customers)."`
	StartDate  string    `json:"start_date" jsonschema:"The day it starts, YYYY-MM-DD."`
	Deadline   string    `json:"deadline,omitempty" jsonschema:"The day it is to be reached by, YYYY-MM-DD; absent without one."`
	Milestones []float64 `json:"milestones" jsonschema:"The numbers marked on the way, from the start toward the target."`
	Color      string    `json:"color"`
	OpenSteps  int64     `json:"open_steps" jsonschema:"How many tasks to do are its steps."`
	DoneSteps  int64     `json:"done_steps" jsonschema:"How many done tasks are its steps."`
	Pinned     bool      `json:"pinned,omitempty" jsonschema:"Whether it shows in the top bar."`
	// Log is filled for the one goal a call names.
	Log []CheckinOut `json:"log,omitempty" jsonschema:"The last 100 numbers logged on it, the latest first; only when the call names the goal."`
}

type getGoalsOut struct {
	Goals []GoalOut `json:"goals" jsonschema:"The person's goals, in their order."`
}

func addGetGoals(s *mcp.Server, t *toolset) {
	add(s, t, readTool(toolGetGoals, "Goals",
		"The person's goals, in their order: each measured by a number moving from a start to a target (customers, kilometres, "+
			"money saved) or by its steps, the tasks linked to it; with where it is, its description (why), its life area, "+
			"deadline and milestones, and how many tasks are its steps. Name one to get the numbers logged on it too. Use the ids it "+
			"returns to name a goal to the other tools."), t.getGoals)
}

const maxLog = 100

func (t *toolset) getGoals(ctx context.Context, c Caller, in getGoalsIn) (getGoalsOut, error) {
	one := uuid.Nil
	if strings.TrimSpace(in.Goal) != "" {
		b, err := t.readGoals(ctx, c.WorkspaceID)
		if err != nil {
			return getGoalsOut{}, fmt.Errorf("%s: %w", toolGetGoals, err)
		}
		g, err := b.find(in.Goal)
		if err != nil {
			return getGoalsOut{}, &refusal{msg: upperFirst(err.Error()) + "."}
		}
		one = g.ID
	}
	pinned, err := t.pinnedGoals(ctx, c)
	if err != nil {
		return getGoalsOut{}, fmt.Errorf("%s: %w", toolGetGoals, err)
	}
	rows, err := t.q.AssistantGoals(ctx, pgUUID(c.WorkspaceID))
	if err != nil {
		return getGoalsOut{}, fmt.Errorf("%s: %w", toolGetGoals, err)
	}
	out := getGoalsOut{Goals: make([]GoalOut, 0, len(rows))}
	for _, r := range rows {
		if one != uuid.Nil && r.Goal.ID.Bytes != one {
			continue
		}
		o := goalOutOf(entity.GoalFromDB(r.Goal), r.CurrentValue)
		o.Pinned = slices.Contains(pinned, o.ID)
		o.OpenSteps, o.DoneSteps = r.OpenSteps, r.DoneSteps
		if r.Goal.Measure == string(goal.MeasureSteps) {
			o.countSteps(r.DoneSteps, r.OpenSteps-r.RepeatingSteps)
		}
		out.Goals = append(out.Goals, o)
	}
	if one != uuid.Nil && len(out.Goals) == 1 {
		log, err := t.q.AssistantGoalCheckins(ctx, q.AssistantGoalCheckinsParams{WorkspaceID: pgUUID(c.WorkspaceID), GoalID: pgUUID(one), RowLimit: maxLog})
		if err != nil {
			return getGoalsOut{}, fmt.Errorf("%s: check-ins: %w", toolGetGoals, err)
		}
		for _, r := range log {
			out.Goals[0].Log = append(out.Goals[0].Log, CheckinOut{ID: uuid.UUID(r.ID.Bytes).String(), Date: r.Date.Time.Format(time.DateOnly), Value: r.Value})
		}
	}
	return out, nil
}

// pinnedGoals are the ids of the goals in the top bar, none without a settings row.
func (t *toolset) pinnedGoals(ctx context.Context, c Caller) ([]string, error) {
	row, err := t.q.AssistantSettings(ctx, q.AssistantSettingsParams{WorkspaceID: pgUUID(c.WorkspaceID), UserID: pgUUID(c.UserID)})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("settings: %w", err)
	}
	s, err := entity.UserSettingsToPB(row)
	if err != nil {
		return nil, err
	}
	return pinnedOf(s), nil
}

// pinnedOf is what the two fields say together (proto: UserSettings.pinned_goal_ids; the web's pinnedGoalIds): one written
// alone by an older client is the only one.
func pinnedOf(s *pb.UserSettings) []string {
	first := ""
	if len(s.PinnedGoalIds) > 0 {
		first = s.PinnedGoalIds[0]
	}
	switch s.PinnedGoalId {
	case first:
		return slices.Clone(s.PinnedGoalIds)
	case "":
		return nil
	}
	return []string{s.PinnedGoalId}
}

// countSteps writes o's numbers as its steps are: done of done and open, those that end.
func (o *GoalOut) countSteps(done, open int64) {
	o.Start, o.Current, o.Target = 0, float64(done), float64(done+open)
	o.Prefix, o.Unit, o.Milestones, o.Percent = "", "", []float64{}, 0
	if all := done + open; all > 0 {
		o.Percent = int(100 * done / all)
	}
}

// goalOutOf is g at the number current as an answer's goal, its steps not counted.
func goalOutOf(g goal.Goal, current float64) GoalOut {
	o := GoalOut{ID: g.ID.String(), Title: g.Title, Why: g.Why, Area: g.Area, Measure: string(g.Measure), Start: g.StartValue, Current: current, Target: g.TargetValue, Prefix: g.Prefix, Unit: g.Unit,
		StartDate: g.StartDate, Deadline: g.Deadline, Milestones: g.Milestones, Color: g.Color}
	if o.Milestones == nil {
		o.Milestones = []float64{}
	}
	if span := g.TargetValue - g.StartValue; span != 0 { // the planner refuses a goal without a span
		o.Percent = int(math.Floor(100 * min(1, max(0, (current-g.StartValue)/span))))
	}
	return o
}

// goalIDOf is id as an answer writes a task's goal, empty for none.
func goalIDOf(id *uuid.UUID) string {
	if id == nil {
		return ""
	}
	return id.String()
}

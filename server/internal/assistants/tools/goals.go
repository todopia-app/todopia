package tools

import (
	"context"
	"fmt"
	"math"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/goal"
	"todopia/server/internal/sync/entity"
)

// toolGetGoals is get_goals' name.
const toolGetGoals = "get_goals"

// getGoalsIn takes nothing.
type getGoalsIn struct{}

// GoalOut is a goal as the tools answer it.
type GoalOut struct {
	ID         string    `json:"id"`
	Title      string    `json:"title"`
	Start      float64   `json:"start" jsonschema:"The number it starts from."`
	Current    float64   `json:"current" jsonschema:"The number it is at: the last one the person logged, else its start."`
	Target     float64   `json:"target" jsonschema:"The number it is reached at; below the start for a goal that goes down."`
	Percent    int       `json:"percent" jsonschema:"How far from the start to the target it is, 0 to 100."`
	Prefix     string    `json:"prefix,omitempty" jsonschema:"Written before its numbers ($)."`
	Unit       string    `json:"unit,omitempty" jsonschema:"Written after its numbers (km, customers)."`
	StartDate  string    `json:"start_date" jsonschema:"The day it starts, YYYY-MM-DD."`
	Deadline   string    `json:"deadline,omitempty" jsonschema:"The day it is to be reached by, YYYY-MM-DD; absent without one."`
	Milestones []float64 `json:"milestones" jsonschema:"The numbers marked on the way, from the start toward the target."`
	Color      string    `json:"color"`
	OpenSteps  int64     `json:"open_steps" jsonschema:"How many tasks to do are its steps."`
	DoneSteps  int64     `json:"done_steps" jsonschema:"How many done tasks are its steps."`
}

type getGoalsOut struct {
	Goals []GoalOut `json:"goals" jsonschema:"The person's goals, in their order."`
}

func addGetGoals(s *mcp.Server, t *toolset) {
	add(s, t, readTool(toolGetGoals, "Goals",
		"The person's goals, in their order: each a number moving from a start to a target (customers, kilometres, money "+
			"saved), with the number it is at, its deadline and milestones, and how many tasks are its steps. Use the ids it "+
			"returns to name a goal to the other tools."), t.getGoals)
}

func (t *toolset) getGoals(ctx context.Context, c Caller, _ getGoalsIn) (getGoalsOut, error) {
	rows, err := t.q.AssistantGoals(ctx, pgUUID(c.WorkspaceID))
	if err != nil {
		return getGoalsOut{}, fmt.Errorf("%s: %w", toolGetGoals, err)
	}
	out := getGoalsOut{Goals: make([]GoalOut, 0, len(rows))}
	for _, r := range rows {
		o := goalOutOf(entity.GoalFromDB(r.Goal), r.CurrentValue)
		o.OpenSteps, o.DoneSteps = r.OpenSteps, r.DoneSteps
		out.Goals = append(out.Goals, o)
	}
	return out, nil
}

// goalOutOf is g at the number current as an answer's goal, its steps not counted.
func goalOutOf(g goal.Goal, current float64) GoalOut {
	o := GoalOut{ID: g.ID.String(), Title: g.Title, Start: g.StartValue, Current: current, Target: g.TargetValue, Prefix: g.Prefix, Unit: g.Unit,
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

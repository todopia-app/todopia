package tools

import (
	"github.com/google/uuid"

	"todopia/server/internal/planner/list"
	"todopia/server/internal/platform/db/q"
)

// listGoals answers the default goal of the tasks a call puts in a list (ADR 0076): the list's own live goal, else
// the nearest ancestor list's, as the web's listGoal.
type listGoals struct {
	parent map[uuid.UUID]*uuid.UUID
	goal   map[uuid.UUID]uuid.UUID
}

func newListGoals(rows []q.AssistantListNamesRow) listGoals {
	g := listGoals{parent: map[uuid.UUID]*uuid.UUID{}, goal: map[uuid.UUID]uuid.UUID{}}
	for _, r := range rows {
		id := uuid.UUID(r.ID.Bytes)
		g.parent[id] = nil
		if r.ParentID.Valid {
			p := uuid.UUID(r.ParentID.Bytes)
			g.parent[id] = &p
		}
		if r.LiveGoalID.Valid {
			g.goal[id] = r.LiveGoalID.Bytes
		}
	}
	return g
}

// of is the default goal of list id; nil for none.
func (g listGoals) of(id uuid.UUID) *uuid.UUID { return list.DefaultGoal(id, g.parent, g.goal) }

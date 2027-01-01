package tools

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/platform/db/q"
)

// getListsIn takes nothing.
type getListsIn struct{}

type listOut struct {
	ID                    string `json:"id"`
	Name                  string `json:"name"`
	Color                 string `json:"color,omitempty" jsonschema:"The list's colour: blue, green, red, orange, purple, pink, amber or neutral; absent when it has none."`
	ParentID              string `json:"parent_id,omitempty" jsonschema:"The list it is nested in; absent at the top level."`
	Depth                 int    `json:"depth" jsonschema:"0 at the top level, one more for each level of nesting."`
	OpenTasksWithSubtasks int64  `json:"open_tasks_with_subtasks" jsonschema:"Its tasks to do, subtasks included, so it can be more than the number the app shows next to the list (top-level tasks only); done, won't do, backlog tasks, notes and Trash are not counted."`
	GoalID                string `json:"goal_id,omitempty" jsonschema:"The goal a task put into it becomes a step of (get_goals); absent when it has none."`
	Inbox                 bool   `json:"inbox,omitempty" jsonschema:"True for the Inbox, where tasks without a list go. It cannot be renamed, nested or moved to Trash."`
}

type tagOut struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color,omitempty" jsonschema:"The tag's colour, as a list's; absent when it has none."`
}

type getListsOut struct {
	Lists []listOut `json:"lists" jsonschema:"The Inbox first, then every list in the person's order, each nested list right after its parent."`
	Tags  []tagOut  `json:"tags" jsonschema:"Every tag, in the person's order."`
}

func addGetLists(s *mcp.Server, t *toolset) {
	add(s, t, readTool("get_lists", "Lists and tags",
		"The person's lists as a tree, the Inbox first, each with its colour and how many tasks it has to do "+
			"(subtasks included, so it can be more than the number the app shows next to the list), and their tags. "+
			"Use the ids it returns to name a list or a tag to the other tools."), t.getLists)
}

func (t *toolset) getLists(ctx context.Context, c Caller, _ getListsIn) (getListsOut, error) {
	ws := pgUUID(c.WorkspaceID)
	lists, err := t.q.AssistantLists(ctx, ws)
	if err != nil {
		return getListsOut{}, fmt.Errorf("get_lists: lists: %w", err)
	}
	tags, err := t.q.AssistantTags(ctx, ws)
	if err != nil {
		return getListsOut{}, fmt.Errorf("get_lists: tags: %w", err)
	}
	out := getListsOut{Lists: listTree(lists), Tags: make([]tagOut, 0, len(tags))}
	for _, g := range tags {
		out.Tags = append(out.Tags, tagOut{ID: uuid.UUID(g.ID.Bytes).String(), Name: g.Name, Color: g.Color})
	}
	return out, nil
}

// listTree orders rows (the live lists, in sort order) as the person's tree: the Inbox first, then each top-level list
// followed by its subtree, children in sort order. A list whose parent is not among rows (bad synced data) stands at
// the top level; a cycle, which the planner never lets in, is never entered.
func listTree(rows []q.AssistantListsRow) []listOut {
	live := make(map[uuid.UUID]bool, len(rows))
	for _, r := range rows {
		live[r.ID.Bytes] = true
	}
	children := make(map[uuid.UUID][]int)
	roots := make([]int, 0, len(rows))
	for i, r := range rows {
		switch {
		case r.ParentID.Valid && live[r.ParentID.Bytes] && r.ParentID.Bytes != r.ID.Bytes:
			children[r.ParentID.Bytes] = append(children[r.ParentID.Bytes], i)
		case r.Kind == "inbox":
			roots = append([]int{i}, roots...)
		default:
			roots = append(roots, i)
		}
	}
	out := make([]listOut, 0, len(rows))
	seen := make(map[uuid.UUID]bool, len(rows))
	var walk func(i, depth int)
	walk = func(i, depth int) {
		r := rows[i]
		id := uuid.UUID(r.ID.Bytes)
		if seen[id] {
			return
		}
		seen[id] = true
		l := listOut{ID: id.String(), Name: r.Name, Color: r.Color, Depth: depth, OpenTasksWithSubtasks: r.OpenTasks, Inbox: r.Kind == "inbox"}
		if depth > 0 {
			l.ParentID = uuid.UUID(r.ParentID.Bytes).String()
		}
		if r.GoalID.Valid {
			l.GoalID = uuid.UUID(r.GoalID.Bytes).String()
		}
		out = append(out, l)
		for _, c := range children[id] {
			walk(c, depth+1)
		}
	}
	for _, i := range roots {
		walk(i, 0)
	}
	return out
}

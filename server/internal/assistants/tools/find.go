package tools

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/sync/entity"
)

const (
	findPageSize = 50
	findMaxLimit = 100
	findMaxPage  = 10000
	findMaxText  = 200
)

type findIn struct {
	Text      string `json:"text,omitempty" jsonschema:"Words to look for in the title or the description, in any case."`
	List      string `json:"list,omitempty" jsonschema:"A list's id or name (get_lists): only the tasks in it, not those in the lists nested in it."`
	Tag       string `json:"tag,omitempty" jsonschema:"A tag's name or id: only the tasks that have it."`
	Status    string `json:"status,omitempty" jsonschema:"todo, done, wont_do, note or backlog; any when absent."`
	Priority  string `json:"priority,omitempty" jsonschema:"high, medium, low or none; any when absent."`
	Scheduled *bool  `json:"scheduled,omitempty" jsonschema:"true: only tasks with a date; false: only tasks without one."`
	From      string `json:"from,omitempty" jsonschema:"Only tasks scheduled on or after this day (YYYY-MM-DD); a repeating task counts by its current occurrence (get_agenda shows every occurrence)."`
	To        string `json:"to,omitempty" jsonschema:"Only tasks scheduled on or before this day (YYYY-MM-DD)."`
	Page      int    `json:"page,omitempty" jsonschema:"1 for the first page (the default), then the next_page an answer gives."`
	Limit     int    `json:"limit,omitempty" jsonschema:"Tasks per page, 1 to 100; 50 when absent."`
	Zone      string `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) for the days and times, when the person says where they are; theirs when absent."`
}

type findOut struct {
	Zone     string    `json:"zone" jsonschema:"The IANA time zone every time in this result is in."`
	ZoneNote string    `json:"zone_note,omitempty" jsonschema:"Set when the person's time zone is not known."`
	Tasks    []TaskOut `json:"tasks" jsonschema:"The matching tasks, newest first."`
	Page     int       `json:"page"`
	NextPage int       `json:"next_page,omitempty" jsonschema:"The page to ask for next; absent on the last page."`
}

func addFindTasks(s *mcp.Server, t *toolset) {
	add(s, t, readTool("find_tasks", "Find tasks",
		"The person's tasks that match every filter given (none: all of them), newest first, a page at a time: by words "+
			"in the title or description, list, tag, status, priority, with or without a date, or a date range. "+
			"Subtasks are included and name their parent; tasks in Trash are not."), t.findTasks)
}

var statuses = map[string]bool{"todo": true, "done": true, "wont_do": true, "note": true, "backlog": true}

func (t *toolset) findTasks(ctx context.Context, c Caller, in findIn) (findOut, error) {
	page, limit := max(in.Page, 1), in.Limit
	if limit == 0 {
		limit = findPageSize
	}
	switch {
	case in.Page < 0 || in.Page > findMaxPage:
		return findOut{}, &refusal{msg: fmt.Sprintf("page must be 1 to %d.", findMaxPage)}
	case limit < 1 || limit > findMaxLimit:
		return findOut{}, &refusal{msg: fmt.Sprintf("limit must be 1 to %d tasks.", findMaxLimit)}
	}
	ws := pgUUID(c.WorkspaceID)
	p := q.AssistantFindTasksParams{WorkspaceID: ws, ListIds: []pgtype.UUID{}, TagIds: []pgtype.UUID{},
		RowLimit: int32(limit + 1), RowOffset: int32((page - 1) * limit)}

	text := strings.TrimSpace(in.Text)
	switch {
	case utf8.RuneCountInString(text) > findMaxText:
		return findOut{}, &refusal{msg: fmt.Sprintf("text can be at most %d characters.", findMaxText)}
	case strings.ContainsRune(text, 0):
		return findOut{}, &refusal{msg: "text holds a character todopia cannot search for."}
	case text != "":
		p.Pattern = pgtype.Text{String: "%" + likeEscaper.Replace(text) + "%", Valid: true}
	}
	if in.Status != "" {
		if !statuses[in.Status] {
			return findOut{}, &refusal{msg: "status must be one of todo, done, wont_do, note, backlog."}
		}
		p.Status = pgtype.Text{String: in.Status, Valid: true}
	}
	if in.Priority != "" {
		n := -1
		for i, name := range priorities {
			if name == in.Priority {
				n = i
			}
		}
		if n < 0 {
			return findOut{}, &refusal{msg: "priority must be one of high, medium, low, none."}
		}
		p.Priority = pgtype.Int2{Int16: int16(n), Valid: true}
	}
	if in.Scheduled != nil {
		p.Scheduled = pgtype.Bool{Bool: *in.Scheduled, Valid: true}
	}
	if in.List != "" {
		lists, err := t.q.AssistantListNames(ctx, ws)
		if err != nil {
			return findOut{}, fmt.Errorf("find_tasks: lists: %w", err)
		}
		for _, l := range lists {
			if named(in.List, l.ID, l.Name) {
				p.ListIds = append(p.ListIds, l.ID)
			}
		}
		if len(p.ListIds) == 0 {
			return findOut{}, &refusal{msg: fmt.Sprintf("No list is called or has the id “%s”. get_lists shows the lists.", in.List)}
		}
	}
	if in.Tag != "" {
		tags, err := t.q.AssistantTags(ctx, ws)
		if err != nil {
			return findOut{}, fmt.Errorf("find_tasks: tags: %w", err)
		}
		for _, g := range tags {
			if named(in.Tag, g.ID, g.Name) {
				p.TagIds = append(p.TagIds, g.ID)
			}
		}
		if len(p.TagIds) == 0 {
			return findOut{}, &refusal{msg: fmt.Sprintf("No tag is called or has the id “%s”. get_lists shows the tags.", in.Tag)}
		}
	}

	z, err := t.readZone(ctx, c, in.Zone)
	if err != nil {
		return findOut{}, fmt.Errorf("find_tasks: %w", err)
	}
	if in.From != "" || in.To != "" {
		// An open end reaches as far as any stored date.
		from, to := recurrence.DayOf(1, 1, 1), recurrence.DayOf(9999, 12, 31)
		if in.From != "" {
			if from, err = dayArg("from", in.From); err != nil {
				return findOut{}, err
			}
		}
		if in.To != "" {
			if to, err = dayArg("to", in.To); err != nil {
				return findOut{}, err
			}
		}
		if to < from {
			return findOut{}, &refusal{msg: "The range ends before it starts: to must be on or after from."}
		}
		p.InRange, p.FromDate, p.ToDate = true, pgDate(from), pgDate(to)
		p.StartAt, p.EndAt = pgTime(series.AtWall(from, 0, z.Loc)), pgTime(series.AtWall(to+1, 0, z.Loc))
	}

	rows, err := t.q.AssistantFindTasks(ctx, p)
	if err != nil {
		return findOut{}, fmt.Errorf("find_tasks: %w", err)
	}
	out := findOut{Zone: z.Name, ZoneNote: z.Note, Tasks: make([]TaskOut, 0, min(len(rows), limit)), Page: page}
	if len(rows) > limit {
		rows, out.NextPage = rows[:limit], page+1
	}
	for _, r := range rows {
		tk, err := entity.TaskFromDB(r.Task)
		if err != nil {
			return findOut{}, fmt.Errorf("find_tasks: %w", err)
		}
		out.Tasks = append(out.Tasks, newTaskOut(tk, r.ListName, r.Subtasks, z.Loc))
	}
	tasks := make([]*TaskOut, len(out.Tasks))
	for i := range out.Tasks {
		tasks[i] = &out.Tasks[i]
	}
	if err := t.withTags(ctx, c.WorkspaceID, tasks...); err != nil {
		return findOut{}, fmt.Errorf("find_tasks: %w", err)
	}
	return out, nil
}

// likeEscaper makes text a literal inside an ILIKE pattern (the default escape character is the backslash).
var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// named reports whether arg names the row: its id, or its name in any case.
func named(arg string, id pgtype.UUID, name string) bool {
	u, err := uuid.Parse(arg)
	return (err == nil && u == uuid.UUID(id.Bytes)) || strings.EqualFold(strings.TrimSpace(arg), name)
}

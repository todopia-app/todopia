package tools

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/attachment"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/sync/entity"
)

type getTaskIn struct {
	ID   string `json:"id" jsonschema:"The task's id, as find_tasks or get_agenda gave it."`
	Zone string `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) for its times, when the person says where they are; theirs when absent."`
}

type getTaskOut struct {
	Zone        string    `json:"zone" jsonschema:"The IANA time zone every time in this result is in."`
	ZoneNote    string    `json:"zone_note,omitempty" jsonschema:"Set when the person's time zone is not known."`
	Task        TaskOut   `json:"task"`
	Subtasks    []TaskOut `json:"subtasks" jsonschema:"Its subtasks not in Trash, in the person's order; each one's own are counted in its subtasks."`
	Attachments []string  `json:"attachments" jsonschema:"The names of the files its description shows (their content cannot be read)."`
}

// errNoTask answers an id that names no task of the caller's: made up, malformed or another account's alike.
var errNoTask error = &refusal{msg: "No task has that id. find_tasks and get_agenda give the ids."}

func addGetTask(s *mcp.Server, t *toolset) {
	add(s, t, readTool("get_task", "Task",
		"One task in full: its description, subtasks, tags, reminders, how it repeats in words, and the names of the "+
			"files attached to it."), t.getTask)
}

func (t *toolset) getTask(ctx context.Context, c Caller, in getTaskIn) (getTaskOut, error) {
	id, err := uuid.Parse(in.ID)
	if err != nil {
		return getTaskOut{}, errNoTask
	}
	ws := pgUUID(c.WorkspaceID)
	row, err := t.q.AssistantTask(ctx, q.AssistantTaskParams{ID: pgUUID(id), WorkspaceID: ws})
	if errors.Is(err, pgx.ErrNoRows) {
		return getTaskOut{}, errNoTask
	}
	if err != nil {
		return getTaskOut{}, fmt.Errorf("get_task: %w", err)
	}
	if row.Task.DeletedAt.Valid {
		return getTaskOut{}, &refusal{msg: "That task is in Trash: get_trash lists what can be restored."}
	}
	z, err := t.readZone(ctx, c, in.Zone)
	if err != nil {
		return getTaskOut{}, fmt.Errorf("get_task: %w", err)
	}
	tk, err := entity.TaskFromDB(row.Task)
	if err != nil {
		return getTaskOut{}, fmt.Errorf("get_task: %w", err)
	}
	out := getTaskOut{Zone: z.Name, ZoneNote: z.Note, Task: newTaskOut(tk, row.ListName, row.Subtasks, z.Loc), Attachments: []string{}}
	out.Task.Description = tk.DescriptionMD

	subs, err := t.q.AssistantSubtasks(ctx, q.AssistantSubtasksParams{ParentID: pgUUID(id), WorkspaceID: ws})
	if err != nil {
		return getTaskOut{}, fmt.Errorf("get_task: subtasks: %w", err)
	}
	out.Subtasks = make([]TaskOut, 0, len(subs))
	for _, r := range subs {
		st, err := entity.TaskFromDB(r.Task)
		if err != nil {
			return getTaskOut{}, fmt.Errorf("get_task: %w", err)
		}
		out.Subtasks = append(out.Subtasks, newTaskOut(st, r.ListName, r.Subtasks, z.Loc))
	}
	tasks := []*TaskOut{&out.Task}
	for i := range out.Subtasks {
		tasks = append(tasks, &out.Subtasks[i])
	}
	if err := t.withTags(ctx, c.WorkspaceID, tasks...); err != nil {
		return getTaskOut{}, fmt.Errorf("get_task: %w", err)
	}

	// The files its description shows (ADR 0022: an attachment is shown where the description refers to it), the
	// workspace's own only.
	if refs := attachment.Refs(tk.DescriptionMD); len(refs) > 0 {
		ids := make([]pgtype.UUID, len(refs))
		for i, r := range refs {
			ids[i] = pgUUID(r)
		}
		rows, err := t.q.AssistantAttachmentNames(ctx, q.AssistantAttachmentNamesParams{WorkspaceID: ws, Ids: ids})
		if err != nil {
			return getTaskOut{}, fmt.Errorf("get_task: attachments: %w", err)
		}
		names := make(map[[16]byte]string, len(rows))
		for _, r := range rows {
			names[r.ID.Bytes] = r.Name
		}
		for _, r := range refs {
			if name, ok := names[r]; ok {
				out.Attachments = append(out.Attachments, name)
			}
		}
	}
	return out, nil
}

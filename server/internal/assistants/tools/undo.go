package tools

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/assistants/actions"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// toolUndo is undo_change's name.
const toolUndo = "undo_change"

// UndoIn is undo_change's input.
type UndoIn struct {
	Action string `json:"action" jsonschema:"The id of the change to undo: the action_id its answer or get_changes gave."`
}

// UndoOut is undo_change's answer: what went back and what stayed as the person changed it since.
type UndoOut struct {
	Summary    string   `json:"summary" jsonschema:"What the undo did, in one line to tell the person."`
	Undone     int      `json:"undone" jsonschema:"How many tasks, lists, tags, goals and other things are back as they were before the change."`
	Kept       int      `json:"kept" jsonschema:"How many kept what the person (or anything else) changed since, so the undo left those changes as they are."`
	KeptTitles []string `json:"kept_titles" jsonschema:"The titles of those kept, as they are now."`
}

var (
	// errNoAction answers an action id that is malformed, unknown or another account's.
	errNoAction error = &refusal{msg: "No assistant made a change with that id: each change's answer and get_changes give its action_id."}
	errFinal    error = &refusal{msg: "That change deleted for good: it cannot be undone."}
	errUndone   error = &refusal{msg: "That change was undone already: a change is undone once."}
	errTooOld   error = &refusal{msg: "That change is more than 30 days old, so it can no longer be undone."}
	// errUndoPaid answers an undo the account's entitlement pauses (spec §3.3; ADR 0064): nothing was changed.
	errUndoPaid error = &refusal{msg: "Your todopia trial has ended, so changes are paused, undoing one too. You can still ask about your plans. " +
		"Choose a plan at todopia.app/app/settings/plan."}
	errTooLarge error = &refusal{msg: "That change is too large to undo at once, so nothing was undone."}
)

func addUndoChange(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolUndo, "Undo a change",
		"Undoes one change an assistant made, by the action_id its answer or get_changes gave, as the person can in todopia's Settings → "+
			"AI assistants: what it created goes to Trash (from the life pages it just goes), what it moved to Trash or removed comes back, what it changed goes back — "+
			"except what the person changed since, which stays as they made it (the answer counts it). A change is undone once, "+
			"within 30 days; there is no redo. Undo another assistant's change only when the person asked for that one. What delete_forever deleted does not come back.", false), t.undoChange)
}

// undoChange undoes an action of the account's (actions.Undo), whichever assistant made it, as Settings does (ADR 0103):
// what one assistant may change, another may change back.
func (t *toolset) undoChange(ctx context.Context, c Caller, in UndoIn) (UndoOut, error) {
	id, err := uuid.Parse(strings.TrimSpace(in.Action))
	if err != nil {
		return UndoOut{}, errNoAction
	}
	open, err := readDoors(ctx, t.q, c)
	if err != nil {
		return UndoOut{}, fmt.Errorf("%s: %w", toolUndo, err)
	}
	out, err := actions.Undo(ctx, t.d.DB, t.d.Engine, t.d.Now(), c.UserID, id, actions.Only{Allow: open.allowUndo})
	var refused *actions.RefusedError
	switch {
	case errors.Is(err, actions.ErrNotYours):
		return UndoOut{}, errNoAction
	case errors.Is(err, actions.ErrFinal):
		return UndoOut{}, errFinal
	case errors.Is(err, actions.ErrAlreadyUndone):
		return UndoOut{}, errUndone
	case errors.Is(err, actions.ErrTooOld):
		return UndoOut{}, errTooOld
	case errors.Is(err, actions.ErrPaymentRequired):
		return UndoOut{}, errUndoPaid
	case errors.Is(err, actions.ErrTooLarge):
		return UndoOut{}, errTooLarge
	case errors.As(err, &refused):
		rejects := make([]string, len(refused.Refused))
		for i, r := range refused.Refused {
			rejects[i] = r.Code.String() + ": " + r.Message // ids, never titles: the log may carry them
		}
		t.d.Log.InfoContext(ctx, "assistants: undo refused", "tool", toolUndo, "user", c.UserID.String(), "rejects", rejects)
		return UndoOut{}, refusedUndo(refused)
	case err != nil:
		if r, ok := asRefusal(err); ok { // a closed page's
			return UndoOut{}, r
		}
		return UndoOut{}, fmt.Errorf("%s: %w", toolUndo, err)
	}
	return UndoOut{Summary: undoSummary(out), Undone: out.Undone, Kept: out.Kept, KeptTitles: out.KeptTitles}, nil
}

// refusedUndo answers an undo the engine refused whole (ruling R35): nothing changed, the change can be undone later,
// each refused item named with why in words (the engine's messages, which carry ids, are logged instead).
func refusedUndo(e *actions.RefusedError) error {
	why := make([]string, 0, len(e.Refused))
	for _, r := range e.Refused {
		name := "it"
		if r.Title != "" {
			name = "“" + clip(r.Title) + "”"
		}
		why = append(why, name+" "+rejectWords(r.Code))
	}
	return &refusal{msg: "todopia could not undo that change right now, so nothing was changed: " + strings.Join(why, "; ") +
		". Once that is fixed, ask again: the change can still be undone."}
}

// rejectWords says why the engine refused an undo's mutation, after the item's name.
func rejectWords(code pb.RejectCode) string {
	switch code {
	case pb.RejectCode_REJECT_CODE_DELETED:
		return "is in a list or task that is in Trash now (restore that first)"
	case pb.RejectCode_REJECT_CODE_NOT_FOUND:
		return "is no longer there"
	case pb.RejectCode_REJECT_CODE_DEPTH_EXCEEDED:
		return "would no longer fit within 10 levels"
	case pb.RejectCode_REJECT_CODE_CYCLE:
		return "would end up inside itself"
	case pb.RejectCode_REJECT_CODE_INBOX_IMMUTABLE:
		return "would change the Inbox, which stays as it is"
	case pb.RejectCode_REJECT_CODE_HAS_CHILDREN:
		return "has subtasks now"
	case pb.RejectCode_REJECT_CODE_QUOTA_EXCEEDED:
		return "needs more storage than the account has left"
	}
	return "no longer fits what changed since"
}

// undoSummary is the undo's line (spec §4): "Undone." and, when something was kept, how many kept the person's
// changes, named by their kind ("2 tasks", "1 list", "3 items" when the kinds differ).
func undoSummary(o actions.Outcome) string {
	if o.Kept == 0 {
		return "Undone."
	}
	noun := map[pb.EntityKind]string{pb.EntityKind_ENTITY_KIND_TASK: "task", pb.EntityKind_ENTITY_KIND_LIST: "list",
		pb.EntityKind_ENTITY_KIND_TAG: "tag", pb.EntityKind_ENTITY_KIND_GOAL: "goal"}[o.KeptKind]
	if noun == "" {
		noun = "item"
	}
	if o.Kept > 1 {
		noun += "s"
	}
	kept := fmt.Sprintf("%d %s kept the changes you made afterwards.", o.Kept, noun)
	if o.Undone == 0 {
		return "Nothing was undone: " + kept
	}
	return "Undone. " + kept
}

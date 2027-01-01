package tools

import (
	"context"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

const toolGetChanges = "get_changes"

// GetChangesIn is get_changes' input.
type GetChangesIn struct {
	Page int    `json:"page,omitempty" jsonschema:"From 1; 30 changes a page."`
	Zone string `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) for the times, when the person says where they are; theirs when absent."`
}

// ChangeEntry is one change in get_changes.
type ChangeEntry struct {
	ActionID  string   `json:"action_id" jsonschema:"Names it to undo_change."`
	Assistant string   `json:"assistant" jsonschema:"Who made it."`
	Summary   string   `json:"summary"`
	Titles    []string `json:"titles" jsonschema:"What it changed, by title."`
	When      string   `json:"when" jsonschema:"Local time in the result's zone."`
	Undone    bool     `json:"undone" jsonschema:"Whether it was undone already."`
	Final     bool     `json:"final,omitempty" jsonschema:"It deleted for good and cannot be undone."`
}

// GetChangesOut is get_changes' answer.
type GetChangesOut struct {
	Zone     string        `json:"zone"`
	ZoneNote string        `json:"zone_note,omitempty"`
	Changes  []ChangeEntry `json:"changes" jsonschema:"The latest first."`
	NextPage int           `json:"next_page,omitempty"`
}

func addGetChanges(s *mcp.Server, t *toolset) {
	add(s, t, readTool(toolGetChanges, "Recent changes by assistants",
		"What assistants changed for the person in the last 30 days, the latest first: this one's changes and any other's, each with the id undo_change "+
			"takes. What the person changed themselves is not here. Of a page that is closed to assistants nothing is."), t.getChanges)
}

const (
	changesPage = 30
	// changeTitles is the most titles one change lists.
	changeTitles = 10
)

func (t *toolset) getChanges(ctx context.Context, c Caller, in GetChangesIn) (GetChangesOut, error) {
	v, err := t.openLife(ctx, c, in.Zone)
	if err != nil {
		return GetChangesOut{}, fmt.Errorf("%s: %w", toolGetChanges, err)
	}
	page := max(in.Page, 1)
	if page > 1000 {
		return GetChangesOut{}, &refusal{msg: "There is no such page."}
	}
	rows, err := t.q.AssistantChanges(ctx, q.AssistantChangesParams{UserID: pgUUID(c.UserID), Since: pgtype.Timestamptz{Time: t.d.Now().Add(-actions.Window), Valid: true},
		RowLimit: changesPage + 1, RowOffset: int32((page - 1) * changesPage)})
	if err != nil {
		return GetChangesOut{}, fmt.Errorf("%s: %w", toolGetChanges, err)
	}
	out := GetChangesOut{Zone: v.zone.Name, ZoneNote: v.zone.Note, Changes: []ChangeEntry{}}
	if len(rows) > changesPage {
		rows, out.NextPage = rows[:changesPage], page+1
	}
	for _, r := range rows {
		if (r.Money && !v.doors.money) || (r.Journal && !v.doors.journal) {
			continue
		}
		e := ChangeEntry{ActionID: uuid.UUID(r.ID.Bytes).String(), Assistant: r.ClientName, Summary: r.Summary, Titles: notNil(r.Titles),
			When: r.CreatedAt.Time.In(v.zone.Loc).Format(localTime), Undone: r.UndoneAt.Valid, Final: actions.Final(r.Tool)}
		if n := len(e.Titles); n > changeTitles {
			e.Titles = append(e.Titles[:changeTitles:changeTitles], fmt.Sprintf("and %d more", n-changeTitles))
		}
		out.Changes = append(out.Changes, e)
	}
	return out, nil
}

// PurgeIn is delete_forever's input.
type PurgeIn struct {
	Batches    []string `json:"batches,omitempty" jsonschema:"The batches in Trash to delete for good (get_trash). What was moved to Trash out of one of them earlier goes with it."`
	EmptyTrash bool     `json:"empty_trash,omitempty" jsonschema:"true deletes everything in Trash for good, instead of batches."`
	Confirm    bool     `json:"confirm" jsonschema:"true only after you asked the person, named what will be deleted, said that it cannot be undone, and they said yes to that."`
}

// PurgeOut is delete_forever's answer.
type PurgeOut struct {
	Summary string    `json:"summary"`
	Deleted []ItemOut `json:"deleted" jsonschema:"What is gone for good: tell the person."`
	Failed  []Failure `json:"failed"`
}

func addDeleteForever(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(actions.ToolDeleteForever, "Delete for good",
		"Deletes what is in the person's Trash for good: named batches, or all of it. This cannot be undone, not by undo_change and not in Settings. Never "+
			"do it on your own: first name what would go, say that it cannot be brought back, and wait for the person's yes. Only what is in Trash already can be deleted; "+
			"Trash empties itself after 30 days anyway.", true), t.deleteForever)
}

var (
	errUnconfirmed error = &refusal{msg: "Nothing was deleted. First tell the person what would be deleted for good and that it cannot be undone; call again with confirm once they say yes."}
	errPurgeWhat   error = &refusal{msg: "Say what to delete for good: batches (get_trash lists them) or empty_trash."}
)

// deleteForever is the web's trash.purge and trash.empty (ADR 0016): a PURGE of each batch by its root, which takes the
// batches nested in it along.
func (t *toolset) deleteForever(ctx context.Context, c Caller, in PurgeIn) (PurgeOut, error) {
	switch {
	case (len(in.Batches) == 0) != in.EmptyTrash:
		return PurgeOut{}, errPurgeWhat
	case !in.Confirm:
		return PurgeOut{}, errUnconfirmed
	case len(in.Batches) > maxOrganize:
		return PurgeOut{}, &refusal{msg: fmt.Sprintf("At most %d batches in one call; this one has %d: send them in parts.", maxOrganize, len(in.Batches))}
	}
	rows, err := t.q.AssistantTrashRoots(ctx, pgUUID(c.WorkspaceID))
	if err != nil {
		return PurgeOut{}, fmt.Errorf("%s: %w", actions.ToolDeleteForever, err)
	}
	roots := map[uuid.UUID][]q.AssistantTrashRootsRow{}
	for _, r := range rows {
		roots[r.Batch.Bytes] = append(roots[r.Batch.Bytes], r)
	}
	var gone []q.AssistantTrashRootsRow
	if in.EmptyTrash {
		for _, r := range rows { // one in a list or task that is in Trash too goes with it
			if len(roots[r.Batch.Bytes]) == 1 && !r.ContainerTrashed {
				gone = append(gone, r)
			}
		}
		if len(gone) == 0 {
			return PurgeOut{Summary: "Trash is empty already", Deleted: []ItemOut{}, Failed: []Failure{}}, nil
		}
	}
	seen := map[uuid.UUID]bool{}
	for i, s := range in.Batches {
		id, err := uuid.Parse(strings.TrimSpace(s))
		if err != nil || len(roots[id]) != 1 {
			return PurgeOut{}, &refusal{msg: fmt.Sprintf("Batch %d: no batch in Trash has that id: get_trash lists them. Nothing was deleted.", i+1)}
		}
		if !seen[id] {
			seen[id], gone = true, append(gone, roots[id][0])
		}
	}
	return t.purge(ctx, c, gone, in.EmptyTrash)
}

// purge deletes the batches of gone for good in one push, recorded with their names and nothing to undo it by.
func (t *toolset) purge(ctx context.Context, c Caller, gone []q.AssistantTrashRootsRow, all bool) (PurgeOut, error) {
	out := PurgeOut{Deleted: []ItemOut{}, Failed: []Failure{}}
	left := 0
	if len(gone) > engine.MaxMutations {
		left, gone = len(gone)-engine.MaxMutations, gone[:engine.MaxMutations]
	}
	muts, titles := make([]*pb.Mutation, len(gone)), make([]string, len(gone))
	for i, r := range gone {
		titles[i] = r.Title
		muts[i] = &pb.Mutation{Entity: trashKinds[r.Kind], Id: uuid.UUID(r.ID.Bytes).String(), Op: pb.Op_OP_PURGE, TrashBatchId: uuid.UUID(r.Batch.Bytes).String()}
	}
	summary := countSummary("Deleted", len(gone), "item") + " for good"
	if all && left == 0 {
		summary = "Emptied Trash: " + plural(len(gone), "item") + " deleted for good"
	}
	_, results, err := t.pushAs(ctx, c, actions.Meta{Tool: actions.ToolDeleteForever, Summary: summary, Titles: titles}, muts)
	if err != nil {
		return PurgeOut{}, err
	}
	for i, r := range gone {
		// One named with the list or task it was in went with that one.
		if results[i].GetAck() != nil || (len(out.Deleted) > 0 && results[i].GetReject().GetCode() == pb.RejectCode_REJECT_CODE_NOT_FOUND) {
			out.Deleted = append(out.Deleted, ItemOut{Kind: r.Kind, ID: uuid.UUID(r.ID.Bytes).String(), Name: r.Title})
			continue
		}
		out.Failed = append(out.Failed, Failure{Item: clip(r.Title), Reason: "todopia did not take it: " + strings.TrimSuffix(results[i].GetReject().GetMessage(), ".") + "."})
	}
	if out.Summary = summary; len(out.Deleted) == 0 {
		out.Summary = nothingChanged
	}
	if left > 0 {
		out.Failed = append(out.Failed, Failure{Item: plural(left, "older item"), Reason: "still in Trash: one call deletes at most " + fmt.Sprint(engine.MaxMutations) + ", so call again."})
	}
	return out, nil
}

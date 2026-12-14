package tools

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// The write tools' common path (spec §2 "Limits", §3.3, §4): a write tool is registered with addWrite, whose handler
// refuses a view-only grant and spends the call and the write limit at once; its work validates the whole call, builds
// the mutations and calls push once: one call, one push, one action.

// writeRule limits an account's write calls (spec §2 "Limits"), spent with callRule.
var writeRule = ratelimit.Rule{Name: "assistants.write", Burst: 30, Per: time.Minute}

var (
	// errViewOnly answers a write tool called through a grant without tasks:write (spec §3.1 "Scopes").
	errViewOnly error = &refusal{msg: "This assistant was connected with view-only access."}
	// errPaymentRequired answers a write the account's entitlement pauses (spec §3.3; ADR 0064): nothing was written.
	errPaymentRequired error = &refusal{msg: "Your todopia trial has ended, so changes are paused. You can still ask about your plans. " +
		"Choose a plan at todopia.app/app/settings/plan."}
	// errNoZone answers a write that needs a time zone when none is known (spec §2 "Time zone").
	errNoZone error = &refusal{msg: "I don't know your time zone yet — which city are you in?"}
)

// undoHint tells the person where a change is undone (every write's answer carries it).
const undoHint = "You can undo this in todopia: Settings → AI assistants."

// WriteOut is every write tool's answer: the action it recorded, what was done and what was not.
type WriteOut struct {
	ActionID string    `json:"action_id,omitempty" jsonschema:"The id of this change, which names it to undo it; absent when nothing changed."`
	Summary  string    `json:"summary" jsonschema:"The change in one line, as the person sees it in todopia's Settings → AI assistants."`
	Zone     string    `json:"zone" jsonschema:"The IANA time zone every time in this result is in."`
	ZoneNote string    `json:"zone_note,omitempty" jsonschema:"Set when the person's time zone is not known."`
	Done     []TaskOut `json:"done" jsonschema:"The tasks as they are now, in the call's order."`
	Failed   []Failure `json:"failed" jsonschema:"What todopia did not take, by item, and why (it changed meanwhile, say)."`
	Undo     string    `json:"undo,omitempty" jsonschema:"Where the person undoes the change; tell them."`
}

// Failure is an item of a call that was not done, or not wholly.
type Failure struct {
	Item   string `json:"item" jsonschema:"Which item: its place in the call and its title."`
	Reason string `json:"reason"`
}

// writeTool is a write tool's definition: not read-only, its world the person's plan alone, destructive when it can
// remove something (the assistant then asks the person first).
func writeTool(name, title, description string, destructive bool) *mcp.Tool {
	return &mcp.Tool{Name: name, Title: title, Description: description,
		Annotations: &mcp.ToolAnnotations{Title: title, DestructiveHint: new(destructive), OpenWorldHint: new(false)}}
}

// addWrite registers a write tool: handler with the write checks (Caller.Write, then assistants.call and
// assistants.write spent together), so no write tool can skip them.
func addWrite[In, Out any](s *mcp.Server, t *toolset, tool *mcp.Tool, h func(context.Context, Caller, In) (Out, error)) {
	mcp.AddTool(s, tool, handler(t, tool.Name, true, h))
}

// push applies muts as c's person in one Engine.Apply recorded as one action (actions.WithMeta): it mints the action id
// and a UUIDv7 client_mut_id for every mutation. A view-only caller is refused (addWrite's handler already did: a
// backstop). An account without access gets errPaymentRequired, nothing written. actionID is uuid.Nil when nothing was
// applied (the hook records no action then); results are the engine's, one per mutation, partial rejects included.
func (t *toolset) push(ctx context.Context, c Caller, tool, summary string, muts []*pb.Mutation) (actionID uuid.UUID, results []*pb.MutationResult, err error) {
	if !c.Write {
		return uuid.Nil, nil, errViewOnly
	}
	if len(muts) == 0 || len(muts) > engine.MaxMutations {
		return uuid.Nil, nil, fmt.Errorf("%s: a push of %d mutations", tool, len(muts))
	}
	if actionID, err = uuid.NewV7(); err != nil {
		return uuid.Nil, nil, fmt.Errorf("%s: action id: %w", tool, err)
	}
	for _, m := range muts {
		cmid, err := uuid.NewV7()
		if err != nil {
			return uuid.Nil, nil, fmt.Errorf("%s: client_mut_id: %w", tool, err)
		}
		m.ClientMutId = cmid.String()
	}
	actx := actions.WithMeta(ctx, actions.Meta{ID: actionID, GrantID: c.GrantID, ClientID: c.ClientID, ClientName: c.ClientName,
		Tool: tool, Summary: summary})
	if results, err = t.d.Engine.Apply(actx, c.WorkspaceID, c.UserID, muts); err != nil {
		return uuid.Nil, nil, fmt.Errorf("%s: apply: %w", tool, err)
	}
	applied := false
	for _, r := range results {
		if r.GetReject().GetCode() == pb.RejectCode_REJECT_CODE_PAYMENT_REQUIRED {
			return uuid.Nil, nil, errPaymentRequired
		}
		applied = applied || r.GetAck() != nil
	}
	if !applied {
		actionID = uuid.Nil
	}
	return actionID, results, nil
}

// part is what a mutation of a write is for: an item of the call (-1: none of them, a new tag whose links answer for
// it) and, for anything but the item's own row, the failure's words ("Its tag “deep” was not added").
type part struct {
	item int
	what string
}

// failures reads a push's results by parts: done[i] is whether item i's own row was applied; failed names each item
// that was not, by its own reject, and each applied item a part of which was not (a link, a reopened parent). A part
// of an item that was not applied adds nothing: the item's own reject says it.
func failures(parts []part, results []*pb.MutationResult, names []string) (done []bool, failed []Failure) {
	done = make([]bool, len(names))
	for k, p := range parts {
		if p.item >= 0 && p.what == "" {
			done[p.item] = results[k].GetAck() != nil
		}
	}
	failed = []Failure{}
	for k, p := range parts {
		r := results[k].GetReject()
		if r == nil || p.item < 0 {
			continue
		}
		why := strings.TrimSuffix(r.GetMessage(), ".")
		switch {
		case p.what == "":
			failed = append(failed, Failure{Item: names[p.item], Reason: "todopia did not take it: " + why + "."})
		case done[p.item]:
			failed = append(failed, Failure{Item: names[p.item], Reason: p.what + ": " + why + "."})
		}
	}
	return done, failed
}

// tasksOut answers the workspace's tasks ids as they are now, in that order, their times in loc; an id the workspace
// does not have (any more) is left out.
func (t *toolset) tasksOut(ctx context.Context, ws uuid.UUID, ids []uuid.UUID, loc *time.Location) ([]TaskOut, error) {
	out := make([]TaskOut, 0, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	p := make([]pgtype.UUID, len(ids))
	for i, id := range ids {
		p[i] = pgUUID(id)
	}
	rows, err := t.q.AssistantTasksByIDs(ctx, q.AssistantTasksByIDsParams{WorkspaceID: pgUUID(ws), Ids: p})
	if err != nil {
		return nil, fmt.Errorf("tasks: %w", err)
	}
	byID := make(map[uuid.UUID]q.AssistantTasksByIDsRow, len(rows))
	for _, r := range rows {
		byID[r.Task.ID.Bytes] = r
	}
	for _, id := range ids {
		r, ok := byID[id]
		if !ok {
			continue
		}
		tk, err := entity.TaskFromDB(r.Task)
		if err != nil {
			return nil, fmt.Errorf("tasks: %w", err)
		}
		out = append(out, newTaskOut(tk, r.ListName, r.Subtasks, loc))
	}
	ptrs := make([]*TaskOut, len(out))
	for i := range out {
		ptrs[i] = &out[i]
	}
	if err := t.withTags(ctx, ws, ptrs...); err != nil {
		return nil, err
	}
	return out, nil
}

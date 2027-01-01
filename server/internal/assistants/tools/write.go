package tools

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/repeat"
	"todopia/server/internal/planner/settings"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// The write tools' common path (spec §2 "Limits", §3.3, §4): a write tool's annotations (writeTool: not read-only) make
// its handler refuse a view-only grant and spend the call and the write limit at once (toolHandler); its work validates the whole call, builds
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

// nothingChanged is the summary of a call that changed nothing (no mutation, or none applied): it claims no change,
// whatever summary the assistant gave.
const nothingChanged = "Nothing was changed"

// readBackNote answers a committed push whose tasks could not be read back: the change is made, so the assistant must
// not send it again.
const readBackNote = "The change was made, but its tasks could not be read back: get_task shows them."

// WriteOut is every write tool's answer: the action it recorded, what was done and what was not.
type WriteOut struct {
	ActionID string    `json:"action_id,omitempty" jsonschema:"The id of this change, which names it to undo it; absent when nothing changed."`
	Summary  string    `json:"summary" jsonschema:"The change in one line, as the person sees it in todopia's Settings → AI assistants."`
	Zone     string    `json:"zone" jsonschema:"The IANA time zone every time in this result is in."`
	ZoneNote string    `json:"zone_note,omitempty" jsonschema:"Set when the person's time zone is not known."`
	Done     []TaskOut `json:"done" jsonschema:"The tasks as they are now, in the call's order."`
	Failed   []Failure `json:"failed" jsonschema:"What todopia did not take, by item, and why (it changed meanwhile, say)."`
	Undo     string    `json:"undo,omitempty" jsonschema:"Where the person undoes the change; tell them."`
	Note     string    `json:"note,omitempty" jsonschema:"Set when the change was made but its tasks could not be read back (done then has their ids alone): do not send it again."`
}

// Failure is an item of a call that was not done, or not wholly.
type Failure struct {
	Item   string `json:"item" jsonschema:"Which item: its place in the call and its title."`
	Reason string `json:"reason"`
}

// ChangeOut is the answer of the writes of Trash, lists and tags (move_to_trash, restore_from_trash, manage_lists,
// manage_tags, manage_goals): the action they recorded and each item as the call left it.
type ChangeOut struct {
	ActionID string    `json:"action_id,omitempty" jsonschema:"The id of this change, which names it to undo it; absent when nothing changed."`
	Summary  string    `json:"summary" jsonschema:"The change in one line, as the person sees it in todopia's Settings → AI assistants."`
	Done     []ItemOut `json:"done" jsonschema:"The items as the call left them, in the call's order."`
	Failed   []Failure `json:"failed" jsonschema:"What todopia did not take, by item, and why (it changed meanwhile, say)."`
	Undo     string    `json:"undo,omitempty" jsonschema:"Where the person undoes the change; tell them."`
}

// ItemOut is a task, a list, a tag or a goal a write of Trash, lists, tags or goals changed.
type ItemOut struct {
	Kind     string `json:"kind" jsonschema:"task, list, tag or goal."`
	ID       string `json:"id"`
	Name     string `json:"name" jsonschema:"The task's or goal's title, or the list's or tag's name."`
	Color    string `json:"color,omitempty" jsonschema:"A list's, a tag's or a goal's colour; absent when it has none."`
	ParentID string `json:"parent_id,omitempty" jsonschema:"The list a list is nested in; absent at the top level."`
	Batch    string `json:"batch,omitempty" jsonschema:"Set when it went to Trash: the batch it went in, which brings it back as a whole."`
}

// changed completes a ChangeOut once its push is made (or none was needed): with actionID set the action and the
// undo hint, else the summary nothingChanged.
func changed(out ChangeOut, actionID uuid.UUID) ChangeOut {
	if actionID == uuid.Nil {
		out.Summary, out.ActionID, out.Undo = nothingChanged, "", ""
	} else {
		out.ActionID, out.Undo = actionID.String(), undoHint
	}
	return out
}

// itemRefusal is the input problem err of the item name as the call's refusal ("List change 2 (“Work”): …"); a
// broken read passes on, to be logged and answered errInternal.
func itemRefusal(tool, name string, err error) error {
	var br broken
	if errors.As(err, &br) {
		return fmt.Errorf("%s: %w", tool, br.err)
	}
	return &refusal{msg: name + ": " + strings.TrimSuffix(err.Error(), ".") + "."}
}

// writeTool is a write tool's definition: not read-only, its world the person's plan alone, destructive when it can
// remove something (the assistant then asks the person first).
func writeTool(name, title, description string, destructive bool) *mcp.Tool {
	return &mcp.Tool{Name: name, Title: title, Description: description,
		Annotations: &mcp.ToolAnnotations{Title: title, DestructiveHint: new(destructive), OpenWorldHint: new(false)}}
}

// push applies muts as c's person in one Engine.Apply recorded as one action (actions.WithMeta): it mints the action id
// and a UUIDv7 client_mut_id for every mutation. A view-only caller is refused (the write tool's handler already did:
// a backstop). An account without access gets errPaymentRequired, nothing written. actionID is uuid.Nil when nothing was
// applied (the hook records no action then); results are the engine's, one per mutation, partial rejects included.
func (t *toolset) push(ctx context.Context, c Caller, tool, summary string, muts []*pb.Mutation) (actionID uuid.UUID, results []*pb.MutationResult, err error) {
	return t.pushAs(ctx, c, actions.Meta{Tool: tool, Summary: summary}, muts)
}

// pushAs is push with what the action's record says beside the caller: m's tool, summary and titles.
func (t *toolset) pushAs(ctx context.Context, c Caller, m actions.Meta, muts []*pb.Mutation) (actionID uuid.UUID, results []*pb.MutationResult, err error) {
	tool := m.Tool
	if !c.Write {
		return uuid.Nil, nil, errViewOnly
	}
	if len(muts) == 0 || len(muts) > engine.MaxMutations {
		return uuid.Nil, nil, fmt.Errorf("%s: a push of %d mutations", tool, len(muts))
	}
	if actionID, err = uuid.NewV7(); err != nil {
		return uuid.Nil, nil, fmt.Errorf("%s: action id: %w", tool, err)
	}
	for _, mut := range muts {
		cmid, err := uuid.NewV7()
		if err != nil {
			return uuid.Nil, nil, fmt.Errorf("%s: client_mut_id: %w", tool, err)
		}
		mut.ClientMutId = cmid.String()
	}
	m.ID, m.GrantID, m.ClientID, m.ClientName, m.Known = actionID, c.GrantID, c.ClientID, c.ClientName, c.Known
	actx := actions.WithMeta(ctx, m)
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

// failures reads a push's results by parts: done[i] is whether every row of item i's own (its task, an occurrence's
// copy) was applied — an item with none is done; failed names each item that was not, by its own rejects, and each
// applied item a part of which was not (a link, a reopened parent). A part of an item that was not applied adds
// nothing: the item's own reject says it.
func failures(parts []part, results []*pb.MutationResult, names []string) (done []bool, failed []Failure) {
	done = make([]bool, len(names))
	for i := range done {
		done[i] = true
	}
	for k, p := range parts {
		if p.item >= 0 && p.what == "" && results[k].GetAck() == nil {
			done[p.item] = false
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

// answer completes a write's answer once its push is made (or none was needed): with actionID set the action and the
// undo hint, else the summary nothingChanged; done is the tasks ids as they are now. A committed push stays answered
// as made when its tasks cannot be read back: the read's failure is logged and done holds the ids alone, with
// readBackNote — never a failure, which would have the assistant make the change twice.
func (t *toolset) answer(ctx context.Context, c Caller, tool string, out WriteOut, actionID uuid.UUID, ids []uuid.UUID, loc *time.Location) WriteOut {
	if actionID == uuid.Nil {
		out.Summary = nothingChanged
	} else {
		out.ActionID, out.Undo = actionID.String(), undoHint
	}
	done, err := t.tasksOut(ctx, c.WorkspaceID, ids, loc)
	if err != nil {
		t.d.Log.ErrorContext(ctx, "assistants: read back", "tool", tool, "user", c.UserID.String(), "error", err)
		done = make([]TaskOut, len(ids))
		for i, id := range ids {
			done[i] = TaskOut{ID: id.String(), Tags: []string{}, Reminders: []string{}}
		}
		out.Note = readBackNote
	}
	out.Done = done
	return out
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

// writeContext is what every write reads first: the clock, the zone (ResolveZone: the call's, the person's
// user_settings.timezone, the grant's, the latest timed task's), the person's default task length and default
// reminders (user_settings, else the planner's defaults).
type writeContext struct {
	now        time.Time
	zone       readZone
	zoneKnown  bool
	defaultMin int
	defaults   repeat.Defaults
}

// readWriteContext reads c's write context with the call's zone argument; one that does not load is refused (a read
// skips it). With no zone known the zone is UTC with zoneUnknown: what needs one refuses with errNoZone.
func (t *toolset) readWriteContext(ctx context.Context, c Caller, tool, zoneArg string) (writeContext, error) {
	w := writeContext{now: t.d.Now()}
	ws := pgUUID(c.WorkspaceID)
	z := strings.TrimSpace(zoneArg)
	if z != "" {
		if _, ok := planner.LoadZone(z); !ok {
			return w, &refusal{msg: fmt.Sprintf("“%s” is not a time zone todopia knows: give an IANA name such as Europe/Berlin.", clip(z))}
		}
	}
	def := settings.Defaults(c.WorkspaceID, c.UserID, uuid.Nil)
	s := def
	row, err := t.q.AssistantSettings(ctx, q.AssistantSettingsParams{WorkspaceID: ws, UserID: pgUUID(c.UserID)})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
	case err != nil:
		return w, fmt.Errorf("%s: settings: %w", tool, err)
	default:
		m, err := entity.UserSettingsToPB(row)
		if err != nil {
			return w, fmt.Errorf("%s: settings: %w", tool, err)
		}
		if s, err = entity.FromPBUserSettings(m); err != nil {
			return w, fmt.Errorf("%s: settings: %w", tool, err)
		}
	}
	w.defaultMin = int(s.DefaultDurationMin)
	if w.defaultMin <= 0 { // a row the planner would refuse: the default length
		w.defaultMin = int(def.DefaultDurationMin)
	}
	w.defaults = repeat.Defaults{Timed: defaultsOf(s.DefaultTimed, reminder.Timed), AllDay: defaultsOf(s.DefaultAllDay, reminder.AllDay)}

	name, ok := ResolveZone(z, s.Timezone, c.Zone, "")
	if !ok {
		latest, err := t.q.AssistantLatestTaskZone(ctx, ws)
		if err != nil {
			return w, fmt.Errorf("%s: zone: %w", tool, err)
		}
		name, ok = ResolveZone("", "", "", latest)
	}
	w.zoneKnown = ok
	w.zone = readZone{Name: "UTC", Note: zoneUnknown, Loc: time.UTC}
	if ok {
		loc, _ := planner.LoadZone(name)
		w.zone = readZone{Name: name, Loc: loc}
	}
	return w, nil
}

// loc is the zone's location when one is known, else nil (readSchedule then refuses a time with errNoZone).
func (w writeContext) loc() *time.Location {
	if w.zoneKnown {
		return w.zone.Loc
	}
	return nil
}

// defaultsOf is a stored default list as reminders of kind k, else none: the web's listOf (a list the planner would
// refuse reads as "no reminder").
func defaultsOf(list []reminder.Reminder, k reminder.Kind) []reminder.Reminder {
	if len(list) == 0 || reminder.Validate(list) != nil || list[0].Kind != k {
		return nil
	}
	return list
}

// tagBook is a write's view of the workspace's tags: the live ones (names by id; by lower-case name the lowest id of
// a name, the web's findTagByName) and the call's new ones in the order of their first use. A nil book has no tags.
type tagBook struct {
	t      *toolset
	ws     uuid.UUID
	names  map[uuid.UUID]string
	byName map[string]uuid.UUID
	facts  *q.AssistantTagFactsRow
	added  []*pb.Tag
}

// readTags reads the workspace's live tags into a book.
func (t *toolset) readTags(ctx context.Context, ws uuid.UUID) (*tagBook, error) {
	rows, err := t.q.AssistantTags(ctx, pgUUID(ws))
	if err != nil {
		return nil, fmt.Errorf("tags: %w", err)
	}
	b := &tagBook{t: t, ws: ws, names: make(map[uuid.UUID]string, len(rows)), byName: make(map[string]uuid.UUID, len(rows))}
	for _, g := range rows {
		b.names[g.ID.Bytes] = g.Name
		key := strings.ToLower(g.Name)
		if id, ok := b.byName[key]; !ok || bytes.Compare(g.ID.Bytes[:], id[:]) < 0 {
			b.byName[key] = g.ID.Bytes
		}
	}
	return b, nil
}

// id is the id of the tag called name (key: in lower case): the live one of that name, else the call's new one,
// created once with the hue after the newest live tag's and the key after every tag's, Trash included (the web's tag
// create), the call's next new one after it.
func (b *tagBook) id(ctx context.Context, key, name string) (uuid.UUID, error) {
	if id, ok := b.byName[key]; ok {
		return id, nil
	}
	if b.facts == nil {
		f, err := b.t.q.AssistantTagFacts(ctx, pgUUID(b.ws))
		if err != nil {
			return uuid.Nil, broken{fmt.Errorf("tags: %w", err)}
		}
		b.facts = &f
	}
	id, err := uuid.NewV7()
	if err != nil {
		return uuid.Nil, broken{fmt.Errorf("tag id: %w", err)}
	}
	color, last := list.NextHue(b.facts.NewestColor), b.facts.LastKey
	if n := len(b.added); n > 0 {
		color, last = list.NextHue(b.added[n-1].Color), b.added[n-1].SortKey
	}
	b.added = append(b.added, &pb.Tag{Id: id.String(), Name: name, Color: color, SortKey: planner.KeyBetween(last, "")})
	b.byName[key], b.names[id] = id, name
	return id, nil
}

// mutations are the CREATEs of the call's new tags, first in its push; their parts are no item's (a link answers for
// a tag that was not made).
func (b *tagBook) mutations() ([]*pb.Mutation, []part) {
	if b == nil {
		return nil, nil
	}
	var muts []*pb.Mutation
	var parts []part
	for _, g := range b.added {
		muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TAG, Id: g.Id, Op: pb.Op_OP_CREATE,
			Patch: &pb.Mutation_Tag{Tag: g}, Mask: &fieldmaskpb.FieldMask{Paths: []string{"name", "color", "sort_key"}}})
		parts = append(parts, part{item: -1})
	}
	return muts, parts
}

// linkMutation is the CREATE of the link id between a task and a tag (id is tasktag.LinkID of the pair).
func linkMutation(id, taskID, tagID uuid.UUID) *pb.Mutation {
	return &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK_TAG, Id: id.String(), Op: pb.Op_OP_CREATE,
		Patch: &pb.Mutation_TaskTag{TaskTag: &pb.TaskTag{Id: id.String(), TaskId: taskID.String(), TagId: tagID.String()}},
		Mask:  &fieldmaskpb.FieldMask{Paths: []string{"task_id", "tag_id"}}}
}

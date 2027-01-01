package tools

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// toolManageLists is manage_lists' name.
const toolManageLists = "manage_lists"

// maxOrganize is the most items one call of move_to_trash, manage_lists or manage_tags takes (spec §2's 50-item caps;
// each item is one mutation at most, so a call stays under engine.MaxMutations).
const maxOrganize = 50

// NewList is one list manage_lists creates.
type NewList struct {
	Ref    string `json:"ref,omitempty" jsonschema:"A name of your choosing for this list, unique in the call, so that a later list or change of the call can name it as a parent or a neighbour."`
	Name   string `json:"name"`
	Parent string `json:"parent,omitempty" jsonschema:"Nests it in this list: its id or name (get_lists), or the ref of a list earlier in this call; at the top level when absent."`
	Color  string `json:"color,omitempty" jsonschema:"blue, green, red, orange, purple, pink, amber or neutral; the colour after the newest list's when absent, as in the app."`
	Goal   string `json:"goal,omitempty" jsonschema:"The goal (id or title) that tasks put into it become steps of."`
}

// ListPatch is one list's change: every field left out stays as it is.
type ListPatch struct {
	List   string  `json:"list" jsonschema:"The list to change: its id or name (get_lists)."`
	Name   string  `json:"name,omitempty" jsonschema:"Its new name."`
	Color  string  `json:"color,omitempty" jsonschema:"Its new colour: blue, green, red, orange, purple, pink, amber or neutral."`
	Parent *string `json:"parent,omitempty" jsonschema:"Nests it in this list (its id or name, or the ref of a list this call creates), after that list's lists; an empty one moves it to the top level."`
	Before string  `json:"before,omitempty" jsonschema:"Puts it right before this list (its id or name), in that list's parent unless parent is given too."`
	Goal   *string `json:"goal,omitempty" jsonschema:"The goal (id or title) that tasks put into it from now on become steps of; an empty one takes it off. Its tasks now stay as they are: link them with update_tasks when the person wants that."`
	After  string  `json:"after,omitempty" jsonschema:"Puts it right after this list (its id or name); give before or after, not both."`
}

// ManageListsIn is manage_lists' input.
type ManageListsIn struct {
	Create  []NewList   `json:"create,omitempty" jsonschema:"Lists to create, in order, a parent before the lists in it; each goes after its parent's lists."`
	Update  []ListPatch `json:"update,omitempty" jsonschema:"Changes to existing lists, applied after the creates in this order, each seeing the ones before it."`
	Summary string      `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia (Sorted the work lists); Created N lists / Changed N lists when absent."`
}

func addManageLists(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolManageLists, "Manage lists",
		"Creates, renames, recolours, nests and reorders the person's lists in one change the person can undo: up to 50 "+
			"lists, the creates first. Lists nest at most 10 levels deep and never inside themselves; the Inbox keeps its "+
			"name and place (its colour may change). A reorder puts a list right before or after another one. To move a "+
			"list to Trash use "+toolMoveToTrash+". The whole call is checked first: a problem with any list changes "+
			"nothing and names it. Answers each list as it is now and the change's id.", false), t.manageLists)
}

// errNoLists answers a manage_lists call without a list.
var errNoLists error = &refusal{msg: "Give at least one list to create or change."}

// listBook is a write's view of the workspace's lists: every list, Trash included (the web's store), and the call's
// new ones, as the call's earlier changes leave them.
type listBook struct {
	rows map[uuid.UUID]*list.List
	// order is the lists as read (by sort key, then id), then the call's new ones.
	order []uuid.UUID
	// newestColor is the colour of the newest custom list, Trash included, the call's new ones the newest of all: a new
	// list takes the hue after it (the web's nextHue).
	newestColor string
}

// readLists reads every list of the workspace into a book.
func (t *toolset) readLists(ctx context.Context, ws uuid.UUID) (*listBook, error) {
	rows, err := t.q.ListsForBootstrap(ctx, pgUUID(ws))
	if err != nil {
		return nil, fmt.Errorf("lists: %w", err)
	}
	b := &listBook{rows: make(map[uuid.UUID]*list.List, len(rows))}
	var newest *list.List
	for _, r := range rows {
		l := &list.List{ID: r.ID.Bytes, WorkspaceID: r.WorkspaceID.Bytes, Name: r.Name, Color: r.Color, Emoji: r.Emoji,
			SortKey: r.SortKey, Kind: r.Kind, CreatedAt: r.CreatedAt.Time}
		if r.ParentID.Valid {
			p := uuid.UUID(r.ParentID.Bytes)
			l.ParentID = &p
		}
		if r.GoalID.Valid {
			g := uuid.UUID(r.GoalID.Bytes)
			l.GoalID = &g
		}
		if r.DeletedAt.Valid {
			d := r.DeletedAt.Time
			l.DeletedAt = &d
		}
		b.rows[l.ID] = l
		b.order = append(b.order, l.ID)
		if l.Kind == list.KindCustom && (newest == nil || l.CreatedAt.After(newest.CreatedAt) ||
			(l.CreatedAt.Equal(newest.CreatedAt) && bytes.Compare(l.ID[:], newest.ID[:]) > 0)) {
			newest = l
		}
	}
	if newest != nil {
		b.newestColor = newest.Color
	}
	return b, nil
}

// errInTrash refuses an item named by the id of a row in Trash.
var errInTrash = errors.New("it is in Trash already (get_trash lists it)")

// find is the live list arg names: its id, or its name in any case; in words when none or several do. A list in
// Trash named by its id is returned with errInTrash.
func (b *listBook) find(arg string) (*list.List, error) {
	arg = strings.TrimSpace(arg)
	id, idErr := uuid.Parse(arg)
	var found []*list.List
	for _, lid := range b.order {
		l := b.rows[lid]
		if l.DeletedAt == nil && ((idErr == nil && lid == id) || strings.EqualFold(arg, l.Name)) {
			found = append(found, l)
		}
	}
	switch {
	case len(found) == 1:
		return found[0], nil
	case len(found) > 1:
		return nil, fmt.Errorf("%d lists are called “%s”: give the list's id (get_lists shows them)", len(found), clip(arg))
	}
	if l, ok := b.rows[id]; idErr == nil && ok {
		return l, errInTrash
	}
	return nil, fmt.Errorf("no list is called or has the id “%s” (get_lists shows them)", clip(arg))
}

// add puts a new list in the book.
func (b *listBook) add(l *list.List) {
	b.rows[l.ID] = l
	b.order = append(b.order, l.ID)
}

// children are the lists in parent (nil: the top level), Trash and the Inbox included, by sort key then id: the
// web's listsIn.
func (b *listBook) children(parent *uuid.UUID) []*list.List {
	var out []*list.List
	for _, id := range b.order {
		if l := b.rows[id]; sameParent(l.ParentID, parent) {
			out = append(out, l)
		}
	}
	slices.SortFunc(out, func(x, y *list.List) int {
		if c := strings.Compare(x.SortKey, y.SortKey); c != 0 {
			return c
		}
		return bytes.Compare(x.ID[:], y.ID[:])
	})
	return out
}

// siblings are the live lists in parent but the Inbox and except, in order: where a moved list goes (the web's
// liveLists).
func (b *listBook) siblings(parent *uuid.UUID, except uuid.UUID) []*list.List {
	var out []*list.List
	for _, l := range b.children(parent) {
		if l.DeletedAt == nil && l.Kind != list.KindInbox && l.ID != except {
			out = append(out, l)
		}
	}
	return out
}

// ancestors are the lists above id, its parent first.
func (b *listBook) ancestors(id uuid.UUID) []uuid.UUID {
	var out []uuid.UUID
	seen := map[uuid.UUID]bool{id: true}
	for cur := b.rows[id]; cur != nil && cur.ParentID != nil && !seen[*cur.ParentID]; cur = b.rows[*cur.ParentID] {
		seen[*cur.ParentID] = true
		out = append(out, *cur.ParentID)
	}
	return out
}

// depth is list id's level, 1 at the top (the web's listDepth).
func (b *listBook) depth(id uuid.UUID) int { return len(b.ancestors(id)) + 1 }

// height is the height of the live subtree at list id, 1 for a list without live lists in it (the web's
// subtreeHeight).
func (b *listBook) height(id uuid.UUID) int {
	seen := map[uuid.UUID]bool{}
	var h func(uuid.UUID) int
	h = func(id uuid.UUID) int {
		seen[id] = true
		deepest := 0
		for _, cid := range b.order {
			c := b.rows[cid]
			if c.ParentID != nil && *c.ParentID == id && c.DeletedAt == nil && !seen[cid] {
				deepest = max(deepest, h(cid))
			}
		}
		return deepest + 1
	}
	return h(id)
}

// facts are list.Validate's facts for next at its place in the book (height: its live subtree's when it moves).
func (b *listBook) facts(prev, next *list.List, height int) list.Facts {
	f := list.Facts{Prev: prev, SubtreeHeight: height}
	if next.ParentID != nil {
		p, ok := b.rows[*next.ParentID]
		f.ParentFound, f.ParentLive, f.ParentSameWS = ok, ok && p.DeletedAt == nil, ok
		f.AncestorIDs = append([]uuid.UUID{*next.ParentID}, b.ancestors(*next.ParentID)...)
	}
	if list.GoalChanged(prev, next) { // listCall.goal found it: a live one of the workspace
		f.GoalChecked, f.GoalFound, f.GoalLive, f.GoalSameWS = true, true, true, true
	}
	return f
}

// listOutOf is l as an answer's item.
func listOutOf(l *list.List) ItemOut {
	o := ItemOut{Kind: "list", ID: l.ID.String(), Name: l.Name, Color: l.Color}
	if l.ParentID != nil {
		o.ParentID = l.ParentID.String()
	}
	return o
}

// goal is the live goal arg names, nil for an empty one.
func (m *listCall) goal(arg string) (*uuid.UUID, error) {
	if strings.TrimSpace(arg) == "" {
		return nil, nil
	}
	g, err := m.goals.find(arg)
	if err != nil {
		return nil, err
	}
	return &g.ID, nil
}

// listCall is a manage_lists call being validated and built: the book as its items leave it, and its push so far.
type listCall struct {
	b *listBook
	// goals is read when the call names one.
	goals *goalBook
	ws    uuid.UUID
	refs  map[string]uuid.UUID
	// made are the lists the call creates.
	made  map[uuid.UUID]bool
	muts  []*pb.Mutation
	parts []part
}

func (t *toolset) manageLists(ctx context.Context, c Caller, in ManageListsIn) (ChangeOut, error) {
	n := len(in.Create) + len(in.Update)
	if n == 0 {
		return ChangeOut{}, errNoLists
	}
	if n > maxOrganize {
		return ChangeOut{}, &refusal{msg: fmt.Sprintf("At most %d lists in one call; this one has %d: send them in parts.", maxOrganize, n)}
	}
	summary, err := readSummary(in.Summary)
	if err != nil {
		return ChangeOut{}, err
	}
	b, err := t.readLists(ctx, c.WorkspaceID)
	if err != nil {
		return ChangeOut{}, fmt.Errorf("%s: %w", toolManageLists, err)
	}
	m := &listCall{b: b, ws: c.WorkspaceID, refs: map[string]uuid.UUID{}, made: map[uuid.UUID]bool{}}
	if slices.ContainsFunc(in.Create, func(l NewList) bool { return l.Goal != "" }) || slices.ContainsFunc(in.Update, func(p ListPatch) bool { return p.Goal != nil }) {
		if m.goals, err = t.readGoals(ctx, c.WorkspaceID); err != nil {
			return ChangeOut{}, fmt.Errorf("%s: %w", toolManageLists, err)
		}
	}
	var names []string
	var items []uuid.UUID
	for i, nl := range in.Create {
		id, err := m.create(len(items), nl)
		if err != nil {
			return ChangeOut{}, itemRefusal(toolManageLists, numbered("New list", i, nl.Name), err)
		}
		names, items = append(names, numbered("New list", i, b.rows[id].Name)), append(items, id)
	}
	changedLists := 0
	seen := map[uuid.UUID]bool{}
	for i, p := range in.Update {
		l, err := b.find(p.List)
		name := numbered("List change", i, "")
		if l != nil {
			name = numbered("List change", i, l.Name)
		}
		switch {
		case err != nil:
		case m.made[l.ID]:
			err = errors.New("it is created in this call: give its name, color and parent with it")
		case seen[l.ID]:
			err = errors.New("it is changed earlier in this call: give each list once")
		}
		if err != nil {
			return ChangeOut{}, itemRefusal(toolManageLists, name, err)
		}
		seen[l.ID] = true
		did, err := m.update(len(items), p, l)
		if err != nil {
			return ChangeOut{}, itemRefusal(toolManageLists, name, err)
		}
		if did {
			changedLists++
		}
		names, items = append(names, name), append(items, l.ID)
	}
	if summary == "" {
		summary = summarize("list", tally{"created", len(in.Create)}, tally{"changed", changedLists})
	}
	out := ChangeOut{Summary: summary, Done: []ItemOut{}, Failed: []Failure{}}
	done := make([]bool, len(items))
	for i := range done {
		done[i] = true
	}
	actionID := uuid.Nil
	if len(m.muts) > 0 {
		var results []*pb.MutationResult
		if actionID, results, err = t.push(ctx, c, toolManageLists, summary, m.muts); err != nil {
			return ChangeOut{}, err
		}
		done, out.Failed = failures(m.parts, results, names)
	}
	for i, id := range items {
		if done[i] {
			out.Done = append(out.Done, listOutOf(b.rows[id]))
		}
	}
	return changed(out, actionID), nil
}

// create validates and builds item i, a new list (the web's list.create): its name, its colour (the hue after the
// newest list's when none is given), its parent (a ref of the call or a live list, never the Inbox, at most at level
// 9) and the key after every list of its parent, Trash and the Inbox included (endSortKey).
func (m *listCall) create(i int, nl NewList) (uuid.UUID, error) {
	name, err := readListName(nl.Name)
	if err != nil {
		return uuid.Nil, err
	}
	ref := strings.TrimSpace(nl.Ref)
	if _, dup := m.refs[ref]; ref != "" && dup {
		return uuid.Nil, fmt.Errorf("the ref “%s” is taken by an earlier list of this call", clip(ref))
	}
	color := list.NextHue(m.b.newestColor)
	if strings.TrimSpace(nl.Color) != "" {
		if color, err = readHue(nl.Color); err != nil {
			return uuid.Nil, err
		}
	}
	var parent *uuid.UUID
	if arg := strings.TrimSpace(nl.Parent); arg != "" {
		p, err := m.parent(arg)
		if err != nil {
			return uuid.Nil, err
		}
		if m.b.depth(p.ID)+1 > planner.MaxDepth {
			return uuid.Nil, deeper(p)
		}
		pid := p.ID
		parent = &pid
	}
	id, err := uuid.NewV7()
	if err != nil {
		return uuid.Nil, broken{fmt.Errorf("list id: %w", err)}
	}
	last := ""
	if all := m.b.children(parent); len(all) > 0 {
		last = all[len(all)-1].SortKey
	}
	l := &list.List{ID: id, WorkspaceID: m.ws, ParentID: parent, Name: name, Color: color, SortKey: planner.KeyBetween(last, ""), Kind: list.KindCustom}
	if l.GoalID, err = m.goal(nl.Goal); err != nil {
		return uuid.Nil, err
	}
	if e := list.Validate(*l, planner.OpCreate, m.b.facts(nil, l, 1)); e != nil {
		return uuid.Nil, errors.New(e.Message)
	}
	m.b.add(l)
	m.b.newestColor, m.made[id] = color, true
	if ref != "" {
		m.refs[ref] = id
	}
	p := &pb.List{Id: id.String(), Name: name, Color: color, Emoji: "", SortKey: l.SortKey, Kind: pb.ListKind_LIST_KIND_CUSTOM}
	if parent != nil {
		p.ParentId = parent.String()
	}
	paths := []string{"name", "parent_id", "color", "emoji", "sort_key", "kind"}
	if p.GoalId = goalIDOf(l.GoalID); p.GoalId != "" {
		paths = append(paths, "goal_id")
	}
	m.muts = append(m.muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: id.String(), Op: pb.Op_OP_CREATE, Patch: &pb.Mutation_List{List: p},
		Mask: &fieldmaskpb.FieldMask{Paths: paths}})
	m.parts = append(m.parts, part{item: i})
	return id, nil
}

// named is the list arg names as a parent or a neighbour: the ref of a list this call creates, else a live list.
func (m *listCall) named(arg string) (*list.List, error) {
	if id, ok := m.refs[arg]; ok {
		return m.b.rows[id], nil
	}
	l, err := m.b.find(arg)
	if errors.Is(err, errInTrash) {
		return nil, fmt.Errorf("“%s” is in Trash", clip(l.Name))
	}
	return l, err
}

// parent is the list arg names as a parent (named): never the Inbox.
func (m *listCall) parent(arg string) (*list.List, error) {
	p, err := m.named(arg)
	if err != nil {
		return nil, err
	}
	if p.Kind == list.KindInbox {
		return nil, errors.New("a list cannot be nested in the Inbox")
	}
	return p, nil
}

// deeper refuses a list that would go deeper than planner.MaxDepth in p.
func deeper(p *list.List) error {
	return fmt.Errorf("lists nest at most %d levels deep, and in “%s” it would go deeper", planner.MaxDepth, clip(p.Name))
}

// update validates and builds item i, the change p of list l: the web's list.rename, list.setColor and list.move,
// whose UPDATEs of the row go out as one of the union of their paths (R27): name, color, then parent_id (a parent
// change) and sort_key. A value the list already has writes nothing; did reports whether anything is written.
func (m *listCall) update(i int, p ListPatch, l *list.List) (did bool, err error) {
	before, after := strings.TrimSpace(p.Before), strings.TrimSpace(p.After)
	switch {
	case p.Name == "" && p.Color == "" && p.Parent == nil && p.Goal == nil && before == "" && after == "":
		return false, errors.New("nothing to change: give a name, color, parent, goal, before or after")
	case before != "" && after != "":
		return false, errors.New("give before or after, not both")
	}
	inbox := l.Kind == list.KindInbox
	next := *l
	var paths []string
	if p.Name != "" {
		if inbox {
			return false, errors.New("the Inbox cannot be renamed")
		}
		name, err := readListName(p.Name)
		if err != nil {
			return false, err
		}
		if name != l.Name {
			next.Name, paths = name, append(paths, "name")
		}
	}
	if p.Color != "" {
		hue, err := readHue(p.Color)
		if err != nil {
			return false, err
		}
		if hue != l.Color {
			next.Color, paths = hue, append(paths, "color")
		}
	}
	if p.Goal != nil {
		goal, err := m.goal(*p.Goal)
		if err != nil {
			return false, err
		}
		if goalIDOf(goal) != goalIDOf(l.GoalID) {
			next.GoalID, paths = goal, append(paths, "goal_id")
		}
	}
	height := 0
	if p.Parent != nil || before != "" || after != "" {
		if inbox {
			return false, errors.New("the Inbox stays where it is: it cannot be nested or moved")
		}
		moved, err := m.place(l, &next, p.Parent, before, after)
		if err != nil {
			return false, err
		}
		if moved {
			if !sameParent(next.ParentID, l.ParentID) {
				paths, height = append(paths, "parent_id"), m.b.height(l.ID)
			}
			paths = append(paths, "sort_key")
		}
	}
	if len(paths) == 0 {
		return false, nil
	}
	if e := list.Validate(next, planner.OpUpdate, m.b.facts(l, &next, height)); e != nil {
		return false, errors.New(e.Message)
	}
	*l = next
	u := &pb.List{Id: l.ID.String(), Name: l.Name, Color: l.Color, SortKey: l.SortKey, GoalId: goalIDOf(l.GoalID)}
	if l.ParentID != nil {
		u.ParentId = l.ParentID.String()
	}
	m.muts = append(m.muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: l.ID.String(), Op: pb.Op_OP_UPDATE,
		Patch: &pb.Mutation_List{List: u}, Mask: &fieldmaskpb.FieldMask{Paths: paths}})
	m.parts = append(m.parts, part{item: i})
	return true, nil
}

// place sets next's parent and sort key as the web's list.move would put l: in the parent named (parentArg; "" the
// top level), else the neighbour's, else where it is; right before or after the neighbour (a key between it and the
// live list beside it: one sort_key, never a renumbering), else after the new parent's live lists (the web's Move
// list to…). The move's rules (canMoveList): not in itself or its own sublists, not in the Inbox, at most
// planner.MaxDepth levels with its lists. moved is false when l already sits there.
func (m *listCall) place(l, next *list.List, parentArg *string, before, after string) (moved bool, err error) {
	target := l.ParentID
	if parentArg != nil {
		target = nil
		if arg := strings.TrimSpace(*parentArg); arg != "" {
			p, err := m.parent(arg)
			if err != nil {
				return false, err
			}
			pid := p.ID
			target = &pid
		}
	}
	var nb *list.List
	if arg := before + after; arg != "" {
		if nb, err = m.named(arg); err != nil {
			return false, err
		}
		switch {
		case nb.Kind == list.KindInbox:
			return false, errors.New("the Inbox comes first: name another list to place it by")
		case nb.ID == l.ID:
			return false, errors.New("a list is not placed next to itself")
		case parentArg == nil:
			target = nil
			if nb.ParentID != nil {
				pid := *nb.ParentID
				target = &pid
			}
		case !sameParent(nb.ParentID, target) && target == nil:
			return false, fmt.Errorf("“%s” is not at the top level", clip(nb.Name))
		case !sameParent(nb.ParentID, target):
			return false, fmt.Errorf("“%s” is not in “%s”", clip(nb.Name), clip(m.b.rows[*target].Name))
		}
	}
	if target != nil {
		switch {
		case *target == l.ID:
			return false, errors.New("a list cannot be nested in itself")
		case slices.Contains(m.b.ancestors(*target), l.ID):
			return false, fmt.Errorf("“%s” is inside it, and a list cannot go into its own sublist", clip(m.b.rows[*target].Name))
		case m.b.depth(*target)+m.b.height(l.ID) > planner.MaxDepth:
			return false, deeper(m.b.rows[*target])
		}
	}
	same := sameParent(target, l.ParentID)
	others := m.b.siblings(target, l.ID)
	var lo, hi string
	switch {
	case nb != nil:
		at := slices.Index(others, nb)
		if same {
			cur := m.b.siblings(l.ParentID, uuid.Nil)
			k := slices.Index(cur, l)
			if (before != "" && k+1 < len(cur) && cur[k+1] == nb) || (after != "" && k > 0 && cur[k-1] == nb) {
				return false, nil
			}
		}
		if before != "" {
			hi = nb.SortKey
			if at > 0 {
				lo = others[at-1].SortKey
			}
		} else {
			lo = nb.SortKey
			if at+1 < len(others) {
				hi = others[at+1].SortKey
			}
		}
	case same:
		return false, nil
	default:
		if len(others) > 0 {
			lo = others[len(others)-1].SortKey
		}
	}
	next.ParentID, next.SortKey = target, planner.KeyBetween(lo, hi)
	return true, nil
}

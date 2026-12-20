// Package plan is the import planner (spec docs/specs/2026-11-22-ticktick-import-design.md
// §5.1, §6-§8): a reader's snapshot and the workspace's state in, the sync
// mutations an import writes out, with the entities they create and the summary
// the preview and the report show. It applies the domain's bounds (planner/task,
// planner/reminder, planner/recurrence, planner/tag, planner.MaxDepth), so that
// what it plans never meets a rejection at apply time: whatever the domain would
// refuse becomes a skip or a change note here. It is pure: no clock, no I/O, ids
// from newID only, the same input giving the same plan.
package plan

import (
	"cmp"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/tasktag"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Domain bounds the planner enforces (spec §6, planner/list and planner/tag).
const (
	maxListName = 200
	maxTagName  = 64
	untitled    = "Untitled list"
)

// Build plans an import of s into the workspace st describes. It fails only for
// a snapshot that breaks the reader's contract (a task on a container the
// snapshot does not list, a container under an unknown one or under itself) or
// a state without the Inbox the snapshot needs.
func Build(s model.Snapshot, st State, newID func() uuid.UUID) (Plan, error) {
	n := len(s.Tasks)
	b := &builder{s: s, st: st, newID: newID,
		kept: make([]bool, n), byKey: map[string]int{}, ids: make([]uuid.UUID, n), rowChanges: make([][]model.Issue, n),
		noZoneNoted: make([]bool, n), tagIDs: make([][]uuid.UUID, n),
		lists: map[string]uuid.UUID{}, listed: map[string]bool{}, resolving: map[string]bool{}, firstLine: map[string]int{}, live: map[uuid.UUID]List{}, newList: map[uuid.UUID]*newList{},
		tagByKey: map[string]uuid.UUID{},
	}
	b.p.Summary = Summary{Rows: s.Rows, Lists: []Named{}, Tags: []Named{}, Skips: slices.Clone(s.Skips), Dropped: map[string]int{},
		UnknownColumns: []string{}}
	b.resolveZone()
	b.filter()
	b.remindAt()
	b.place()
	if err := b.containers(); err != nil {
		return Plan{}, err
	}
	b.tags()
	b.tasks()
	b.links()
	b.finish()
	return b.p, nil
}

type builder struct {
	s     model.Snapshot
	st    State
	newID func() uuid.UUID
	p     Plan

	// The user's zone, resolved: State.Zone, else UTC (noZone).
	zone   string
	loc    *time.Location
	noZone bool

	kept  []bool         // the rows this plan imports (not State.Old)
	byKey map[string]int // a source key's first row
	ids   []uuid.UUID    // the task id of each emitted row
	// rowChanges are the planner's changes per row; noZoneNoted marks the rows
	// that have their no_zone change.
	rowChanges  [][]model.Issue
	noZoneNoted []bool
	tagIDs      [][]uuid.UUID // each kept row's tags, in order, unique
	emitted     []int         // the rows in emission order

	hierarchy // the rows' parents and depths (place.go)

	lists     map[string]uuid.UUID // container key → list id
	listed    map[string]bool      // container keys in Summary.Lists
	resolving map[string]bool      // container keys being resolved (a loop is an error)
	live      map[uuid.UUID]List
	newList   map[uuid.UUID]*newList
	created   []*newList // in creation order

	listChanges []model.Issue  // list_renamed
	firstLine   map[string]int // container key → the line of its first row landing in it or in a list of it

	tagByKey map[string]uuid.UUID // lower-cased final name → tag id
	newTags  []*pb.Tag
}

type newList struct {
	key    string
	l      *pb.List
	parent *uuid.UUID
}

func (b *builder) resolveZone() {
	b.zone, b.loc = b.st.Zone, time.UTC
	if loc, ok := planner.LoadZone(b.st.Zone); ok {
		b.loc = loc
		return
	}
	b.zone, b.noZone = "UTC", true
}

// filter leaves out the rows an earlier import brought (State.Old, spec §7),
// counting them in AlreadyImported (no skip of their own: a re-import of a big
// backup would store every old row's title in import_run.summary), and finds
// the run's own watermark: the newest creation time it imports.
func (b *builder) filter() {
	for i, t := range b.s.Tasks {
		if _, dup := b.byKey[t.Key]; !dup {
			b.byKey[t.Key] = i
		}
		if b.st.Old(t) {
			b.p.Summary.AlreadyImported++ // counted only: a re-import's summary stays small
			continue
		}
		b.kept[i] = true
		if t.Created.After(b.p.Summary.Watermark) {
			b.p.Summary.Watermark = t.Created
		}
	}
}

// change notes what the planner changed of row i.
func (b *builder) change(i int, code, detail string) {
	t := &b.s.Tasks[i]
	b.rowChanges[i] = append(b.rowChanges[i], model.Issue{File: t.File, Line: t.Line, Title: t.Title, Code: code, Detail: detail})
}

// clean makes text storable: no NUL (PostgreSQL text and jsonb refuse it) and
// valid UTF-8 (protobuf strings must be).
func clean(s string) string { return strings.ToValidUTF8(strings.ReplaceAll(s, "\x00", ""), "�") }

func mask(paths ...string) *fieldmaskpb.FieldMask { return &fieldmaskpb.FieldMask{Paths: paths} }

// containers resolves the lists the rows go to (spec §6.1), parents first in
// the snapshot's order: the Inbox, a list an earlier run created
// (KnownContainers), a live list of the same name at the same place, or a new
// list. It writes the new lists' creates.
func (b *builder) containers() error {
	byKey := map[string]model.Container{}
	for _, c := range b.s.Containers {
		if _, dup := byKey[c.Key]; !dup {
			byKey[c.Key] = c
		}
	}
	for _, l := range b.st.Lists {
		b.live[l.ID] = l
	}
	needed := map[string]bool{}
	for i, t := range b.s.Tasks {
		if b.kept[i] && b.par[i] == noParent { // rows under a known task go to its list: no list for them alone
			if _, ok := byKey[t.Container]; !ok {
				return fmt.Errorf("plan: the task on line %d is on container %q, which the snapshot does not list", t.Line, t.Container)
			}
			needed[t.Container] = true
			for k := t.Container; k != "" && b.firstLine[k] == 0; k = byKey[k].Parent { // the list, then its folder
				b.firstLine[k] = t.Line
			}
		}
	}
	for _, c := range b.s.Containers {
		if needed[c.Key] {
			if _, err := b.resolveList(byKey, c.Key, true); err != nil {
				return err
			}
		}
	}
	// Sort keys: the new lists of one parent follow its last live child, in creation order.
	groups := map[uuid.UUID][]*newList{} // uuid.Nil: the top level
	var parents []uuid.UUID
	for _, n := range b.created {
		k := uuid.Nil
		if n.parent != nil {
			k = *n.parent
		}
		if _, ok := groups[k]; !ok {
			parents = append(parents, k)
		}
		groups[k] = append(groups[k], n)
	}
	for _, k := range parents {
		last := ""
		for _, l := range b.st.Lists {
			if (l.ParentID == nil && k == uuid.Nil || l.ParentID != nil && *l.ParentID == k) && l.SortKey > last {
				last = l.SortKey
			}
		}
		for j, key := range planner.KeysAfter(last, len(groups[k])) {
			groups[k][j].l.SortKey = key
		}
	}
	for _, n := range b.created {
		b.p.Mutations = append(b.p.Mutations, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: n.l.Id, Op: pb.Op_OP_CREATE,
			Patch: &pb.Mutation_List{List: n.l}, Mask: mask("name", "parent_id", "color", "emoji", "sort_key", "kind")})
		b.p.Entities = append(b.p.Entities, Entity{Kind: KindList, ID: uuid.MustParse(n.l.Id), SourceKey: n.key})
	}
	return nil
}

// resolveList finds or creates the list of container key; direct says rows go
// into it (a merged list is then named in the summary).
func (b *builder) resolveList(byKey map[string]model.Container, key string, direct bool) (uuid.UUID, error) {
	if id, ok := b.lists[key]; ok {
		return id, nil
	}
	c, ok := byKey[key]
	switch {
	case !ok:
		return uuid.Nil, fmt.Errorf("plan: container %q is not in the snapshot", key)
	case b.resolving[key]:
		return uuid.Nil, fmt.Errorf("plan: container %q is its own ancestor", key)
	}
	b.resolving[key] = true
	if c.Inbox {
		if b.st.InboxID == uuid.Nil {
			return uuid.Nil, errors.New("plan: the snapshot has Inbox tasks and the state no Inbox")
		}
		b.merged(key, b.st.InboxID, direct)
		return b.st.InboxID, nil
	}
	if id, ok := b.st.KnownContainers[key]; ok {
		if _, live := b.live[id]; live {
			b.merged(key, id, direct)
			return id, nil
		}
	}
	var parent *uuid.UUID
	if c.Parent != "" {
		pid, err := b.resolveList(byKey, c.Parent, false)
		if err != nil {
			return uuid.Nil, err
		}
		if b.listDepth(pid) < planner.MaxDepth { // else at the top: no room below the parent
			parent = &pid
		}
	}
	name := listName(c.Name)
	if name != strings.TrimSpace(clean(c.Name)) {
		b.listChanges = append(b.listChanges, model.Issue{File: c.File, Line: b.firstLine[key], Title: clean(c.Name), Code: model.CodeListRenamed, Detail: name})
	}
	for _, l := range b.st.Lists {
		if l.ID != b.st.InboxID && sameParent(l.ParentID, parent) && strings.EqualFold(strings.TrimSpace(l.Name), name) {
			b.merged(key, l.ID, direct)
			return l.ID, nil
		}
	}
	id := b.newID()
	hue := list.NextHue(b.st.NewestListColor)
	if n := len(b.created); n > 0 {
		hue = list.NextHue(b.created[n-1].l.GetColor())
	}
	n := &newList{key: key, parent: parent, l: &pb.List{Id: id.String(), Name: name, Color: hue, Kind: pb.ListKind_LIST_KIND_CUSTOM}}
	if parent != nil {
		n.l.ParentId = parent.String()
	}
	b.created = append(b.created, n)
	b.newList[id] = n
	b.lists[key], b.listed[key] = id, true
	b.p.Summary.Lists = append(b.p.Summary.Lists, Named{Name: name, Parent: b.listName(parent)})
	return id, nil
}

// merged records container key going into the live list id.
func (b *builder) merged(key string, id uuid.UUID, direct bool) {
	b.lists[key] = id
	if direct && !b.listed[key] {
		b.listed[key] = true
		l := b.live[id]
		name := strings.TrimSpace(l.Name)
		if id == b.st.InboxID && name == "" {
			name = "Inbox"
		}
		b.p.Summary.Lists = append(b.p.Summary.Lists, Named{Name: name, Parent: b.listName(l.ParentID), Merged: true})
	}
}

// listName is the name of a live or new list ("" for none).
func (b *builder) listName(id *uuid.UUID) string {
	if id == nil {
		return ""
	}
	if n, ok := b.newList[*id]; ok {
		return n.l.GetName()
	}
	return strings.TrimSpace(b.live[*id].Name)
}

// listDepth is the level of a live or new list (1 at the top).
func (b *builder) listDepth(id uuid.UUID) int {
	d := 1
	for p := b.parentList(id); p != nil && d <= planner.MaxDepth; p = b.parentList(*p) {
		d++
	}
	return d
}

func (b *builder) parentList(id uuid.UUID) *uuid.UUID {
	if n, ok := b.newList[id]; ok {
		return n.parent
	}
	return b.live[id].ParentID
}

func sameParent(a, b *uuid.UUID) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// listName is a source list's name as a list here: trimmed, at most 200 runes,
// "Untitled list" when blank.
func listName(raw string) string {
	name := strings.TrimSpace(clean(raw))
	if r := []rune(name); len(r) > maxListName {
		name = strings.TrimSpace(string(r[:maxListName]))
	}
	if name == "" {
		return untitled
	}
	return name
}

// tags matches the rows' tags to live tags by name, case-insensitively, or
// creates them (spec §6.7), in first-use order.
func (b *builder) tags() {
	live := map[string]Tag{}
	last := ""
	for _, g := range b.st.Tags {
		if k := strings.ToLower(strings.TrimSpace(g.Name)); live[k].ID == uuid.Nil {
			live[k] = g
		}
		last = max(last, g.SortKey)
	}
	for i, t := range b.s.Tasks {
		if !b.kept[i] {
			continue
		}
		for _, raw := range t.Tags {
			name, ok := b.tagName(i, raw)
			if !ok {
				continue
			}
			key := strings.ToLower(name)
			id, ok := b.tagByKey[key]
			if !ok {
				if g, ok := live[key]; ok {
					id = g.ID
					b.p.Summary.Tags = append(b.p.Summary.Tags, Named{Name: strings.TrimSpace(g.Name), Merged: true})
				} else {
					id = b.newID()
					hue := list.NextHue(b.st.NewestTagColor)
					if n := len(b.newTags); n > 0 {
						hue = list.NextHue(b.newTags[n-1].GetColor())
					}
					b.newTags = append(b.newTags, &pb.Tag{Id: id.String(), Name: name, Color: hue})
					b.p.Summary.Tags = append(b.p.Summary.Tags, Named{Name: name})
				}
				b.tagByKey[key] = id
			}
			if !slices.Contains(b.tagIDs[i], id) {
				b.tagIDs[i] = append(b.tagIDs[i], id)
			}
		}
	}
	keys := planner.KeysAfter(last, len(b.newTags))
	for j, g := range b.newTags {
		g.SortKey = keys[j]
		b.p.Mutations = append(b.p.Mutations, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TAG, Id: g.Id, Op: pb.Op_OP_CREATE,
			Patch: &pb.Mutation_Tag{Tag: g}, Mask: mask("name", "color", "sort_key")})
		b.p.Entities = append(b.p.Entities, Entity{Kind: KindTag, ID: uuid.MustParse(g.Id), SourceKey: "g:" + strings.ToLower(g.Name)})
	}
}

// tagName is a source tag as a tag name here (planner/tag: no whitespace, 1-64
// runes): each whitespace run becomes "-", a long name is cut, a blank one dropped.
func (b *builder) tagName(i int, raw string) (string, bool) {
	c := clean(raw)
	name := strings.TrimSpace(c)
	if name == "" {
		b.change(i, model.CodeTagDropped, c)
		return "", false
	}
	if strings.IndexFunc(name, unicode.IsSpace) >= 0 {
		renamed := strings.Join(strings.Fields(name), "-")
		b.change(i, model.CodeTagRenamed, name+" → "+renamed)
		name = renamed
	}
	if utf8.RuneCountInString(name) > maxTagName {
		name = string([]rune(name)[:maxTagName])
		b.change(i, model.CodeTagCut, name)
	}
	return name, true
}

// links writes one task_tag per task and tag, in task order.
func (b *builder) links() {
	for _, i := range b.emitted {
		for _, tag := range b.tagIDs[i] {
			id := tasktag.LinkID(b.ids[i], tag)
			b.p.Mutations = append(b.p.Mutations, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK_TAG, Id: id.String(), Op: pb.Op_OP_CREATE,
				Patch: &pb.Mutation_TaskTag{TaskTag: &pb.TaskTag{Id: id.String(), TaskId: b.ids[i].String(), TagId: tag.String()}},
				Mask:  mask("task_id", "tag_id")})
		}
	}
}

// finish gathers the changes and makes the summary's text storable.
func (b *builder) finish() {
	sum := &b.p.Summary
	for i, t := range b.s.Tasks {
		if b.kept[i] {
			sum.Changes = append(sum.Changes, t.Changes...)
			sum.Changes = append(sum.Changes, b.rowChanges[i]...)
		}
	}
	sum.Changes = append(sum.Changes, b.listChanges...)
	if sum.Changes == nil {
		sum.Changes = []model.Issue{}
	}
	for _, group := range [][]model.Issue{sum.Skips, sum.Changes} {
		for j := range group {
			group[j].File, group[j].Title, group[j].Detail = clean(group[j].File), clean(group[j].Title), clean(group[j].Detail)
		}
		slices.SortStableFunc(group, func(a, b model.Issue) int {
			return cmp.Or(cmp.Compare(a.File, b.File), cmp.Compare(a.Line, b.Line))
		})
	}
	if sum.Skips == nil {
		sum.Skips = []model.Issue{}
	}
	for k, v := range b.s.Dropped {
		sum.Dropped[k] = v
	}
	for _, c := range b.s.UnknownColumns {
		sum.UnknownColumns = append(sum.UnknownColumns, clean(c))
	}
}

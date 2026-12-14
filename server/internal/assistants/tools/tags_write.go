package tools

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/tag"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// toolManageTags is manage_tags' name.
const toolManageTags = "manage_tags"

// NewTag is one tag manage_tags creates.
type NewTag struct {
	Name  string `json:"name" jsonschema:"Its name, without # or spaces (deep-work); no other tag has it, in any case."`
	Color string `json:"color,omitempty" jsonschema:"blue, green, red, orange, purple, pink, amber or neutral; the colour after the newest tag's when absent, as in the app."`
}

// TagPatch is one tag's change: a field left out stays as it is.
type TagPatch struct {
	Tag   string `json:"tag" jsonschema:"The tag to change: its id or name (get_lists)."`
	Name  string `json:"name,omitempty" jsonschema:"Its new name, without # or spaces; no other tag has it, in any case."`
	Color string `json:"color,omitempty" jsonschema:"Its new colour: blue, green, red, orange, purple, pink, amber or neutral."`
}

// ManageTagsIn is manage_tags' input.
type ManageTagsIn struct {
	Create  []NewTag   `json:"create,omitempty" jsonschema:"Tags to create, in order, each after the person's tags."`
	Update  []TagPatch `json:"update,omitempty" jsonschema:"Changes to existing tags, applied after the creates."`
	Delete  []string   `json:"delete,omitempty" jsonschema:"Tags to delete, by id or name, last: each goes to Trash for 30 days, off its tasks until it is restored."`
	Summary string     `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia (Tidied the tags); Created / Changed / Deleted N tags when absent."`
}

func addManageTags(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolManageTags, "Manage tags",
		"Creates, renames, recolours and deletes the person's tags in one change the person can undo: up to 50, the creates "+
			"first, then the changes, then the deletes. A tag's name has no spaces, and no two tags share one in any case. "+
			"A deleted tag goes to Trash, as in the app: it leaves its tasks and comes back onto them with "+toolRestore+
			" within 30 days. The whole call is checked first: a problem with any tag changes nothing and names it. "+
			"Answers each tag as it is now and the change's id.", true), t.manageTags)
}

// errNoTags answers a manage_tags call without a tag.
var errNoTags error = &refusal{msg: "Give at least one tag to create, change or delete."}

// tagShelf is manage_tags' view of the workspace's tags: the live ones as the call's changes leave them, the names of
// those in Trash, and what a new tag's colour and key follow (the web's tag create).
type tagShelf struct {
	live  map[uuid.UUID]*tag.Tag
	order []uuid.UUID
	// trashed are the names of the tags in Trash, by id.
	trashed map[uuid.UUID]string
	// lastKey is the last key of every tag, Trash included (endSortKey); newestColor the newest live tag's colour
	// (nextTagHue), the call's new ones the newest of all.
	lastKey, newestColor string
}

func (t *toolset) readTagShelf(ctx context.Context, ws uuid.UUID) (*tagShelf, error) {
	rows, err := t.q.TagsForBootstrap(ctx, pgUUID(ws))
	if err != nil {
		return nil, fmt.Errorf("tags: %w", err)
	}
	s := &tagShelf{live: make(map[uuid.UUID]*tag.Tag, len(rows)), trashed: map[uuid.UUID]string{}}
	var newest *tag.Tag
	for _, r := range rows {
		s.lastKey = max(s.lastKey, r.SortKey)
		if r.DeletedAt.Valid {
			s.trashed[r.ID.Bytes] = r.Name
			continue
		}
		g := &tag.Tag{ID: r.ID.Bytes, WorkspaceID: r.WorkspaceID.Bytes, Name: r.Name, Color: r.Color, SortKey: r.SortKey, CreatedAt: r.CreatedAt.Time}
		s.add(g)
		if newest == nil || g.CreatedAt.After(newest.CreatedAt) || (g.CreatedAt.Equal(newest.CreatedAt) && bytes.Compare(g.ID[:], newest.ID[:]) > 0) {
			newest = g
		}
	}
	if newest != nil {
		s.newestColor = newest.Color
	}
	return s, nil
}

func (s *tagShelf) add(g *tag.Tag) {
	s.live[g.ID] = g
	s.order = append(s.order, g.ID)
}

// holder is the live tag but except called name in any case (the web's findTagByName and renameTo), nil when none.
func (s *tagShelf) holder(name string, except uuid.UUID) *tag.Tag {
	key := strings.ToLower(name)
	for _, id := range s.order {
		if g := s.live[id]; id != except && strings.ToLower(g.Name) == key {
			return g
		}
	}
	return nil
}

// find is the live tag arg names: its id, or its name in any case; in words when none or several do (a tag in Trash
// named by its id: errInTrash, with its name).
func (s *tagShelf) find(arg string) (*tag.Tag, error) {
	arg = strings.TrimSpace(arg)
	id, idErr := uuid.Parse(arg)
	key := strings.ToLower(arg)
	var found []*tag.Tag
	for _, gid := range s.order {
		if g := s.live[gid]; (idErr == nil && gid == id) || strings.ToLower(g.Name) == key {
			found = append(found, g)
		}
	}
	switch {
	case len(found) == 1:
		return found[0], nil
	case len(found) > 1:
		return nil, fmt.Errorf("%d tags are called “%s”: give the tag's id (get_lists shows them)", len(found), clip(arg))
	}
	if name, ok := s.trashed[id]; idErr == nil && ok {
		return &tag.Tag{ID: id, Name: name}, errInTrash
	}
	return nil, fmt.Errorf("no tag is called or has the id “%s” (get_lists shows them)", clip(arg))
}

// tagItem is one item of a manage_tags call: its tag, and the batch a delete moves it into.
type tagItem struct {
	id    uuid.UUID
	batch string
}

// manageTags mirrors the web's tag commands: a create as task.addTag's new tag (nextTagHue, endSortKey), tag.rename
// and tag.setColor as one UPDATE of their union (R27), tag.delete as the tag's DELETE into a batch of its own, which
// leaves its links (only a purge drops them; no tool purges a tag).
func (t *toolset) manageTags(ctx context.Context, c Caller, in ManageTagsIn) (ChangeOut, error) {
	n := len(in.Create) + len(in.Update) + len(in.Delete)
	if n == 0 {
		return ChangeOut{}, errNoTags
	}
	if n > maxOrganize {
		return ChangeOut{}, &refusal{msg: fmt.Sprintf("At most %d tags in one call; this one has %d: send them in parts.", maxOrganize, n)}
	}
	summary, err := readSummary(in.Summary)
	if err != nil {
		return ChangeOut{}, err
	}
	s, err := t.readTagShelf(ctx, c.WorkspaceID)
	if err != nil {
		return ChangeOut{}, fmt.Errorf("%s: %w", toolManageTags, err)
	}
	var (
		items  []tagItem
		names  []string
		muts   []*pb.Mutation
		parts  []part
		edited int
	)
	emit := func(m *pb.Mutation) {
		muts, parts = append(muts, m), append(parts, part{item: len(items) - 1})
	}
	made := map[uuid.UUID]bool{}
	for i, nt := range in.Create {
		label := numbered("New tag", i, nt.Name)
		g, err := s.create(c.WorkspaceID, nt)
		if err != nil {
			return ChangeOut{}, itemRefusal(toolManageTags, label, err)
		}
		made[g.ID] = true
		items, names = append(items, tagItem{id: g.ID}), append(names, label)
		emit(&pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TAG, Id: g.ID.String(), Op: pb.Op_OP_CREATE,
			Patch: &pb.Mutation_Tag{Tag: &pb.Tag{Id: g.ID.String(), Name: g.Name, Color: g.Color, SortKey: g.SortKey}},
			Mask:  &fieldmaskpb.FieldMask{Paths: []string{"name", "color", "sort_key"}}})
	}
	touched := map[uuid.UUID]bool{}
	// target is the live tag an update or a delete names, refused when the call creates or changes it already.
	target := func(kind string, i int, arg string) (*tag.Tag, string, error) {
		g, err := s.find(arg)
		label := numbered(kind, i, "")
		if g != nil {
			label = numbered(kind, i, g.Name)
		}
		switch {
		case err != nil:
		case made[g.ID]:
			err = errors.New("it is created in this call: give its name and color there")
		case touched[g.ID]:
			err = errors.New("it is changed earlier in this call: give each tag once")
		}
		if err != nil {
			return nil, "", itemRefusal(toolManageTags, label, err)
		}
		touched[g.ID] = true
		return g, label, nil
	}
	for i, p := range in.Update {
		g, label, err := target("Tag change", i, p.Tag)
		if err != nil {
			return ChangeOut{}, err
		}
		paths, err := s.change(g, p)
		if err != nil {
			return ChangeOut{}, itemRefusal(toolManageTags, label, err)
		}
		items, names = append(items, tagItem{id: g.ID}), append(names, label)
		if len(paths) > 0 {
			edited++
			emit(&pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TAG, Id: g.ID.String(), Op: pb.Op_OP_UPDATE,
				Patch: &pb.Mutation_Tag{Tag: &pb.Tag{Id: g.ID.String(), Name: g.Name, Color: g.Color}}, Mask: &fieldmaskpb.FieldMask{Paths: paths}})
		}
	}
	for i, arg := range in.Delete {
		g, label, err := target("Tag to delete", i, arg)
		if err != nil {
			return ChangeOut{}, err
		}
		batch, err := uuid.NewV7()
		if err != nil {
			return ChangeOut{}, fmt.Errorf("%s: batch id: %w", toolManageTags, err)
		}
		items, names = append(items, tagItem{id: g.ID, batch: batch.String()}), append(names, label)
		emit(&pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TAG, Id: g.ID.String(), Op: pb.Op_OP_DELETE, TrashBatchId: batch.String()})
	}
	if summary == "" {
		summary = summarize("tag", tally{"created", len(in.Create)}, tally{"changed", edited}, tally{"deleted", len(in.Delete)})
	}
	out := ChangeOut{Summary: summary, Done: []ItemOut{}, Failed: []Failure{}}
	done := make([]bool, len(items))
	for i := range done {
		done[i] = true
	}
	actionID := uuid.Nil
	if len(muts) > 0 {
		var results []*pb.MutationResult
		if actionID, results, err = t.push(ctx, c, toolManageTags, summary, muts); err != nil {
			return ChangeOut{}, err
		}
		done, out.Failed = failures(parts, results, names)
	}
	for i, it := range items {
		if done[i] {
			g := s.live[it.id]
			out.Done = append(out.Done, ItemOut{Kind: "tag", ID: g.ID.String(), Name: g.Name, Color: g.Color, Batch: it.batch})
		}
	}
	return changed(out, actionID), nil
}

// create validates and builds a new tag: its name (readTagName) no live tag has in any case, its colour (the hue after
// the newest live tag's when none is given) and the key after every tag's, Trash included; the shelf holds it after.
func (s *tagShelf) create(ws uuid.UUID, nt NewTag) (*tag.Tag, error) {
	name, err := readTagName(nt.Name)
	if err != nil {
		return nil, err
	}
	if h := s.holder(name, uuid.Nil); h != nil {
		return nil, fmt.Errorf("a tag called “%s” exists already", clip(h.Name))
	}
	color := list.NextHue(s.newestColor)
	if strings.TrimSpace(nt.Color) != "" {
		if color, err = readHue(nt.Color); err != nil {
			return nil, err
		}
	}
	id, err := uuid.NewV7()
	if err != nil {
		return nil, broken{fmt.Errorf("tag id: %w", err)}
	}
	g := &tag.Tag{ID: id, WorkspaceID: ws, Name: name, Color: color, SortKey: planner.KeyBetween(s.lastKey, "")}
	if e := tag.Validate(*g, planner.OpCreate, tag.Facts{}); e != nil {
		return nil, errors.New(e.Message)
	}
	s.add(g)
	s.lastKey, s.newestColor = g.SortKey, color
	return g, nil
}

// change validates p on tag g and applies it: a name no other live tag has in any case (a change of case is a
// rename), a hue; the paths it writes, name then color, none when g has both already.
func (s *tagShelf) change(g *tag.Tag, p TagPatch) ([]string, error) {
	if p.Name == "" && p.Color == "" {
		return nil, errors.New("nothing to change: give a name or color")
	}
	next := *g
	var paths []string
	if p.Name != "" {
		name, err := readTagName(p.Name)
		if err != nil {
			return nil, err
		}
		if h := s.holder(name, g.ID); h != nil {
			return nil, fmt.Errorf("a tag called “%s” exists already", clip(h.Name))
		}
		if name != g.Name {
			next.Name, paths = name, append(paths, "name")
		}
	}
	if p.Color != "" {
		hue, err := readHue(p.Color)
		if err != nil {
			return nil, err
		}
		if hue != g.Color {
			next.Color, paths = hue, append(paths, "color")
		}
	}
	if len(paths) == 0 {
		return nil, nil
	}
	if e := tag.Validate(next, planner.OpUpdate, tag.Facts{Prev: g}); e != nil {
		return nil, errors.New(e.Message)
	}
	*g = next
	return paths, nil
}

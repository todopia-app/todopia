package entity

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// ListRow is the row type of the list entity.
type ListRow struct{ list.List }

// ID implements Row.
func (r ListRow) ID() uuid.UUID { return r.List.ID }

// Kind implements Row (it shadows the embedded list.List.Kind field; use
// r.List.Kind for the list kind string).
func (ListRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_LIST }

// ListCodec is the Entity of kind list.
type ListCodec struct{}

var listMask = maskRules{
	allowed:    set("parent_id", "name", "color", "emoji", "sort_key", "cover", "goal_id"),
	createOnly: set("kind"),
	owned:      set("id", "workspace_id", "created_at", "updated_at", "deleted_at", "trash_batch_id"),
}

// Kind implements Entity.
func (ListCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_LIST }

func asList(r Row) (*list.List, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case ListRow:
		l := v.List
		return &l, nil
	default:
		return nil, wrongRow("list", r)
	}
}

// listFromDB converts a stored row; a stored cover that does not decode is an infrastructure error (as a task's).
func listFromDB(r q.List) (list.List, error) {
	cv, err := coverFromJSON(r.Cover)
	if err != nil {
		return list.List{}, fmt.Errorf("list %s: %w", goUUID(r.ID), err)
	}
	return list.List{
		ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), ParentID: goUUIDp(r.ParentID),
		Name: r.Name, Color: r.Color, Emoji: r.Emoji, SortKey: r.SortKey, Kind: r.Kind,
		CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt),
		DeletedAt: goTSp(r.DeletedAt), TrashBatchID: goUUIDp(r.TrashBatchID), Cover: cv, GoalID: goUUIDp(r.GoalID),
	}, nil
}

// Load implements Entity.
func (ListCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetList(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load list: %w", err)
	}
	if goUUID(r.WorkspaceID) != ws {
		return nil, false, nil
	}
	l, err := listFromDB(r)
	if err != nil {
		return nil, false, err
	}
	return ListRow{l}, true, nil
}

// Merge implements Entity.
func (ListCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	l := list.List{ID: id, WorkspaceID: ws}
	if !create {
		c, err := asList(cur)
		if err != nil {
			return nil, err
		}
		l = *c
	}
	if e := listMask.check("list", mask, create); e != nil {
		return nil, e
	}
	p, e := patchAs[*pb.List]("list", patch, mask)
	if e != nil {
		return nil, e
	}
	for _, path := range mask {
		switch path {
		case "parent_id":
			pid, err := parseUUIDp(path, p.GetParentId())
			if err != nil {
				return nil, planner.Reject(planner.CodeInvalid, "%v", err)
			}
			l.ParentID = pid
		case "name":
			l.Name = p.GetName()
		case "color":
			l.Color = p.GetColor()
		case "emoji":
			l.Emoji = p.GetEmoji()
		case "sort_key":
			l.SortKey = p.GetSortKey()
		case "cover":
			cv, err := coverFromPB(p.GetCover())
			if err != nil {
				return nil, planner.Reject(planner.CodeInvalid, "list field %q: %v", path, err)
			}
			l.Cover = cv
		case "goal_id": // "" clears
			gid, err := parseUUIDp(path, p.GetGoalId())
			if err != nil {
				return nil, planner.Reject(planner.CodeInvalid, "%v", err)
			}
			l.GoalID = gid
		case "kind":
			k, ok := listKindFromPB(p.GetKind())
			if !ok {
				return nil, planner.Reject(planner.CodeInvalid, "list field %q has an unknown value", path)
			}
			l.Kind = k
		}
	}
	return ListRow{l}, nil
}

// SetTrash implements Entity.
func (ListCodec) SetTrash(r Row, deletedAt *time.Time, batch *uuid.UUID, now time.Time) (Row, error) {
	l, err := asList(r)
	if err != nil || l == nil {
		return nil, errors.Join(err, errors.New("entity: SetTrash needs a list row"))
	}
	if deletedAt != nil {
		t := micro(*deletedAt)
		deletedAt = &t
	}
	l.DeletedAt, l.TrashBatchID, l.UpdatedAt = deletedAt, batch, micro(now)
	return ListRow{*l}, nil
}

// Validate implements Entity.
func (ListCodec) Validate(ctx context.Context, tx pgx.Tx, ws uuid.UUID, prev, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asList(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs a list row"))
	}
	p, err := asList(prev)
	if err != nil {
		return nil, err
	}
	qs := q.New(tx)
	f := list.Facts{Prev: p}
	switch op {
	case planner.OpCreate, planner.OpUpdate:
		now = micro(now)
		n.UpdatedAt = now
		if op == planner.OpCreate {
			n.CreatedAt = now
			n.DeletedAt, n.TrashBatchID = nil, nil
			if p == nil {
				if _, err := qs.GetList(ctx, pgUUID(n.ID)); err == nil {
					return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.ID)
				} else if !errors.Is(err, pgx.ErrNoRows) {
					return nil, fmt.Errorf("check list id: %w", err)
				}
			}
		}
		if n.ParentID != nil {
			moved := p != nil && !sameID(p.ParentID, n.ParentID)
			if err := loadListParentFacts(ctx, qs, ws, n, moved, &f); err != nil {
				return nil, err
			}
		}
		if list.GoalChanged(p, n) { // ADR 0075: checked as a task's link, only when it changes
			gr, err := qs.GetGoal(ctx, pgUUID(*n.GoalID))
			f.GoalChecked = true
			if f.GoalFound, f.GoalLive, f.GoalSameWS, err = goalLookup(gr, err, ws); err != nil {
				return nil, fmt.Errorf("load list goal: %w", err)
			}
			list.NormalizeGoal(n, f)
		}
	case planner.OpPurge:
		c, err := qs.CountListChildren(ctx, pgUUID(n.ID))
		if err != nil {
			return nil, fmt.Errorf("count list children: %w", err)
		}
		f.HasChildren = c > 0
	}
	if e := list.Validate(*n, op, f); e != nil {
		return nil, e
	}
	if op == planner.OpDelete {
		if rej, err := checkDeleteBatch(ctx, tx, ws, n.TrashBatchID); err != nil {
			return nil, err
		} else if rej != nil {
			return nil, rej
		}
	}
	return ListRow{*n}, nil
}

func loadListParentFacts(ctx context.Context, qs *q.Queries, ws uuid.UUID, n *list.List, moved bool, f *list.Facts) error {
	pr, err := qs.GetList(ctx, pgUUID(*n.ParentID))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("load parent list: %w", err)
	}
	f.ParentFound = true
	f.ParentLive = !pr.DeletedAt.Valid
	f.ParentSameWS = goUUID(pr.WorkspaceID) == ws
	anc, err := qs.ListAncestors(ctx, pr.ID)
	if err != nil {
		return fmt.Errorf("list ancestors: %w", err)
	}
	seen := map[uuid.UUID]bool{*n.ParentID: true}
	f.AncestorIDs = []uuid.UUID{*n.ParentID}
	for _, a := range anc {
		if goUUID(a.WorkspaceID) != ws {
			f.ParentSameWS = false
		}
		if id := goUUID(a.ID); !seen[id] {
			seen[id] = true
			f.AncestorIDs = append(f.AncestorIDs, id)
		}
	}
	if moved {
		desc, err := qs.ListDescendants(ctx, pgUUID(n.ID))
		if err != nil {
			return fmt.Errorf("list descendants: %w", err)
		}
		nodes := make([]treeNode, len(desc))
		for i, d := range desc {
			nodes[i] = treeNode{ID: goUUID(d.ID), Parent: goUUIDp(d.ParentID), Live: !d.DeletedAt.Valid}
		}
		_, f.SubtreeHeight = liveSubtree(n.ID, nodes)
	}
	return nil
}

// MayCascade implements CascadeChecker.
func (ListCodec) MayCascade(_, _ Row, op planner.Op) bool { return op == planner.OpDelete }

// Cascade implements Entity: a DELETE trashes the live descendant lists and every live task in
// them (OpDelete).
func (ListCodec) Cascade(ctx context.Context, tx pgx.Tx, ws uuid.UUID, _, next Row, op planner.Op) ([]Out, error) {
	if op != planner.OpDelete {
		return nil, nil
	}
	n, err := asList(next)
	if err != nil || n == nil || n.DeletedAt == nil {
		return nil, errors.Join(err, errors.New("entity: list delete cascade needs a trashed list row"))
	}
	qs := q.New(tx)
	desc, err := qs.ListDescendants(ctx, pgUUID(n.ID))
	if err != nil {
		return nil, fmt.Errorf("list descendants: %w", err)
	}
	nodes := make([]treeNode, len(desc))
	for i, d := range desc {
		nodes[i] = treeNode{ID: goUUID(d.ID), Parent: goUUIDp(d.ParentID), Live: !d.DeletedAt.Valid}
	}
	ids, _ := liveSubtree(n.ID, nodes)
	var out []Row
	if len(ids) > 0 {
		lists, err := qs.ListsByIDs(ctx, pgUUIDs(ids))
		if err != nil {
			return nil, fmt.Errorf("lists by ids: %w", err)
		}
		byID := make(map[uuid.UUID]q.List, len(lists))
		for _, l := range lists {
			byID[goUUID(l.ID)] = l
		}
		for _, id := range ids {
			r, ok := byID[id]
			if !ok || goUUID(r.WorkspaceID) != ws || r.DeletedAt.Valid {
				continue
			}
			l, err := listFromDB(r)
			if err != nil {
				return nil, err
			}
			l.DeletedAt, l.TrashBatchID, l.UpdatedAt = n.DeletedAt, n.TrashBatchID, n.UpdatedAt
			out = append(out, ListRow{l})
		}
	}
	tasks, err := qs.TasksInLists(ctx, pgUUIDs(append([]uuid.UUID{n.ID}, ids...)))
	if err != nil {
		return nil, fmt.Errorf("tasks in lists: %w", err)
	}
	for _, r := range tasks {
		if goUUID(r.WorkspaceID) != ws || r.DeletedAt.Valid {
			continue
		}
		t, err := TaskFromDB(r)
		if err != nil {
			return nil, err
		}
		t.DeletedAt, t.TrashBatchID, t.UpdatedAt = n.DeletedAt, n.TrashBatchID, n.UpdatedAt
		out = append(out, TaskRow{Task: t})
	}
	return outs(out, planner.OpDelete), nil
}

// Write implements Entity.
func (c ListCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter.
func (ListCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error {
	l, err := asList(r)
	if err != nil || l == nil {
		return errors.Join(err, errors.New("entity: Write needs a list row"))
	}
	if op == planner.OpPurge {
		if err := qs.DeleteListHard(ctx, pgUUID(l.ID)); err != nil {
			return fmt.Errorf("purge list: %w", err)
		}
		return nil
	}
	if l.CreatedAt.IsZero() || l.UpdatedAt.IsZero() {
		return errors.New("entity: list row has no created_at/updated_at")
	}
	cv, err := coverJSON(l.Cover)
	if err != nil {
		return fmt.Errorf("write list: %w", err)
	}
	if !existed {
		err = qs.InsertList(ctx, q.InsertListParams{
			ID: pgUUID(l.ID), WorkspaceID: pgUUID(l.WorkspaceID), ParentID: pgUUIDp(l.ParentID),
			Name: l.Name, Color: l.Color, Emoji: l.Emoji, SortKey: l.SortKey, Kind: l.Kind,
			CreatedAt: pgTS(l.CreatedAt), UpdatedAt: pgTS(l.UpdatedAt), Cover: cv, GoalID: pgUUIDp(l.GoalID),
		})
	} else {
		err = qs.UpdateList(ctx, q.UpdateListParams{
			ID: pgUUID(l.ID), ParentID: pgUUIDp(l.ParentID), Name: l.Name, Color: l.Color, Emoji: l.Emoji,
			SortKey: l.SortKey, UpdatedAt: pgTS(l.UpdatedAt), DeletedAt: pgTSp(l.DeletedAt),
			TrashBatchID: pgUUIDp(l.TrashBatchID), Cover: cv, GoalID: pgUUIDp(l.GoalID),
		})
	}
	if err != nil {
		return fmt.Errorf("write list: %w", err)
	}
	return nil
}

// Encode implements Entity.
func (ListCodec) Encode(r Row) ([]byte, error) {
	l, err := asList(r)
	if err != nil || l == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a list row"))
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(ToPBList(*l))
}

// EncodeChange implements ChangeEncoder.
func (ListCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	l, err := asList(r)
	if err != nil || l == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a list row"))
	}
	m := ToPBList(*l)
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_List{List: m}
	return b, nil
}

// Restore implements Entity.
func (ListCodec) Restore(ctx context.Context, tx pgx.Tx, ws, id, batch uuid.UUID, now time.Time) ([]Row, *planner.Error, error) {
	qs := q.New(tx)
	b, err := loadBatch(ctx, tx, ws, batch)
	if err != nil {
		return nil, nil, err
	}
	if b.empty() {
		return nil, planner.Reject(planner.CodeNotFound, "trash batch %s not found", batch), nil
	}
	inBatch := make(map[uuid.UUID]bool, len(b.lists))
	var root list.List
	for _, l := range b.lists {
		inBatch[l.ID] = true
		if l.ID == id {
			root = l
		}
	}
	if !inBatch[id] {
		return nil, planner.Reject(planner.CodeInvalid, "list %s is not part of trash batch %s", id, batch), nil
	}
	if roots := b.roots(); len(roots) != 1 || roots[0] != id {
		return nil, planner.Reject(planner.CodeInvalid, "list %s is not the only root of trash batch %s", id, batch), nil
	}
	var anc []uuid.UUID
	if root.ParentID != nil {
		pr, err := qs.GetList(ctx, pgUUID(*root.ParentID))
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, planner.Reject(planner.CodeNotFound, "parent list %s not found", *root.ParentID), nil
		}
		if err != nil {
			return nil, nil, fmt.Errorf("load parent list: %w", err)
		}
		if pr.DeletedAt.Valid {
			return nil, planner.Reject(planner.CodeDeleted, "parent list %s is in the trash; restore it first", *root.ParentID), nil
		}
		if anc, err = listAncestorChain(ctx, qs, *root.ParentID); err != nil {
			return nil, nil, err
		}
	}
	desc, err := qs.ListDescendants(ctx, pgUUID(id))
	if err != nil {
		return nil, nil, fmt.Errorf("list descendants: %w", err)
	}
	nodes := make([]treeNode, len(desc))
	for i, d := range desc {
		did := goUUID(d.ID)
		nodes[i] = treeNode{ID: did, Parent: goUUIDp(d.ParentID), Live: !d.DeletedAt.Valid || inBatch[did]}
	}
	_, height := liveSubtree(id, nodes)
	if e := planner.CheckAncestry(id, anc, height); e != nil {
		return nil, e, nil
	}

	now = micro(now)
	var out []Row
	for _, l := range parentFirst(b.lists, func(l list.List) uuid.UUID { return l.ID }, func(l list.List) *uuid.UUID { return l.ParentID }) {
		l.DeletedAt, l.TrashBatchID, l.UpdatedAt = nil, nil, now
		out = append(out, ListRow{l})
	}
	restored, e, err := restoreTasks(ctx, qs, b.tasks, now)
	if e != nil || err != nil {
		return nil, e, err
	}
	for _, t := range restored {
		out = append(out, TaskRow{Task: t})
	}
	links, err := taskLinks(ctx, qs, ws, restored, now)
	if err != nil {
		return nil, nil, err
	}
	return append(out, links...), nil, nil
}

// listAncestorChain returns [parent, its ancestors...] deduplicated, parent first.
func listAncestorChain(ctx context.Context, qs *q.Queries, parent uuid.UUID) ([]uuid.UUID, error) {
	anc, err := qs.ListAncestors(ctx, pgUUID(parent))
	if err != nil {
		return nil, fmt.Errorf("list ancestors: %w", err)
	}
	seen := map[uuid.UUID]bool{parent: true}
	out := []uuid.UUID{parent}
	for _, a := range anc {
		if id := goUUID(a.ID); !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out, nil
}

func pgUUIDs(ids []uuid.UUID) []pgtype.UUID {
	out := make([]pgtype.UUID, len(ids))
	for i, id := range ids {
		out[i] = pgUUID(id)
	}
	return out
}

func listKindFromPB(k pb.ListKind) (string, bool) {
	switch k {
	case pb.ListKind_LIST_KIND_INBOX:
		return list.KindInbox, true
	case pb.ListKind_LIST_KIND_CUSTOM:
		return list.KindCustom, true
	}
	return "", false
}

func listKindToPB(k string) pb.ListKind {
	switch k {
	case list.KindInbox:
		return pb.ListKind_LIST_KIND_INBOX
	case list.KindCustom:
		return pb.ListKind_LIST_KIND_CUSTOM
	}
	return pb.ListKind_LIST_KIND_UNSPECIFIED
}

// ToPBList converts a domain list to its protocol message.
func ToPBList(l list.List) *pb.List {
	return &pb.List{
		Id: l.ID.String(), WorkspaceId: l.WorkspaceID.String(), ParentId: pbUUIDp(l.ParentID),
		Name: l.Name, Color: l.Color, Emoji: l.Emoji, SortKey: l.SortKey, Kind: listKindToPB(l.Kind),
		CreatedAt: pbTSv(l.CreatedAt), UpdatedAt: pbTSv(l.UpdatedAt),
		DeletedAt: pbTS(l.DeletedAt), TrashBatchId: pbUUIDp(l.TrashBatchID), Cover: coverToPB(l.Cover),
		GoalId: pbUUIDp(l.GoalID),
	}
}

// FromPBList converts a protocol list to the domain type; malformed ids,
// timestamps or an unknown kind are an error. Empty ids decode to the zero UUID.
func FromPBList(m *pb.List) (list.List, error) {
	var l list.List
	var err error
	if l.ID, err = parseUUID("id", m.GetId()); err != nil {
		return list.List{}, err
	}
	if l.WorkspaceID, err = parseUUID("workspace_id", m.GetWorkspaceId()); err != nil {
		return list.List{}, err
	}
	if l.ParentID, err = parseUUIDp("parent_id", m.GetParentId()); err != nil {
		return list.List{}, err
	}
	if l.TrashBatchID, err = parseUUIDp("trash_batch_id", m.GetTrashBatchId()); err != nil {
		return list.List{}, err
	}
	if l.GoalID, err = parseUUIDp("goal_id", m.GetGoalId()); err != nil {
		return list.List{}, err
	}
	var ok bool
	if l.Kind, ok = listKindFromPB(m.GetKind()); !ok {
		return list.List{}, fmt.Errorf("kind: unknown value %v", m.GetKind())
	}
	l.Name, l.Color, l.Emoji, l.SortKey = m.GetName(), m.GetColor(), m.GetEmoji(), m.GetSortKey()
	if l.Cover, err = coverFromPB(m.GetCover()); err != nil {
		return list.List{}, fmt.Errorf("cover: %w", err)
	}
	ts, err := tsOrZero("created_at", m.GetCreatedAt())
	if err != nil {
		return list.List{}, err
	}
	l.CreatedAt = ts
	if ts, err = tsOrZero("updated_at", m.GetUpdatedAt()); err != nil {
		return list.List{}, err
	}
	l.UpdatedAt = ts
	if l.DeletedAt, err = goTSpb("deleted_at", m.GetDeletedAt()); err != nil {
		return list.List{}, err
	}
	return l, nil
}

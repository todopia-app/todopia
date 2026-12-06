//go:build integration

package sync_test

import (
	"sort"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/encoding/prototext"
	"google.golang.org/protobuf/proto"
	"pgregory.net/rapid"

	"todopia/server/internal/planner/tasktag"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Tags and links in the convergence test (spec M2c §3, ADR 0007): generators,
// the tag rules of the effect oracle and the link invariant.

// ---- generators -------------------------------------------------------------

func withTag(m *pb.Mutation, g *pb.Tag, paths ...string) *pb.Mutation {
	m.Patch, m.Mask = &pb.Mutation_Tag{Tag: g}, mask(paths...)
	return m
}

func withTaskTag(m *pb.Mutation, l *pb.TaskTag, paths ...string) *pb.Mutation {
	m.Patch, m.Mask = &pb.Mutation_TaskTag{TaskTag: l}, mask(paths...)
	return m
}

// createTag draws a tag CREATE; a non-empty id re-creates a purged tag.
func (w *world) createTag(rt *rapid.T, c *simClient, id string) string {
	if id == "" {
		id = w.id()
	}
	g := &pb.Tag{Name: drawName(rt), Color: drawColor(rt), SortKey: sortKey(rt)}
	w.enqueue(c, withTag(w.newMut(pb.EntityKind_ENTITY_KIND_TAG, id, pb.Op_OP_CREATE), g, "name", "color", "sort_key"))
	return id
}

// pickTag returns a live tag, or now and then any tag the client knows (trashed
// ones too, so DELETED stays covered); "" when there is none.
func pickTag(rt *rapid.T, rows map[string]proto.Message, label string) string {
	ids := tagIDs(rows, rapid.IntRange(0, 99).Draw(rt, label+"_any") >= 10)
	if len(ids) == 0 {
		return ""
	}
	return pick(rt, label, ids)
}

// updateTag renames, recolours and/or re-sorts a tag.
func (w *world) updateTag(rt *rapid.T, c *simClient, rows map[string]proto.Message) {
	id := pickTag(rt, rows, "utag")
	if id == "" {
		return
	}
	g := &pb.Tag{}
	var paths []string
	if rapid.Bool().Draw(rt, "gname") {
		g.Name = drawName(rt)
		paths = append(paths, "name")
	}
	if rapid.Bool().Draw(rt, "gcolor") {
		g.Color = drawColor(rt)
		paths = append(paths, "color")
	}
	if rapid.Bool().Draw(rt, "gkey") || len(paths) == 0 {
		g.SortKey = sortKey(rt)
		paths = append(paths, "sort_key")
	}
	w.enqueue(c, withTag(w.newMut(pb.EntityKind_ENTITY_KIND_TAG, id, pb.Op_OP_UPDATE), g, paths...))
}

func (w *world) deleteTag(rt *rapid.T, c *simClient, rows map[string]proto.Message) {
	id := pickTag(rt, rows, "dtag")
	if id == "" {
		return
	}
	m := w.newMut(pb.EntityKind_ENTITY_KIND_TAG, id, pb.Op_OP_DELETE)
	m.TrashBatchId = w.id()
	w.enqueue(c, m)
}

// purgeTag purges any tag the client knows, live or trashed; its links go with it.
func (w *world) purgeTag(rt *rapid.T, c *simClient, rows map[string]proto.Message) {
	ids := tagIDs(rows, false)
	if len(ids) == 0 {
		return
	}
	w.enqueue(c, w.newMut(pb.EntityKind_ENTITY_KIND_TAG, pick(rt, "ptag", ids), pb.Op_OP_PURGE))
}

// pickPooled usually picks among the first three ids: ids are sorted, so every
// device that knows them draws from the same few and concurrent adds of one
// task x tag pair are frequent.
func pickPooled(rt *rapid.T, label string, ids []string) string {
	if len(ids) > 3 && rapid.IntRange(0, 99).Draw(rt, label+"_pool") < 80 {
		ids = ids[:3]
	}
	return pick(rt, label, ids)
}

// linkAdd links a live task to a live tag; the id is LinkID(task, tag), so an
// add of a pair that is already linked is an idempotent CREATE (rule 1).
func (w *world) linkAdd(rt *rapid.T, c *simClient, rows map[string]proto.Message, tasks []string) {
	tags := tagIDs(rows, true)
	if len(tasks) == 0 || len(tags) == 0 {
		return
	}
	w.addLink(c, pickPooled(rt, "ltask", tasks), pickPooled(rt, "ltag", tags))
}

func (w *world) addLink(c *simClient, task, tag string) {
	id := tasktag.LinkID(uuid.MustParse(task), uuid.MustParse(tag)).String()
	l := &pb.TaskTag{TaskId: task, TagId: tag}
	w.enqueue(c, withTaskTag(w.newMut(pb.EntityKind_ENTITY_KIND_TASK_TAG, id, pb.Op_OP_CREATE), l, "task_id", "tag_id"))
}

// tagScenario is one tagging session in one outbox: a new tag on a task (a
// leaf when there is one), then one of: the tag or the task trashed and
// restored (rule 3), the task purged or the tag purged (rule 2), the same pair
// added again (rule 1). The single ops reach these too, but rarely within a short run.
func (w *world) tagScenario(rt *rapid.T, c *simClient, rows map[string]proto.Message, tasks []string) {
	if len(tasks) == 0 {
		return
	}
	parents := map[string]bool{}
	for _, r := range rows {
		if t, ok := r.(*pb.Task); ok {
			parents[t.ParentTaskId] = true
		}
	}
	var leaves []string
	for _, id := range tasks {
		if !parents[id] {
			leaves = append(leaves, id)
		}
	}
	if len(leaves) == 0 {
		leaves = tasks
	}
	task := pickPooled(rt, "stask", leaves)
	tag := w.createTag(rt, c, "")
	w.addLink(c, task, tag)
	trashAndRestore := func(kind pb.EntityKind, id string) {
		m := w.newMut(kind, id, pb.Op_OP_DELETE)
		m.TrashBatchId = w.id()
		w.enqueue(c, m)
		r := w.newMut(kind, id, pb.Op_OP_RESTORE)
		r.TrashBatchId = m.TrashBatchId
		w.enqueue(c, r)
	}
	switch rapid.IntRange(0, 4).Draw(rt, "tagscenario") {
	case 0:
		trashAndRestore(pb.EntityKind_ENTITY_KIND_TAG, tag)
	case 4:
		trashAndRestore(pb.EntityKind_ENTITY_KIND_TASK, task)
	case 1:
		w.enqueue(c, w.newMut(pb.EntityKind_ENTITY_KIND_TASK, task, pb.Op_OP_PURGE))
	case 2:
		w.enqueue(c, w.newMut(pb.EntityKind_ENTITY_KIND_TAG, tag, pb.Op_OP_PURGE))
	default:
		w.addLink(c, task, tag)
	}
}

// linkReadd adds again a pair the client sees linked, after pushing its outbox
// (when online), as a second device that has not pulled the first add yet
// would: the idempotent CREATE (rule 1) lands in a later push, with a later now.
func (w *world) linkReadd(rt *rapid.T, c *simClient, rows map[string]proto.Message) {
	ids := linkIDs(rows)
	if len(ids) == 0 {
		return
	}
	l := rows[pick(rt, "readd", ids)].(*pb.TaskTag)
	w.doFlush(rt, c, 0)
	w.addLink(c, l.TaskId, l.TagId)
}

// linkRemove removes a tag from a task: a PURGE of the link.
func (w *world) linkRemove(rt *rapid.T, c *simClient, rows map[string]proto.Message) {
	ids := linkIDs(rows)
	if len(ids) == 0 {
		return
	}
	w.enqueue(c, w.newMut(pb.EntityKind_ENTITY_KIND_TASK_TAG, pick(rt, "rlink", ids), pb.Op_OP_PURGE))
}

// purgeTagged purges a task that has links, preferring one without subtasks
// (HAS_CHILDREN otherwise): the purge must cascade to its links (rule 2).
func (w *world) purgeTagged(rt *rapid.T, c *simClient, rows map[string]proto.Message) {
	tagged, parents := map[string]bool{}, map[string]bool{}
	for _, r := range rows {
		switch x := r.(type) {
		case *pb.TaskTag:
			if _, ok := rows[x.TaskId].(*pb.Task); ok {
				tagged[x.TaskId] = true
			}
		case *pb.Task:
			parents[x.ParentTaskId] = true
		}
	}
	var ids, leaves []string
	for id := range tagged {
		ids = append(ids, id)
		if !parents[id] {
			leaves = append(leaves, id)
		}
	}
	if len(ids) == 0 {
		return
	}
	sort.Strings(ids)
	sort.Strings(leaves)
	if len(leaves) > 0 && rapid.IntRange(0, 99).Draw(rt, "taggedleaf") < 85 {
		ids = leaves
	}
	w.enqueue(c, w.newMut(pb.EntityKind_ENTITY_KIND_TASK, pick(rt, "ptagged", ids), pb.Op_OP_PURGE))
}

// ---- oracle and invariants -------------------------------------------------

// Coverage events of the tag rules (ADR 0007).
const (
	hitIdempotentLink  = "idempotent link create acked"
	hitIdempotentLater = "idempotent link create acked in a later push"
	hitCascade         = "purge cascade emitted/"    // + the purged kind
	hitRestoreLinks    = "restore re-emitted links/" // + the restored kind
)

// lastRows returns, per entity of kind, the op and row of its last change
// before sync_id (nothing is pruned in this test, so this is the entity's state
// just before that change).
func (w *world) lastRows(rt *rapid.T, kind pb.EntityKind, before int64) map[string]effect {
	rows, err := w.pool.Query(w.ctx, `SELECT DISTINCT ON (entity_id) sync_id, entity_id::text, op, row FROM changes
		WHERE workspace_id = $1 AND entity = $2 AND sync_id < $3 ORDER BY entity_id, sync_id DESC`,
		pgtype.UUID{Bytes: w.ws, Valid: true}, int16(kind), before)
	if err != nil {
		rt.Fatalf("last rows: %v", err)
	}
	defer rows.Close()
	out := map[string]effect{}
	for rows.Next() {
		e := effect{kind: kind}
		var op int16
		var raw []byte
		if err := rows.Scan(&e.syncID, &e.entityID, &op, &raw); err != nil {
			rt.Fatalf("scan last row: %v", err)
		}
		e.op = pb.Op(op)
		if raw != nil {
			e.row = newRow(rt, kind)
			if err := proto.Unmarshal(raw, e.row); err != nil {
				rt.Fatalf("unmarshal change %d: %v", e.syncID, err)
			}
		}
		out[e.entityID] = e
	}
	if err := rows.Err(); err != nil {
		rt.Fatalf("last rows: %v", err)
	}
	return out
}

// checkLinkCreate is rule 1: an acked CREATE of a link that already existed
// (earlier in the same push too) is one change carrying the stored row: the same
// as before except updated_at.
func (w *world) checkLinkCreate(rt *rapid.T, m *pb.Mutation, chs []effect, own *effect, desc string) {
	if len(chs) != 1 {
		rt.Fatalf("acked link CREATE wrote %d changes: %s", len(chs), desc)
	}
	prev, ok := w.lastRows(rt, pb.EntityKind_ENTITY_KIND_TASK_TAG, own.syncID)[m.Id]
	if !ok || prev.op == pb.Op_OP_PURGE {
		return // a fresh link
	}
	was, now := proto.Clone(prev.row).(*pb.TaskTag), proto.Clone(own.row).(*pb.TaskTag)
	was.UpdatedAt, now.UpdatedAt = nil, nil
	if !proto.Equal(was, now) {
		rt.Fatalf("idempotent link CREATE changed the row:\nbefore:\n%s\nafter:\n%s\n%s", prototext.Format(prev.row), prototext.Format(own.row), desc)
	}
	w.hits[hitIdempotentLink] = true
	if !prev.row.(*pb.TaskTag).UpdatedAt.AsTime().Equal(own.row.(*pb.TaskTag).UpdatedAt.AsTime()) {
		w.hits[hitIdempotentLater] = true // one now per push: a later push stamps a later updated_at
	}
}

// checkPurgeCascade is rule 2: an acked PURGE of a task or tag emits a PURGE
// change (NULL row) for every link it had, before its own change; any other
// PURGE emits one change.
func (w *world) checkPurgeCascade(rt *rapid.T, m *pb.Mutation, chs []effect, own *effect, desc string) {
	if own != &chs[len(chs)-1] {
		rt.Fatalf("acked PURGE: the purged entity's change is not the last: %s", desc)
	}
	want := map[string]bool{}
	if m.Entity == pb.EntityKind_ENTITY_KIND_TASK || m.Entity == pb.EntityKind_ENTITY_KIND_TAG {
		for id, e := range w.lastRows(rt, pb.EntityKind_ENTITY_KIND_TASK_TAG, chs[0].syncID) {
			if l, ok := e.row.(*pb.TaskTag); ok && e.op != pb.Op_OP_PURGE && (l.TaskId == m.Id || l.TagId == m.Id) {
				want[id] = true
			}
		}
	}
	got := map[string]bool{}
	for _, ch := range chs[:len(chs)-1] {
		if ch.kind != pb.EntityKind_ENTITY_KIND_TASK_TAG || ch.row != nil {
			rt.Fatalf("acked PURGE emitted a change other than a link PURGE (%s %s): %s", ch.kind, ch.entityID, desc)
		}
		got[ch.entityID] = true
	}
	if len(got) != len(chs)-1 || len(got) != len(want) {
		rt.Fatalf("acked PURGE emitted %d link changes (%d distinct), want one per link it had (%d): %s", len(chs)-1, len(got), len(want), desc)
	}
	for id := range want {
		if !got[id] {
			rt.Fatalf("acked PURGE did not emit a PURGE for its link %s: %s", id, desc)
		}
	}
	if len(want) > 0 {
		w.hits[hitCascade+m.Entity.String()] = true
	}
}

// checkRestoreLinks is rule 3: an acked RESTORE emits, after the restored
// rows, a change for every link of a restored task or tag (from the change log
// just before the mutation), so a device that bootstrapped while they were
// trashed learns them; it emits no other link.
func (w *world) checkRestoreLinks(rt *rapid.T, m *pb.Mutation, chs []effect, desc string) {
	restored := map[string]bool{}
	firstLink := len(chs)
	for i, ch := range chs {
		if ch.kind == pb.EntityKind_ENTITY_KIND_TASK_TAG {
			firstLink = min(firstLink, i)
			continue
		}
		if i > firstLink {
			rt.Fatalf("acked RESTORE emitted %s %s after a link (links follow the restored rows): %s", ch.kind, ch.entityID, desc)
		}
		if ch.kind == pb.EntityKind_ENTITY_KIND_TASK || ch.kind == pb.EntityKind_ENTITY_KIND_TAG {
			restored[ch.entityID] = true
		}
	}
	want := map[string]bool{}
	for id, e := range w.lastRows(rt, pb.EntityKind_ENTITY_KIND_TASK_TAG, chs[0].syncID) {
		if l, ok := e.row.(*pb.TaskTag); ok && e.op != pb.Op_OP_PURGE && (restored[l.TaskId] || restored[l.TagId]) {
			want[id] = true
		}
	}
	got := map[string]bool{}
	for _, ch := range chs[firstLink:] {
		if got[ch.entityID] || !want[ch.entityID] {
			rt.Fatalf("acked RESTORE emitted link %s twice or not of a restored row: %s", ch.entityID, desc)
		}
		got[ch.entityID] = true
	}
	if len(got) != len(want) {
		rt.Fatalf("acked RESTORE re-emitted %d links, want one per link of its restored rows (%d): %s", len(got), len(want), desc)
	}
	if len(want) > 0 {
		w.hits[hitRestoreLinks+m.Entity.String()] = true
	}
}

// assertLinkIDs: every link's id is LinkID(task, tag), so devices linking the
// same pair name the same row.
func (w *world) assertLinkIDs(rt *rapid.T, ws pgtype.UUID) {
	rows, err := w.pool.Query(w.ctx, `SELECT id, task_id, tag_id FROM task_tag WHERE workspace_id = $1`, ws)
	if err != nil {
		rt.Fatalf("link ids: %v", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id, task, tag uuid.UUID
		if err := rows.Scan(&id, &task, &tag); err != nil {
			rt.Fatalf("scan link: %v", err)
		}
		if want := tasktag.LinkID(task, tag); id != want {
			rt.Fatalf("invariant violated: link %s of (%s, %s) is not LinkID %s", id, task, tag, want)
		}
	}
	if err := rows.Err(); err != nil {
		rt.Fatalf("link ids: %v", err)
	}
}

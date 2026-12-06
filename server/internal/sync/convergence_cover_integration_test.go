//go:build integration

package sync_test

import (
	"slices"

	"google.golang.org/protobuf/proto"
	"pgregory.net/rapid"

	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

// Task covers in the convergence test (ADR 0020): one mask path, replaced as a
// whole, no normalization, so the effect oracle's generic masked / unmasked checks
// and the final row comparison cover the values. createTask and update draw covers
// too; this family adds a beat of its own so replace, clear and the race are seen.

// Coverage events of covers (see TestConvergence's floors).
const (
	hitCoverCreate  = "cover: acked CREATE with a cover"
	hitCoverSet     = "cover: acked UPDATE that sets a cover"
	hitCoverReplace = "cover: acked UPDATE that replaces a cover"
	hitCoverClear   = "cover: acked UPDATE that clears a cover"
	hitCoverRace    = "cover: two devices replaced one cover (the later wins whole)"
	hitCoverNone    = "cover: acked CREATE or UPDATE that sets a NONE task cover"
	hitListCover    = "cover: two devices replaced one list's cover (the later wins whole)"
)

// drawCover draws a valid Unsplash cover from three photos, so devices often set
// the same photo and a replace may change only the focus or the credit.
func drawCover(rt *rapid.T) *pb.TaskCover {
	photo := rapid.SampledFrom([]string{"Dwu85P9SOIk", "aac51acc9e5d", "x_9-Q"}).Draw(rt, "coverphoto")
	return &pb.TaskCover{
		Source: pb.CoverSource_COVER_SOURCE_UNSPLASH, Ref: "https://images.unsplash.com/photo-" + photo + "?ixid=M3wx&ixlib=rb-4.0.3",
		Color:  rapid.SampledFrom([]string{"#c98a5a", "#0C2626"}).Draw(rt, "covercolor"),
		FocusX: uint32(rapid.IntRange(0, 100).Draw(rt, "coverx")), FocusY: uint32(rapid.SampledFrom([]int{0, 50, 100}).Draw(rt, "covery")),
		PhotoId: photo, AuthorName: rapid.SampledFrom([]string{"", "Ana María", "\U0001F600"}).Draw(rt, "covername"), AuthorUsername: "ana_m",
	}
}

// coverPatch draws the cover of an UPDATE of a task with cur in the device's view:
// set when it has none; else cleared half the time (nil), replaced otherwise.
func coverPatch(rt *rapid.T, cur *pb.TaskCover) *pb.TaskCover {
	if cur != nil && rapid.Bool().Draw(rt, "coverclear") {
		return nil
	}
	if rapid.IntRange(0, 3).Draw(rt, "covernone") == 0 { // NONE: "no cover", a task's alone (list covers spec 4.1)
		return &pb.TaskCover{Source: pb.CoverSource_COVER_SOURCE_NONE}
	}
	return drawCover(rt)
}

// coverHits records the cover events of an acked task mutation masking `cover`
// (prev is nil for a CREATE); checkMasked has already compared it with the patch.
func (w *world) coverHits(m *pb.Mutation, prev, post *pb.Task) {
	if !slices.Contains(m.GetMask().GetPaths(), "cover") {
		return
	}
	switch {
	case prev == nil:
		if post.Cover != nil {
			w.hits[hitCoverCreate] = true
		}
	case prev.Cover == nil && post.Cover != nil:
		w.hits[hitCoverSet] = true
	case prev.Cover != nil && post.Cover == nil:
		w.hits[hitCoverClear] = true
	case prev.Cover != nil && !proto.Equal(prev.Cover, post.Cover):
		w.hits[hitCoverReplace] = true
	}
	if post.Cover.GetSource() == pb.CoverSource_COVER_SOURCE_NONE {
		w.hits[hitCoverNone] = true
	}
}

// setCover sets, replaces or clears the cover of a live task of the device's view,
// the cover path alone (the picker's and Remove's mutation).
func (w *world) setCover(rt *rapid.T, c *simClient, rows map[string]proto.Message, tasks []string) {
	if len(tasks) == 0 {
		return
	}
	id := pickRecent(rt, "covertask", tasks, c.recentT)
	t := &pb.Task{Cover: coverPatch(rt, rows[id].(*pb.Task).Cover)}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), t, "cover"))
}

// coverScenario, in one outbox: a covered task (half the time a subtask), its cover
// replaced, then cleared, or the task trashed and restored (the cover rides along).
func (w *world) coverScenario(rt *rapid.T, c *simClient, rows map[string]proto.Message, lists, tasks []string) {
	if len(lists) == 0 {
		return
	}
	id := w.id()
	t := &pb.Task{ListId: pick(rt, "coverlist", lists), Title: "c", SortKey: sortKey(rt), Status: pb.TaskStatus_TASK_STATUS_TODO,
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE, Cover: drawCover(rt)}
	paths := []string{"list_id", "title", "sort_key", "status", "schedule_kind", "cover"}
	if len(tasks) > 0 && rapid.Bool().Draw(rt, "coversub") {
		t.ParentTaskId = pickRecent(rt, "coverparent", tasks, c.recentT)
		t.ListId = rows[t.ParentTaskId].(*pb.Task).ListId
		paths = append(paths, "parent_task_id")
	}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_CREATE), t, paths...))
	c.created[id] = true
	c.recentT = append(c.recentT, id)
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), &pb.Task{Cover: drawCover(rt)}, "cover"))
	if rapid.Bool().Draw(rt, "covertrash") {
		batch := w.id()
		del := w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_DELETE)
		del.TrashBatchId = batch
		w.enqueue(c, del)
		res := w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_RESTORE)
		res.TrashBatchId = batch
		w.enqueue(c, res)
		return
	}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), &pb.Task{}, "cover"))
}

// coverRace: c creates a covered task and syncs, a second device learns it, then
// both replace (or clear) the cover, flushed in either order. Both are acked and the
// stored cover is the later arrival's, whole (A12: a cover never mixes two).
func (w *world) coverRace(rt *rapid.T, c *simClient, lists []string) {
	i := slices.Index(w.clients, c)
	d := w.clients[(i+1)%len(w.clients)]
	if len(lists) == 0 || !c.online || !d.online {
		return
	}
	id := w.id()
	t := &pb.Task{ListId: pick(rt, "crlist", lists), Title: "cr", SortKey: sortKey(rt), Status: pb.TaskStatus_TASK_STATUS_TODO,
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE, Cover: drawCover(rt)}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_CREATE), t, "list_id", "title", "sort_key", "status", "schedule_kind", "cover"))
	c.created[id] = true
	w.doFlush(rt, c, 0)
	for w.pull(rt, d, 1000) {
	}
	if _, ok := d.visible()[id].(*pb.Task); !ok {
		return
	}
	mc := withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), &pb.Task{Cover: coverPatch(rt, t.Cover)}, "cover")
	md := withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), &pb.Task{Cover: drawCover(rt)}, "cover")
	w.enqueue(c, mc)
	w.enqueue(d, md)
	first, second, later := c, d, md
	if rapid.Bool().Draw(rt, "crfirst") {
		first, second, later = d, c, mc
	}
	w.doFlush(rt, first, 0)
	w.doFlush(rt, second, 0)
	acked := func(m *pb.Mutation) bool { r := w.seen[m.ClientMutId]; return r != nil && r.GetReject() == nil }
	if !acked(mc) || !acked(md) {
		return
	}
	row, err := q.New(w.pool).GetTask(w.ctx, mustUUID(rt, id))
	if err != nil {
		rt.Fatalf("cover race: load task: %v", err)
	}
	stored, err := entity.TaskToPB(row)
	if err != nil {
		rt.Fatalf("cover race: %v", err)
	}
	if want := later.GetTask().GetCover(); !proto.Equal(stored.Cover, want) {
		rt.Fatalf("cover race: stored %v, want the later arrival's %v", stored.Cover, want)
	}
	w.hits[hitCoverRace] = true
}

// listCoverRace: c creates a list with a cover and syncs, a second device learns it, then both replace
// (or clear) the cover, flushed in either order. Both are acked and the stored cover is the later
// arrival's, whole. A list's cover is never NONE (that is a task's).
func (w *world) listCoverRace(rt *rapid.T, c *simClient, lists []string) {
	i := slices.Index(w.clients, c)
	d := w.clients[(i+1)%len(w.clients)]
	if !c.online || !d.online {
		return
	}
	id := w.id()
	l := &pb.List{Name: "lc", SortKey: sortKey(rt), Kind: pb.ListKind_LIST_KIND_CUSTOM, Cover: drawCover(rt)}
	paths := []string{"name", "sort_key", "kind", "cover"}
	if len(lists) > 0 && rapid.Bool().Draw(rt, "lcparent") {
		l.ParentId = pick(rt, "lcparentid", lists)
		paths = append(paths, "parent_id")
	}
	w.enqueue(c, withList(w.newMut(pb.EntityKind_ENTITY_KIND_LIST, id, pb.Op_OP_CREATE), l, paths...))
	c.created[id] = true
	c.recentL = append(c.recentL, id)
	w.doFlush(rt, c, 0)
	for w.pull(rt, d, 1000) {
	}
	if _, ok := d.visible()[id].(*pb.List); !ok {
		return
	}
	listCover := func(name string) *pb.TaskCover {
		if rapid.Bool().Draw(rt, name) {
			return nil
		}
		return drawCover(rt)
	}
	mc := withList(w.newMut(pb.EntityKind_ENTITY_KIND_LIST, id, pb.Op_OP_UPDATE), &pb.List{Cover: listCover("lcclear1")}, "cover")
	md := withList(w.newMut(pb.EntityKind_ENTITY_KIND_LIST, id, pb.Op_OP_UPDATE), &pb.List{Cover: listCover("lcclear2")}, "cover")
	w.enqueue(c, mc)
	w.enqueue(d, md)
	first, second, later := c, d, md
	if rapid.Bool().Draw(rt, "lcfirst") {
		first, second, later = d, c, mc
	}
	w.doFlush(rt, first, 0)
	w.doFlush(rt, second, 0)
	acked := func(m *pb.Mutation) bool { r := w.seen[m.ClientMutId]; return r != nil && r.GetReject() == nil }
	if !acked(mc) || !acked(md) {
		return
	}
	row, err := q.New(w.pool).GetList(w.ctx, mustUUID(rt, id))
	if err != nil {
		rt.Fatalf("list cover race: load list: %v", err)
	}
	stored, err := entity.ListToPB(row)
	if err != nil {
		rt.Fatalf("list cover race: %v", err)
	}
	if want := later.GetList().GetCover(); !proto.Equal(stored.Cover, want) {
		rt.Fatalf("list cover race: stored %v, want the later arrival's %v", stored.Cover, want)
	}
	w.hits[hitListCover] = true
}

//go:build integration

package sync_test

import (
	"sort"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"
	"pgregory.net/rapid"

	"todopia/server/internal/planner/attachment"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Attachments in the convergence test (ADR 0022): a family on its own beat (every 11th step):
// attachFile (a CREATE on a live task of the view, with its reference saved before or after it, or
// none), attachRefs (a description edit adding and removing references to attachments of the view,
// now and then to an id that never exists), attachScenario (one outbox: an owner task with an
// attachment it refers to, then a purge that re-homes it to a live referrer or to one trashed in
// another batch, or purges it with a referrer in the same batch, or flips an attachment the owner
// referred to, or the undo of a create), attachPurge (DELETE + batch PURGE of a task of the view
// that owns or refers to an attachment) and attachReady (Engine.ApplySystem makes a pending row
// ready). The main generators' description edits drop references and their purges take owners
// too. Oracle (checkAttachmentEffects): from the change log just before a task mutation, the
// attachment changes it emits are exactly the reference flips its new description (or its purge)
// implies, the re-homings (to the oldest task outside the purge that refers to the attachment, by
// created_at then id) and the purges of the purged tasks' attachments, each before its owner's
// PURGE; a CREATE is referenced iff a task already refers to it. Quiescence (assertAttachments):
// attachment_ref equals the references of every task's description, referenced agrees with it,
// and blob_deletion holds every purged attachment's prefix twice and nothing else.

// Coverage events of attachments (see TestConvergence's floors).
const (
	hitAttRefFirst  = "attachment: created referenced (the reference came first)"
	hitAttFlipOn    = "attachment: a description save made one referenced"
	hitAttFlipOff   = "attachment: a description save made one unreferenced"
	hitAttRehomed   = "attachment: re-homed by its owner's purge"
	hitAttPurged    = "attachment: purged with its owner"
	hitAttPurgeFlip = "attachment: a purge made one unreferenced"
	hitAttReady     = "attachment: made ready by the system"
	hitAttOwnerRace = "attachment: CREATE on an owner purged elsewhere (INVALID)"
)

func attCreateMut(w *world, id, task string) *pb.Mutation {
	m := w.newMut(pb.EntityKind_ENTITY_KIND_ATTACHMENT, id, pb.Op_OP_CREATE)
	m.Mask = mask("task_id", "kind", "name", "mime", "size_bytes")
	m.Patch = &pb.Mutation_Attachment{Attachment: &pb.Attachment{TaskId: task, Kind: pb.AttachmentKind_ATTACHMENT_KIND_FILE,
		Name: "f.pdf", Mime: "application/pdf", SizeBytes: 10}}
	return m
}

func refMD(ids ...string) string {
	md := "n"
	for _, id := range ids {
		md += "\n![f](att:" + id + ")"
	}
	return md
}

// attachmentIDs returns the sorted ids of the attachments in rows.
func attachmentIDs(rows map[string]proto.Message) []string {
	var out []string
	for id, r := range rows {
		if _, ok := r.(*pb.Attachment); ok {
			out = append(out, id)
		}
	}
	sort.Strings(out)
	return out
}

func (w *world) setDesc(c *simClient, task, md string) {
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, task, pb.Op_OP_UPDATE), &pb.Task{DescriptionMd: md}, "description_md"))
}

// attachFile creates an attachment on a live task of the view; its reference is saved after the
// CREATE, before it, from another task, or not at all.
func (w *world) attachFile(rt *rapid.T, c *simClient, rows map[string]proto.Message, tasks []string) {
	if len(tasks) == 0 {
		return
	}
	owner := pickRecent(rt, "attowner", tasks, c.recentT)
	id := w.id()
	desc := rows[owner].(*pb.Task).DescriptionMd + refMD(id)
	switch rapid.IntRange(0, 3).Draw(rt, "attref") {
	case 0:
		w.enqueue(c, attCreateMut(w, id, owner))
		w.setDesc(c, owner, desc)
	case 1:
		w.setDesc(c, owner, desc)
		w.enqueue(c, attCreateMut(w, id, owner))
	case 2:
		w.enqueue(c, attCreateMut(w, id, owner))
		other := pick(rt, "attother", tasks)
		w.setDesc(c, other, rows[other].(*pb.Task).DescriptionMd+refMD(id))
	default:
		w.enqueue(c, attCreateMut(w, id, owner))
	}
}

// attachRefs replaces a live task's description (half the time one that refers to something)
// with references to a few attachments of the view (now and then an id that never exists), or
// with none.
func (w *world) attachRefs(rt *rapid.T, c *simClient, rows map[string]proto.Message, tasks []string) {
	if len(tasks) == 0 {
		return
	}
	var referring []string
	for _, id := range tasks {
		if attachment.MayRefer(rows[id].(*pb.Task).DescriptionMd) {
			referring = append(referring, id)
		}
	}
	task := pickRecent(rt, "attreftask", tasks, c.recentT)
	if len(referring) > 0 && rapid.Bool().Draw(rt, "attreferring") {
		task = pick(rt, "attreferringtask", referring)
	}
	known := attachmentIDs(rows)
	var ids []string
	for n := rapid.IntRange(0, 3).Draw(rt, "attrefs"); n > 0 && len(known) > 0; n-- {
		ids = append(ids, pick(rt, "attrefid", known))
	}
	if rapid.IntRange(0, 9).Draw(rt, "attdangling") == 0 {
		ids = append(ids, w.id())
	}
	w.setDesc(c, task, refMD(ids...))
}

// attachScenario, in one outbox: owner task T (a new task in a live list) with attachment A it
// refers to, then one of: U (newer) refers to A, half the time an older task of the view too, and
// T's batch is purged (A re-homed to the oldest); U is
// trashed in another batch first (re-homed all the same); subtask S of T refers to A (purged with
// both); T refers to B owned by a new task V and T's batch is purged (B unreferenced); T is purged
// without a batch (the undo of its create: A purged); the reference is removed and put back (A
// unreferenced, then referenced again).
func (w *world) attachScenario(rt *rapid.T, c *simClient, rows map[string]proto.Message, lists, tasks []string) {
	if len(lists) == 0 {
		return
	}
	listOf := map[string]string{}
	newTask := func(parent string) string {
		id := w.id()
		t := &pb.Task{ListId: pick(rt, "attlist", lists), Title: "a", SortKey: sortKey(rt), Status: pb.TaskStatus_TASK_STATUS_TODO,
			ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}
		paths := []string{"list_id", "title", "sort_key", "status", "schedule_kind"}
		if parent != "" {
			t.ParentTaskId, t.ListId = parent, listOf[parent]
			paths = append(paths, "parent_task_id")
		}
		listOf[id] = t.ListId
		w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_CREATE), t, paths...))
		c.created[id] = true
		c.recentT = append(c.recentT, id)
		return id
	}
	trash := func(id string) string {
		m := w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_DELETE)
		m.TrashBatchId = w.id()
		w.enqueue(c, m)
		return m.TrashBatchId
	}
	purge := func(id, batch string) {
		m := w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_PURGE)
		m.TrashBatchId = batch
		w.enqueue(c, m)
	}
	t, a := newTask(""), w.id()
	w.enqueue(c, attCreateMut(w, a, t))
	w.setDesc(c, t, refMD(a))
	switch rapid.IntRange(0, 5).Draw(rt, "attscenario") {
	case 5:
		w.setDesc(c, t, "the picture removed")
		w.setDesc(c, t, refMD(a)+" and undone")
	case 0:
		u := newTask("")
		w.setDesc(c, u, refMD(a))
		if len(tasks) > 0 && rapid.Bool().Draw(rt, "attolder") { // an older referrer too: it wins
			old := pick(rt, "attolderid", tasks)
			w.setDesc(c, old, rows[old].(*pb.Task).DescriptionMd+refMD(a))
		}
		purge(t, trash(t))
	case 1:
		u := newTask("")
		w.setDesc(c, u, refMD(a))
		trash(u)
		purge(t, trash(t))
	case 2:
		s := newTask(t)
		w.setDesc(c, s, refMD(a))
		purge(t, trash(t))
	case 3:
		v, b := newTask(""), w.id()
		w.enqueue(c, attCreateMut(w, b, v))
		w.setDesc(c, t, refMD(a, b))
		purge(t, trash(t))
	default:
		w.enqueue(c, w.newMut(pb.EntityKind_ENTITY_KIND_TASK, t, pb.Op_OP_PURGE))
	}
}

// attachPurge trashes a live task of the view that owns or refers to an attachment and purges its
// batch (Delete forever).
func (w *world) attachPurge(rt *rapid.T, c *simClient, rows map[string]proto.Message, tasks []string) {
	involved := map[string]bool{}
	for _, r := range rows {
		if a, ok := r.(*pb.Attachment); ok {
			involved[a.TaskId] = true
		}
	}
	var cands []string
	for _, id := range tasks {
		if involved[id] || attachment.MayRefer(rows[id].(*pb.Task).DescriptionMd) {
			cands = append(cands, id)
		}
	}
	if len(cands) == 0 {
		return
	}
	id := pick(rt, "attpurge", cands)
	del := w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_DELETE)
	del.TrashBatchId = w.id()
	w.enqueue(c, del)
	m := w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_PURGE)
	m.TrashBatchId = del.TrashBatchId
	w.enqueue(c, m)
}

// attachReady makes a pending attachment ready through Engine.ApplySystem (an upload's complete).
func (w *world) attachReady(rt *rapid.T) {
	rows, err := w.pool.Query(w.ctx, `SELECT id::text FROM attachment WHERE workspace_id = $1 AND upload_state = 'pending' ORDER BY id`, w.ws)
	if err != nil {
		rt.Fatalf("pending attachments: %v", err)
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		rt.Fatalf("pending attachments: %v", err)
	}
	if len(ids) == 0 {
		return
	}
	id := pick(rt, "attready", ids)
	m := &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_ATTACHMENT, Id: id, Op: pb.Op_OP_UPDATE, Mask: mask("upload_state"),
		Patch: &pb.Mutation_Attachment{Attachment: &pb.Attachment{UploadState: pb.UploadState_UPLOAD_STATE_READY}}}
	if err := w.eng.ApplySystem(w.ctx, w.ws, []*pb.Mutation{m}); err != nil {
		rt.Fatalf("system ready: %v", err)
	}
	w.hits[hitAttReady] = true
}

// attachmentOwnerRace reports whether a rejected attachment CREATE is the legitimate race of its
// owner task missing on the server: purged by another mutation (the device created the attachment
// on a task it still saw), or never created (its CREATE earlier in the outbox was rejected).
func (w *world) attachmentOwnerRace(rt *rapid.T, m *pb.Mutation, rj *pb.Reject) bool {
	if m.Entity != pb.EntityKind_ENTITY_KIND_ATTACHMENT || m.Op != pb.Op_OP_CREATE || !strings.HasPrefix(rj.Message, "attachment task ") {
		return false
	}
	owner := mustUUID(rt, m.GetAttachment().GetTaskId())
	return w.scalar(rt, "owner missing", `SELECT count(*) FROM task WHERE id = $1`, owner) == 0 ||
		w.scalar(rt, "owner purged", `SELECT count(*) FROM changes WHERE workspace_id = $1 AND entity_id = $2 AND op = $3`,
			pgtype.UUID{Bytes: w.ws, Valid: true}, owner, int16(pb.Op_OP_PURGE)) > 0
}

// refState is the tasks and attachments as of a point of the change log.
type refState struct {
	tasks map[string]*pb.Task
	atts  map[string]*pb.Attachment
}

func (w *world) refStateBefore(rt *rapid.T, syncID int64) refState {
	s := refState{tasks: map[string]*pb.Task{}, atts: map[string]*pb.Attachment{}}
	for id, e := range w.lastRows(rt, pb.EntityKind_ENTITY_KIND_TASK, syncID) {
		if e.row != nil {
			s.tasks[id] = e.row.(*pb.Task)
		}
	}
	for id, e := range w.lastRows(rt, pb.EntityKind_ENTITY_KIND_ATTACHMENT, syncID) {
		if e.row != nil {
			s.atts[id] = e.row.(*pb.Attachment)
		}
	}
	return s
}

// referrers maps every attachment id to the tasks whose description refers to it.
func referrers(tasks map[string]*pb.Task) map[string][]*pb.Task {
	out := map[string][]*pb.Task{}
	for _, t := range tasks {
		for _, id := range attachment.Refs(t.DescriptionMd) {
			out[id.String()] = append(out[id.String()], t)
		}
	}
	return out
}

// oldest is the re-homing target among ts: the earliest created_at, then the smallest id.
func oldest(ts []*pb.Task) *pb.Task {
	best := ts[0]
	for _, t := range ts[1:] {
		bt, tt := best.CreatedAt.AsTime(), t.CreatedAt.AsTime()
		if tt.Before(bt) || (tt.Equal(bt) && t.Id < best.Id) {
			best = t
		}
	}
	return best
}

// checkAttachmentEffects checks the attachment changes of an acked mutation and returns the other
// changes for the generic checks. An attachment CREATE is referenced iff a task referred to it
// before. Any other mutation's attachment changes must be exactly what the oracle derives from
// the change log just before it: the flips of a task CREATE / UPDATE's new references, or a task
// purge's re-homings, purges (each before its owner's PURGE) and flips; nothing for other ops.
func (w *world) checkAttachmentEffects(rt *rapid.T, m *pb.Mutation, chs []effect, desc string) []effect {
	if m.Entity == pb.EntityKind_ENTITY_KIND_ATTACHMENT {
		if m.Op == pb.Op_OP_CREATE {
			before := w.refStateBefore(rt, chs[0].syncID)
			want := len(referrers(before.tasks)[m.Id]) > 0
			if got := chs[len(chs)-1].row.(*pb.Attachment).Referenced; got != want {
				rt.Fatalf("attachment CREATE referenced = %v, want %v: %s", got, want, desc)
			}
			if want {
				w.hits[hitAttRefFirst] = true
			}
		}
		return chs
	}
	var rest, att []effect
	purgedAt := map[string]int{} // purged task -> index of its PURGE change among chs
	for i, ch := range chs {
		if ch.kind == pb.EntityKind_ENTITY_KIND_ATTACHMENT {
			att = append(att, ch)
			continue
		}
		rest = append(rest, ch)
		if ch.kind == pb.EntityKind_ENTITY_KIND_TASK && ch.op == pb.Op_OP_PURGE {
			purgedAt[ch.entityID] = i
		}
	}
	// A task mutation, or a list's batch PURGE that purges tasks (their attachments are re-homed or purged too).
	if m.Entity != pb.EntityKind_ENTITY_KIND_TASK && len(purgedAt) == 0 {
		if len(att) > 0 {
			rt.Fatalf("acked %s wrote %d attachment changes: %s", desc, len(att), desc)
		}
		return chs
	}
	before := w.refStateBefore(rt, chs[0].syncID)
	refsBefore := referrers(before.tasks)
	after := map[string]*pb.Task{}
	for id, t := range before.tasks {
		if _, purged := purgedAt[id]; !purged {
			after[id] = t
		}
	}
	for _, ch := range rest {
		if t, ok := ch.row.(*pb.Task); ok {
			after[ch.entityID] = t
		}
	}
	refsAfter := referrers(after)
	type want struct {
		op         pb.Op
		task       string
		referenced bool
	}
	expect := map[string]want{}
	for id, a := range before.atts {
		if had := len(refsBefore[id]) > 0; had != a.Referenced {
			rt.Fatalf("attachment %s stored referenced = %v but %d tasks refer to it, before %s", id, a.Referenced, len(refsBefore[id]), desc)
		}
		has := len(refsAfter[id]) > 0
		if _, purged := purgedAt[a.TaskId]; purged {
			if has {
				expect[id] = want{pb.Op_OP_UPDATE, oldest(refsAfter[id]).Id, true}
			} else {
				expect[id] = want{op: pb.Op_OP_PURGE}
			}
			continue
		}
		if has != a.Referenced {
			expect[id] = want{pb.Op_OP_UPDATE, a.TaskId, has}
		}
	}
	if len(att) != len(expect) {
		rt.Fatalf("acked %s wrote %d attachment changes, want %d (%v): %s", m.Op, len(att), len(expect), expect, desc)
	}
	for _, ch := range att {
		x, ok := expect[ch.entityID]
		if !ok || ch.op != x.op {
			rt.Fatalf("acked %s: attachment change %s %s, want %v: %s", m.Op, ch.op, ch.entityID, x, desc)
		}
		delete(expect, ch.entityID)
		a := before.atts[ch.entityID]
		if ch.op == pb.Op_OP_PURGE {
			if ch.row != nil || chs[purgedAt[a.TaskId]].syncID < ch.syncID {
				rt.Fatalf("attachment %s purge with a row or after its owner's: %s", ch.entityID, desc)
			}
			w.hits[hitAttPurged] = true
			continue
		}
		got, ok := ch.row.(*pb.Attachment)
		if !ok || got.TaskId != x.task || got.Referenced != x.referenced {
			rt.Fatalf("attachment %s UPDATE %v, want task %s referenced %v: %s", ch.entityID, ch.row, x.task, x.referenced, desc)
		}
		// Only the owner and the reference state change.
		prev := proto.Clone(a).(*pb.Attachment)
		prev.TaskId, prev.Referenced, prev.UpdatedAt = got.TaskId, got.Referenced, got.UpdatedAt
		if !proto.Equal(prev, got) {
			rt.Fatalf("attachment %s UPDATE changed more than its owner and reference: was %v, now %v: %s", ch.entityID, a, got, desc)
		}
		switch _, purged := purgedAt[a.TaskId]; {
		case purged:
			if chs[purgedAt[a.TaskId]].syncID < ch.syncID {
				rt.Fatalf("attachment %s re-homed after its owner's purge: %s", ch.entityID, desc)
			}
			w.hits[hitAttRehomed] = true
		case len(purgedAt) > 0:
			w.hits[hitAttPurgeFlip] = true
		case got.Referenced:
			w.hits[hitAttFlipOn] = true
		default:
			w.hits[hitAttFlipOff] = true
		}
	}
	return rest
}

// assertAttachments: attachment_ref equals the references of every task's description in the
// workspace, every attachment's referenced agrees with it (and unreferenced_since, by the
// table's check), and blob_deletion holds the prefix of every attachment ever purged exactly twice,
// two hours apart, and nothing else.
func (w *world) assertAttachments(rt *rapid.T) {
	ws := pgtype.UUID{Bytes: w.ws, Valid: true}
	rows, err := w.pool.Query(w.ctx, `SELECT id::text, description_md FROM task WHERE workspace_id = $1`, ws)
	if err != nil {
		rt.Fatalf("task descriptions: %v", err)
	}
	type td struct {
		ID, MD string
	}
	tds, err := pgx.CollectRows(rows, pgx.RowToStructByPos[td])
	if err != nil {
		rt.Fatalf("task descriptions: %v", err)
	}
	want := map[string]bool{}
	referred := map[string]bool{}
	for _, t := range tds {
		for _, id := range attachment.Refs(t.MD) {
			want[t.ID+"/"+id.String()] = true
			referred[id.String()] = true
		}
	}
	rows, err = w.pool.Query(w.ctx, `SELECT task_id::text || '/' || attachment_id::text FROM attachment_ref WHERE workspace_id = $1`, ws)
	if err != nil {
		rt.Fatalf("attachment refs: %v", err)
	}
	got, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		rt.Fatalf("attachment refs: %v", err)
	}
	if len(got) != len(want) {
		rt.Fatalf("attachment_ref holds %d rows, the descriptions %d references", len(got), len(want))
	}
	for _, k := range got {
		if !want[k] {
			rt.Fatalf("attachment_ref holds %s, which no description has", k)
		}
	}
	if n := w.scalar(rt, "foreign refs", `SELECT count(*) FROM attachment_ref r JOIN task t ON t.id = r.task_id WHERE r.workspace_id = $1 AND t.workspace_id <> $1`, ws); n != 0 {
		rt.Fatalf("invariant violated: %d references of another workspace's task", n)
	}
	rows, err = w.pool.Query(w.ctx, `SELECT id::text, referenced FROM attachment WHERE workspace_id = $1`, ws)
	if err != nil {
		rt.Fatalf("attachments: %v", err)
	}
	type ar struct {
		ID  string
		Ref bool
	}
	ars, err := pgx.CollectRows(rows, pgx.RowToStructByPos[ar])
	if err != nil {
		rt.Fatalf("attachments: %v", err)
	}
	for _, a := range ars {
		if a.Ref != referred[a.ID] {
			rt.Fatalf("invariant violated: attachment %s referenced = %v, descriptions say %v", a.ID, a.Ref, referred[a.ID])
		}
	}
	rows, err = w.pool.Query(w.ctx, `SELECT DISTINCT entity_id FROM changes WHERE workspace_id = $1 AND entity = $2 AND op = $3`,
		ws, int16(pb.EntityKind_ENTITY_KIND_ATTACHMENT), int16(pb.Op_OP_PURGE))
	if err != nil {
		rt.Fatalf("purged attachments: %v", err)
	}
	purged, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil {
		rt.Fatalf("purged attachments: %v", err)
	}
	for _, id := range purged {
		prefix := "ws/" + w.ws.String() + "/" + id.String() + "/"
		if n := w.scalar(rt, "blob deletion", `SELECT count(*) FROM blob_deletion WHERE prefix = $1
			AND (SELECT max(not_before) - min(not_before) FROM blob_deletion WHERE prefix = $1) = interval '2 hours'`, prefix); n != 2 {
			rt.Fatalf("blob_deletion holds %d rows two hours apart for purged attachment %s, want 2", n, prefix)
		}
	}
	if n := w.scalar(rt, "blob deletions", `SELECT count(*) FROM blob_deletion`); n != 2*len(purged) {
		rt.Fatalf("blob_deletion holds %d rows, want 2 per purged attachment (%d)", n, len(purged))
	}
}

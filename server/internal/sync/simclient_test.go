//go:build integration

package sync_test

import (
	"context"
	"errors"
	"sort"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

// simClient simulates one device: the rows it has confirmed from the server
// (bootstrap + pulled changes), the outbox of mutations not yet acknowledged,
// the pull cursor and whether it is connected. It mirrors the client flow of
// spec §5: mutate applies to visible at once and enqueues; an Ack or Reject
// removes the mutation from the outbox (the row arrives through a pull); a
// pulled change replaces the confirmed row (full post-image, ADR 0001) and a
// PURGE removes it. A pending task CREATE or UPDATE that leaves the task
// unscheduled clears its repeat, as the web client's builders write it (M5b A5),
// and keeps only the reminders of its schedule's kind (M5c O2, A2).
// Like the web client (spec M2c §4), a pending PURGE of a task
// or tag does not remove its links locally, nor a pending DELETE or PURGE of a
// goal its check-ins or its tasks' goal_id; the server's cascade changes do. A
// pending RESTORE, and a PURGE with a trash batch, apply to every row of the
// batch (the web client's overlay, ADR 0016); rows nested under the batch from
// older batches leave with the server's changes.
type simClient struct {
	name      string
	ws        uuid.UUID
	confirmed map[string]proto.Message // entity id -> *pb.List | *pb.Task | *pb.Tag | *pb.TaskTag | *pb.Goal | *pb.GoalCheckin | …
	pending   []*pb.Mutation
	cursor    uint64
	online    bool

	created map[string]bool // ids this client created (PURGE candidates)
	recentL []string        // most recently created list ids (bias for deep chains)
	recentT []string

	chains []chain                  // nested bursts this client created (deep-move candidates)
	purged map[string]pb.EntityKind // ids (not links) whose PURGE was acked: free to CREATE again
}

// chain is a burst of nested entities: root is the outermost, tip the deepest.
type chain struct {
	kind      pb.EntityKind
	root, tip string
}

func newSimClient(name string, ws uuid.UUID) *simClient {
	return &simClient{name: name, ws: ws, confirmed: map[string]proto.Message{}, online: true, created: map[string]bool{}, purged: map[string]pb.EntityKind{}}
}

// bootstrap replaces the confirmed state with a snapshot; pending is kept.
func (c *simClient) bootstrap(ctx context.Context, eng *engine.Engine) error {
	snap, err := eng.Bootstrap(ctx, c.ws)
	if err != nil {
		return err
	}
	c.confirmed = map[string]proto.Message{}
	for _, l := range snap.Lists {
		c.confirmed[l.Id] = l
	}
	for _, t := range snap.Tasks {
		c.confirmed[t.Id] = t
	}
	for _, g := range snap.Tags {
		c.confirmed[g.Id] = g
	}
	for _, l := range snap.TaskTags {
		c.confirmed[l.Id] = l
	}
	for _, u := range snap.UserSettings {
		c.confirmed[u.Id] = u
	}
	for _, a := range snap.Attachments {
		c.confirmed[a.Id] = a
	}
	for _, g := range snap.Goals {
		c.confirmed[g.Id] = g
	}
	for _, x := range snap.GoalCheckins {
		c.confirmed[x.Id] = x
	}
	for _, r := range snap.LifeRecords {
		c.confirmed[r.Id] = r
	}
	c.cursor = snap.SyncId
	return nil
}

// mutate applies the mutation to the visible state (implicitly: visible is
// derived from pending) and enqueues it.
func (c *simClient) mutate(m *pb.Mutation) { c.pending = append(c.pending, m) }

// flushResult is what one flush did.
type flushResult struct {
	sent    []*pb.Mutation
	res     []*pb.MutationResult
	applied bool // the server processed the push (even if the client never saw the answer)
	seen    bool // the client saw the results (pending was trimmed)
	dups    int  // results the server had already given for the same client_mut_id
}

// flush pushes up to 100 pending mutations. Offline: nothing happens.
// lose: 0 = normal; 1 = the server applied the push but the response is lost
// (pending stays, resent later and deduped); 2 = the request never arrived.
// Rejected mutations are dropped like acked ones. seen records every result by
// client_mut_id: a resent mutation must get the identical result.
func (c *simClient) flush(ctx context.Context, eng *engine.Engine, user uuid.UUID, lose int, seen map[string]*pb.MutationResult) (flushResult, error) {
	var out flushResult
	if !c.online || len(c.pending) == 0 || lose == 2 {
		return out, nil
	}
	n := min(len(c.pending), engine.MaxMutations)
	out.sent = append([]*pb.Mutation(nil), c.pending[:n]...)
	res, err := eng.Apply(ctx, c.ws, user, out.sent)
	if err != nil {
		return out, err
	}
	if len(res) != len(out.sent) {
		return out, errors.New("apply returned a different number of results")
	}
	out.res, out.applied = res, true
	for i, r := range res {
		if r.ClientMutId != out.sent[i].ClientMutId {
			return out, errors.New("result out of order")
		}
		if prev, ok := seen[r.ClientMutId]; ok {
			out.dups++
			if !proto.Equal(prev, r) {
				return out, errors.New("a resent mutation got a different result: " + r.ClientMutId)
			}
		}
		seen[r.ClientMutId] = r
	}
	if lose == 1 {
		return out, nil // applied, but the client never saw the results
	}
	out.seen = true
	for i, r := range res {
		m := out.sent[i]
		switch {
		case m.Op == pb.Op_OP_PURGE && r.GetAck() != nil && m.Entity != pb.EntityKind_ENTITY_KIND_TASK_TAG:
			c.purged[m.Id] = m.Entity // a link is added again by its pair, not re-created
		case m.Op == pb.Op_OP_CREATE && r.GetAck() != nil:
			delete(c.purged, m.Id) // the id is in use again
		}
	}
	c.pending = c.pending[n:]
	return out, nil
}

// pull fetches one page of changes after the cursor and applies it. It reports
// whether the server has more.
func (c *simClient) pull(ctx context.Context, eng *engine.Engine, limit int) (more bool, err error) {
	if !c.online {
		return false, nil
	}
	resp, err := eng.Pull(ctx, c.ws, c.cursor, limit)
	if err != nil {
		return false, err // includes ErrResetRequired: must not happen here
	}
	for _, ch := range resp.Changes {
		if ch.Op == pb.Op_OP_PURGE {
			delete(c.confirmed, ch.EntityId)
			continue
		}
		switch r := ch.Row.(type) {
		case *pb.Change_List:
			c.confirmed[ch.EntityId] = r.List
		case *pb.Change_Task:
			c.confirmed[ch.EntityId] = r.Task
		case *pb.Change_Tag:
			c.confirmed[ch.EntityId] = r.Tag
		case *pb.Change_TaskTag:
			c.confirmed[ch.EntityId] = r.TaskTag
		case *pb.Change_UserSettings:
			c.confirmed[ch.EntityId] = r.UserSettings
		case *pb.Change_Attachment:
			c.confirmed[ch.EntityId] = r.Attachment
		case *pb.Change_Goal:
			c.confirmed[ch.EntityId] = r.Goal
		case *pb.Change_GoalCheckin:
			c.confirmed[ch.EntityId] = r.GoalCheckin
		case *pb.Change_LifeRecord:
			c.confirmed[ch.EntityId] = r.LifeRecord
		default:
			return false, errors.New("change without a row")
		}
	}
	c.cursor = resp.ToSyncId
	return resp.HasMore, nil
}

// visible is confirmed with the pending mutations applied in order, using the
// server's merge semantics for masked fields. Domain normalization and
// cascades are server-only, so it equals the database only at quiescence.
func (c *simClient) visible() map[string]proto.Message {
	rows := make(map[string]proto.Message, len(c.confirmed))
	for id, m := range c.confirmed {
		rows[id] = proto.Clone(m)
	}
	for _, m := range c.pending {
		c.applyPending(rows, m)
	}
	return rows
}

func patchOf(m *pb.Mutation) proto.Message {
	switch p := m.Patch.(type) {
	case *pb.Mutation_List:
		return p.List
	case *pb.Mutation_Task:
		return p.Task
	case *pb.Mutation_Tag:
		return p.Tag
	case *pb.Mutation_TaskTag:
		return p.TaskTag
	case *pb.Mutation_UserSettings:
		return p.UserSettings
	case *pb.Mutation_Attachment:
		return p.Attachment
	case *pb.Mutation_Goal:
		return p.Goal
	case *pb.Mutation_GoalCheckin:
		return p.GoalCheckin
	case *pb.Mutation_LifeRecord:
		return p.LifeRecord
	}
	return nil
}

func (c *simClient) applyPending(rows map[string]proto.Message, m *pb.Mutation) {
	cur := rows[m.Id]
	switch m.Op {
	case pb.Op_OP_CREATE:
		if cur != nil {
			return
		}
		var row proto.Message
		switch m.Entity {
		case pb.EntityKind_ENTITY_KIND_LIST:
			row = &pb.List{Id: m.Id, WorkspaceId: c.ws.String()}
		case pb.EntityKind_ENTITY_KIND_TASK:
			row = &pb.Task{Id: m.Id, WorkspaceId: c.ws.String()}
		case pb.EntityKind_ENTITY_KIND_TAG:
			row = &pb.Tag{Id: m.Id, WorkspaceId: c.ws.String()}
		case pb.EntityKind_ENTITY_KIND_TASK_TAG:
			row = &pb.TaskTag{Id: m.Id, WorkspaceId: c.ws.String()}
		case pb.EntityKind_ENTITY_KIND_ATTACHMENT:
			row = &pb.Attachment{Id: m.Id, WorkspaceId: c.ws.String()}
		case pb.EntityKind_ENTITY_KIND_GOAL:
			row = &pb.Goal{Id: m.Id, WorkspaceId: c.ws.String()}
		case pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN:
			row = &pb.GoalCheckin{Id: m.Id, WorkspaceId: c.ws.String()}
		case pb.EntityKind_ENTITY_KIND_LIFE_RECORD:
			row = &pb.LifeRecord{Id: m.Id, WorkspaceId: c.ws.String()}
		default:
			return
		}
		if p := patchOf(m); p != nil {
			copyMasked(row, p, m.Mask.GetPaths())
		}
		normalizeRepeat(row)
		normalizeReminders(row)
		rows[m.Id] = row
	case pb.Op_OP_UPDATE:
		if cur == nil || trashed(cur) {
			return
		}
		if p := patchOf(m); p != nil {
			copyMasked(cur, p, m.Mask.GetPaths())
		}
		normalizeRepeat(cur)
		normalizeReminders(cur)
	case pb.Op_OP_DELETE:
		if cur == nil || trashed(cur) || !trashable(cur) {
			return
		}
		r := cur.ProtoReflect()
		r.Set(field(r, "deleted_at"), protoreflect.ValueOfMessage(timestamppb.New(time.Unix(1, 0)).ProtoReflect()))
		r.Set(field(r, "trash_batch_id"), protoreflect.ValueOfString(m.TrashBatchId))
	case pb.Op_OP_RESTORE:
		for _, row := range rows {
			r := row.ProtoReflect()
			if trashable(row) && m.TrashBatchId != "" && r.Get(field(r, "trash_batch_id")).String() == m.TrashBatchId {
				r.Clear(field(r, "deleted_at"))
				r.Clear(field(r, "trash_batch_id"))
			}
		}
	case pb.Op_OP_PURGE:
		if m.TrashBatchId == "" {
			delete(rows, m.Id)
			return
		}
		for id, row := range rows {
			if trashable(row) && str(row, "trash_batch_id") == m.TrashBatchId {
				delete(rows, id)
			}
		}
	}
}

func field(r protoreflect.Message, name string) protoreflect.FieldDescriptor {
	return r.Descriptor().Fields().ByName(protoreflect.Name(name))
}

// copyMasked copies the masked fields from src onto dst; an unset field under a
// masked path clears it (null), as the server does.
func copyMasked(dst, src proto.Message, mask []string) {
	src = proto.Clone(src)
	d, s := dst.ProtoReflect(), src.ProtoReflect()
	for _, p := range mask {
		fd := field(d, p)
		if fd == nil {
			continue
		}
		if s.Has(fd) {
			d.Set(fd, s.Get(fd))
		} else {
			d.Clear(fd)
		}
	}
}

// trashable reports whether m has trash fields (a link has none, ADR 0007).
func trashable(m proto.Message) bool {
	r := m.ProtoReflect()
	return field(r, "deleted_at") != nil
}

func trashed(m proto.Message) bool {
	r := m.ProtoReflect()
	fd := field(r, "deleted_at")
	return fd != nil && r.Has(fd)
}

// str returns the string field called name of m, or "" when m has none.
func str(m proto.Message, name string) string {
	r := m.ProtoReflect()
	fd := field(r, name)
	if fd == nil {
		return ""
	}
	return r.Get(fd).String()
}

// liveIDs returns the sorted ids of rows that are live: not trashed and with a
// live chain of parents (and list, for tasks). Generators use it to pick
// plausible targets; the server decides what is actually valid.
func liveIDs(rows map[string]proto.Message) (lists, tasks []string) {
	memo := map[string]bool{}
	var live func(id string, depth int) bool
	live = func(id string, depth int) bool {
		if v, ok := memo[id]; ok {
			return v
		}
		row, ok := rows[id]
		if !ok || trashed(row) || depth > 30 {
			return false
		}
		v := true
		if l, ok := row.(*pb.List); ok && l.ParentId != "" {
			v = live(l.ParentId, depth+1)
		}
		if t, ok := row.(*pb.Task); ok {
			v = live(t.ListId, depth+1)
			if v && t.ParentTaskId != "" {
				v = live(t.ParentTaskId, depth+1)
			}
		}
		memo[id] = v
		return v
	}
	for id, row := range rows {
		switch row.(type) {
		case *pb.List:
			if live(id, 0) {
				lists = append(lists, id)
			}
		case *pb.Task:
			if live(id, 0) {
				tasks = append(tasks, id)
			}
		}
	}
	sort.Strings(lists)
	sort.Strings(tasks)
	return lists, tasks
}

// tagIDs returns the sorted ids of the tags in rows, all of them or only the
// live ones.
func tagIDs(rows map[string]proto.Message, liveOnly bool) []string {
	var out []string
	for id, row := range rows {
		if _, ok := row.(*pb.Tag); ok && (!liveOnly || !trashed(row)) {
			out = append(out, id)
		}
	}
	sort.Strings(out)
	return out
}

// linkIDs returns the sorted ids of the task_tag links in rows.
func linkIDs(rows map[string]proto.Message) []string {
	var out []string
	for id, row := range rows {
		if _, ok := row.(*pb.TaskTag); ok {
			out = append(out, id)
		}
	}
	sort.Strings(out)
	return out
}

func mask(paths ...string) *fieldmaskpb.FieldMask { return &fieldmaskpb.FieldMask{Paths: paths} }

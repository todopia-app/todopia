//go:build integration

package engine_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"sort"
	"testing"
	"time"

	"github.com/google/uuid"
	"pgregory.net/rapid"

	"todopia/server/internal/planner/tasktag"
	"todopia/server/internal/platform/db/dbtest"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

const day = 24 * time.Hour

// archTask is a task of the archive tests with the instant it was completed at.
type archTask struct {
	id uuid.UUID
	at time.Time
}

// statusTaskMut creates a task with a status and an optional parent.
func statusTaskMut(id, list uuid.UUID, parent *uuid.UUID, status pb.TaskStatus) *pb.Mutation {
	m := newTaskMut(id, list, "t", "a1")
	t := m.GetTask()
	t.Status = status
	m.Mask = mask("list_id", "title", "status", "sort_key", "schedule_kind")
	if parent != nil {
		t.ParentTaskId = parent.String()
		m.Mask.Paths = append(m.Mask.Paths, "parent_task_id")
	}
	return m
}

// newerFirst orders by completed_at descending, then id descending: the archive's keyset order.
func newerFirst(ts []archTask) {
	sort.Slice(ts, func(i, j int) bool {
		if !ts[i].at.Equal(ts[j].at) {
			return ts[i].at.After(ts[j].at)
		}
		return bytes.Compare(ts[i].id[:], ts[j].id[:]) > 0
	})
}

// archiveAll pages through the archive from the first page and returns the pages.
func archiveAll(ctx context.Context, eng *engine.Engine, ws uuid.UUID) ([]*pb.ArchivePage, error) {
	var pages []*pb.ArchivePage
	cursor := ""
	for i := 0; i < 1000; i++ {
		p, err := eng.Archive(ctx, ws, "done", cursor)
		if err != nil {
			return nil, err
		}
		pages = append(pages, p)
		if p.NextCursor == "" {
			return pages, nil
		}
		cursor = p.NextCursor
	}
	return nil, errors.New("archive did not end")
}

func pageTaskIDs(pages []*pb.ArchivePage) []string {
	var ids []string
	for _, p := range pages {
		for _, t := range p.Tasks {
			ids = append(ids, t.Id)
		}
	}
	return ids
}

func TestArchivePaging(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	now0 := e.clk.now()
	inbox := e.inbox()

	// 1330 old done tasks in batches of 70 sharing a completion instant, so a tie of completed_at
	// straddles the 500-task page boundary (500 = 7 * 70 + 10).
	const batch, batches = 70, 19
	var old []archTask
	for b := 0; b < batches; b++ {
		e.clk.set(now0.Add(-time.Duration(100+15*b) * day))
		var muts []*pb.Mutation
		for i := 0; i < batch; i++ {
			id := uuid.New()
			old = append(old, archTask{id: id, at: e.clk.now()})
			muts = append(muts, statusTaskMut(id, inbox, nil, pb.TaskStatus_TASK_STATUS_DONE))
		}
		for _, r := range e.apply(muts...) {
			ackID(t, r)
		}
	}

	// Tasks the archive must not return.
	e.clk.set(now0.Add(-200 * day))
	open, trashed := uuid.New(), uuid.New()
	e.apply(statusTaskMut(open, inbox, nil, pb.TaskStatus_TASK_STATUS_TODO), statusTaskMut(trashed, inbox, nil, pb.TaskStatus_TASK_STATUS_DONE))
	ackID(t, e.apply(delMut(kindTask, trashed, uuid.New()))[0])
	e.clk.set(now0.Add(-10 * day))
	recent := uuid.New()
	e.apply(statusTaskMut(recent, inbox, nil, pb.TaskStatus_TASK_STATUS_DONE))
	// Completed 88 days before the first page: in the window until the clock moves 3+ days.
	e.clk.set(now0.Add(-88 * day))
	edge := uuid.New()
	e.apply(statusTaskMut(edge, inbox, nil, pb.TaskStatus_TASK_STATUS_DONE))

	// Links: one live tag and one trashed tag, on old tasks, an open task and an in-window task.
	e.clk.set(now0)
	tagA, tagB := uuid.New(), uuid.New()
	e.apply(newTagMut(tagA, "a", "a1"), newTagMut(tagB, "b", "a2"))
	wantLinks := map[string]bool{}
	for _, tk := range []uuid.UUID{old[0].id, old[600].id, old[len(old)-1].id} {
		for _, tg := range []uuid.UUID{tagA, tagB} {
			e.apply(newLinkMut(tk, tg))
			wantLinks[tasktag.LinkID(tk, tg).String()] = true
		}
	}
	e.apply(newLinkMut(open, tagA), newLinkMut(recent, tagA))
	ackID(t, e.apply(delMut(kindTag, tagB, uuid.New()))[0])

	want := append([]archTask(nil), old...)
	newerFirst(want)
	if !want[499].at.Equal(want[500].at) {
		t.Fatalf("the test needs a tie across the page boundary: %v vs %v", want[499].at, want[500].at)
	}
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}

	// Page 1 at the present clock; the clock then moves 10 days (the 88-day task would enter the
	// archive window if the cutoff were recomputed), and the remaining pages follow the cursor.
	p1, err := e.eng.Archive(e.ctx, e.ws, "done", "")
	if err != nil {
		t.Fatal(err)
	}
	pages := []*pb.ArchivePage{p1}
	e.clk.set(now0.Add(10 * day))
	// A write between pages: each page reports the workspace's sync_id at its own read, so the
	// rows of later pages are stored with a current rev (the cursor carries no sync_id).
	e.apply(statusTaskMut(uuid.New(), inbox, nil, pb.TaskStatus_TASK_STATUS_TODO))
	snap2, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	if snap2.SyncId <= snap.SyncId {
		t.Fatalf("the write did not advance sync_id: %d -> %d", snap.SyncId, snap2.SyncId)
	}
	for cursor := p1.NextCursor; cursor != ""; cursor = pages[len(pages)-1].NextCursor {
		p, err := e.eng.Archive(e.ctx, e.ws, "done", cursor)
		if err != nil {
			t.Fatal(err)
		}
		pages = append(pages, p)
		if len(pages) > 10 {
			t.Fatal("too many pages")
		}
	}
	if len(pages) != 3 || len(pages[0].Tasks) != engine.ArchivePageSize || len(pages[1].Tasks) != engine.ArchivePageSize ||
		len(pages[2].Tasks) != len(old)-2*engine.ArchivePageSize || pages[2].NextCursor != "" {
		t.Fatalf("pages: %d, sizes %d/%d/%d, last cursor %q", len(pages), len(p1.Tasks), len(pages[1].Tasks), len(pages[len(pages)-1].Tasks), pages[len(pages)-1].NextCursor)
	}
	got := pageTaskIDs(pages)
	if len(got) != len(want) {
		t.Fatalf("got %d tasks, want %d", len(got), len(want))
	}
	for i, id := range got {
		if id != want[i].id.String() {
			t.Fatalf("task %d: got %s, want %s", i, id, want[i].id)
		}
	}
	gotLinks := map[string]bool{}
	for i, p := range pages {
		inPage := map[string]bool{}
		for _, tk := range p.Tasks {
			inPage[tk.Id] = true
		}
		for _, l := range p.TaskTags {
			if !inPage[l.TaskId] {
				t.Fatalf("link %s of a task outside its page", l.Id)
			}
			gotLinks[l.Id] = true
		}
		wantSync := snap2.SyncId
		if i == 0 {
			wantSync = snap.SyncId
		}
		if p.SyncId != wantSync {
			t.Fatalf("page %d: sync_id = %d, want %d", i, p.SyncId, wantSync)
		}
	}
	if len(gotLinks) != len(wantLinks) {
		t.Fatalf("links: got %d, want %d", len(gotLinks), len(wantLinks))
	}
	for id := range wantLinks {
		if !gotLinks[id] {
			t.Fatalf("link %s missing", id)
		}
	}

	// A fresh pass at the moved clock does include the 88-day task: the cutoff comes from page 1.
	fresh, err := archiveAll(e.ctx, e.eng, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	if n := len(pageTaskIDs(fresh)); n != len(old)+1 {
		t.Fatalf("fresh pass at the later clock: %d tasks, want %d", n, len(old)+1)
	}
}

func TestArchiveEmptyAndSinglePage(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	p, err := e.eng.Archive(e.ctx, e.ws, "done", "")
	if err != nil || len(p.Tasks) != 0 || len(p.TaskTags) != 0 || p.NextCursor != "" || p.SyncId != provisioned {
		t.Fatalf("empty workspace: %v %v", p, err)
	}
	now0 := e.clk.now()
	e.clk.set(now0.Add(-120 * day))
	e.apply(statusTaskMut(uuid.New(), e.inbox(), nil, pb.TaskStatus_TASK_STATUS_DONE))
	e.clk.set(now0)
	p, err = e.eng.Archive(e.ctx, e.ws, "done", "")
	if err != nil || len(p.Tasks) != 1 || p.NextCursor != "" {
		t.Fatalf("one task: %v %v", p, err)
	}
}

// A won't-do task (ADR 0035) is closed like a done one: the archive serves it in completed_at
// order among the done ones, and a CREATE with the status persists (the CHECK admits it).
func TestArchiveWontDo(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	now0 := e.clk.now()
	inbox := e.inbox()
	var want []archTask
	for i, st := range []pb.TaskStatus{pb.TaskStatus_TASK_STATUS_DONE, pb.TaskStatus_TASK_STATUS_WONT_DO, pb.TaskStatus_TASK_STATUS_DONE, pb.TaskStatus_TASK_STATUS_WONT_DO} {
		e.clk.set(now0.Add(-time.Duration(100+10*i) * day))
		id := uuid.New()
		want = append(want, archTask{id: id, at: e.clk.now()})
		ackID(t, e.apply(statusTaskMut(id, inbox, nil, st))[0])
	}
	e.clk.set(now0)
	newerFirst(want)
	pages, err := archiveAll(e.ctx, e.eng, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	got := pageTaskIDs(pages)
	if len(got) != len(want) {
		t.Fatalf("got %d tasks, want %d", len(got), len(want))
	}
	for i, id := range got {
		if id != want[i].id.String() {
			t.Fatalf("task %d: got %s, want %s", i, id, want[i].id)
		}
	}
	var stored int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM task WHERE workspace_id=$1 AND status='wont_do' AND completed_at IS NOT NULL`, e.ws).Scan(&stored); err != nil || stored != 2 {
		t.Fatalf("stored won't do tasks with completed_at: %d, %v", stored, err)
	}
}

func TestArchiveErrors(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	for name, tc := range map[string]struct {
		kind, cursor string
		want         error
	}{
		"trash":            {"trash", "", engine.ErrUnsupportedKind},
		"empty kind":       {"", "", engine.ErrUnsupportedKind},
		"unknown kind":     {"bogus", "", engine.ErrUnsupportedKind},
		"garbage":          {"done", "garbage", engine.ErrBadCursor},
		"trash cursor":     {"done", "trash.1.2.00000000-0000-0000-0000-000000000000", engine.ErrBadCursor},
		"too few fields":   {"done", "done.1.2", engine.ErrBadCursor},
		"too many fields":  {"done", "done.1.2.00000000-0000-0000-0000-000000000000.x", engine.ErrBadCursor},
		"non-numeric":      {"done", "done.x.2.00000000-0000-0000-0000-000000000000", engine.ErrBadCursor},
		"bad id":           {"done", "done.1.2.nope", engine.ErrBadCursor},
		"non-canonical id": {"done", "done.1.2.{00000000-0000-0000-0000-000000000000}", engine.ErrBadCursor},
		"huge instant":     {"done", "done.9223372036854775807.2.00000000-0000-0000-0000-000000000000", engine.ErrBadCursor},
		"negative zone":    {"done", "done.-99999999999999999.2.00000000-0000-0000-0000-000000000000", engine.ErrBadCursor},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := e.eng.Archive(e.ctx, e.ws, tc.kind, tc.cursor); !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
		})
	}
	if _, err := e.eng.Archive(e.ctx, uuid.New(), "done", ""); !errors.Is(err, engine.ErrWorkspaceNotFound) {
		t.Fatalf("unknown workspace: %v", err)
	}
	// A well-formed cursor from the engine itself is accepted.
	p, err := e.eng.Archive(e.ctx, e.ws, "done", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.eng.Archive(e.ctx, e.ws, "done", p.NextCursor); err != nil {
		t.Fatal(err)
	}
}

// TestArchiveCovers is the property of spec §4.7 (A34): the bootstrap at T_b and a full archive
// pass at T_a >= T_b hold every non-trashed task and every link of them, and a task in both was
// completed in [C_b, C_a) or is an ancestor of one the bootstrap holds. Since ADR 0016 the
// bootstrap also holds every trashed task (and its links); the archive never does.
func TestArchiveCovers(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	t0 := e.clk.now()
	rapid.Check(t, func(rt *rapid.T) {
		ctx := context.Background()
		user := newUser(t, e.qs)
		ws, err := e.eng.CreatePersonalWorkspace(ctx, user)
		if err != nil {
			rt.Fatal(err)
		}
		ce := *e
		ce.user, ce.ws = user, ws
		inbox := ce.inbox()
		apply := func(at time.Time, m ...*pb.Mutation) []*pb.MutationResult {
			e.clk.set(at)
			res, err := e.eng.Apply(ctx, ws, user, m)
			if err != nil {
				rt.Fatalf("apply: %v", err)
			}
			return res
		}

		n := rapid.IntRange(0, 25).Draw(rt, "tasks")
		ids := make([]uuid.UUID, n)
		parent := make([]int, n) // index of the parent, -1 for none
		depth := make([]int, n)
		completed := make([]time.Time, n) // zero for an open task
		for i := range ids {
			ids[i] = uuid.New()
			parent[i] = -1
			if i > 0 && rapid.IntRange(0, 2).Draw(rt, "hasParent") > 0 {
				p := rapid.IntRange(0, i-1).Draw(rt, "parent")
				if depth[p] < 8 {
					parent[i], depth[i] = p, depth[p]+1
				}
			}
			var pid *uuid.UUID
			if parent[i] >= 0 {
				pid = &ids[parent[i]]
			}
			status, when := pb.TaskStatus_TASK_STATUS_TODO, t0
			if rapid.Bool().Draw(rt, "done") {
				hours := rapid.OneOf(rapid.IntRange(0, 400*24), rapid.IntRange(90*24-6, 90*24+130)).Draw(rt, "hoursAgo")
				status, when = pb.TaskStatus_TASK_STATUS_DONE, t0.Add(-time.Duration(hours)*time.Hour)
				completed[i] = when
			}
			if res := apply(when, statusTaskMut(ids[i], inbox, pid, status)); res[0].GetAck() == nil {
				rt.Fatalf("create %d rejected: %v", i, res[0])
			}
		}
		nTags := rapid.IntRange(0, 4).Draw(rt, "tags")
		tags := make([]uuid.UUID, nTags)
		for i := range tags {
			tags[i] = uuid.New()
			apply(t0, newTagMut(tags[i], fmt.Sprintf("g%d", i), "a1"))
		}
		if n > 0 && nTags > 0 {
			for range rapid.IntRange(0, 15).Draw(rt, "links") {
				tk := ids[rapid.IntRange(0, n-1).Draw(rt, "linkTask")]
				tg := tags[rapid.IntRange(0, nTags-1).Draw(rt, "linkTag")]
				apply(t0, newLinkMut(tk, tg))
			}
		}
		for _, tg := range tags {
			if rapid.IntRange(0, 3).Draw(rt, "trashTag") == 0 {
				apply(t0, delMut(kindTag, tg, uuid.New()))
			}
		}
		for i := range ids {
			if rapid.IntRange(0, 5).Draw(rt, "trashTask") == 0 {
				apply(t0, delMut(kindTask, ids[i], uuid.New())) // a rejection (already trashed by a cascade) is fine
			}
		}

		// The pass: bootstrap at T_b = t0, archive at T_a = T_b + 0..120 hours.
		tb := t0
		ta := tb.Add(time.Duration(rapid.IntRange(0, 120).Draw(rt, "later")) * time.Hour)
		e.clk.set(tb)
		snap, err := e.eng.Bootstrap(ctx, ws)
		if err != nil {
			rt.Fatal(err)
		}
		e.clk.set(ta)
		pages, err := archiveAll(ctx, e.eng, ws)
		if err != nil {
			rt.Fatal(err)
		}
		cb, ca := tb.Add(-90*day), ta.Add(-90*day)

		inBoot := map[string]bool{}
		for _, tk := range snap.Tasks {
			inBoot[tk.Id] = true
		}
		inArch := map[string]bool{}
		var order []archTask
		for _, tk := range pageTaskIDs(pages) {
			if inArch[tk] {
				rt.Fatalf("task %s on two pages", tk)
			}
			inArch[tk] = true
			var at time.Time
			for i, id := range ids {
				if id.String() == tk {
					at = completed[i]
				}
			}
			order = append(order, archTask{id: uuid.MustParse(tk), at: at})
		}
		if !sort.SliceIsSorted(order, func(i, j int) bool {
			if !order[i].at.Equal(order[j].at) {
				return order[i].at.After(order[j].at)
			}
			return bytes.Compare(order[i].id[:], order[j].id[:]) > 0
		}) {
			rt.Fatalf("archive not newest first: %v", order)
		}

		rows, err := ce.pool.Query(ctx, `SELECT id::text, deleted_at IS NOT NULL FROM task WHERE workspace_id = $1`, ws)
		if err != nil {
			rt.Fatal(err)
		}
		live, trashed := map[string]bool{}, map[string]bool{}
		for rows.Next() {
			var id string
			var del bool
			if err := rows.Scan(&id, &del); err != nil {
				rt.Fatal(err)
			}
			if del {
				trashed[id] = true
			} else {
				live[id] = true
			}
		}
		rows.Close()
		for id := range live {
			if !inBoot[id] && !inArch[id] {
				rt.Fatalf("live task %s in neither the bootstrap nor the archive", id)
			}
		}
		for id := range trashed {
			if !inBoot[id] {
				rt.Fatalf("trashed task %s not in the bootstrap", id)
			}
		}
		for id := range inBoot {
			if !live[id] && !trashed[id] {
				rt.Fatalf("bootstrap holds an unknown task %s", id)
			}
		}
		for id := range inArch {
			if !live[id] {
				rt.Fatalf("archive holds a non-live task %s", id)
			}
		}
		// Overlap: completed in [C_b, C_a), or an ancestor of a task the bootstrap holds.
		idx := map[string]int{}
		for i, id := range ids {
			idx[id.String()] = i
		}
		hasBootDescendant := map[string]bool{}
		for id := range inBoot {
			for p := parent[idx[id]]; p >= 0; p = parent[p] {
				hasBootDescendant[ids[p].String()] = true
			}
		}
		for id := range inBoot {
			if !inArch[id] {
				continue
			}
			c := completed[idx[id]]
			if (c.IsZero() || c.Before(cb) || !c.Before(ca)) && !hasBootDescendant[id] {
				rt.Fatalf("task %s (completed %v) is in both; window [%v, %v)", id, c, cb, ca)
			}
		}
		// Links: the union holds every link of a live or trashed task (so every link) and nothing else.
		lrows, err := ce.pool.Query(ctx, `SELECT l.id::text FROM task_tag l JOIN task t ON t.id = l.task_id WHERE l.workspace_id = $1`, ws)
		if err != nil {
			rt.Fatal(err)
		}
		wantLinks := map[string]bool{}
		for lrows.Next() {
			var id string
			if err := lrows.Scan(&id); err != nil {
				rt.Fatal(err)
			}
			wantLinks[id] = true
		}
		lrows.Close()
		gotLinks := map[string]bool{}
		for _, l := range snap.TaskTags {
			gotLinks[l.Id] = true
		}
		for _, p := range pages {
			for _, l := range p.TaskTags {
				gotLinks[l.Id] = true
			}
		}
		if len(gotLinks) != len(wantLinks) {
			rt.Fatalf("links: got %d, want %d", len(gotLinks), len(wantLinks))
		}
		for id := range wantLinks {
			if !gotLinks[id] {
				rt.Fatalf("link %s in neither the bootstrap nor the archive", id)
			}
		}
	})
}

// TestArchiveWork is spec A32: the deepest page of a 20 000-task archive with 5 000 links reads about what the first one
// does (no paging by offset).
func TestArchiveWork(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	inbox := e.inbox()
	now0 := e.clk.now()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, completed_at, created_at, updated_at)
		SELECT gen_random_uuid(), $1, $2, 'task ' || g, 'done', 'a1', 'none', $3::timestamptz - interval '100 days' - make_interval(secs => g * 60), $3, $3
		FROM generate_series(1, 20000) g`, e.ws, inbox, now0); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO tag (id, workspace_id, name, sort_key)
		SELECT gen_random_uuid(), $1, 'tag' || g, 'a1' FROM generate_series(1, 50) g`, e.ws); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO task_tag (id, workspace_id, task_id, tag_id)
		SELECT gen_random_uuid(), $1, t.id, g.id
		FROM (SELECT id, row_number() OVER (ORDER BY completed_at DESC, id DESC) - 1 AS n FROM task WHERE workspace_id = $1) t
		JOIN (SELECT id, row_number() OVER (ORDER BY id) - 1 AS n FROM tag WHERE workspace_id = $1) g ON g.n = (t.n / 4) % 50
		WHERE t.n % 4 = 0`, e.ws); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `ANALYZE task, task_tag`); err != nil {
		t.Fatal(err)
	}
	var cursors []string
	tasks, links := 0, 0
	for cursor := ""; ; {
		cursors = append(cursors, cursor)
		p, err := e.eng.Archive(e.ctx, e.ws, "done", cursor)
		if err != nil {
			t.Fatal(err)
		}
		tasks, links = tasks+len(p.Tasks), links+len(p.TaskTags)
		if p.NextCursor == "" {
			break
		}
		cursor = p.NextCursor
	}
	if tasks != 20000 || links != 5000 {
		t.Fatalf("the pass returned %d tasks and %d links, want 20000 and 5000", tasks, links)
	}
	deepest := cursors[len(cursors)-1]
	page := func(cursor string) dbtest.Work {
		return dbtest.Measure(t, e.pool, func() {
			if p, err := e.eng.Archive(e.ctx, e.ws, "done", cursor); err != nil || len(p.Tasks) != 500 {
				t.Fatalf("page: %v (%d tasks)", err, len(p.GetTasks()))
			}
		})
	}
	first, last := page(""), page(deepest)
	t.Logf("the first page %+v, page %d %+v", first, len(cursors), last)
	if limit := (dbtest.Work{Statements: 5, Rows: 650}); last.Statements > limit.Statements || last.Rows > limit.Rows {
		t.Errorf("the deepest page = %+v, at most %+v", last, limit)
	}
}

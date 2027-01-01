//go:build integration

package sync_test

import (
	"context"
	"fmt"
	mrand "math/rand"
	"os"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/encoding/prototext"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"pgregory.net/rapid"

	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

type noPub struct{}

func (noPub) Publish(uuid.UUID, []*pb.Change) {}
func (noPub) Reset(uuid.UUID)                 {}

// world is one check's universe: its own database, engine, deterministic ids
// and clock (so a shrunk run replays identically).
type world struct {
	ctx     context.Context
	pool    *pgxpool.Pool
	eng     *engine.Engine
	ws      uuid.UUID
	user    uuid.UUID
	clients []*simClient
	seen    map[string]*pb.MutationResult
	touch   map[string]string // "entity/field" -> client that last edited it
	counted map[string]bool   // client_mut_ids already counted in the statistics
	hits    map[string]bool   // coverage events seen in this check
	// recreating holds ids a CREATE was drawn for after their PURGE was acked.
	recreating map[string]bool
	ctr        uint64
	tick       int64
}

func (w *world) id() string {
	w.ctr++
	return uuid.NewSHA1(uuid.NameSpaceOID, []byte("conv-"+strconv.FormatUint(w.ctr, 10))).String()
}

// now ticks by a non-round step so a missing microsecond truncation shows up as
// a client/database difference.
func (w *world) now() time.Time {
	w.tick++
	return time.Date(2026, 11, 12, 8, 0, 0, 0, time.UTC).Add(time.Duration(w.tick) * (time.Millisecond + 1234))
}

// stats are aggregated over all checks of a run and reset at its start.
var stats struct {
	acked, rejected                      map[string]int
	maxDepthLists, maxDepthTasks, checks int
	lostResponses, lostRequests          int
	dedupeHits, conflicts                int
	checkHits                            map[string]int // events -> number of checks that saw them
}

func resetStats() {
	stats.acked, stats.rejected, stats.checkHits = map[string]int{}, map[string]int{}, map[string]int{}
	stats.maxDepthLists, stats.maxDepthTasks, stats.checks = 0, 0, 0
	stats.lostResponses, stats.lostRequests, stats.dedupeHits, stats.conflicts = 0, 0, 0, 0
}

// truncateStmt returns a TRUNCATE statement covering every user table in public (all tables except
// goose_db_version), so each rapid check starts on a clean database without recreating it 100 times.
func truncateStmt(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()
	rows, err := pool.Query(context.Background(),
		`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'goose_db_version' ORDER BY tablename`)
	if err != nil {
		t.Fatalf("list tables: %v", err)
	}
	defer rows.Close()
	var tables []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatalf("scan table: %v", err)
		}
		tables = append(tables, pgx.Identifier{name}.Sanitize())
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("tables err: %v", err)
	}
	if len(tables) == 0 {
		t.Fatal("no tables to truncate")
	}
	return "TRUNCATE " + strings.Join(tables, ", ") + " RESTART IDENTITY CASCADE"
}

func newWorld(rt *rapid.T, pool *pgxpool.Pool, nClients int) *world {
	ctx := context.Background()
	// The engine draws the workspace and Inbox ids from uuid.New; pin them so
	// a shrunk run replays identically (generators sort ids).
	uuid.SetRand(mrand.New(mrand.NewSource(1)))
	w := &world{ctx: ctx, pool: pool, seen: map[string]*pb.MutationResult{}, touch: map[string]string{}, counted: map[string]bool{}, hits: map[string]bool{}, recreating: map[string]bool{}}
	w.eng = engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: 1 << 40}), noPub{}, w.now)
	w.user = uuid.New()
	if _, err := q.New(pool).CreateUser(ctx, q.CreateUserParams{ID: pgtype.UUID{Bytes: w.user, Valid: true}, Email: w.user.String() + "@example.com"}); err != nil {
		rt.Fatalf("create user: %v", err)
	}
	ws, err := w.eng.CreatePersonalWorkspace(ctx, w.user)
	if err != nil {
		rt.Fatalf("create workspace: %v", err)
	}
	w.ws = ws
	for i := 0; i < nClients; i++ {
		c := newSimClient("c"+strconv.Itoa(i), ws)
		if err := c.bootstrap(ctx, w.eng); err != nil {
			rt.Fatalf("bootstrap: %v", err)
		}
		w.clients = append(w.clients, c)
	}
	return w
}

// enqueue puts a mutation in the client's outbox and counts cross-client edits
// of the same field of the same entity (conflicts the server must resolve).
func (w *world) enqueue(c *simClient, m *pb.Mutation) {
	if m.Op == pb.Op_OP_UPDATE {
		for _, p := range m.GetMask().GetPaths() {
			k := m.Id + "/" + p
			if prev, ok := w.touch[k]; ok && prev != c.name {
				stats.conflicts++
			}
			w.touch[k] = c.name
		}
	}
	c.mutate(m)
}

// ---- generators -------------------------------------------------------------

const keyAlphabet = "123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

func sortKey(rt *rapid.T) string {
	body := rapid.StringOfN(rapid.SampledFrom([]rune("0123456789abcxyzAZ")), 0, 3, -1).Draw(rt, "key")
	last := rapid.SampledFrom([]rune(keyAlphabet)).Draw(rt, "keylast")
	return body + string(last)
}

func pick(rt *rapid.T, label string, ids []string) string {
	return rapid.SampledFrom(ids).Draw(rt, label)
}

// pickRecent biases towards the most recently created ids to build deep chains.
func pickRecent(rt *rapid.T, label string, ids, recent []string) string {
	var rec []string
	have := map[string]bool{}
	for _, id := range ids {
		have[id] = true
	}
	for i := len(recent) - 1; i >= 0 && len(rec) < 3; i-- {
		if have[recent[i]] {
			rec = append(rec, recent[i])
		}
	}
	if len(rec) > 0 && rapid.IntRange(0, 99).Draw(rt, label+"_bias") < 88 {
		return pick(rt, label, rec)
	}
	return pick(rt, label, ids)
}

type schedule struct {
	kind               pb.ScheduleKind
	startDate, endDate string
	startAt, endAt     *timestamppb.Timestamp
	tz                 string
}

func drawSchedule(rt *rapid.T) schedule {
	switch rapid.IntRange(0, 2).Draw(rt, "sched") {
	case 1:
		start := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC).AddDate(0, 0, rapid.IntRange(0, 60).Draw(rt, "sd"))
		end := start.AddDate(0, 0, rapid.IntRange(0, 5).Draw(rt, "ed"))
		return schedule{kind: pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, startDate: start.Format(time.DateOnly), endDate: end.Format(time.DateOnly)}
	case 2:
		start := time.Date(2026, 12, 1, 6, 0, 0, 0, time.UTC).Add(time.Duration(rapid.IntRange(0, 5000).Draw(rt, "sa")) * time.Minute)
		end := start.Add(time.Duration(rapid.IntRange(1, 600).Draw(rt, "ea")) * time.Minute)
		tz := rapid.SampledFrom([]string{"UTC", "Europe/Berlin", "America/New_York"}).Draw(rt, "tz")
		return schedule{kind: pb.ScheduleKind_SCHEDULE_KIND_TIMED, startAt: timestamppb.New(start), endAt: timestamppb.New(end), tz: tz}
	}
	return schedule{kind: pb.ScheduleKind_SCHEDULE_KIND_NONE}
}

var scheduleMask = []string{"schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"}

func (s schedule) apply(t *pb.Task) {
	t.ScheduleKind, t.StartDate, t.EndDate, t.StartAt, t.EndAt, t.Tz = s.kind, s.startDate, s.endDate, s.startAt, s.endAt, s.tz
}

func drawName(rt *rapid.T) string { return rapid.StringMatching(`[a-z]{1,8}`).Draw(rt, "name") }
func drawColor(rt *rapid.T) string {
	return rapid.SampledFrom([]string{"", "blue", "amber", "neutral"}).Draw(rt, "color")
}
func drawEmoji(rt *rapid.T) string {
	return rapid.SampledFrom([]string{"", "x", "\U0001F680"}).Draw(rt, "emoji")
}

func (w *world) newMut(kind pb.EntityKind, id string, op pb.Op) *pb.Mutation {
	return &pb.Mutation{ClientMutId: w.id(), Entity: kind, Id: id, Op: op}
}

func withList(m *pb.Mutation, l *pb.List, paths ...string) *pb.Mutation {
	m.Patch, m.Mask = &pb.Mutation_List{List: l}, mask(paths...)
	return m
}

func withTask(m *pb.Mutation, t *pb.Task, paths ...string) *pb.Mutation {
	m.Patch, m.Mask = &pb.Mutation_Task{Task: t}, mask(paths...)
	return m
}

// ---- steps ------------------------------------------------------------------

// createList draws a list CREATE; a non-empty id re-creates a purged entity.
func (w *world) createList(rt *rapid.T, c *simClient, lists []string, id string) string {
	if id == "" {
		id = w.id()
	}
	l := &pb.List{Name: drawName(rt), Color: drawColor(rt), Emoji: drawEmoji(rt), SortKey: sortKey(rt), Kind: pb.ListKind_LIST_KIND_CUSTOM}
	paths := []string{"name", "color", "emoji", "sort_key", "kind"}
	if len(lists) > 0 && rapid.IntRange(0, 99).Draw(rt, "lparent") < 93 {
		l.ParentId = pickRecent(rt, "parent", lists, c.recentL)
		paths = append(paths, "parent_id")
	}
	w.enqueue(c, withList(w.newMut(pb.EntityKind_ENTITY_KIND_LIST, id, pb.Op_OP_CREATE), l, paths...))
	c.created[id] = true
	c.recentL = append(c.recentL, id)
	return id
}

// makeChain enqueues n nested CREATEs (lists, or tasks in one list) under
// parent and returns the outermost and the deepest id.
func (w *world) makeChain(rt *rapid.T, c *simClient, tasks bool, n int, parent, list string) (root, tip string) {
	for i := 0; i < n; i++ {
		id := w.id()
		if i == 0 {
			root = id
		}
		if tasks {
			t := &pb.Task{ListId: list, ParentTaskId: parent, Title: "c", SortKey: sortKey(rt), Status: pb.TaskStatus_TASK_STATUS_TODO, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}
			w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_CREATE), t, "list_id", "parent_task_id", "title", "status", "sort_key", "schedule_kind"))
			c.recentT = append(c.recentT, id)
		} else {
			l := &pb.List{ParentId: parent, Name: "c", SortKey: sortKey(rt), Kind: pb.ListKind_LIST_KIND_CUSTOM}
			w.enqueue(c, withList(w.newMut(pb.EntityKind_ENTITY_KIND_LIST, id, pb.Op_OP_CREATE), l, "parent_id", "name", "sort_key", "kind"))
			c.recentL = append(c.recentL, id)
		}
		c.created[id] = true
		parent = id
	}
	kind := pb.EntityKind_ENTITY_KIND_LIST
	if tasks {
		kind = pb.EntityKind_ENTITY_KIND_TASK
	}
	c.chains = append(c.chains, chain{kind, root, parent})
	return root, parent
}

// chain creates a burst of nested lists (or tasks in one list) like an import,
// to reach the depth limit within a short run.
func (w *world) chain(rt *rapid.T, c *simClient, lists []string, tasksToo bool) {
	n := rapid.IntRange(3, 12).Draw(rt, "chainlen")
	if tasksToo {
		if len(lists) == 0 {
			return
		}
		w.makeChain(rt, c, true, n, "", pick(rt, "chainlist", lists))
		return
	}
	parent := ""
	if len(lists) > 0 && rapid.Bool().Draw(rt, "chainparent") {
		parent = pickRecent(rt, "chainp", lists, c.recentL)
	}
	w.makeChain(rt, c, false, n, parent, "")
}

// deepScenario builds two tall chains and moves the first under the tip of the
// second in one outbox: whenever the creates are accepted, the move's subtree
// height plus the target depth exceeds the limit, so the server must count the
// whole subtree.
func (w *world) deepScenario(rt *rapid.T, c *simClient, lists []string, tasks bool) {
	a, b := rapid.IntRange(6, 9).Draw(rt, "heightA"), rapid.IntRange(6, 9).Draw(rt, "depthB")
	if !tasks {
		rootA, _ := w.makeChain(rt, c, false, a, "", "")
		_, tipB := w.makeChain(rt, c, false, b, "", "")
		w.enqueue(c, withList(w.newMut(pb.EntityKind_ENTITY_KIND_LIST, rootA, pb.Op_OP_UPDATE), &pb.List{ParentId: tipB}, "parent_id"))
		return
	}
	if len(lists) == 0 {
		return
	}
	list := pick(rt, "scenlist", lists)
	rootA, _ := w.makeChain(rt, c, true, a, "", list)
	_, tipB := w.makeChain(rt, c, true, b, "", list)
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, rootA, pb.Op_OP_UPDATE), &pb.Task{ParentTaskId: tipB, ListId: list}, "list_id", "parent_task_id"))
}

// deepMove moves the root of a chain this client built under the tip of another
// chain, so the moved subtree is tall and the target deep: the depth limit must
// count the whole subtree, not just the moved node.
func (w *world) deepMove(rt *rapid.T, c *simClient, rows map[string]proto.Message, lists, tasks []string) {
	live := map[string]bool{}
	for _, id := range lists {
		live[id] = true
	}
	for _, id := range tasks {
		live[id] = true
	}
	wantKind := pb.EntityKind_ENTITY_KIND_LIST
	if rapid.Bool().Draw(rt, "movetasks") {
		wantKind = pb.EntityKind_ENTITY_KIND_TASK
	}
	var cs []chain
	for _, ch := range c.chains {
		if live[ch.root] && wantKind == ch.kind {
			cs = append(cs, ch)
		}
	}
	if len(cs) == 0 {
		return
	}
	src := cs[rapid.IntRange(0, len(cs)-1).Draw(rt, "srcchain")]
	// The target is one of the deepest live nodes of the same kind.
	depth := func(id string) int {
		d := 0
		for ; d < 40; d++ {
			var next string
			switch r := rows[id].(type) {
			case *pb.List:
				next = r.ParentId
			case *pb.Task:
				next = r.ParentTaskId
			}
			if next == "" {
				break
			}
			id = next
		}
		return d
	}
	pool := lists
	if src.kind == pb.EntityKind_ENTITY_KIND_TASK {
		pool = tasks
	}
	under := func(id string) bool { // id is src.root or inside its subtree
		for i := 0; i < 40 && id != ""; i++ {
			if id == src.root {
				return true
			}
			switch r := rows[id].(type) {
			case *pb.List:
				id = r.ParentId
			case *pb.Task:
				id = r.ParentTaskId
			default:
				return false
			}
		}
		return false
	}
	var dsts []string
	for _, id := range pool {
		if !under(id) {
			dsts = append(dsts, id)
		}
	}
	if len(dsts) == 0 {
		return
	}
	sort.SliceStable(dsts, func(i, j int) bool { return depth(dsts[i]) > depth(dsts[j]) })
	dst := chain{tip: dsts[rapid.IntRange(0, min(2, len(dsts)-1)).Draw(rt, "dstdeep")]}
	if src.kind == pb.EntityKind_ENTITY_KIND_LIST {
		w.enqueue(c, withList(w.newMut(src.kind, src.root, pb.Op_OP_UPDATE), &pb.List{ParentId: dst.tip}, "parent_id"))
		return
	}
	t := &pb.Task{ParentTaskId: dst.tip, ListId: rows[dst.tip].(*pb.Task).ListId}
	w.enqueue(c, withTask(w.newMut(src.kind, src.root, pb.Op_OP_UPDATE), t, "list_id", "parent_task_id"))
}

func (w *world) createTask(rt *rapid.T, c *simClient, rows map[string]proto.Message, lists, tasks []string, id string) string {
	if len(lists) == 0 {
		return ""
	}
	if id == "" {
		id = w.id()
	}
	t := &pb.Task{
		Title: rapid.StringMatching(`[a-z ]{1,12}`).Draw(rt, "title"), SortKey: sortKey(rt),
		Status:   rapid.SampledFrom(taskStatuses).Draw(rt, "status"),
		Priority: uint32(rapid.IntRange(0, 3).Draw(rt, "prio")),
	}
	paths := []string{"list_id", "title", "status", "priority", "sort_key"}
	if rapid.Bool().Draw(rt, "desc") {
		t.DescriptionMd = rapid.StringMatching(`[a-z ]{0,20}`).Draw(rt, "descv")
		paths = append(paths, "description_md")
	}
	t.ListId = pick(rt, "list", lists)
	if len(tasks) > 0 && rapid.IntRange(0, 99).Draw(rt, "tparent") < 65 {
		t.ParentTaskId = pickRecent(rt, "tpar", tasks, c.recentT)
		paths = append(paths, "parent_task_id")
		if rapid.IntRange(0, 99).Draw(rt, "samelist") < 85 {
			t.ListId = rows[t.ParentTaskId].(*pb.Task).ListId
		}
	}
	s := drawSchedule(rt)
	s.apply(t)
	paths = append(paths, scheduleMask...)
	if rapid.IntRange(0, 99).Draw(rt, "tcover") < 25 {
		t.Cover = drawCover(rt)
		paths = append(paths, "cover")
	}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_CREATE), t, paths...))
	c.created[id] = true
	c.recentT = append(c.recentT, id)
	return id
}

// update draws an UPDATE of a list or task; moveOnly restricts it to the
// parent/list reference fields.
func (w *world) update(rt *rapid.T, c *simClient, rows map[string]proto.Message, lists, tasks []string, moveOnly bool) {
	useList := len(tasks) == 0 || (len(lists) > 0 && rapid.Bool().Draw(rt, "uselist"))
	if useList {
		if len(lists) == 0 {
			return
		}
		targets := notInbox(rt, rows, lists)
		if len(targets) == 0 {
			return
		}
		id := pick(rt, "ulist", targets)
		l := &pb.List{}
		var paths []string
		if !moveOnly && rapid.Bool().Draw(rt, "lt") {
			l.Name, l.Color, l.Emoji = drawName(rt), drawColor(rt), drawEmoji(rt)
			paths = append(paths, "name", "color", "emoji")
		}
		if !moveOnly && rapid.Bool().Draw(rt, "lk") {
			l.SortKey = sortKey(rt)
			paths = append(paths, "sort_key")
		}
		if moveOnly || rapid.Bool().Draw(rt, "lm") || len(paths) == 0 {
			if rapid.IntRange(0, 99).Draw(rt, "toroot") >= 20 {
				l.ParentId = pickRecent(rt, "newparent", lists, c.recentL)
			}
			paths = append(paths, "parent_id")
		}
		w.enqueue(c, withList(w.newMut(pb.EntityKind_ENTITY_KIND_LIST, id, pb.Op_OP_UPDATE), l, paths...))
		return
	}
	id := pick(rt, "utask", tasks)
	t := &pb.Task{}
	var paths []string
	if !moveOnly {
		if rapid.Bool().Draw(rt, "tt") {
			t.Title, t.DescriptionMd = rapid.StringMatching(`[a-z ]{1,12}`).Draw(rt, "title"), rapid.StringMatching(`[a-z ]{0,20}`).Draw(rt, "descv")
			paths = append(paths, "title", "description_md")
		}
		if rapid.Bool().Draw(rt, "tp") {
			t.Priority = uint32(rapid.IntRange(0, 3).Draw(rt, "prio"))
			t.Status = rapid.SampledFrom(taskStatuses).Draw(rt, "status")
			paths = append(paths, "priority", "status")
		}
		if rapid.Bool().Draw(rt, "tk") {
			t.SortKey = sortKey(rt)
			paths = append(paths, "sort_key")
		}
		if rapid.Bool().Draw(rt, "th") { // the header order (spec 2026-11-18): a plain LWW field
			t.HeaderSortKey = sortKey(rt)
			paths = append(paths, "header_sort_key")
		}
		if rapid.Bool().Draw(rt, "ts") {
			drawSchedule(rt).apply(t)
			paths = append(paths, scheduleMask...)
		}
		if rapid.IntRange(0, 99).Draw(rt, "tc") < 30 { // set; a covered task (in this view) is cleared half the time, else replaced
			t.Cover = coverPatch(rt, rows[id].(*pb.Task).Cover)
			paths = append(paths, "cover")
		}
	}
	if moveOnly || rapid.Bool().Draw(rt, "tm") || len(paths) == 0 {
		switch rapid.IntRange(0, 2).Draw(rt, "movekind") {
		case 0: // to another list, out of any parent
			if len(lists) > 0 {
				t.ListId = pick(rt, "newlist", lists)
				paths = append(paths, "list_id", "parent_task_id")
			}
		case 1: // under a parent (a repeating task too, ADR 0068)
			if len(tasks) > 0 {
				t.ParentTaskId = pickRecent(rt, "newtpar", tasks, c.recentT)
				t.ListId = rows[t.ParentTaskId].(*pb.Task).ListId
				paths = append(paths, "list_id", "parent_task_id")
			}
		default: // list only (children follow; a subtask is normalized back)
			if len(lists) > 0 {
				t.ListId = pick(rt, "newlist2", lists)
				paths = append(paths, "list_id")
			}
		}
	}
	if len(paths) == 0 {
		return
	}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), t, paths...))
}

// notInbox drops the Inbox from list targets of UPDATE/DELETE (the server
// rejects those) except for a small share, which keeps INBOX_IMMUTABLE covered.
func notInbox(rt *rapid.T, rows map[string]proto.Message, lists []string) []string {
	if rapid.IntRange(0, 99).Draw(rt, "inboxtarget") < 4 {
		return lists
	}
	var out []string
	for _, id := range lists {
		if rows[id].(*pb.List).Kind != pb.ListKind_LIST_KIND_INBOX {
			out = append(out, id)
		}
	}
	return out
}

func allIDs(rows map[string]proto.Message) []string {
	ids := make([]string, 0, len(rows))
	for id := range rows {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}

func kindOf(m proto.Message) pb.EntityKind {
	switch m.(type) {
	case *pb.List:
		return pb.EntityKind_ENTITY_KIND_LIST
	case *pb.Tag:
		return pb.EntityKind_ENTITY_KIND_TAG
	case *pb.TaskTag:
		return pb.EntityKind_ENTITY_KIND_TASK_TAG
	case *pb.Goal:
		return pb.EntityKind_ENTITY_KIND_GOAL
	case *pb.GoalCheckin:
		return pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN
	case *pb.LifeRecord:
		return kindLife
	}
	return pb.EntityKind_ENTITY_KIND_TASK
}

func (w *world) del(rt *rapid.T, c *simClient, rows map[string]proto.Message, lists, tasks []string) {
	ids := append(append([]string(nil), notInbox(rt, rows, lists)...), tasks...)
	if len(ids) == 0 || rapid.IntRange(0, 99).Draw(rt, "anytarget") < 5 {
		ids = nil
		for _, id := range allIDs(rows) {
			// A link is never trashed, and a check-in only with its goal: their DELETE is INVALID.
			if _, checkin := rows[id].(*pb.GoalCheckin); trashable(rows[id]) && !checkin {
				ids = append(ids, id)
			}
		}
	}
	if len(ids) == 0 {
		return
	}
	id := pick(rt, "deltarget", ids)
	m := w.newMut(kindOf(rows[id]), id, pb.Op_OP_DELETE)
	m.TrashBatchId = w.id()
	w.enqueue(c, m)
}

// restore picks a trash batch the client can see, a tag's (tags) or a list's
// or task's (keeping their share of restores), and restores it by naming the
// batch root.
func (w *world) restore(rt *rapid.T, c *simClient, rows map[string]proto.Message, tags bool) {
	id, b := batchRoot(rt, rows, tags, "batch", "restoretarget")
	if id == "" {
		return
	}
	m := w.newMut(kindOf(rows[id]), id, pb.Op_OP_RESTORE)
	m.TrashBatchId = b
	w.enqueue(c, m)
}

// purgeBatch picks a trash batch the client can see as restore does and purges
// it whole by naming its root with the batch (Delete forever, ADR 0016).
func (w *world) purgeBatch(rt *rapid.T, c *simClient, rows map[string]proto.Message, tags bool) {
	id, b := batchRoot(rt, rows, tags, "pbatch", "pbatchtarget")
	if id == "" {
		return
	}
	m := w.newMut(kindOf(rows[id]), id, pb.Op_OP_PURGE)
	m.TrashBatchId = b
	w.enqueue(c, m)
}

// trashScenario is one trash session in one outbox (ADR 0016): a new list with
// a task and its subtask, both tagged with a new tag, then one of: the subtask
// trashed, then the list, and the list's batch purged (an older batch nested in
// it, links); the tag trashed and its batch purged; the subtask's batch purged,
// then the list's; the list trashed and its batch restored (undo of a list's
// delete). The single ops reach these too, but rarely within a short run: a
// random restore lands on a list's batch in about 1 check in 30, so a run of 100
// missed the RESTORE LIST floor about once in ten (CI on main, 2026-12-09).
func (w *world) trashScenario(rt *rapid.T, c *simClient, lists []string) {
	l := w.createList(rt, c, lists, "")
	task, sub := w.makeChain(rt, c, true, 2, "", l)
	tag := w.createTag(rt, c, "")
	w.addLink(c, sub, tag)
	w.addLink(c, task, tag)
	del := func(kind pb.EntityKind, id string) string {
		m := w.newMut(kind, id, pb.Op_OP_DELETE)
		m.TrashBatchId = w.id()
		w.enqueue(c, m)
		return m.TrashBatchId
	}
	purge := func(kind pb.EntityKind, id, batch string) {
		m := w.newMut(kind, id, pb.Op_OP_PURGE)
		m.TrashBatchId = batch
		w.enqueue(c, m)
	}
	restore := func(kind pb.EntityKind, id, batch string) {
		m := w.newMut(kind, id, pb.Op_OP_RESTORE)
		m.TrashBatchId = batch
		w.enqueue(c, m)
	}
	switch rapid.IntRange(0, 3).Draw(rt, "trashscenario") {
	case 0:
		del(pb.EntityKind_ENTITY_KIND_TASK, sub)
		purge(pb.EntityKind_ENTITY_KIND_LIST, l, del(pb.EntityKind_ENTITY_KIND_LIST, l))
	case 1:
		purge(pb.EntityKind_ENTITY_KIND_TAG, tag, del(pb.EntityKind_ENTITY_KIND_TAG, tag))
	case 2:
		restore(pb.EntityKind_ENTITY_KIND_LIST, l, del(pb.EntityKind_ENTITY_KIND_LIST, l))
	default:
		purge(pb.EntityKind_ENTITY_KIND_TASK, sub, del(pb.EntityKind_ENTITY_KIND_TASK, sub))
		purge(pb.EntityKind_ENTITY_KIND_LIST, l, del(pb.EntityKind_ENTITY_KIND_LIST, l))
	}
}

// batchRoot draws a trash batch the client can see, of tags or of lists and
// tasks, and returns the root that names it ("" when there is none).
func batchRoot(rt *rapid.T, rows map[string]proto.Message, tags bool, batchLabel, targetLabel string) (id, batch string) {
	batches := map[string][]string{}
	for _, id := range allIDs(rows) {
		if _, tag := rows[id].(*pb.Tag); tag != tags || isGoalRow(rows[id]) {
			continue
		}
		if b := str(rows[id], "trash_batch_id"); b != "" {
			batches[b] = append(batches[b], id)
		}
	}
	if len(batches) == 0 {
		return "", ""
	}
	keys := make([]string, 0, len(batches))
	for b := range batches {
		keys = append(keys, b)
	}
	sort.Strings(keys)
	b := pick(rt, batchLabel, keys)
	members := batches[b]
	// A root is a member whose parent/list are KNOWN and outside the batch.
	// Partial knowledge (an unknown parent) is skipped: the server would see a
	// different root and answer INVALID, and the generator emits valid shapes.
	outside := func(id string) bool { p, ok := rows[id]; return ok && str(p, "trash_batch_id") != b }
	var roots []string
	for _, id := range members {
		switch r := rows[id].(type) {
		case *pb.List:
			if r.ParentId == "" || outside(r.ParentId) {
				roots = append(roots, id)
			}
		case *pb.Task:
			if outside(r.ListId) && (r.ParentTaskId == "" || outside(r.ParentTaskId)) {
				roots = append(roots, id)
			}
		case *pb.Tag: // a tag is always a root
			roots = append(roots, id)
		}
	}
	if len(roots) == 0 {
		return "", ""
	}
	return pick(rt, targetLabel, roots), b
}

// scenarioRecreate is the undo/redo of a create: CREATE, PURGE and CREATE again
// with the same id in one outbox (spec §3.3: an id is reusable after PURGE).
func (w *world) scenarioRecreate(rt *rapid.T, c *simClient, rows map[string]proto.Message, lists, tasks []string) {
	if rapid.Bool().Draw(rt, "recreatetask") {
		id := w.createTask(rt, c, rows, lists, tasks, "")
		if id == "" {
			return
		}
		w.enqueue(c, w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_PURGE))
		w.recreating[id] = true
		w.createTask(rt, c, rows, lists, tasks, id)
		return
	}
	id := w.createList(rt, c, lists, "")
	w.enqueue(c, w.newMut(pb.EntityKind_ENTITY_KIND_LIST, id, pb.Op_OP_PURGE))
	w.recreating[id] = true
	w.createList(rt, c, lists, id)
}

// recreate CREATEs again an id whose PURGE was acknowledged (spec §3.3: an id
// is reusable only after PURGE).
func (w *world) recreate(rt *rapid.T, c *simClient, rows map[string]proto.Message, lists, tasks []string) {
	var ids []string
	for id, kind := range c.purged {
		if kind == pb.EntityKind_ENTITY_KIND_GOAL || kind == pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN || kind == kindLife {
			continue // the goal and the life families draw fresh ids
		}
		if _, inUse := rows[id]; !inUse { // not re-created by a pending CREATE
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return
	}
	sort.Strings(ids)
	id := pick(rt, "recreate", ids)
	kind := c.purged[id]
	delete(c.purged, id)
	w.recreating[id] = true
	switch kind {
	case pb.EntityKind_ENTITY_KIND_LIST:
		w.createList(rt, c, lists, id)
	case pb.EntityKind_ENTITY_KIND_TAG:
		w.createTag(rt, c, id)
	default:
		w.createTask(rt, c, rows, lists, tasks, id)
	}
}

func (w *world) purge(rt *rapid.T, c *simClient, rows map[string]proto.Message) {
	var ids []string
	for _, id := range allIDs(rows) {
		if c.created[id] {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return
	}
	// Prefer leaves: an entity with children is rejected HAS_CHILDREN.
	hasChild := map[string]bool{}
	for _, r := range rows {
		switch x := r.(type) {
		case *pb.List:
			hasChild[x.ParentId] = true
		case *pb.Task:
			hasChild[x.ParentTaskId] = true
			hasChild[x.ListId] = true
		}
	}
	var leaves []string
	for _, id := range ids {
		if !hasChild[id] {
			leaves = append(leaves, id)
		}
	}
	if len(leaves) > 0 && rapid.IntRange(0, 99).Draw(rt, "leafbias") < 80 {
		ids = leaves
	}
	id := pick(rt, "purgetarget", ids)
	w.enqueue(c, w.newMut(kindOf(rows[id]), id, pb.Op_OP_PURGE))
}

// doFlush pushes one batch of c's outbox, checks the effect of every acked
// mutation and records statistics. lose is as in simClient.flush.
func (w *world) doFlush(rt *rapid.T, c *simClient, lose int) {
	before := len(c.pending)
	pre := w.scalar(rt, "head", `SELECT last_sync_id FROM workspace WHERE id = $1`, pgtype.UUID{Bytes: w.ws, Valid: true})
	r, err := c.flush(w.ctx, w.eng, w.user, lose, w.seen)
	if err != nil {
		rt.Fatalf("%s flush: %v", c.name, err)
	}
	switch {
	case lose == 2 && before > 0 && c.online:
		stats.lostRequests++
	case lose == 1 && r.applied:
		stats.lostResponses++
	}
	stats.dedupeHits += r.dups
	if !r.applied {
		return
	}
	// heads[i] is the change-log head mutation i was applied on: the push's start, then each earlier ack.
	heads, head := make([]int64, len(r.res)), int64(pre)
	for i, res := range r.res {
		heads[i] = head
		if a := res.GetAck(); a != nil {
			head = max(head, int64(a.GetSyncId()))
		}
	}
	for i, res := range r.res {
		m := r.sent[i]
		if w.counted[m.ClientMutId] {
			continue // a resend: the mutation was already counted
		}
		w.counted[m.ClientMutId] = true
		key := m.Op.String() + "/" + m.Entity.String()
		if rj := res.GetReject(); rj != nil {
			code := rj.Code.String()
			switch {
			case rj.Code == pb.RejectCode_REJECT_CODE_INVALID && w.attachmentOwnerRace(rt, m, rj):
				code += " (attachment owner race)"
				w.hits[hitAttOwnerRace] = true
			case rj.Code == pb.RejectCode_REJECT_CODE_INVALID && w.goalGoneRace(rt, m, heads[i]):
				code += " (goal trashed or purged meanwhile)"
				w.hits[hitGoalGoneRace] = true
			case rj.Code == pb.RejectCode_REJECT_CODE_INVALID:
				rt.Fatalf("the generator emitted an invalid shape: %s %s %s: %s", m.Op, m.Entity, m.Id, rj.Message)
			}
			stats.rejected[key+"/"+code]++
			w.hits["rejected "+key+"/"+code] = true
		} else {
			stats.acked[key]++
			w.hits["acked "+key] = true
			if m.Op == pb.Op_OP_CREATE && w.recreating[m.Id] {
				w.hits["acked re-CREATE after PURGE"] = true
			}
		}
	}
	w.verifyEffects(rt, r.sent, r.res)
}

func (w *world) flush(rt *rapid.T, c *simClient) {
	lose := 0
	switch d := rapid.IntRange(0, 99).Draw(rt, "lose"); {
	case d < 10:
		lose = 1
	case d < 15:
		lose = 2
	}
	w.doFlush(rt, c, lose)
}

func (w *world) pull(rt *rapid.T, c *simClient, limit int) bool {
	more, err := c.pull(w.ctx, w.eng, limit)
	if err != nil {
		rt.Fatalf("%s pull: %v", c.name, err)
	}
	return more
}

// ---- the property -----------------------------------------------------------

func TestConvergence(t *testing.T) {
	resetStats()
	start := time.Now()
	defer uuid.SetRand(nil)
	pool := dbtest.Pool(t)
	wipe := truncateStmt(t, pool)
	property := func(rt *rapid.T) {
		stats.checks++
		nClients := rapid.IntRange(3, 6).Draw(rt, "clients")
		nSteps := rapid.IntRange(20, 120).Draw(rt, "steps")
		if _, err := pool.Exec(context.Background(), wipe); err != nil {
			rt.Fatalf("truncate check database: %v", err)
		}
		w := newWorld(rt, pool, nClients)
		defer func() {
			for k := range w.hits {
				stats.checkHits[k]++
			}
		}()

		ops := []string{
			"createList", "createList", "createTask", "createTask", "createTask", "createTask", "createTask",
			"update", "update", "update", "update", "move", "move", "delete", "delete", "delete",
			"restore", "restore", "restore", "purgeBatch", "purgeBatch", "trashScenario", "scenarioRecreate", "scenarioRecreate", "purge", "purge", "purge", "recreate", "recreate", "recreate", "chainList", "chainTask",
			"scenarioList", "scenarioList", "scenarioTask", "scenarioTask", "scenarioTask", "deepMove", "deepMove", "offline", "online", "online",
			"flush", "flush", "flush", "flush", "pull", "pull", "pull", "pull", "reset",
		}
		// Tag ops are a family of their own, drawn every fifth step: rapid
		// favours the first entries of a list (and small values of a draw), so
		// appended to ops they would hardly ever be drawn, and a drawn share
		// would starve the list/task ops.
		tagOps := []string{
			"tagScenario", "linkReadd", "linkRemove", "linkAdd", "updateTag", "createTag", "purgeTagged", "deleteTag",
			"restoreTag", "linkAdd", "tagScenario", "purgeTag", "linkAdd", "createTag", "purgeTagBatch",
		}
		// The repeat family (M5b) has its own beat too.
		repeatOps := []string{"setRepeat", "repeatScenario", "skipRepeat", "setRepeat", "advanceRepeat", "repeatRace", "repeatPartialRace"}
		// So has the reminders family (M5c).
		reminderOps := []string{"setReminders", "remindersKindSwitch", "setReminders", "clearDate"}
		// And the cover family (ADR 0020).
		coverOps := []string{"setCover", "coverScenario", "setCover", "coverRace", "listCoverRace"}
		// And the attachment family (ADR 0022).
		attOps := []string{"attachFile", "attachRefs", "attachScenario", "attachScenario", "attachPurge", "attachReady"}
		for i := 0; i < nSteps; i++ {
			c := w.clients[rapid.IntRange(0, nClients-1).Draw(rt, "client")]
			var op string
			switch {
			case i%5 == 4:
				op = rapid.SampledFrom(tagOps).Draw(rt, "tagop")
			case i%11 == 6: // the settings family (one UPDATE shape), likewise drawn on its own beat
				op = "updateSettings"
			case i%13 == 8:
				op = rapid.SampledFrom(reminderOps).Draw(rt, "reminderop")
			case i%7 == 3:
				op = rapid.SampledFrom(repeatOps).Draw(rt, "repeatop")
			case i%17 == 12: // its own beat, clear of the reminders' i%13 == 8
				op = rapid.SampledFrom(coverOps).Draw(rt, "coverop")
			case i%11 == 1: // its own beat, clear of the settings' i%11 == 6
				op = rapid.SampledFrom(attOps).Draw(rt, "attop")
			case i%9 == 5: // the goal family (ADR 0069)
				op = "goal:" + rapid.SampledFrom(goalOps).Draw(rt, "goalop")
			case i%13 == 2: // the life records (ADR 0096)
				op = "life:" + rapid.SampledFrom(lifeOps).Draw(rt, "lifeop")
			default:
				op = rapid.SampledFrom(ops).Draw(rt, "op")
			}
			rows := c.visible()
			lists, tasks := liveIDs(rows)
			if g, ok := strings.CutPrefix(op, "goal:"); ok {
				w.goalStep(rt, c, rows, lists, tasks, g)
				continue
			}
			if l, ok := strings.CutPrefix(op, "life:"); ok {
				w.lifeStep(rt, c, rows, l)
				continue
			}
			switch op {
			case "chainList":
				w.chain(rt, c, lists, false)
			case "chainTask":
				w.chain(rt, c, lists, true)
			case "scenarioList":
				w.deepScenario(rt, c, lists, false)
			case "scenarioTask":
				w.deepScenario(rt, c, lists, true)
			case "deepMove":
				w.deepMove(rt, c, rows, lists, tasks)
			case "scenarioRecreate":
				w.scenarioRecreate(rt, c, rows, lists, tasks)
			case "recreate":
				w.recreate(rt, c, rows, lists, tasks)
			case "createList":
				w.createList(rt, c, lists, "")
			case "createTask":
				w.createTask(rt, c, rows, lists, tasks, "")
			case "update":
				w.update(rt, c, rows, lists, tasks, false)
			case "move":
				w.update(rt, c, rows, lists, tasks, true)
			case "delete":
				w.del(rt, c, rows, lists, tasks)
			case "restore":
				w.restore(rt, c, rows, false)
			case "createTag":
				w.createTag(rt, c, "")
			case "updateTag":
				w.updateTag(rt, c, rows)
			case "deleteTag":
				w.deleteTag(rt, c, rows)
			case "restoreTag":
				w.restore(rt, c, rows, true)
			case "trashScenario":
				w.trashScenario(rt, c, lists)
			case "purgeBatch":
				w.purgeBatch(rt, c, rows, false)
			case "purgeTagBatch":
				w.purgeBatch(rt, c, rows, true)
			case "purgeTag":
				w.purgeTag(rt, c, rows)
			case "linkAdd":
				w.linkAdd(rt, c, rows, tasks)
			case "linkReadd":
				w.linkReadd(rt, c, rows)
			case "linkRemove":
				w.linkRemove(rt, c, rows)
			case "purgeTagged":
				w.purgeTagged(rt, c, rows)
			case "tagScenario":
				w.tagScenario(rt, c, rows, tasks)
			case "purge":
				w.purge(rt, c, rows)
			case "updateSettings":
				w.updateSettings(rt, c, rows)
			case "setCover":
				w.setCover(rt, c, rows, tasks)
			case "coverScenario":
				w.coverScenario(rt, c, rows, lists, tasks)
			case "coverRace":
				w.coverRace(rt, c, lists)
			case "listCoverRace":
				w.listCoverRace(rt, c, lists)
			case "attachFile":
				w.attachFile(rt, c, rows, tasks)
			case "attachRefs":
				w.attachRefs(rt, c, rows, tasks)
			case "attachScenario":
				w.attachScenario(rt, c, rows, lists, tasks)
			case "attachPurge":
				w.attachPurge(rt, c, rows, tasks)
			case "attachReady":
				w.attachReady(rt)
			case "setRepeat":
				w.setRepeat(rt, c, rows, tasks)
			case "repeatScenario":
				w.repeatScenario(rt, c, lists)
			case "repeatRace":
				w.repeatRace(rt, c, lists)
			case "skipRepeat":
				w.skipRepeat(rt, c, rows, tasks)
			case "advanceRepeat":
				w.advanceRepeat(rt, c, rows, tasks)
			case "repeatPartialRace":
				w.repeatPartialRace(rt, c, lists)
			case "setReminders":
				w.setReminders(rt, c, rows, tasks)
			case "remindersKindSwitch":
				w.remindersKindSwitch(rt, c, rows, tasks)
			case "clearDate":
				w.clearDate(rt, c, rows, tasks)
			case "offline":
				c.online = false
			case "online":
				c.online = true
			case "flush":
				w.flush(rt, c)
			case "pull":
				limit := 1000
				if rapid.Bool().Draw(rt, "smallpage") {
					limit = rapid.IntRange(1, 40).Draw(rt, "limit")
				}
				w.pull(rt, c, limit)
			case "reset":
				if c.online {
					if err := c.bootstrap(w.ctx, w.eng); err != nil {
						rt.Fatalf("%s bootstrap: %v", c.name, err)
					}
				}
			}
		}

		// Quiescence: everyone online, outboxes drained, pulled to the head.
		for _, c := range w.clients {
			c.online = true
		}
		for round := 0; ; round++ {
			left := 0
			for _, c := range w.clients {
				if len(c.pending) > 0 {
					w.doFlush(rt, c, 0)
				}
				left += len(c.pending)
			}
			if left == 0 {
				break
			}
			if round > 100 {
				rt.Fatalf("outboxes did not drain")
			}
		}
		for _, c := range w.clients {
			for w.pull(rt, c, 1000) {
			}
		}

		w.assertInvariants(rt)
		w.assertAttachments(rt)
		w.assertConverged(rt)
	}
	rapid.Check(t, property)
	// A rare event a hundred random checks did not meet is looked for in the next hundreds: its absence says nothing of
	// the code. A check that fails still ends the run at once.
	for full := stats.checks >= 100; full && len(missing()) > 0 && stats.checks < 500; {
		rapid.Check(t, property)
	}
	t.Logf("%d checks in %s", stats.checks, time.Since(start).Round(time.Second))
	t.Logf("acked: %v", stats.acked)
	t.Logf("rejected: %v", stats.rejected)
	t.Logf("lost responses=%d lost requests=%d dedupe hits=%d cross-client field conflicts=%d", stats.lostResponses, stats.lostRequests, stats.dedupeHits, stats.conflicts)
	hk := make([]string, 0, len(stats.checkHits))
	for k := range stats.checkHits {
		hk = append(hk, k)
	}
	sort.Strings(hk)
	for _, k := range hk {
		t.Logf("per-check frequency: %-70s %4d/%d (%.1f%%)", k, stats.checkHits[k], stats.checks, 100*float64(stats.checkHits[k])/float64(stats.checks))
	}
	t.Logf("max live depth seen: lists=%d tasks=%d", stats.maxDepthLists, stats.maxDepthTasks)
	for k, n := range stats.rejected {
		if strings.HasSuffix(k, "/REJECT_CODE_INVALID") {
			t.Errorf("the generator emitted an invalid shape: %d x %s", n, k)
		}
	}
	if stats.checks < 100 {
		return // the floors only make sense for a full run
	}
	for _, m := range missing() {
		t.Errorf("coverage: %s", m)
	}
}

// missing names what the run has not reached: each kind of write, refusal and race the generator is there to make.
func missing() []string {
	var out []string
	miss := func(format string, args ...any) { out = append(out, fmt.Sprintf(format, args...)) }
	for _, op := range []string{"CREATE", "UPDATE", "DELETE", "RESTORE", "PURGE"} {
		for _, k := range []string{"LIST", "TASK", "TAG"} {
			if stats.acked["OP_"+op+"/ENTITY_KIND_"+k] == 0 {
				miss("no acked %s %s in the whole run", op, k)
			}
		}
	}
	for _, op := range []string{"CREATE", "PURGE"} { // a link is never updated, trashed or restored
		if stats.acked["OP_"+op+"/ENTITY_KIND_TASK_TAG"] == 0 {
			miss("no acked %s TASK_TAG in the whole run", op)
		}
	}
	for _, k := range []string{"OP_CREATE/ENTITY_KIND_GOAL", "OP_UPDATE/ENTITY_KIND_GOAL", "OP_DELETE/ENTITY_KIND_GOAL", "OP_RESTORE/ENTITY_KIND_GOAL",
		"OP_PURGE/ENTITY_KIND_GOAL", "OP_CREATE/ENTITY_KIND_GOAL_CHECKIN", "OP_UPDATE/ENTITY_KIND_GOAL_CHECKIN", "OP_PURGE/ENTITY_KIND_GOAL_CHECKIN"} {
		if stats.acked[k] == 0 { // a check-in is never trashed or restored on its own
			miss("no acked %s in the whole run", k)
		}
	}
	for _, op := range []string{"CREATE", "UPDATE", "PURGE"} { // a life record is never trashed
		if stats.acked["OP_"+op+"/ENTITY_KIND_LIFE_RECORD"] == 0 {
			miss("no acked %s LIFE_RECORD in the whole run", op)
		}
	}
	if stats.acked["OP_CREATE/ENTITY_KIND_ATTACHMENT"] == 0 { // a client only CREATEs an attachment
		miss("no acked CREATE ATTACHMENT in the whole run")
	}
	// user_settings is created by the server and never trashed: only UPDATE is generated.
	if stats.acked["OP_UPDATE/ENTITY_KIND_USER_SETTINGS"] == 0 {
		miss("no acked UPDATE USER_SETTINGS in the whole run")
	}
	for _, k := range []string{hitAttRefFirst, hitAttFlipOn, hitAttFlipOff, hitAttRehomed, hitAttPurged, hitAttPurgeFlip, hitAttReady,
		hitNoteToTodo, hitNoteCleared, hitCoverCreate, hitCoverSet, hitCoverReplace, hitCoverClear, hitCoverRace, hitCoverNone, hitListCover, hitRepeatSet, hitRepeatNormalized, hitRepeatNested, hitRepeatExdates, hitRepeatPartial, hitRemindersSet, hitRemindersNormalized, hitSettingsSameField, hitSettingsOtherField, hitIdempotentLink, hitIdempotentLater, hitCascade + "ENTITY_KIND_TASK", hitCascade + "ENTITY_KIND_TAG",
		hitRestoreLinks + "ENTITY_KIND_TASK", hitRestoreLinks + "ENTITY_KIND_TAG",
		hitBatchPurge + "ENTITY_KIND_LIST", hitBatchPurge + "ENTITY_KIND_TASK", hitBatchPurge + "ENTITY_KIND_TAG", hitBatchPurgeNested, hitBatchPurgeLinks,
		hitBatchPurge + "ENTITY_KIND_GOAL", hitGoalPurgeLinks, hitGoalPurgeIns, hitGoalSameDay, hitLifeSameKey} {
		if stats.checkHits[k] == 0 {
			miss("no %s in the whole run", k)
		}
	}
	for _, k := range []string{"OP_UPDATE/ENTITY_KIND_LIST", "OP_UPDATE/ENTITY_KIND_TASK", "OP_CREATE/ENTITY_KIND_LIST", "OP_CREATE/ENTITY_KIND_TASK"} {
		if stats.rejected[k+"/REJECT_CODE_DEPTH_EXCEEDED"] == 0 {
			miss("no DEPTH_EXCEEDED for %s", k)
		}
	}
	if stats.checkHits["acked re-CREATE after PURGE"] == 0 {
		miss("no acked re-CREATE after PURGE in the whole run")
	}
	for name, n := range map[string]int{"lost responses": stats.lostResponses, "dedupe hits": stats.dedupeHits, "field conflicts": stats.conflicts} {
		if n == 0 {
			miss("no %s in the whole run", name)
		}
	}
	return out
}

// ---- effect oracle ----------------------------------------------------------

type effect struct {
	syncID   int64
	kind     pb.EntityKind
	entityID string
	op       pb.Op
	row      proto.Message // nil for PURGE
}

// newRow returns an empty row message of kind.
func newRow(rt *rapid.T, kind pb.EntityKind) proto.Message {
	switch kind {
	case pb.EntityKind_ENTITY_KIND_LIST:
		return &pb.List{}
	case pb.EntityKind_ENTITY_KIND_TASK:
		return &pb.Task{}
	case pb.EntityKind_ENTITY_KIND_TAG:
		return &pb.Tag{}
	case pb.EntityKind_ENTITY_KIND_TASK_TAG:
		return &pb.TaskTag{}
	case pb.EntityKind_ENTITY_KIND_USER_SETTINGS:
		return &pb.UserSettings{}
	case pb.EntityKind_ENTITY_KIND_ATTACHMENT:
		return &pb.Attachment{}
	case pb.EntityKind_ENTITY_KIND_GOAL:
		return &pb.Goal{}
	case pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN:
		return &pb.GoalCheckin{}
	case kindLife:
		return &pb.LifeRecord{}
	}
	rt.Fatalf("change of unknown kind %d", kind)
	return nil
}

// changesOf returns the change-log rows written by one mutation.
func (w *world) changesOf(rt *rapid.T, cmid string) []effect {
	id, err := uuid.Parse(cmid)
	if err != nil {
		rt.Fatalf("client_mut_id %q: %v", cmid, err)
	}
	rows, err := w.pool.Query(w.ctx, `SELECT sync_id, entity, entity_id::text, op, row FROM changes
		WHERE workspace_id = $1 AND client_mut_id = $2 ORDER BY sync_id`, pgtype.UUID{Bytes: w.ws, Valid: true}, pgtype.UUID{Bytes: id, Valid: true})
	if err != nil {
		rt.Fatalf("changes of %s: %v", cmid, err)
	}
	defer rows.Close()
	var out []effect
	for rows.Next() {
		var e effect
		var kind, op int16
		var raw []byte
		if err := rows.Scan(&e.syncID, &kind, &e.entityID, &op, &raw); err != nil {
			rt.Fatalf("scan change: %v", err)
		}
		e.op, e.kind = pb.Op(op), pb.EntityKind(kind)
		if raw != nil {
			e.row = newRow(rt, e.kind)
			if err := proto.Unmarshal(raw, e.row); err != nil {
				rt.Fatalf("unmarshal change %d: %v", e.syncID, err)
			}
		}
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		rt.Fatalf("changes of %s: %v", cmid, err)
	}
	return out
}

// verifyEffects is the "acked means applied" oracle: for every mutation of a
// push that the server processed, the change log must show exactly the effect
// the mutation asked for, and a rejected mutation must have written nothing.
func (w *world) verifyEffects(rt *rapid.T, sent []*pb.Mutation, res []*pb.MutationResult) {
	for i, m := range sent {
		chs := w.changesOf(rt, m.ClientMutId)
		desc := fmt.Sprintf("%s %s %s", m.Op, m.Entity, m.Id)
		if rj := res[i].GetReject(); rj != nil {
			if len(chs) != 0 {
				rt.Fatalf("rejected (%s) but wrote %d changes: %s", rj.Code, len(chs), desc)
			}
			continue
		}
		if len(chs) == 0 {
			rt.Fatalf("acked but wrote no change: %s", desc)
		}
		if ack := res[i].GetAck(); ack.GetSyncId() != uint64(chs[len(chs)-1].syncID) {
			rt.Fatalf("ack sync_id %d != last change %d: %s", ack.GetSyncId(), chs[len(chs)-1].syncID, desc)
		}
		// The attachment rows another kind's mutation writes (reference flips, re-homings and
		// purges, ADR 0022) carry their own op; checkAttachmentEffects checks them, the generic
		// checks below see the rest.
		chs = w.checkAttachmentEffects(rt, m, chs, desc)
		// A goal's purge clears goal_id on its tasks (UPDATE rows) and purges its check-ins: checkGoalPurge checks
		// them and leaves the rest.
		chs = w.checkGoalPurge(rt, m, chs, desc)
		var own *effect // the last change of the entity the mutation names
		for j := range chs {
			if chs[j].entityID == m.Id {
				own = &chs[j]
			}
			if chs[j].op != m.Op {
				rt.Fatalf("change op %s != mutation op %s: %s", chs[j].op, m.Op, desc)
			}
		}
		if own == nil {
			rt.Fatalf("acked but no change for the named entity: %s", desc)
		}
		switch m.Op {
		case pb.Op_OP_CREATE, pb.Op_OP_UPDATE:
			w.checkMasked(rt, m, own.row, desc)
			if post, ok := own.row.(*pb.Task); ok && m.Op == pb.Op_OP_CREATE {
				w.coverHits(m, nil, post)
			}
			if m.Op == pb.Op_OP_UPDATE {
				w.checkUnmasked(rt, m, own, desc)
			}
			if m.Entity == pb.EntityKind_ENTITY_KIND_TASK_TAG {
				w.checkLinkCreate(rt, m, chs, own, desc)
			}
		case pb.Op_OP_DELETE:
			if !trashed(own.row) || str(own.row, "trash_batch_id") != m.TrashBatchId {
				rt.Fatalf("acked DELETE but the post-image is not trashed in batch %s: %s", m.TrashBatchId, desc)
			}
			for _, ch := range chs {
				if ch.kind == pb.EntityKind_ENTITY_KIND_TASK_TAG {
					rt.Fatalf("acked DELETE touched link %s (trashing leaves links alone): %s", ch.entityID, desc)
				}
			}
		case pb.Op_OP_RESTORE:
			for _, ch := range chs {
				if trashed(ch.row) || str(ch.row, "trash_batch_id") != "" {
					rt.Fatalf("acked RESTORE but a post-image is still trashed (%s): %s", ch.entityID, desc)
				}
			}
			if n := w.scalar(rt, "batch rows", `SELECT (SELECT count(*) FROM list WHERE workspace_id = $1 AND trash_batch_id = $2)
				+ (SELECT count(*) FROM task WHERE workspace_id = $1 AND trash_batch_id = $2)
				+ (SELECT count(*) FROM tag WHERE workspace_id = $1 AND trash_batch_id = $2)
				+ (SELECT count(*) FROM goal WHERE workspace_id = $1 AND trash_batch_id = $2)
				+ (SELECT count(*) FROM goal_checkin WHERE workspace_id = $1 AND trash_batch_id = $2)`, pgtype.UUID{Bytes: w.ws, Valid: true}, mustUUID(rt, m.TrashBatchId)); n != 0 {
				rt.Fatalf("acked RESTORE but %d rows of batch %s are still trashed: %s", n, m.TrashBatchId, desc)
			}
			w.checkRestoreLinks(rt, m, chs, desc)
		case pb.Op_OP_PURGE:
			if own.row != nil {
				rt.Fatalf("acked PURGE with a row in the change: %s", desc)
			}
			if m.TrashBatchId != "" {
				w.checkBatchPurge(rt, m, chs, own, desc)
			} else {
				w.checkPurgeCascade(rt, m, chs, own, desc)
			}
		}
	}
}

// Coverage events of the batch purge (ADR 0016).
const (
	hitBatchPurge       = "batch purge acked/" // + the root's kind
	hitBatchPurgeNested = "batch purge took a nested older batch"
	hitBatchPurgeLinks  = "batch purge took links"
)

// checkBatchPurge is ADR 0016's batch purge: an acked PURGE with a trash batch
// emits one NULL-row PURGE change for every row of the batch, every row nested
// under its lists and tasks (older batches; never a live one) and every link of
// those tasks and tags, from the change log just before the mutation; each link
// before its task or tag, every row before its parent and a task before its
// list, the root last.
func (w *world) checkBatchPurge(rt *rapid.T, m *pb.Mutation, chs []effect, own *effect, desc string) {
	if own != &chs[len(chs)-1] {
		rt.Fatalf("acked batch PURGE: the root's change is not the last: %s", desc)
	}
	state := map[string]proto.Message{}
	for _, k := range []pb.EntityKind{pb.EntityKind_ENTITY_KIND_LIST, pb.EntityKind_ENTITY_KIND_TASK, pb.EntityKind_ENTITY_KIND_TAG, pb.EntityKind_ENTITY_KIND_TASK_TAG,
		pb.EntityKind_ENTITY_KIND_GOAL, pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN} {
		for id, e := range w.lastRows(rt, k, chs[0].syncID) {
			if e.op != pb.Op_OP_PURGE && e.row != nil {
				state[id] = e.row
			}
		}
	}
	set := map[string]bool{}
	for id, r := range state {
		if trashable(r) && str(r, "trash_batch_id") == m.TrashBatchId {
			set[id] = true
		}
	}
	nested := false
	for grew := true; grew; {
		grew = false
		for id, r := range state {
			if set[id] {
				continue
			}
			in := false
			switch x := r.(type) {
			case *pb.List:
				in = set[x.ParentId]
			case *pb.Task:
				in = set[x.ListId] || set[x.ParentTaskId]
			}
			if !in {
				continue
			}
			if !trashed(r) {
				rt.Fatalf("acked batch PURGE over a live nested row %s: %s", id, desc)
			}
			set[id], grew, nested = true, true, true
		}
	}
	links := false
	for id, r := range state {
		if l, ok := r.(*pb.TaskTag); ok && (set[l.TaskId] || set[l.TagId]) {
			set[id], links = true, true
		}
	}
	pos := map[string]int{}
	for i, ch := range chs {
		if ch.row != nil {
			rt.Fatalf("acked batch PURGE wrote a change with a row (%s): %s", ch.entityID, desc)
		}
		if _, dup := pos[ch.entityID]; dup || !set[ch.entityID] {
			rt.Fatalf("acked batch PURGE emitted %s twice or outside the batch and what it holds: %s", ch.entityID, desc)
		}
		pos[ch.entityID] = i
	}
	if len(pos) != len(set) {
		rt.Fatalf("acked batch PURGE emitted %d changes, want one per row of the batch and what it holds (%d): %s", len(pos), len(set), desc)
	}
	after := func(child, parent, what string) {
		if parent != "" && set[parent] && pos[child] > pos[parent] {
			rt.Fatalf("acked batch PURGE: %s %s after %s: %s", what, child, parent, desc)
		}
	}
	for id := range set {
		switch x := state[id].(type) {
		case *pb.TaskTag:
			after(id, x.TaskId, "link")
			after(id, x.TagId, "link")
		case *pb.Task:
			after(id, x.ParentTaskId, "subtask")
			after(id, x.ListId, "task")
		case *pb.List:
			after(id, x.ParentId, "list")
		case *pb.GoalCheckin:
			after(id, x.GoalId, "check-in")
		}
	}
	w.hits[hitBatchPurge+m.Entity.String()] = true
	if nested {
		w.hits[hitBatchPurgeNested] = true
	}
	if links {
		w.hits[hitBatchPurgeLinks] = true
	}
}

// checkUnmasked asserts an UPDATE left every field outside its mask as it was in
// the entity's previous post-image in the change log (exact: it includes earlier
// mutations of the same push). Exempt: updated_at, completed_at (derived from
// status), status when a schedule field is masked (backlog -> todo), the header
// key a note clears (checkUnmaskedNote) and a task's
// list_id when parent_task_id is masked (the list follows the parent); the
// repeat and reminders fields follow the new schedule (checkUnmaskedRepeat,
// checkUnmaskedReminders).
func (w *world) checkUnmasked(rt *rapid.T, m *pb.Mutation, own *effect, desc string) {
	var raw []byte
	err := w.pool.QueryRow(w.ctx, `SELECT row FROM changes WHERE workspace_id = $1 AND entity_id = $2 AND sync_id < $3 AND row IS NOT NULL
		ORDER BY sync_id DESC LIMIT 1`, pgtype.UUID{Bytes: w.ws, Valid: true}, mustUUID(rt, m.Id), own.syncID).Scan(&raw)
	if err != nil {
		rt.Fatalf("previous post-image: %v: %s", err, desc)
	}
	prev := own.row.ProtoReflect().New().Interface()
	if err := proto.Unmarshal(raw, prev); err != nil {
		rt.Fatalf("unmarshal previous post-image: %v", err)
	}
	masked := map[string]bool{}
	for _, p := range m.GetMask().GetPaths() {
		masked[p] = true
	}
	sched := false
	for _, p := range scheduleMask {
		sched = sched || masked[p]
	}
	if post, ok := own.row.(*pb.Task); ok {
		w.coverHits(m, prev.(*pb.Task), post)
	}
	pr, nr := prev.ProtoReflect(), own.row.ProtoReflect()
	fields := nr.Descriptor().Fields()
	for i := 0; i < fields.Len(); i++ {
		fd := fields.Get(i)
		switch name := string(fd.Name()); {
		case masked[name], name == "updated_at", name == "completed_at",
			name == "status" && sched, name == "list_id" && masked["parent_task_id"]:
			continue
		}
		if post, ok := own.row.(*pb.Task); ok && w.checkUnmaskedNote(rt, prev.(*pb.Task), post, string(fd.Name()), desc) {
			continue
		}
		if post, ok := own.row.(*pb.Task); ok && w.checkUnmaskedRepeat(rt, prev.(*pb.Task), post, string(fd.Name()), desc) {
			continue
		}
		if post, ok := own.row.(*pb.Task); ok && w.checkUnmaskedReminders(rt, prev.(*pb.Task), post, string(fd.Name()), desc) {
			continue
		}
		if pr.Has(fd) != nr.Has(fd) || (pr.Has(fd) && !pr.Get(fd).Equal(nr.Get(fd))) {
			rt.Fatalf("acked UPDATE changed unmasked field %q: was %v, now %v: %s", fd.Name(), pr.Get(fd), nr.Get(fd), desc)
		}
	}
}

func mustUUID(rt *rapid.T, s string) pgtype.UUID {
	u, err := uuid.Parse(s)
	if err != nil {
		rt.Fatalf("uuid %q: %v", s, err)
	}
	return pgtype.UUID{Bytes: u, Valid: true}
}

// checkMasked asserts the post-image carries the patch on every masked field,
// except for what the server legitimately normalizes: a subtask's list_id
// follows its parent, a backlog task or a note with a schedule becomes todo, a
// note keeps no priority and no header key (checkMaskedNote), a create
// linked to a goal that does not exist lands unlinked (checkMaskedGoal), an
// unscheduled task has no repeat and a task without a rule no exdates, and a
// task keeps only the reminders of its schedule's kind (none unscheduled).
func (w *world) checkMasked(rt *rapid.T, m *pb.Mutation, post proto.Message, desc string) {
	patch := patchOf(m).ProtoReflect()
	got := post.ProtoReflect()
	for _, p := range m.GetMask().GetPaths() {
		fd := field(got, p)
		if fd == nil {
			rt.Fatalf("mask path %q is not a field: %s", p, desc)
		}
		if t, ok := post.(*pb.Task); ok {
			if p == "list_id" && t.ParentTaskId != "" {
				continue
			}
			if w.checkMaskedRepeat(rt, m, t, p, desc) {
				continue
			}
			if w.checkMaskedReminders(rt, m, t, p, desc) {
				continue
			}
			if w.checkMaskedGoal(rt, m, t, p, desc) {
				continue
			}
			if w.checkMaskedNote(rt, m, t, p, desc) {
				continue
			}
			if p == "status" {
				want := patchOf(m).(*pb.Task).Status
				if (want == pb.TaskStatus_TASK_STATUS_BACKLOG || want == pb.TaskStatus_TASK_STATUS_NOTE) && t.ScheduleKind != pb.ScheduleKind_SCHEDULE_KIND_NONE {
					want = pb.TaskStatus_TASK_STATUS_TODO
					if patchOf(m).(*pb.Task).Status == pb.TaskStatus_TASK_STATUS_NOTE {
						w.hits[hitNoteToTodo] = true
					}
				}
				if t.Status != want {
					rt.Fatalf("status: want %s got %s: %s", want, t.Status, desc)
				}
				continue
			}
		}
		if patch.Has(fd) != got.Has(fd) || (patch.Has(fd) && !patch.Get(fd).Equal(got.Get(fd))) {
			rt.Fatalf("acked but field %q differs: patch %v, post-image %v: %s", p, patch.Get(fd), got.Get(fd), desc)
		}
	}
}

// ---- assertions -------------------------------------------------------------

func (w *world) dbRows(rt *rapid.T) map[string]proto.Message {
	qs := q.New(w.pool)
	out := map[string]proto.Message{}
	ws := pgtype.UUID{Bytes: w.ws, Valid: true}
	ids := func(table string) []pgtype.UUID {
		rows, err := w.pool.Query(w.ctx, "SELECT id FROM "+table+" WHERE workspace_id = $1", ws)
		if err != nil {
			rt.Fatalf("select %s ids: %v", table, err)
		}
		got, err := pgx.CollectRows(rows, pgx.RowTo[pgtype.UUID])
		if err != nil {
			rt.Fatalf("collect %s ids: %v", table, err)
		}
		return got
	}
	ls, err := qs.ListsByIDs(w.ctx, ids("list"))
	if err != nil {
		rt.Fatalf("lists: %v", err)
	}
	for _, l := range ls {
		m, err := entity.ListToPB(l)
		if err != nil {
			rt.Fatalf("list to pb: %v", err)
		}
		out[m.Id] = m
	}
	ts, err := qs.TasksByIDs(w.ctx, ids("task"))
	if err != nil {
		rt.Fatalf("tasks: %v", err)
	}
	for _, x := range ts {
		m, err := entity.TaskToPB(x)
		if err != nil {
			rt.Fatalf("task to pb: %v", err)
		}
		out[m.Id] = m
	}
	rows, err := w.pool.Query(w.ctx, `SELECT * FROM tag WHERE workspace_id = $1`, ws)
	if err != nil {
		rt.Fatalf("tags: %v", err)
	}
	gs, err := pgx.CollectRows(rows, pgx.RowToStructByPos[q.Tag])
	if err != nil {
		rt.Fatalf("collect tags: %v", err)
	}
	for _, g := range gs {
		m := entity.TagToPB(g)
		out[m.Id] = m
	}
	rows, err = w.pool.Query(w.ctx, `SELECT * FROM task_tag WHERE workspace_id = $1`, ws)
	if err != nil {
		rt.Fatalf("task tags: %v", err)
	}
	links, err := pgx.CollectRows(rows, pgx.RowToStructByPos[q.TaskTag])
	if err != nil {
		rt.Fatalf("collect task tags: %v", err)
	}
	for _, l := range links {
		m := entity.TaskTagToPB(l)
		out[m.Id] = m
	}
	rows, err = w.pool.Query(w.ctx, `SELECT * FROM user_settings WHERE workspace_id = $1`, ws)
	if err != nil {
		rt.Fatalf("user settings: %v", err)
	}
	prefs, err := pgx.CollectRows(rows, pgx.RowToStructByPos[q.UserSetting])
	if err != nil {
		rt.Fatalf("collect user settings: %v", err)
	}
	for _, p := range prefs {
		m, err := entity.UserSettingsToPB(p)
		if err != nil {
			rt.Fatalf("encode user settings: %v", err)
		}
		out[m.Id] = m
	}
	rows, err = w.pool.Query(w.ctx, `SELECT * FROM attachment WHERE workspace_id = $1`, ws)
	if err != nil {
		rt.Fatalf("attachments: %v", err)
	}
	atts, err := pgx.CollectRows(rows, pgx.RowToStructByPos[q.Attachment])
	if err != nil {
		rt.Fatalf("collect attachments: %v", err)
	}
	for _, a := range atts {
		m, err := entity.AttachmentToPB(a)
		if err != nil {
			rt.Fatalf("encode attachment: %v", err)
		}
		out[m.Id] = m
	}
	w.dbGoalRows(rt, out)
	w.dbLifeRows(rt, out)
	return out
}

// assertConverged: every client's rows equal the database rows they cover, and
// every database row is known to every client: the bootstrap carries the trash
// and the links of every task it sends (ADR 0016), and no done task leaves the
// 90-day window in this test.
func (w *world) assertConverged(rt *rapid.T) {
	db := w.dbRows(rt)
	for _, c := range w.clients {
		if len(c.pending) != 0 {
			rt.Fatalf("%s has %d pending after quiescence", c.name, len(c.pending))
		}
		vis := c.visible()
		for id, m := range c.confirmed {
			if !proto.Equal(m, vis[id]) {
				rt.Fatalf("%s: visible != confirmed for %s", c.name, id)
			}
		}
		for id, m := range vis {
			d, ok := db[id]
			if !ok {
				rt.Fatalf("%s knows %s which is not in the database:\n%s", c.name, id, prototext.Format(m))
			}
			if !proto.Equal(m, d) {
				rt.Fatalf("%s: row %s differs\nclient:\n%s\ndatabase:\n%s", c.name, id, prototext.Format(m), prototext.Format(d))
			}
		}
		for id, d := range db {
			if _, ok := vis[id]; !ok {
				rt.Fatalf("%s misses row %s:\n%s", c.name, id, prototext.Format(d))
			}
		}
	}
}

func (w *world) scalar(rt *rapid.T, what, sql string, args ...any) int {
	var n int
	if err := w.pool.QueryRow(w.ctx, sql, args...).Scan(&n); err != nil {
		rt.Fatalf("%s: %v", what, err)
	}
	return n
}

func (w *world) assertInvariants(rt *rapid.T) {
	ws := pgtype.UUID{Bytes: w.ws, Valid: true}
	zero := func(what, sql string) {
		if n := w.scalar(rt, what, sql, ws); n != 0 {
			rt.Fatalf("invariant violated: %s (%d rows)", what, n)
		}
	}
	zero("live task in a trashed list", `SELECT count(*) FROM task t JOIN list l ON l.id = t.list_id
		WHERE t.workspace_id = $1 AND t.deleted_at IS NULL AND l.deleted_at IS NOT NULL`)
	zero("live subtask under a trashed task", `SELECT count(*) FROM task t JOIN task p ON p.id = t.parent_task_id
		WHERE t.workspace_id = $1 AND t.deleted_at IS NULL AND p.deleted_at IS NOT NULL`)
	zero("live list under a trashed list", `SELECT count(*) FROM list c JOIN list p ON p.id = c.parent_id
		WHERE c.workspace_id = $1 AND c.deleted_at IS NULL AND p.deleted_at IS NOT NULL`)
	const badSubtask = `SELECT count(*) FROM task t JOIN task p ON p.id = t.parent_task_id
		WHERE t.workspace_id = $1 AND t.deleted_at IS NULL AND t.list_id <> p.list_id`
	if n := w.scalar(rt, "live subtask list", badSubtask, ws); n != 0 {
		w.dumpBadSubtasks(rt, ws)
		rt.Fatalf("invariant violated: live subtask not in its parent's list (%d rows)", n)
	}
	zero("note carrying a schedule, priority, completion, repeat, reminder or header key", `SELECT count(*) FROM task
		WHERE workspace_id = $1 AND status = 'note' AND (schedule_kind <> 'none' OR priority <> 0 OR completed_at IS NOT NULL
		OR rrule <> '' OR exdates <> '{}' OR reminders <> '[]'::jsonb OR header_sort_key <> '')`)
	zero("deleted_at / trash_batch_id out of step", `SELECT (SELECT count(*) FROM list WHERE workspace_id = $1 AND (deleted_at IS NULL) <> (trash_batch_id IS NULL))
		+ (SELECT count(*) FROM task WHERE workspace_id = $1 AND (deleted_at IS NULL) <> (trash_batch_id IS NULL))
		+ (SELECT count(*) FROM tag WHERE workspace_id = $1 AND (deleted_at IS NULL) <> (trash_batch_id IS NULL))
		+ (SELECT count(*) FROM goal WHERE workspace_id = $1 AND (deleted_at IS NULL) <> (trash_batch_id IS NULL))
		+ (SELECT count(*) FROM goal_checkin WHERE workspace_id = $1 AND (deleted_at IS NULL) <> (trash_batch_id IS NULL))`)
	zero("completed_at / status out of step", `SELECT count(*) FROM task WHERE workspace_id = $1 AND (status IN ('done', 'wont_do')) <> (completed_at IS NOT NULL)`)
	// The table's constraint guarantees it: guards against a migration that drops it.
	zero("repeat without a schedule or exdates without a rule", `SELECT count(*) FROM task WHERE workspace_id = $1
		AND ((rrule <> '' AND schedule_kind = 'none') OR (rrule = '' AND cardinality(exdates) > 0))`)
	zero("reminders without a schedule or of the other kind", `SELECT count(*) FROM task WHERE workspace_id = $1
		AND ((schedule_kind = 'none' AND reminders <> '[]'::jsonb)
			OR (schedule_kind = 'timed' AND jsonb_path_exists(reminders, '$[*].days_before'))
			OR (schedule_kind = 'all_day' AND jsonb_path_exists(reminders, '$[*].before_min')))`)
	zero("row of another workspace referenced", `SELECT (SELECT count(*) FROM task t JOIN list l ON l.id = t.list_id WHERE t.workspace_id = $1 AND l.workspace_id <> $1)
		+ (SELECT count(*) FROM task t JOIN task p ON p.id = t.parent_task_id WHERE t.workspace_id = $1 AND p.workspace_id <> $1)
		+ (SELECT count(*) FROM list c JOIN list p ON p.id = c.parent_id WHERE c.workspace_id = $1 AND p.workspace_id <> $1)
		+ (SELECT count(*) FROM task_tag l JOIN task t ON t.id = l.task_id WHERE l.workspace_id = $1 AND t.workspace_id <> $1)
		+ (SELECT count(*) FROM task_tag l JOIN tag g ON g.id = l.tag_id WHERE l.workspace_id = $1 AND g.workspace_id <> $1)`)
	// FK-guaranteed today (task_tag's foreign keys): guards against a migration
	// that drops them, not the engine.
	zero("link to a missing task or tag", `SELECT count(*) FROM task_tag l WHERE l.workspace_id = $1
		AND (NOT EXISTS (SELECT 1 FROM task t WHERE t.id = l.task_id) OR NOT EXISTS (SELECT 1 FROM tag g WHERE g.id = l.tag_id))`)
	w.assertLinkIDs(rt, ws)
	w.assertGoalInvariants(rt, zero)

	for _, tree := range []struct{ table, parent string }{{"list", "parent_id"}, {"task", "parent_task_id"}} {
		cte := fmt.Sprintf(`WITH RECURSIVE r(id, depth, path) AS (
			SELECT id, 1, ARRAY[id] FROM %[1]s WHERE workspace_id = $1 AND %[2]s IS NULL
			UNION ALL SELECT x.id, r.depth + 1, r.path || x.id FROM %[1]s x JOIN r ON x.%[2]s = r.id
			WHERE NOT x.id = ANY(r.path) AND r.depth < 60)`, tree.table, tree.parent)
		// A row not reachable from a root hangs under a cycle.
		zero("cycle in "+tree.table+" tree", cte+fmt.Sprintf(` SELECT count(*) FROM %s WHERE workspace_id = $1 AND id NOT IN (SELECT id FROM r)`, tree.table))
		depth := w.scalar(rt, tree.table+" depth", cte+fmt.Sprintf(` SELECT coalesce(max(r.depth), 0) FROM r JOIN %s x ON x.id = r.id WHERE x.deleted_at IS NULL`, tree.table), ws)
		if depth > 10 {
			rt.Fatalf("invariant violated: live %s depth %d > 10", tree.table, depth)
		}
		if tree.table == "list" {
			stats.maxDepthLists = max(stats.maxDepthLists, depth)
		} else {
			stats.maxDepthTasks = max(stats.maxDepthTasks, depth)
		}
	}

	if n := w.scalar(rt, "inbox count", `SELECT count(*) FROM list WHERE workspace_id = $1 AND kind = 'inbox'`, ws); n != 1 {
		rt.Fatalf("invariant violated: %d inbox lists", n)
	}
	if n := w.scalar(rt, "live inbox", `SELECT count(*) FROM list WHERE workspace_id = $1 AND kind = 'inbox' AND deleted_at IS NULL AND parent_id IS NULL AND name = 'Inbox'`, ws); n != 1 {
		rt.Fatalf("invariant violated: the Inbox is not a live root list named Inbox")
	}

	// sync_ids are exactly 1..last_sync_id (nothing is pruned in this test).
	var last, lo, hi, cnt int64
	if err := w.pool.QueryRow(w.ctx, `SELECT w.last_sync_id, coalesce(min(c.sync_id), 0), coalesce(max(c.sync_id), 0), count(c.sync_id)
		FROM workspace w LEFT JOIN changes c ON c.workspace_id = w.id WHERE w.id = $1 GROUP BY w.id`, ws).Scan(&last, &lo, &hi, &cnt); err != nil {
		rt.Fatalf("sync ids: %v", err)
	}
	if lo != 1 || hi != last || cnt != last {
		rt.Fatalf("sync_ids not gapless: last_sync_id=%d min=%d max=%d count=%d", last, lo, hi, cnt)
	}
	for _, c := range w.clients {
		if c.cursor != uint64(last) {
			rt.Fatalf("%s cursor %d, head %d", c.name, c.cursor, last)
		}
	}
}

// dumpBadSubtasks logs the change history of subtasks whose list differs from
// their parent's, to make a failure of that invariant diagnosable.
func (w *world) dumpBadSubtasks(rt *rapid.T, ws pgtype.UUID) {
	rows, err := w.pool.Query(w.ctx, `SELECT t.id, p.id FROM task t JOIN task p ON p.id = t.parent_task_id
		WHERE t.workspace_id = $1 AND t.deleted_at IS NULL AND t.list_id <> p.list_id`, ws)
	if err != nil {
		rt.Fatalf("bad subtasks: %v", err)
	}
	type pair struct{ child, parent pgtype.UUID }
	var bad []pair
	for rows.Next() {
		var p pair
		if err := rows.Scan(&p.child, &p.parent); err != nil {
			rt.Fatalf("scan: %v", err)
		}
		bad = append(bad, p)
	}
	rows.Close()
	for _, p := range bad {
		for _, id := range []pgtype.UUID{p.child, p.parent} {
			cr, err := w.pool.Query(w.ctx, `SELECT sync_id, op, row FROM changes WHERE workspace_id = $1 AND entity_id = $2 ORDER BY sync_id`, ws, id)
			if err != nil {
				rt.Fatalf("history: %v", err)
			}
			for cr.Next() {
				var sid int64
				var op int16
				var raw []byte
				if err := cr.Scan(&sid, &op, &raw); err != nil {
					rt.Fatalf("scan: %v", err)
				}
				t := &pb.Task{}
				if err := proto.Unmarshal(raw, t); err != nil {
					rt.Logf("task %x sync_id=%d: unmarshal: %v", id.Bytes[:4], sid, err)
					continue
				}
				rt.Logf("task %x sync_id=%d op=%s list=%s parent=%s del=%v", id.Bytes[:4], sid, pb.Op(op), t.ListId[:min(8, len(t.ListId))], t.ParentTaskId, t.DeletedAt != nil)
			}
			cr.Close()
		}
	}
}

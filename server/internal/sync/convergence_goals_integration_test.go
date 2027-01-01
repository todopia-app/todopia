//go:build integration

package sync_test

import (
	"context"
	"errors"
	"sort"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"
	"pgregory.net/rapid"

	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// Goals and check-ins in the convergence test (goals spec §4, ADR 0069): the generators of the goal family, the
// oracle of a goal's purge, the goal invariants, and the explicit two-device scenarios of Review Focus 2 and 3.

const (
	kindGoal    = pb.EntityKind_ENTITY_KIND_GOAL
	kindCheckin = pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN
	kindTask    = pb.EntityKind_ENTITY_KIND_TASK
)

// Coverage events of the goal family.
const (
	hitGoalPurgeLinks = "goal purge cleared a task's goal_id"
	hitGoalPurgeIns   = "goal purge removed its check-ins"
	hitGoalSameDay    = "two check-ins of one goal on one date"
	hitGoalGoneRace   = "goal: a check-in or link refused, its goal trashed or purged meanwhile"
	hitGoalLinkDrop   = "goal: a linked create landed unlinked, its goal purged meanwhile"
	hitGoalDangling   = "goal: a linked create landed on a trashed goal"
)

// goalOps is the goal family, drawn on its own beat.
var goalOps = []string{"goalScenario", "createGoal", "logCheckin", "goalScenario", "editCheckin", "linkGoal", "goalScenario", "purgeCheckin",
	"updateGoal", "createStep", "deleteGoal", "goalScenario", "restoreGoal", "purgeGoal", "goalScenario", "purgeGoalBatch", "unlinkGoal",
	"createStep", "logCheckin"}

// goalDays are the dates the generators use: the world's clock is 2026-11-12 (UTC), so the latest client today is
// 2026-11-13. A goal starts on one of the first three; its check-ins are dated on or after its start.
var goalDays = []string{"2026-11-01", "2026-11-05", "2026-11-12", "2026-11-13"}

func isGoalRow(m proto.Message) bool {
	switch m.(type) {
	case *pb.Goal, *pb.GoalCheckin:
		return true
	}
	return false
}

func withGoal(m *pb.Mutation, g *pb.Goal, paths ...string) *pb.Mutation {
	m.Patch, m.Mask = &pb.Mutation_Goal{Goal: g}, mask(paths...)
	return m
}

func withCheckin(m *pb.Mutation, x *pb.GoalCheckin, paths ...string) *pb.Mutation {
	m.Patch, m.Mask = &pb.Mutation_GoalCheckin{GoalCheckin: x}, mask(paths...)
	return m
}

// goalsOf returns the sorted ids of the goals in rows, all or only the live ones.
func goalsOf(rows map[string]proto.Message, liveOnly bool) []string {
	var out []string
	for id, r := range rows {
		if _, ok := r.(*pb.Goal); ok && (!liveOnly || !trashed(r)) {
			out = append(out, id)
		}
	}
	sort.Strings(out)
	return out
}

// checkinsOf returns the sorted ids of the check-ins in rows: all, or only the live ones of a live goal.
func checkinsOf(rows map[string]proto.Message, liveOnly bool) []string {
	var out []string
	for id, r := range rows {
		x, ok := r.(*pb.GoalCheckin)
		if !ok {
			continue
		}
		if liveOnly {
			g, known := rows[x.GoalId]
			if trashed(x) || !known || trashed(g) {
				continue
			}
		}
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

// createGoal draws a goal CREATE (up or down, at most one milestone); the start date stays as created.
func (w *world) createGoal(rt *rapid.T, c *simClient) string {
	id := w.id()
	g := &pb.Goal{Title: drawName(rt), Color: rapid.SampledFrom([]string{"blue", "amber", "red"}).Draw(rt, "gcolor"),
		StartValue: 0, TargetValue: 10, StartDate: rapid.SampledFrom(goalDays[:3]).Draw(rt, "gstart"), SortKey: sortKey(rt)}
	paths := []string{"title", "color", "start_value", "start_date", "target_value", "sort_key"}
	if rapid.Bool().Draw(rt, "gdown") {
		g.TargetValue = -10
	}
	if rapid.Bool().Draw(rt, "gmilestone") {
		g.Milestones = []float64{g.TargetValue / 2}
		paths = append(paths, "milestones")
	}
	if rapid.Bool().Draw(rt, "gunit") {
		g.Unit = "kg"
		paths = append(paths, "unit")
	}
	w.enqueue(c, withGoal(w.newMut(kindGoal, id, pb.Op_OP_CREATE), g, paths...))
	return id
}

// logCheckin creates a check-in of goal (dated on or after its start); date "" draws one.
func (w *world) logCheckin(rt *rapid.T, c *simClient, goal, start, date string) string {
	if date == "" {
		var days []string
		for _, d := range goalDays {
			if d >= start {
				days = append(days, d)
			}
		}
		date = rapid.SampledFrom(days).Draw(rt, "cdate")
	}
	id := w.id()
	x := &pb.GoalCheckin{GoalId: goal, Date: date, Value: float64(rapid.IntRange(-20, 20).Draw(rt, "cvalue")),
		Source: pb.CheckinSource_CHECKIN_SOURCE_MANUAL}
	w.enqueue(c, withCheckin(w.newMut(kindCheckin, id, pb.Op_OP_CREATE), x, "goal_id", "date", "value", "source"))
	return id
}

func (w *world) editCheckin(rt *rapid.T, c *simClient, id string) {
	x := &pb.GoalCheckin{Value: float64(rapid.IntRange(-20, 20).Draw(rt, "evalue"))}
	w.enqueue(c, withCheckin(w.newMut(kindCheckin, id, pb.Op_OP_UPDATE), x, "value"))
}

func (w *world) linkTask(c *simClient, task, goal string) {
	w.enqueue(c, withTask(w.newMut(kindTask, task, pb.Op_OP_UPDATE), &pb.Task{GoalId: goal}, "goal_id"))
}

// createStep creates a task linked to goal in list (a step added from the goal's page).
func (w *world) createStep(rt *rapid.T, c *simClient, list, goal string) {
	id := w.id()
	t := &pb.Task{ListId: list, Title: drawName(rt), Status: pb.TaskStatus_TASK_STATUS_TODO, SortKey: sortKey(rt),
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE, GoalId: goal}
	w.enqueue(c, withTask(w.newMut(kindTask, id, pb.Op_OP_CREATE), t, "list_id", "title", "status", "sort_key", "schedule_kind", "goal_id"))
	c.created[id] = true
	c.recentT = append(c.recentT, id)
}

func (w *world) trashGoal(c *simClient, id string) string {
	m := w.newMut(kindGoal, id, pb.Op_OP_DELETE)
	m.TrashBatchId = w.id()
	w.enqueue(c, m)
	return m.TrashBatchId
}

func (w *world) batchOp(c *simClient, op pb.Op, id, batch string) {
	m := w.newMut(kindGoal, id, op)
	m.TrashBatchId = batch
	w.enqueue(c, m)
}

// goalStep runs one op of the goal family.
func (w *world) goalStep(rt *rapid.T, c *simClient, rows map[string]proto.Message, lists, tasks []string, op string) {
	live := goalsOf(rows, true)
	var trashedGoals []string
	for _, id := range goalsOf(rows, false) {
		if trashed(rows[id]) {
			trashedGoals = append(trashedGoals, id)
		}
	}
	switch op {
	case "createGoal":
		w.createGoal(rt, c)
	case "logCheckin":
		if len(live) > 0 {
			g := pick(rt, "lgoal", live)
			w.logCheckin(rt, c, g, rows[g].(*pb.Goal).StartDate, "")
		}
	case "editCheckin":
		if ins := checkinsOf(rows, true); len(ins) > 0 {
			w.editCheckin(rt, c, pick(rt, "echeckin", ins))
		}
	case "purgeCheckin":
		if ins := checkinsOf(rows, false); len(ins) > 0 {
			w.enqueue(c, w.newMut(kindCheckin, pick(rt, "pcheckin", ins), pb.Op_OP_PURGE))
		}
	case "updateGoal":
		if len(live) > 0 {
			g := &pb.Goal{Title: drawName(rt), Unit: rapid.SampledFrom([]string{"", "km"}).Draw(rt, "uunit"), SortKey: sortKey(rt)}
			w.enqueue(c, withGoal(w.newMut(kindGoal, pick(rt, "ugoal", live), pb.Op_OP_UPDATE), g, "title", "unit", "sort_key"))
		}
	case "createStep":
		if len(live) > 0 && len(lists) > 0 {
			w.createStep(rt, c, pick(rt, "slist", lists), pick(rt, "sgoal", live))
		}
	case "linkGoal":
		if len(live) > 0 && len(tasks) > 0 {
			w.linkTask(c, pick(rt, "ltask", tasks), pick(rt, "lgoal", live))
		}
	case "unlinkGoal":
		var linked []string
		for _, id := range tasks {
			if rows[id].(*pb.Task).GoalId != "" {
				linked = append(linked, id)
			}
		}
		if len(linked) > 0 {
			w.linkTask(c, pick(rt, "utask", linked), "")
		}
	case "deleteGoal":
		if len(live) > 0 {
			w.trashGoal(c, pick(rt, "dgoal", live))
		}
	case "restoreGoal", "purgeGoalBatch":
		if len(trashedGoals) > 0 {
			g := pick(rt, "bgoal", trashedGoals)
			o := pb.Op_OP_RESTORE
			if op == "purgeGoalBatch" {
				o = pb.Op_OP_PURGE
			}
			w.batchOp(c, o, g, rows[g].(*pb.Goal).TrashBatchId)
		}
	case "purgeGoal": // the undo of a goal's create, or a purge of a trashed one without its batch
		if ids := goalsOf(rows, false); len(ids) > 0 {
			w.enqueue(c, w.newMut(kindGoal, pick(rt, "pgoal", ids), pb.Op_OP_PURGE))
		}
	case "goalScenario":
		w.goalScenario(rt, c, lists, tasks)
	}
}

// goalScenario is one goal session in one outbox: a new goal with two check-ins (now and then on one date) and,
// when there is a live task, a step linked to it; then one of: the goal trashed and restored, trashed and its batch
// purged (Delete forever), purged at once (the undo of its create), a check-in purged, the goal renamed, a check-in
// edited.
func (w *world) goalScenario(rt *rapid.T, c *simClient, lists, tasks []string) {
	g := w.createGoal(rt, c)
	start := c.pending[len(c.pending)-1].GetGoal().StartDate
	first := w.logCheckin(rt, c, g, start, "")
	date := ""
	if rapid.Bool().Draw(rt, "sameday") { // the second log on the same date: both rows are kept
		date = c.pending[len(c.pending)-1].GetGoalCheckin().Date
	}
	w.logCheckin(rt, c, g, start, date)
	if len(tasks) > 0 {
		w.linkTask(c, pick(rt, "stask", tasks), g)
	}
	if len(lists) > 0 && rapid.Bool().Draw(rt, "sstep") {
		w.createStep(rt, c, pick(rt, "sslist", lists), g)
	}
	switch rapid.IntRange(0, 5).Draw(rt, "goalscenario") {
	case 0:
		w.batchOp(c, pb.Op_OP_RESTORE, g, w.trashGoal(c, g))
	case 1:
		w.batchOp(c, pb.Op_OP_PURGE, g, w.trashGoal(c, g))
	case 2:
		w.enqueue(c, w.newMut(kindGoal, g, pb.Op_OP_PURGE))
	case 3:
		w.enqueue(c, w.newMut(kindCheckin, first, pb.Op_OP_PURGE))
	case 4:
		w.enqueue(c, withGoal(w.newMut(kindGoal, g, pb.Op_OP_UPDATE), &pb.Goal{Title: drawName(rt)}, "title"))
	default:
		w.editCheckin(rt, c, first)
	}
}

// goalGoneRace reports whether an INVALID reject of a check-in CREATE, or of a task UPDATE that links a goal, is the
// race of its goal trashed or purged by another device: the goal's last change at head (the change-log head the
// mutation was applied on) is a PURGE or a trashed row. The generators only name goals the device sees live; a task
// CREATE is never refused over its goal (Ruling R7).
func (w *world) goalGoneRace(rt *rapid.T, m *pb.Mutation, head int64) bool {
	var goal string
	switch {
	case m.Entity == kindCheckin && m.Op == pb.Op_OP_CREATE:
		goal = m.GetGoalCheckin().GetGoalId()
	case m.Entity == kindTask && m.Op == pb.Op_OP_UPDATE:
		for _, p := range m.GetMask().GetPaths() {
			if p == "goal_id" {
				goal = m.GetTask().GetGoalId()
			}
		}
	}
	if goal == "" {
		return false
	}
	var op int16
	var raw []byte
	err := w.pool.QueryRow(w.ctx, `SELECT op, row FROM changes WHERE workspace_id = $1 AND entity_id = $2 AND sync_id <= $3
		ORDER BY sync_id DESC LIMIT 1`, pgtype.UUID{Bytes: w.ws, Valid: true}, mustUUID(rt, goal), head).Scan(&op, &raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return false
	}
	if err != nil {
		rt.Fatalf("goal %s at %d: %v", goal, head, err)
	}
	if pb.Op(op) == pb.Op_OP_PURGE {
		return true
	}
	var g pb.Goal
	if err := proto.Unmarshal(raw, &g); err != nil {
		rt.Fatalf("goal %s at %d: %v", goal, head, err)
	}
	return g.DeletedAt != nil
}

// checkMaskedGoal checks the goal_id of an acked task CREATE (Ruling R7): the patch's, or "" when that goal does not
// exist (it was purged before the create landed; the generators never recreate a goal). A link to a trashed goal is
// kept. It reports whether path was goal_id of a create.
func (w *world) checkMaskedGoal(rt *rapid.T, m *pb.Mutation, post *pb.Task, path, desc string) bool {
	if path != "goal_id" || m.Op != pb.Op_OP_CREATE {
		return false
	}
	want := patchOf(m).(*pb.Task).GoalId
	switch {
	case post.GoalId == want:
		if want != "" && w.scalar(rt, "trashed goal", `SELECT count(*) FROM goal WHERE id = $1 AND deleted_at IS NOT NULL`, mustUUID(rt, want)) > 0 {
			w.hits[hitGoalDangling] = true
		}
	case post.GoalId == "" && w.scalar(rt, "goal exists", `SELECT count(*) FROM goal WHERE id = $1`, mustUUID(rt, want)) == 0:
		w.hits[hitGoalLinkDrop] = true
	default:
		rt.Fatalf("acked task CREATE: goal_id %q, patch %q (only a missing goal is dropped): %s", post.GoalId, want, desc)
	}
	return true
}

// checkGoalPurge is the oracle of an acked goal PURGE (goals spec §4.4): before the goal's own change, an UPDATE of
// every task linked to it (from the change log just before the mutation, live or trashed) with goal_id cleared, and a
// PURGE of every check-in of it. It returns chs without the task updates, and for a single PURGE without the
// check-ins too (checkPurgeCascade expects only links); a batch PURGE's check-ins are checkBatchPurge's (they are in
// the goal's batch). Any other mutation passes through.
func (w *world) checkGoalPurge(rt *rapid.T, m *pb.Mutation, chs []effect, desc string) []effect {
	if m.Entity != kindGoal || m.Op != pb.Op_OP_PURGE {
		return chs
	}
	wantTasks, wantIns := map[string]bool{}, map[string]bool{}
	for id, e := range w.lastRows(rt, kindTask, chs[0].syncID) {
		if t, ok := e.row.(*pb.Task); ok && t.GoalId == m.Id {
			wantTasks[id] = true
		}
	}
	for id, e := range w.lastRows(rt, kindCheckin, chs[0].syncID) {
		if x, ok := e.row.(*pb.GoalCheckin); ok && x.GoalId == m.Id {
			wantIns[id] = true
		}
	}
	gotTasks, gotIns := map[string]bool{}, map[string]bool{}
	var rest []effect
	for i, ch := range chs {
		last := i == len(chs)-1
		switch {
		case ch.kind == kindTask && ch.op == pb.Op_OP_UPDATE:
			if last || ch.row.(*pb.Task).GoalId != "" || !wantTasks[ch.entityID] || gotTasks[ch.entityID] {
				rt.Fatalf("acked goal PURGE: bad task UPDATE %s (want goal_id cleared once, before the goal): %s", ch.entityID, desc)
			}
			gotTasks[ch.entityID] = true
			continue
		case ch.kind == kindCheckin:
			if last || ch.op != pb.Op_OP_PURGE || !wantIns[ch.entityID] || gotIns[ch.entityID] {
				rt.Fatalf("acked goal PURGE: bad check-in change %s: %s", ch.entityID, desc)
			}
			gotIns[ch.entityID] = true
			if m.TrashBatchId == "" {
				continue
			}
		}
		rest = append(rest, ch)
	}
	if len(gotTasks) != len(wantTasks) || len(gotIns) != len(wantIns) {
		rt.Fatalf("acked goal PURGE cleared %d of %d links and purged %d of %d check-ins: %s", len(gotTasks), len(wantTasks), len(gotIns), len(wantIns), desc)
	}
	if len(gotTasks) > 0 {
		w.hits[hitGoalPurgeLinks] = true
	}
	if len(gotIns) > 0 {
		w.hits[hitGoalPurgeIns] = true
	}
	return rest
}

// dbGoalRows adds the workspace's goals and check-ins to out.
func (w *world) dbGoalRows(rt *rapid.T, out map[string]proto.Message) {
	ws := pgtype.UUID{Bytes: w.ws, Valid: true}
	rows, err := w.pool.Query(w.ctx, `SELECT * FROM goal WHERE workspace_id = $1`, ws)
	if err != nil {
		rt.Fatalf("goals: %v", err)
	}
	goals, err := pgx.CollectRows(rows, pgx.RowToStructByPos[q.Goal])
	if err != nil {
		rt.Fatalf("collect goals: %v", err)
	}
	for _, g := range goals {
		m := entity.GoalToPB(g)
		out[m.Id] = m
	}
	rows, err = w.pool.Query(w.ctx, `SELECT * FROM goal_checkin WHERE workspace_id = $1`, ws)
	if err != nil {
		rt.Fatalf("check-ins: %v", err)
	}
	ins, err := pgx.CollectRows(rows, pgx.RowToStructByPos[q.GoalCheckin])
	if err != nil {
		rt.Fatalf("collect check-ins: %v", err)
	}
	seen := map[string]bool{}
	for _, x := range ins {
		m := entity.GoalCheckinToPB(x)
		out[m.Id] = m
		if k := m.GoalId + "/" + m.Date; seen[k] {
			w.hits[hitGoalSameDay] = true
		} else {
			seen[k] = true
		}
	}
}

// assertGoalInvariants: no task links a goal that is gone or of another workspace (a goal's purge clears its links),
// a check-in shares its goal's trash state and batch, and a live check-in is not dated before its goal's start.
func (w *world) assertGoalInvariants(_ *rapid.T, zero func(what, sql string)) {
	zero("task linked to a missing goal or a goal of another workspace", `SELECT count(*) FROM task t WHERE t.workspace_id = $1
		AND t.goal_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM goal g WHERE g.id = t.goal_id AND g.workspace_id = $1)`)
	zero("check-in out of step with its goal's trash", `SELECT count(*) FROM goal_checkin c JOIN goal g ON g.id = c.goal_id
		WHERE c.workspace_id = $1 AND (c.trash_batch_id IS DISTINCT FROM g.trash_batch_id OR g.workspace_id <> $1)`)
	zero("live check-in before its goal's start date", `SELECT count(*) FROM goal_checkin c JOIN goal g ON g.id = c.goal_id
		WHERE c.workspace_id = $1 AND c.deleted_at IS NULL AND c.date < g.start_date`)
}

// ---- explicit two-device scenarios -------------------------------------------

// goalPair is two devices of one workspace on a real engine, with a tick clock.
type goalPair struct {
	t      *testing.T
	ctx    context.Context
	eng    *engine.Engine
	user   uuid.UUID
	a, b   *simClient
	inbox  string
	tick   int
	seen   map[string]*pb.MutationResult
	muts   int
	reject map[string]pb.RejectCode // client_mut_id -> code
}

func newGoalPair(t *testing.T) *goalPair {
	t.Helper()
	p := &goalPair{t: t, ctx: context.Background(), seen: map[string]*pb.MutationResult{}, reject: map[string]pb.RejectCode{}}
	pool := dbtest.Pool(t)
	p.eng = engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: 1 << 30}), noPub{}, func() time.Time {
		p.tick++
		return time.Date(2026, 11, 12, 8, 0, 0, 0, time.UTC).Add(time.Duration(p.tick) * time.Second)
	})
	p.user = uuid.New()
	if _, err := q.New(pool).CreateUser(p.ctx, q.CreateUserParams{ID: pgtype.UUID{Bytes: p.user, Valid: true}, Email: p.user.String() + "@example.com"}); err != nil {
		t.Fatal(err)
	}
	ws, err := p.eng.CreatePersonalWorkspace(p.ctx, p.user)
	if err != nil {
		t.Fatal(err)
	}
	p.a, p.b = newSimClient("a", ws), newSimClient("b", ws)
	for _, c := range []*simClient{p.a, p.b} {
		if err := c.bootstrap(p.ctx, p.eng); err != nil {
			t.Fatal(err)
		}
	}
	for id, r := range p.a.confirmed {
		if l, ok := r.(*pb.List); ok && l.Kind == pb.ListKind_LIST_KIND_INBOX {
			p.inbox = id
		}
	}
	return p
}

func (p *goalPair) mut(c *simClient, kind pb.EntityKind, id string, op pb.Op, patch proto.Message, paths ...string) *pb.Mutation {
	p.muts++
	m := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kind, Id: id, Op: op}
	switch x := patch.(type) {
	case *pb.Goal:
		withGoal(m, x, paths...)
	case *pb.GoalCheckin:
		withCheckin(m, x, paths...)
	case *pb.Task:
		withTask(m, x, paths...)
	case *pb.List:
		withList(m, x, paths...)
	case *pb.LifeRecord:
		withLife(m, x, paths...)
	}
	c.mutate(m)
	return m
}

// sync flushes c (online) and pulls both devices to the head; it records the rejects.
func (p *goalPair) sync(cs ...*simClient) {
	p.t.Helper()
	for _, c := range cs {
		c.online = true
		r, err := c.flush(p.ctx, p.eng, p.user, 0, p.seen)
		if err != nil {
			p.t.Fatal(err)
		}
		for i, res := range r.res {
			if rj := res.GetReject(); rj != nil {
				p.reject[r.sent[i].ClientMutId] = rj.Code
			}
		}
	}
	for _, c := range []*simClient{p.a, p.b} {
		for {
			more, err := c.pull(p.ctx, p.eng, 1000)
			if err != nil {
				p.t.Fatal(err)
			}
			if !more {
				break
			}
		}
	}
}

// converged asserts both devices hold the same rows, nothing pending.
func (p *goalPair) converged() {
	p.t.Helper()
	if len(p.a.pending)+len(p.b.pending) != 0 || len(p.a.confirmed) != len(p.b.confirmed) {
		p.t.Fatalf("not converged: pending %d/%d, rows %d/%d", len(p.a.pending), len(p.b.pending), len(p.a.confirmed), len(p.b.confirmed))
	}
	for id, r := range p.a.confirmed {
		if !proto.Equal(r, p.b.confirmed[id]) {
			p.t.Fatalf("row %s differs:\n%v\n%v", id, r, p.b.confirmed[id])
		}
	}
}

func (p *goalPair) goal() string {
	id := uuid.NewString()
	p.mut(p.a, kindGoal, id, pb.Op_OP_CREATE, &pb.Goal{Title: "Run", Color: "red", StartDate: "2026-11-01", TargetValue: 100, SortKey: "a1"},
		"title", "color", "start_date", "target_value", "sort_key")
	return id
}

func (p *goalPair) checkin(c *simClient, goal, date string, v float64) *pb.Mutation {
	return p.mut(c, kindCheckin, uuid.NewString(), pb.Op_OP_CREATE, &pb.GoalCheckin{GoalId: goal, Date: date, Value: v,
		Source: pb.CheckinSource_CHECKIN_SOURCE_MANUAL}, "goal_id", "date", "value", "source")
}

// Review Focus 3: two devices log the same goal on the same day offline; both rows are kept, both devices read the
// same row set (the later arrival has the later created_at), and the undo on one device removes only its own row.
func TestConvergenceGoalsSameDayOffline(t *testing.T) {
	p := newGoalPair(t)
	g := p.goal()
	p.sync(p.a)
	p.a.online, p.b.online = false, false
	ma := p.checkin(p.a, g, "2026-11-12", 10)
	mb := p.checkin(p.b, g, "2026-11-12", 12)
	p.sync(p.a, p.b)
	p.converged()
	xa, okA := p.a.confirmed[ma.Id].(*pb.GoalCheckin)
	xb, okB := p.a.confirmed[mb.Id].(*pb.GoalCheckin)
	if !okA || !okB || xa.Value != 10 || xb.Value != 12 || !xb.CreatedAt.AsTime().After(xa.CreatedAt.AsTime()) {
		t.Fatalf("both rows kept, the later arrival read: %v %v", xa, xb)
	}
	p.mut(p.a, kindCheckin, ma.Id, pb.Op_OP_PURGE, nil) // the undo of a's log
	p.sync(p.a)
	p.converged()
	if _, ok := p.b.confirmed[ma.Id]; ok {
		t.Fatal("a's row survived its undo")
	}
	if x, ok := p.b.confirmed[mb.Id].(*pb.GoalCheckin); !ok || x.Value != 12 {
		t.Fatalf("b's row: %v", x)
	}
}

// One device purges a goal while the other links a task to it; whichever lands first, both converge with the task's
// goal_id = "" (the link that lands after the purge is refused; the purge that lands after the link clears it).
func TestConvergenceGoalsPurgeVersusLink(t *testing.T) {
	for _, linkFirst := range []bool{true, false} {
		t.Run(map[bool]string{true: "link lands first", false: "purge lands first"}[linkFirst], func(t *testing.T) {
			p := newGoalPair(t)
			g := p.goal()
			task := uuid.NewString()
			p.mut(p.a, kindTask, task, pb.Op_OP_CREATE, &pb.Task{ListId: p.inbox, Title: "step", Status: pb.TaskStatus_TASK_STATUS_TODO,
				SortKey: "a1", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}, "list_id", "title", "status", "sort_key", "schedule_kind")
			p.checkin(p.a, g, "2026-11-10", 5)
			p.sync(p.a)
			p.a.online, p.b.online = false, false
			p.mut(p.a, kindGoal, g, pb.Op_OP_PURGE, nil)
			link := p.mut(p.b, kindTask, task, pb.Op_OP_UPDATE, &pb.Task{GoalId: g}, "goal_id")
			if linkFirst {
				p.sync(p.b, p.a)
			} else {
				p.sync(p.a, p.b)
				if p.reject[link.ClientMutId] != pb.RejectCode_REJECT_CODE_INVALID {
					t.Fatalf("a link to a purged goal: %v", p.reject[link.ClientMutId])
				}
			}
			p.converged()
			if got := p.a.confirmed[task].(*pb.Task).GoalId; got != "" {
				t.Fatalf("task goal_id = %q, want cleared", got)
			}
			for id, r := range p.a.confirmed {
				if isGoalRow(r) {
					t.Fatalf("goal row %s survived the purge", id)
				}
			}
		})
	}
}

// Ruling R7 (never lose a task): device A adds a step to a goal offline while device B trashes or purges that goal.
// Whatever lands first, the task is kept: linked to the trashed goal (the link reads as none until a restore), or with
// goal_id "" once the goal is purged.
func TestConvergenceGoalsCreateLinkedOffline(t *testing.T) {
	for _, tc := range []struct {
		name        string
		purge       bool // B purges (else trashes) the goal
		createFirst bool // A's create lands before B's mutation
		linked      bool // the task ends linked
	}{
		{"purge lands first", true, false, false},
		{"create lands before the purge", true, true, false},
		{"trash lands first", false, false, true},
		{"create lands before the trash", false, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := newGoalPair(t)
			g := p.goal()
			p.sync(p.a)
			p.a.online, p.b.online = false, false
			task := uuid.NewString()
			create := p.mut(p.a, kindTask, task, pb.Op_OP_CREATE, &pb.Task{ListId: p.inbox, Title: "step", Status: pb.TaskStatus_TASK_STATUS_TODO,
				SortKey: "a1", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE, GoalId: g}, "list_id", "title", "status", "sort_key", "schedule_kind", "goal_id")
			if tc.purge {
				p.mut(p.b, kindGoal, g, pb.Op_OP_PURGE, nil)
			} else {
				m := p.mut(p.b, kindGoal, g, pb.Op_OP_DELETE, nil)
				m.TrashBatchId = uuid.NewString()
			}
			if tc.createFirst {
				p.sync(p.a, p.b)
			} else {
				p.sync(p.b, p.a)
			}
			if code, rejected := p.reject[create.ClientMutId]; rejected {
				t.Fatalf("the linked create was refused: %v", code)
			}
			p.converged()
			x, ok := p.a.confirmed[task].(*pb.Task)
			if !ok {
				t.Fatal("the task was lost")
			}
			if want := map[bool]string{true: g, false: ""}[tc.linked]; x.GoalId != want {
				t.Fatalf("task goal_id = %q, want %q", x.GoalId, want)
			}
		})
	}
}

// One device purges a goal while the other sets it as a list's goal (ADR 0076); whichever lands first, both converge
// with the list's goal_id = "".
func TestConvergenceGoalsPurgeVersusListGoal(t *testing.T) {
	for _, linkFirst := range []bool{true, false} {
		t.Run(map[bool]string{true: "link lands first", false: "purge lands first"}[linkFirst], func(t *testing.T) {
			p := newGoalPair(t)
			g := p.goal()
			l := uuid.NewString()
			p.mut(p.a, pb.EntityKind_ENTITY_KIND_LIST, l, pb.Op_OP_CREATE, &pb.List{Name: "Launch", SortKey: "a5", Kind: pb.ListKind_LIST_KIND_CUSTOM},
				"name", "sort_key", "kind")
			p.sync(p.a)
			p.a.online, p.b.online = false, false
			p.mut(p.a, kindGoal, g, pb.Op_OP_PURGE, nil)
			link := p.mut(p.b, pb.EntityKind_ENTITY_KIND_LIST, l, pb.Op_OP_UPDATE, &pb.List{GoalId: g}, "goal_id")
			if linkFirst {
				p.sync(p.b, p.a)
			} else {
				p.sync(p.a, p.b)
				if p.reject[link.ClientMutId] != pb.RejectCode_REJECT_CODE_INVALID {
					t.Fatalf("a link to a purged goal: %v", p.reject[link.ClientMutId])
				}
			}
			p.converged()
			if got := p.a.confirmed[l].(*pb.List).GoalId; got != "" {
				t.Fatalf("list goal_id = %q, want cleared", got)
			}
		})
	}
}

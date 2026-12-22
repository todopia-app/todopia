//go:build integration

package queue_test

import (
	"fmt"
	"sort"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/timestamppb"
	"pgregory.net/rapid"

	"todopia/server/internal/notify/queue"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// The queue property (spec M5c §9, plan R4): random single-client pushes with
// a clock that only moves forward; after each run reminder_queue is exactly
// series.Desired of every task at the final clock (keep-due rows included),
// and running the hook again over every task changes nothing (F1).

var (
	propTimed  = []uint32{2880, 1440, 120, 30, 15, 5, 0}
	propDay    = [][2]uint32{{7, 540}, {2, 540}, {1, 540}, {1, 1200}, {0, 0}, {0, 540}, {0, 1439}}
	propRules  = []string{"", "", "FREQ=DAILY", "FREQ=WEEKLY", "FREQ=DAILY;INTERVAL=3", "FREQ=WEEKLY;COUNT=4", "FREQ=MONTHLY"}
	propZones  = []string{"", "Europe/Berlin", "America/New_York", "Asia/Kolkata"}
	propTZs    = []string{"Europe/Berlin", "America/New_York", "UTC"}
	schedPaths = []string{"schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"}
)

// drawRems draws a valid list (canonical order) of the reminder kind of k.
func drawRems(rt *rapid.T, k pb.ScheduleKind) []*pb.Reminder {
	n := len(propDay)
	if k == pb.ScheduleKind_SCHEDULE_KIND_TIMED {
		n = len(propTimed)
	}
	idx := rapid.SliceOfNDistinct(rapid.IntRange(0, n-1), 0, 5, rapid.ID[int]).Draw(rt, "rems")
	sort.Ints(idx)
	var out []*pb.Reminder
	for _, i := range idx {
		if k == pb.ScheduleKind_SCHEDULE_KIND_TIMED {
			out = append(out, before(propTimed[i]))
		} else {
			out = append(out, onDay(propDay[i][0], propDay[i][1]))
		}
	}
	return out
}

// drawSchedule draws a schedule around now (or none) into row.
func drawSchedule(rt *rapid.T, now time.Time, row *pb.Task) {
	row.StartDate, row.EndDate, row.StartAt, row.EndAt, row.Tz = "", "", nil, nil, ""
	switch rapid.IntRange(0, 4).Draw(rt, "kind") {
	case 0:
		row.ScheduleKind = pb.ScheduleKind_SCHEDULE_KIND_NONE
	case 1, 2:
		start := now.Truncate(time.Minute).Add(time.Duration(rapid.IntRange(-3*1440, 20*1440).Draw(rt, "startMin")) * time.Minute)
		row.ScheduleKind = pb.ScheduleKind_SCHEDULE_KIND_TIMED
		row.StartAt = timestamppb.New(start)
		row.EndAt = timestamppb.New(start.Add(time.Duration(rapid.IntRange(15, 600).Draw(rt, "durMin")) * time.Minute))
		row.Tz = rapid.SampledFrom(propTZs).Draw(rt, "tz")
	default:
		d := now.AddDate(0, 0, rapid.IntRange(-3, 20).Draw(rt, "startDay"))
		row.ScheduleKind = pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY
		row.StartDate = d.Format(time.DateOnly)
		row.EndDate = d.AddDate(0, 0, rapid.IntRange(0, 2).Draw(rt, "span")).Format(time.DateOnly)
	}
}

// propState is what the generator knows: the tasks it made.
type propState struct {
	e   *env
	ids []uuid.UUID
}

// load is the stored task, false when it is gone.
func (s *propState) load(id uuid.UUID) (task.Task, bool) {
	r, err := q.New(s.e.pool).GetTask(s.e.ctx, pgu(id))
	if err != nil {
		return task.Task{}, false
	}
	t, err := entity.TaskFromDB(r)
	if err != nil {
		s.e.t.Fatal(err)
	}
	return t, true
}

// pick draws one of the generator's tasks that is stored and satisfies ok.
func (s *propState) pick(rt *rapid.T, label string, ok func(task.Task) bool) (task.Task, bool) {
	var cands []task.Task
	for _, id := range s.ids {
		if t, found := s.load(id); found && ok(t) {
			cands = append(cands, t)
		}
	}
	if len(cands) == 0 {
		return task.Task{}, false
	}
	return rapid.SampledFrom(cands).Draw(rt, label), true
}

// push applies muts; rejects are allowed (a random op may be refused), an
// infrastructure error is not.
func (s *propState) push(label string, muts ...*pb.Mutation) {
	res, err := s.e.eng.Apply(s.e.ctx, s.e.ws, s.e.user, muts)
	if err != nil {
		s.e.t.Fatalf("apply: %v", err)
	}
	for _, r := range res {
		if r.GetAck() == nil {
			propStats["rejected "+label]++
			return
		}
	}
	propStats["acked "+label]++
}

// propStats counts what the runs exercised (acked pushes per op, final rows,
// keep-due rows), logged and checked against floors at the end.
var propStats = map[string]int{}

func live(t task.Task) bool { return t.DeletedAt == nil }

func (s *propState) step(rt *rapid.T) {
	now := s.e.clk.now()
	switch rapid.IntRange(0, 10).Draw(rt, "op") {
	case 0, 1: // create, with a schedule, a rule and reminders
		row := &pb.Task{ListId: s.e.inbox.String(), Title: "p", Status: pb.TaskStatus_TASK_STATUS_TODO, SortKey: "a1"}
		drawSchedule(rt, now, row)
		if row.ScheduleKind != pb.ScheduleKind_SCHEDULE_KIND_NONE {
			row.Rrule = rapid.SampledFrom(propRules).Draw(rt, "rrule")
			if row.Rrule != "" && rapid.Bool().Draw(rt, "completion") {
				row.RepeatMode = pb.RepeatMode_REPEAT_MODE_COMPLETION
			}
			row.Reminders = drawRems(rt, row.ScheduleKind)
		}
		id := uuid.New()
		s.ids = append(s.ids, id)
		s.push("create", taskMut(pb.Op_OP_CREATE, id, row, createPaths...))
	case 2: // a schedule change; an old client's leaves the reminders alone
		t, ok := s.pick(rt, "sched", live)
		if !ok {
			return
		}
		row := &pb.Task{}
		drawSchedule(rt, now, row)
		paths := schedPaths
		if rapid.Bool().Draw(rt, "withRems") {
			row.Reminders = drawRems(rt, row.ScheduleKind)
			paths = append(append([]string{}, schedPaths...), "reminders")
		}
		s.push("schedule", taskMut(pb.Op_OP_UPDATE, t.ID, row, paths...))
	case 3: // task.setReminders
		t, ok := s.pick(rt, "rems", func(t task.Task) bool { return live(t) && t.ScheduleKind != task.ScheduleNone })
		if !ok {
			return
		}
		k := pb.ScheduleKind_SCHEDULE_KIND_TIMED
		if t.ScheduleKind == task.ScheduleAllDay {
			k = pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY
		}
		s.push("reminders", taskMut(pb.Op_OP_UPDATE, t.ID, &pb.Task{Reminders: drawRems(rt, k)}, "reminders"))
	case 4: // complete or reopen
		t, ok := s.pick(rt, "status", live)
		if !ok {
			return
		}
		st := pb.TaskStatus_TASK_STATUS_DONE
		if t.Status == task.StatusDone {
			st = pb.TaskStatus_TASK_STATUS_TODO
		}
		s.push("status", taskMut(pb.Op_OP_UPDATE, t.ID, &pb.Task{Status: st}, "status"))
	case 5: // trash
		t, ok := s.pick(rt, "trash", live)
		if !ok {
			return
		}
		s.push("trash", trashMut(t.ID, uuid.New(), pb.Op_OP_DELETE))
	case 6: // restore or purge a trashed task
		t, ok := s.pick(rt, "trashed", func(t task.Task) bool { return !live(t) && t.TrashBatchID != nil })
		if !ok {
			return
		}
		op := pb.Op_OP_RESTORE
		if rapid.Bool().Draw(rt, "purge") {
			op = pb.Op_OP_PURGE
		}
		s.push("restore/purge", trashMut(t.ID, *t.TrashBatchID, op))
	case 7: // detach a later occurrence: a copy (kept or moved) and an exdate, one push
		t, ok := s.pick(rt, "detach", func(t task.Task) bool { _, ok := series.Of(t); return ok })
		if !ok {
			return
		}
		sr, _ := series.Of(t)
		d, ok := sr.After(sr.Anchor)
		if !ok {
			return
		}
		st := sr.Start(t, d)
		row := &pb.Task{ListId: t.ListID.String(), Title: "copy", Status: pb.TaskStatus_TASK_STATUS_TODO, SortKey: "a1",
			Reminders: drawKept(rt, t)}
		if st.AllDay {
			end := st.Day + recurrence.Day(sr.SpanDays)
			row.ScheduleKind, row.StartDate, row.EndDate = pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, st.Day.String(), end.String()
		} else {
			shift := time.Duration(rapid.SampledFrom([]int{0, 0, 90, -60}).Draw(rt, "shift")) * time.Minute
			row.ScheduleKind, row.Tz = pb.ScheduleKind_SCHEDULE_KIND_TIMED, t.TZ
			row.StartAt, row.EndAt = timestamppb.New(st.At.Add(shift)), timestamppb.New(st.End.Add(shift))
		}
		ex := append(dates(t.Exdates), d.String())
		sort.Strings(ex)
		s.push("detach", taskMut(pb.Op_OP_CREATE, uuid.New(), row, createPaths...),
			taskMut(pb.Op_OP_UPDATE, t.ID, &pb.Task{Exdates: ex}, "exdates"))
	case 8: // complete the current occurrence of a due series: it advances, a done copy is made
		t, ok := s.pick(rt, "advance", func(t task.Task) bool { sr, ok := series.Of(t); return ok && sr.Mode == task.RepeatDue })
		if !ok {
			return
		}
		sr, _ := series.Of(t)
		d, ok := sr.After(sr.Anchor)
		if !ok {
			return
		}
		st := sr.Start(t, d)
		row := &pb.Task{}
		if st.AllDay {
			row.StartDate, row.EndDate = st.Day.String(), (st.Day + recurrence.Day(sr.SpanDays)).String()
		} else {
			row.StartAt, row.EndAt = timestamppb.New(st.At), timestamppb.New(st.End)
		}
		done := &pb.Task{ListId: t.ListID.String(), Title: "done", Status: pb.TaskStatus_TASK_STATUS_DONE, SortKey: "a1",
			ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}
		s.push("advance", taskMut(pb.Op_OP_CREATE, uuid.New(), done, createPaths...),
			taskMut(pb.Op_OP_UPDATE, t.ID, row, "start_date", "end_date", "start_at", "end_at"))
	case 9: // the zone
		s.push("zone", settingsMut(s.e.settings, rapid.SampledFrom(propZones).Draw(rt, "zone")))
	default: // an unrelated edit
		t, ok := s.pick(rt, "title", live)
		if !ok {
			return
		}
		s.push("title", taskMut(pb.Op_OP_UPDATE, t.ID, &pb.Task{Title: rapid.StringMatching(`[a-z]{1,5}`).Draw(rt, "title")}, "title"))
	}
}

// drawKept is a detached copy's reminders: the series' (A9), or none.
func drawKept(rt *rapid.T, t task.Task) []*pb.Reminder {
	if !rapid.Bool().Draw(rt, "keep") {
		return nil
	}
	pt, err := entity.ToPBTask(t)
	if err != nil {
		panic(err)
	}
	return pt.Reminders
}

func dates(ds []task.Date) []string {
	out := make([]string, len(ds))
	for i, d := range ds {
		out[i] = d.String()
	}
	return out
}

// desired is every stored task's series.Desired at now against the stored rows.
func (s *propState) desired(now time.Time) []row {
	e := s.e
	rs, err := e.pool.Query(e.ctx, `SELECT * FROM task WHERE workspace_id = $1`, e.ws)
	if err != nil {
		e.t.Fatal(err)
	}
	tasks, err := pgx.CollectRows(rs, pgx.RowToStructByPos[q.Task])
	if err != nil {
		e.t.Fatal(err)
	}
	zoneName, err := q.New(e.pool).OwnerTimezone(e.ctx, pgu(e.ws))
	if err != nil {
		e.t.Fatal(err)
	}
	zone, _ := planner.LoadZone(zoneName)
	existing := map[uuid.UUID]map[string]series.Entry{}
	for _, r := range e.rows() {
		if existing[r.Task] == nil {
			existing[r.Task] = map[string]series.Entry{}
		}
		d, err := recurrence.ParseDay(r.Occurrence)
		if err != nil {
			e.t.Fatal(err)
		}
		existing[r.Task][r.Code] = series.Entry{Code: r.Code, Occurrence: d, FireAt: r.FireAt}
	}
	var out []row
	for _, tr := range tasks {
		t, err := entity.TaskFromDB(tr)
		if err != nil {
			e.t.Fatal(err)
		}
		for _, w := range series.Desired(t, zone, now, existing[t.ID]) {
			out = append(out, row{Task: t.ID, Code: w.Code, Occurrence: w.Occurrence.String(), FireAt: w.FireAt.UTC()})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Task != out[j].Task {
			return out[i].Task.String() < out[j].Task.String()
		}
		return out[i].Code < out[j].Code
	})
	return out
}

// rehook runs the hook once more, in its own transaction, over every stored
// task's post-image and a settings change.
func (s *propState) rehook() {
	e := s.e
	rs, err := e.pool.Query(e.ctx, `SELECT * FROM task WHERE workspace_id = $1`, e.ws)
	if err != nil {
		e.t.Fatal(err)
	}
	tasks, err := pgx.CollectRows(rs, pgx.RowToStructByPos[q.Task])
	if err != nil {
		e.t.Fatal(err)
	}
	changes := []engine.Change{{WorkspaceID: e.ws, Msg: &pb.Change{Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, EntityId: e.settings, Op: pb.Op_OP_UPDATE}}}
	for _, tr := range tasks {
		pt, err := entity.TaskToPB(tr)
		if err != nil {
			e.t.Fatal(err)
		}
		changes = append(changes, engine.Change{WorkspaceID: e.ws, Msg: &pb.Change{Entity: pb.EntityKind_ENTITY_KIND_TASK,
			EntityId: pt.Id, Op: pb.Op_OP_UPDATE, Row: &pb.Change_Task{Task: pt}}})
	}
	tx, err := e.pool.Begin(e.ctx)
	if err != nil {
		e.t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(e.ctx) }()
	if err := queue.New(e.clk.now).Hook(e.ctx, tx, changes); err != nil {
		e.t.Fatal(err)
	}
	if err := tx.Commit(e.ctx); err != nil {
		e.t.Fatal(err)
	}
}

func TestQueueProperty(t *testing.T) {
	t.Parallel()
	pool := dbtest.Pool(t)
	rapid.Check(t, func(rt *rapid.T) {
		e := newEnvIn(t, pool)
		s := &propState{e: e}
		steps := rapid.IntRange(5, 40).Draw(rt, "steps")
		for i := 0; i < steps; i++ {
			s.step(rt)
			// The clock only moves forward: often by minutes, now and then by days.
			adv := rapid.SampledFrom([]int{0, 1, 7, 45, 240, 1440, 4 * 1440}).Draw(rt, "advance")
			e.clk.set(e.clk.now().Add(time.Duration(adv) * time.Minute))
		}
		now := e.clk.now()
		got, want := e.rows(), s.desired(now)
		for i := range got {
			got[i].Claimed = false
		}
		propStats["final rows"] += len(got)
		for _, r := range got {
			if !r.FireAt.After(now) {
				propStats["final keep-due rows"]++
			}
		}
		if fmt.Sprint(got) != fmt.Sprint(want) {
			rt.Fatalf("queue != Desired at %v\n got %v\nwant %v", now, got, want)
		}
		s.rehook()
		if again := e.rows(); fmt.Sprint(again) != fmt.Sprint(got) {
			rt.Fatalf("the hook is not idempotent\nbefore %v\n after %v", got, again)
		}
	})
	keys := make([]string, 0, len(propStats))
	for k := range propStats {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		t.Logf("%-28s %d", k, propStats[k])
	}
	// Floors: every op family acked, and rows (keep-due ones too) to compare.
	for _, k := range []string{"acked create", "acked schedule", "acked reminders", "acked status", "acked trash",
		"acked restore/purge", "acked detach", "acked advance", "acked zone", "final rows", "final keep-due rows"} {
		if propStats[k] < 5 {
			t.Errorf("coverage: %q only %d times", k, propStats[k])
		}
	}
}

//go:build integration

package sync_test

import (
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"pgregory.net/rapid"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Reminders in the convergence test (M5c spec §9, ADR 0018): the generators,
// the server's "no schedule => no reminders" (O2) and "the other kind dropped"
// (A2) normalizations in the effect oracle and the coverage events. LWW is on
// the whole list, so the final row comparison needs nothing new.

// Coverage events of the reminders family (see TestConvergence's floors).
const (
	hitRemindersSet        = "reminders: acked UPDATE that sets reminders"
	hitRemindersNormalized = "reminders: a normalization dropped one"
)

// Candidates in canonical order (earliest fire first, A1), so any subset in
// index order is a valid list.
var (
	timedCandidates = []uint32{40320, 1440, 120, 60, 30, 15, 5, 0}
	dayCandidates   = [][2]uint32{{28, 540}, {7, 540}, {2, 540}, {1, 540}, {1, 1020}, {0, 0}, {0, 540}, {0, 1439}}
)

func pbBefore(min uint32) *pb.Reminder {
	return &pb.Reminder{Kind: &pb.Reminder_BeforeMin{BeforeMin: min}}
}
func pbDay(days, minute uint32) *pb.Reminder {
	return &pb.Reminder{Kind: &pb.Reminder_Day{Day: &pb.DayReminder{DaysBefore: days, Minute: minute}}}
}

// drawReminders draws a valid list (minLen-5 reminders) of the reminder kind
// that fits schedule kind k (all-day for anything but timed).
func drawReminders(rt *rapid.T, k pb.ScheduleKind, minLen int) []*pb.Reminder {
	n := len(dayCandidates)
	if k == pb.ScheduleKind_SCHEDULE_KIND_TIMED {
		n = len(timedCandidates)
	}
	idx := rapid.SliceOfNDistinct(rapid.IntRange(0, n-1), minLen, 5, rapid.ID[int]).Draw(rt, "reminders")
	picked := make([]bool, n)
	for _, i := range idx {
		picked[i] = true
	}
	var out []*pb.Reminder
	for i, ok := range picked {
		switch {
		case !ok:
		case k == pb.ScheduleKind_SCHEDULE_KIND_TIMED:
			out = append(out, pbBefore(timedCandidates[i]))
		default:
			out = append(out, pbDay(dayCandidates[i][0], dayCandidates[i][1]))
		}
	}
	return out
}

// otherKind is the scheduled kind that is not k.
func otherKind(k pb.ScheduleKind) pb.ScheduleKind {
	if k == pb.ScheduleKind_SCHEDULE_KIND_TIMED {
		return pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY
	}
	return pb.ScheduleKind_SCHEDULE_KIND_TIMED
}

// remindersFor is planner/task.Normalize's rule on the wire: none without a
// schedule, only the arms of the schedule's kind (nil when none is left).
func remindersFor(list []*pb.Reminder, k pb.ScheduleKind) []*pb.Reminder {
	var out []*pb.Reminder
	for _, r := range list {
		switch {
		case k == pb.ScheduleKind_SCHEDULE_KIND_TIMED && r.GetDay() == nil:
			out = append(out, r)
		case k == pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY && r.GetDay() != nil:
			out = append(out, r)
		}
	}
	return out
}

func sameReminders(a, b []*pb.Reminder) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if !proto.Equal(a[i], b[i]) {
			return false
		}
	}
	return true
}

// normalizeReminders applies remindersFor to a task row of the client's view,
// so the generators see what the server keeps.
func normalizeReminders(row proto.Message) {
	if t, ok := row.(*pb.Task); ok {
		t.Reminders = remindersFor(t.Reminders, t.ScheduleKind)
	}
}

// scheduledTargets are the live, scheduled tasks of the client's view (subtasks
// too: a dated subtask may have reminders, A10).
func scheduledTargets(rows map[string]proto.Message, tasks []string) []string {
	var out []string
	for _, id := range tasks {
		if rows[id].(*pb.Task).ScheduleKind != pb.ScheduleKind_SCHEDULE_KIND_NONE {
			out = append(out, id)
		}
	}
	return out
}

// drawScheduleOf draws a schedule of kind k (timed or all-day).
func drawScheduleOf(rt *rapid.T, k pb.ScheduleKind) schedule {
	if k == pb.ScheduleKind_SCHEDULE_KIND_TIMED {
		start := time.Date(2026, 12, 1, 6, 0, 0, 0, time.UTC).Add(time.Duration(rapid.IntRange(0, 5000).Draw(rt, "rsa")) * time.Minute)
		end := start.Add(time.Duration(rapid.IntRange(1, 600).Draw(rt, "rea")) * time.Minute)
		tz := rapid.SampledFrom([]string{"UTC", "Europe/Berlin", "America/New_York"}).Draw(rt, "rtz")
		return schedule{kind: k, startAt: timestamppb.New(start), endAt: timestamppb.New(end), tz: tz}
	}
	start := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC).AddDate(0, 0, rapid.IntRange(0, 60).Draw(rt, "rsd"))
	end := start.AddDate(0, 0, rapid.IntRange(0, 5).Draw(rt, "red"))
	return schedule{kind: k, startDate: start.Format(time.DateOnly), endDate: end.Format(time.DateOnly)}
}

// setReminders is the date panel's task.setReminders: an UPDATE masking only
// reminders on a scheduled task of the client's view, with a list of the view's
// kind, of the other kind (another device's schedule may have switched it; the
// server drops them) or none.
func (w *world) setReminders(rt *rapid.T, c *simClient, rows map[string]proto.Message, tasks []string) {
	targets := scheduledTargets(rows, tasks)
	if len(targets) == 0 {
		return
	}
	id := pick(rt, "remtask", targets)
	k := rows[id].(*pb.Task).ScheduleKind
	var list []*pb.Reminder
	switch rapid.IntRange(0, 3).Draw(rt, "remlist") {
	case 0, 1:
		list = drawReminders(rt, k, 0)
	case 2:
		list = drawReminders(rt, otherKind(k), 1)
	}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), &pb.Task{Reminders: list}, "reminders"))
}

// remindersKindSwitch is the web client's All day switch or a drag between the
// grid and the header (A2): the schedule and the new kind's reminders in one
// mutation; now and then the old kind's list rides along (dropped).
func (w *world) remindersKindSwitch(rt *rapid.T, c *simClient, rows map[string]proto.Message, tasks []string) {
	targets := scheduledTargets(rows, tasks)
	if len(targets) == 0 {
		return
	}
	id := pick(rt, "kstask", targets)
	from := rows[id].(*pb.Task).ScheduleKind
	to := otherKind(from)
	if rapid.IntRange(0, 3).Draw(rt, "kssame") == 0 {
		to = from // a move within the kind that also rewrites the list
	}
	t := &pb.Task{}
	drawScheduleOf(rt, to).apply(t)
	t.Reminders = drawReminders(rt, to, 0)
	if rapid.IntRange(0, 4).Draw(rt, "ksstale") == 0 {
		t.Reminders = drawReminders(rt, otherKind(to), 1)
	}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), t, append(append([]string{}, scheduleMask...), "reminders")...))
}

// clearDate unschedules a task, preferring one with reminders in the view: half
// the time writing reminders: [] explicitly as the web client's builders do,
// half the schedule paths only (an old client), which the server normalizes.
func (w *world) clearDate(rt *rapid.T, c *simClient, rows map[string]proto.Message, tasks []string) {
	targets := scheduledTargets(rows, tasks)
	var with []string
	for _, id := range targets {
		if len(rows[id].(*pb.Task).Reminders) > 0 {
			with = append(with, id)
		}
	}
	if len(with) > 0 && rapid.IntRange(0, 99).Draw(rt, "cdwith") < 80 {
		targets = with
	}
	if len(targets) == 0 {
		return
	}
	id := pick(rt, "cdtask", targets)
	paths := append([]string{}, scheduleMask...)
	if rapid.Bool().Draw(rt, "cdexplicit") {
		paths = append(paths, "reminders")
	}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), &pb.Task{ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}, paths...))
}

// checkMaskedReminders checks a masked reminders path of a task post-image: the
// patch's list as the post-image's schedule keeps it. It reports whether path
// was the reminders path.
func (w *world) checkMaskedReminders(rt *rapid.T, m *pb.Mutation, post *pb.Task, path, desc string) bool {
	if path != "reminders" {
		return false
	}
	patch := patchOf(m).(*pb.Task)
	want := remindersFor(patch.Reminders, post.ScheduleKind)
	if !sameReminders(post.Reminders, want) {
		rt.Fatalf("acked but reminders differ: patch %v, post-image %v: %s", patch, post, desc)
	}
	if len(want) < len(patch.Reminders) {
		w.hits[hitRemindersNormalized] = true
	}
	if m.Op == pb.Op_OP_UPDATE && len(post.Reminders) > 0 {
		w.hits[hitRemindersSet] = true
	}
	return true
}

// checkUnmaskedReminders checks the unmasked reminders of a task UPDATE: the
// previous list as the new schedule keeps it (all of it when the kind stayed).
// It reports whether name was the reminders field.
func (w *world) checkUnmaskedReminders(rt *rapid.T, prev, post *pb.Task, name, desc string) bool {
	if name != "reminders" {
		return false
	}
	want := remindersFor(prev.Reminders, post.ScheduleKind)
	if !sameReminders(post.Reminders, want) {
		rt.Fatalf("acked UPDATE changed the unmasked reminders: was %v, now %v: %s", prev, post, desc)
	}
	if len(want) < len(prev.Reminders) {
		w.hits[hitRemindersNormalized] = true
	}
	return true
}

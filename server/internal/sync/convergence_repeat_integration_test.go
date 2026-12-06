//go:build integration

package sync_test

import (
	"slices"
	"time"

	"google.golang.org/protobuf/proto"
	"pgregory.net/rapid"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Repeating tasks in the convergence test (spec M5b §7.3, ADR 0017): the
// generators, the server's "no schedule => no repeat" and "no rule => no
// exdates" normalizations in the effect oracle and the coverage events.

var repeatPaths = []string{"rrule", "repeat_mode", "exdates"}

// A few canonical rules per mode (completion mode takes only simple rules).
var (
	dueRules        = []string{"FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO,TH", "FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=5", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU"}
	completionRules = []string{"FREQ=DAILY;INTERVAL=2", "FREQ=WEEKLY;UNTIL=20271231", "FREQ=MONTHLY"}
)

// Coverage events of the repeat family (see TestConvergence's floors).
const (
	hitRepeatSet        = "repeat: acked UPDATE that sets a rule"
	hitRepeatNormalized = "repeat: a schedule cleared by an UPDATE cleared the rule"
	hitRepeatRace       = "repeat: a rule and a parent met in a merge (INVALID)"
	hitRepeatExdates    = "repeat: exdates met no rule in a merge (dropped)"
	hitRepeatPartial    = "repeat: a partial repeat UPDATE met another device's setRepeat (both acked)"
)

// subtaskRepeatRace is the reject a rule meeting a parent in a merge gets. The
// generators never nest a task that repeats in their view nor set a rule on a
// subtask, so it only comes from two devices racing (A6); it is the one
// INVALID the run tolerates.
const subtaskRepeatRace = "a subtask cannot repeat"

// drawRepeat draws a rule (or none), its mode and sorted, unique exdates.
func drawRepeat(rt *rapid.T) *pb.Task {
	t := &pb.Task{RepeatMode: pb.RepeatMode_REPEAT_MODE_DUE}
	switch rapid.IntRange(0, 3).Draw(rt, "repeatkind") {
	case 0:
		return t // does not repeat
	case 1:
		t.RepeatMode = pb.RepeatMode_REPEAT_MODE_COMPLETION
		t.Rrule = rapid.SampledFrom(completionRules).Draw(rt, "crule")
	default:
		t.Rrule = rapid.SampledFrom(dueRules).Draw(rt, "drule")
	}
	day := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	for range rapid.IntRange(0, 3).Draw(rt, "exdates") {
		day = day.AddDate(0, 0, rapid.IntRange(1, 9).Draw(rt, "exgap"))
		t.Exdates = append(t.Exdates, day.Format(time.DateOnly))
	}
	return t
}

// repeatTargets are the live, scheduled top-level tasks of the client's view.
func repeatTargets(rows map[string]proto.Message, tasks []string) []string {
	var out []string
	for _, id := range tasks {
		if t := rows[id].(*pb.Task); t.ParentTaskId == "" && t.ScheduleKind != pb.ScheduleKind_SCHEDULE_KIND_NONE {
			out = append(out, id)
		}
	}
	return out
}

// repeats reports whether the task repeats in the client's view (it must not be nested, A6).
func repeats(rows map[string]proto.Message, id string) bool {
	t, ok := rows[id].(*pb.Task)
	return ok && t.Rrule != ""
}

// setRepeat sets or clears the repeat of a top-level scheduled task, always
// masking the three fields together (like the web client's builders).
func (w *world) setRepeat(rt *rapid.T, c *simClient, rows map[string]proto.Message, tasks []string) {
	targets := repeatTargets(rows, tasks)
	if len(targets) == 0 {
		return
	}
	id := pick(rt, "rtask", targets)
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), drawRepeat(rt), repeatPaths...))
}

// skipRepeat is the web client's skip of an occurrence (and its undo): an
// UPDATE masking only exdates, the client's view's plus a later date. Merged
// after another device stopped the repeat it is dropped with the rule.
func (w *world) skipRepeat(rt *rapid.T, c *simClient, rows map[string]proto.Message, tasks []string) {
	var targets []string
	for _, id := range repeatTargets(rows, tasks) {
		if repeats(rows, id) {
			targets = append(targets, id)
		}
	}
	if len(targets) == 0 {
		return
	}
	id := pick(rt, "skiptask", targets)
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), &pb.Task{Exdates: skipExdates(rt, rows[id].(*pb.Task).Exdates)}, "exdates"))
}

// skipExdates is exdates plus a date after the last one (or in December 2026).
func skipExdates(rt *rapid.T, exdates []string) []string {
	day := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	if n := len(exdates); n > 0 {
		if last, err := time.Parse(time.DateOnly, exdates[n-1]); err == nil {
			day = last
		}
	}
	return append(slices.Clone(exdates), day.AddDate(0, 0, rapid.IntRange(1, 9).Draw(rt, "skipgap")).Format(time.DateOnly))
}

// advanceRepeat is the web client's advance of a COUNT series or its "All
// future" end (spec M5b §4.2): an UPDATE of rrule that also masks repeat_mode
// with the series' own mode (so a merge never pairs a rule with the other
// mode's), optionally with the schedule moved on.
func (w *world) advanceRepeat(rt *rapid.T, c *simClient, rows map[string]proto.Message, tasks []string) {
	var targets []string
	for _, id := range repeatTargets(rows, tasks) {
		if repeats(rows, id) {
			targets = append(targets, id)
		}
	}
	if len(targets) == 0 {
		return
	}
	id := pick(rt, "advtask", targets)
	w.enqueue(c, advanceMut(w, rt, id, rows[id].(*pb.Task).RepeatMode))
}

// advanceMut draws a rule of mode and, half the time, a December all-day schedule.
func advanceMut(w *world, rt *rapid.T, id string, mode pb.RepeatMode) *pb.Mutation {
	t := &pb.Task{RepeatMode: mode, Rrule: rapid.SampledFrom(dueRules).Draw(rt, "advrule")}
	if mode == pb.RepeatMode_REPEAT_MODE_COMPLETION {
		t.Rrule = rapid.SampledFrom(completionRules).Draw(rt, "advcrule")
	}
	paths := []string{"rrule", "repeat_mode"}
	if rapid.Bool().Draw(rt, "advschedule") {
		day := time.Date(2026, 12, rapid.IntRange(1, 28).Draw(rt, "advday"), 0, 0, 0, 0, time.UTC).Format(time.DateOnly)
		t.ScheduleKind, t.StartDate, t.EndDate = pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, day, day
		paths = append(paths, scheduleMask...)
	}
	return withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), t, paths...)
}

// repeatPartialRace makes a partial repeat UPDATE (a skip or an advance, as
// the web client writes them) meet another device's setRepeat in a merge, in
// either order: c creates a due series with BY parts and COUNT and syncs it, a
// second client learns it, then c stops the repeat or switches it to a simple
// completion rule while the other skips or advances. Both are acked (the
// generator's INVALID check): no merge leaves exdates without a rule nor a
// completion series with BY parts.
func (w *world) repeatPartialRace(rt *rapid.T, c *simClient, lists []string) {
	i := slices.Index(w.clients, c)
	d := w.clients[(i+1)%len(w.clients)]
	if len(lists) == 0 || !c.online || !d.online {
		return
	}
	id := w.id()
	t := &pb.Task{ListId: pick(rt, "prlist", lists), Title: "series", SortKey: sortKey(rt), Status: pb.TaskStatus_TASK_STATUS_TODO,
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, StartDate: "2026-12-07", EndDate: "2026-12-07",
		Rrule: "FREQ=WEEKLY;BYDAY=MO,TH;COUNT=5", RepeatMode: pb.RepeatMode_REPEAT_MODE_DUE}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_CREATE), t, append(append([]string{"list_id", "title", "sort_key", "status"}, scheduleMask...), repeatPaths...)...))
	c.created[id] = true
	w.doFlush(rt, c, 0)
	for w.pull(rt, d, 1000) {
	}
	row, ok := d.visible()[id].(*pb.Task)
	if !ok || row.Rrule == "" {
		return
	}
	set := &pb.Task{RepeatMode: pb.RepeatMode_REPEAT_MODE_DUE} // "Don't repeat": no rule, no exdates
	if rapid.Bool().Draw(rt, "prcompletion") {
		set = &pb.Task{RepeatMode: pb.RepeatMode_REPEAT_MODE_COMPLETION, Rrule: rapid.SampledFrom(completionRules).Draw(rt, "prcrule")}
	}
	stop := withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), set, repeatPaths...)
	w.enqueue(c, stop)
	partial := withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), &pb.Task{Exdates: skipExdates(rt, row.Exdates)}, "exdates")
	if rapid.Bool().Draw(rt, "pradvance") {
		partial = advanceMut(w, rt, id, row.RepeatMode)
	}
	w.enqueue(d, partial)
	first, second := c, d
	if rapid.Bool().Draw(rt, "prfirst") {
		first, second = d, c
	}
	w.doFlush(rt, first, 0)
	w.doFlush(rt, second, 0)
	acked := func(m *pb.Mutation) bool { r := w.seen[m.ClientMutId]; return r != nil && r.GetReject() == nil }
	if acked(stop) && acked(partial) {
		w.hits[hitRepeatPartial] = true
	}
}

// repeatScenario creates a repeating task, edits its exdates and then clears
// its schedule (the server clears the repeat with it) or nests a subtask under it.
func (w *world) repeatScenario(rt *rapid.T, c *simClient, lists []string) {
	if len(lists) == 0 {
		return
	}
	id := w.id()
	t := &pb.Task{ListId: pick(rt, "rlist", lists), Title: "r", SortKey: sortKey(rt), Status: pb.TaskStatus_TASK_STATUS_TODO,
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, StartDate: "2026-12-07", EndDate: "2026-12-07",
		Rrule: rapid.SampledFrom(dueRules).Draw(rt, "srule"), RepeatMode: pb.RepeatMode_REPEAT_MODE_DUE}
	paths := append([]string{"list_id", "title", "sort_key", "status"}, scheduleMask...)
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_CREATE), t, append(paths, repeatPaths...)...))
	c.created[id] = true
	c.recentT = append(c.recentT, id)
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), &pb.Task{Exdates: []string{"2026-12-10", "2026-12-14"}}, "exdates"))
	if rapid.Bool().Draw(rt, "runschedule") {
		w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE), &pb.Task{ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}, scheduleMask...))
		return
	}
	sub := w.id()
	st := &pb.Task{ListId: t.ListId, ParentTaskId: id, Title: "s", SortKey: sortKey(rt), Status: pb.TaskStatus_TASK_STATUS_TODO, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, sub, pb.Op_OP_CREATE), st, "list_id", "parent_task_id", "title", "sort_key", "status", "schedule_kind"))
	c.created[sub] = true
}

// repeatRace makes a rule and a parent meet in a merge (A6): c creates a dated
// top-level task and a would-be parent and syncs them, a second client learns
// both, then c sets a rule on the task while the other nests it; whichever
// arrives second is refused INVALID ("a subtask cannot repeat").
func (w *world) repeatRace(rt *rapid.T, c *simClient, lists []string) {
	i := slices.Index(w.clients, c)
	d := w.clients[(i+1)%len(w.clients)]
	if len(lists) == 0 || !c.online || !d.online {
		return
	}
	list := pick(rt, "racelist", lists)
	id, parent := w.id(), w.id()
	t := &pb.Task{ListId: list, Title: "race", SortKey: sortKey(rt), Status: pb.TaskStatus_TASK_STATUS_TODO,
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, StartDate: "2026-12-03", EndDate: "2026-12-03"}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_CREATE), t, append([]string{"list_id", "title", "sort_key", "status"}, scheduleMask...)...))
	p := &pb.Task{ListId: list, Title: "p", SortKey: sortKey(rt), Status: pb.TaskStatus_TASK_STATUS_TODO, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, parent, pb.Op_OP_CREATE), p, "list_id", "title", "sort_key", "status", "schedule_kind"))
	c.created[id], c.created[parent] = true, true
	w.doFlush(rt, c, 0)
	for w.pull(rt, d, 1000) {
	}
	rows := d.visible()
	if _, ok := rows[id]; !ok {
		return
	}
	if _, ok := rows[parent]; !ok {
		return
	}
	w.enqueue(c, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE),
		&pb.Task{Rrule: "FREQ=DAILY", RepeatMode: pb.RepeatMode_REPEAT_MODE_DUE}, repeatPaths...))
	w.enqueue(d, withTask(w.newMut(pb.EntityKind_ENTITY_KIND_TASK, id, pb.Op_OP_UPDATE),
		&pb.Task{ListId: rows[parent].(*pb.Task).ListId, ParentTaskId: parent}, "list_id", "parent_task_id"))
	first, second := c, d
	if rapid.Bool().Draw(rt, "racefirst") {
		first, second = d, c
	}
	w.doFlush(rt, first, 0)
	w.doFlush(rt, second, 0)
}

// normalizeRepeat is the server's "no schedule => no repeat" (A5) and "no
// rule => no exdates" on a row of the client's view (planner/task.Normalize),
// so the generators see what the web client's builders write explicitly.
func normalizeRepeat(row proto.Message) {
	t, ok := row.(*pb.Task)
	if !ok {
		return
	}
	if t.ScheduleKind == pb.ScheduleKind_SCHEDULE_KIND_NONE {
		t.Rrule, t.Exdates, t.RepeatMode = "", nil, pb.RepeatMode_REPEAT_MODE_DUE
	}
	if t.Rrule == "" {
		t.Exdates = nil
	}
}

// checkMaskedRepeat checks a masked repeat path of a task post-image: the
// patch, or cleared when the merge left the task unscheduled (exdates also
// when it left no rule). It reports whether path was a repeat path.
func (w *world) checkMaskedRepeat(rt *rapid.T, m *pb.Mutation, post *pb.Task, path, desc string) bool {
	if !slices.Contains(repeatPaths, path) {
		return false
	}
	patch := patchOf(m).(*pb.Task)
	want := &pb.Task{Rrule: patch.Rrule, RepeatMode: patch.RepeatMode, Exdates: patch.Exdates}
	if post.ScheduleKind == pb.ScheduleKind_SCHEDULE_KIND_NONE {
		want = &pb.Task{RepeatMode: pb.RepeatMode_REPEAT_MODE_DUE}
	}
	ok := true
	switch path {
	case "rrule":
		ok = post.Rrule == want.Rrule
		if ok && m.Op == pb.Op_OP_UPDATE && post.Rrule != "" {
			w.hits[hitRepeatSet] = true
		}
	case "repeat_mode":
		ok = post.RepeatMode == want.RepeatMode
	case "exdates":
		if post.Rrule == "" {
			want.Exdates = nil
			if len(patch.Exdates) > 0 {
				w.hits[hitRepeatExdates] = true
			}
		}
		ok = slices.Equal(post.Exdates, want.Exdates)
	}
	if !ok {
		rt.Fatalf("acked but %q differs: patch %v, post-image %v: %s", path, patch, post, desc)
	}
	return true
}

// checkUnmaskedRepeat checks an unmasked repeat field of a task UPDATE: kept,
// or cleared when the update left the task unscheduled (exdates also when it
// left no rule). It reports whether name was a repeat field.
func (w *world) checkUnmaskedRepeat(rt *rapid.T, prev, post *pb.Task, name, desc string) bool {
	if !slices.Contains(repeatPaths, name) {
		return false
	}
	if post.ScheduleKind != pb.ScheduleKind_SCHEDULE_KIND_NONE {
		same := map[string]bool{
			"rrule":       post.Rrule == prev.Rrule,
			"repeat_mode": post.RepeatMode == prev.RepeatMode,
			"exdates":     slices.Equal(post.Exdates, prev.Exdates) || (post.Rrule == "" && post.Exdates == nil),
		}
		if !same[name] {
			rt.Fatalf("acked UPDATE changed the unmasked %q: was %v, now %v: %s", name, prev, post, desc)
		}
		return true
	}
	if post.Rrule != "" || post.Exdates != nil || post.RepeatMode != pb.RepeatMode_REPEAT_MODE_DUE {
		rt.Fatalf("an unscheduled task kept its repeat: %v: %s", post, desc)
	}
	if prev.Rrule != "" {
		w.hits[hitRepeatNormalized] = true
	}
	return true
}

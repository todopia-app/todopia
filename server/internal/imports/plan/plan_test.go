package plan

import (
	"fmt"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/planner/tasktag"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

func in(c string, r model.Task) model.Task { r.Container = c; return r }

func TestPlanContainers(t *testing.T) {
	cs := []model.Container{
		{Key: "f:Home", Name: "Home"},
		{Key: "l:Home/Chores", Name: "Chores", Parent: "f:Home"},
		{Key: "l:/Work", Name: "Work"},
		{Key: "l:/Errands", Name: " Errands "},
		{Key: "l:Home/Garden", Name: "Garden", Parent: "f:Home"},
		{Key: "l:/Unused", Name: "Unused"},
	}
	s := snap(cs, row("in inbox"), in("l:Home/Chores", row("chore")), in("l:/Work", row("work")),
		in("l:/Errands", row("errand")), in("l:Home/Garden", row("weed")))
	st := baseState()
	st.Lists = append(st.Lists,
		List{ID: sid(2), Name: "  work ", SortKey: "V"},
		List{ID: sid(3), ParentID: ptr(sid(2)), Name: "Errands", SortKey: "z"}, // not at the same place
	)
	st.NewestListColor = "pink"
	p := build(t, s, st)

	top := planner.KeysAfter("V", 2) // Home and Errands, after the live top-level lists
	nested := planner.KeysAfter("", 2)
	home := listNamed(t, p, "Home")
	equal(t, "Home", []string{home.GetParentId(), home.GetColor(), home.GetSortKey()}, []string{"", list.NextHue("pink"), top[0]})
	chores, garden := listNamed(t, p, "Chores"), listNamed(t, p, "Garden")
	equal(t, "Chores", []string{chores.GetParentId(), chores.GetColor(), chores.GetSortKey()}, []string{home.GetId(), "neutral", nested[0]})
	errands := listNamed(t, p, "Errands")
	equal(t, "Errands", []string{errands.GetParentId(), errands.GetColor(), errands.GetSortKey()}, []string{"", "blue", top[1]})
	equal(t, "Garden", []string{garden.GetParentId(), garden.GetColor(), garden.GetSortKey()}, []string{home.GetId(), "green", nested[1]})
	m := creates(p, pb.EntityKind_ENTITY_KIND_LIST)[0]
	equal(t, "list mask", paths(m), []string{"name", "parent_id", "color", "emoji", "sort_key", "kind"})
	equal(t, "list kind", m.GetList().GetKind(), pb.ListKind_LIST_KIND_CUSTOM)
	equal(t, "list op", m.GetOp(), pb.Op_OP_CREATE)
	equal(t, "lists created", len(creates(p, pb.EntityKind_ENTITY_KIND_LIST)), 4)

	_, inbox := taskTitled(t, p, "in inbox")
	_, chore := taskTitled(t, p, "chore")
	_, work := taskTitled(t, p, "work")
	_, errand := taskTitled(t, p, "errand")
	equal(t, "task lists", []string{inbox.GetListId(), chore.GetListId(), work.GetListId(), errand.GetListId()},
		[]string{sid(1).String(), chores.GetId(), sid(2).String(), errands.GetId()})
	equal(t, "summary lists", p.Summary.Lists, []Named{
		{Name: "Inbox", Merged: true}, {Name: "Home"}, {Name: "Chores", Parent: "Home"}, {Name: "work", Merged: true},
		{Name: "Errands"}, {Name: "Garden", Parent: "Home"},
	})
	var keys []string
	for _, e := range p.Entities {
		if e.Kind == KindList {
			keys = append(keys, e.SourceKey)
		}
	}
	equal(t, "list entities", keys, []string{"f:Home", "l:Home/Chores", "l:/Errands", "l:Home/Garden"})
}

func TestPlanContainerEdges(t *testing.T) {
	deep := baseState()
	parent := (*uuid.UUID)(nil)
	for i := 1; i <= planner.MaxDepth; i++ { // a live chain of ten lists, the deepest named "Home"
		name := "level"
		if i == planner.MaxDepth {
			name = "Home"
		}
		deep.Lists = append(deep.Lists, List{ID: sid(100 + i), ParentID: parent, Name: name, SortKey: "V"})
		parent = ptr(sid(100 + i))
	}
	deep.KnownContainers = map[string]uuid.UUID{"f:Home": sid(100 + planner.MaxDepth), "l:/Gone": sid(999)}
	cs := []model.Container{
		{Key: "f:Home", Name: "Home"},
		{Key: "l:Home/Chores", Name: "Chores", Parent: "f:Home"},
		{Key: "l:/Gone", Name: "\x00  "},
		{Key: "l:/Long", Name: strings.Repeat("л", 210)},
	}
	p := build(t, snap(cs, in("l:Home/Chores", row("chore")), in("l:/Gone", row("gone")), in("l:/Long", row("long"))), deep)
	chores := listNamed(t, p, "Chores")
	equal(t, "a list under a folder at the deepest level goes to the top", chores.GetParentId(), "")
	listNamed(t, p, "Untitled list") // a stale known container falls back to a new list; a blank name is named
	equal(t, "a long name is cut", utf8.RuneCountInString(listNamed(t, p, strings.Repeat("л", 200)).GetName()), 200)
	equal(t, "summary", p.Summary.Lists[0], Named{Name: "Chores"})

	for name, c := range map[string]struct {
		s  model.Snapshot
		st State
	}{
		"an unknown container": {snap(nil, in("l:/Nowhere", row("x"))), baseState()},
		"an unknown parent":    {snap([]model.Container{{Key: "l:F/L", Name: "L", Parent: "f:F"}}, in("l:F/L", row("x"))), baseState()},
		"no inbox":             {snap(nil, row("x")), State{}},
		"a container loop":     {snap([]model.Container{{Key: "l:F/L", Name: "L", Parent: "l:F/L"}}, in("l:F/L", row("x"))), baseState()},
	} {
		if _, err := Build(c.s, c.st, newIDs()); err == nil {
			t.Errorf("%s: Build succeeded", name)
		}
	}
}

func TestPlanReimportRenamedList(t *testing.T) {
	st := baseState()
	st.Lists = append(st.Lists,
		List{ID: sid(2), Name: "Job", SortKey: "V"},  // the earlier run's "Work", renamed here
		List{ID: sid(3), Name: "Work", SortKey: "W"}, // the person's own list named "Work"
	)
	st.KnownContainers = map[string]uuid.UUID{"l:/Work": sid(2)}
	p := build(t, snap([]model.Container{{Key: "l:/Work", Name: "Work"}}, in("l:/Work", row("new in Work"))), st)
	_, tk := taskTitled(t, p, "new in Work")
	equal(t, "list", tk.GetListId(), sid(2).String())
	equal(t, "lists created", len(creates(p, pb.EntityKind_ENTITY_KIND_LIST)), 0)
	equal(t, "summary lists", p.Summary.Lists, []Named{{Name: "Job", Merged: true}})
}

func TestPlanStatus(t *testing.T) {
	open, done, wont, bare, early, note := row("open"), row("done"), row("wont"), row("bare"), row("early"), row("note")
	done.Status, done.Closed = model.StatusDone, t0.Add(48*time.Hour)
	wont.Status, wont.Closed = model.StatusWontDo, t0.Add(72*time.Hour)
	bare.Status = model.StatusDone
	early.Status, early.Closed = model.StatusDone, t0.Add(-time.Hour)
	note.Kind, note.Status = model.KindNote, model.StatusDone
	p := build(t, snap(nil, open, done, wont, bare, early, note), baseState())
	for _, c := range []struct {
		title  string
		status pb.TaskStatus
		closed time.Time
	}{
		{"open", pb.TaskStatus_TASK_STATUS_TODO, time.Time{}},
		{"done", pb.TaskStatus_TASK_STATUS_DONE, t0.Add(48 * time.Hour)},
		{"wont", pb.TaskStatus_TASK_STATUS_WONT_DO, t0.Add(72 * time.Hour)},
		{"bare", pb.TaskStatus_TASK_STATUS_DONE, t0},
		{"early", pb.TaskStatus_TASK_STATUS_DONE, t0},
		{"note", pb.TaskStatus_TASK_STATUS_NOTE, time.Time{}},
	} {
		m, tk := taskTitled(t, p, c.title)
		equal(t, c.title+" status", tk.GetStatus(), c.status)
		equal(t, c.title+" created_at", []any{hasPath(m, "created_at"), tk.GetCreatedAt().AsTime()}, []any{true, t0})
		equal(t, c.title+" completed_at masked", hasPath(m, "completed_at"), !c.closed.IsZero())
		if !c.closed.IsZero() {
			equal(t, c.title+" completed_at", tk.GetCompletedAt().AsTime(), c.closed)
		}
	}
	equal(t, "counts", p.Summary.Tasks, Counts{Open: 1, Done: 3, WontDo: 1, Notes: 1})

	zero := row("no history") // a creation time outside the wire's range is the server's now
	zero.Created, zero.Status = time.Time{}, model.StatusDone
	m, _ := taskTitled(t, build(t, snap(nil, zero), baseState()), "no history")
	equal(t, "no history masks", []bool{hasPath(m, "created_at"), hasPath(m, "completed_at")}, []bool{false, false})
}

func timedRow(title string, start time.Time, d time.Duration) model.Task {
	r := row(title)
	r.Schedule = model.Schedule{Kind: task.ScheduleTimed, Start: start, End: start.Add(d), Zone: "Europe/Berlin", NoDuration: d == 0}
	return r
}

func allDayRow(title string, start, end *task.Date) model.Task {
	r := row(title)
	r.Schedule = model.Schedule{Kind: task.ScheduleAllDay, StartDate: start, EndDate: end, Zone: "Europe/Berlin"}
	return r
}

func TestPlanSchedule(t *testing.T) {
	june := time.Date(2026, 6, 1, 7, 0, 0, 0, time.UTC)
	floating := timedRow("floating", time.Date(2026, 6, 1, 9, 0, 0, 0, time.UTC), time.Hour) // 09:00 on the wall
	floating.Schedule.Zone, floating.Schedule.Floating = "", true
	zoneless := timedRow("zoneless", june, time.Hour)
	zoneless.Schedule.Zone = ""
	instants := row("all-day instants") // 2026-05-14 00:00 to 2026-05-16 00:00 in Berlin (+02:00)
	instants.Schedule = model.Schedule{Kind: task.ScheduleAllDay, Start: time.Date(2026, 5, 13, 22, 0, 0, 0, time.UTC), End: time.Date(2026, 5, 15, 22, 0, 0, 0, time.UTC)}
	note := timedRow("dated note", june, time.Hour)
	note.Kind, note.Priority = model.KindNote, 3
	note.Reminders = []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 15}}
	note.Repeat = "FREQ=DAILY"
	prioNote := row("prio note")
	prioNote.Kind, prioNote.Priority = model.KindNote, 2
	backwards := allDayRow("backwards", date(2026, 3, 5), date(2026, 3, 1))
	noEnd := allDayRow("no end", date(2026, 3, 5), nil)
	odd := allDayRow("odd date", &task.Date{Year: 2026, Month: 2, Day: 30}, nil)
	far := timedRow("far", time.Date(9999, 12, 31, 23, 0, 0, 0, time.UTC), 2*time.Hour)
	far.Reminders = []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 15}}
	far.Repeat = "FREQ=DAILY"
	farDay := allDayRow("far day", date(9999, 12, 31), date(9999, 12, 31))
	farDay.Schedule.EndDate = &task.Date{Year: 10000, Month: 1, Day: 1}
	early := timedRow("early", time.Date(0, 1, 1, 0, 0, 0, 0, time.UTC), time.Hour)
	odd.Priority = 9
	s := snap(nil,
		timedRow("no duration", june, 0),
		timedRow("long", june, 20*24*time.Hour),
		timedRow("fortnight", june, 14*24*time.Hour),
		allDayRow("year+", date(2026, 1, 1), date(2027, 2, 4)),
		allDayRow("year", date(2026, 1, 1), date(2027, 1, 2)),
		floating, zoneless, instants, note, prioNote, backwards, noEnd, odd, far, farDay, early,
	)
	p := build(t, s, baseState())

	m, tk := taskTitled(t, p, "no duration")
	equal(t, "schedule mask", paths(m)[4:10], []string{"schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"})
	equal(t, "no duration", []any{tk.GetScheduleKind(), tk.GetStartAt().AsTime(), tk.GetEndAt().AsTime(), tk.GetTz()},
		[]any{pb.ScheduleKind_SCHEDULE_KIND_TIMED, june, june.Add(30 * time.Minute), "Europe/Berlin"})
	_, tk = taskTitled(t, p, "long")
	equal(t, "long", tk.GetEndAt().AsTime(), june.Add(14*24*time.Hour))
	equal(t, "long change", changesOf(p, "long"), []issue{{Code: model.CodeSpanCut, Detail: "20 days → 14 days"}})
	equal(t, "fortnight kept", changesOf(p, "fortnight"), []issue{})
	_, tk = taskTitled(t, p, "year+")
	equal(t, "year+", []string{tk.GetStartDate(), tk.GetEndDate(), tk.GetTz()}, []string{"2026-01-01", "2027-01-02", ""})
	equal(t, "year+ change", changesOf(p, "year+"), []issue{{Code: model.CodeSpanCut, Detail: "400 days → 367 days"}})
	_, tk = taskTitled(t, p, "year") // the domain's bound: the end 366 days after the start
	equal(t, "the bound kept", []string{tk.GetEndDate()}, []string{"2027-01-02"})
	equal(t, "the bound kept, no change", changesOf(p, "year"), []issue{})
	_, tk = taskTitled(t, p, "floating")
	equal(t, "floating", []any{tk.GetStartAt().AsTime(), tk.GetEndAt().AsTime(), tk.GetTz()},
		[]any{june, june.Add(time.Hour), "Europe/Berlin"})
	_, tk = taskTitled(t, p, "zoneless")
	equal(t, "zoneless", []any{tk.GetStartAt().AsTime(), tk.GetTz()}, []any{june, "Europe/Berlin"})
	_, tk = taskTitled(t, p, "all-day instants")
	equal(t, "all-day instants", []string{tk.GetStartDate(), tk.GetEndDate()}, []string{"2026-05-14", "2026-05-16"})
	m, tk = taskTitled(t, p, "dated note")
	equal(t, "dated note", []any{tk.GetScheduleKind(), tk.GetPriority(), tk.GetRrule(), len(tk.GetReminders()), hasPath(m, "start_at")},
		[]any{pb.ScheduleKind_SCHEDULE_KIND_NONE, uint32(0), "", 0, false})
	equal(t, "dated note change", changesOf(p, "dated note"), []issue{{Code: model.CodeNoteDateDropped, Detail: "date, reminders, repeat"}, {Code: model.CodeNotePriorityDropped, Detail: "high"}})
	equal(t, "prio note change", changesOf(p, "prio note"), []issue{{Code: model.CodeNotePriorityDropped, Detail: "medium"}})
	_, tk = taskTitled(t, p, "backwards")
	equal(t, "backwards", []string{tk.GetStartDate(), tk.GetEndDate()}, []string{"2026-03-05", "2026-03-05"})
	_, tk = taskTitled(t, p, "no end")
	equal(t, "no end", []string{tk.GetStartDate(), tk.GetEndDate()}, []string{"2026-03-05", "2026-03-05"})
	_, tk = taskTitled(t, p, "odd date")
	equal(t, "odd date", []any{tk.GetStartDate(), tk.GetPriority()}, []any{"2026-03-02", uint32(3)})
	for _, title := range []string{"far", "far day", "early"} {
		m, tk = taskTitled(t, p, title)
		equal(t, title, []any{tk.GetScheduleKind(), tk.GetRrule(), len(tk.GetReminders()), paths(m)[4]}, []any{pb.ScheduleKind_SCHEDULE_KIND_NONE, "", 0, "schedule_kind"})
	}
	equal(t, "far change", changesOf(p, "far"), []issue{{Code: model.CodeDateOutOfRange, Detail: "date, reminders, repeat"}})
	equal(t, "far day change", changesOf(p, "far day"), []issue{{Code: model.CodeDateOutOfRange, Detail: "date"}})

	st := baseState()
	st.DefaultDurationMin = 0 // no default: an hour, as the settings' own default
	_, tk = taskTitled(t, build(t, snap(nil, timedRow("no duration", june, 0)), st), "no duration")
	equal(t, "an hour", tk.GetEndAt().AsTime(), june.Add(time.Hour))
}

func TestPlanNoZone(t *testing.T) {
	june := time.Date(2026, 6, 1, 7, 0, 0, 0, time.UTC)
	timed := timedRow("timed", june, time.Hour)
	timed.Schedule.Zone = ""
	floating := timedRow("floating", june, time.Hour)
	floating.Schedule.Zone, floating.Schedule.Floating = "", true
	allDay := row("all-day")
	allDay.Schedule = model.Schedule{Kind: task.ScheduleAllDay, Start: time.Date(2026, 5, 13, 22, 0, 0, 0, time.UTC), End: time.Date(2026, 5, 13, 22, 0, 0, 0, time.UTC)}
	zoned := timedRow("zoned", june, time.Hour)
	repeat := timedRow("repeat", june, time.Hour)
	repeat.Schedule.Zone, repeat.Repeat, repeat.RepeatRaw = "", "FREQ=DAILY", "FREQ=DAILY"
	odd := timedRow("odd zone", june, time.Hour)
	odd.Schedule.Zone = "Mars/Olympus" // not the reader's, but a zone that does not load is unresolved
	for _, zone := range []string{"", "Mars/Olympus"} {
		st := baseState()
		st.Zone = zone
		p := build(t, snap(nil, timed, floating, allDay, zoned, repeat, odd, row("no date")), st)
		for _, title := range []string{"timed", "floating", "repeat", "odd zone"} {
			_, tk := taskTitled(t, p, title)
			equal(t, zone+" "+title, []any{tk.GetStartAt().AsTime(), tk.GetTz()}, []any{june, "UTC"})
			equal(t, zone+" "+title+" change", changesOf(p, title), []issue{{Code: model.CodeNoZone, Detail: "UTC"}})
		}
		_, tk := taskTitled(t, p, "all-day")
		equal(t, zone+" all-day", tk.GetStartDate(), "2026-05-13")
		equal(t, zone+" all-day change", changesOf(p, "all-day"), []issue{{Code: model.CodeNoZone, Detail: "UTC"}})
		_, tk = taskTitled(t, p, "repeat")
		equal(t, zone+" repeat", tk.GetRrule(), "FREQ=DAILY")
		_, tk = taskTitled(t, p, "zoned")
		equal(t, zone+" zoned", tk.GetTz(), "Europe/Berlin")
		equal(t, zone+" zoned change", changesOf(p, "zoned"), []issue{})
		equal(t, zone+" no date", changesOf(p, "no date"), []issue{})
	}
}

func TestPlanReminders(t *testing.T) {
	june := time.Date(2026, 6, 1, 7, 0, 0, 0, time.UTC)
	timed := timedRow("timed", june, time.Hour)
	for _, b := range []int{50000, 1440, 120, 60, 30, 15, 0, -5} { // canonical: the earliest fire first
		timed.Reminders = append(timed.Reminders, reminder.Reminder{Kind: reminder.Timed, BeforeMin: b})
	}
	timed.Reminders = append(timed.Reminders, reminder.Reminder{Kind: reminder.AllDay, Minute: 540})
	allDay := allDayRow("all-day", date(2026, 6, 1), date(2026, 6, 1))
	allDay.Reminders = []reminder.Reminder{
		{Kind: reminder.AllDay, DaysBefore: 29, Minute: 540}, {Kind: reminder.AllDay, DaysBefore: 1, Minute: 2000},
		{Kind: reminder.AllDay, DaysBefore: 0, Minute: 540}, {Kind: reminder.AllDay, DaysBefore: 0, Minute: 540},
		{Kind: reminder.AllDay, DaysBefore: -1, Minute: 540},
	}
	none := row("none")
	none.Reminders = []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 15}}
	p := build(t, snap(nil, timed, allDay, none), baseState())

	m, tk := taskTitled(t, p, "timed")
	var got []uint32
	for _, r := range tk.GetReminders() {
		got = append(got, r.GetBeforeMin())
	}
	equal(t, "timed", got, []uint32{1440, 120, 60, 30, 15})
	equal(t, "masked", hasPath(m, "reminders"), true)
	equal(t, "timed changes", changesOf(p, "timed"), []issue{
		{Code: model.CodeReminderDropped, Detail: "b50000: more than 28 days before"},
		{Code: model.CodeReminderDropped, Detail: "b-5: after the start"},
		{Code: model.CodeReminderDropped, Detail: "d0m540: of another kind"},
		{Code: model.CodeReminderDropped, Detail: "b0: more than 5"},
	})
	_, tk = taskTitled(t, p, "all-day")
	equal(t, "all-day", []uint32{tk.GetReminders()[0].GetDay().GetDaysBefore(), tk.GetReminders()[0].GetDay().GetMinute(), uint32(len(tk.GetReminders()))}, []uint32{0, 540, 1})
	equal(t, "all-day changes", changesOf(p, "all-day"), []issue{
		{Code: model.CodeReminderDropped, Detail: "d29m540: more than 28 days before"},
		{Code: model.CodeReminderDropped, Detail: "d1m2000: not a time of day"},
		{Code: model.CodeReminderDropped, Detail: "d-1m540: after the start"},
	})
	m, _ = taskTitled(t, p, "none")
	equal(t, "none", hasPath(m, "reminders"), false)
	equal(t, "none changes", changesOf(p, "none"), []issue{{Code: model.CodeReminderDropped, Detail: "b15: no date"}})
}

func TestPlanRepeat(t *testing.T) {
	june := time.Date(2026, 6, 1, 7, 0, 0, 0, time.UTC)
	series := timedRow("series", june, time.Hour)
	series.Repeat, series.RepeatRaw = "FREQ=WEEKLY;BYDAY=TU,FR", "FREQ=WEEKLY;WKST=MO;INTERVAL=1;BYDAY=TU,FR"
	occurrence := series
	occurrence.Title, occurrence.Key, occurrence.Status, occurrence.Closed = "occurrence", "t:occurrence", model.StatusDone, june
	zoneless := timedRow("zoneless", june, time.Hour)
	zoneless.Schedule.Zone = ""
	zoneless.Repeat, zoneless.RepeatRaw = "FREQ=DAILY;UNTIL=20261231", "FREQ=DAILY;UNTIL=20261231T230000Z"
	sub := timedRow("sub", june, time.Hour)
	sub.ParentKey, sub.Repeat = "t:series", "FREQ=DAILY"
	undated := row("undated")
	undated.Repeat, undated.RepeatRaw = "FREQ=DAILY", "FREQ=DAILY"
	bad := timedRow("bad", june, time.Hour)
	bad.Repeat = "FREQ=HOURLY"
	badRaw := timedRow("bad raw", june, time.Hour)
	badRaw.Schedule.Zone, badRaw.Repeat, badRaw.RepeatRaw = "", "FREQ=DAILY", "FREQ=HOURLY"
	p := build(t, snap(nil, series, occurrence, zoneless, sub, undated, bad, badRaw), baseState())

	m, tk := taskTitled(t, p, "series")
	equal(t, "series", []any{tk.GetRrule(), tk.GetRepeatMode(), hasPath(m, "rrule"), hasPath(m, "repeat_mode")},
		[]any{"FREQ=WEEKLY;BYDAY=TU,FR", pb.RepeatMode_REPEAT_MODE_DUE, true, true})
	m, tk = taskTitled(t, p, "occurrence")
	equal(t, "occurrence", []any{tk.GetRrule(), hasPath(m, "rrule")}, []any{"", false})
	equal(t, "occurrence changes", changesOf(p, "occurrence"), []issue{})
	_, tk = taskTitled(t, p, "zoneless")
	equal(t, "zoneless UNTIL in the user's zone", tk.GetRrule(), "FREQ=DAILY;UNTIL=20270101")
	_, tk = taskTitled(t, p, "sub")
	equal(t, "a subtask repeats (ADR 0068)", []any{tk.GetRrule(), tk.GetParentTaskId() != "", changesOf(p, "sub")}, []any{"FREQ=DAILY", true, []issue{}})
	for title, detail := range map[string]string{"undated": "no date", "bad": "FREQ=HOURLY", "bad raw": "FREQ=HOURLY"} {
		_, tk = taskTitled(t, p, title)
		equal(t, title, tk.GetRrule(), "")
		equal(t, title+" changes", changesOf(p, title), []issue{{Code: model.CodeRepeatUnsupported, Detail: detail}})
	}
}

func TestPlanTags(t *testing.T) {
	a, b, c := row("a"), row("b"), row("c")
	long := strings.Repeat("x", 70)
	a.Tags = []string{"home", "deep work", " \x00 ", long, "Deep-Work"}
	b.Tags = []string{"deep   work", "HOME"}
	st := baseState()
	st.Tags = []Tag{{ID: sid(20), Name: "Home", SortKey: "V"}, {ID: sid(21), Name: "z", SortKey: "Z"}}
	st.NewestTagColor = "red"
	p := build(t, snap(nil, a, b, c), st)

	tags := creates(p, pb.EntityKind_ENTITY_KIND_TAG)
	keys := planner.KeysAfter("Z", 2)
	equal(t, "tags", len(tags), 2)
	equal(t, "deep-work", []string{tags[0].GetTag().GetName(), tags[0].GetTag().GetColor(), tags[0].GetTag().GetSortKey()}, []string{"deep-work", "orange", keys[0]})
	equal(t, "cut", []string{tags[1].GetTag().GetName(), tags[1].GetTag().GetColor(), tags[1].GetTag().GetSortKey()}, []string{long[:64], "purple", keys[1]})
	equal(t, "tag mask", paths(tags[0]), []string{"name", "color", "sort_key"})
	equal(t, "a changes", changesOf(p, "a"), []issue{
		{Code: model.CodeTagRenamed, Detail: "deep work → deep-work"},
		{Code: model.CodeTagDropped, Detail: "  "},
		{Code: model.CodeTagCut, Detail: long[:64]},
	})
	equal(t, "b changes", changesOf(p, "b"), []issue{{Code: model.CodeTagRenamed, Detail: "deep   work → deep-work"}})

	_, ta := taskTitled(t, p, "a")
	_, tb := taskTitled(t, p, "b")
	aID, bID := uuid.MustParse(ta.GetId()), uuid.MustParse(tb.GetId())
	deep, cut := uuid.MustParse(tags[0].GetId()), uuid.MustParse(tags[1].GetId())
	var links [][2]string
	for _, m := range creates(p, pb.EntityKind_ENTITY_KIND_TASK_TAG) {
		l := m.GetTaskTag()
		if m.GetId() != l.GetId() || paths(m)[0] != "task_id" || paths(m)[1] != "tag_id" {
			t.Errorf("link mutation %v", m)
		}
		links = append(links, [2]string{l.GetId(), l.GetTaskId() + " " + l.GetTagId()})
	}
	pair := func(task, tag uuid.UUID) [2]string {
		return [2]string{tasktag.LinkID(task, tag).String(), task.String() + " " + tag.String()}
	}
	equal(t, "links", links, [][2]string{pair(aID, sid(20)), pair(aID, deep), pair(aID, cut), pair(bID, deep), pair(bID, sid(20))})
	equal(t, "summary tags", p.Summary.Tags, []Named{{Name: "Home", Merged: true}, {Name: "deep-work"}, {Name: long[:64]}})
	var tagKeys []string
	for _, e := range p.Entities {
		if e.Kind == KindTag {
			tagKeys = append(tagKeys, e.SourceKey)
		}
	}
	equal(t, "tag entities", tagKeys, []string{"g:deep-work", "g:" + long[:64]})
}

func TestPlanOrder(t *testing.T) {
	a, b, c, d := row("a"), row("b"), row("c"), row("d")
	a.Order, b.Order, c.Order, d.Order = 5, -3, 5, 5
	c.Created = t0.Add(-time.Hour)
	k := row("under known")
	k.ParentKey = "t:old parent"
	st := baseState()
	st.Known = map[string]uuid.UUID{"t:old parent": sid(50)}
	var asked []string
	st.LastKey = func(l uuid.UUID, parent *uuid.UUID) string {
		if parent != nil {
			asked = append(asked, l.String()+" "+parent.String())
			return "X"
		}
		asked = append(asked, l.String())
		return "V"
	}
	p := build(t, snap(nil, a, b, c, d, k), st)
	keys := planner.KeysAfter("V", 4)
	var got []string
	for _, m := range creates(p, pb.EntityKind_ENTITY_KIND_TASK) {
		got = append(got, m.GetTask().GetTitle()+" "+m.GetTask().GetSortKey())
	}
	equal(t, "order", got, []string{"b " + keys[0], "c " + keys[1], "a " + keys[2], "d " + keys[3], "under known " + planner.KeysAfter("X", 1)[0]})
	equal(t, "asked", asked, []string{sid(1).String(), uuid.Nil.String() + " " + sid(50).String()})
	_, tk := taskTitled(t, p, "under known")
	equal(t, "under known", tk.GetParentTaskId(), sid(50).String())

	st.LastKey = func(uuid.UUID, *uuid.UUID) string { return "bad-key" } // an invalid key counts as none
	_, tk = taskTitled(t, build(t, snap(nil, a), st), "a")
	equal(t, "invalid last", tk.GetSortKey(), planner.KeysAfter("", 1)[0])
}

func chain(n int, prefix string) []model.Task {
	var out []model.Task
	for i := 1; i <= n; i++ {
		r := row(prefix + string(rune('a'+i-1)))
		if i > 1 {
			r.ParentKey = out[i-2].Key
		}
		out = append(out, r)
	}
	return out
}

func TestPlanHierarchy(t *testing.T) {
	child, parent := row("child"), row("parent")
	child.ParentKey = parent.Key
	orphan := row("orphan")
	orphan.ParentKey = "t:nope"
	loopA, loopB := row("loop a"), row("loop b")
	loopA.ParentKey, loopB.ParentKey = loopB.Key, loopA.Key
	deep := chain(12, "d") // da … dl: dk and dl beyond the tenth level
	deep[9].Kind = model.KindTask
	deep[9].Items = []model.Item{{Title: "deep item"}}
	check := row("checklist")
	check.Status, check.Closed = model.StatusDone, t0.Add(time.Hour)
	check.Items = []model.Item{{Title: "first", Done: true}, {Title: "second"}}
	checkOpen := row("open checklist")
	checkOpen.Items = []model.Item{{Title: "done item", Done: true}}
	elsewhere := in("l:/Work", row("elsewhere")) // a child in another list than its parent lands in the parent's
	elsewhere.ParentKey = parent.Key
	ts := append([]model.Task{child, parent, orphan, loopA, loopB, check, checkOpen, elsewhere}, deep...)
	p := build(t, snap([]model.Container{{Key: "l:/Work", Name: "Work"}}, ts...), baseState())

	order := map[string]int{}
	ids := map[string]string{}
	for i, m := range creates(p, pb.EntityKind_ENTITY_KIND_TASK) {
		order[m.GetTask().GetTitle()] = i
		ids[m.GetTask().GetTitle()] = m.GetTask().GetId()
	}
	if order["parent"] > order["child"] {
		t.Errorf("the parent comes after its child")
	}
	m, tk := taskTitled(t, p, "child")
	equal(t, "child", []any{tk.GetParentTaskId(), hasPath(m, "parent_task_id")}, []any{ids["parent"], true})
	_, tk = taskTitled(t, p, "elsewhere")
	equal(t, "elsewhere", []string{tk.GetParentTaskId(), tk.GetListId()}, []string{ids["parent"], sid(1).String()})
	equal(t, "no Work list", len(creates(p, pb.EntityKind_ENTITY_KIND_LIST)), 0)
	m, tk = taskTitled(t, p, "orphan")
	equal(t, "orphan", []any{tk.GetParentTaskId(), hasPath(m, "parent_task_id")}, []any{"", false})
	equal(t, "orphan changes", changesOf(p, "orphan"), []issue{{Code: model.CodeParentMissing, Detail: "parent is not in the file"}})
	equal(t, "loop", changesOf(p, "loop b"), []issue{{Code: model.CodeParentMissing, Detail: "parent loops back"}})
	_, tk = taskTitled(t, p, "loop a")
	equal(t, "loop a", tk.GetParentTaskId(), ids["loop b"])

	for _, title := range []string{"dk", "dl"} {
		_, tk = taskTitled(t, p, title)
		equal(t, title, tk.GetParentTaskId(), ids["di"])
		equal(t, title+" changes", changesOf(p, title), []issue{{Code: model.CodeDepthCapped, Detail: "attached at level 10"}})
	}
	_, tk = taskTitled(t, p, "dj")
	equal(t, "dj", tk.GetParentTaskId(), ids["di"])
	_, tk = taskTitled(t, p, "deep item")
	equal(t, "deep item", tk.GetParentTaskId(), ids["di"])
	equal(t, "dj changes", changesOf(p, "dj"), []issue{{Code: model.CodeDepthCapped, Detail: "checklist items attached at level 10"}})

	var items []string
	for _, m := range creates(p, pb.EntityKind_ENTITY_KIND_TASK) {
		if m.GetTask().GetParentTaskId() == ids["checklist"] {
			items = append(items, m.GetTask().GetTitle())
		}
	}
	equal(t, "items", items, []string{"first", "second"})
	m, tk = taskTitled(t, p, "first")
	equal(t, "first", []any{tk.GetStatus(), tk.GetCompletedAt().AsTime(), tk.GetCreatedAt().AsTime(), hasPath(m, "completed_at")},
		[]any{pb.TaskStatus_TASK_STATUS_DONE, t0.Add(time.Hour), t0, true})
	first := tk.GetSortKey()
	m, tk = taskTitled(t, p, "second")
	equal(t, "second", []any{tk.GetStatus(), hasPath(m, "completed_at"), tk.GetSortKey() > first}, []any{pb.TaskStatus_TASK_STATUS_TODO, false, true})
	_, tk = taskTitled(t, p, "done item")
	equal(t, "done item", tk.GetCompletedAt().AsTime(), t0)
	equal(t, "counts", p.Summary.Tasks, Counts{Open: 19, Done: 1, Subtasks: 2 + 11 + 1 + 4, ChecklistItems: 4})
	equal(t, "item entity", p.Entities[len(p.Entities)-1].Kind, KindTask)
}

func TestPlanWatermark(t *testing.T) {
	old, older := row("old"), row("older")
	older.Created = t0.Add(-time.Hour)
	newKnown, newGone, newTop := row("new known"), row("new gone"), row("new top")
	newKnown.ParentKey, newGone.ParentKey = old.Key, older.Key
	for _, r := range []*model.Task{&newKnown, &newGone, &newTop} {
		r.Created = t0.Add(time.Second)
	}
	newTop.Created = t0.Add(time.Minute)
	st := baseState()
	st.Watermark = t0
	st.Known = map[string]uuid.UUID{old.Key: sid(60)}
	s := snap(nil, old, older, newKnown, newGone, newTop)
	s.Skips = []model.Issue{{Line: 2, Code: model.CodeMalformedRow, Detail: "bad"}}
	s.Rows++
	p := build(t, s, st)

	equal(t, "already imported", p.Summary.AlreadyImported, 2)
	// Counted, not listed: a re-import's summary does not carry every old row.
	equal(t, "skips", issues(p.Summary.Skips), []issue{{Code: model.CodeMalformedRow, Detail: "bad"}})
	equal(t, "watermark", p.Summary.Watermark, t0.Add(time.Minute))
	_, tk := taskTitled(t, p, "new known")
	equal(t, "new known", tk.GetParentTaskId(), sid(60).String())
	_, tk = taskTitled(t, p, "new gone")
	equal(t, "new gone", tk.GetParentTaskId(), "")
	equal(t, "new gone changes", changesOf(p, "new gone"), []issue{{Code: model.CodeParentMissing, Detail: "parent was imported before and is gone"}})
	equal(t, "tasks", len(creates(p, pb.EntityKind_ENTITY_KIND_TASK)), 3)
	equal(t, "rows", p.Summary.Rows, 6)
}

// TestPlanWithoutCreationTimes: a source that does not say when a task was made (the Todoist
// files) is recognised by its keys, the watermark of nothing changing it.
func TestPlanWithoutCreationTimes(t *testing.T) {
	bare := func(title, file string, line int) model.Task {
		r := row(title)
		r.Created, r.File, r.Line = time.Time{}, file, line
		return r
	}
	old, deleted, fresh := bare("old", "Work", 9), bare("deleted here", "Work", 3), bare("fresh", "Home", 5)
	under, orphan := bare("under old", "Work", 4), bare("under deleted", "Work", 2)
	under.ParentKey, orphan.ParentKey = old.Key, deleted.Key
	fresh.Reminders = []reminder.Reminder{{Kind: reminder.Timed}} // without a date: a change
	st := baseState()
	st.Watermark = t0
	st.Imported = map[string]bool{old.Key: true, deleted.Key: true}
	st.Known = map[string]uuid.UUID{old.Key: sid(60)}
	p := build(t, snap(nil, old, deleted, under, orphan, fresh), st)

	equal(t, "already imported", p.Summary.AlreadyImported, 2)
	equal(t, "watermark", p.Summary.Watermark.IsZero(), true)
	equal(t, "tasks", len(creates(p, pb.EntityKind_ENTITY_KIND_TASK)), 3)
	m, tk := taskTitled(t, p, "under old")
	equal(t, "under old", tk.GetParentTaskId(), sid(60).String())
	equal(t, "created_at is left to the server", []any{hasPath(m, "created_at"), tk.GetCreatedAt() == nil}, []any{false, true})
	_, tk = taskTitled(t, p, "under deleted")
	equal(t, "under deleted", tk.GetParentTaskId(), "")
	// Issues go by file, then by line.
	var at []string
	for _, i := range p.Summary.Changes {
		at = append(at, fmt.Sprintf("%s:%d %s", i.File, i.Line, i.Code))
	}
	equal(t, "changes", at, []string{"Home:5 " + model.CodeReminderDropped, "Work:2 " + model.CodeParentMissing})

	// All of it once imported: nothing is planned.
	for _, r := range []model.Task{under, orphan, fresh} {
		st.Imported[r.Key] = true
	}
	p = build(t, snap(nil, old, deleted, under, orphan, fresh), st)
	equal(t, "again", []int{p.Summary.AlreadyImported, len(p.Mutations)}, []int{5, 0})
}

func TestPlanBounds(t *testing.T) {
	long := row(strings.Repeat("é", 501))
	desc := row("desc")
	desc.Description = strings.Repeat("a", 100*1024-1) + "é" + "tail" // é straddles the limit
	dirty := row("dir\x00ty \xff")
	dirty.Description = "\x00"
	item := row("with item")
	item.Items = []model.Item{{Title: strings.Repeat("i", 600)}}
	p := build(t, snap(nil, long, desc, dirty, item), baseState())

	_, tk := taskTitled(t, p, strings.Repeat("é", 500))
	equal(t, "title", utf8.RuneCountInString(tk.GetTitle()), 500)
	equal(t, "title change", changesOf(p, strings.Repeat("é", 501)), []issue{{Code: model.CodeTitleCut, Detail: "501 characters"}})
	_, tk = taskTitled(t, p, "desc")
	equal(t, "description", []any{len(tk.GetDescriptionMd()), utf8.ValidString(tk.GetDescriptionMd())}, []any{100*1024 - 1, true})
	equal(t, "description change", changesOf(p, "desc"), []issue{{Code: model.CodeDescriptionCut, Detail: "102405 bytes"}})
	m, _ := taskTitled(t, p, "dirty \uFFFD")
	equal(t, "an empty description is not masked", hasPath(m, "description_md"), false)
	taskTitled(t, p, strings.Repeat("i", 500))
	equal(t, "item change", changesOf(p, "with item"), []issue{{Code: model.CodeTitleCut, Detail: "checklist item, 600 characters"}})
}

func TestPlanMergeNested(t *testing.T) {
	st := baseState()
	st.Lists = []List{{ID: sid(2), Name: "Home", SortKey: "V"}, {ID: sid(3), ParentID: ptr(sid(2)), Name: "chores", SortKey: "V"}} // no Inbox listed
	cs := []model.Container{{Key: "f:Home", Name: "Home"}, {Key: "l:Home/Chores", Name: "Chores", Parent: "f:Home"}}
	p := build(t, snap(cs, row("in inbox"), in("l:Home/Chores", row("chore"))), st)
	equal(t, "lists created", len(creates(p, pb.EntityKind_ENTITY_KIND_LIST)), 0)
	_, tk := taskTitled(t, p, "chore")
	equal(t, "chore", tk.GetListId(), sid(3).String())
	equal(t, "summary lists", p.Summary.Lists, []Named{{Name: "Inbox", Merged: true}, {Name: "chores", Parent: "Home", Merged: true}})
}

func TestPlanKnownDepth(t *testing.T) {
	st := baseState()
	st.Watermark = t0
	old := chain(3, "o") // oa ⊃ ob ⊃ oc in the file, imported before
	st.Known = map[string]uuid.UUID{old[0].Key: sid(200), old[1].Key: sid(201), old[2].Key: sid(202)}
	levels := map[uuid.UUID]int{sid(200): 7, sid(201): 9, sid(202): 10} // moved deeper here since
	st.KnownDepth = func(id uuid.UUID) int { return levels[id] }
	newer := func(title, parent string) model.Task {
		r := row(title)
		r.Created, r.ParentKey = t0.Add(time.Second), parent
		return r
	}
	child, grand := newer("child", old[1].Key), newer("grandchild", "t:child")
	under10, outside := newer("under the tenth", old[2].Key), newer("outside", "t:not in file")
	st.Known["t:not in file"] = sid(203)
	levels[sid(203)] = 10
	p := build(t, snap(nil, append(old, child, grand, under10, outside)...), st)

	_, tk := taskTitled(t, p, "child")
	equal(t, "child at level 10", tk.GetParentTaskId(), sid(201).String())
	equal(t, "child changes", changesOf(p, "child"), []issue{})
	_, tk = taskTitled(t, p, "grandchild")
	equal(t, "grandchild capped", tk.GetParentTaskId(), sid(201).String())
	equal(t, "grandchild changes", changesOf(p, "grandchild"), []issue{{Code: model.CodeDepthCapped, Detail: "attached at level 10"}})
	_, tk = taskTitled(t, p, "under the tenth") // oc is full: ob (level 9) takes it
	equal(t, "under the tenth", tk.GetParentTaskId(), sid(201).String())
	equal(t, "under the tenth changes", changesOf(p, "under the tenth"), []issue{{Code: model.CodeDepthCapped, Detail: "attached at level 10"}})
	_, tk = taskTitled(t, p, "outside")
	equal(t, "outside", tk.GetParentTaskId(), "")
	equal(t, "outside changes", changesOf(p, "outside"), []issue{{Code: model.CodeDepthCapped, Detail: "attached at the top level"}})

	levels[sid(201)] = 10 // ob is full too: oa (level 7) takes it
	p = build(t, snap(nil, append(old, under10)...), st)
	_, tk = taskTitled(t, p, "under the tenth")
	equal(t, "oa", tk.GetParentTaskId(), sid(200).String())
	equal(t, "oa changes", changesOf(p, "under the tenth"), []issue{{Code: model.CodeDepthCapped, Detail: "attached at level 8"}})
	levels[sid(200)] = 10 // no ancestor with room: the top level
	_, tk = taskTitled(t, build(t, snap(nil, append(old, under10)...), st), "under the tenth")
	equal(t, "nowhere", tk.GetParentTaskId(), "")

	st.KnownDepth = nil // counts as the top level
	_, tk = taskTitled(t, build(t, snap(nil, append(old, under10)...), st), "under the tenth")
	equal(t, "no depths", tk.GetParentTaskId(), sid(202).String())
	delete(st.Known, old[2].Key)
	p = build(t, snap(nil, append(old, under10)...), st)
	equal(t, "gone", changesOf(p, "under the tenth"), []issue{{Code: model.CodeParentMissing, Detail: "parent was imported before and is gone"}})
}

func TestPlanNoListForKnownChildren(t *testing.T) {
	st := baseState()
	st.Known = map[string]uuid.UUID{"t:old": sid(50)}
	cs := []model.Container{{Key: "l:/Elsewhere", Name: "Elsewhere"}, {Key: "l:/Both", Name: "Both"}}
	alone, withRow, direct := in("l:/Elsewhere", row("alone")), in("l:/Both", row("with row")), in("l:/Both", row("direct"))
	alone.ParentKey, withRow.ParentKey = "t:old", "t:old"
	p := build(t, snap(cs, alone, withRow, direct), st)
	equal(t, "lists", p.Summary.Lists, []Named{{Name: "Both"}})
	both := listNamed(t, p, "Both")
	_, tk := taskTitled(t, p, "alone")
	equal(t, "alone", []string{tk.GetListId(), tk.GetParentTaskId()}, []string{sid(1).String(), sid(50).String()})
	_, tk = taskTitled(t, p, "with row")
	equal(t, "with row", tk.GetListId(), both.GetId())
}

func TestPlanListRenamed(t *testing.T) {
	cs := []model.Container{
		{Key: "f:  ", Name: "  "}, {Key: "l:  /Long", Name: strings.Repeat("л", 210), Parent: "f:  "},
		{Key: "l:/Fine", Name: " Fine\x00 "},
	}
	a, b := in("l:  /Long", row("a")), in("l:/Fine", row("b"))
	a.Line, b.Line = 7, 8
	p := build(t, snap(cs, a, b), baseState())
	equal(t, "changes", issues(p.Summary.Changes), []issue{
		{"  ", model.CodeListRenamed, "Untitled list"},
		{strings.Repeat("л", 210), model.CodeListRenamed, strings.Repeat("л", 200)},
	})
	equal(t, "lines", []int{p.Summary.Changes[0].Line, p.Summary.Changes[1].Line}, []int{7, 7})

	st := baseState() // a list renamed by the planner with no row of its own: line 0
	st.KnownContainers = map[string]uuid.UUID{"l:  /Long": sid(1)}
	cs = append(cs, model.Container{Key: "l:  /Other", Name: "Other", Parent: "f:  "})
	p = build(t, snap(cs, in("l:  /Other", row("c"))), st)
	equal(t, "folder change", issues(p.Summary.Changes), []issue{{"  ", model.CodeListRenamed, "Untitled list"}})
	equal(t, "folder line", p.Summary.Changes[0].Line, 5)
}

func TestPlanSummaryPassThrough(t *testing.T) {
	long := timedRow("long rule", time.Date(2026, 6, 1, 7, 0, 0, 0, time.UTC), time.Hour)
	long.Repeat = "FREQ=WEEKLY;BYDAY=MO;BYSETPOS=2;BYHOUR=9;BYMINUTE=30"
	s := snap(nil, long)
	s.UnknownColumns, s.Dropped = []string{"Pomo\x00doros"}, map[string]int{model.DroppedKanbanColumns: 2}
	p := build(t, s, baseState())
	equal(t, "unknown columns", p.Summary.UnknownColumns, []string{"Pomodoros"})
	equal(t, "dropped", p.Summary.Dropped, map[string]int{model.DroppedKanbanColumns: 2})
	equal(t, "long rule", changesOf(p, "long rule"), []issue{{Code: model.CodeRepeatUnsupported, Detail: "FREQ=WEEKLY;BYDAY=MO;BYSETPOS=2;BYHOUR=9…"}})
}

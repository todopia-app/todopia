package tools

import (
	"slices"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

func mustZone(t *testing.T, name string) *time.Location {
	t.Helper()
	loc, err := time.LoadLocation(name)
	if err != nil {
		t.Fatal(err)
	}
	return loc
}

// readSchedule reads an all-day day or span, and a timed start with an end, a duration or the person's default
// length, on the zone's wall clock; anything else is refused in words the assistant can act on.
func TestReadSchedule(t *testing.T) {
	berlin := mustZone(t, "Europe/Berlin")
	ny := mustZone(t, "America/New_York")
	date := func(s string) *task.Date { d, _ := task.ParseDate(s); return &d }
	instant := func(s string) *time.Time { v, _ := time.Parse(time.RFC3339, s); return &v }

	for _, tc := range []struct {
		name string
		in   *ScheduleIn
		loc  *time.Location
		want task.Task
	}{
		{"none", nil, nil, task.Task{ScheduleKind: task.ScheduleNone}},
		{"a day", &ScheduleIn{Date: "2026-12-15"}, nil,
			task.Task{ScheduleKind: task.ScheduleAllDay, StartDate: date("2026-12-15"), EndDate: date("2026-12-15")}},
		{"days", &ScheduleIn{Date: "2026-12-20", EndDate: "2026-12-22"}, nil,
			task.Task{ScheduleKind: task.ScheduleAllDay, StartDate: date("2026-12-20"), EndDate: date("2026-12-22")}},
		{"start and duration", &ScheduleIn{Start: "2026-12-14T18:00", DurationMin: 30}, berlin,
			task.Task{ScheduleKind: task.ScheduleTimed, StartAt: instant("2026-12-14T17:00:00Z"), EndAt: instant("2026-12-14T17:30:00Z"), TZ: "Europe/Berlin"}},
		{"start and end, seconds written", &ScheduleIn{Start: "2026-12-14T09:00:00", End: "2026-12-15T10:30"}, berlin,
			task.Task{ScheduleKind: task.ScheduleTimed, StartAt: instant("2026-12-14T08:00:00Z"), EndAt: instant("2026-12-15T09:30:00Z"), TZ: "Europe/Berlin"}},
		{"start alone: the default length", &ScheduleIn{Start: "2026-12-14T09:00"}, berlin,
			task.Task{ScheduleKind: task.ScheduleTimed, StartAt: instant("2026-12-14T08:00:00Z"), EndAt: instant("2026-12-14T08:45:00Z"), TZ: "Europe/Berlin"}},
		// 02:30 does not exist on 14 March 2027 in New York: like the web's atWallTime ("compatible"), it moves
		// forward by the gap, to 03:30 EDT (time.Date would give 01:30 EST).
		{"a wall time in a spring-forward gap", &ScheduleIn{Start: "2027-03-14T02:30"}, ny,
			task.Task{ScheduleKind: task.ScheduleTimed, StartAt: instant("2027-03-14T07:30:00Z"), EndAt: instant("2027-03-14T08:15:00Z"), TZ: "America/New_York"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			zone := ""
			if tc.loc != nil {
				zone = tc.loc.String()
			}
			got, err := readSchedule(tc.in, zone, tc.loc, 45)
			if err != nil {
				t.Fatalf("readSchedule: %v", err)
			}
			if got.ScheduleKind != tc.want.ScheduleKind || got.TZ != tc.want.TZ || !sameDate(got.StartDate, tc.want.StartDate) ||
				!sameDate(got.EndDate, tc.want.EndDate) || !sameTime(got.StartAt, tc.want.StartAt) || !sameTime(got.EndAt, tc.want.EndAt) {
				t.Fatalf("got %+v, want %+v", got, tc.want)
			}
		})
	}

	for _, tc := range []struct {
		name string
		in   ScheduleIn
		want string
	}{
		{"empty", ScheduleIn{}, "schedule needs date"},
		{"both kinds", ScheduleIn{Date: "2026-12-15", Start: "2026-12-15T10:00"}, "not both"},
		{"end_date alone", ScheduleIn{EndDate: "2026-12-15"}, "end_date needs date"},
		{"a malformed day", ScheduleIn{Date: "15.12.2026"}, "date must be a day"},
		{"a span backwards", ScheduleIn{Date: "2026-12-15", EndDate: "2026-12-14"}, "end_date is before date"},
		{"year 0", ScheduleIn{Date: "0000-12-15"}, "year"},
		{"an offset", ScheduleIn{Start: "2026-12-14T18:00+02:00"}, "without an offset"},
		{"UTC", ScheduleIn{Start: "2026-12-14T18:00Z"}, "without an offset"},
		{"seconds", ScheduleIn{Start: "2026-12-14T18:00:30"}, "to the minute"},
		{"a fraction of a second", ScheduleIn{Start: "2026-12-14T18:00:00.5"}, "to the minute"},
		{"end without start", ScheduleIn{End: "2026-12-14T18:00"}, "need start"},
		{"end and duration", ScheduleIn{Start: "2026-12-14T18:00", End: "2026-12-14T19:00", DurationMin: 60}, "not both"},
		{"a negative duration", ScheduleIn{Start: "2026-12-14T18:00", DurationMin: -5}, "duration_min"},
		{"an end before the start", ScheduleIn{Start: "2026-12-14T18:00", End: "2026-12-14T17:00"}, "end must be after start"},
	} {
		t.Run("refused: "+tc.name, func(t *testing.T) {
			in := tc.in
			_, err := readSchedule(&in, "Europe/Berlin", berlin, 60)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("readSchedule(%+v) = %v, want an error with %q", tc.in, err, tc.want)
			}
		})
	}
}

func sameDate(a, b *task.Date) bool { return (a == nil) == (b == nil) && (a == nil || *a == *b) }
func sameTime(a, b *time.Time) bool { return (a == nil) == (b == nil) && (a == nil || a.Equal(*b)) }

func ptr(n int) *int { return &n }

// readReminders takes the numbers of the schedule's kind, in any order, and returns the planner's canonical list
// (earliest first, without repeats); a reminder of the other kind, one on an undated task, more than five or one out of
// bounds is refused.
func TestReadReminders(t *testing.T) {
	timed, err := readReminders([]ReminderIn{{MinutesBefore: ptr(0)}, {MinutesBefore: ptr(60)}, {MinutesBefore: ptr(15)}, {MinutesBefore: ptr(60)}}, task.ScheduleTimed)
	if err != nil {
		t.Fatal(err)
	}
	want := []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 60}, {Kind: reminder.Timed, BeforeMin: 15}, {Kind: reminder.Timed}}
	if !slices.Equal(timed, want) {
		t.Fatalf("timed %v, want %v", timed, want)
	}
	allDay, err := readReminders([]ReminderIn{{}, {DaysBefore: ptr(1), At: "17:30"}, {DaysBefore: ptr(0), At: "8:05"}}, task.ScheduleAllDay)
	if err != nil {
		t.Fatal(err)
	}
	want = []reminder.Reminder{{Kind: reminder.AllDay, DaysBefore: 1, Minute: 17*60 + 30}, {Kind: reminder.AllDay, Minute: 8*60 + 5},
		{Kind: reminder.AllDay, Minute: 9 * 60}}
	if !slices.Equal(allDay, want) {
		t.Fatalf("all-day %v, want %v", allDay, want)
	}
	if got, err := readReminders(nil, task.ScheduleTimed); err != nil || got != nil {
		t.Fatalf("none: %v %v", got, err)
	}

	for _, tc := range []struct {
		name string
		in   []ReminderIn
		kind task.ScheduleKind
		want string
	}{
		{"undated", []ReminderIn{{MinutesBefore: ptr(10)}}, task.ScheduleNone, "without a date"},
		{"days on a timed task", []ReminderIn{{DaysBefore: ptr(1)}}, task.ScheduleTimed, "minutes_before"},
		{"empty on a timed task", []ReminderIn{{}}, task.ScheduleTimed, "minutes_before"},
		{"minutes on an all-day task", []ReminderIn{{MinutesBefore: ptr(10)}}, task.ScheduleAllDay, "days_before"},
		{"a bad time", []ReminderIn{{At: "25:00"}}, task.ScheduleAllDay, "time of day"},
		{"too early", []ReminderIn{{MinutesBefore: ptr(40321)}}, task.ScheduleTimed, "0-40320"},
		{"after the start", []ReminderIn{{MinutesBefore: ptr(-5)}}, task.ScheduleTimed, "0-40320"},
		{"six", []ReminderIn{{MinutesBefore: ptr(1)}, {MinutesBefore: ptr(2)}, {MinutesBefore: ptr(3)}, {MinutesBefore: ptr(4)},
			{MinutesBefore: ptr(5)}, {MinutesBefore: ptr(6)}}, task.ScheduleTimed, "at most 5"},
	} {
		t.Run("refused: "+tc.name, func(t *testing.T) {
			if _, err := readReminders(tc.in, tc.kind); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want an error with %q", err, tc.want)
			}
		})
	}
}

// readRepeat takes a rule of the planner's subset (an "RRULE:" prefix and lower case forgiven) and its mode (any case;
// "" when not given: create_tasks takes due, update_tasks the task's own); the planner's reason names what is wrong
// with any other rule.
func TestReadRepeat(t *testing.T) {
	for _, tc := range []struct {
		in       RepeatIn
		rule     string
		mode     task.RepeatMode
		describe string
	}{
		{RepeatIn{Rule: "FREQ=WEEKLY;BYDAY=MO,WE"}, "FREQ=WEEKLY;BYDAY=MO,WE", "", "every week on Mon, Wed"},
		{RepeatIn{Rule: " rrule:freq=daily;interval=2 ", Mode: "due"}, "FREQ=DAILY;INTERVAL=2", task.RepeatDue, "every 2 days"},
		{RepeatIn{Rule: "FREQ=MONTHLY", Mode: "completion"}, "FREQ=MONTHLY", task.RepeatCompletion, "every month after completion"},
		{RepeatIn{Rule: "FREQ=DAILY", Mode: " Completion "}, "FREQ=DAILY", task.RepeatCompletion, "every day after completion"},
		{RepeatIn{Rule: "FREQ=DAILY", Mode: "DUE"}, "FREQ=DAILY", task.RepeatDue, "every day"},
	} {
		rule, mode, err := readRepeat(&tc.in)
		if err != nil || rule != tc.rule || mode != tc.mode {
			t.Fatalf("readRepeat(%+v) = %q %q %v, want %q %q", tc.in, rule, mode, err, tc.rule, tc.mode)
		}
	}
	for _, tc := range []struct {
		in   RepeatIn
		want string
	}{
		{RepeatIn{Rule: "FREQ=HOURLY"}, "unsupported FREQ"},
		{RepeatIn{Rule: "FREQ=WEEKLY;INTERVAL=1"}, "INTERVAL"},
		{RepeatIn{Rule: "BYDAY=MO;FREQ=WEEKLY"}, "out of order"},
		{RepeatIn{Rule: ""}, "repeat needs a rule"},
		{RepeatIn{Rule: "FREQ=WEEKLY;BYDAY=MO", Mode: "completion"}, "completion"},
		{RepeatIn{Rule: "FREQ=DAILY", Mode: "sometimes"}, "mode must be due or completion"},
	} {
		if _, _, err := readRepeat(&tc.in); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("readRepeat(%+v) = %v, want an error with %q", tc.in, err, tc.want)
		}
	}
}

func TestReadPriorityStatusTitle(t *testing.T) {
	for in, want := range map[string]int{"": 0, "none": 0, "low": 1, "Medium": 2, " high ": 3} {
		if got, err := readPriority(in); err != nil || got != want {
			t.Fatalf("readPriority(%q) = %d %v, want %d", in, got, err, want)
		}
	}
	if _, err := readPriority("urgent"); err == nil {
		t.Fatal("readPriority(urgent) accepted")
	}
	for in, want := range map[string]task.Status{"": task.StatusTodo, "todo": task.StatusTodo, "backlog": task.StatusBacklog, "note": task.StatusNote} {
		if got, err := readStatus(in); err != nil || got != want {
			t.Fatalf("readStatus(%q) = %q %v, want %q", in, got, err, want)
		}
	}
	for _, in := range []string{"done", "wont_do", "later"} {
		if _, err := readStatus(in); err == nil {
			t.Fatalf("readStatus(%q) accepted: a new task is to do, in the backlog or a note", in)
		}
	}
	if got := cleanText("  Call\x00 mum \n"); got != "Call mum" {
		t.Fatalf("cleanText = %q", got)
	}
}

// A tag name is the web's cleanTagName: trimmed, 1-64 characters, no whitespace.
func TestReadTagName(t *testing.T) {
	if got, err := readTagName("  deep-work "); err != nil || got != "deep-work" {
		t.Fatalf("readTagName = %q %v", got, err)
	}
	for _, in := range []string{"", "   ", "deep work", strings.Repeat("x", 65)} {
		if _, err := readTagName(in); err == nil {
			t.Fatalf("readTagName(%q) accepted", in)
		}
	}
}

// The assistant's summary is one line of plain text, at most 120 characters; the server's own counts the tasks.
func TestSummary(t *testing.T) {
	if got, err := readSummary("  Planned\nthe   week\t"); err != nil || got != "Planned the week" {
		t.Fatalf("readSummary = %q %v", got, err)
	}
	if got, err := readSummary(strings.Repeat("é", 120)); err != nil || got != strings.Repeat("é", 120) {
		t.Fatalf("120 characters: %q %v", got, err)
	}
	if _, err := readSummary(strings.Repeat("a", 121)); err == nil {
		t.Fatal("121 characters accepted")
	}
	if got := countSummary("Created", 1, "task"); got != "Created 1 task" {
		t.Fatalf("countSummary = %q", got)
	}
	if got := countSummary("Created", 3, "task"); got != "Created 3 tasks" {
		t.Fatalf("countSummary = %q", got)
	}
}

// A list's or a tag's colour is one of the list hues in any case; a list's name is the web's cleanName within the
// planner's 200 characters.
func TestReadHueAndListName(t *testing.T) {
	if got, err := readHue(" Purple "); err != nil || got != "purple" {
		t.Fatalf("readHue = %q %v", got, err)
	}
	for _, in := range []string{"", "teal", "#ff0000", "none"} {
		if _, err := readHue(in); err == nil {
			t.Fatalf("readHue(%q) accepted", in)
		}
	}
	if got, err := readListName(" Work\x00 "); err != nil || got != "Work" {
		t.Fatalf("readListName = %q %v", got, err)
	}
	if got, err := readListName(strings.Repeat("é", 200)); err != nil || got != strings.Repeat("é", 200) {
		t.Fatalf("200 characters: %q %v", got, err)
	}
	for _, in := range []string{"", " \x00 ", strings.Repeat("x", 201)} {
		if _, err := readListName(in); err == nil {
			t.Fatalf("readListName(%q) accepted", in)
		}
	}
}

// The server's summary of a call doing several things names each count above zero, in order.
func TestSummarize(t *testing.T) {
	for _, c := range []struct {
		ts   []tally
		want string
	}{
		{[]tally{{"created", 2}, {"changed", 0}}, "Created 2 lists"},
		{[]tally{{"created", 1}, {"changed", 1}}, "Created 1 list and changed 1 list"},
		{[]tally{{"created", 0}, {"changed", 3}, {"deleted", 0}}, "Changed 3 lists"},
		{[]tally{{"created", 1}, {"changed", 2}, {"deleted", 1}}, "Created 1 list, changed 2 lists and deleted 1 list"},
		{[]tally{{"created", 0}}, ""},
	} {
		if got := summarize("list", c.ts...); got != c.want {
			t.Errorf("summarize(%v) = %q, want %q", c.ts, got, c.want)
		}
	}
}

// itemName names an item of a call in a refusal or a failure: its place and its title, a long title cut.
func TestItemName(t *testing.T) {
	if got := numbered("List change", 0, "Work"); got != "List change 1 (“Work”)" {
		t.Fatalf("numbered = %q", got)
	}
	if got := itemName(1, "Buy milk"); got != "Task 2 (“Buy milk”)" {
		t.Fatalf("itemName = %q", got)
	}
	if got := itemName(0, strings.Repeat("a", 10000)); got != "Task 1 (“"+strings.Repeat("a", 40)+"…”)" {
		t.Fatalf("a long title: %q", got)
	}
	if got := itemName(4, "  "); got != "Task 5" {
		t.Fatalf("no title: %q", got)
	}
}

// failures names each item a partially applied push did not take: the task's own reject, or a link's when the task
// itself was created; a link of a refused task adds nothing. An item with several rows of its own (an update's
// fields, an occurrence's copy and series) is done only when every one applied; an item with none is done.
func TestFailures(t *testing.T) {
	ack := &pb.MutationResult{Result: &pb.MutationResult_Ack{Ack: &pb.Ack{SyncId: 1}}}
	reject := func(msg string) *pb.MutationResult {
		return &pb.MutationResult{Result: &pb.MutationResult_Reject{Reject: &pb.Reject{Code: pb.RejectCode_REJECT_CODE_NOT_FOUND, Message: msg}}}
	}
	parts := []part{
		{item: -1},
		{item: 0},
		{item: 0, what: "Its tag “deep” was not added"},
		{item: 1},
		{item: 1, what: "Its tag “deep” was not added"},
		{item: 2},
		{item: 2, what: "Its parent “Plan” was not reopened"},
		{item: 3},
		{item: 3},
	}
	res := []*pb.MutationResult{reject("tag x exists"), ack, reject("tag y not found"), reject("list z is in the trash"), reject("task w not found"), ack, ack,
		reject("task v is in the trash"), ack}
	names := []string{"Task 1 (“A”)", "Task 2 (“B”)", "Task 3 (“C”)", "Task 4 (“D”)", "Task 5 (“E”)"}
	done, failed := failures(parts, res, names)
	if want := []bool{true, false, true, false, true}; !slices.Equal(done, want) {
		t.Fatalf("done %v, want %v", done, want)
	}
	wantFailed := []Failure{
		{Item: "Task 1 (“A”)", Reason: "Its tag “deep” was not added: tag y not found."},
		{Item: "Task 2 (“B”)", Reason: "todopia did not take it: list z is in the trash."},
		{Item: "Task 4 (“D”)", Reason: "todopia did not take it: task v is in the trash."},
	}
	if !slices.Equal(failed, wantFailed) {
		t.Fatalf("failed %+v, want %+v", failed, wantFailed)
	}
}

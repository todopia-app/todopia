package ticktick

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"testing/iotest"
	"time"
	_ "time/tzdata"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
)

var fixtures = []string{"basic.csv", "shapes.csv", "dates.csv", "hierarchy.csv", "header_only.csv", "semicolon.csv", "malformed_row.csv", "version8_extra_column.csv"}

func fixture(t testing.TB, name string) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func read(t testing.TB, name string) model.Snapshot {
	t.Helper()
	s, err := Read(bytes.NewReader(fixture(t, name)))
	if err != nil {
		t.Fatalf("Read(%s): %v", name, err)
	}
	return s
}

func titled(t testing.TB, s model.Snapshot, title string) model.Task {
	t.Helper()
	for _, tk := range s.Tasks {
		if tk.Title == title {
			return tk
		}
	}
	t.Fatalf("no task titled %q", title)
	return model.Task{}
}

func utc(y int, m time.Month, d, h, min int) time.Time {
	return time.Date(y, m, d, h, min, 0, 0, time.UTC)
}

func date(y int, m time.Month, d int) *task.Date { return &task.Date{Year: y, Month: m, Day: d} }

// key is spec §7 written out again: SHA-256 of the fields joined by 0x1f, hex, prefix "t:".
func key(folder, list, created, title, start, completed, parent string) string {
	h := sha256.Sum256([]byte(strings.Join([]string{folder, list, created, title, start, completed, parent}, "\x1f")))
	return "t:" + hex.EncodeToString(h[:])
}

func codes(is []model.Issue) []string {
	var out []string
	for _, i := range is {
		out = append(out, i.Code)
	}
	return out
}

func TestReadBasic(t *testing.T) {
	s := read(t, "basic.csv")
	if s.Source != model.SourceTickTickFile || s.Rows != 8 || len(s.Tasks) != 8 || len(s.Skips) != 0 {
		t.Fatalf("source %q, rows %d, tasks %d, skips %v", s.Source, s.Rows, len(s.Tasks), s.Skips)
	}
	if want := map[string]int{model.DroppedKanbanColumns: 1}; !reflect.DeepEqual(s.Dropped, want) {
		t.Errorf("Dropped = %v, want %v", s.Dropped, want)
	}
	wantContainers := []model.Container{
		{Key: "l:/Inbox", Name: "Inbox", Inbox: true},
		{Key: "l:/Work", Name: "Work"},
		{Key: "f:Home", Name: "Home"},
		{Key: "l:Home/Chores", Name: "Chores", Parent: "f:Home"},
	}
	if !reflect.DeepEqual(s.Containers, wantContainers) {
		t.Errorf("Containers = %+v, want %+v", s.Containers, wantContainers)
	}

	wantMilk := model.Task{
		Line: 5, Key: key("", "Inbox", "2026-01-05T08:00:00+0000", "Buy milk", "", "", ""), Container: "l:/Inbox",
		Title: "Buy milk", Description: "2 liters", Created: utc(2026, 1, 5, 8, 0), Order: -1099511627776,
		Schedule: model.Schedule{Kind: task.ScheduleNone},
	}
	if got := s.Tasks[0]; !reflect.DeepEqual(got, wantMilk) {
		t.Errorf("Buy milk = %+v\nwant      %+v", got, wantMilk)
	}

	report := s.Tasks[1]
	wantReport := model.Task{
		Line: 6, Key: key("", "Work", "2026-03-01T07:30:00+0000", "Write report", "2026-03-10T09:00:00+0000", "2026-03-10T10:45:00+0000", ""),
		Container: "l:/Work", Title: "Write report", Status: model.StatusDone, Priority: 3,
		Schedule:  model.Schedule{Kind: task.ScheduleTimed, Start: utc(2026, 3, 10, 9, 0), End: utc(2026, 3, 10, 10, 30), Zone: "Europe/Moscow"},
		Reminders: []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 15}}, Tags: []string{"urgent"},
		Created: utc(2026, 3, 1, 7, 30), Closed: utc(2026, 3, 10, 10, 45), Order: 2199023255552,
	}
	if !reflect.DeepEqual(report, wantReport) {
		t.Errorf("Write report = %+v\nwant           %+v", report, wantReport)
	}

	chore := s.Tasks[2]
	wantSchedule := model.Schedule{Kind: task.ScheduleAllDay, StartDate: date(2026, 5, 14), EndDate: date(2026, 5, 14), Zone: "Europe/Moscow", NoDuration: true}
	if !reflect.DeepEqual(chore.Schedule, wantSchedule) || chore.Container != "l:Home/Chores" || chore.Priority != 2 ||
		!reflect.DeepEqual(chore.Reminders, []reminder.Reminder{{Kind: reminder.AllDay, Minute: 540}}) {
		t.Errorf("Task 12 = %+v", chore)
	}

	water := s.Tasks[3]
	if water.Repeat != "FREQ=WEEKLY;BYDAY=TU,FR" || !water.Schedule.NoDuration || !water.Schedule.End.Equal(water.Schedule.Start) {
		t.Errorf("Water plants = %+v", water)
	}

	invoice := s.Tasks[4]
	if invoice.ParentKey != report.Key || invoice.Status != model.StatusWontDo || invoice.Priority != 1 || !invoice.Closed.Equal(utc(2026, 3, 12, 9, 0)) ||
		invoice.Key != key("", "Work", "2026-03-02T09:00:00+0000", "Send the invoice", "", "2026-03-12T09:00:00+0000", report.Key) {
		t.Errorf("Send the invoice = %+v", invoice)
	}

	ideas := s.Tasks[5]
	if ideas.Kind != model.KindNote || ideas.Description != "- one\n- two" || ideas.Line != 10 {
		t.Errorf("Ideas = %+v", ideas)
	}
	bag := s.Tasks[6]
	if bag.Kind != model.KindTask || bag.Description != "Trip" || bag.Line != 12 ||
		!reflect.DeepEqual(bag.Items, []model.Item{{Title: "Socks"}, {Title: "Passport", Done: true}}) {
		t.Errorf("Pack the bag = %+v", bag)
	}
	if s.Tasks[7].Line != 15 {
		t.Errorf("Task 20 line = %d, want 15", s.Tasks[7].Line)
	}
}

// The header of a version 7.2 backup, in order (the controller's fact, from the real file's header row).
const header72 = "Folder Name,List Name,Title,Kind,Tags,Content,Is Check list,Start Date,Due Date,Reminder,Repeat,Priority,Status,Created Time,Completed Time,Order,Timezone,Is All Day,Is Floating,Column Name,Column Order,View Mode,taskId,parentId,projectKind"

func TestFixturesUseTheRealHeader(t *testing.T) {
	for _, name := range []string{"basic.csv", "shapes.csv", "dates.csv", "hierarchy.csv", "header_only.csv"} {
		if !strings.Contains(string(fixture(t, name)), `"`+strings.ReplaceAll(header72, ",", `","`)+`"`) {
			t.Errorf("%s: header is not the version 7.2 one", name)
		}
	}
	if got := strings.Join(knownColumns, ","); got != header72 {
		t.Errorf("knownColumns = %s, want the 7.2 header", got)
	}
}

func TestReadShapes(t *testing.T) {
	s := read(t, "shapes.csv")
	tm := func(min int) reminder.Reminder { return reminder.Reminder{Kind: reminder.Timed, BeforeMin: min} }
	ad := func(days, min int) reminder.Reminder {
		return reminder.Reminder{Kind: reminder.AllDay, DaysBefore: days, Minute: min}
	}

	reminders := []struct {
		title   string
		want    []reminder.Reminder
		changes []string
	}{
		{"rem at start", []reminder.Reminder{tm(0)}, nil},
		{"rem hours", []reminder.Reminder{tm(1440), tm(150), tm(60), tm(15)}, nil},
		{"rem after start", []reminder.Reminder{tm(-5)}, nil},
		{"rem seconds", []reminder.Reminder{tm(1), tm(0)}, nil},
		{"rem dup and unreadable", []reminder.Reminder{tm(15)}, []string{model.CodeReminderDropped}},
		{"rem no schedule", nil, []string{model.CodeReminderDropped}},
		{"rem all day", []reminder.Reminder{ad(2, 540), ad(1, 540), ad(0, 540)}, nil},
		{"rem all day after", []reminder.Reminder{ad(-1, 0)}, nil},
		{"rem huge", []reminder.Reminder{tm(999999 * 1440)}, []string{model.CodeReminderDropped, model.CodeReminderDropped}},
	}
	for _, c := range reminders {
		got := titled(t, s, c.title)
		if !reflect.DeepEqual(got.Reminders, c.want) || !reflect.DeepEqual(codes(got.Changes), c.changes) {
			t.Errorf("%s: reminders %v, changes %v; want %v, %v", c.title, got.Reminders, got.Changes, c.want, c.changes)
		}
	}
	if got := titled(t, s, "rem dup and unreadable").Changes[0]; got.Line == 0 || got.Title != "rem dup and unreadable" || !strings.Contains(got.Detail, "soon") {
		t.Errorf("unreadable reminder change = %+v", got)
	}
	if got := titled(t, s, "rem no schedule").Changes[0]; !strings.Contains(got.Detail, "no schedule") {
		t.Errorf("reminder without a schedule change = %+v", got)
	}

	repeats := []struct {
		title, want string
		changes     []string
	}{
		{"rep daily", "FREQ=DAILY", nil},
		{"rep weekly", "FREQ=WEEKLY;BYDAY=TU,FR;UNTIL=20261231", nil},
		{"rep monthly", "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15", nil},
		{"rep yearly", "FREQ=YEARLY;BYMONTHDAY=5;BYMONTH=3;COUNT=3", nil},
		{"rep once", "", nil},
		{"rep custom", "", []string{model.CodeCustomRepeat}},
		{"rep hourly", "", []string{model.CodeRepeatUnsupported}},
		// 21:00Z on 31 Dec is already 1 Jan in Moscow (+03:00); without a known zone the UTC date stays.
		{"rep prefixed", "FREQ=DAILY", nil},
		{"rep until moscow", "FREQ=WEEKLY;BYDAY=TU;UNTIL=20270101", nil},
		{"rep until no zone", "FREQ=WEEKLY;BYDAY=TU;UNTIL=20261231", nil},
		{"rep until floating", "FREQ=DAILY;UNTIL=20261231", nil},
		{"rep fortnight", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;WKST=SU", nil},
	}
	for _, c := range repeats {
		got := titled(t, s, c.title)
		if (got.Repeat == "") != (got.RepeatRaw == "") || got.Repeat != c.want || !reflect.DeepEqual(codes(got.Changes), c.changes) {
			t.Errorf("%s: repeat %q, changes %v; want %q, %v", c.title, got.Repeat, got.Changes, c.want, c.changes)
		}
	}

	// With no zone the UTC date stays in Repeat, and RepeatRaw lets the planner read the rule in the user's zone.
	noZone := titled(t, s, "rep until no zone")
	if noZone.RepeatRaw != "FREQ=WEEKLY;UNTIL=20261231T210000Z;BYDAY=TU" {
		t.Errorf("RepeatRaw = %q", noZone.RepeatRaw)
	}
	moscow, err := time.LoadLocation("Europe/Moscow")
	if err != nil {
		t.Fatal(err)
	}
	if got, err := model.CanonicalRuleIn(noZone.RepeatRaw, moscow); err != nil || got != "FREQ=WEEKLY;BYDAY=TU;UNTIL=20270101" {
		t.Errorf("CanonicalRuleIn(RepeatRaw, Moscow) = %q, %v; want the user-zone date 20270101", got, err)
	}
	if got := titled(t, s, "rep prefixed").RepeatRaw; got != "FREQ=DAILY" {
		t.Errorf("RepeatRaw of a prefixed rule = %q", got)
	}

	if s.Dropped[model.DroppedKanbanColumns] != 3 {
		t.Errorf("kanban columns = %d, want 3", s.Dropped[model.DroppedKanbanColumns])
	}

	list := titled(t, s, "check list")
	if list.Description != "Packing" || !reflect.DeepEqual(list.Items, []model.Item{{Title: "Socks"}, {Title: "Passport", Done: true}, {Title: "Charger"}}) {
		t.Errorf("check list = %q %v", list.Description, list.Items)
	}
	if m := titled(t, s, "text markers"); m.Description != "▫ not an item" || m.Items != nil {
		t.Errorf("text markers = %q %v", m.Description, m.Items)
	}

	note := titled(t, s, "note dated")
	if note.Kind != model.KindNote || note.Priority != 3 || note.Schedule.Kind != task.ScheduleTimed {
		t.Errorf("a note keeps its date and priority for the planner to drop: %+v", note)
	}
	if got := titled(t, s, ""); got.Description != "no title" {
		t.Errorf("empty title = %+v", got)
	}
	if got := titled(t, s, "quoted newlines").Description; got != "line one\nline two\nline three\nline four\n\nline six" {
		t.Errorf("quoted newlines = %q", got)
	}

	att := titled(t, s, "attachment")
	wantAtt := "See 📎 photo.png — left in TickTick and 📎 my report.pdf — left in TickTick or [video](https://www.youtube.com/watch?v=abc) or ![pic](https://example.com/p.png) or [page](https://ticktick.com/webapp/#/p/1)"
	if att.Description != wantAtt || len(att.Changes) != 2 || att.Changes[0].Code != model.CodeAttachmentLeft || att.Changes[0].Detail != "photo.png" || att.Changes[1].Detail != "my report.pdf" {
		t.Errorf("attachment = %q %+v", att.Description, att.Changes)
	}
	abs := titled(t, s, "attachment absolute")
	if abs.Description != "See 📎 photo.png — left in TickTick and 📎 report.pdf — left in TickTick" || len(abs.Changes) != 2 || abs.Changes[1].Detail != "report.pdf" {
		t.Errorf("attachment absolute = %q %+v", abs.Description, abs.Changes)
	}
	// An empty alt on TickTick's host, an undecodable name (kept as written), and what is not TickTick's shape stays.
	wantOdd := "📎 attachment — left in TickTick ![x](https://ticktick.com/%zz) 📎 bad%zz.png — left in TickTick ![image](xyz/file.png) [doc](5f3a9c0b1d2e4f6a8b7c9d11/a.pdf)"
	if odd := titled(t, s, "attachment odd"); odd.Description != wantOdd || len(odd.Changes) != 2 {
		t.Errorf("attachment odd = %q %+v", odd.Description, odd.Changes)
	}
	if got := titled(t, s, "tag space").Tags; !reflect.DeepEqual(got, []string{"deep work", "home"}) {
		t.Errorf("tags = %q", got)
	}

	if got := titled(t, s, "status 1"); got.Status != model.StatusDone || !got.Closed.Equal(utc(2026, 2, 20, 10, 0)) {
		t.Errorf("status 1 = %v %v", got.Status, got.Closed)
	}
	if got := titled(t, s, "status 2 no closed"); got.Status != model.StatusDone || !got.Closed.IsZero() {
		t.Errorf("status 2 without a Completed Time = %v %v", got.Status, got.Closed)
	}
	if got := titled(t, s, "open with completed"); got.Status != model.StatusOpen || !got.Closed.IsZero() {
		t.Errorf("an open task's Completed Time is ignored: %v %v", got.Status, got.Closed)
	}
	if got := titled(t, s, "no list"); got.Container != "l:/Inbox" {
		t.Errorf("a row without a list name goes to the Inbox: %+v", got)
	}
	if got := titled(t, s, "prio odd"); got.Priority != 0 || got.Kind != model.KindTask {
		t.Errorf("prio odd = %+v", got)
	}
}

func TestReadDates(t *testing.T) {
	s := read(t, "dates.csv")
	moscow := func(title string, from, to *task.Date, noDuration, floating bool) {
		t.Helper()
		got := titled(t, s, title).Schedule
		want := model.Schedule{Kind: task.ScheduleAllDay, StartDate: from, EndDate: to, Zone: "Europe/Moscow", NoDuration: noDuration, Floating: floating}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s: %+v, want %+v", title, got, want)
		}
	}
	moscow("allday moscow", date(2026, 5, 14), date(2026, 5, 14), true, false)
	moscow("allday caps", date(2026, 5, 14), date(2026, 5, 14), true, false)
	moscow("allday multi", date(2026, 5, 14), date(2026, 5, 17), false, false)
	moscow("allday no due", date(2026, 5, 14), date(2026, 5, 14), true, false)
	moscow("floating allday", date(2026, 5, 14), date(2026, 5, 14), true, true)
	kyiv := model.Schedule{Kind: task.ScheduleAllDay, StartDate: date(2026, 1, 15), EndDate: date(2026, 1, 15), Zone: "Europe/Kyiv", NoDuration: true}
	if got := titled(t, s, "allday kyiv winter").Schedule; !reflect.DeepEqual(got, kyiv) {
		t.Errorf("allday kyiv winter = %+v, want %+v", got, kyiv)
	}
	for _, title := range []string{"allday no zone", "allday unknown zone"} {
		got := titled(t, s, title).Schedule
		want := model.Schedule{Kind: task.ScheduleAllDay, Start: utc(2026, 5, 13, 21, 0), End: utc(2026, 5, 15, 21, 0)}
		if title == "allday unknown zone" {
			want.End, want.NoDuration = utc(2026, 5, 13, 21, 0), true
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s = %+v, want %+v (zone and dates left to the planner)", title, got, want)
		}
	}

	t7, t8 := utc(2026, 6, 1, 7, 0), utc(2026, 6, 1, 8, 0)
	timed := []struct {
		title string
		want  model.Schedule
	}{
		{"timed", model.Schedule{Kind: task.ScheduleTimed, Start: t7, End: t8, Zone: "Europe/Berlin"}},
		{"timed colon offset", model.Schedule{Kind: task.ScheduleTimed, Start: t7, End: utc(2026, 6, 1, 10, 30), Zone: "Europe/Berlin"}},
		{"timed no zone", model.Schedule{Kind: task.ScheduleTimed, Start: t7, End: t8}},
		{"timed no duration", model.Schedule{Kind: task.ScheduleTimed, Start: t7, End: t7, Zone: "Europe/Berlin", NoDuration: true}},
		{"timed due before start", model.Schedule{Kind: task.ScheduleTimed, Start: t8, End: t8, Zone: "Europe/Berlin", NoDuration: true}},
		{"timed no due", model.Schedule{Kind: task.ScheduleTimed, Start: t7, End: t7, Zone: "Europe/Berlin", NoDuration: true}},
		// 07:00Z is 09:00 on the Berlin wall in June: a floating row keeps that wall clock, written as UTC fields.
		{"floating timed", model.Schedule{Kind: task.ScheduleTimed, Start: utc(2026, 6, 1, 9, 0), End: utc(2026, 6, 1, 10, 0), Floating: true}},
		{"floating timed no zone", model.Schedule{Kind: task.ScheduleTimed, Start: t7, End: t8, Floating: true}},
	}
	for _, c := range timed {
		if got := titled(t, s, c.title).Schedule; !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s = %+v, want %+v", c.title, got, c.want)
		}
	}
}

func TestReadHierarchy(t *testing.T) {
	s := read(t, "hierarchy.csv")
	k := func(title string) string { return titled(t, s, title).Key }
	for _, c := range [][2]string{{"depth 5", "depth 4"}, {"depth 4", "depth 3"}, {"depth 3", "depth 2"}, {"depth 2", "depth 1"}, {"cycle a", "cycle b"}} {
		if got := titled(t, s, c[0]).ParentKey; got != k(c[1]) {
			t.Errorf("%s: ParentKey %q, want the key of %s", c[0], got, c[1])
		}
	}
	if got, want := k("depth 4"), key("", "Inbox", "", "depth 4", "", "", k("depth 3")); len(got) != len(want) {
		t.Errorf("key shape %q", got)
	}
	if titled(t, s, "depth 1").ParentKey != "" || len(titled(t, s, "depth 1").Changes) != 0 {
		t.Error("a top-level task has no parent and no change")
	}
	// The second row with an id keeps no children: parents are found by the first one.
	if titled(t, s, "duplicate id").ParentKey != "" {
		t.Error("duplicate id has a parent")
	}
	for _, title := range []string{"orphan", "self parent", "cycle b"} {
		got := titled(t, s, title)
		if got.ParentKey != "" || !reflect.DeepEqual(codes(got.Changes), []string{model.CodeParentMissing}) {
			t.Errorf("%s: ParentKey %q, changes %v; want a top-level task and parent_missing", title, got.ParentKey, got.Changes)
		}
	}
	if got := titled(t, s, "orphan").Changes[0]; got.Line == 0 || got.Title != "orphan" || !strings.Contains(got.Detail, "999") {
		t.Errorf("orphan change = %+v", got)
	}
}

func TestReadHeaderOnly(t *testing.T) {
	s := read(t, "header_only.csv")
	if s.Rows != 0 || len(s.Tasks) != 0 || len(s.Skips) != 0 || len(s.Containers) != 0 || len(s.Dropped) != 0 || s.Source != model.SourceTickTickFile {
		t.Errorf("header-only snapshot = %+v", s)
	}
}

func TestReadSemicolonDelimited(t *testing.T) {
	// The re-save has no BOM (and keeps CRLF): the semicolon and the missing BOM together.
	raw := fixture(t, "semicolon.csv")
	if bytes.HasPrefix(raw, utf8BOM) || !bytes.Contains(raw, []byte("\r\n")) || bytes.Contains(raw, []byte(",\"List Name\"")) {
		t.Fatal("semicolon.csv is not a BOM-less, CRLF, semicolon file")
	}
	if a, b := read(t, "basic.csv"), read(t, "semicolon.csv"); !reflect.DeepEqual(a, b) {
		t.Errorf("a backup re-saved with semicolons reads differently:\n%+v\n%+v", a, b)
	}
}

func TestReadNotTickTick(t *testing.T) {
	cases := map[string][]byte{
		"a random CSV":            []byte("name,age\nAda,36\n"),
		"a PNG":                   []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x10\x00\x00\x00\x10\x08\x06\x00\x00\x00\x1f\xf3\xff"),
		"an empty file":           nil,
		"a preamble only":         []byte("\ufeff\"Date: 2026-11-22+0000\"\r\n\"Version: 7.2\"\r\n"),
		"two known columns":       []byte("Title,Status\nx,0\n"),
		"a header too far down":   append(bytes.Repeat([]byte("junk\n"), 20000), fixture(t, "header_only.csv")...),
		"known words, no header":  []byte("Title Status Order\njunk\n"),
		"a header of other cases": []byte("title,list name,status,created time\n"),
	}
	for name, in := range cases {
		if _, err := Read(bytes.NewReader(in)); !errors.Is(err, ErrNotTickTick) {
			t.Errorf("%s: err = %v, want ErrNotTickTick", name, err)
		}
	}
}

func TestReadMissingColumn(t *testing.T) {
	_, err := Read(bytes.NewReader(fixture(t, "missing_column.csv")))
	var ve *UnsupportedVersionError
	if !errors.Is(err, ErrUnsupportedVersion) || !errors.As(err, &ve) || ve.Version != "6.9" || !strings.Contains(err.Error(), "6.9") {
		t.Fatalf("err = %v, want ErrUnsupportedVersion of version 6.9", err)
	}
	// Without a preamble there is no version to carry.
	_, err = Read(strings.NewReader("List Name,Status,Created Time\nInbox,0,x\n"))
	if !errors.As(err, &ve) || ve.Version != "" {
		t.Errorf("err = %v, want an UnsupportedVersionError without a version", err)
	}
}

func TestReadMalformedRow(t *testing.T) {
	s := read(t, "malformed_row.csv")
	if s.Rows != 11 || len(s.Tasks) != 2 || len(s.Skips) != 9 {
		t.Fatalf("rows %d, tasks %d, skips %d", s.Rows, len(s.Tasks), len(s.Skips))
	}
	if s.Tasks[0].Title != "Good one" || s.Tasks[1].Title != "Good two" || s.Tasks[1].Line != 14 {
		t.Errorf("tasks = %q at %d, %q at %d", s.Tasks[0].Title, s.Tasks[0].Line, s.Tasks[1].Title, s.Tasks[1].Line)
	}
	want := []struct {
		line  int
		title string
	}{{6, ""}, {7, "bad created"}, {8, ""}, {9, "bad status"}, {10, "bad start"}, {11, "bad order"}, {12, "empty created"}, {13, "bad completed"}, {15, "bad due"}}
	for i, w := range want {
		got := s.Skips[i]
		if got.Code != model.CodeMalformedRow || got.Line != w.line || got.Title != w.title || got.Detail == "" {
			t.Errorf("skip %d = %+v, want line %d title %q", i, got, w.line, w.title)
		}
	}
}

func TestReadUnknownColumn(t *testing.T) {
	s := read(t, "version8_extra_column.csv")
	if s.Rows != 2 || len(s.Tasks) != 2 || len(s.Skips) != 0 || s.Tasks[0].Title != "Buy milk" {
		t.Errorf("snapshot = %+v", s)
	}
	if want := []string{"Pomodoros"}; !reflect.DeepEqual(s.UnknownColumns, want) {
		t.Errorf("UnknownColumns = %q, want %q", s.UnknownColumns, want)
	}
	if got := read(t, "basic.csv").UnknownColumns; len(got) != 0 {
		t.Errorf("basic.csv has no unknown columns, got %q", got)
	}
	if s, err := Read(strings.NewReader("Zed,List Name,Title,Status,Created Time,,Alpha\n")); err != nil || !reflect.DeepEqual(s.UnknownColumns, []string{"Zed", "Alpha"}) {
		t.Errorf("unknown columns in file order, blank names skipped: %q, %v", s.UnknownColumns, err)
	}
}

// a data row of the four required columns only, for the size tests.
func smallFile(rows int) string {
	var b strings.Builder
	b.WriteString("List Name,Title,Status,Created Time\n")
	for i := 0; i < rows; i++ {
		fmt.Fprintf(&b, "Inbox,Task %d,0,2026-01-01T00:00:00+0000\n", i)
	}
	return b.String()
}

func TestReadTooManyRows(t *testing.T) {
	s, err := Read(strings.NewReader(smallFile(maxRows)))
	if err != nil || s.Rows != maxRows {
		t.Fatalf("%d rows: rows %d, err %v", maxRows, s.Rows, err)
	}
	if _, err := Read(strings.NewReader(smallFile(maxRows + 1))); !errors.Is(err, ErrTooManyRows) {
		t.Errorf("%d rows: err = %v, want ErrTooManyRows", maxRows+1, err)
	}
}

func TestReadReaderError(t *testing.T) {
	boom := errors.New("boom")
	if _, err := Read(iotest.ErrReader(boom)); !errors.Is(err, boom) {
		t.Errorf("a failing reader: err = %v, want boom", err)
	}
	// A failure after the first 64 KB, in the middle of the rows.
	big := smallFile(5000)
	if len(big) < prefixMax*2 {
		t.Fatalf("test file too small: %d bytes", len(big))
	}
	if _, err := Read(io.MultiReader(strings.NewReader(big), iotest.ErrReader(boom))); !errors.Is(err, boom) {
		t.Errorf("a reader failing late: err = %v, want boom", err)
	}
	// A failure while still looking for the header, past the first 64 KB.
	junk := "Title Status Order\n" + strings.Repeat("junk junk junk\n", 8000)
	if _, err := Read(io.MultiReader(strings.NewReader(junk), iotest.ErrReader(boom))); !errors.Is(err, boom) {
		t.Errorf("a reader failing in the preamble: err = %v, want boom", err)
	}
	// A truncated quote in the preamble is skipped; at the end of the rows it is one skipped row.
	s, err := Read(strings.NewReader("\"Date: x\n\"Version\n7\"\nList Name,Title,Status,Created Time\nInbox,\"open,0,2026\n"))
	if err != nil || s.Rows != 1 || len(s.Skips) != 1 {
		t.Errorf("truncated quote: %+v, %v", s, err)
	}
}

func TestRowsAccountedFor(t *testing.T) {
	for _, name := range fixtures {
		s := read(t, name)
		if len(s.Tasks)+len(s.Skips) != s.Rows {
			t.Errorf("%s: %d tasks + %d skips != %d rows", name, len(s.Tasks), len(s.Skips), s.Rows)
		}
	}
}

func FuzzRead(f *testing.F) {
	for _, name := range fixtures {
		f.Add(fixture(f, name))
	}
	f.Add([]byte("List Name,Title,Status,Created Time\nInbox,\"x\ny\",0,2026-01-01T00:00:00Z\n"))
	f.Add([]byte("Title;List Name;Status;Created Time;Reminder;Repeat\nx;Inbox;0;2026-01-01T00:00:00Z;-P1DT2H;FREQ=DAILY;\n"))
	f.Fuzz(func(t *testing.T, in []byte) {
		s, err := Read(bytes.NewReader(in))
		if err == nil && len(s.Tasks)+len(s.Skips) != s.Rows {
			t.Fatalf("%d tasks + %d skips != %d rows", len(s.Tasks), len(s.Skips), s.Rows)
		}
	})
}

func TestDropFoldMarks(t *testing.T) {
	cases := []struct{ in, want string }{
		{"## Будни <!-- {\"folded\":true} -->\ntext", "## Будни\ntext"},
		{"# A <!--{ \"folded\" : false }-->", "# A"},
		{"keep <!-- a note -->", "keep <!-- a note -->"},
		{"no comment", "no comment"},
	}
	for _, c := range cases {
		if got := dropFoldMarks(c.in); got != c.want {
			t.Errorf("dropFoldMarks(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestPreservesHighlights(t *testing.T) {
	csv := strings.Join([]string{
		"List Name,Title,Status,Created Time,Content",
		`Inbox,Note,0,2026-11-22T10:00:00Z,"Plain ==yellow== and =={#ffe500}Антон Гладков==."`,
	}, "\n")
	s, err := Read(strings.NewReader(csv))
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	want := "Plain ==yellow== and =={#ffe500}Антон Гладков==."
	if got := titled(t, s, "Note").Description; got != want {
		t.Errorf("Description = %q, want %q", got, want)
	}
}

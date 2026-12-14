//go:build integration

package tools_test

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/planner/tasktag"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// The read tools' answers as an assistant reads them (the JSON keys, decoded independently of the tools' types).
type taskAnswer struct {
	ID          string   `json:"id"`
	Title       string   `json:"title"`
	List        string   `json:"list"`
	ListID      string   `json:"list_id"`
	Status      string   `json:"status"`
	Priority    string   `json:"priority"`
	Parent      string   `json:"parent_id"`
	Tags        []string `json:"tags"`
	AllDay      bool     `json:"all_day"`
	Date        string   `json:"date"`
	EndDate     string   `json:"end_date"`
	Start       string   `json:"start"`
	End         string   `json:"end"`
	Occurrence  string   `json:"occurrence"`
	Continues   bool     `json:"continues"`
	Repeat      string   `json:"repeat"`
	RepeatRule  string   `json:"repeat_rule"`
	Reminders   []string `json:"reminders"`
	Subtasks    int      `json:"subtasks"`
	Description string   `json:"description"`
}

type eventAnswer struct {
	Title     string `json:"title"`
	Calendar  string `json:"calendar"`
	Start     string `json:"start"`
	End       string `json:"end"`
	AllDay    bool   `json:"all_day"`
	Continues bool   `json:"continues"`
}

type dayAnswer struct {
	Date       string        `json:"date"`
	Weekday    string        `json:"weekday"`
	Tasks      []taskAnswer  `json:"tasks"`
	Events     []eventAnswer `json:"events"`
	Incomplete bool          `json:"incomplete"`
}

type agendaAnswer struct {
	Now       string      `json:"now"`
	Zone      string      `json:"zone"`
	ZoneNote  string      `json:"zone_note"`
	Days      []dayAnswer `json:"days"`
	Truncated bool        `json:"truncated"`
}

type findAnswer struct {
	Zone     string       `json:"zone"`
	ZoneNote string       `json:"zone_note"`
	Tasks    []taskAnswer `json:"tasks"`
	Page     int          `json:"page"`
	NextPage int          `json:"next_page"`
}

type taskDetail struct {
	Zone        string       `json:"zone"`
	ZoneNote    string       `json:"zone_note"`
	Task        taskAnswer   `json:"task"`
	Subtasks    []taskAnswer `json:"subtasks"`
	Attachments []string     `json:"attachments"`
}

type batchAnswer struct {
	Batch         string `json:"batch"`
	Kind          string `json:"kind"`
	ID            string `json:"id"`
	Title         string `json:"title"`
	Items         int    `json:"items"`
	Trashed       string `json:"trashed"`
	DaysLeft      int    `json:"days_left"`
	InsideTrashed string `json:"inside_trashed"`
}

type trashAnswer struct {
	Zone      string        `json:"zone"`
	ZoneNote  string        `json:"zone_note"`
	Batches   []batchAnswer `json:"batches"`
	Truncated bool          `json:"truncated"`
}

const zoneUnknown = "Time zone unknown — times are in UTC; ask the person which city they are in."

// read calls a read tool and decodes its structured answer into out, failing on a refusal.
func (e *env) read(cs *mcp.ClientSession, name string, args map[string]any, out any) {
	e.t.Helper()
	res := e.call(cs, name, args)
	if res.IsError {
		e.t.Fatalf("%s %v refused: %s", name, args, text(res))
	}
	raw, err := json.Marshal(res.StructuredContent)
	if err != nil {
		e.t.Fatal(err)
	}
	if err := json.Unmarshal(raw, out); err != nil {
		e.t.Fatalf("%s answer %s: %v", name, raw, err)
	}
}

// refusal calls a tool and returns the plain sentence it answers with, failing when it answers anything else.
func (e *env) refusal(cs *mcp.ClientSession, name string, args map[string]any) string {
	e.t.Helper()
	res := e.call(cs, name, args)
	if !res.IsError {
		e.t.Fatalf("%s %v answered %v, want a refusal", name, args, res.StructuredContent)
	}
	return text(res)
}

func (e *env) agenda(cs *mcp.ClientSession, args map[string]any) agendaAnswer {
	e.t.Helper()
	var out agendaAnswer
	e.read(cs, "get_agenda", args, &out)
	return out
}

func (e *env) find(cs *mcp.ClientSession, args map[string]any) findAnswer {
	e.t.Helper()
	var out findAnswer
	e.read(cs, "find_tasks", args, &out)
	return out
}

// setGrantZone changes the zone a's grant carries (the consent page's).
func (e *env) setGrantZone(a account, zone string) {
	e.mu.Lock()
	c := e.callers[a.token]
	c.Zone = zone
	e.callers[a.token] = c
	e.mu.Unlock()
}

// setSettingsZone sets a's user_settings.timezone.
func (e *env) setSettingsZone(a account, zone string) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, `UPDATE user_settings SET timezone = $1 WHERE user_id = $2`, zone, a.user); err != nil {
		e.t.Fatal(err)
	}
}

// taskOpt shapes a task create (newTask's): the field and its mask path.
type taskOpt func(*pb.Task, *fieldmaskpb.FieldMask)

func task(id, list uuid.UUID, title string, opts ...taskOpt) *pb.Mutation {
	m := newTask(id, list, uuid.Nil, title, pb.TaskStatus_TASK_STATUS_TODO)
	for _, o := range opts {
		o(m.GetTask(), m.Mask)
	}
	return m
}

func onDays(start, end string) taskOpt {
	return func(t *pb.Task, m *fieldmaskpb.FieldMask) {
		t.ScheduleKind, t.StartDate, t.EndDate = pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, start, end
		m.Paths = append(m.Paths, "start_date", "end_date")
	}
}

func at(start, end, tz string) taskOpt {
	return func(t *pb.Task, m *fieldmaskpb.FieldMask) {
		s, err1 := time.Parse(time.RFC3339, start)
		f, err2 := time.Parse(time.RFC3339, end)
		if err1 != nil || err2 != nil {
			panic(fmt.Sprint(err1, err2))
		}
		t.ScheduleKind, t.StartAt, t.EndAt, t.Tz = pb.ScheduleKind_SCHEDULE_KIND_TIMED, timestamppb.New(s), timestamppb.New(f), tz
		m.Paths = append(m.Paths, "start_at", "end_at", "tz")
	}
}

func repeating(rule string, mode pb.RepeatMode, exdates ...string) taskOpt {
	return func(t *pb.Task, m *fieldmaskpb.FieldMask) {
		t.Rrule, t.RepeatMode, t.Exdates = rule, mode, exdates
		m.Paths = append(m.Paths, "rrule", "repeat_mode", "exdates")
	}
}

func status(s pb.TaskStatus) taskOpt {
	return func(t *pb.Task, _ *fieldmaskpb.FieldMask) { t.Status = s }
}

func priority(p uint32) taskOpt {
	return func(t *pb.Task, m *fieldmaskpb.FieldMask) {
		t.Priority = p
		m.Paths = append(m.Paths, "priority")
	}
}

func under(parent uuid.UUID) taskOpt {
	return func(t *pb.Task, m *fieldmaskpb.FieldMask) {
		t.ParentTaskId = parent.String()
		m.Paths = append(m.Paths, "parent_task_id")
	}
}

func described(md string) taskOpt {
	return func(t *pb.Task, m *fieldmaskpb.FieldMask) {
		t.DescriptionMd = md
		m.Paths = append(m.Paths, "description_md")
	}
}

func stepOf(goal uuid.UUID) taskOpt {
	return func(t *pb.Task, m *fieldmaskpb.FieldMask) {
		t.GoalId = goal.String()
		m.Paths = append(m.Paths, "goal_id")
	}
}

func sortKey(k string) taskOpt {
	return func(t *pb.Task, _ *fieldmaskpb.FieldMask) { t.SortKey = k }
}

func reminding(rs ...*pb.Reminder) taskOpt {
	return func(t *pb.Task, m *fieldmaskpb.FieldMask) {
		t.Reminders = rs
		m.Paths = append(m.Paths, "reminders")
	}
}

func beforeMin(n uint32) *pb.Reminder {
	return &pb.Reminder{Kind: &pb.Reminder_BeforeMin{BeforeMin: n}}
}

func link(taskID, tagID uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK_TAG, Id: tasktag.LinkID(taskID, tagID).String(),
		Op: pb.Op_OP_CREATE, Mask: mask("task_id", "tag_id"),
		Patch: &pb.Mutation_TaskTag{TaskTag: &pb.TaskTag{TaskId: taskID.String(), TagId: tagID.String()}}}
}

func trashIn(kind pb.EntityKind, id, batch uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kind, Id: id.String(), Op: pb.Op_OP_DELETE, TrashBatchId: batch.String()}
}

// lines flattens an agenda, one line per item in its order: "date title when [occ date] [continues]" for a task, "date
// event title (calendar) when [continues]" for an event.
func (a agendaAnswer) lines() []string {
	var out []string
	for _, d := range a.Days {
		for _, t := range d.Tasks {
			when := t.Date
			if t.EndDate != "" {
				when += ".." + t.EndDate
			}
			if t.Start != "" {
				when = t.Start + "-" + t.End
			}
			l := d.Date + " " + t.Title + " " + when
			if t.Occurrence != "" {
				l += " occ " + t.Occurrence
			}
			if t.Continues {
				l += " continues"
			}
			out = append(out, l)
		}
		for _, ev := range d.Events {
			l := fmt.Sprintf("%s event %s (%s) %s-%s", d.Date, ev.Title, ev.Calendar, ev.Start, ev.End)
			if ev.Continues {
				l += " continues"
			}
			out = append(out, l)
		}
	}
	return out
}

func (a agendaAnswer) task(date, title string) taskAnswer {
	for _, d := range a.Days {
		if d.Date != date {
			continue
		}
		for _, t := range d.Tasks {
			if t.Title == title {
				return t
			}
		}
	}
	return taskAnswer{}
}

func titles(ts []taskAnswer) []string {
	out := make([]string, 0, len(ts))
	for _, t := range ts {
		out = append(out, t.Title)
	}
	slices.Sort(out)
	return out
}

// get_agenda expands a repeating task into its occurrences in the range — the weekly days, an exdate skipped, a series
// that began before the range from its first day, an UNTIL end — each naming its occurrence; a done series is its own
// schedule only; a task spanning several days is listed on its first day in the range; all-day items come before timed
// ones; the answer names the zone and the person's now.
func TestAgendaExpandsRepeats(t *testing.T) {
	e := newEnv(t)
	a := e.account()
	due := pb.RepeatMode_REPEAT_MODE_DUE
	gym, health := uuid.New(), uuid.New()
	e.apply(a,
		newTag(health, "health", "", "a"),
		task(gym, a.inbox, "Gym", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=WEEKLY;BYDAY=MO,WE", due, "2026-12-16")),
		link(gym, health),
		// Tuesdays 18:00-19:00 in Chisinau (UTC+2 in winter).
		task(uuid.New(), a.inbox, "Choir", at("2026-12-15T16:00:00Z", "2026-12-15T17:00:00Z", "Europe/Chisinau"),
			repeating("FREQ=WEEKLY;BYDAY=TU", due)),
		task(uuid.New(), a.inbox, "Pills", onDays("2026-12-10", "2026-12-10"), repeating("FREQ=DAILY;UNTIL=20261216", due)),
		task(uuid.New(), a.inbox, "Party", onDays("2026-12-20", "2026-12-20")),
		task(uuid.New(), a.inbox, "Old habit", onDays("2026-12-21", "2026-12-21"), repeating("FREQ=DAILY", due),
			status(pb.TaskStatus_TASK_STATUS_DONE)),
		task(uuid.New(), a.inbox, "Trip", onDays("2026-12-26", "2026-12-29")),
		task(uuid.New(), a.inbox, "Later", at("2026-12-28T10:00:00Z", "2026-12-28T11:00:00Z", "Europe/Chisinau")),
		task(uuid.New(), a.inbox, "Someday"),
	)
	cs := e.connect(a.token, "")
	got := e.agenda(cs, map[string]any{"from": "2026-12-14", "to": "2026-12-27"})
	want := []string{
		"2026-12-14 Gym 2026-12-14 occ 2026-12-14",
		"2026-12-14 Pills 2026-12-14 occ 2026-12-14",
		"2026-12-15 Pills 2026-12-15 occ 2026-12-15",
		"2026-12-15 Choir 2026-12-15T18:00-2026-12-15T19:00 occ 2026-12-15",
		"2026-12-16 Pills 2026-12-16 occ 2026-12-16",
		"2026-12-20 Party 2026-12-20",
		"2026-12-21 Gym 2026-12-21 occ 2026-12-21",
		"2026-12-21 Old habit 2026-12-21",
		"2026-12-22 Choir 2026-12-22T18:00-2026-12-22T19:00 occ 2026-12-22",
		"2026-12-23 Gym 2026-12-23 occ 2026-12-23",
		"2026-12-26 Trip 2026-12-26..2026-12-29",
		"2026-12-27 Trip 2026-12-26..2026-12-29 continues",
	}
	if l := got.lines(); !slices.Equal(l, want) {
		t.Fatalf("agenda\n got %q\nwant %q", l, want)
	}
	if got.Zone != "Europe/Chisinau" || got.ZoneNote != "" || got.Now != "2026-12-13T12:00" || got.Truncated {
		t.Fatalf("zone %q note %q now %q truncated %v, want the grant's zone and its local now", got.Zone, got.ZoneNote, got.Now, got.Truncated)
	}
	if got.Days[0].Weekday != "Monday" {
		t.Fatalf("2026-12-14 weekday %q, want Monday", got.Days[0].Weekday)
	}
	occ := got.task("2026-12-21", "Gym")
	if occ.ID != gym.String() || occ.ListID != a.inbox.String() || occ.Continues || occ.Repeat != "every week on Mon, Wed" || occ.RepeatRule != "FREQ=WEEKLY;BYDAY=MO,WE" || !occ.AllDay ||
		occ.Date != "2026-12-21" || occ.List != "Inbox" || occ.Status != "todo" || occ.Priority != "none" || occ.Reminders == nil {
		t.Fatalf("an occurrence %+v", occ)
	}
	for _, date := range []string{"2026-12-14", "2026-12-21", "2026-12-23"} {
		if tags := got.task(date, "Gym").Tags; !slices.Equal(tags, []string{"health"}) {
			t.Errorf("Gym on %s: tags %q, want its tag on every occurrence", date, tags)
		}
	}
	if tags := got.task("2026-12-14", "Pills").Tags; tags == nil || len(tags) != 0 {
		t.Errorf("Pills: tags %#v, want none (an empty list)", tags)
	}
	if done := got.task("2026-12-21", "Old habit"); done.Status != "done" || done.Occurrence != "" {
		t.Fatalf("a done series %+v, want its own schedule, done, no occurrence", done)
	}

	// Every call is one log line by the tool's name; no title reaches the log.
	logs := e.logs.String()
	if !strings.Contains(logs, "tool=get_agenda") || !strings.Contains(logs, "outcome=ok") || strings.Contains(logs, "Gym") {
		t.Fatalf("log:\n%s", logs)
	}
}

// An item spanning several days — an all-day task over Mon-Wed, a timed one crossing midnight in the read's zone, a
// series' multi-day occurrence — is on every day it covers in the range, the same item, with continues on each day after
// its own first (a range that starts inside it included); an end at midnight closes the day before.
func TestAgendaListsMultiDayItemsOnEveryDay(t *testing.T) {
	e := newEnv(t)
	a := e.account()
	camp := uuid.New()
	e.apply(a,
		task(camp, a.inbox, "Camp", onDays("2026-12-14", "2026-12-16")),
		// 22:00-02:00 in Chisinau (UTC+2).
		task(uuid.New(), a.inbox, "Night shift", at("2026-12-14T20:00:00Z", "2026-12-15T00:00:00Z", "Europe/Chisinau")),
		// 20:00-midnight: it ends with the 15th, it does not start the 16th.
		task(uuid.New(), a.inbox, "Party", at("2026-12-15T18:00:00Z", "2026-12-15T22:00:00Z", "Europe/Chisinau")),
		task(uuid.New(), a.inbox, "Retreat", onDays("2026-12-16", "2026-12-17"), repeating("FREQ=WEEKLY", pb.RepeatMode_REPEAT_MODE_DUE)),
	)
	cs := e.connect(a.token, "")
	got := e.agenda(cs, map[string]any{"from": "2026-12-14", "to": "2026-12-17"})
	want := []string{
		"2026-12-14 Camp 2026-12-14..2026-12-16",
		"2026-12-14 Night shift 2026-12-14T22:00-2026-12-15T02:00",
		"2026-12-15 Camp 2026-12-14..2026-12-16 continues",
		"2026-12-15 Night shift 2026-12-14T22:00-2026-12-15T02:00 continues",
		"2026-12-15 Party 2026-12-15T20:00-2026-12-16T00:00",
		"2026-12-16 Camp 2026-12-14..2026-12-16 continues",
		"2026-12-16 Retreat 2026-12-16..2026-12-17 occ 2026-12-16",
		"2026-12-17 Retreat 2026-12-16..2026-12-17 occ 2026-12-16 continues",
	}
	if l := got.lines(); !slices.Equal(l, want) {
		t.Fatalf("agenda\n got %q\nwant %q", l, want)
	}
	if c := got.task("2026-12-16", "Camp"); c.ID != camp.String() {
		t.Fatalf("a continued day names the task itself: %+v", c)
	}
	if got := e.agenda(cs, map[string]any{"from": "2026-12-15"}).lines(); !slices.Equal(got, []string{
		"2026-12-15 Camp 2026-12-14..2026-12-16 continues",
		"2026-12-15 Night shift 2026-12-14T22:00-2026-12-15T02:00 continues",
		"2026-12-15 Party 2026-12-15T20:00-2026-12-16T00:00",
	}) {
		t.Fatalf("a range starting inside the items: %q", got)
	}
}

// A timed task's day is the one it falls on in the read's zone: 23:30 UTC is the next day in Chisinau. The default
// range is today in the zone.
func TestAgendaInZone(t *testing.T) {
	e := newEnv(t)
	a := e.account()
	unknown := uuid.New()
	e.apply(a, task(uuid.New(), a.inbox, "Late call", at("2026-12-14T23:30:00Z", "2026-12-15T00:15:00Z", "Europe/Chisinau")),
		task(unknown, a.inbox, "Lost zone", at("2026-12-15T10:00:00Z", "2026-12-15T11:00:00Z", "Europe/Chisinau")))
	// A zone this server's tzdata does not know (synced from a newer client): the task is still placed by its instants.
	if _, err := e.pool.Exec(e.ctx, `UPDATE task SET tz = 'Nowhere/City' WHERE id = $1`, unknown); err != nil {
		t.Fatal(err)
	}
	cs := e.connect(a.token, "")

	if got := e.agenda(cs, map[string]any{"from": "2026-12-15", "to": "2026-12-15"}).lines(); !slices.Equal(got,
		[]string{"2026-12-15 Late call 2026-12-15T01:30-2026-12-15T02:15", "2026-12-15 Lost zone 2026-12-15T12:00-2026-12-15T13:00"}) {
		t.Fatalf("Chisinau's 15th: %q", got)
	}
	if got := e.agenda(cs, map[string]any{"from": "2026-12-14", "to": "2026-12-14"}).lines(); len(got) != 0 {
		t.Fatalf("Chisinau's 14th: %q, want nothing", got)
	}
	utc := e.agenda(cs, map[string]any{"from": "2026-12-14", "zone": "UTC"})
	if got := utc.lines(); utc.Zone != "UTC" || !slices.Equal(got, []string{"2026-12-14 Late call 2026-12-14T23:30-2026-12-15T00:15"}) {
		t.Fatalf("UTC's 14th (to defaults to from): zone %q %q", utc.Zone, got)
	}

	e.clk.add(36*time.Hour + 30*time.Minute) // 2026-12-14T22:30Z: already the 15th in Chisinau, still the 14th in UTC
	today := e.agenda(cs, map[string]any{})
	if got := today.lines(); today.Now != "2026-12-15T00:30" || !slices.Equal(got, []string{"2026-12-15 Late call 2026-12-15T01:30-2026-12-15T02:15",
		"2026-12-15 Lost zone 2026-12-15T12:00-2026-12-15T13:00"}) {
		t.Fatalf("today in Chisinau: now %q %q", today.Now, got)
	}
	ny := e.agenda(cs, map[string]any{"zone": "America/New_York"})
	if got := ny.lines(); ny.Now != "2026-12-14T17:30" || !slices.Equal(got, []string{"2026-12-14 Late call 2026-12-14T18:30-2026-12-14T19:15"}) {
		t.Fatalf("today in New York, still the 14th: now %q %q", ny.Now, got)
	}
}

// Every read resolves its zone the same way — the call's, the person's settings', the grant's, the latest timed task's
// — and names it; with none known it answers in UTC and says so.
func TestReadsResolveTheZone(t *testing.T) {
	e := newEnv(t)
	a := e.account()
	id := uuid.New()
	e.apply(a, task(id, a.inbox, "Undated"))
	cs := e.connect(a.token, "")
	zoneOf := func(name string, args map[string]any) (string, string) {
		t.Helper()
		var out struct {
			Zone     string `json:"zone"`
			ZoneNote string `json:"zone_note"`
		}
		e.read(cs, name, args, &out)
		return out.Zone, out.ZoneNote
	}
	reads := map[string]map[string]any{"get_agenda": {}, "find_tasks": {}, "get_task": {"id": id.String()}, "get_trash": {}}
	every := func(want, wantNote string, extra map[string]any) {
		t.Helper()
		for name, args := range reads {
			args = maps(args, extra)
			if zone, note := zoneOf(name, args); zone != want || note != wantNote {
				t.Fatalf("%s %v: zone %q note %q, want %q %q", name, args, zone, note, want, wantNote)
			}
		}
	}

	every("Europe/Chisinau", "", nil) // the grant's
	e.setSettingsZone(a, "America/New_York")
	every("America/New_York", "", nil)
	every("Asia/Tokyo", "", map[string]any{"zone": "Asia/Tokyo"})
	every("America/New_York", "", map[string]any{"zone": "Mars/Olympus_Mons"}) // an unknown zone is skipped
	e.setSettingsZone(a, "")
	e.setGrantZone(a, "")
	every("UTC", zoneUnknown, nil)
	e.apply(a, task(uuid.New(), a.inbox, "Flight", at("2026-12-20T10:00:00Z", "2026-12-20T12:00:00Z", "Australia/Sydney")))
	every("Australia/Sydney", "", nil)
}

// maps is a copy of a with b's entries.
func maps(a, b map[string]any) map[string]any {
	out := make(map[string]any, len(a)+len(b))
	for k, v := range a {
		out[k] = v
	}
	for k, v := range b {
		out[k] = v
	}
	return out
}

// get_agenda shows the events of the person's visible calendars only: a hidden calendar's and another account's never.
func TestAgendaVisibleEventsOnly(t *testing.T) {
	e := newEnv(t)
	a, b := e.account(), e.account()
	work, hidden := e.calendar(a, "Work", false), e.calendar(a, "Holidays", true)
	e.allDayEvent(a, work, "Conference", "2026-12-15", "2026-12-16", false)
	e.allDayEvent(a, work, "Offsite", "2026-12-14", "2026-12-15", false)
	e.timedEvent(a, work, "Standup", "2026-12-15T08:00:00Z", "2026-12-15T08:15:00Z", false)
	e.timedEvent(a, work, "", "2026-12-15T12:00:00Z", "2026-12-15T13:00:00Z", true)
	e.timedEvent(a, work, "Tomorrow", "2026-12-16T08:00:00Z", "2026-12-16T09:00:00Z", false)
	e.allDayEvent(a, hidden, "Secret holiday", "2026-12-15", "2026-12-15", false)
	e.timedEvent(b, e.calendar(b, "B's calendar", false), "B's meeting", "2026-12-15T09:00:00Z", "2026-12-15T10:00:00Z", false)

	got := e.agenda(e.connect(a.token, ""), map[string]any{"from": "2026-12-15"})
	want := []string{
		"2026-12-15 event Conference (Work) 2026-12-15-2026-12-16",
		"2026-12-15 event Offsite (Work) 2026-12-14-2026-12-15 continues",
		"2026-12-15 event Standup (Work) 2026-12-15T10:00-2026-12-15T10:15",
		"2026-12-15 event Busy (Work) 2026-12-15T14:00-2026-12-15T15:00",
	}
	if l := got.lines(); !slices.Equal(l, want) {
		t.Fatalf("events\n got %q\nwant %q", l, want)
	}
	if ev := got.Days[0].Events; !ev[0].AllDay || ev[2].AllDay {
		t.Fatalf("all_day: %+v", ev)
	}
}

// calendar inserts a connected calendar of a's (the calendars block writes these rows; no client mutation does).
func (e *env) calendar(a account, name string, hidden bool) uuid.UUID {
	e.t.Helper()
	acc, cal := uuid.New(), uuid.New()
	var since *time.Time
	if hidden {
		now := e.clk.now()
		since = &now
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO calendar_account (id, workspace_id, user_id, provider, email) VALUES ($1, $2, $3, 'google', 'x@example.com')`,
		acc, a.ws, a.user); err != nil {
		e.t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO external_calendar (id, workspace_id, account_id, name, color, hidden, hidden_since, access, load_state, sort_key)
		VALUES ($1, $2, $3, $4, 'blue', $5, $6, 'owner', 'loaded', 'a')`, cal, a.ws, acc, name, hidden, since); err != nil {
		e.t.Fatal(err)
	}
	return cal
}

func (e *env) allDayEvent(a account, cal uuid.UUID, title, start, end string, busy bool) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO external_event (id, workspace_id, calendar_id, title, schedule_kind, start_date, end_date, response, kind, busy_only)
		VALUES ($1, $2, $3, $4, 'all_day', $5::date, $6::date, 'accepted', 'default', $7)`, uuid.New(), a.ws, cal, title, start, end, busy); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) timedEvent(a account, cal uuid.UUID, title, start, end string, busy bool) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO external_event (id, workspace_id, calendar_id, title, schedule_kind, start_at, end_at, tz, response, kind, busy_only)
		VALUES ($1, $2, $3, $4, 'timed', $5::timestamptz, $6::timestamptz, 'Europe/Chisinau', 'accepted', 'default', $7)`,
		uuid.New(), a.ws, cal, title, start, end, busy); err != nil {
		e.t.Fatal(err)
	}
}

// An agenda holds at most 500 items, the earliest; past them it says it was cut.
func TestAgendaCapsAt500(t *testing.T) {
	e := newEnv(t)
	a := e.account()
	due := pb.RepeatMode_REPEAT_MODE_DUE
	e.apply(a,
		task(uuid.New(), a.inbox, "A", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", due)),
		task(uuid.New(), a.inbox, "B", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", due)),
	)
	cs := e.connect(a.token, "")
	got := e.agenda(cs, map[string]any{"from": "2026-12-14", "to": "2027-10-09"}) // 300 days, 600 occurrences
	n := 0
	for _, d := range got.Days {
		n += len(d.Tasks) + len(d.Events)
	}
	if n != 500 || !got.Truncated || len(got.Days) != 250 || got.Days[249].Date != "2027-08-20" {
		t.Fatalf("items %d, truncated %v, days %d, last %q; want the first 500 over 250 days, cut", n, got.Truncated, len(got.Days), got.Days[len(got.Days)-1].Date)
	}
	if week := e.agenda(cs, map[string]any{"from": "2026-12-14", "to": "2026-12-20"}); week.Truncated || len(week.Days) != 7 {
		t.Fatalf("a week: %d days, truncated %v", len(week.Days), week.Truncated)
	}
}

// When the cap falls partway through a day, that day is left out whole: every listed day is complete, so asking again
// from the day after the last one listed misses nothing. A single day over the cap is listed in part and says so.
func TestAgendaCapKeepsWholeDays(t *testing.T) {
	e := newEnv(t)
	a := e.account()
	due := pb.RepeatMode_REPEAT_MODE_DUE
	e.apply(a,
		task(uuid.New(), a.inbox, "A", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", due)),
		task(uuid.New(), a.inbox, "B", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", due)),
		task(uuid.New(), a.inbox, "C", onDays("2026-12-14", "2026-12-14"), repeating("FREQ=DAILY", due)),
	)
	cs := e.connect(a.token, "")
	// 3 a day: the 500th item is the second of the 167th day (2027-05-29), so 166 whole days are listed.
	got := e.agenda(cs, map[string]any{"from": "2026-12-14", "to": "2027-10-09"})
	if !got.Truncated || len(got.Days) != 166 || got.Days[165].Date != "2027-05-28" {
		t.Fatalf("truncated %v, %d days, last %q; want 166 whole days to 2027-05-28", got.Truncated, len(got.Days), got.Days[len(got.Days)-1].Date)
	}
	for _, d := range got.Days {
		if len(d.Tasks) != 3 || d.Incomplete {
			t.Fatalf("%s: %d tasks, incomplete %v; want every listed day whole", d.Date, len(d.Tasks), d.Incomplete)
		}
	}
	next := e.agenda(cs, map[string]any{"from": "2027-05-29", "to": "2027-05-29"})
	if len(next.Days) != 1 || len(next.Days[0].Tasks) != 3 || next.Truncated {
		t.Fatalf("the day after the last one listed: %+v", next.Days)
	}

	// One day with more than 500 items: its first 500, marked incomplete.
	day := "2026-12-31"
	for range 6 {
		muts := make([]*pb.Mutation, 0, 84)
		for i := range cap(muts) {
			muts = append(muts, task(uuid.New(), a.inbox, fmt.Sprintf("Party %03d", i), onDays(day, day)))
		}
		e.apply(a, muts...)
	}
	full := e.agenda(cs, map[string]any{"from": day, "to": "2027-01-01"}) // 504 + 3 on the 31st, 3 on the 1st
	if !full.Truncated || len(full.Days) != 1 || full.Days[0].Date != day || len(full.Days[0].Tasks) != 500 || !full.Days[0].Incomplete {
		t.Fatalf("a day over the cap: truncated %v, %d days, first %q with %d tasks, incomplete %v", full.Truncated, len(full.Days),
			full.Days[0].Date, len(full.Days[0].Tasks), full.Days[0].Incomplete)
	}
}

// A range the tools cannot read is refused in plain words: a malformed date, an end before the start, more than 366 days.
func TestAgendaRefusesBadRange(t *testing.T) {
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	for _, c := range []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"from": "2026-13-01"}, "YYYY-MM-DD"},
		{map[string]any{"from": "tomorrow"}, "YYYY-MM-DD"},
		{map[string]any{"from": "2026-12-14", "to": "2026-12-13"}, "before"},
		{map[string]any{"from": "2026-12-14", "to": "2027-12-15"}, "366 days"},
	} {
		if got := e.refusal(cs, "get_agenda", c.args); !strings.Contains(got, c.want) {
			t.Errorf("%v: %q, want it to mention %q", c.args, got, c.want)
		}
	}
	if got := e.agenda(cs, map[string]any{"from": "2026-12-14", "to": "2027-12-14"}); got.Truncated {
		t.Fatalf("366 days: %+v", got)
	}
}

// A task in Trash — moved there itself, with its parent, or with its list — is in neither the agenda nor a search.
func TestTrashedTasksNotInAgendaOrFind(t *testing.T) {
	e := newEnv(t)
	a := e.account()
	old, gone := uuid.New(), uuid.New()
	on := onDays("2026-12-15", "2026-12-15")
	e.apply(a,
		newList(old, uuid.Nil, "Old", "", "b"),
		task(uuid.New(), old, "Milk in a trashed list", on),
		task(gone, a.inbox, "Milk trashed", on),
		task(uuid.New(), a.inbox, "Milk under a trashed task", on, under(gone)),
		task(uuid.New(), a.inbox, "Milk live", on),
	)
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_LIST, old), trash(pb.EntityKind_ENTITY_KIND_TASK, gone))
	cs := e.connect(a.token, "")
	if got := e.agenda(cs, map[string]any{"from": "2026-12-15"}).lines(); !slices.Equal(got, []string{"2026-12-15 Milk live 2026-12-15"}) {
		t.Fatalf("agenda %q", got)
	}
	if got := titles(e.find(cs, map[string]any{"text": "milk"}).Tasks); !slices.Equal(got, []string{"Milk live"}) {
		t.Fatalf("find %q", got)
	}
}

// find_tasks filters by text in the title or the description (any case, % and _ taken literally), list (id or name),
// tag (name or id), status, priority, with or without a date and a date range, each alone or together; a list or tag
// it cannot find — another account's id included — is refused in the same words as one that does not exist.
func TestFindTasksByTextAndFilters(t *testing.T) {
	e := newEnv(t)
	a, b := e.account(), e.account()
	work, home, errand, deep := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	milk, plumber, report, outline, wontFix := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	e.apply(a,
		newList(work, uuid.Nil, "Work", "blue", "b"),
		newList(home, uuid.Nil, "Home", "", "c"),
		newTag(errand, "errand", "", "a"),
		newTag(deep, "deep", "", "b"),
		task(milk, home, "Buy milk", priority(1)),
		task(plumber, home, "Call plumber", described("Bring the MILK crate"), priority(3), onDays("2026-12-15", "2026-12-15")),
		task(report, work, "Write report", status(pb.TaskStatus_TASK_STATUS_DONE), priority(2),
			at("2026-12-16T08:00:00Z", "2026-12-16T09:00:00Z", "Europe/Chisinau")),
		task(outline, work, "Outline", under(report)),
		task(uuid.New(), work, "Plan 100% effort", status(pb.TaskStatus_TASK_STATUS_BACKLOG)),
		task(uuid.New(), work, "1005 apples", status(pb.TaskStatus_TASK_STATUS_NOTE)),
		task(wontFix, work, "Won't fix", status(pb.TaskStatus_TASK_STATUS_WONT_DO), onDays("2026-12-20", "2026-12-20")),
		link(milk, errand), link(report, deep), link(wontFix, deep),
	)
	theirs := uuid.New()
	e.apply(b, newList(theirs, uuid.Nil, "Work", "", "b"), task(uuid.New(), theirs, "Buy milk too"))
	cs := e.connect(a.token, "")

	for _, c := range []struct {
		args map[string]any
		want []string
	}{
		{map[string]any{"text": "MILK"}, []string{"Buy milk", "Call plumber"}},
		{map[string]any{"text": "100%"}, []string{"Plan 100% effort"}},
		{map[string]any{"list": "work"}, []string{"1005 apples", "Outline", "Plan 100% effort", "Won't fix", "Write report"}},
		{map[string]any{"list": home.String()}, []string{"Buy milk", "Call plumber"}},
		{map[string]any{"tag": "Errand"}, []string{"Buy milk"}},
		{map[string]any{"tag": deep.String()}, []string{"Won't fix", "Write report"}},
		{map[string]any{"status": "done"}, []string{"Write report"}},
		{map[string]any{"status": "wont_do"}, []string{"Won't fix"}},
		{map[string]any{"status": "note"}, []string{"1005 apples"}},
		{map[string]any{"status": "backlog"}, []string{"Plan 100% effort"}},
		{map[string]any{"status": "todo", "list": "Work"}, []string{"Outline"}},
		{map[string]any{"priority": "high"}, []string{"Call plumber"}},
		{map[string]any{"priority": "none"}, []string{"1005 apples", "Outline", "Plan 100% effort", "Won't fix"}},
		{map[string]any{"scheduled": true}, []string{"Call plumber", "Won't fix", "Write report"}},
		{map[string]any{"scheduled": false}, []string{"1005 apples", "Buy milk", "Outline", "Plan 100% effort"}},
		{map[string]any{"from": "2026-12-16", "to": "2026-12-20"}, []string{"Won't fix", "Write report"}},
		{map[string]any{"from": "2026-12-17"}, []string{"Won't fix"}},
		{map[string]any{"to": "2026-12-15"}, []string{"Call plumber"}},
		{map[string]any{"text": "milk", "scheduled": true, "priority": "high", "list": "Home"}, []string{"Call plumber"}},
	} {
		if got := titles(e.find(cs, c.args).Tasks); !slices.Equal(got, c.want) {
			t.Errorf("find %v = %q, want %q", c.args, got, c.want)
		}
	}

	got := e.find(cs, map[string]any{"text": "report"})
	want := taskAnswer{ID: report.String(), Title: "Write report", List: "Work", ListID: work.String(), Status: "done", Priority: "medium", Tags: []string{"deep"},
		Start: "2026-12-16T10:00", End: "2026-12-16T11:00", Reminders: []string{}, Subtasks: 1}
	if len(got.Tasks) != 1 || !equalTask(got.Tasks[0], want) || got.Zone != "Europe/Chisinau" {
		t.Fatalf("find report: %+v (zone %q), want %+v", got.Tasks, got.Zone, want)
	}
	if o := e.find(cs, map[string]any{"text": "outline"}).Tasks; len(o) != 1 || o[0].Parent != report.String() {
		t.Fatalf("a subtask names its parent: %+v", o)
	}

	notFound := e.refusal(cs, "find_tasks", map[string]any{"list": "Nowhere"})
	if !strings.Contains(notFound, "No list") || !strings.Contains(notFound, "Nowhere") {
		t.Fatalf("unknown list: %q", notFound)
	}
	if got := e.refusal(cs, "find_tasks", map[string]any{"list": theirs.String()}); got != strings.Replace(notFound, "Nowhere", theirs.String(), 1) {
		t.Fatalf("another account's list: %q, want the unknown list's words", got)
	}
	for _, args := range []map[string]any{{"tag": "nope"}, {"status": "open"}, {"priority": "urgent"}, {"from": "2026-12-32"}} {
		if got := e.refusal(cs, "find_tasks", args); got == "" {
			t.Errorf("%v: an empty refusal", args)
		}
	}
}

func equalTask(a, b taskAnswer) bool {
	return a.ID == b.ID && a.Title == b.Title && a.List == b.List && a.ListID == b.ListID && a.Continues == b.Continues && a.Status == b.Status && a.Priority == b.Priority &&
		a.Parent == b.Parent && slices.Equal(a.Tags, b.Tags) && a.AllDay == b.AllDay && a.Date == b.Date && a.EndDate == b.EndDate &&
		a.Start == b.Start && a.End == b.End && a.Occurrence == b.Occurrence && a.Repeat == b.Repeat && a.RepeatRule == b.RepeatRule &&
		slices.Equal(a.Reminders, b.Reminders) && (a.Reminders == nil) == (b.Reminders == nil) && a.Subtasks == b.Subtasks &&
		a.Description == b.Description
}

// find_tasks answers a page at a time, newest first: 50 by default, up to 100, and the next page's number while there is
// one.
func TestFindTasksPages(t *testing.T) {
	e := newEnv(t)
	a := e.account()
	for range 2 {
		muts := make([]*pb.Mutation, 60)
		for i := range muts {
			muts[i] = task(uuid.New(), a.inbox, fmt.Sprintf("Task %d", i))
		}
		e.apply(a, muts...)
	}
	e.clk.add(time.Minute)
	e.apply(a, task(uuid.New(), a.inbox, "Newest"))
	cs := e.connect(a.token, "")

	seen := map[string]bool{}
	var sizes, next []int
	for page := 1; page != 0; {
		got := e.find(cs, map[string]any{"page": page})
		if page == 1 && got.Tasks[0].Title != "Newest" {
			t.Fatalf("page 1 starts with %q, want the newest task", got.Tasks[0].Title)
		}
		if got.Page != page {
			t.Fatalf("page %d answered as page %d", page, got.Page)
		}
		for _, x := range got.Tasks {
			if seen[x.ID] {
				t.Fatalf("%s on two pages", x.Title)
			}
			seen[x.ID] = true
		}
		sizes, next = append(sizes, len(got.Tasks)), append(next, got.NextPage)
		page = got.NextPage
	}
	if !slices.Equal(sizes, []int{50, 50, 21}) || !slices.Equal(next, []int{2, 3, 0}) || len(seen) != 121 {
		t.Fatalf("pages of %v, next %v, %d tasks", sizes, next, len(seen))
	}
	if got := e.find(cs, map[string]any{"limit": 100, "page": 2}); len(got.Tasks) != 21 || got.NextPage != 0 {
		t.Fatalf("limit 100, page 2: %d tasks, next %d", len(got.Tasks), got.NextPage)
	}
	for _, args := range []map[string]any{{"limit": 101}, {"limit": -1}, {"page": -1}} {
		if got := e.refusal(cs, "find_tasks", args); got == "" {
			t.Errorf("%v: an empty refusal", args)
		}
	}
}

// get_task answers a task of the caller's workspace only: another account's id is "not found" in the words a made-up
// or malformed id gets, never a hint that it exists; a task in Trash says so.
func TestGetTaskOtherWorkspaceNotFound(t *testing.T) {
	e := newEnv(t)
	a, b := e.account(), e.account()
	mine, gone, theirs := uuid.New(), uuid.New(), uuid.New()
	e.apply(a, task(mine, a.inbox, "Mine"), task(gone, a.inbox, "Gone"))
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_TASK, gone))
	e.apply(b, task(theirs, b.inbox, "Theirs"))
	cs := e.connect(a.token, "")

	var got taskDetail
	e.read(cs, "get_task", map[string]any{"id": mine.String()}, &got)
	if got.Task.ID != mine.String() || got.Task.Title != "Mine" {
		t.Fatalf("own task: %+v", got)
	}
	const notFound = "No task has that id. find_tasks and get_agenda give the ids."
	for _, id := range []string{theirs.String(), uuid.NewString(), "not-an-id"} {
		if got := e.refusal(cs, "get_task", map[string]any{"id": id}); got != notFound {
			t.Errorf("get_task %s: %q, want %q", id, got, notFound)
		}
	}
	if got := e.refusal(cs, "get_task", map[string]any{"id": gone.String()}); got != "That task is in Trash: get_trash lists what can be restored." {
		t.Errorf("a trashed task: %q", got)
	}
}

// get_task answers a task's description, live subtasks in order, tags, reminders and repeat in words, and the names of
// the files its description shows (the workspace's own only).
func TestGetTaskDetails(t *testing.T) {
	e := newEnv(t)
	a, b := e.account(), e.account()
	work, errand, deep := uuid.New(), uuid.New(), uuid.New()
	trip, hotel, pack, socks, old := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	ticket, photo, draft, theirs := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	md := fmt.Sprintf("Bring [ticket.pdf](att:%s) and ![](att:%s), not [that](att:%s)", ticket, photo, theirs)
	e.apply(a,
		newList(work, uuid.Nil, "Work", "", "b"),
		newTag(errand, "errand", "", "b"), newTag(deep, "deep", "", "a"),
		task(trip, work, "Plan trip", described(md), priority(3), at("2026-12-18T07:00:00Z", "2026-12-18T08:30:00Z", "Europe/Chisinau"),
			repeating("FREQ=WEEKLY;BYDAY=FR", pb.RepeatMode_REPEAT_MODE_DUE), reminding(beforeMin(60), beforeMin(0))),
		task(pack, work, "Pack", under(trip), sortKey("a2")),
		task(hotel, work, "Book hotel", under(trip), sortKey("a1")),
		task(socks, work, "Socks", under(pack)),
		task(old, work, "Old", under(trip)),
		link(trip, errand), link(trip, deep),
	)
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_TASK, old))
	theirTask := uuid.New()
	e.apply(b, task(theirTask, b.inbox, "Theirs"))
	e.attachment(a, trip, ticket, "ticket.pdf", true)
	e.attachment(a, trip, photo, "map.png", true)
	e.attachment(a, trip, draft, "draft.txt", false) // the task's, but its description does not show it
	e.attachment(b, theirTask, theirs, "secret.pdf", false)

	var got taskDetail
	e.read(e.connect(a.token, ""), "get_task", map[string]any{"id": trip.String()}, &got)
	want := taskAnswer{ID: trip.String(), Title: "Plan trip", List: "Work", ListID: work.String(), Status: "todo", Priority: "high", Tags: []string{"deep", "errand"},
		Start: "2026-12-18T09:00", End: "2026-12-18T10:30", Repeat: "every week on Fri", RepeatRule: "FREQ=WEEKLY;BYDAY=FR",
		Reminders: []string{"1 hour before", "at the start"}, Subtasks: 2, Description: md}
	if !equalTask(got.Task, want) {
		t.Fatalf("task\n got %+v\nwant %+v", got.Task, want)
	}
	if len(got.Subtasks) != 2 || got.Subtasks[0].Title != "Book hotel" || got.Subtasks[1].Title != "Pack" ||
		got.Subtasks[1].Subtasks != 1 || got.Subtasks[0].Parent != trip.String() || got.Subtasks[0].Description != "" {
		t.Fatalf("subtasks %+v", got.Subtasks)
	}
	if !slices.Equal(got.Attachments, []string{"ticket.pdf", "map.png"}) {
		t.Fatalf("attachments %q", got.Attachments)
	}
}

// attachment inserts a file of a's task (a client creates the row and uploads; the content is not read here), referred
// to by a description or not.
func (e *env) attachment(a account, taskID, id uuid.UUID, name string, referenced bool) {
	e.t.Helper()
	var since *time.Time
	if !referenced {
		now := e.clk.now()
		since = &now
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO attachment (id, workspace_id, task_id, kind, name, mime, size_bytes, referenced, unreferenced_since)
		VALUES ($1, $2, $3, 'file', $4, 'application/pdf', 10, $5, $6)`, id, a.ws, taskID, name, referenced, since); err != nil {
		e.t.Fatal(err)
	}
}

// get_trash lists the caller's Trash by batch, newest first: the root's kind, id and title, how many rows went with it,
// when, the days left of 30, and the trashed list or task a batch was inside (to restore first).
func TestGetTrashBatches(t *testing.T) {
	e := newEnv(t)
	a, b := e.account(), e.account()
	projects, draft, party, someday := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	e.apply(a,
		newList(projects, uuid.Nil, "Projects", "", "b"),
		task(draft, projects, "Draft"),
		task(uuid.New(), projects, "Spec"),
		task(uuid.New(), projects, "Review"),
		task(party, a.inbox, "Party"),
		task(uuid.New(), a.inbox, "Cake", under(party)),
		task(uuid.New(), a.inbox, "Music", under(party)),
		newTag(someday, "someday", "", "a"),
	)
	b1, b2, b3, b4 := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	e.apply(a, trashIn(pb.EntityKind_ENTITY_KIND_TASK, draft, b1)) // 2026-12-13 10:00 UTC
	e.clk.add(24 * time.Hour)
	e.apply(a, trashIn(pb.EntityKind_ENTITY_KIND_LIST, projects, b2))
	e.clk.add(24 * time.Hour)
	e.apply(a, trashIn(pb.EntityKind_ENTITY_KIND_TASK, party, b3))
	e.clk.add(24 * time.Hour)
	e.apply(a, trashIn(pb.EntityKind_ENTITY_KIND_TAG, someday, b4))
	gone := uuid.New()
	e.apply(b, task(gone, b.inbox, "Their secret"))
	e.apply(b, trash(pb.EntityKind_ENTITY_KIND_TASK, gone))
	e.clk.add(time.Hour)

	var got trashAnswer
	e.read(e.connect(a.token, ""), "get_trash", map[string]any{}, &got)
	want := []batchAnswer{
		{Batch: b4.String(), Kind: "tag", ID: someday.String(), Title: "someday", Items: 1, Trashed: "2026-12-16T12:00", DaysLeft: 30},
		{Batch: b3.String(), Kind: "task", ID: party.String(), Title: "Party", Items: 3, Trashed: "2026-12-15T12:00", DaysLeft: 29},
		{Batch: b2.String(), Kind: "list", ID: projects.String(), Title: "Projects", Items: 3, Trashed: "2026-12-14T12:00", DaysLeft: 28},
		{Batch: b1.String(), Kind: "task", ID: draft.String(), Title: "Draft", Items: 1, Trashed: "2026-12-13T12:00", DaysLeft: 27, InsideTrashed: "Projects"},
	}
	if !slices.Equal(got.Batches, want) || got.Zone != "Europe/Chisinau" || got.Truncated {
		t.Fatalf("trash\n got %+v\nwant %+v", got, want)
	}
}

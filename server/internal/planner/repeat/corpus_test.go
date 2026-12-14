package repeat_test

import (
	"bytes"
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/cover"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/repeat"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/planner/tasktag"
)

// The corpus is proto/testdata/repeat/cases.json, shared with the web's model/repeat
// (web/src/lib/model/repeat.corpus.test.ts): the same inputs through the same fake store give the
// same mutations, field for field, in the same order. Its $comment describes the shape.

type jsonReminder struct {
	BeforeMin *int `json:"beforeMin,omitempty"`
	Day       *struct {
		DaysBefore int `json:"daysBefore"`
		Minute     int `json:"minute"`
	} `json:"day,omitempty"`
}

type jsonCover struct {
	Source         string `json:"source"`
	Ref            string `json:"ref"`
	Color          string `json:"color"`
	FocusX         int    `json:"focusX"`
	FocusY         int    `json:"focusY"`
	PhotoID        string `json:"photoId"`
	AuthorName     string `json:"authorName"`
	AuthorUsername string `json:"authorUsername"`
}

// jsonTask is a task in proto JSON (the fields the corpus uses).
type jsonTask struct {
	ID            string         `json:"id"`
	ListID        string         `json:"listId"`
	ParentTaskID  string         `json:"parentTaskId"`
	Title         string         `json:"title"`
	DescriptionMD string         `json:"descriptionMd"`
	Status        string         `json:"status"`
	Priority      int            `json:"priority"`
	SortKey       string         `json:"sortKey"`
	ScheduleKind  string         `json:"scheduleKind"`
	StartDate     string         `json:"startDate"`
	EndDate       string         `json:"endDate"`
	StartAt       string         `json:"startAt"`
	EndAt         string         `json:"endAt"`
	TZ            string         `json:"tz"`
	DeletedAt     string         `json:"deletedAt"`
	RRule         string         `json:"rrule"`
	RepeatMode    string         `json:"repeatMode"`
	Exdates       []string       `json:"exdates"`
	Reminders     []jsonReminder `json:"reminders"`
	Cover         *jsonCover     `json:"cover"`
	GoalID        string         `json:"goalId"`
}

type wantEdit struct {
	Op     string                     `json:"op"`
	Entity string                     `json:"entity"`
	ID     string                     `json:"id"`
	Paths  []string                   `json:"paths"`
	Task   map[string]json.RawMessage `json:"task"`
	Link   *struct {
		TaskID string `json:"taskId"`
		TagID  string `json:"tagId"`
	} `json:"link"`
}

type corpusCase struct {
	Name     string     `json:"name"`
	Task     jsonTask   `json:"task"`
	Children []jsonTask `json:"children"`
	List     []jsonTask `json:"list"`
	Tags     []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"tags"`
	Op   string `json:"op"`
	Args struct {
		Date     string    `json:"date"`
		CopyID   string    `json:"copyId"`
		Today    string    `json:"today"`
		Status   string    `json:"status"`
		Schedule *jsonTask `json:"schedule"`
		Defaults *struct {
			Timed  []jsonReminder `json:"timed"`
			AllDay []jsonReminder `json:"allDay"`
		} `json:"defaults"`
		HeaderSortKey string `json:"headerSortKey"`
		RRule         string `json:"rrule"`
		Mode          string `json:"mode"`
	} `json:"args"`
	Want []wantEdit `json:"want"`
	Next *string    `json:"next"`
}

func loadCorpus(t *testing.T) []corpusCase {
	t.Helper()
	b, err := os.ReadFile("../../../../proto/testdata/repeat/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Comment string       `json:"$comment"`
		Cases   []corpusCase `json:"cases"`
	}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields() // a field this test would ignore is a binding it would not check
	if err := dec.Decode(&doc); err != nil {
		t.Fatal(err)
	}
	return doc.Cases
}

var (
	statuses = map[string]task.Status{
		"TASK_STATUS_BACKLOG": task.StatusBacklog, "TASK_STATUS_TODO": task.StatusTodo, "TASK_STATUS_DONE": task.StatusDone,
		"TASK_STATUS_NOTE": task.StatusNote, "TASK_STATUS_WONT_DO": task.StatusWontDo,
	}
	kinds = map[string]task.ScheduleKind{
		"SCHEDULE_KIND_NONE": task.ScheduleNone, "SCHEDULE_KIND_ALL_DAY": task.ScheduleAllDay, "SCHEDULE_KIND_TIMED": task.ScheduleTimed,
	}
	modes = map[string]task.RepeatMode{
		"": task.RepeatDue, "REPEAT_MODE_UNSPECIFIED": task.RepeatDue, "REPEAT_MODE_DUE": task.RepeatDue, "REPEAT_MODE_COMPLETION": task.RepeatCompletion,
	}
	sources = map[string]cover.Source{"COVER_SOURCE_UNSPLASH": cover.Unsplash, "COVER_SOURCE_UPLOAD": cover.Upload, "COVER_SOURCE_NONE": cover.None}
)

func nameOf[K comparable](m map[string]K, v K, zero string) string {
	for name, x := range m {
		if x == v && name != "" && name != "REPEAT_MODE_UNSPECIFIED" {
			return name
		}
	}
	return zero
}

func id(t *testing.T, s string) uuid.UUID {
	t.Helper()
	u, err := uuid.Parse(s)
	if err != nil {
		t.Fatalf("id %q: %v", s, err)
	}
	return u
}

func instant(t *testing.T, s string) *time.Time {
	t.Helper()
	if s == "" {
		return nil
	}
	i, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		t.Fatalf("instant %q: %v", s, err)
	}
	return &i
}

func date(t *testing.T, s string) *task.Date {
	t.Helper()
	if s == "" {
		return nil
	}
	d, err := task.ParseDate(s)
	if err != nil {
		t.Fatal(err)
	}
	return &d
}

func reminders(t *testing.T, js []jsonReminder) []reminder.Reminder {
	t.Helper()
	var out []reminder.Reminder
	for _, r := range js {
		switch {
		case r.BeforeMin != nil:
			out = append(out, reminder.Reminder{Kind: reminder.Timed, BeforeMin: *r.BeforeMin})
		case r.Day != nil:
			out = append(out, reminder.Reminder{Kind: reminder.AllDay, DaysBefore: r.Day.DaysBefore, Minute: r.Day.Minute})
		default:
			t.Fatal("a reminder with no arm")
		}
	}
	return out
}

func taskOf(t *testing.T, j jsonTask) task.Task {
	t.Helper()
	out := task.Task{
		Title: j.Title, DescriptionMD: j.DescriptionMD, Priority: j.Priority, SortKey: j.SortKey, TZ: j.TZ, RRule: j.RRule,
		StartDate: date(t, j.StartDate), EndDate: date(t, j.EndDate), StartAt: instant(t, j.StartAt), EndAt: instant(t, j.EndAt),
		DeletedAt: instant(t, j.DeletedAt), Reminders: reminders(t, j.Reminders),
	}
	if j.ID != "" {
		out.ID = id(t, j.ID)
	}
	if j.ListID != "" {
		out.ListID = id(t, j.ListID)
	}
	if j.ParentTaskID != "" {
		p := id(t, j.ParentTaskID)
		out.ParentTaskID = &p
	}
	var ok bool
	if j.Status != "" {
		if out.Status, ok = statuses[j.Status]; !ok {
			t.Fatalf("status %q", j.Status)
		}
	}
	out.ScheduleKind = task.ScheduleNone
	if j.ScheduleKind != "" {
		if out.ScheduleKind, ok = kinds[j.ScheduleKind]; !ok {
			t.Fatalf("schedule kind %q", j.ScheduleKind)
		}
	}
	if out.RepeatMode, ok = modes[j.RepeatMode]; !ok {
		t.Fatalf("repeat mode %q", j.RepeatMode)
	}
	for _, x := range j.Exdates {
		out.Exdates = append(out.Exdates, *date(t, x))
	}
	if j.GoalID != "" {
		g := id(t, j.GoalID)
		out.GoalID = &g
	}
	if c := j.Cover; c != nil {
		out.Cover = &cover.Cover{
			Source: sources[c.Source], Ref: c.Ref, Color: c.Color, FocusX: uint8(c.FocusX), FocusY: uint8(c.FocusY),
			PhotoID: c.PhotoID, AuthorName: c.AuthorName, AuthorUsername: c.AuthorUsername,
		}
	}
	return out
}

// fakeRepo is the corpus' store: tasksIn and childrenOf by sort key then id, as the web's engine.
type fakeRepo struct {
	pool   []task.Task
	series uuid.UUID
	tags   []uuid.UUID
}

func (f fakeRepo) ordered(keep func(task.Task) bool) []task.Task {
	var out []task.Task
	for _, x := range f.pool {
		if keep(x) {
			out = append(out, x)
		}
	}
	slices.SortStableFunc(out, func(a, b task.Task) int {
		if c := strings.Compare(a.SortKey, b.SortKey); c != 0 {
			return c
		}
		return strings.Compare(a.ID.String(), b.ID.String())
	})
	return out
}

func (f fakeRepo) ChildrenOf(id uuid.UUID) []task.Task {
	return f.ordered(func(x task.Task) bool { return x.ParentTaskID != nil && *x.ParentTaskID == id })
}

// LastKey is the last row's key of the web's tasksIn or childrenOf, as copyOf reads it there.
func (f fakeRepo) LastKey(listID uuid.UUID, parent *uuid.UUID) string {
	var rows []task.Task
	if parent == nil {
		rows = f.ordered(func(x task.Task) bool { return x.ListID == listID })
	} else {
		rows = f.ChildrenOf(*parent)
	}
	if len(rows) == 0 {
		return ""
	}
	return rows[len(rows)-1].SortKey
}

func (f fakeRepo) LiveTagsOf(taskID uuid.UUID) []uuid.UUID {
	if taskID == f.series {
		return f.tags
	}
	return nil
}

// field is the edit's value at a mask path in proto JSON (alwaysEmitImplicit), as the web's toJson writes it.
func field(t *testing.T, x task.Task, path string) any {
	t.Helper()
	str := func(d *task.Date) string {
		if d == nil {
			return ""
		}
		return d.String()
	}
	switch path {
	case "list_id":
		return x.ListID.String()
	case "parent_task_id":
		if x.ParentTaskID == nil {
			return ""
		}
		return x.ParentTaskID.String()
	case "title":
		return x.Title
	case "description_md":
		return x.DescriptionMD
	case "status":
		return nameOf(statuses, x.Status, "TASK_STATUS_UNSPECIFIED")
	case "priority":
		return x.Priority
	case "sort_key":
		return x.SortKey
	case "header_sort_key":
		return x.HeaderSortKey
	case "schedule_kind":
		return nameOf(kinds, x.ScheduleKind, "SCHEDULE_KIND_UNSPECIFIED")
	case "start_date":
		return str(x.StartDate)
	case "end_date":
		return str(x.EndDate)
	case "start_at":
		return x.StartAt
	case "end_at":
		return x.EndAt
	case "tz":
		return x.TZ
	case "rrule":
		return x.RRule
	case "repeat_mode":
		return nameOf(modes, x.RepeatMode, "REPEAT_MODE_UNSPECIFIED")
	case "exdates":
		out := []string{}
		for _, d := range x.Exdates {
			out = append(out, d.String())
		}
		return out
	case "reminders":
		out := []any{}
		for _, r := range x.Reminders {
			switch r.Kind {
			case reminder.Timed:
				out = append(out, map[string]any{"beforeMin": r.BeforeMin})
			case reminder.AllDay:
				out = append(out, map[string]any{"day": map[string]any{"daysBefore": r.DaysBefore, "minute": r.Minute}})
			default:
				t.Fatalf("a reminder of kind %d", r.Kind)
			}
		}
		return out
	case "goal_id":
		if x.GoalID == nil {
			return ""
		}
		return x.GoalID.String()
	case "cover":
		if x.Cover == nil {
			return nil
		}
		c := x.Cover
		return map[string]any{
			"source": nameOf(sources, c.Source, "COVER_SOURCE_UNSPECIFIED"), "ref": c.Ref, "color": c.Color,
			"focusX": c.FocusX, "focusY": c.FocusY, "photoId": c.PhotoID, "authorName": c.AuthorName, "authorUsername": c.AuthorUsername,
		}
	}
	t.Fatalf("no encoding for path %q", path)
	return nil
}

func camel(path string) string {
	parts := strings.Split(path, "_")
	for i := 1; i < len(parts); i++ {
		parts[i] = strings.ToUpper(parts[i][:1]) + parts[i][1:]
	}
	return strings.Join(parts, "")
}

func generic(t *testing.T, v any) any {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	var out any
	if err := json.Unmarshal(b, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func checkEdits(t *testing.T, got []repeat.Edit, want []wantEdit) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("%d edits, want %d: %+v", len(got), len(want), got)
	}
	for i, w := range want {
		g := got[i]
		if w.Op != "create" && w.Op != "update" {
			t.Fatalf("edit %d: op %q", i, w.Op)
		}
		op := map[string]planner.Op{"create": planner.OpCreate, "update": planner.OpUpdate}[w.Op]
		if g.Op != op {
			t.Errorf("edit %d: op %v, want %s", i, g.Op, w.Op)
		}
		if !slices.Equal(g.Paths, w.Paths) {
			t.Errorf("edit %d: paths %v, want %v", i, g.Paths, w.Paths)
		}
		switch w.Entity {
		case "task_tag":
			if g.Link == nil {
				t.Fatalf("edit %d: a task edit, want a link", i)
			}
			if g.Link.ID.String() != w.ID || g.Link.TaskID.String() != w.Link.TaskID || g.Link.TagID.String() != w.Link.TagID {
				t.Errorf("edit %d: link %s (%s, %s), want %s (%s, %s)", i, g.Link.ID, g.Link.TaskID, g.Link.TagID, w.ID, w.Link.TaskID, w.Link.TagID)
			}
			if g.Link.ID != tasktag.LinkID(g.Link.TaskID, g.Link.TagID) {
				t.Errorf("edit %d: link id is not LinkID of its pair", i)
			}
		case "task":
			if g.Link != nil {
				t.Fatalf("edit %d: a link, want a task edit", i)
			}
			if g.Task.ID.String() != w.ID {
				t.Errorf("edit %d: id %s, want %s", i, g.Task.ID, w.ID)
			}
			if len(w.Task) != len(w.Paths) {
				t.Fatalf("edit %d: the corpus gives %d fields for %d paths", i, len(w.Task), len(w.Paths))
			}
			for _, p := range w.Paths {
				raw, ok := w.Task[camel(p)]
				if !ok {
					t.Fatalf("edit %d: the corpus has no %s", i, camel(p))
				}
				checkField(t, i, p, field(t, g.Task, p), raw)
			}
		default:
			t.Fatalf("edit %d: entity %q", i, w.Entity)
		}
	}
}

func checkField(t *testing.T, i int, path string, got any, raw json.RawMessage) {
	t.Helper()
	if g, isInstant := got.(*time.Time); isInstant { // compared as instants, not as spellings
		var w *string
		if err := json.Unmarshal(raw, &w); err != nil {
			t.Fatal(err)
		}
		switch {
		case g == nil && w == nil:
		case g == nil || w == nil:
			t.Errorf("edit %d: %s = %v, want %s", i, path, g, raw)
		case !g.Equal(*instant(t, *w)):
			t.Errorf("edit %d: %s = %s, want %s", i, path, g.UTC().Format(time.RFC3339Nano), *w)
		}
		return
	}
	var want any
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatal(err)
	}
	if g := generic(t, got); !reflect.DeepEqual(g, want) {
		t.Errorf("edit %d: %s = %s, want %s", i, path, mustJSON(g), raw)
	}
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func TestCorpus(t *testing.T) {
	cases := loadCorpus(t)
	if len(cases) < 30 {
		t.Fatalf("corpus has %d cases, want at least 30", len(cases))
	}
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) { runCase(t, c) })
	}
}

func runCase(t *testing.T, c corpusCase) {
	series := taskOf(t, c.Task)
	// Spare capacity behind the exdates: an append-and-sort in place would show in the input.
	series.Exdates = append(make([]task.Date, 0, len(series.Exdates)+4), series.Exdates...)
	before := taskOf(t, c.Task)
	before.Exdates = append([]task.Date{}, before.Exdates...)
	repo := fakeRepo{series: series.ID, pool: []task.Task{series}}
	for _, j := range append(append([]jsonTask{}, c.Children...), c.List...) {
		repo.pool = append(repo.pool, taskOf(t, j))
	}
	for _, g := range c.Tags {
		repo.tags = append(repo.tags, id(t, g.ID))
	}
	a := c.Args
	day := func(s string) recurrence.Day {
		d, err := recurrence.ParseDay(s)
		if err != nil {
			t.Fatal(err)
		}
		return d
	}
	var defaults repeat.Defaults
	if a.Defaults != nil {
		defaults = repeat.Defaults{Timed: reminders(t, a.Defaults.Timed), AllDay: reminders(t, a.Defaults.AllDay)}
	}
	var (
		edits []repeat.Edit
		next  *recurrence.Day
		ok    bool
	)
	switch c.Op {
	case "close":
		status := map[string]repeat.Closed{"TASK_STATUS_DONE": repeat.Done, "TASK_STATUS_WONT_DO": repeat.WontDo}[a.Status]
		edits, next, ok = repeat.CloseOccurrence(repo, series, a.Date, id(t, a.CopyID), day(a.Today), status)
	case "skip":
		edits, next, ok = repeat.SkipOccurrence(repo, series, a.Date, day(a.Today))
	case "detach":
		var schedule *task.Task
		if a.Schedule != nil {
			s := taskOf(t, *a.Schedule)
			schedule = &s
		}
		edits, ok = repeat.DetachOccurrence(repo, series, a.Date, id(t, a.CopyID), schedule, day(a.Today), defaults, a.HeaderSortKey)
	case "endBefore":
		var e repeat.Edit
		if e, ok = repeat.EndBefore(series, a.Date); ok {
			edits = []repeat.Edit{e}
		}
	case "setRepeat":
		mode := map[string]task.RepeatMode{"due": task.RepeatDue, "completion": task.RepeatCompletion}[a.Mode]
		var e repeat.Edit
		if e, ok = repeat.SetRepeat(series, a.RRule, mode, a.Today, defaults); ok {
			edits = []repeat.Edit{e}
		}
	case "setSchedule":
		var e repeat.Edit
		if e, ok = repeat.SetSchedule(series, taskOf(t, *a.Schedule), defaults); ok {
			edits = []repeat.Edit{e}
		}
	case "closeTree":
		status := map[string]repeat.Closed{"TASK_STATUS_DONE": repeat.Done, "TASK_STATUS_WONT_DO": repeat.WontDo}[a.Status]
		edits, ok = repeat.CloseTree(repo, series, status)
	default:
		t.Fatalf("op %q", c.Op)
	}
	if !reflect.DeepEqual(series, before) {
		t.Errorf("the input task changed:\n got %+v\nwant %+v", series, before)
	}
	if c.Want == nil {
		if ok || edits != nil {
			t.Fatalf("ok %v with %d edits, want refused", ok, len(edits))
		}
	} else {
		if !ok {
			t.Fatal("refused, want edits")
		}
		checkEdits(t, edits, c.Want)
	}
	if c.Op == "close" || c.Op == "skip" {
		got := ""
		if next != nil {
			got = next.String()
		}
		want := ""
		if c.Next != nil {
			want = *c.Next
		}
		if got != want {
			t.Errorf("next %q, want %q", got, want)
		}
	}
}

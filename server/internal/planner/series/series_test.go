package series_test

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
)

func corpus(t *testing.T, name string, v any) {
	t.Helper()
	b, err := os.ReadFile("../../../../proto/testdata/recurrence/" + name)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, v); err != nil {
		t.Fatal(err)
	}
}

func day(t *testing.T, s string) recurrence.Day {
	t.Helper()
	d, err := recurrence.ParseDay(s)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func date(t *testing.T, s string) task.Date {
	t.Helper()
	d, err := task.ParseDate(s)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func instant(t *testing.T, s string) time.Time {
	t.Helper()
	i, err := time.Parse(time.RFC3339, s)
	if err != nil {
		t.Fatal(err)
	}
	return i
}

func mode(s string) task.RepeatMode {
	if s == "completion" {
		return task.RepeatCompletion
	}
	return task.RepeatDue
}

// allDay is a live to-do series on start..end (a plain task when rule is "").
func allDay(t *testing.T, rule, start, end string, exdates ...string) task.Task {
	t.Helper()
	s, e := date(t, start), date(t, end)
	x := task.Task{ID: uuid.New(), Status: task.StatusTodo, ScheduleKind: task.ScheduleAllDay, StartDate: &s, EndDate: &e,
		RRule: rule, RepeatMode: task.RepeatDue}
	for _, d := range exdates {
		x.Exdates = append(x.Exdates, date(t, d))
	}
	return x
}

// timed is a live to-do series from start to end (RFC 3339) in tz.
func timed(t *testing.T, rule, start, end, tz string, exdates ...string) task.Task {
	t.Helper()
	s, e := instant(t, start), instant(t, end)
	x := task.Task{ID: uuid.New(), Status: task.StatusTodo, ScheduleKind: task.ScheduleTimed, StartAt: &s, EndAt: &e, TZ: tz,
		RRule: rule, RepeatMode: task.RepeatDue}
	for _, d := range exdates {
		x.Exdates = append(x.Exdates, date(t, d))
	}
	return x
}

// walk is the anchor and up to n occurrences after it, through After.
func walk(s series.Series, n int) []recurrence.Day {
	out := []recurrence.Day{s.Anchor}
	for d := s.Anchor; len(out) <= n; {
		next, ok := s.After(d)
		if !ok {
			break
		}
		out = append(out, next)
		d = next
	}
	return out
}

func strs(ds []recurrence.Day) []string {
	out := make([]string, len(ds))
	for i, d := range ds {
		out[i] = d.String()
	}
	return out
}

// expand.json's `future` through the series of a fixture task (an all-day task on the anchor):
// COUNT relative to the current occurrence, UNTIL, exdates, the mode (the web reads it the same way).
func TestExpandCorpusFuture(t *testing.T) {
	var c struct {
		Cases []struct {
			Name, Rule, Mode, Anchor string
			Exdates, Future          []string
		} `json:"cases"`
	}
	corpus(t, "expand.json", &c)
	if len(c.Cases) < 25 {
		t.Fatalf("corpus too small: %d cases", len(c.Cases))
	}
	for _, x := range c.Cases {
		t.Run(x.Name, func(t *testing.T) {
			tk := allDay(t, x.Rule, x.Anchor, x.Anchor, x.Exdates...)
			tk.RepeatMode = mode(x.Mode)
			s, ok := series.Of(tk)
			if !ok {
				t.Fatal("not a series")
			}
			anchor := day(t, x.Anchor)
			if s.Anchor != anchor {
				t.Fatalf("anchor %s, want %s", s.Anchor, anchor)
			}
			got := strs(walk(s, 8)[1:])
			want := x.Future
			if want == nil {
				want = []string{}
			}
			if !reflect.DeepEqual(got, want) {
				t.Errorf("future %v, want %v", got, want)
			}
			if !s.IsOccurrence(anchor) {
				t.Error("the anchor is no occurrence")
			}
			for _, f := range want {
				if !s.IsOccurrence(day(t, f)) {
					t.Errorf("%s is no occurrence", f)
				}
			}
			if d, ok := s.After(anchor - 1); !ok || d != anchor {
				t.Errorf("After(anchor - 1) = %s (%v), want the anchor", d, ok)
			}
		})
	}
}

type occCase struct {
	Name, Rule, Mode, TZ, Start, End string
	Exdates                          []string
	Occurrences                      []struct{ Date, Start, End string }
}

// occurrences.json (A34): every case through Of + After + Start — dates and instants.
func TestOccurrencesCorpus(t *testing.T) {
	var c struct {
		Cases []occCase `json:"cases"`
	}
	corpus(t, "occurrences.json", &c)
	if len(c.Cases) < 16 {
		t.Fatalf("corpus too small: %d cases", len(c.Cases))
	}
	for _, x := range c.Cases {
		t.Run(x.Name, func(t *testing.T) {
			tk := timed(t, x.Rule, x.Start, x.End, x.TZ, x.Exdates...)
			tk.RepeatMode = mode(x.Mode)
			s, ok := series.Of(tk)
			if !ok {
				t.Fatal("not a series")
			}
			got := walk(s, 6)
			if len(got) != len(x.Occurrences) {
				t.Fatalf("occurrences %v, want %d", strs(got), len(x.Occurrences))
			}
			for i, o := range x.Occurrences {
				if got[i].String() != o.Date {
					t.Errorf("occurrence %d: %s, want %s", i, got[i], o.Date)
					continue
				}
				st := s.Start(tk, got[i])
				if st.AllDay || st.Day != got[i] {
					t.Errorf("%s: start %+v", o.Date, st)
				}
				if !st.At.Equal(instant(t, o.Start)) || !st.End.Equal(instant(t, o.End)) {
					t.Errorf("%s: %s – %s, want %s – %s", o.Date, st.At.UTC().Format(time.RFC3339), st.End.UTC().Format(time.RFC3339), o.Start, o.End)
				}
			}
			own, ok := series.StartOf(tk)
			if !ok || !reflect.DeepEqual(s.Start(tk, s.Anchor), own) {
				t.Errorf("Start(anchor) = %+v, StartOf = %+v (%v)", s.Start(tk, s.Anchor), own, ok)
			}
		})
	}
}

func TestOfShape(t *testing.T) {
	tk := timed(t, "FREQ=WEEKLY;BYDAY=MO;COUNT=3", "2026-11-23T08:45:00Z", "2026-11-24T00:15:00Z", "Europe/Berlin", "2026-11-30")
	s, ok := series.Of(tk)
	if !ok {
		t.Fatal("not a series")
	}
	if s.Timed == nil || s.Timed.Loc.String() != "Europe/Berlin" {
		t.Fatalf("wall %+v", s.Timed)
	}
	wall := *s.Timed
	wall.Loc = nil
	s.Timed = &wall
	want := series.Series{Rule: s.Rule, Mode: task.RepeatDue, Anchor: day(t, "2026-11-23"), SpanDays: 1,
		Timed:   &series.Wall{StartMinute: 9*60 + 45, Duration: 15*time.Hour + 30*time.Minute},
		Exdates: map[recurrence.Day]bool{day(t, "2026-11-30"): true}}
	last := day(t, "2026-12-07") // the anchor and two rule dates, the exdated one counting (A2)
	want.Last = &last
	if s.Rule.String() != tk.RRule || !reflect.DeepEqual(s, want) {
		t.Errorf("Of = %+v (wall %+v, last %v), want %+v", s, *s.Timed, s.Last, want)
	}

	// An end at midnight closes the day before; an all-day span is end − start.
	tk = timed(t, "FREQ=DAILY", "2026-11-23T22:00:00Z", "2026-11-23T23:00:00Z", "Europe/Berlin")
	if s, _ := series.Of(tk); s.SpanDays != 0 || s.Anchor != day(t, "2026-11-23") {
		t.Errorf("an end at midnight: span %d, anchor %s", s.SpanDays, s.Anchor)
	}
	s, ok = series.Of(allDay(t, "FREQ=MONTHLY;UNTIL=20270131", "2026-11-23", "2026-11-25"))
	if !ok || s.SpanDays != 2 || s.Timed != nil || s.Last == nil || *s.Last != day(t, "2027-01-31") {
		t.Errorf("all-day: %+v (last %v)", s, s.Last)
	}
	// An empty mode reads as due; completion mode with COUNT=1 ends at the anchor, a larger COUNT at some completion.
	tk = allDay(t, "FREQ=DAILY", "2026-11-23", "2026-11-23")
	tk.RepeatMode = ""
	if s, _ := series.Of(tk); s.Mode != task.RepeatDue || s.Last != nil {
		t.Errorf("empty mode: %+v", s)
	}
	tk = allDay(t, "FREQ=DAILY;COUNT=1", "2026-11-23", "2026-11-23")
	tk.RepeatMode = task.RepeatCompletion
	if s, _ := series.Of(tk); s.Last == nil || *s.Last != s.Anchor {
		t.Errorf("completion COUNT=1: last %v", s.Last)
	}
	tk.RRule = "FREQ=DAILY;COUNT=3"
	if s, _ := series.Of(tk); s.Last != nil {
		t.Errorf("completion COUNT=3: last %v", *s.Last)
	}
}

func TestOfRefuses(t *testing.T) {
	now := time.Now()
	parent := uuid.New()
	ok := func() task.Task { return allDay(t, "FREQ=DAILY", "2026-11-23", "2026-11-23") }
	for name, edit := range map[string]func(*task.Task){
		"trashed":         func(x *task.Task) { x.DeletedAt = &now },
		"done":            func(x *task.Task) { x.Status = task.StatusDone },
		"won't do":        func(x *task.Task) { x.Status = task.StatusWontDo },
		"unscheduled":     func(x *task.Task) { x.ScheduleKind, x.StartDate, x.EndDate = task.ScheduleNone, nil, nil },
		"no rule":         func(x *task.Task) { x.RRule = "" },
		"unparseable":     func(x *task.Task) { x.RRule = "FREQ=DAILY;INTERVAL=1" },
		"completion + BY": func(x *task.Task) { x.RRule, x.RepeatMode = "FREQ=WEEKLY;BYDAY=MO", task.RepeatCompletion },
		"end before start": func(x *task.Task) {
			e := date(t, "2026-11-22")
			x.EndDate = &e
		},
	} {
		x := ok()
		edit(&x)
		if s, got := series.Of(x); got {
			t.Errorf("%s: a series %+v", name, s)
		}
	}
	for name, x := range map[string]task.Task{
		"unknown zone":    timed(t, "FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Mars/Olympus"),
		"no zone":         timed(t, "FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", ""),
		"Local":           timed(t, "FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Local"),
		"Europe/./Berlin": timed(t, "FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe/./Berlin"),
		"Europe//Berlin":  timed(t, "FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T10:00:00Z", "Europe//Berlin"),
		"empty":           timed(t, "FREQ=DAILY", "2026-11-23T09:00:00Z", "2026-11-23T09:00:00Z", "UTC"),
	} {
		if s, got := series.Of(x); got {
			t.Errorf("%s: a series %+v", name, s)
		}
	}
	if _, got := series.Of(ok()); !got {
		t.Error("the control task is no series")
	}
	// A subtask repeats as a top-level task does (ADR 0068).
	child := ok()
	child.ParentTaskID = &parent
	if _, got := series.Of(child); !got {
		t.Error("a repeating subtask is no series")
	}
}

func TestIsOccurrence(t *testing.T) {
	s, _ := series.Of(allDay(t, "FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5", "2026-11-23", "2026-11-23", "2026-11-25"))
	// Rule dates: 23 (anchor), 25 (exdated), 30, 2 Dec, 7 Dec = the 5th, the last.
	for d, want := range map[string]bool{
		"2026-11-23": true, "2026-11-25": false, "2026-11-30": true, "2026-12-02": true, "2026-12-07": true,
		"2026-12-09": false, // after Last
		"2026-11-24": false, // no rule date
		"2026-11-16": false, // before the anchor
	} {
		if s.IsOccurrence(day(t, d)) != want {
			t.Errorf("IsOccurrence(%s) = %v", d, !want)
		}
	}
	if d, ok := s.After(day(t, "2026-11-23")); !ok || d.String() != "2026-11-30" {
		t.Errorf("After skips the exdate: %s (%v)", d, ok)
	}
	if d, ok := s.After(day(t, "2026-12-07")); ok {
		t.Errorf("After(Last) = %s", d)
	}
	// The anchor is the current occurrence even when it is no rule date (a moved one) or an exdate.
	s, _ = series.Of(allDay(t, "FREQ=WEEKLY;BYDAY=MO", "2026-11-24", "2026-11-24", "2026-11-24"))
	if !s.IsOccurrence(day(t, "2026-11-24")) || s.IsOccurrence(day(t, "2026-11-23")) || !s.IsOccurrence(day(t, "2026-11-30")) {
		t.Error("a moved current occurrence")
	}
	// Completion mode: the anchor only.
	tk := allDay(t, "FREQ=DAILY", "2026-11-23", "2026-11-23")
	tk.RepeatMode = task.RepeatCompletion
	s, _ = series.Of(tk)
	if !s.IsOccurrence(s.Anchor) || s.IsOccurrence(s.Anchor+1) {
		t.Error("completion mode is the anchor only")
	}
	if d, ok := s.After(s.Anchor); ok {
		t.Errorf("completion After(anchor) = %s", d)
	}
}

func TestStart(t *testing.T) {
	tk := allDay(t, "FREQ=DAILY", "2026-11-23", "2026-11-25")
	s, _ := series.Of(tk)
	if got := s.Start(tk, day(t, "2026-11-30")); !reflect.DeepEqual(got, series.Start{AllDay: true, Day: day(t, "2026-11-30")}) {
		t.Errorf("all-day occurrence: %+v", got)
	}
	if got, ok := series.StartOf(tk); !ok || !reflect.DeepEqual(got, series.Start{AllDay: true, Day: day(t, "2026-11-23")}) {
		t.Errorf("StartOf all-day: %+v", got)
	}
	// A plain timed task: its instants and its start's date in its zone (Tuesday 00:30 in Berlin).
	p := timed(t, "", "2026-11-23T23:30:00Z", "2026-11-24T00:30:00Z", "Europe/Berlin")
	want := series.Start{Day: day(t, "2026-11-24"), At: instant(t, "2026-11-23T23:30:00Z"), End: instant(t, "2026-11-24T00:30:00Z")}
	if got, ok := series.StartOf(p); !ok || !reflect.DeepEqual(got, want) {
		t.Errorf("StartOf timed: %+v, want %+v", got, want)
	}
	if _, ok := series.Of(p); ok {
		t.Error("a plain task is no series")
	}
	if _, ok := series.StartOf(task.Task{ScheduleKind: task.ScheduleNone}); ok {
		t.Error("StartOf an unscheduled task")
	}
	bad := timed(t, "", "2026-11-23T23:30:00Z", "2026-11-24T00:30:00Z", "Mars/Olympus")
	if _, ok := series.StartOf(bad); ok {
		t.Error("StartOf with an unknown zone")
	}
}

package task_test

import (
	"reflect"
	"strings"
	"testing"
	"time"
	_ "time/tzdata" // keep the tz tests independent of the host zoneinfo

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/cover"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
)

func ids(n int) []uuid.UUID {
	out := make([]uuid.UUID, n)
	for i := range out {
		out[i] = uuid.New()
	}
	return out
}

func d(y int, m time.Month, day int) *task.Date { return &task.Date{Year: y, Month: m, Day: day} }

// days returns n consecutive dates from 2026-01-02.
func days(n int) []task.Date {
	out := make([]task.Date, n)
	for i := range out {
		t := time.Date(2026, 1, 2+i, 0, 0, 0, 0, time.UTC)
		out[i] = task.Date{Year: t.Year(), Month: t.Month(), Day: t.Day()}
	}
	return out
}

func base() task.Task {
	return task.Task{ID: uuid.New(), WorkspaceID: uuid.New(), ListID: uuid.New(), Title: "Do it",
		Status: task.StatusTodo, SortKey: "a1", ScheduleKind: task.ScheduleNone}
}

var (
	okList   = task.Facts{ListFound: true, ListLive: true, ListSameWS: true}
	okParent = task.Facts{ListFound: true, ListLive: true, ListSameWS: true, ParentFound: true, ParentLive: true, ParentSameWS: true}
	t0       = time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
)

func TestTaskValidate(t *testing.T) {
	now := time.Now()
	pid := uuid.New()
	live := func(x task.Task) *task.Task { p := x; return &p }
	trashed := func(x task.Task) *task.Task { p := x; p.DeletedAt = &now; return &p }
	withParent := func(x *task.Task) { x.ParentTaskID = &pid }
	with := func(f task.Facts, prev *task.Task) task.Facts { f.Prev = prev; return f }
	c := func(x planner.Code) *planner.Code { return &x }
	timed := func(x *task.Task) {
		x.ScheduleKind = task.ScheduleTimed
		s, e := t0, t0.Add(time.Hour)
		x.StartAt, x.EndAt, x.TZ = &s, &e, "Europe/Chisinau"
	}
	allDay := func(x *task.Task) {
		x.ScheduleKind = task.ScheduleAllDay
		x.StartDate, x.EndDate = d(2026, 1, 1), d(2026, 1, 2)
	}

	type tc struct {
		name string
		mod  func(x *task.Task)
		op   planner.Op
		f    func(x task.Task) task.Facts
		want *planner.Code
	}
	fOK := func(task.Task) task.Facts { return okList }
	cases := []tc{
		{"create ok", nil, planner.OpCreate, fOK, nil},
		{"create existing", nil, planner.OpCreate, func(x task.Task) task.Facts { return with(okList, live(x)) }, c(planner.CodeInvalid)},
		{"list not found", nil, planner.OpCreate, func(task.Task) task.Facts { return task.Facts{} }, c(planner.CodeNotFound)},
		{"list trashed", nil, planner.OpCreate, func(task.Task) task.Facts { return task.Facts{ListFound: true, ListSameWS: true} }, c(planner.CodeDeleted)},
		{"list other ws", nil, planner.OpCreate, func(task.Task) task.Facts { return task.Facts{ListFound: true, ListLive: true} }, c(planner.CodeForbidden)},
		{"parent ok", withParent, planner.OpCreate, func(task.Task) task.Facts { return okParent }, nil},
		{"parent not found", withParent, planner.OpCreate, fOK, c(planner.CodeNotFound)},
		{"parent trashed", withParent, planner.OpCreate, func(task.Task) task.Facts {
			f := okParent
			f.ParentLive = false
			return f
		}, c(planner.CodeDeleted)},
		{"parent other ws", withParent, planner.OpCreate, func(task.Task) task.Facts {
			f := okParent
			f.ParentSameWS = false
			return f
		}, c(planner.CodeForbidden)},
		{"depth 9 ok", withParent, planner.OpCreate, func(task.Task) task.Facts {
			f := okParent
			f.AncestorIDs = ids(9)
			return f
		}, nil},
		{"depth 10 ancestors exceeded", withParent, planner.OpCreate, func(task.Task) task.Facts {
			f := okParent
			f.AncestorIDs = ids(10)
			return f
		}, c(planner.CodeDepthExceeded)},
		{"subtree 3 under chain 7 ok", withParent, planner.OpUpdate, func(x task.Task) task.Facts {
			f := with(okParent, live(x))
			f.AncestorIDs = ids(7)
			f.SubtreeHeight = 3
			return f
		}, nil},
		{"subtree 3 under chain 8 exceeded", withParent, planner.OpUpdate, func(x task.Task) task.Facts {
			f := with(okParent, live(x))
			f.AncestorIDs = ids(8)
			f.SubtreeHeight = 3
			return f
		}, c(planner.CodeDepthExceeded)},
		{"cycle", withParent, planner.OpUpdate, func(x task.Task) task.Facts {
			f := with(okParent, live(x))
			f.AncestorIDs = append(ids(1), x.ID)
			return f
		}, c(planner.CodeCycle)},
		{"self parent", func(x *task.Task) { x.ParentTaskID = &x.ID }, planner.OpUpdate, func(x task.Task) task.Facts {
			return with(okParent, live(x))
		}, c(planner.CodeCycle)},
		{"update ok", nil, planner.OpUpdate, func(x task.Task) task.Facts { return with(okList, live(x)) }, nil},
		{"update missing", nil, planner.OpUpdate, fOK, c(planner.CodeNotFound)},
		{"update trashed", nil, planner.OpUpdate, func(x task.Task) task.Facts { return with(okList, trashed(x)) }, c(planner.CodeDeleted)},
		{"delete ok", nil, planner.OpDelete, func(x task.Task) task.Facts { return task.Facts{Prev: live(x)} }, nil},
		{"delete trashed", nil, planner.OpDelete, func(x task.Task) task.Facts { return task.Facts{Prev: trashed(x)} }, c(planner.CodeDeleted)},
		{"delete missing", nil, planner.OpDelete, func(task.Task) task.Facts { return task.Facts{} }, c(planner.CodeNotFound)},
		{"delete skips fields", func(x *task.Task) { x.Priority = 9 }, planner.OpDelete, func(x task.Task) task.Facts { return task.Facts{Prev: live(x)} }, nil},
		{"restore is not a Validate op", nil, planner.OpRestore, func(x task.Task) task.Facts { return task.Facts{Prev: trashed(x)} }, c(planner.CodeInvalid)},
		{"purge ok", nil, planner.OpPurge, func(x task.Task) task.Facts { return task.Facts{Prev: live(x)} }, nil},
		{"purge with children", nil, planner.OpPurge, func(x task.Task) task.Facts { return task.Facts{Prev: live(x), HasChildren: true} }, c(planner.CodeHasChildren)},
		{"purge missing", nil, planner.OpPurge, func(task.Task) task.Facts { return task.Facts{} }, c(planner.CodeNotFound)},

		{"none with start date", func(x *task.Task) { x.StartDate = d(2026, 1, 1) }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"none with tz", func(x *task.Task) { x.TZ = "UTC" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"all_day ok", allDay, planner.OpCreate, fOK, nil},
		{"all_day missing end", func(x *task.Task) { allDay(x); x.EndDate = nil }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"all_day end before start", func(x *task.Task) { allDay(x); x.EndDate = d(2025, 12, 31) }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"all_day same day ok", func(x *task.Task) { allDay(x); x.EndDate = d(2026, 1, 1) }, planner.OpCreate, fOK, nil},
		{"all_day span 366 ok", func(x *task.Task) { allDay(x); x.StartDate, x.EndDate = d(2026, 1, 1), d(2027, 1, 2) }, planner.OpCreate, fOK, nil},
		{"all_day span 367", func(x *task.Task) { allDay(x); x.StartDate, x.EndDate = d(2026, 1, 1), d(2027, 1, 3) }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"all_day with instants", func(x *task.Task) { allDay(x); s := t0; x.StartAt = &s }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"all_day with tz", func(x *task.Task) { allDay(x); x.TZ = "UTC" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"timed ok", timed, planner.OpCreate, fOK, nil},
		{"timed missing tz", func(x *task.Task) { timed(x); x.TZ = "" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"timed bad tz", func(x *task.Task) { timed(x); x.TZ = "Mars/Base" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"timed Local tz", func(x *task.Task) { timed(x); x.TZ = "Local" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"timed tz Europe/./Berlin", func(x *task.Task) { timed(x); x.TZ = "Europe/./Berlin" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"timed tz Europe//Berlin", func(x *task.Task) { timed(x); x.TZ = "Europe//Berlin" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"timed tz ./Europe/Berlin", func(x *task.Task) { timed(x); x.TZ = "./Europe/Berlin" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"timed missing start", func(x *task.Task) { timed(x); x.StartAt = nil }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"timed end == start", func(x *task.Task) { timed(x); e := *x.StartAt; x.EndAt = &e }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"timed end < start", func(x *task.Task) { timed(x); e := x.StartAt.Add(-time.Second); x.EndAt = &e }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"timed 14 days ok", func(x *task.Task) { timed(x); e := x.StartAt.Add(14 * 24 * time.Hour); x.EndAt = &e }, planner.OpCreate, fOK, nil},
		{"timed 14 days + 1s", func(x *task.Task) {
			timed(x)
			e := x.StartAt.Add(14*24*time.Hour + time.Second)
			x.EndAt = &e
		}, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"timed with dates", func(x *task.Task) { timed(x); x.StartDate = d(2026, 1, 1) }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"unknown schedule kind", func(x *task.Task) { x.ScheduleKind = "weekly" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},

		{"priority 3 ok", func(x *task.Task) { x.Priority = 3 }, planner.OpCreate, fOK, nil},
		{"priority 4", func(x *task.Task) { x.Priority = 4 }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"priority -1", func(x *task.Task) { x.Priority = -1 }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"description 100KB ok", func(x *task.Task) { x.DescriptionMD = strings.Repeat("a", 100*1024) }, planner.OpCreate, fOK, nil},
		{"description 100KB+1", func(x *task.Task) { x.DescriptionMD = strings.Repeat("a", 100*1024+1) }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"bad status", func(x *task.Task) { x.Status = "later" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"bad sort key", func(x *task.Task) { x.SortKey = "a0" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"header sort key empty ok", func(x *task.Task) { x.HeaderSortKey = "" }, planner.OpCreate, fOK, nil},
		{"header sort key ok", func(x *task.Task) { x.HeaderSortKey = "a1" }, planner.OpCreate, fOK, nil},
		{"bad header sort key", func(x *task.Task) { x.HeaderSortKey = "a0" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"bad header sort key char", func(x *task.Task) { x.HeaderSortKey = "a-1" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"goal sort key empty ok", func(x *task.Task) { x.GoalSortKey = "" }, planner.OpCreate, fOK, nil},
		{"goal sort key ok", func(x *task.Task) { x.GoalSortKey = "a1" }, planner.OpCreate, fOK, nil},
		{"bad goal sort key", func(x *task.Task) { x.GoalSortKey = "a0" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},

		{"repeat all_day ok", func(x *task.Task) { allDay(x); x.RRule = "FREQ=DAILY" }, planner.OpCreate, fOK, nil},
		{"repeat timed ok", func(x *task.Task) { timed(x); x.RRule = "FREQ=WEEKLY;BYDAY=MO,TH"; x.RepeatMode = task.RepeatDue }, planner.OpUpdate,
			func(x task.Task) task.Facts { return with(okList, live(x)) }, nil},
		{"repeat bad rule", func(x *task.Task) { allDay(x); x.RRule = "FREQ=DAILY;INTERVAL=1" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"repeat with a NUL", func(x *task.Task) { allDay(x); x.RRule = "FREQ=DAILY\x00" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"repeat on a subtask ok (ADR 0068)", func(x *task.Task) { withParent(x); allDay(x); x.RRule = "FREQ=DAILY" }, planner.OpCreate,
			func(task.Task) task.Facts { return okParent }, nil},
		{"repeat without a schedule", func(x *task.Task) { x.RRule = "FREQ=DAILY" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"completion simple ok", func(x *task.Task) {
			allDay(x)
			x.RRule, x.RepeatMode = "FREQ=WEEKLY;INTERVAL=2;COUNT=3", task.RepeatCompletion
		}, planner.OpCreate, fOK, nil},
		{"completion with BY parts", func(x *task.Task) { allDay(x); x.RRule, x.RepeatMode = "FREQ=WEEKLY;BYDAY=MO", task.RepeatCompletion }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"unknown repeat mode", func(x *task.Task) { allDay(x); x.RRule, x.RepeatMode = "FREQ=DAILY", "sometimes" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"unknown repeat mode without a rule", func(x *task.Task) { x.RepeatMode = "sometimes" }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"completion mode without a rule ok", func(x *task.Task) { x.RepeatMode = task.RepeatCompletion }, planner.OpCreate, fOK, nil},
		{"exdates without a rule", func(x *task.Task) { allDay(x); x.Exdates = []task.Date{*d(2026, 1, 8)} }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"exdates sorted ok", func(x *task.Task) {
			allDay(x)
			x.RRule, x.Exdates = "FREQ=DAILY", []task.Date{*d(2026, 1, 8), *d(2026, 1, 9), *d(2027, 1, 1)}
		}, planner.OpCreate, fOK, nil},
		{"exdates unsorted", func(x *task.Task) {
			allDay(x)
			x.RRule, x.Exdates = "FREQ=DAILY", []task.Date{*d(2026, 1, 9), *d(2026, 1, 8)}
		}, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"exdates duplicate", func(x *task.Task) {
			allDay(x)
			x.RRule, x.Exdates = "FREQ=DAILY", []task.Date{*d(2026, 1, 8), *d(2026, 1, 8)}
		}, planner.OpCreate, fOK, c(planner.CodeInvalid)},
		{"exdates 1000 ok", func(x *task.Task) { allDay(x); x.RRule, x.Exdates = "FREQ=DAILY", days(1000) }, planner.OpCreate, fOK, nil},
		{"exdates 1001", func(x *task.Task) { allDay(x); x.RRule, x.Exdates = "FREQ=DAILY", days(1001) }, planner.OpCreate, fOK, c(planner.CodeInvalid)},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			x := base()
			if tt.mod != nil {
				tt.mod(&x)
			}
			got := task.Validate(x, tt.op, tt.f(x))
			switch {
			case tt.want == nil && got != nil:
				t.Fatalf("want nil, got %v", got)
			case tt.want != nil && got == nil:
				t.Fatalf("want code %d, got nil", *tt.want)
			case tt.want != nil && got.Code != *tt.want:
				t.Fatalf("want code %d, got %d (%s)", *tt.want, got.Code, got.Message)
			}
		})
	}
}

func TestTaskTitleRunes(t *testing.T) {
	for _, tt := range []struct {
		n    int
		want bool
	}{{500, true}, {501, false}} {
		x := base()
		x.Title = strings.Repeat("😀", tt.n)
		got := task.Validate(x, planner.OpCreate, okList)
		if (got == nil) != tt.want || (got != nil && got.Code != planner.CodeInvalid) {
			t.Errorf("n=%d got %v", tt.n, got)
		}
	}
}

func TestNormalize(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	old := time.Date(2026, 5, 1, 9, 0, 0, 0, time.UTC)

	t.Run("backlog with schedule becomes todo", func(t *testing.T) {
		x := base()
		x.Status = task.StatusBacklog
		x.ScheduleKind = task.ScheduleAllDay
		x.StartDate, x.EndDate = d(2026, 1, 1), d(2026, 1, 1)
		task.Normalize(&x, nil, okList, now)
		if x.Status != task.StatusTodo || x.ScheduleKind != task.ScheduleAllDay || x.StartDate == nil {
			t.Fatalf("%+v", x)
		}
	})
	t.Run("backlog without schedule stays", func(t *testing.T) {
		x := base()
		x.Status = task.StatusBacklog
		task.Normalize(&x, nil, okList, now)
		if x.Status != task.StatusBacklog {
			t.Fatal(x.Status)
		}
	})
	t.Run("todo to done stamps now", func(t *testing.T) {
		prev := base()
		x := prev
		x.Status = task.StatusDone
		task.Normalize(&x, &prev, okList, now)
		if x.CompletedAt == nil || !x.CompletedAt.Equal(now) {
			t.Fatal(x.CompletedAt)
		}
	})
	t.Run("create as done stamps now", func(t *testing.T) {
		x := base()
		x.Status = task.StatusDone
		task.Normalize(&x, nil, okList, now)
		if x.CompletedAt == nil || !x.CompletedAt.Equal(now) {
			t.Fatal(x.CompletedAt)
		}
	})
	t.Run("done to done keeps timestamp", func(t *testing.T) {
		prev := base()
		prev.Status, prev.CompletedAt = task.StatusDone, &old
		x := prev
		x.CompletedAt = nil
		x.Title = "renamed"
		task.Normalize(&x, &prev, okList, now)
		if x.CompletedAt == nil || !x.CompletedAt.Equal(old) {
			t.Fatal(x.CompletedAt)
		}
	})
	t.Run("done to todo clears", func(t *testing.T) {
		prev := base()
		prev.Status, prev.CompletedAt = task.StatusDone, &old
		x := prev
		x.Status = task.StatusTodo
		task.Normalize(&x, &prev, okList, now)
		if x.CompletedAt != nil {
			t.Fatal(x.CompletedAt)
		}
	})
	repeating := func() task.Task {
		x := base()
		x.ScheduleKind = task.ScheduleAllDay
		x.StartDate, x.EndDate = d(2026, 1, 1), d(2026, 1, 1)
		x.RRule, x.RepeatMode, x.Exdates = "FREQ=DAILY", task.RepeatCompletion, []task.Date{*d(2026, 1, 5)}
		return x
	}
	t.Run("an unscheduled task loses its repeat", func(t *testing.T) {
		prev := repeating()
		x := prev
		x.ScheduleKind, x.StartDate, x.EndDate = task.ScheduleNone, nil, nil
		task.Normalize(&x, &prev, okList, now)
		if x.RRule != "" || x.Exdates != nil || x.RepeatMode != task.RepeatDue {
			t.Fatalf("%+v", x)
		}
		if e := task.Validate(x, planner.OpUpdate, task.Facts{Prev: &prev, ListFound: true, ListLive: true, ListSameWS: true}); e != nil {
			t.Fatal(e)
		}
	})
	t.Run("a backlog task whose schedule a merge removed loses its repeat", func(t *testing.T) {
		prev := repeating()
		x := prev
		x.Status = task.StatusBacklog
		x.ScheduleKind, x.StartDate, x.EndDate = task.ScheduleNone, nil, nil
		task.Normalize(&x, &prev, okList, now)
		if x.Status != task.StatusBacklog || x.RRule != "" || x.Exdates != nil || x.RepeatMode != task.RepeatDue {
			t.Fatalf("%+v", x)
		}
	})
	t.Run("a scheduled task keeps its repeat", func(t *testing.T) {
		x := repeating()
		task.Normalize(&x, nil, okList, now)
		if x.RRule != "FREQ=DAILY" || len(x.Exdates) != 1 || x.RepeatMode != task.RepeatCompletion {
			t.Fatalf("%+v", x)
		}
	})
	t.Run("an empty repeat mode becomes due", func(t *testing.T) {
		x := repeating()
		x.RepeatMode = ""
		task.Normalize(&x, nil, okList, now)
		if x.RepeatMode != task.RepeatDue {
			t.Fatalf("%+v", x)
		}
	})
	// Two devices: one stops the repeat (rrule "", all three paths), the other,
	// offline, skips an occurrence (an exdates-only UPDATE) that arrives later.
	// The merge keeps no rule, so the exdates go too instead of an INVALID.
	t.Run("exdates without a rule are dropped", func(t *testing.T) {
		prev := repeating()
		prev.RRule, prev.RepeatMode, prev.Exdates = "", task.RepeatDue, nil
		x := prev
		x.Exdates = []task.Date{*d(2026, 1, 8)}
		task.Normalize(&x, &prev, okList, now)
		if x.RRule != "" || x.Exdates != nil || x.ScheduleKind != task.ScheduleAllDay {
			t.Fatalf("%+v", x)
		}
		if e := task.Validate(x, planner.OpUpdate, task.Facts{Prev: &prev, ListFound: true, ListLive: true, ListSameWS: true}); e != nil {
			t.Fatal(e)
		}
	})
	t.Run("subtask takes parent's list", func(t *testing.T) {
		x := base()
		pid, plist := uuid.New(), uuid.New()
		x.ParentTaskID = &pid
		f := okParent
		f.ParentListID = plist
		task.Normalize(&x, nil, f, now)
		if x.ListID != plist {
			t.Fatal(x.ListID)
		}
	})
	t.Run("root task keeps list", func(t *testing.T) {
		x := base()
		want := x.ListID
		task.Normalize(&x, nil, task.Facts{ParentListID: uuid.New()}, now)
		if x.ListID != want {
			t.Fatal(x.ListID)
		}
	})
}

func TestListMoved(t *testing.T) {
	a := base()
	b := a
	if task.ListMoved(&a, &b) {
		t.Fatal("same list")
	}
	b.ListID = uuid.New()
	if !task.ListMoved(&a, &b) {
		t.Fatal("moved")
	}
	if task.ListMoved(nil, &b) {
		t.Fatal("no prev")
	}
}

func TestParseDate(t *testing.T) {
	if _, err := task.ParseDate("2026-02-29"); err == nil {
		t.Error("2026-02-29 should fail")
	}
	got, err := task.ParseDate("2028-02-29")
	if err != nil {
		t.Fatal(err)
	}
	if got != (task.Date{Year: 2028, Month: time.February, Day: 29}) || got.String() != "2028-02-29" {
		t.Errorf("%+v %s", got, got)
	}
	for _, bad := range []string{"", "2026-1-1", "26-01-01", "2026-01-01T00:00:00Z", "nope"} {
		if _, err := task.ParseDate(bad); err == nil {
			t.Errorf("%q should fail", bad)
		}
	}
}

func TestTaskRejectsNUL(t *testing.T) {
	start := t0
	end := t0.Add(time.Hour)
	for field, mod := range map[string]func(*task.Task){
		"title":           func(x *task.Task) { x.Title = "a\x00b" },
		"description_md":  func(x *task.Task) { x.DescriptionMD = "\x00" },
		"sort_key":        func(x *task.Task) { x.SortKey = "a1\x00" },
		"header_sort_key": func(x *task.Task) { x.HeaderSortKey = "a1\x00" },
		"goal_sort_key":   func(x *task.Task) { x.GoalSortKey = "a1\x00" },
		"tz": func(x *task.Task) {
			x.ScheduleKind, x.StartAt, x.EndAt, x.TZ = task.ScheduleTimed, &start, &end, "Europe/Kyiv\x00"
		},
	} {
		x := base()
		mod(&x)
		err := task.Validate(x, planner.OpCreate, okList)
		if err == nil || err.Code != planner.CodeInvalid {
			t.Errorf("%s: want INVALID, got %v", field, err)
		}
	}
}

func TestTaskCover(t *testing.T) {
	for _, c := range []*cover.Cover{
		nil,
		{Source: cover.Unsplash, Ref: "https://images.unsplash.com/photo-1", Color: "#c98a5a", FocusX: 50, FocusY: 50, PhotoID: "a", AuthorUsername: "b"},
		{Source: cover.None},
	} {
		x := base()
		x.Cover = c
		for _, op := range []planner.Op{planner.OpCreate, planner.OpUpdate} {
			f := okList
			if op == planner.OpUpdate {
				p := x
				f.Prev = &p
			}
			if got := task.Validate(x, op, f); got != nil {
				t.Fatalf("cover %+v op %v: want nil, got %v", c, op, got)
			}
		}
	}
	x := base()
	x.Cover = &cover.Cover{Source: cover.Upload}
	if got := task.Validate(x, planner.OpCreate, okList); got == nil || got.Code != planner.CodeInvalid {
		t.Fatalf("invalid cover: want INVALID, got %v", got)
	}
	// a delete skips the fields, the cover too
	p := x
	if got := task.Validate(x, planner.OpDelete, task.Facts{Prev: &p}); got != nil {
		t.Fatalf("delete with an invalid cover: %v", got)
	}
}

// unsplash is a valid Unsplash cover.
func unsplash() *cover.Cover {
	return &cover.Cover{
		Source: cover.Unsplash, Ref: "https://images.unsplash.com/photo-1", Color: "#c98a5a",
		FocusX: 50, FocusY: 50, PhotoID: "a", AuthorUsername: "b",
	}
}

// TestTaskCoverNormalize: Normalize leaves the cover alone (no normalization, R2).
func TestTaskCoverNormalize(t *testing.T) {
	x := base()
	c := unsplash()
	x.Cover = c
	task.Normalize(&x, nil, okList, t0)
	if x.Cover != c || *x.Cover != *unsplash() {
		t.Fatalf("cover changed: %+v", x.Cover)
	}
}

func rb(min int) reminder.Reminder { return reminder.Reminder{Kind: reminder.Timed, BeforeMin: min} }
func rd(days, minute int) reminder.Reminder {
	return reminder.Reminder{Kind: reminder.AllDay, DaysBefore: days, Minute: minute}
}

// Reminders (M5c A2, O2): none without a schedule, only those of the schedule's kind.
func TestNormalizeReminders(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	timed := func(x *task.Task) {
		s, e := t0, t0.Add(time.Hour)
		x.ScheduleKind, x.StartAt, x.EndAt, x.TZ = task.ScheduleTimed, &s, &e, "Europe/Berlin"
	}
	allDay := func(x *task.Task) {
		x.ScheduleKind, x.StartDate, x.EndDate = task.ScheduleAllDay, d(2026, 1, 1), d(2026, 1, 1)
	}
	for _, tc := range []struct {
		name  string
		sched func(*task.Task)
		in    []reminder.Reminder
		want  []reminder.Reminder
	}{
		{"no schedule", nil, []reminder.Reminder{rb(15)}, nil},
		{"no schedule, all-day ones", nil, []reminder.Reminder{rd(0, 540)}, nil},
		{"timed drops all-day", timed, []reminder.Reminder{rd(1, 540)}, nil},
		{"timed keeps timed", timed, []reminder.Reminder{rb(30), rb(15)}, []reminder.Reminder{rb(30), rb(15)}},
		{"all-day drops timed", allDay, []reminder.Reminder{rb(15), rd(0, 540)}, []reminder.Reminder{rd(0, 540)}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			x := base()
			if tc.sched != nil {
				tc.sched(&x)
			}
			x.Reminders = tc.in
			task.Normalize(&x, nil, okList, now)
			if !reflect.DeepEqual(x.Reminders, tc.want) {
				t.Fatalf("Reminders = %#v, want %#v", x.Reminders, tc.want)
			}
		})
	}
}

func TestValidateReminders(t *testing.T) {
	timed := func(x *task.Task) {
		s, e := t0, t0.Add(time.Hour)
		x.ScheduleKind, x.StartAt, x.EndAt, x.TZ = task.ScheduleTimed, &s, &e, "Europe/Berlin"
	}
	for _, tc := range []struct {
		name string
		list []reminder.Reminder
		ok   bool
	}{
		{"five", []reminder.Reminder{rb(1440), rb(60), rb(30), rb(15), rb(0)}, true},
		{"six", []reminder.Reminder{rb(2880), rb(1440), rb(60), rb(30), rb(15), rb(0)}, false},
		{"unsorted", []reminder.Reminder{rb(15), rb(30)}, false},
		{"other kind", []reminder.Reminder{rd(0, 540)}, false},
	} {
		x := base()
		timed(&x)
		x.Reminders = tc.list
		e := task.Validate(x, planner.OpCreate, okList)
		switch {
		case tc.ok && e != nil:
			t.Errorf("%s: unexpected reject: %v", tc.name, e)
		case !tc.ok && (e == nil || e.Code != planner.CodeInvalid || !strings.HasPrefix(e.Message, "reminders: ")):
			t.Errorf("%s: got %v, want INVALID \"reminders: …\"", tc.name, e)
		}
	}
	x := base() // unscheduled
	x.Reminders = []reminder.Reminder{rb(15)}
	if e := task.Validate(x, planner.OpCreate, okList); e == nil || e.Code != planner.CodeInvalid {
		t.Errorf("reminders without a schedule: got %v, want INVALID", e)
	}
}

func TestReminderKind(t *testing.T) {
	for k, want := range map[task.ScheduleKind]reminder.Kind{task.ScheduleTimed: reminder.Timed, task.ScheduleAllDay: reminder.AllDay} {
		if got, ok := task.ReminderKind(k); !ok || got != want {
			t.Errorf("ReminderKind(%q) = %v %v, want %v", k, got, ok, want)
		}
	}
	for _, k := range []task.ScheduleKind{task.ScheduleNone, "", "weekly"} {
		if _, ok := task.ReminderKind(k); ok {
			t.Errorf("ReminderKind(%q) must be false", k)
		}
	}
}

// A note (ADR 0030) has no lifecycle and no schedule: Normalize turns a merged note with a schedule
// into a todo (the date is never lost) and clears what a note cannot carry.
func TestNormalizeNote(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	timed := func(x *task.Task) {
		s, e := t0, t0.Add(time.Hour)
		x.ScheduleKind, x.StartAt, x.EndAt, x.TZ = task.ScheduleTimed, &s, &e, "Europe/Berlin"
	}
	allDay := func(x *task.Task) {
		x.ScheduleKind, x.StartDate, x.EndDate = task.ScheduleAllDay, d(2026, 1, 1), d(2026, 1, 1)
	}
	for _, tc := range []struct {
		name  string
		sched func(*task.Task)
		kind  task.ScheduleKind
	}{
		{"timed schedule", timed, task.ScheduleTimed},
		{"all-day schedule", allDay, task.ScheduleAllDay},
	} {
		t.Run("a note with a "+tc.name+" becomes todo and keeps it", func(t *testing.T) {
			x := base()
			x.Status, x.Priority = task.StatusNote, 2
			tc.sched(&x)
			task.Normalize(&x, nil, okList, now)
			if x.Status != task.StatusTodo || x.ScheduleKind != tc.kind || x.Priority != 2 ||
				(x.StartDate == nil && x.StartAt == nil) || (x.StartAt != nil && x.TZ != "Europe/Berlin") {
				t.Fatalf("%+v", x)
			}
		})
	}
	t.Run("a note drops what it cannot carry", func(t *testing.T) {
		x := base()
		x.Status, x.Priority, x.HeaderSortKey = task.StatusNote, 3, "a0"
		x.CompletedAt = &t0
		x.RRule, x.Exdates, x.RepeatMode = "FREQ=DAILY", []task.Date{{Year: 2026, Month: 1, Day: 2}}, task.RepeatCompletion
		x.Reminders = []reminder.Reminder{rb(15)}
		task.Normalize(&x, nil, okList, now)
		if x.Status != task.StatusNote || x.Priority != 0 || x.CompletedAt != nil || x.HeaderSortKey != "" ||
			x.Reminders != nil || x.RRule != "" || x.Exdates != nil || x.ScheduleKind != task.ScheduleNone {
			t.Fatalf("%+v", x)
		}
	})
	t.Run("only a note is pinned", func(t *testing.T) {
		for st, want := range map[task.Status]bool{task.StatusNote: true, task.StatusTodo: false, task.StatusBacklog: false, task.StatusDone: false, task.StatusWontDo: false} {
			x := base()
			x.Status, x.Pinned = st, true
			task.Normalize(&x, nil, okList, now)
			if x.Status != st || x.Pinned != want {
				t.Errorf("%s: status %s, pinned %v, want %v", st, x.Status, x.Pinned, want)
			}
		}
		// A pinned note that one device pins while another gives it a date becomes a task: the pin goes.
		x := base()
		x.Status, x.Pinned = task.StatusNote, true
		allDay(&x)
		task.Normalize(&x, nil, okList, now)
		if x.Status != task.StatusTodo || x.Pinned {
			t.Errorf("a dated note: %+v", x)
		}
	})
	t.Run("a todo is untouched by the note rules", func(t *testing.T) {
		x := base()
		x.Priority, x.HeaderSortKey = 3, "a0"
		allDay(&x)
		task.Normalize(&x, nil, okList, now)
		if x.Status != task.StatusTodo || x.Priority != 3 || x.HeaderSortKey != "a0" || x.ScheduleKind != task.ScheduleAllDay {
			t.Fatalf("%+v", x)
		}
	})
	t.Run("a done task keeps its priority", func(t *testing.T) {
		x := base()
		x.Status, x.Priority = task.StatusDone, 1
		task.Normalize(&x, nil, okList, now)
		if x.Status != task.StatusDone || x.Priority != 1 || x.CompletedAt == nil {
			t.Fatalf("%+v", x)
		}
	})
}

func TestValidateStatus(t *testing.T) {
	x := base()
	for _, st := range []task.Status{task.StatusNote, task.StatusWontDo} {
		x.Status = st
		if e := task.Validate(x, planner.OpCreate, okList); e != nil {
			t.Fatalf("%s must be valid: %v", st, e)
		}
	}
	x.Status = "archived"
	e := task.Validate(x, planner.OpCreate, okList)
	if e == nil || e.Code != planner.CodeInvalid || e.Message != `unknown status "archived"` {
		t.Fatalf("archived: %v", e)
	}
}

func TestStatusClosed(t *testing.T) {
	for st, want := range map[task.Status]bool{
		task.StatusDone: true, task.StatusWontDo: true,
		task.StatusBacklog: false, task.StatusTodo: false, task.StatusNote: false,
	} {
		if got := st.Closed(); got != want {
			t.Errorf("%s.Closed() = %v, want %v", st, got, want)
		}
	}
}

// A closed task (done or won't do, ADR 0035) carries completed_at as its closing time: closing sets
// it, moving between the two closed statuses keeps it, any open status clears it.
func TestNormalizeClosed(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	closedAt := time.Date(2026, 5, 20, 9, 0, 0, 0, time.UTC)
	prevWith := func(st task.Status, at *time.Time) *task.Task {
		p := base()
		p.Status, p.CompletedAt = st, at
		return &p
	}
	for _, tc := range []struct {
		name string
		prev *task.Task
		next task.Status
		want *time.Time
	}{
		{"todo to won't do closes now", prevWith(task.StatusTodo, nil), task.StatusWontDo, &now},
		{"done to won't do keeps the closing time", prevWith(task.StatusDone, &closedAt), task.StatusWontDo, &closedAt},
		{"won't do to done keeps the closing time", prevWith(task.StatusWontDo, &closedAt), task.StatusDone, &closedAt},
		{"won't do to todo clears it", prevWith(task.StatusWontDo, &closedAt), task.StatusTodo, nil},
		{"won't do to backlog clears it", prevWith(task.StatusWontDo, &closedAt), task.StatusBacklog, nil},
		{"a created won't do closes now", nil, task.StatusWontDo, &now},
		{"a won't do task stays closed with its time", prevWith(task.StatusWontDo, &closedAt), task.StatusWontDo, &closedAt},
	} {
		t.Run(tc.name, func(t *testing.T) {
			x := base()
			x.Status = tc.next
			if tc.prev != nil && tc.prev.CompletedAt != nil && !tc.next.Closed() {
				c := *tc.prev.CompletedAt
				x.CompletedAt = &c // the merge carries the previous value until Normalize
			}
			task.Normalize(&x, tc.prev, okList, now)
			if (x.CompletedAt == nil) != (tc.want == nil) || (tc.want != nil && !x.CompletedAt.Equal(*tc.want)) {
				t.Fatalf("completed_at = %v, want %v", x.CompletedAt, tc.want)
			}
		})
	}
	t.Run("a won't do task keeps its schedule, reminders, rule and priority", func(t *testing.T) {
		x := base()
		s, e := t0, t0.Add(time.Hour)
		x.ScheduleKind, x.StartAt, x.EndAt, x.TZ = task.ScheduleTimed, &s, &e, "Europe/Berlin"
		x.Status, x.Priority, x.HeaderSortKey = task.StatusWontDo, 2, "a0"
		x.RRule, x.RepeatMode = "FREQ=DAILY", task.RepeatCompletion
		x.Reminders = []reminder.Reminder{rb(15)}
		task.Normalize(&x, nil, okList, now)
		if x.Status != task.StatusWontDo || x.ScheduleKind != task.ScheduleTimed || x.StartAt == nil || x.Priority != 2 ||
			x.HeaderSortKey != "a0" || x.RRule != "FREQ=DAILY" || x.RepeatMode != task.RepeatCompletion || len(x.Reminders) != 1 ||
			x.CompletedAt == nil {
			t.Fatalf("%+v", x)
		}
	})
}

// A create by the system actor may carry the closing time (an import keeps the source's history,
// ADR 0037): Normalize keeps it on a closed create, stamps now without it, and clears it on an open one.
func TestNormalizeClosedAt(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	closedAt := time.Date(2025, 3, 4, 5, 6, 7, 0, time.UTC)
	facts := okList
	facts.ClosedAt = &closedAt
	for _, st := range []task.Status{task.StatusDone, task.StatusWontDo} {
		x := base()
		x.Status = st
		task.Normalize(&x, nil, facts, now)
		if x.CompletedAt == nil || !x.CompletedAt.Equal(closedAt) {
			t.Fatalf("%s with ClosedAt: completed_at = %v, want %v", st, x.CompletedAt, closedAt)
		}
		y := base()
		y.Status = st
		task.Normalize(&y, nil, okList, now)
		if y.CompletedAt == nil || !y.CompletedAt.Equal(now) {
			t.Fatalf("%s without ClosedAt: completed_at = %v, want now", st, y.CompletedAt)
		}
	}
	open := base()
	open.Status = task.StatusTodo
	task.Normalize(&open, nil, facts, now)
	if open.CompletedAt != nil {
		t.Fatalf("an open create keeps completed_at %v", open.CompletedAt)
	}
}

// Task.goal_id (goals spec §4.3) is checked only when it is set on a create or changes on an update: an unchanged
// link to a goal trashed since is never re-checked (Review Focus 2), and "" is always valid. A create never loses its
// task over its goal (Ruling R7): a trashed goal of the workspace is accepted (the link dangles) and a missing one is
// dropped by NormalizeGoal; only a goal of another workspace is refused.
func TestTaskGoal(t *testing.T) {
	g, other := uuid.New(), uuid.New()
	linked := func() task.Task { x := base(); x.GoalID = &g; return x }
	okGoal := func(f task.Facts) task.Facts {
		f.GoalChecked, f.GoalFound, f.GoalLive, f.GoalSameWS = true, true, true, true
		return f
	}
	withPrev := func(f task.Facts, p task.Task) task.Facts { f.Prev = &p; return f }
	invalidCode := planner.CodeInvalid
	invalid := &invalidCode
	tests := []struct {
		name string
		next task.Task
		op   planner.Op
		f    task.Facts
		want *planner.Code
	}{
		{"create without a goal", base(), planner.OpCreate, okList, nil},
		{"create with a live goal", linked(), planner.OpCreate, okGoal(okList), nil},
		{"create with a trashed goal", linked(), planner.OpCreate, func() task.Facts { f := okGoal(okList); f.GoalLive = false; return f }(), nil},
		{"create with a goal of another workspace", linked(), planner.OpCreate, func() task.Facts { f := okGoal(okList); f.GoalSameWS = false; return f }(), invalid},
		{"update linking a missing goal", linked(), planner.OpUpdate, func() task.Facts {
			f := withPrev(okList, base())
			f.GoalChecked = true
			return f
		}(), invalid},
		{"update linking a goal of another workspace", linked(), planner.OpUpdate, func() task.Facts { f := okGoal(withPrev(okList, base())); f.GoalSameWS = false; return f }(), invalid},
		{"update linking a live goal", linked(), planner.OpUpdate, okGoal(withPrev(okList, base())), nil},
		{"update linking a trashed goal", linked(), planner.OpUpdate, func() task.Facts { f := okGoal(withPrev(okList, base())); f.GoalLive = false; return f }(), invalid},
		{"update moving to another goal, trashed", linked(), planner.OpUpdate, func() task.Facts {
			p := base()
			p.GoalID = &other
			f := okGoal(withPrev(okList, p))
			f.GoalLive = false
			return f
		}(), invalid},
		{"update keeping a dangling link", linked(), planner.OpUpdate, withPrev(okList, linked()), nil},
		{"update clearing a dangling link", base(), planner.OpUpdate, withPrev(okList, linked()), nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			e := task.Validate(tc.next, tc.op, tc.f)
			switch {
			case tc.want == nil && e != nil:
				t.Fatalf("want accepted, got %v", e)
			case tc.want != nil && (e == nil || e.Code != *tc.want):
				t.Fatalf("want code %d, got %v", *tc.want, e)
			}
		})
	}
	same := linked()
	moved := linked()
	moved.GoalID = &other
	for _, tc := range []struct {
		name       string
		prev, next *task.Task
		want       bool
	}{
		{"create without a goal", nil, func() *task.Task { x := base(); return &x }(), false},
		{"create with a goal", nil, &same, true},
		{"unchanged", &same, &same, false},
		{"changed", &same, &moved, true},
		{"set", func() *task.Task { x := base(); return &x }(), &same, true},
		{"cleared", &same, func() *task.Task { x := base(); return &x }(), false},
	} {
		if got := task.GoalChanged(tc.prev, tc.next); got != tc.want {
			t.Errorf("GoalChanged %s = %v, want %v", tc.name, got, tc.want)
		}
	}
}

// NormalizeGoal drops the link of a create whose goal does not exist at all (Ruling R7: the task lands, its link reads as
// none anyway); a found goal, an update and unloaded facts are left alone.
func TestNormalizeGoal(t *testing.T) {
	g := uuid.New()
	for _, tc := range []struct {
		name string
		f    task.Facts
		keep bool
	}{
		{"create, goal missing", task.Facts{GoalChecked: true}, false},
		{"create, goal trashed", task.Facts{GoalChecked: true, GoalFound: true, GoalSameWS: true}, true},
		{"create, goal of another workspace", task.Facts{GoalChecked: true, GoalFound: true}, true},
		{"create, facts not loaded", task.Facts{}, true},
		{"update, goal missing", task.Facts{Prev: &task.Task{}, GoalChecked: true}, true},
	} {
		x := base()
		x.GoalID = &g
		x.GoalSortKey = "a1"
		task.NormalizeGoal(&x, tc.f)
		if (x.GoalID != nil) != tc.keep || (x.GoalSortKey != "") != tc.keep {
			t.Errorf("%s: goal kept = %v (key %q), want %v", tc.name, x.GoalID != nil, x.GoalSortKey, tc.keep)
		}
	}
}

// Task.goal_sort_key (ADR 0069) belongs to the task's goal: Normalize drops it without a goal, and when an update moves
// the task to another goal (or unlinks it) without setting a key in the same patch; a key set with the new goal stays.
func TestNormalizeGoalSortKey(t *testing.T) {
	g, other := uuid.New(), uuid.New()
	step := func(goal *uuid.UUID, key string) task.Task {
		x := base()
		x.GoalID, x.GoalSortKey = goal, key
		return x
	}
	for _, tc := range []struct {
		name       string
		prev, next *task.Task
		want       string
	}{
		{"create on a goal keeps its key", nil, ptr(step(&g, "a5")), "a5"},
		{"create without a goal drops a key", nil, ptr(step(nil, "a5")), ""},
		{"a reorder keeps the key", ptr(step(&g, "a1")), ptr(step(&g, "a5")), "a5"},
		{"another field keeps the key", ptr(step(&g, "a1")), ptr(step(&g, "a1")), "a1"},
		{"unlinked drops the key", ptr(step(&g, "a1")), ptr(step(nil, "a1")), ""},
		{"another goal drops the key", ptr(step(&g, "a1")), ptr(step(&other, "a1")), ""},
		{"another goal with a key of its own keeps that", ptr(step(&g, "a1")), ptr(step(&other, "a7")), "a7"},
	} {
		x := *tc.next
		task.Normalize(&x, tc.prev, okList, t0)
		if x.GoalSortKey != tc.want {
			t.Errorf("%s: key %q, want %q", tc.name, x.GoalSortKey, tc.want)
		}
	}
}

func ptr[T any](v T) *T { return &v }

package entity_test

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/planner/cover"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

func TestTaskMergeMask(t *testing.T) {
	c := entity.TaskCodec{}
	ws, id := uuid.New(), uuid.New()
	list2, parent, goalID := uuid.New(), uuid.New(), uuid.New()
	start := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
	patch := &pb.Task{
		Id: uuid.NewString(), WorkspaceId: uuid.NewString(), CompletedAt: timestamppb.Now(),
		ListId: list2.String(), ParentTaskId: parent.String(), Title: "T", DescriptionMd: "D",
		Status: pb.TaskStatus_TASK_STATUS_DONE, Priority: 2, SortKey: "a9",
		ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_TIMED, StartDate: "2026-05-01", EndDate: "2026-05-02",
		StartAt: timestamppb.New(start), EndAt: timestamppb.New(start.Add(time.Hour)), Tz: "Europe/Kyiv",
		Rrule: "FREQ=DAILY", RepeatMode: pb.RepeatMode_REPEAT_MODE_COMPLETION, Exdates: []string{"2026-05-02", "2026-05-04"},
		Reminders:     []*pb.Reminder{pbBefore(30), pbBefore(15)},
		HeaderSortKey: "b3",
		Cover:         pbCover(),
		GoalId:        goalID.String(),
		GoalSortKey:   "b4",
		Pinned:        true,
	}
	cur := entity.TaskRow{Task: task.Task{ID: id, WorkspaceID: ws, ListID: uuid.New(), Title: "old", Status: task.StatusTodo,
		SortKey: "a1", ScheduleKind: task.ScheduleNone, RepeatMode: task.RepeatDue}}

	check := func(path string, f func(x task.Task) bool) {
		t.Helper()
		got, err := c.Merge(cur, patch, []string{path}, ws, id)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		x := got.(entity.TaskRow).Task
		if x.ID != id || x.WorkspaceID != ws || x.CompletedAt != nil {
			t.Fatalf("%s: server-owned field changed: %+v", path, x)
		}
		if !f(x) {
			t.Fatalf("%s: field not merged: %+v", path, x)
		}
		// nothing else changed
		rest := x
		rest2 := cur.Task
		switch path {
		case "list_id":
			rest.ListID, rest2.ListID = uuid.Nil, uuid.Nil
		case "parent_task_id":
			rest.ParentTaskID = nil
		case "title":
			rest.Title, rest2.Title = "", ""
		case "description_md":
			rest.DescriptionMD = ""
		case "status":
			rest.Status, rest2.Status = "", ""
		case "priority":
			rest.Priority = 0
		case "sort_key":
			rest.SortKey, rest2.SortKey = "", ""
		case "schedule_kind":
			rest.ScheduleKind, rest2.ScheduleKind = "", ""
		case "start_date":
			rest.StartDate = nil
		case "end_date":
			rest.EndDate = nil
		case "start_at":
			rest.StartAt = nil
		case "end_at":
			rest.EndAt = nil
		case "tz":
			rest.TZ = ""
		case "rrule":
			rest.RRule = ""
		case "repeat_mode":
			rest.RepeatMode, rest2.RepeatMode = "", ""
		case "exdates":
			rest.Exdates = nil
		case "reminders":
			rest.Reminders = nil
		case "header_sort_key":
			rest.HeaderSortKey = ""
		case "cover":
			rest.Cover = nil
		case "goal_id":
			rest.GoalID = nil
		case "goal_sort_key":
			rest.GoalSortKey = ""
		case "pinned":
			rest.Pinned = false
		}
		if rest.ListID != rest2.ListID || rest.ParentTaskID != nil || rest.Title != rest2.Title || rest.DescriptionMD != "" ||
			rest.Status != rest2.Status || rest.Priority != 0 || rest.SortKey != rest2.SortKey || rest.ScheduleKind != rest2.ScheduleKind ||
			rest.StartDate != nil || rest.EndDate != nil || rest.StartAt != nil || rest.EndAt != nil || rest.TZ != "" ||
			rest.RRule != "" || rest.RepeatMode != rest2.RepeatMode || rest.Exdates != nil || rest.Reminders != nil || rest.HeaderSortKey != "" ||
			rest.Cover != nil || rest.GoalID != nil || rest.GoalSortKey != "" || rest.Pinned {
			t.Fatalf("%s: other fields changed: %+v", path, x)
		}
	}
	check("list_id", func(x task.Task) bool { return x.ListID == list2 })
	check("parent_task_id", func(x task.Task) bool { return x.ParentTaskID != nil && *x.ParentTaskID == parent })
	check("title", func(x task.Task) bool { return x.Title == "T" })
	check("description_md", func(x task.Task) bool { return x.DescriptionMD == "D" })
	check("status", func(x task.Task) bool { return x.Status == task.StatusDone })
	check("priority", func(x task.Task) bool { return x.Priority == 2 })
	check("sort_key", func(x task.Task) bool { return x.SortKey == "a9" })
	check("schedule_kind", func(x task.Task) bool { return x.ScheduleKind == task.ScheduleTimed })
	check("start_date", func(x task.Task) bool { return x.StartDate != nil && x.StartDate.String() == "2026-05-01" })
	check("end_date", func(x task.Task) bool { return x.EndDate != nil && x.EndDate.String() == "2026-05-02" })
	check("start_at", func(x task.Task) bool { return x.StartAt != nil && x.StartAt.Equal(start) })
	check("end_at", func(x task.Task) bool { return x.EndAt != nil && x.EndAt.Equal(start.Add(time.Hour)) })
	check("tz", func(x task.Task) bool { return x.TZ == "Europe/Kyiv" })
	check("rrule", func(x task.Task) bool { return x.RRule == "FREQ=DAILY" })
	check("repeat_mode", func(x task.Task) bool { return x.RepeatMode == task.RepeatCompletion })
	check("header_sort_key", func(x task.Task) bool { return x.HeaderSortKey == "b3" })
	check("exdates", func(x task.Task) bool {
		return reflect.DeepEqual(x.Exdates, []task.Date{{Year: 2026, Month: 5, Day: 2}, {Year: 2026, Month: 5, Day: 4}})
	})
	check("reminders", func(x task.Task) bool {
		return reflect.DeepEqual(x.Reminders, []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 30}, {Kind: reminder.Timed, BeforeMin: 15}})
	})
	check("cover", func(x task.Task) bool { return x.Cover != nil && *x.Cover == *domainCover() })
	check("goal_id", func(x task.Task) bool { return x.GoalID != nil && *x.GoalID == goalID })
	check("goal_sort_key", func(x task.Task) bool { return x.GoalSortKey == "b4" })
	check("pinned", func(x task.Task) bool { return x.Pinned })
	// An older client does not know the pin (ADR 0102): it never masks it, so what it writes leaves it as it is.
	pinned := cur
	pinned.Status, pinned.Pinned = task.StatusNote, true
	if got, err := c.Merge(pinned, &pb.Task{Title: "T"}, []string{"title"}, ws, id); err != nil || !got.(entity.TaskRow).Pinned || got.(entity.TaskRow).Title != "T" {
		t.Fatalf("an older client's rename: %v %+v", err, got)
	}
	// "" unlinks; a malformed id is refused.
	linked := cur
	linked.GoalID = &goalID
	if got, err := c.Merge(linked, &pb.Task{}, []string{"goal_id"}, ws, id); err != nil || got.(entity.TaskRow).GoalID != nil {
		t.Fatalf("goal_id cleared: %v %+v", err, got)
	}
	_, err := c.Merge(cur, &pb.Task{GoalId: "x"}, []string{"goal_id"}, ws, id)
	wantInvalid(t, err, "goal_id")

	// sub-microsecond instants are truncated to what Postgres stores
	nano := time.Date(2026, 5, 1, 10, 0, 0, 123456789, time.UTC)
	got, err := c.Merge(cur, &pb.Task{StartAt: timestamppb.New(nano)}, []string{"start_at"}, ws, id)
	if err != nil || got.(entity.TaskRow).StartAt.Nanosecond() != 123456000 {
		t.Fatalf("start_at not truncated: %v %+v", err, got)
	}

	// unset values clear nullable fields
	set := cur
	set.ParentTaskID, set.StartDate = &parent, &task.Date{Year: 2026, Month: 5, Day: 1}
	got, err = c.Merge(set, &pb.Task{}, []string{"parent_task_id", "start_date", "start_at"}, ws, id)
	if err != nil {
		t.Fatal(err)
	}
	x := got.(entity.TaskRow).Task
	if x.ParentTaskID != nil || x.StartDate != nil || x.StartAt != nil {
		t.Fatalf("not cleared: %+v", x)
	}

	for _, bad := range []string{"completed_at", "id", "workspace_id", "created_at", "updated_at", "deleted_at", "trash_batch_id", "bogus"} {
		_, err := c.Merge(cur, patch, []string{bad}, ws, id)
		wantInvalid(t, err, bad)
	}
	_, err = c.Merge(cur, &pb.Task{StartDate: "2026-5-1"}, []string{"start_date"}, ws, id)
	wantInvalid(t, err, "start_date")
	// UNSPECIFIED under a mask is due (a row made on a device before the echo, or cached before M5b).
	completion := cur
	completion.RepeatMode = task.RepeatCompletion
	if got, err := c.Merge(completion, &pb.Task{}, []string{"repeat_mode"}, ws, id); err != nil || got.(entity.TaskRow).RepeatMode != task.RepeatDue {
		t.Fatalf("UNSPECIFIED repeat_mode: %+v, %v", got, err)
	}
	_, err = c.Merge(cur, &pb.Task{RepeatMode: pb.RepeatMode(7)}, []string{"repeat_mode"}, ws, id)
	wantInvalid(t, err, "repeat_mode")
	_, err = c.Merge(cur, &pb.Task{Exdates: []string{"2026-05-02", "2026-5-3"}}, []string{"exdates"}, ws, id)
	wantInvalid(t, err, "exdates")
	_, err = c.Merge(cur, &pb.Task{Exdates: []string{""}}, []string{"exdates"}, ws, id)
	wantInvalid(t, err, "exdates")
	// a mask on exdates replaces the list; an empty list clears it
	withEx := cur
	withEx.RRule, withEx.Exdates = "FREQ=DAILY", []task.Date{{Year: 2026, Month: 5, Day: 2}}
	got, err = c.Merge(withEx, &pb.Task{}, []string{"exdates", "rrule"}, ws, id)
	if err != nil || got.(entity.TaskRow).Exdates != nil || got.(entity.TaskRow).RRule != "" {
		t.Fatalf("exdates/rrule not cleared: %v %+v", err, got)
	}
	_, err = c.Merge(cur, &pb.Task{ListId: ""}, []string{"list_id"}, ws, id)
	wantInvalid(t, err, "list_id")
	_, err = c.Merge(cur, &pb.Task{}, []string{"status"}, ws, id)
	wantInvalid(t, err, "status")
	_, err = c.Merge(cur, &pb.Task{Priority: 1 << 31}, []string{"priority"}, ws, id)
	wantInvalid(t, err, "priority")
	_, err = c.Merge(cur, &pb.List{}, []string{"title"}, ws, id)
	wantInvalid(t, err, "")

	got, err = c.Merge(nil, patch, []string{"title"}, ws, id)
	if err != nil || got.(entity.TaskRow).ID() != id || got.(entity.TaskRow).WorkspaceID != ws {
		t.Fatalf("create: %v %+v", err, got)
	}
}

func TestTaskPBRoundTrip(t *testing.T) {
	now := time.Date(2026, 5, 1, 10, 0, 0, 5000, time.UTC)
	p, b, l := uuid.New(), uuid.New(), uuid.New()
	end := now.Add(time.Hour)
	for _, in := range []task.Task{
		{ID: uuid.New(), WorkspaceID: uuid.New(), ListID: l, Title: "plain", Status: task.StatusBacklog, SortKey: "a1",
			ScheduleKind: task.ScheduleNone, CreatedAt: now, UpdatedAt: now},
		{ID: uuid.New(), WorkspaceID: uuid.New(), ListID: l, ParentTaskID: &p, Title: "allday", DescriptionMD: "d", Status: task.StatusDone,
			Priority: 3, SortKey: "a2", CompletedAt: &now, ScheduleKind: task.ScheduleAllDay,
			StartDate: &task.Date{Year: 2026, Month: 5, Day: 1}, EndDate: &task.Date{Year: 2026, Month: 5, Day: 3},
			CreatedAt: now, UpdatedAt: now, DeletedAt: &now, TrashBatchID: &b},
		{ID: uuid.New(), WorkspaceID: uuid.New(), ListID: l, Title: "timed", Status: task.StatusTodo, SortKey: "a3", HeaderSortKey: "Zz",
			ScheduleKind: task.ScheduleTimed, StartAt: &now, EndAt: &end, TZ: "Europe/Kyiv", CreatedAt: now, UpdatedAt: now},
		{ID: uuid.New(), WorkspaceID: uuid.New(), ListID: l, Title: "a note", Status: task.StatusNote, SortKey: "a5", Pinned: true,
			ScheduleKind: task.ScheduleNone, CreatedAt: now, UpdatedAt: now},
		{ID: uuid.New(), WorkspaceID: uuid.New(), ListID: l, Title: "a step", Status: task.StatusTodo, SortKey: "a6",
			ScheduleKind: task.ScheduleNone, GoalID: &b, GoalSortKey: "a3", CreatedAt: now, UpdatedAt: now},
		{ID: uuid.New(), WorkspaceID: uuid.New(), ListID: l, Title: "repeats", Status: task.StatusTodo, SortKey: "a4",
			ScheduleKind: task.ScheduleAllDay, StartDate: &task.Date{Year: 2026, Month: 5, Day: 1}, EndDate: &task.Date{Year: 2026, Month: 5, Day: 1},
			RRule: "FREQ=WEEKLY;BYDAY=FR", RepeatMode: task.RepeatCompletion,
			Exdates: []task.Date{{Year: 2026, Month: 5, Day: 8}, {Year: 2026, Month: 5, Day: 15}}, CreatedAt: now, UpdatedAt: now},
	} {
		m, err := entity.ToPBTask(in)
		if err != nil {
			t.Fatal(err)
		}
		out, err := entity.FromPBTask(m)
		if err != nil {
			t.Fatal(err)
		}
		if out.ID != in.ID || out.WorkspaceID != in.WorkspaceID || out.ListID != in.ListID || out.Title != in.Title ||
			out.DescriptionMD != in.DescriptionMD || out.Status != in.Status || out.Priority != in.Priority ||
			out.SortKey != in.SortKey || out.HeaderSortKey != in.HeaderSortKey || out.GoalSortKey != in.GoalSortKey || out.Pinned != in.Pinned || out.ScheduleKind != in.ScheduleKind || out.TZ != in.TZ ||
			!out.CreatedAt.Equal(in.CreatedAt) || !out.UpdatedAt.Equal(in.UpdatedAt) {
			t.Fatalf("round trip: %+v != %+v", out, in)
		}
		eqT := func(a, b *time.Time) bool { return (a == nil) == (b == nil) && (a == nil || a.Equal(*b)) }
		eqD := func(a, b *task.Date) bool { return (a == nil) == (b == nil) && (a == nil || *a == *b) }
		if !eqT(out.CompletedAt, in.CompletedAt) || !eqT(out.StartAt, in.StartAt) || !eqT(out.EndAt, in.EndAt) ||
			!eqT(out.DeletedAt, in.DeletedAt) || !eqD(out.StartDate, in.StartDate) || !eqD(out.EndDate, in.EndDate) ||
			!reflect.DeepEqual(out.ParentTaskID, in.ParentTaskID) || !reflect.DeepEqual(out.TrashBatchID, in.TrashBatchID) ||
			!reflect.DeepEqual(out.GoalID, in.GoalID) {
			t.Fatalf("nil-ness/values lost: %+v vs %+v", out, in)
		}
		wantMode := in.RepeatMode
		if wantMode == "" {
			wantMode = task.RepeatDue
		}
		if out.RRule != in.RRule || out.RepeatMode != wantMode || !reflect.DeepEqual(out.Exdates, in.Exdates) {
			t.Fatalf("repeat lost: %+v vs %+v", out, in)
		}
	}
	m, err := entity.ToPBTask(task.Task{Status: task.StatusTodo, ScheduleKind: task.ScheduleNone})
	if err != nil {
		t.Fatal(err)
	}
	if m.ParentTaskId != "" || m.StartDate != "" || m.StartAt != nil || m.CompletedAt != nil || m.Tz != "" ||
		m.Rrule != "" || m.Exdates != nil || m.RepeatMode != pb.RepeatMode_REPEAT_MODE_DUE {
		t.Fatalf("nulls must encode as empty/unset (an empty repeat mode as due): %+v", m)
	}
	for _, p := range []int{-1, 4} {
		if _, err := entity.ToPBTask(task.Task{Priority: p}); err == nil {
			t.Fatalf("priority %d must be an error", p)
		}
	}
	if _, err := entity.FromPBTask(&pb.Task{StartDate: "bad"}); err == nil {
		t.Fatal("bad date must error")
	}
	ok := &pb.Task{Status: pb.TaskStatus_TASK_STATUS_TODO, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}
	if x, err := entity.FromPBTask(ok); err != nil || x.RepeatMode != task.RepeatDue {
		t.Fatalf("an unspecified repeat mode decodes as due: %v %+v", err, x)
	}
	bad := proto.Clone(ok).(*pb.Task)
	bad.Exdates = []string{"2026-02-30"}
	if _, err := entity.FromPBTask(bad); err == nil {
		t.Fatal("bad exdate must error")
	}
	bad = proto.Clone(ok).(*pb.Task)
	bad.RepeatMode = pb.RepeatMode(9)
	if _, err := entity.FromPBTask(bad); err == nil {
		t.Fatal("unknown repeat mode must error")
	}
}

func pbBefore(min uint32) *pb.Reminder {
	return &pb.Reminder{Kind: &pb.Reminder_BeforeMin{BeforeMin: min}}
}
func pbDay(days, minute uint32) *pb.Reminder {
	return &pb.Reminder{Kind: &pb.Reminder_Day{Day: &pb.DayReminder{DaysBefore: days, Minute: minute}}}
}

// The reminders path (M5c, spec §5.3): a mask replaces the list, an empty list
// clears it, a reminder with no arm set is INVALID; the pb round trip keeps both kinds.
func TestTaskMergeReminders(t *testing.T) {
	c := entity.TaskCodec{}
	ws, id := uuid.New(), uuid.New()
	cur := entity.TaskRow{Task: task.Task{ID: id, WorkspaceID: ws, ListID: uuid.New(), Title: "old", Status: task.StatusTodo,
		SortKey: "a1", ScheduleKind: task.ScheduleNone, RepeatMode: task.RepeatDue,
		Reminders: []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 5}}}}
	got, err := c.Merge(cur, &pb.Task{Reminders: []*pb.Reminder{pbDay(1, 540), pbDay(0, 600)}}, []string{"reminders"}, ws, id)
	want := []reminder.Reminder{{Kind: reminder.AllDay, DaysBefore: 1, Minute: 540}, {Kind: reminder.AllDay, Minute: 600}}
	if err != nil || !reflect.DeepEqual(got.(entity.TaskRow).Reminders, want) {
		t.Fatalf("all-day reminders: %v %+v", err, got)
	}
	got, err = c.Merge(cur, &pb.Task{}, []string{"reminders"}, ws, id)
	if err != nil || got.(entity.TaskRow).Reminders != nil {
		t.Fatalf("an empty list clears: %v %+v", err, got)
	}
	_, err = c.Merge(cur, &pb.Task{Reminders: []*pb.Reminder{pbBefore(15), {}}}, []string{"reminders"}, ws, id)
	wantInvalid(t, err, "reminders: a reminder needs a kind")
	_, err = c.Merge(cur, &pb.Task{Reminders: []*pb.Reminder{{Kind: &pb.Reminder_Day{}}}}, []string{"reminders"}, ws, id)
	wantInvalid(t, err, "reminders: a reminder needs a kind")
	if cur.Reminders[0].BeforeMin != 5 {
		t.Fatal("Merge mutated cur")
	}

	now := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
	end := now.Add(time.Hour)
	in := task.Task{ID: uuid.New(), WorkspaceID: uuid.New(), ListID: uuid.New(), Status: task.StatusTodo, SortKey: "a1",
		ScheduleKind: task.ScheduleTimed, StartAt: &now, EndAt: &end, TZ: "UTC", RepeatMode: task.RepeatDue,
		Reminders: []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 30}, {Kind: reminder.Timed}}, CreatedAt: now, UpdatedAt: now}
	m, err := entity.ToPBTask(in)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Reminders) != 2 || m.Reminders[0].GetBeforeMin() != 30 || m.Reminders[1].GetKind() == nil {
		t.Fatalf("encoded reminders: %v", m.Reminders)
	}
	out, err := entity.FromPBTask(m)
	if err != nil || !reflect.DeepEqual(out.Reminders, in.Reminders) {
		t.Fatalf("round trip: %v %+v", err, out.Reminders)
	}
	in.Reminders = nil
	if m, _ := entity.ToPBTask(in); m.Reminders != nil {
		t.Fatalf("no reminders encode as an empty list: %v", m.Reminders)
	}
	if _, err := entity.FromPBTask(&pb.Task{Status: pb.TaskStatus_TASK_STATUS_TODO, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE,
		Reminders: []*pb.Reminder{{}}}); err == nil {
		t.Fatal("an arm-less reminder must error")
	}
}

// TestTaskFromDB: the stored row's reminders column decodes (the queue and the
// loop read task rows through it, M5c); a column that is not a list of stored
// reminders is an error, never an empty list.
func TestTaskFromDB(t *testing.T) {
	id := uuid.New()
	start := time.Date(2026, 11, 20, 0, 0, 0, 0, time.UTC)
	row := q.Task{
		ID: pgtype.UUID{Bytes: id, Valid: true}, WorkspaceID: pgtype.UUID{Bytes: uuid.New(), Valid: true},
		ListID: pgtype.UUID{Bytes: uuid.New(), Valid: true}, Title: "T", Status: "todo", SortKey: "a1",
		ScheduleKind: "all_day", StartDate: pgtype.Date{Time: start, Valid: true}, EndDate: pgtype.Date{Time: start, Valid: true},
		CreatedAt: pgtype.Timestamptz{Time: start, Valid: true}, UpdatedAt: pgtype.Timestamptz{Time: start, Valid: true},
		RepeatMode: "due", Reminders: []byte(`[{"days_before":1,"minute":540},{"days_before":0,"minute":540}]`),
	}
	got, err := entity.TaskFromDB(row)
	if err != nil {
		t.Fatal(err)
	}
	want := []reminder.Reminder{{Kind: reminder.AllDay, DaysBefore: 1, Minute: 540}, {Kind: reminder.AllDay, Minute: 540}}
	if got.ID != id || got.ScheduleKind != task.ScheduleAllDay || !reflect.DeepEqual(got.Reminders, want) {
		t.Fatalf("got %+v", got)
	}
	row.Reminders = []byte(`{"before_min":15}`)
	if _, err := entity.TaskFromDB(row); err == nil {
		t.Fatal("a reminders column that is not a list must be an error")
	}
}

func pbCover() *pb.TaskCover {
	return &pb.TaskCover{
		Source: pb.CoverSource_COVER_SOURCE_UNSPLASH, Ref: "https://images.unsplash.com/photo-1?ixid=abc&ixlib=rb-4.0.3",
		Color: "#c98a5a", FocusX: 50, FocusY: 30, PhotoId: "Dwu85P9SOIk", AuthorName: "Ana", AuthorUsername: "ana_m",
	}
}

func domainCover() *cover.Cover {
	return &cover.Cover{Source: cover.Unsplash, Ref: "https://images.unsplash.com/photo-1?ixid=abc&ixlib=rb-4.0.3",
		Color: "#c98a5a", FocusX: 50, FocusY: 30, PhotoID: "Dwu85P9SOIk", AuthorName: "Ana", AuthorUsername: "ana_m"}
}

func TestTaskMergeCover(t *testing.T) {
	c := entity.TaskCodec{}
	ws, id := uuid.New(), uuid.New()
	cur := entity.TaskRow{Task: task.Task{ID: id, WorkspaceID: ws, ListID: uuid.New(), Title: "old", Status: task.StatusTodo,
		SortKey: "a1", ScheduleKind: task.ScheduleNone, RepeatMode: task.RepeatDue}}
	merge := func(cur entity.Row, p *pb.Task) (task.Task, error) {
		got, err := c.Merge(cur, p, []string{"cover"}, ws, id)
		if err != nil {
			return task.Task{}, err
		}
		return got.(entity.TaskRow).Task, nil
	}
	// set
	x, err := merge(cur, &pb.Task{Title: "ignored", Cover: pbCover()})
	if err != nil || x.Cover == nil || *x.Cover != *domainCover() || x.Title != "old" {
		t.Fatalf("set: %v %+v", err, x)
	}
	// replace, as a whole: an unset field of the new cover is empty, not the old value
	repl := pbCover()
	repl.Ref, repl.AuthorName, repl.FocusX = "https://images.unsplash.com/photo-2", "", 0
	y, err := merge(entity.TaskRow{Task: x}, &pb.Task{Cover: repl})
	want := domainCover()
	want.Ref, want.AuthorName, want.FocusX = "https://images.unsplash.com/photo-2", "", 0
	if err != nil || y.Cover == nil || *y.Cover != *want {
		t.Fatalf("replace: %v %+v", err, y.Cover)
	}
	if *x.Cover != *domainCover() {
		t.Fatal("replace mutated the previous row's cover")
	}
	// clear: the path without a cover in the patch
	z, err := merge(entity.TaskRow{Task: y}, &pb.Task{})
	if err != nil || z.Cover != nil {
		t.Fatalf("clear: %v %+v", err, z.Cover)
	}
	// unmasked: the cover stays
	got, err := c.Merge(entity.TaskRow{Task: y}, &pb.Task{Title: "T"}, []string{"title"}, ws, id)
	if err != nil || got.(entity.TaskRow).Cover == nil || *got.(entity.TaskRow).Cover != *want {
		t.Fatalf("unmasked cover changed: %v %+v", err, got)
	}
	// create with a cover
	got, err = c.Merge(nil, &pb.Task{Cover: pbCover()}, []string{"cover"}, ws, id)
	if err != nil || got.(entity.TaskRow).Cover == nil {
		t.Fatalf("create: %v %+v", err, got)
	}
	// malformed: what the domain cannot hold is refused by the codec
	for name, mod := range map[string]func(m *pb.TaskCover){
		"unknown source": func(m *pb.TaskCover) { m.Source = 4 },
		"focus_x 256":    func(m *pb.TaskCover) { m.FocusX = 256 },
		"focus_y 356":    func(m *pb.TaskCover) { m.FocusY = 356 }, // would wrap to 100
	} {
		m := pbCover()
		mod(m)
		_, err := merge(cur, &pb.Task{Cover: m})
		if err == nil {
			t.Fatalf("%s: want INVALID", name)
		}
		wantInvalid(t, err, "cover")
	}
	// the values themselves are the planner's: an UPLOAD merges and Validate refuses it
	up := pbCover()
	up.Source = pb.CoverSource_COVER_SOURCE_UPLOAD
	if x, err := merge(cur, &pb.Task{Cover: up}); err != nil || x.Cover.Source != cover.Upload {
		t.Fatalf("upload merge: %v %+v", err, x.Cover)
	}
}

func TestTaskCoverPB(t *testing.T) {
	now := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
	in := task.Task{ID: uuid.New(), WorkspaceID: uuid.New(), ListID: uuid.New(), Title: "covered", Status: task.StatusTodo,
		SortKey: "a1", ScheduleKind: task.ScheduleNone, Cover: domainCover(), CreatedAt: now, UpdatedAt: now}
	m, err := entity.ToPBTask(in)
	if err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(m.GetCover(), pbCover()) {
		t.Fatalf("to pb: %v", m.GetCover())
	}
	out, err := entity.FromPBTask(m)
	if err != nil || out.Cover == nil || *out.Cover != *in.Cover {
		t.Fatalf("round trip: %v %+v", err, out.Cover)
	}
	in.Cover = nil
	if m, _ := entity.ToPBTask(in); m.Cover != nil {
		t.Fatalf("no cover must encode as absent: %v", m.Cover)
	}
	m.Cover = &pb.TaskCover{Source: 9}
	if _, err := entity.FromPBTask(m); err == nil {
		t.Fatal("unknown cover source must error")
	}
}

func TestTaskCoverJSON(t *testing.T) {
	if b, err := entity.CoverJSON(nil); err != nil || b != nil {
		t.Fatalf("no cover is NULL: %q %v", b, err)
	}
	b, err := entity.CoverJSON(domainCover())
	if err != nil {
		t.Fatal(err)
	}
	// canonical: the proto names, nothing unpopulated, the enum by name (whitespace aside,
	// which protojson varies and jsonb normalizes)
	var got map[string]any
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{"source": "COVER_SOURCE_UNSPLASH", "ref": "https://images.unsplash.com/photo-1?ixid=abc&ixlib=rb-4.0.3",
		"color": "#c98a5a", "focus_x": 50.0, "focus_y": 30.0, "photo_id": "Dwu85P9SOIk", "author_name": "Ana", "author_username": "ana_m"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("stored JSON: %s", b)
	}
	zero := domainCover()
	zero.FocusX, zero.AuthorName = 0, ""
	if b, _ := entity.CoverJSON(zero); strings.Contains(string(b), "focus_x") || strings.Contains(string(b), "author_name") {
		t.Fatalf("unpopulated fields must be omitted: %s", b)
	}
	// re-encoded, not the client's bytes: unknown fields of the patch never reach the column
	m := pbCover()
	m.ProtoReflect().SetUnknown(protowire.AppendString(protowire.AppendTag(nil, 99, protowire.BytesType), "smuggled"))
	x, err := entity.TaskCodec{}.Merge(nil, &pb.Task{Cover: m}, []string{"cover"}, uuid.New(), uuid.New())
	if err != nil {
		t.Fatal(err)
	}
	if b2, _ := entity.CoverJSON(x.(entity.TaskRow).Cover); string(b2) != string(b) {
		t.Fatalf("stored bytes depend on the patch: %s vs %s", b2, b)
	}
	// decode
	back, err := entity.CoverFromJSON(b)
	if err != nil || back == nil || *back != *domainCover() {
		t.Fatalf("decode: %v %+v", err, back)
	}
	for _, bad := range []string{`{"source":"COVER_SOURCE_UNSPLASH","extra":1}`, `[]`, `"x"`, `{"focus_x":"a"}`, `{"focus_x":300}`} {
		if _, err := entity.CoverFromJSON([]byte(bad)); err == nil {
			t.Errorf("%s must not decode", bad)
		}
	}
}

// Won't do (ADR 0035) is TASK_STATUS_WONT_DO on the wire and "wont_do" in Go.
func TestTaskStatusWontDoPB(t *testing.T) {
	m, err := entity.ToPBTask(task.Task{Status: task.StatusWontDo, ScheduleKind: task.ScheduleNone})
	if err != nil || m.Status != pb.TaskStatus_TASK_STATUS_WONT_DO {
		t.Fatalf("to pb: %v %v", err, m.GetStatus())
	}
	x, err := entity.FromPBTask(&pb.Task{Status: pb.TaskStatus_TASK_STATUS_WONT_DO, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE})
	if err != nil || x.Status != task.StatusWontDo {
		t.Fatalf("from pb: %v %q", err, x.Status)
	}
}

// A note (ADR 0030) is TASK_STATUS_NOTE on the wire and "note" in Go.
func TestTaskStatusNotePB(t *testing.T) {
	m, err := entity.ToPBTask(task.Task{Status: task.StatusNote, ScheduleKind: task.ScheduleNone})
	if err != nil || m.Status != pb.TaskStatus_TASK_STATUS_NOTE {
		t.Fatalf("to pb: %v %v", err, m.GetStatus())
	}
	x, err := entity.FromPBTask(&pb.Task{Status: pb.TaskStatus_TASK_STATUS_NOTE, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE})
	if err != nil || x.Status != task.StatusNote {
		t.Fatalf("from pb: %v %q", err, x.Status)
	}
}

// A task cover may be NONE ("no cover, even one inherited from the list", list covers spec 4.1); the codec
// accepts it whole, an unknown source (4) stays an error.
func TestTaskCoverNoneSource(t *testing.T) {
	c := entity.TaskCodec{}
	ws, id := uuid.New(), uuid.New()
	got, err := c.Merge(nil, &pb.Task{Cover: &pb.TaskCover{Source: pb.CoverSource_COVER_SOURCE_NONE}}, []string{"cover"}, ws, id)
	if err != nil {
		t.Fatal(err)
	}
	if cv := got.(entity.TaskRow).Cover; cv == nil || *cv != (cover.Cover{Source: cover.None}) {
		t.Fatalf("none cover: %+v", cv)
	}
	if _, err := c.Merge(nil, &pb.Task{Cover: &pb.TaskCover{Source: pb.CoverSource(4)}}, []string{"cover"}, ws, id); err == nil {
		t.Fatal("source 4 must be an error")
	}
	b, err := entity.CoverJSON(&cover.Cover{Source: cover.None})
	if err != nil {
		t.Fatal(err)
	}
	back, err := entity.CoverFromJSON(b)
	if err != nil || back == nil || *back != (cover.Cover{Source: cover.None}) {
		t.Fatalf("none JSON round trip: %s %v %+v", b, err, back)
	}
}

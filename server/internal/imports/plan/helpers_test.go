package plan

import (
	"fmt"
	"slices"
	"testing"
	"time"
	_ "time/tzdata"

	"github.com/google/uuid"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner/task"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// t0 is the tests' reference time.
var t0 = time.Date(2026, 3, 1, 8, 0, 0, 0, time.UTC)

// newIDs is a counter newID: 00000000-0000-7000-8000-000000000001, …
func newIDs() func() uuid.UUID {
	n := 0
	return func() uuid.UUID {
		n++
		return uuid.MustParse(fmt.Sprintf("00000000-0000-7000-8000-%012d", n))
	}
}

// sid is a state entity's id, apart from the counter's.
func sid(n int) uuid.UUID { return uuid.MustParse(fmt.Sprintf("aaaaaaaa-0000-4000-8000-%012d", n)) }

func ptr[T any](v T) *T { return &v }

func baseState() State {
	return State{
		InboxID:            sid(1),
		Lists:              []List{{ID: sid(1), Name: "Inbox", SortKey: "N"}},
		Zone:               "Europe/Berlin",
		DefaultDurationMin: 30,
	}
}

var inboxC = model.Container{Key: "l:/Inbox", Name: "Inbox", Inbox: true}

// snap is a snapshot of the Inbox and cs, with one row per task.
func snap(cs []model.Container, ts ...model.Task) model.Snapshot {
	for i := range ts {
		if ts[i].Line == 0 {
			ts[i].Line = i + 5
		}
	}
	return model.Snapshot{Source: model.SourceTickTickFile, Rows: len(ts), Containers: append([]model.Container{inboxC}, cs...), Tasks: ts}
}

// row is an open, unscheduled Inbox task keyed by its title.
func row(title string) model.Task {
	return model.Task{Key: "t:" + title, Container: inboxC.Key, Title: title, Created: t0, Schedule: model.Schedule{Kind: task.ScheduleNone}}
}

func build(t testing.TB, s model.Snapshot, st State) Plan {
	t.Helper()
	p, err := Build(s, st, newIDs())
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	return p
}

// creates is the plan's creates of kind k, in order.
func creates(p Plan, k pb.EntityKind) []*pb.Mutation {
	var out []*pb.Mutation
	for _, m := range p.Mutations {
		if m.GetEntity() == k {
			out = append(out, m)
		}
	}
	return out
}

// taskTitled is the task create with title (the first one).
func taskTitled(t testing.TB, p Plan, title string) (*pb.Mutation, *pb.Task) {
	t.Helper()
	for _, m := range creates(p, pb.EntityKind_ENTITY_KIND_TASK) {
		if m.GetTask().GetTitle() == title {
			return m, m.GetTask()
		}
	}
	t.Fatalf("no task titled %q", title)
	return nil, nil
}

func listNamed(t testing.TB, p Plan, name string) *pb.List {
	t.Helper()
	for _, m := range creates(p, pb.EntityKind_ENTITY_KIND_LIST) {
		if m.GetList().GetName() == name {
			return m.GetList()
		}
	}
	t.Fatalf("no list named %q", name)
	return nil
}

func paths(m *pb.Mutation) []string { return m.GetMask().GetPaths() }

func hasPath(m *pb.Mutation, path string) bool { return slices.Contains(paths(m), path) }

// issue is an issue's code and detail, for comparisons.
type issue struct{ Title, Code, Detail string }

func issues(list []model.Issue) []issue {
	out := []issue{}
	for _, i := range list {
		out = append(out, issue{i.Title, i.Code, i.Detail})
	}
	return out
}

func changesOf(p Plan, title string) []issue {
	out := []issue{}
	for _, i := range issues(p.Summary.Changes) {
		if i.Title == title {
			out = append(out, issue{Code: i.Code, Detail: i.Detail})
		}
	}
	return out
}

func equal[T any](t testing.TB, what string, got, want T) {
	t.Helper()
	if g, w := fmt.Sprintf("%#v", got), fmt.Sprintf("%#v", want); g != w {
		t.Errorf("%s:\n got %s\nwant %s", what, g, w)
	}
}

func date(y int, m time.Month, d int) *task.Date { return &task.Date{Year: y, Month: m, Day: d} }

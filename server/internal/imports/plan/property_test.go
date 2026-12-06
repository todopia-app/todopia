package plan

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/tag"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/planner/tasktag"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

// fakeWS is a workspace in memory: every mutation is decoded by the sync
// codec and checked by the domain's Normalize and Validate, with the facts the
// server would load, before it is stored.
type fakeWS struct {
	ws     uuid.UUID
	inbox  uuid.UUID
	lists  map[uuid.UUID]list.List
	order  []uuid.UUID // lists in creation order
	tags   map[uuid.UUID]tag.Tag
	tagOrd []uuid.UUID
	tasks  map[uuid.UUID]task.Task
	links  map[uuid.UUID]bool
}

func newFake() *fakeWS {
	f := &fakeWS{ws: uuid.MustParse("bbbbbbbb-0000-4000-8000-000000000000"), inbox: sid(1),
		lists: map[uuid.UUID]list.List{}, tags: map[uuid.UUID]tag.Tag{}, tasks: map[uuid.UUID]task.Task{}, links: map[uuid.UUID]bool{}}
	f.lists[sid(1)] = list.List{ID: sid(1), Name: "Inbox", SortKey: "N", Kind: list.KindInbox}
	f.order = append(f.order, sid(1))
	return f
}

func (f *fakeWS) used(id uuid.UUID) bool {
	_, l := f.lists[id]
	_, g := f.tags[id]
	_, k := f.tasks[id]
	return l || g || k || f.links[id]
}

func (f *fakeWS) listAncestors(id *uuid.UUID) []uuid.UUID {
	var out []uuid.UUID
	for id != nil {
		out = append(out, *id)
		id = f.lists[*id].ParentID
	}
	return out
}

func (f *fakeWS) taskAncestors(id *uuid.UUID) []uuid.UUID {
	var out []uuid.UUID
	for id != nil {
		out = append(out, *id)
		id = f.tasks[*id].ParentTaskID
	}
	return out
}

func (f *fakeWS) apply(t *testing.T, m *pb.Mutation) {
	t.Helper()
	if _, err := proto.Marshal(m); err != nil {
		t.Fatalf("mutation does not marshal: %v", err)
	}
	id, err := uuid.Parse(m.GetId())
	if err != nil || m.GetOp() != pb.Op_OP_CREATE || f.used(id) {
		t.Fatalf("mutation %v: a create with a fresh id expected", m)
	}
	mask := m.GetMask().GetPaths()
	switch m.GetEntity() {
	case pb.EntityKind_ENTITY_KIND_LIST:
		r, err := entity.ListCodec{}.Merge(nil, m.GetList(), mask, f.ws, id)
		if err != nil {
			t.Fatalf("list merge: %v", err)
		}
		l := r.(entity.ListRow).List
		fs := list.Facts{SubtreeHeight: 1, AncestorIDs: f.listAncestors(l.ParentID)}
		if l.ParentID != nil {
			_, fs.ParentFound = f.lists[*l.ParentID]
			fs.ParentLive, fs.ParentSameWS = fs.ParentFound, fs.ParentFound
		}
		if e := list.Validate(l, planner.OpCreate, fs); e != nil {
			t.Fatalf("list %q: %v", l.Name, e)
		}
		f.lists[id] = l
		f.order = append(f.order, id)
	case pb.EntityKind_ENTITY_KIND_TAG:
		r, err := entity.TagCodec{}.Merge(nil, m.GetTag(), mask, f.ws, id)
		if err != nil {
			t.Fatalf("tag merge: %v", err)
		}
		g := r.(entity.TagRow).Tag
		name := g.Name
		tag.Normalize(&g)
		if e := tag.Validate(g, planner.OpCreate, tag.Facts{}); e != nil || g.Name != name {
			t.Fatalf("tag %q: %v", name, e)
		}
		f.tags[id] = g
		f.tagOrd = append(f.tagOrd, id)
	case pb.EntityKind_ENTITY_KIND_TASK:
		r, err := entity.TaskCodec{}.Merge(nil, m.GetTask(), mask, f.ws, id)
		if err != nil {
			t.Fatalf("task merge: %v", err)
		}
		n := r.(entity.TaskRow).Task
		want := n
		fs := task.Facts{ClosedAt: n.CompletedAt, SubtreeHeight: 1}
		n.CompletedAt = nil
		if n.ParentTaskID != nil {
			p, ok := f.tasks[*n.ParentTaskID]
			fs.ParentFound, fs.ParentLive, fs.ParentSameWS, fs.ParentListID = ok, ok, ok, p.ListID
			fs.AncestorIDs = f.taskAncestors(n.ParentTaskID)
		}
		task.Normalize(&n, nil, fs, t0.Add(1000*24*time.Hour))
		_, fs.ListFound = f.lists[n.ListID]
		fs.ListLive, fs.ListSameWS = fs.ListFound, fs.ListFound
		if e := task.Validate(n, planner.OpCreate, fs); e != nil {
			t.Fatalf("task %q: %v", n.Title, e)
		}
		if n.Status != want.Status || n.RRule != want.RRule || len(n.Reminders) != len(want.Reminders) || n.Priority != want.Priority {
			t.Fatalf("task %q: Normalize changed what the plan wrote: %+v → %+v", n.Title, want, n)
		}
		if want.CompletedAt != nil && !n.CompletedAt.Equal(*want.CompletedAt) {
			t.Fatalf("task %q: closed at %v, want %v", n.Title, n.CompletedAt, want.CompletedAt)
		}
		f.tasks[id] = n
	case pb.EntityKind_ENTITY_KIND_TASK_TAG:
		r, err := entity.TaskTagCodec{}.Merge(nil, m.GetTaskTag(), mask, f.ws, id)
		if err != nil {
			t.Fatalf("link merge: %v", err)
		}
		l := r.(entity.TaskTagRow).TaskTag
		_, taskOK := f.tasks[l.TaskID]
		_, tagOK := f.tags[l.TagID]
		fs := tasktag.Facts{TaskFound: taskOK, TaskLive: taskOK, TaskSameWS: taskOK, TagFound: tagOK, TagLive: tagOK, TagSameWS: tagOK}
		if e := tasktag.Validate(l, planner.OpCreate, fs); e != nil {
			t.Fatalf("link: %v", e)
		}
		f.links[id] = true
	default:
		t.Fatalf("unexpected entity %v", m.GetEntity())
	}
}

// state is the fake workspace as the runner would read it.
func (f *fakeWS) state(base State) State {
	st := base
	st.InboxID, st.Lists, st.Tags = f.inbox, nil, nil
	for _, id := range f.order {
		l := f.lists[id]
		st.Lists = append(st.Lists, List{ID: id, ParentID: l.ParentID, Name: l.Name, SortKey: l.SortKey})
		if l.Kind == list.KindCustom {
			st.NewestListColor = l.Color
		}
	}
	for _, id := range f.tagOrd {
		g := f.tags[id]
		st.Tags = append(st.Tags, Tag{ID: id, Name: g.Name, SortKey: g.SortKey})
		st.NewestTagColor = g.Color
	}
	st.KnownDepth = func(id uuid.UUID) int { return len(f.taskAncestors(&id)) }
	st.LastKey = func(l uuid.UUID, parent *uuid.UUID) string {
		last := ""
		for _, tk := range f.tasks {
			if parent != nil && l != uuid.Nil {
				panic("LastKey of a parent's children with a list")
			}
			same := tk.ParentTaskID == nil && parent == nil && tk.ListID == l || tk.ParentTaskID != nil && parent != nil && *tk.ParentTaskID == *parent
			if same && tk.SortKey > last {
				last = tk.SortKey
			}
		}
		return last
	}
	return st
}

var (
	genNames = []string{"Work", "work ", "Home", "  ", "Ünïcode", strings.Repeat("n", 205), "Inbox"}
	genTags  = []string{"home", "Home", "deep work", " ", strings.Repeat("t", 70), "x\x00y", "a\tb", "urgent"}
	genTitle = []string{"", "Buy milk", strings.Repeat("é", 600), "nul\x00", "bad \xff utf8", "  padded  "}
	genZones = []string{"Europe/Berlin", "Asia/Tokyo", "", "America/New_York"}
	genRules = [][2]string{{"FREQ=DAILY", "FREQ=DAILY"}, {"FREQ=WEEKLY;BYDAY=MO,FR", "FREQ=WEEKLY;BYDAY=FR,MO"},
		{"FREQ=DAILY;UNTIL=20261231", "FREQ=DAILY;UNTIL=20261231T230000Z"}, {"FREQ=HOURLY", "FREQ=HOURLY"}, {"", ""}}
)

func pick[T any](r *rand.Rand, xs []T) T { return xs[r.IntN(len(xs))] }

func genSchedule(r *rand.Rand) model.Schedule {
	start := t0.Add(time.Duration(r.IntN(400*24)) * time.Hour)
	switch r.IntN(20) {
	case 0:
		start = time.Date(9999, 12, 31, 20, 0, 0, 0, time.UTC)
	case 1:
		start = time.Date(0, 1, 1, 3, 0, 0, 0, time.UTC)
	}
	durs := []time.Duration{0, time.Hour, 15 * 24 * time.Hour, 20 * 24 * time.Hour, 500 * 24 * time.Hour, -time.Hour}
	end := start.Add(pick(r, durs))
	switch r.IntN(4) {
	case 0:
		return model.Schedule{Kind: task.ScheduleNone}
	case 1, 2:
		s := model.Schedule{Kind: task.ScheduleTimed, Start: start, End: end, Zone: pick(r, genZones), NoDuration: !end.After(start)}
		if s.NoDuration {
			s.End = start
		}
		if r.IntN(5) == 0 {
			s.Zone, s.Floating = "", true
		}
		return s
	}
	if r.IntN(2) == 0 { // unresolved: the instants
		return model.Schedule{Kind: task.ScheduleAllDay, Start: start, End: end}
	}
	y, m, d := start.Date()
	ey, em, ed := end.Date()
	return model.Schedule{Kind: task.ScheduleAllDay, StartDate: &task.Date{Year: y, Month: m, Day: d}, EndDate: &task.Date{Year: ey, Month: em, Day: ed}, Zone: "Europe/Berlin"}
}

func genReminders(r *rand.Rand, k task.ScheduleKind) []reminder.Reminder {
	var out []reminder.Reminder
	for range r.IntN(9) {
		if k == task.ScheduleTimed && r.IntN(10) > 0 {
			out = append(out, reminder.Reminder{Kind: reminder.Timed, BeforeMin: r.IntN(50100) - 100})
		} else {
			out = append(out, reminder.Reminder{Kind: reminder.AllDay, DaysBefore: r.IntN(33) - 2, Minute: r.IntN(1520) - 10})
		}
	}
	return out
}

// genSnapshot is a random snapshot shaped like a reader's, with edges a reader
// never writes as well (loops, deep chains, duplicate keys, bad text).
func genSnapshot(r *rand.Rand, n int, created time.Time, prefix string, parents []model.Task) model.Snapshot {
	s := model.Snapshot{Source: model.SourceTickTickFile, Containers: []model.Container{inboxC}, Dropped: map[string]int{}}
	listKeys := []string{inboxC.Key}
	for i := range r.IntN(4) {
		name := pick(r, genNames)
		c := model.Container{Key: fmt.Sprintf("l:/%s%s%d", prefix, name, i), Name: name}
		if r.IntN(3) == 0 {
			folder := model.Container{Key: fmt.Sprintf("f:%s%d", prefix, i), Name: pick(r, genNames)}
			s.Containers = append(s.Containers, folder)
			c.Parent, c.Key = folder.Key, fmt.Sprintf("l:%s%d/%s", prefix, i, name)
		}
		s.Containers = append(s.Containers, c)
		listKeys = append(listKeys, c.Key)
	}
	chainy := r.IntN(3) == 0 // most rows under the row before: chains past the tenth level
	for i := range n {
		t := model.Task{Line: i + 5, Key: fmt.Sprintf("t:%s%d", prefix, i), Container: pick(r, listKeys), Title: pick(r, genTitle),
			Status: model.Status(r.IntN(3)), Priority: r.IntN(4), Created: created.Add(time.Duration(r.IntN(10000)) * time.Minute), Order: int64(r.IntN(5) - 2)}
		switch x := r.IntN(10); {
		case chainy && x < 9 && i > 0:
			t.ParentKey, t.Container = s.Tasks[i-1].Key, s.Tasks[i-1].Container
		case x < 3 && i > 0:
			p := s.Tasks[r.IntN(i)]
			t.ParentKey, t.Container = p.Key, p.Container
		case x == 3 && len(parents) > 0:
			t.ParentKey = pick(r, parents).Key
		case x == 4 && i > 0: // a chain, a loop or a missing parent
			t.ParentKey = fmt.Sprintf("t:%s%d", prefix, r.IntN(n+3))
		}
		if r.IntN(20) == 0 && i > 0 { // an occurrence copy: the same key (and parent)
			t.Key, t.ParentKey = s.Tasks[i-1].Key, s.Tasks[i-1].ParentKey
		}
		if r.IntN(8) == 0 {
			t.Kind = model.KindNote
		}
		if r.IntN(15) == 0 {
			t.Priority = 7
		}
		if r.IntN(3) == 0 {
			t.Closed = t.Created.Add(time.Duration(r.IntN(200)-100) * time.Hour)
		}
		if r.IntN(40) == 0 {
			t.Description = strings.Repeat("ж", 52000)
		} else {
			t.Description = pick(r, []string{"", "text", "line\nline"})
		}
		t.Schedule = genSchedule(r)
		if t.Schedule.Kind != task.ScheduleNone || r.IntN(10) == 0 {
			t.Reminders = genReminders(r, t.Schedule.Kind)
		}
		if rule := pick(r, genRules); rule[0] != "" {
			t.Repeat, t.RepeatRaw = rule[0], rule[1]
		}
		for range r.IntN(4) {
			t.Tags = append(t.Tags, pick(r, genTags))
		}
		if r.IntN(8) == 0 {
			for range r.IntN(4) {
				t.Items = append(t.Items, model.Item{Title: pick(r, genTitle), Done: r.IntN(2) == 0})
			}
		}
		s.Tasks = append(s.Tasks, t)
	}
	for i := range r.IntN(3) {
		s.Skips = append(s.Skips, model.Issue{Line: 1000 + i, Code: model.CodeMalformedRow, Title: "bad\x00", Detail: "x"})
	}
	if r.IntN(4) == 0 {
		s.UnknownColumns = []string{"Pomodoros"}
	}
	s.Rows = len(s.Tasks) + len(s.Skips)
	return s
}

func genState(t *testing.T, r *rand.Rand, f *fakeWS) State {
	st := State{Zone: pick(r, []string{"", "Europe/Berlin", "Mars/Olympus"}), DefaultDurationMin: pick(r, []int{0, 30, 60})}
	ids := newIDsFrom(9)
	var parent *uuid.UUID
	for range r.IntN(4) { // live lists of the person's own, some named as the file's
		m := &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_LIST, Op: pb.Op_OP_CREATE, Id: ids().String()}
		m.Patch = &pb.Mutation_List{List: &pb.List{Id: m.Id, Name: pick(r, []string{"work", "Home", "Other"}), Color: "red", SortKey: "V", Kind: pb.ListKind_LIST_KIND_CUSTOM}}
		if parent != nil && r.IntN(2) == 0 {
			m.GetList().ParentId = parent.String()
		}
		m.Mask = maskOf("name", "parent_id", "color", "emoji", "sort_key", "kind")
		id := uuid.MustParse(m.Id)
		parent = &id
		f.apply(t, m)
	}
	if r.IntN(2) == 0 {
		m := &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TAG, Op: pb.Op_OP_CREATE, Id: ids().String()}
		m.Patch = &pb.Mutation_Tag{Tag: &pb.Tag{Id: m.Id, Name: "HOME", Color: "blue", SortKey: "V"}}
		m.Mask = maskOf("name", "color", "sort_key")
		f.apply(t, m)
	}
	if r.IntN(4) == 0 {
		st.Watermark = t0.Add(3000 * time.Minute)
	}
	return f.state(st)
}

func maskOf(paths ...string) *fieldmaskpb.FieldMask { return &fieldmaskpb.FieldMask{Paths: paths} }

// newIDsFrom is a counter newID in run n's own range.
func newIDsFrom(run int) func() uuid.UUID {
	n := 0
	return func() uuid.UUID {
		n++
		return uuid.MustParse(fmt.Sprintf("00000000-0000-7000-%04d-%012d", 8000+run, n))
	}
}

// rerunState is the state after a plan's run: the fake's entities, the run's
// source keys and its watermark.
func rerunState(f *fakeWS, base State, p Plan) State {
	st := f.state(base)
	st.Known, st.KnownContainers = map[string]uuid.UUID{}, map[string]uuid.UUID{}
	for _, e := range p.Entities {
		switch e.Kind {
		case KindTask:
			if _, dup := st.Known[e.SourceKey]; !dup {
				st.Known[e.SourceKey] = e.ID
			}
		case KindList:
			st.KnownContainers[e.SourceKey] = e.ID
		}
	}
	if !p.Summary.Watermark.IsZero() {
		st.Watermark = p.Summary.Watermark
	}
	return st
}

func checkPlan(t *testing.T, f *fakeWS, s model.Snapshot, p Plan) {
	t.Helper()
	for _, m := range p.Mutations {
		f.apply(t, m)
	}
	rows := -p.Summary.Tasks.ChecklistItems
	for _, e := range p.Entities {
		if e.Kind == KindTask {
			rows++
		}
	}
	if rows+len(p.Summary.Skips)+p.Summary.AlreadyImported != s.Rows {
		t.Fatalf("%d tasks + %d skips + %d already imported != %d rows", rows, len(p.Summary.Skips), p.Summary.AlreadyImported, s.Rows)
	}
	c := p.Summary.Tasks
	if c.Open+c.Done+c.WontDo+c.Notes != rows {
		t.Fatalf("counts %+v do not add up to %d rows", c, rows)
	}
	b, err := json.Marshal(p.Summary)
	if err != nil || strings.Contains(string(b), `\u0000`) {
		t.Fatalf("summary JSON %v: %s", err, b)
	}
}

func TestPlanProperties(t *testing.T) {
	for seed := range 400 {
		t.Run(fmt.Sprint(seed), func(t *testing.T) {
			r := rand.New(rand.NewPCG(uint64(seed), 2026))
			f := newFake()
			st0 := genState(t, r, f)
			s := genSnapshot(r, r.IntN(40), t0, "", nil)
			p1, err := Build(s, st0, newIDsFrom(1))
			if err != nil {
				t.Fatal(err)
			}
			checkPlan(t, f, s, p1)

			st1 := rerunState(f, st0, p1)
			p2, err := Build(s, st1, newIDsFrom(2))
			if err != nil || len(p2.Mutations) != 0 {
				t.Fatalf("a rerun of the same file plans %d mutations (%v)", len(p2.Mutations), err)
			}
			checkPlan(t, f, s, p2) // every task row already imported, the reader's skips alone listed
			if p2.Summary.AlreadyImported != len(s.Tasks) || len(p2.Summary.Skips) != len(s.Skips) {
				t.Fatalf("a rerun: %d already imported of %d rows, %d skips of the reader's %d", p2.Summary.AlreadyImported, len(s.Tasks), len(p2.Summary.Skips), len(s.Skips))
			}

			newer := genSnapshot(r, r.IntN(20), st1.Watermark.Add(time.Second), "n", s.Tasks)
			s.Containers = append(s.Containers, newer.Containers[1:]...)
			s.Tasks = append(s.Tasks, newer.Tasks...)
			s.Skips, s.Rows = append(s.Skips, newer.Skips...), s.Rows+newer.Rows
			p3, err := Build(s, st1, newIDsFrom(3))
			if err != nil {
				t.Fatal(err)
			}
			checkPlan(t, f, s, p3)
		})
	}
}

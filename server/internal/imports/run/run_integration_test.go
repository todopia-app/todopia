//go:build integration

package run

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/imports/plan"
	"todopia/server/internal/imports/ticktick"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/tasktag"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

// now is the tests' clock: after every fixture row.
var now = time.Date(2026, 11, 22, 12, 0, 0, 0, time.UTC)

type recPub struct {
	mu        sync.Mutex
	published int
	resets    []uuid.UUID
}

func (p *recPub) Publish(uuid.UUID, []*pb.Change) { p.mu.Lock(); p.published++; p.mu.Unlock() }
func (p *recPub) Reset(ws uuid.UUID)              { p.mu.Lock(); p.resets = append(p.resets, ws); p.mu.Unlock() }

func (p *recPub) resetCount() int { p.mu.Lock(); defer p.mu.Unlock(); return len(p.resets) }

type env struct {
	t      *testing.T
	ctx    context.Context
	pool   *pgxpool.Pool
	qs     *q.Queries
	pub    *recPub
	eng    *engine.Engine
	r      *Runner
	user   uuid.UUID
	ws     uuid.UUID
	inbox  uuid.UUID
	hooked int // changes the engine's OnApply hooks saw (the reminder queue's seam)
}

func newEnv(t *testing.T) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	e := &env{t: t, ctx: context.Background(), pool: pool, qs: q.New(pool), pub: &recPub{}}
	e.eng = engine.New(pool, entity.Default(entity.Options{}), e.pub, func() time.Time { return now })
	e.eng.OnApply(func(_ context.Context, _ pgx.Tx, chs []engine.Change) error { e.hooked += len(chs); return nil })
	e.user, e.ws = e.member()
	e.r = &Runner{Pool: pool, Engine: e.eng, Now: func() time.Time { return now }, Log: slog.New(slog.DiscardHandler)}
	for _, l := range e.lists() {
		if l.Kind == "inbox" {
			e.inbox = uuid.UUID(l.ID.Bytes)
		}
	}
	return e
}

// member creates a user with a personal workspace.
func (e *env) member() (uuid.UUID, uuid.UUID) {
	e.t.Helper()
	u := uuid.New()
	if _, err := e.qs.CreateUser(e.ctx, q.CreateUserParams{ID: pgu(u), Email: u.String() + "@example.com"}); err != nil {
		e.t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspace(e.ctx, u)
	if err != nil {
		e.t.Fatal(err)
	}
	return u, ws
}

func (e *env) exec(sql string, args ...any) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, sql, args...); err != nil {
		e.t.Fatal(err)
	}
}

// tasks are the workspace's tasks, live and trashed, by title (each title once in these tests).
func (e *env) tasks() map[string]q.Task {
	e.t.Helper()
	rows, err := e.qs.TasksForBootstrap(e.ctx, q.TasksForBootstrapParams{WorkspaceID: pgu(e.ws), DoneSince: pgtype.Timestamptz{Time: time.Unix(0, 0), Valid: true}})
	if err != nil {
		e.t.Fatal(err)
	}
	var all int
	if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM task WHERE workspace_id = $1", e.ws).Scan(&all); err != nil {
		e.t.Fatal(err)
	}
	if all != len(rows) {
		e.t.Fatalf("%d task rows, the bootstrap read %d", all, len(rows))
	}
	out := map[string]q.Task{}
	for _, r := range rows {
		out[r.Title] = r
	}
	return out
}

func (e *env) lists() map[string]q.List {
	e.t.Helper()
	rows, err := e.qs.ListsForBootstrap(e.ctx, pgu(e.ws))
	if err != nil {
		e.t.Fatal(err)
	}
	out := map[string]q.List{}
	for _, r := range rows {
		out[r.Name] = r
	}
	return out
}

func (e *env) tags() map[string]q.Tag {
	e.t.Helper()
	rows, err := e.qs.TagsForBootstrap(e.ctx, pgu(e.ws))
	if err != nil {
		e.t.Fatal(err)
	}
	out := map[string]q.Tag{}
	for _, r := range rows {
		out[r.Name] = r
	}
	return out
}

// tagsOf are the names of the tags task carries.
func (e *env) tagsOf(task pgtype.UUID) []string {
	e.t.Helper()
	rows, err := e.pool.Query(e.ctx, "SELECT g.name FROM task_tag tt JOIN tag g ON g.id = tt.tag_id WHERE tt.task_id = $1 ORDER BY g.name", task)
	if err != nil {
		e.t.Fatal(err)
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		e.t.Fatal(err)
	}
	return names
}

func (e *env) count(sql string, args ...any) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, sql, args...).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func (e *env) lastSync() int64 {
	e.t.Helper()
	w, err := e.qs.GetWorkspace(e.ctx, pgu(e.ws))
	if err != nil {
		e.t.Fatal(err)
	}
	return w.LastSyncID
}

func (e *env) runs() []Run {
	e.t.Helper()
	rs, err := e.r.Runs(e.ctx, e.ws)
	if err != nil {
		e.t.Fatal(err)
	}
	return rs
}

// apply applies the person's own mutations.
func (e *env) apply(muts ...*pb.Mutation) {
	e.t.Helper()
	res, err := e.eng.Apply(e.ctx, e.ws, e.user, muts)
	if err != nil {
		e.t.Fatal(err)
	}
	for i, r := range res {
		if r.GetReject() != nil {
			e.t.Fatalf("mutation %d rejected: %v", i, r.GetReject())
		}
	}
}

func mask(p ...string) *fieldmaskpb.FieldMask { return &fieldmaskpb.FieldMask{Paths: p} }

// ownTask is the person's create of an open task in list, under parent when it is valid.
func ownTask(id uuid.UUID, list, parent pgtype.UUID, title, key string) *pb.Mutation {
	t := &pb.Task{ListId: uuid.UUID(list.Bytes).String(), Title: title, Status: pb.TaskStatus_TASK_STATUS_TODO, SortKey: key, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}
	paths := []string{"list_id", "title", "status", "sort_key", "schedule_kind"}
	if parent.Valid {
		t.ParentTaskId = uuid.UUID(parent.Bytes).String()
		paths = append(paths, "parent_task_id")
	}
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_CREATE, Mask: mask(paths...), Patch: &pb.Mutation_Task{Task: t}}
}

func ownList(id uuid.UUID, parent *pgtype.UUID, name, key string) *pb.Mutation {
	l := &pb.List{Name: name, SortKey: key, Kind: pb.ListKind_LIST_KIND_CUSTOM, Color: "blue"}
	paths := []string{"name", "sort_key", "kind", "color"}
	if parent != nil {
		l.ParentId = uuid.UUID(parent.Bytes).String()
		paths = append(paths, "parent_id")
	}
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: id.String(), Op: pb.Op_OP_CREATE, Mask: mask(paths...), Patch: &pb.Mutation_List{List: l}}
}

func ownTag(id uuid.UUID, name, key string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TAG, Id: id.String(), Op: pb.Op_OP_CREATE, Mask: mask("name", "sort_key", "color"),
		Patch: &pb.Mutation_Tag{Tag: &pb.Tag{Name: name, SortKey: key, Color: "green"}}}
}

func ownLink(task, tag pgtype.UUID) *pb.Mutation {
	id := tasktag.LinkID(task.Bytes, tag.Bytes)
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK_TAG, Id: id.String(), Op: pb.Op_OP_CREATE, Mask: mask("task_id", "tag_id"),
		Patch: &pb.Mutation_TaskTag{TaskTag: &pb.TaskTag{TaskId: uuid.UUID(task.Bytes).String(), TagId: uuid.UUID(tag.Bytes).String()}}}
}

// A synthetic TickTick backup (the header of ticktick/testdata/basic.csv).
const header = "\ufeff\"Date: 2026-11-22+0000\"\n\"Version: 7.2\"\n\"Status: 0 Normal, 2 Completed, -1 Won't do\"\n" +
	`"Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Column Order","View Mode","taskId","parentId","projectKind"` + "\n"

// line is an open, unscheduled TEXT row created on day (of January 2026).
type line struct {
	folder, list, title, tags string
	day                       int
	id, parent                string
}

func backup(lines ...line) io.Reader {
	var b strings.Builder
	b.WriteString(header)
	for _, l := range lines {
		fmt.Fprintf(&b, `"%s","%s","%s","TEXT","%s","","","","","","","0","0","2026-01-%02dT08:00:00+0000","","0","Europe/Berlin","false","false","","","","%s","%s","TASK"`+"\n",
			l.folder, l.list, l.title, l.tags, l.day, l.id, l.parent)
	}
	return strings.NewReader(b.String())
}

func fixture(t *testing.T, name string) io.Reader {
	t.Helper()
	b, err := os.ReadFile("../ticktick/testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return bytes.NewReader(b)
}

func TestPreviewWritesNothing(t *testing.T) {
	e := newEnv(t)
	since := e.lastSync()
	sum, err := e.r.Preview(e.ctx, e.ws, e.user, model.SourceTickTickFile, fixture(t, "basic.csv"))
	if err != nil {
		t.Fatal(err)
	}
	if sum.Rows != 8 || sum.Tasks.Done != 1 || sum.Tasks.ChecklistItems != 2 || len(sum.Lists) != 4 || len(sum.Tags) != 1 {
		t.Fatalf("summary %+v", sum)
	}
	if got := e.lastSync(); got != since {
		t.Fatalf("last_sync_id %d → %d", since, got)
	}
	if n := e.count("SELECT count(*) FROM task WHERE workspace_id = $1", e.ws); n != 0 {
		t.Fatalf("%d tasks after a preview", n)
	}
	if n := e.count("SELECT count(*) FROM import_run") + e.count("SELECT count(*) FROM import_entity"); n != 0 {
		t.Fatalf("%d run rows after a preview", n)
	}
	if e.pub.resetCount() != 0 || e.hooked != 0 {
		t.Fatalf("a preview reset %d, hooked %d", e.pub.resetCount(), e.hooked)
	}
	// An empty backup previews with nothing to import, no error (Task 6 answers it 200).
	sum, err = e.r.Preview(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup())
	if err != nil || sum.Rows != 0 {
		t.Fatalf("an empty backup: %+v, %v", sum, err)
	}
}

func TestImportBasic(t *testing.T) {
	e := newEnv(t)
	e.exec("UPDATE user_settings SET timezone = 'Europe/Moscow', default_duration_min = 45 WHERE workspace_id = $1", e.ws)
	since := e.lastSync()
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, fixture(t, "basic.csv"))
	if err != nil {
		t.Fatal(err)
	}
	if run.ID == uuid.Nil || run.Source != model.SourceTickTickFile || !run.StartedAt.Equal(now) || run.FinishedAt == nil || !run.FinishedAt.Equal(now) || run.UndoneAt != nil {
		t.Fatalf("run %+v", run)
	}
	if want := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC); !run.Summary.Watermark.Equal(want) || run.Summary.Rows != 8 {
		t.Fatalf("summary %+v", run.Summary)
	}

	lists := e.lists()
	for _, n := range []string{"Work", "Home", "Chores"} {
		if _, ok := lists[n]; !ok {
			t.Fatalf("no list %q in %v", n, lists)
		}
	}
	if lists["Chores"].ParentID != lists["Home"].ID || lists["Work"].ParentID.Valid {
		t.Fatalf("list parents: %+v", lists)
	}
	ts := e.tasks()
	if len(ts) != 10 {
		t.Fatalf("%d tasks, want 10 (8 rows and 2 checklist items)", len(ts))
	}
	report := ts["Write report"]
	if report.Status != "done" || report.Priority != 3 || report.ListID != lists["Work"].ID ||
		!report.CompletedAt.Time.Equal(time.Date(2026, 3, 10, 10, 45, 0, 0, time.UTC)) ||
		!report.CreatedAt.Time.Equal(time.Date(2026, 3, 1, 7, 30, 0, 0, time.UTC)) || string(report.Reminders) != `[{"before_min": 15}]` {
		t.Fatalf("Write report: %+v (reminders %s)", report, report.Reminders)
	}
	if got := e.tagsOf(report.ID); len(got) != 1 || got[0] != "urgent" {
		t.Fatalf("Write report's tags %v", got)
	}
	if inv := ts["Send the invoice"]; inv.Status != "wont_do" || inv.ParentTaskID != report.ID {
		t.Fatalf("Send the invoice: %+v", inv)
	}
	if milk := ts["Buy milk"]; milk.ListID != pgu(e.inbox) || milk.DescriptionMd != "2 liters" {
		t.Fatalf("Buy milk: %+v", milk)
	}
	bag := ts["Pack the bag"]
	if s, p := ts["Socks"], ts["Passport"]; s.ParentTaskID != bag.ID || s.Status != "todo" || p.ParentTaskID != bag.ID || p.Status != "done" {
		t.Fatalf("checklist items: %+v %+v", s, p)
	}
	if n := e.count("SELECT count(*) FROM task WHERE workspace_id = $1 AND deleted_at IS NOT NULL", e.ws); n != 0 {
		t.Fatalf("%d trashed tasks", n)
	}

	// The change log carries the import; the devices reset (no publish); the hooks (the reminder
	// queue) saw every change.
	last := e.lastSync()
	changes := int(last - since)
	if changes < 14 || e.hooked != changes {
		t.Fatalf("%d changes, hooks saw %d", changes, e.hooked)
	}
	w, err := e.qs.GetWorkspace(e.ctx, pgu(e.ws))
	if err != nil || w.ResetFloor != last || e.pub.resetCount() != 1 || e.pub.published != 0 {
		t.Fatalf("floor %d of %d, resets %d, published %d (%v)", w.ResetFloor, last, e.pub.resetCount(), e.pub.published, err)
	}

	// One run with its entities: 3 lists, 1 tag, 10 tasks.
	runs := e.runs()
	if len(runs) != 1 || runs[0].ID != run.ID || runs[0].Summary.Rows != 8 || !runs[0].Summary.Watermark.Equal(run.Summary.Watermark) || runs[0].FinishedAt == nil {
		t.Fatalf("runs %+v", runs)
	}
	for kind, want := range map[string]int{"list": 3, "tag": 1, "task": 10} {
		if n := e.count("SELECT count(*) FROM import_entity WHERE run_id = $1 AND kind = $2", run.ID, kind); n != want {
			t.Fatalf("%d %s entities, want %d", n, kind, want)
		}
	}
	if n := e.count("SELECT count(*) FROM import_run WHERE id = $1 AND user_id = $2 AND workspace_id = $3 AND source = 'ticktick_file'", run.ID, e.user, e.ws); n != 1 {
		t.Fatal("the run row's owner")
	}
}

type failApplier struct{ err error }

func (f failApplier) ApplySystemResetFn(context.Context, uuid.UUID, func(context.Context, *q.Queries) ([]*pb.Mutation, error)) (uint64, error) {
	return 0, f.err
}

func TestImportAllOrNothing(t *testing.T) {
	e := newEnv(t)
	var logged strings.Builder
	e.r.Log = slog.New(slog.NewTextHandler(&logged, nil))
	boom := errors.New("boom")
	e.r.Engine = failApplier{boom}
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, fixture(t, "basic.csv")); !errors.Is(err, boom) {
		t.Fatalf("Import with a failing apply: %v", err)
	}
	if logged.Len() != 0 {
		t.Fatalf("an apply failing for another reason than the domain is logged by the runner: %q", logged.String())
	}
	if n := e.count("SELECT count(*) FROM import_run"); n != 0 {
		t.Fatalf("%d runs after a failed apply", n)
	}

	// A real rejection inside the transaction leaves nothing either, the run record included: a
	// mutation the domain refuses at the end of the plan rolls the whole import back. The log names
	// the refused mutation by its kind and id, never the file's content.
	bad := uuid.Must(uuid.NewV7())
	e.r.Engine = rejectLast{Engine: e.eng, bad: bad}
	_, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, fixture(t, "basic.csv"))
	var pe *planner.Error
	if err == nil || !strings.HasPrefix(err.Error(), "apply: ") || !errors.As(err, &pe) {
		t.Fatalf("a rejected import: %v", err)
	}
	if n := e.count("SELECT count(*) FROM task WHERE workspace_id = $1", e.ws) + e.count("SELECT count(*) FROM import_run") + e.count("SELECT count(*) FROM import_entity"); n != 0 {
		t.Fatalf("%d rows after a rejected import", n)
	}
	if log := logged.String(); !strings.Contains(log, "import refused by the domain") || !strings.Contains(log, "ENTITY_KIND_TASK "+bad.String()) ||
		!strings.Contains(log, "workspace="+e.ws.String()) || strings.Contains(log, "Buy milk") {
		t.Fatalf("log %q", log)
	}
	if len(e.lists()) != 1 {
		t.Fatalf("lists after a rejected import: %v", e.lists())
	}
}

// rejectLast appends a create the domain refuses (the task bad in a missing list) to the plan.
type rejectLast struct {
	*engine.Engine
	bad uuid.UUID
}

func (a rejectLast) ApplySystemResetFn(ctx context.Context, ws uuid.UUID, build func(context.Context, *q.Queries) ([]*pb.Mutation, error)) (uint64, error) {
	return a.Engine.ApplySystemResetFn(ctx, ws, func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error) {
		muts, err := build(ctx, qs)
		return append(muts, ownTask(a.bad, pgu(uuid.New()), pgtype.UUID{}, "x", "V")), err
	})
}

func TestImportNothingNew(t *testing.T) {
	e := newEnv(t)
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, fixture(t, "basic.csv")); err != nil {
		t.Fatal(err)
	}
	since := e.lastSync()
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, fixture(t, "basic.csv")); !errors.Is(err, ErrNothingNew) {
		t.Fatalf("the same file again: %v", err)
	}
	if len(e.runs()) != 1 || e.lastSync() != since || e.pub.resetCount() != 1 {
		t.Fatalf("runs %d, last_sync_id %d → %d, resets %d", len(e.runs()), since, e.lastSync(), e.pub.resetCount())
	}
	// Its preview says why: nothing new, every row already imported (the summary comes along).
	sum, err := e.r.Preview(e.ctx, e.ws, e.user, model.SourceTickTickFile, fixture(t, "basic.csv"))
	if !errors.Is(err, ErrNothingNew) || sum.AlreadyImported != 8 || sum.Rows != 8 || sum.Tasks != (plan.Counts{}) {
		t.Fatalf("preview of the same file: %+v, %v", sum, err)
	}
	// An empty backup imports nothing.
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup()); !errors.Is(err, ErrNothingNew) {
		t.Fatalf("an empty backup: %v", err)
	}
}

func TestImportReaderErrorsPassThrough(t *testing.T) {
	e := newEnv(t)
	if _, err := e.r.Preview(e.ctx, e.ws, e.user, model.SourceTickTickFile, strings.NewReader("a,b\n1,2\n")); !errors.Is(err, ticktick.ErrNotTickTick) {
		t.Fatalf("Preview of a CSV that is not a backup: %v", err)
	}
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, fixture(t, "missing_column.csv")); !errors.Is(err, ticktick.ErrUnsupportedVersion) {
		t.Fatalf("Import of a backup without a required column: %v", err)
	}
	if _, err := e.r.Import(e.ctx, e.ws, e.user, "todoist_file", fixture(t, "basic.csv")); err == nil || !strings.Contains(err.Error(), "todoist_file") {
		t.Fatalf("an unknown source: %v", err)
	}
}

var (
	first = []line{
		{list: "Work", title: "A", day: 1, id: "1"},
		{list: "Work", title: "B", day: 2, id: "2", parent: "1"},
		{list: "Inbox", title: "C", day: 3, id: "3"},
	}
	// newer is first a week later: the row numbers moved, three rows are new, F under the old A.
	newer = append([]line{
		{list: "Work", title: "D", day: 10, id: "1"},
		{list: "Inbox", title: "E", day: 11, id: "2"},
		{list: "Work", title: "F", day: 12, id: "6", parent: "4"},
	}, []line{
		{list: "Work", title: "A", day: 1, id: "4"},
		{list: "Work", title: "B", day: 2, id: "5", parent: "4"},
		{list: "Inbox", title: "C", day: 3, id: "7"},
	}...)
)

func TestReimportNewer(t *testing.T) {
	e := newEnv(t)
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...)); err != nil {
		t.Fatal(err)
	}
	// The person renames Work: the next import still finds it by its source key.
	work := e.lists()["Work"]
	e.exec("UPDATE list SET name = 'Job' WHERE id = $1", work.ID)
	before := e.tasks()

	sum, err := e.r.Preview(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(newer...))
	if err != nil || sum.AlreadyImported != 3 || sum.Tasks.Open != 3 || sum.Tasks.Subtasks != 1 {
		t.Fatalf("preview: %+v, %v", sum, err)
	}
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(newer...))
	if err != nil {
		t.Fatal(err)
	}
	if want := time.Date(2026, 1, 12, 8, 0, 0, 0, time.UTC); !run.Summary.Watermark.Equal(want) {
		t.Fatalf("watermark %v", run.Summary.Watermark)
	}
	ts := e.tasks()
	if len(ts) != 6 {
		t.Fatalf("%d tasks, want 6", len(ts))
	}
	for _, title := range []string{"A", "B", "C"} {
		if ts[title].ID != before[title].ID {
			t.Fatalf("%s imported again", title)
		}
	}
	if f := ts["F"]; f.ParentTaskID != ts["A"].ID || f.ListID != work.ID {
		t.Fatalf("F: %+v (A %v)", f, ts["A"].ID)
	}
	if d := ts["D"]; d.ListID != work.ID || d.SortKey <= ts["A"].SortKey {
		t.Fatalf("D: %+v", d)
	}
	if len(e.lists()) != 2 {
		t.Fatalf("lists %v", e.lists())
	}
	if n := e.count("SELECT count(*) FROM import_entity WHERE run_id = $1", run.ID); n != 3 {
		t.Fatalf("the second run recorded %d entities, want its 3 tasks", n)
	}
	if rs := e.runs(); len(rs) != 2 || rs[0].ID != run.ID {
		t.Fatalf("runs newest first: %+v", rs)
	}
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(newer...)); !errors.Is(err, ErrNothingNew) {
		t.Fatalf("the newer file again: %v", err)
	}
}

func TestReimportOccurrenceCopiesTakeTheEarliest(t *testing.T) {
	e := newEnv(t)
	// Two rows with one source key (the same list, created time and title, no parent): R21.
	copies := []line{{list: "Work", title: "Twin", day: 1, id: "1"}, {list: "Work", title: "Twin", day: 1, id: "2"}}
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(copies...)); err != nil {
		t.Fatal(err)
	}
	var ids []uuid.UUID
	rows, err := e.pool.Query(e.ctx, "SELECT id FROM task WHERE workspace_id = $1 ORDER BY id", e.ws)
	if err != nil {
		t.Fatal(err)
	}
	if ids, err = pgx.CollectRows(rows, pgx.RowTo[uuid.UUID]); err != nil || len(ids) != 2 {
		t.Fatalf("copies %v, %v", ids, err)
	}
	child := append(copies, line{list: "Work", title: "Kid", day: 5, id: "3", parent: "2"})
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(child...)); err != nil {
		t.Fatal(err)
	}
	if kid := e.tasks()["Kid"]; uuid.UUID(kid.ParentTaskID.Bytes) != ids[0] {
		t.Fatalf("Kid under %v, want the lowest id %v", kid.ParentTaskID, ids[0])
	}
}

func TestReimportUnderADeepParent(t *testing.T) {
	e := newEnv(t)
	// A chain of ten levels: a new row under the tenth goes on the ninth (KnownDepth).
	var chain []line
	for i := 1; i <= 10; i++ {
		parent := ""
		if i > 1 {
			parent = fmt.Sprint(i - 1)
		}
		chain = append(chain, line{list: "Work", title: fmt.Sprintf("L%d", i), day: i, id: fmt.Sprint(i), parent: parent})
	}
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(chain...)); err != nil {
		t.Fatal(err)
	}
	deeper := append(chain, line{list: "Work", title: "L11", day: 20, id: "11", parent: "10"})
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(deeper...)); err != nil {
		t.Fatal(err)
	}
	ts := e.tasks()
	if ts["L11"].ParentTaskID != ts["L9"].ID {
		t.Fatalf("L11 under %v, want L9 %v", ts["L11"].ParentTaskID, ts["L9"].ID)
	}
}

// undoFile: lists Work, Errands, Home > Chores, Trip > Packing; Old exists before; tags fresh and
// carried new, keep exists before.
var undoFile = []line{
	{list: "Work", title: "A", tags: "fresh", day: 1, id: "1"},
	{list: "Work", title: "B", day: 2, id: "2", parent: "1"},
	{list: "Errands", title: "C", day: 3, id: "3"},
	{list: "Old", title: "D", tags: "keep,carried", day: 4, id: "4"},
	{list: "Inbox", title: "E", day: 5, id: "5"},
	{folder: "Home", list: "Chores", title: "F", day: 6, id: "6"},
	{folder: "Trip", list: "Packing", title: "G", day: 7, id: "7"},
}

func TestUndo(t *testing.T) {
	e := newEnv(t)
	old, keep := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	e.apply(ownList(old, nil, "Old", "N"), ownTag(keep, "keep", "N"))
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(undoFile...))
	if err != nil {
		t.Fatal(err)
	}
	ts, lists, tags := e.tasks(), e.lists(), e.tags()
	if len(ts) != 7 || len(lists) != 8 || len(tags) != 3 {
		t.Fatalf("imported %d tasks, %d lists, %d tags", len(ts), len(lists), len(tags))
	}

	// The person's own work since: P under A, R under D (Old), Q in the Inbox carrying "carried",
	// the list Garden under Home.
	p, q2, r := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	home := lists["Home"].ID
	e.apply(
		ownTask(p, lists["Work"].ID, ts["A"].ID, "P", "V"),
		ownTask(r, pgu(old), ts["D"].ID, "R", "V"),
		ownTask(q2, pgu(e.inbox), pgtype.UUID{}, "Q", "A"),
		ownLink(pgu(q2), tags["carried"].ID),
		ownList(uuid.Must(uuid.NewV7()), &home, "Garden", "V"),
	)
	resets := e.pub.resetCount()

	res, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if want := (UndoResult{Tasks: 7, Lists: 4, Tags: 1, Kept: 2}); res != want {
		t.Fatalf("UndoResult %+v, want %+v", res, want)
	}
	ts, lists, tags = e.tasks(), e.lists(), e.tags()
	if len(ts) != 3 {
		t.Fatalf("tasks after the undo: %v", ts)
	}
	for _, title := range []string{"P", "R", "Q"} {
		task, ok := ts[title]
		if !ok || task.DeletedAt.Valid || task.ParentTaskID.Valid {
			t.Fatalf("%s after the undo: %+v (%v)", title, task, ok)
		}
	}
	if ts["P"].ListID != lists["Work"].ID || ts["R"].ListID != pgu(old) || ts["P"].SortKey <= "V" || ts["R"].SortKey <= "V" {
		t.Fatalf("P %+v, R %+v", ts["P"], ts["R"])
	}
	if got := e.tagsOf(ts["Q"].ID); len(got) != 1 || got[0] != "carried" {
		t.Fatalf("Q's tags %v", got)
	}
	if _, ok := lists["Garden"]; !ok || len(lists) != 5 {
		t.Fatalf("lists after the undo: %v", lists)
	}
	for _, n := range []string{"Inbox", "Old", "Work", "Home", "Garden"} {
		if l, ok := lists[n]; !ok || l.DeletedAt.Valid {
			t.Fatalf("list %s after the undo: %+v", n, l)
		}
	}
	if _, ok := tags["fresh"]; ok || len(tags) != 2 || tags["keep"].ID != pgu(keep) {
		t.Fatalf("tags after the undo: %v", tags)
	}
	// For good: nothing in the trash, the change log carries the deletions, the devices reset.
	for _, table := range []string{"task", "list", "tag"} {
		if n := e.count("SELECT count(*) FROM "+table+" WHERE workspace_id = $1 AND deleted_at IS NOT NULL", e.ws); n != 0 {
			t.Fatalf("%d trashed %s rows", n, table)
		}
	}
	if e.pub.resetCount() != resets+1 {
		t.Fatalf("resets %d → %d", resets, e.pub.resetCount())
	}
	if rs := e.runs(); len(rs) != 1 || rs[0].UndoneAt == nil || !rs[0].UndoneAt.Equal(now) {
		t.Fatalf("runs after the undo %+v", rs)
	}

	if _, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID); !errors.Is(err, ErrAlreadyUndone) {
		t.Fatalf("a second undo: %v", err)
	}
	// An undone run does not count: the file imports again, whole (Work and Old merge by name).
	again, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(undoFile...))
	if err != nil {
		t.Fatal(err)
	}
	if again.Summary.AlreadyImported != 0 || len(e.tasks()) != 10 {
		t.Fatalf("an import after the undo: %+v, %d tasks", again.Summary, len(e.tasks()))
	}
}

// trash is the person's DELETE of an entity in a fresh batch (its live subtree, a list's tasks, go along).
func (e *env) trash(kind pb.EntityKind, id pgtype.UUID) uuid.UUID {
	e.t.Helper()
	batch := uuid.Must(uuid.NewV7())
	e.apply(&pb.Mutation{ClientMutId: uuid.NewString(), Entity: kind, Id: uuid.UUID(id.Bytes).String(), Op: pb.Op_OP_DELETE, TrashBatchId: batch.String()})
	return batch
}

func TestUndoOfWhatIsGone(t *testing.T) {
	e := newEnv(t)
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...))
	if err != nil {
		t.Fatal(err)
	}
	// The person deleted everything for good.
	e.exec("DELETE FROM task WHERE workspace_id = $1", e.ws)
	e.exec("DELETE FROM list WHERE workspace_id = $1 AND kind = 'custom'", e.ws)
	resets := e.pub.resetCount()
	res, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID)
	if err != nil || res != (UndoResult{}) {
		t.Fatalf("undo of a run whose entities are gone: %+v, %v", res, err)
	}
	if rs := e.runs(); rs[0].UndoneAt == nil || e.pub.resetCount() != resets {
		t.Fatalf("runs %+v, resets %d → %d", rs, resets, e.pub.resetCount())
	}
}

// R27: what is in the Trash is not protected: a batch rooted at a run row goes whole (the
// person's Y with it), a batch nested in one the undo purges goes with it; a trashed row of the
// person's hanging on a live task of theirs stays.
func TestUndoTrash(t *testing.T) {
	e := newEnv(t)
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...))
	if err != nil {
		t.Fatal(err)
	}
	ts := e.tasks()
	y, w, z := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	e.apply(ownTask(y, ts["B"].ListID, ts["B"].ID, "Y", "V"),
		ownTask(w, pgu(e.inbox), pgtype.UUID{}, "W", "B"), ownTask(z, pgu(e.inbox), pgu(w), "Z", "V"))
	e.trash(pb.EntityKind_ENTITY_KIND_TASK, ts["B"].ID)           // {B, Y}
	e.trash(pb.EntityKind_ENTITY_KIND_LIST, e.lists()["Work"].ID) // {Work, A}, {B, Y} nested in it
	keepZ := e.trash(pb.EntityKind_ENTITY_KIND_TASK, pgu(z))      // the person's, under their live W

	res, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if want := (UndoResult{Tasks: 3, Lists: 1, PurgedFromTrash: 1}); res != want {
		t.Fatalf("UndoResult %+v, want %+v", res, want)
	}
	if _, ok := e.lists()["Work"]; ok {
		t.Fatal("the trashed Work survived the undo")
	}
	left := e.tasks()
	if len(left) != 2 || left["W"].DeletedAt.Valid || left["Z"].TrashBatchID != pgu(keepZ) {
		t.Fatalf("tasks after the undo: %v", left)
	}
	if n := e.count("SELECT count(*) FROM list WHERE workspace_id = $1 AND deleted_at IS NOT NULL", e.ws); n != 0 {
		t.Fatalf("%d trashed lists left", n)
	}
}

// A container and the batch nested in it trashed in one push (one deleted_at), the container's
// batch id sorting first: the container's purge takes the nested batch, which gets no PURGE.
func TestUndoTrashOnePush(t *testing.T) {
	e := newEnv(t)
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...))
	if err != nil {
		t.Fatal(err)
	}
	ts, work := e.tasks(), e.lists()["Work"]
	nested, container := "ffffffff-ffff-7fff-bfff-ffffffffffff", "00000000-0000-7000-8000-000000000001"
	e.apply(
		&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: uuid.UUID(ts["B"].ID.Bytes).String(), Op: pb.Op_OP_DELETE, TrashBatchId: nested},
		&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: uuid.UUID(work.ID.Bytes).String(), Op: pb.Op_OP_DELETE, TrashBatchId: container},
	)
	res, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if want := (UndoResult{Tasks: 3, Lists: 1}); res != want || len(e.tasks()) != 0 || len(e.lists()) != 1 {
		t.Fatalf("UndoResult %+v, want %+v; tasks %v, lists %v", res, want, e.tasks(), e.lists())
	}
}

// A trashed run tag goes even while a live task of the person's carries it; the task stays.
func TestUndoTrashedTag(t *testing.T) {
	e := newEnv(t)
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(line{list: "Inbox", title: "T", tags: "t1", day: 1, id: "1"}))
	if err != nil {
		t.Fatal(err)
	}
	tag := e.tags()["t1"]
	own := uuid.Must(uuid.NewV7())
	e.apply(ownTask(own, pgu(e.inbox), pgtype.UUID{}, "Own", "V"), ownLink(pgu(own), tag.ID))
	e.trash(pb.EntityKind_ENTITY_KIND_TAG, tag.ID)
	res, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if want := (UndoResult{Tasks: 1, Tags: 1}); res != want || len(e.tags()) != 0 {
		t.Fatalf("UndoResult %+v, want %+v; tags %v", res, want, e.tags())
	}
	if left := e.tasks(); len(left) != 1 || left["Own"].DeletedAt.Valid || len(e.tagsOf(left["Own"].ID)) != 0 {
		t.Fatalf("tasks after the undo: %v", left)
	}
}

// R22: the undo plans inside the engine's transaction, so a push that commits just before it
// (after anything the runner could read first) is seen: its subtask under A moves up and stays.
func TestUndoSeesALatePush(t *testing.T) {
	e := newEnv(t)
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...))
	if err != nil {
		t.Fatal(err)
	}
	ts := e.tasks()
	late := uuid.Must(uuid.NewV7())
	e.r.Engine = pushFirst{Engine: e.eng, push: func() { e.apply(ownTask(late, ts["A"].ListID, ts["A"].ID, "Late", "V")) }}
	res, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if res.Kept != 1 || res.Tasks != 3 || res.Lists != 0 {
		t.Fatalf("UndoResult %+v", res)
	}
	left := e.tasks()
	if l, ok := left["Late"]; len(left) != 1 || !ok || l.ParentTaskID.Valid || l.DeletedAt.Valid || l.ListID != ts["A"].ListID {
		t.Fatalf("tasks after the undo: %v", left)
	}
}

// The person's own subtree two levels deep under a run task moves up whole: their task under the
// run's C (the Inbox) and under the run's A (Work), each with their grandchild under it. The
// children move to the top of their list, the grandchildren stay under them, Work stays (it holds
// the person's tasks). Kept counts the tasks in the run's lists or directly under its tasks: Q, QQ
// and P (PP, under P in the Inbox, is kept with P without being counted).
func TestUndoKeepsTheSubtreeUnderARunTask(t *testing.T) {
	e := newEnv(t)
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...))
	if err != nil {
		t.Fatal(err)
	}
	ts := e.tasks()
	p, pp, q, qq := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	e.apply(
		ownTask(p, pgu(e.inbox), ts["C"].ID, "P", "V"), ownTask(pp, pgu(e.inbox), pgu(p), "PP", "V"),
		ownTask(q, ts["A"].ListID, ts["A"].ID, "Q", "a"), ownTask(qq, ts["A"].ListID, pgu(q), "QQ", "V"),
	)
	res, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if want := (UndoResult{Tasks: 3, Kept: 3}); res != want {
		t.Fatalf("UndoResult %+v, want %+v", res, want)
	}
	left := e.tasks()
	if len(left) != 4 {
		t.Fatalf("tasks after the undo: %v", left)
	}
	for title, want := range map[string]struct {
		list   pgtype.UUID
		parent pgtype.UUID
	}{"P": {pgu(e.inbox), pgtype.UUID{}}, "PP": {pgu(e.inbox), pgu(p)}, "Q": {ts["A"].ListID, pgtype.UUID{}}, "QQ": {ts["A"].ListID, pgu(q)}} {
		got := left[title]
		if got.DeletedAt.Valid || got.ListID != want.list || got.ParentTaskID != want.parent {
			t.Fatalf("%s after the undo: %+v", title, got)
		}
	}
	if l, ok := e.lists()["Work"]; !ok || l.DeletedAt.Valid {
		t.Fatalf("Work after the undo: %+v (%v)", l, ok)
	}
	if n := e.count("SELECT count(*) FROM task WHERE workspace_id = $1 AND deleted_at IS NOT NULL", e.ws); n != 0 {
		t.Fatalf("%d trashed tasks", n)
	}
}

// A run task the person moved under a task of their own goes; their task stays where it is.
func TestUndoDeletesARunTaskMovedUnderTheirs(t *testing.T) {
	e := newEnv(t)
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...))
	if err != nil {
		t.Fatal(err)
	}
	ts := e.tasks()
	o := uuid.Must(uuid.NewV7())
	e.apply(ownTask(o, pgu(e.inbox), pgtype.UUID{}, "O", "a"),
		&pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: uuid.UUID(ts["C"].ID.Bytes).String(), Op: pb.Op_OP_UPDATE,
			Mask: mask("parent_task_id", "sort_key"), Patch: &pb.Mutation_Task{Task: &pb.Task{ParentTaskId: o.String(), SortKey: "V"}}})
	if c := e.tasks()["C"]; c.ParentTaskID != pgu(o) {
		t.Fatalf("C was not moved under O: %+v", c)
	}
	res, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if want := (UndoResult{Tasks: 3, Lists: 1}); res != want {
		t.Fatalf("UndoResult %+v, want %+v", res, want)
	}
	left := e.tasks()
	if got, ok := left["O"]; len(left) != 1 || !ok || got.DeletedAt.Valid || got.ParentTaskID.Valid || got.ListID != pgu(e.inbox) || got.SortKey != "a" {
		t.Fatalf("tasks after the undo: %v", left)
	}
	if n := e.count("SELECT count(*) FROM task WHERE workspace_id = $1 AND deleted_at IS NOT NULL", e.ws); n != 0 {
		t.Fatalf("%d trashed tasks", n)
	}
}

// pushFirst commits the person's push at the start of ApplySystemResetFn, before its transaction.
type pushFirst struct {
	*engine.Engine
	push func()
}

func (p pushFirst) ApplySystemResetFn(ctx context.Context, ws uuid.UUID, build func(context.Context, *q.Queries) ([]*pb.Mutation, error)) (uint64, error) {
	p.push()
	return p.Engine.ApplySystemResetFn(ctx, ws, build)
}

// R26: the importing user's settings: a zoneless timed row without a duration takes the user's
// zone and default duration, not another member's.
func TestImportUsersZoneAndDuration(t *testing.T) {
	e := newEnv(t)
	other := uuid.New()
	if _, err := e.qs.CreateUser(e.ctx, q.CreateUserParams{ID: pgu(other), Email: other.String() + "@example.com"}); err != nil {
		t.Fatal(err)
	}
	e.exec("INSERT INTO member (workspace_id, user_id, role) VALUES ($1, $2, 'owner')", e.ws, other)
	// The other member's row sorts first (UserSettingsByWorkspace orders by id): rows[0] is not the user's.
	e.exec("INSERT INTO user_settings (id, workspace_id, user_id, timezone, default_duration_min) VALUES ('00000000-0000-4000-8000-000000000001', $1, $2, 'America/New_York', 15)", e.ws, other)
	e.exec("UPDATE user_settings SET timezone = 'Europe/Moscow', default_duration_min = 45 WHERE workspace_id = $1 AND user_id = $2", e.ws, e.user)
	csv := header + `"","Inbox","Call","TEXT","","","","2026-03-10T09:00:00+0000","2026-03-10T09:00:00+0000","","","0","0","2026-03-01T08:00:00+0000","","0","","false","false","","","","1","","TASK"` + "\n"
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, strings.NewReader(csv)); err != nil {
		t.Fatal(err)
	}
	call := e.tasks()["Call"]
	if call.Tz.String != "Europe/Moscow" || call.EndAt.Time.Sub(call.StartAt.Time) != 45*time.Minute ||
		!call.StartAt.Time.Equal(time.Date(2026, 3, 10, 9, 0, 0, 0, time.UTC)) {
		t.Fatalf("Call: zone %q, %v → %v", call.Tz.String, call.StartAt.Time, call.EndAt.Time)
	}
}

func TestRunsOtherWorkspace(t *testing.T) {
	e := newEnv(t)
	run, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...))
	if err != nil {
		t.Fatal(err)
	}
	_, other := e.member()
	rs, err := e.r.Runs(e.ctx, other)
	if err != nil || len(rs) != 0 {
		t.Fatalf("runs of another workspace: %v, %v", rs, err)
	}
	if _, err := e.r.Undo(e.ctx, other, e.user, run.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("undo from another workspace: %v", err)
	}
	if _, err := e.r.Undo(e.ctx, e.ws, e.user, uuid.New()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("undo of no run: %v", err)
	}
	if rs := e.runs(); len(rs) != 1 || rs[0].UndoneAt != nil {
		t.Fatalf("runs %+v", rs)
	}
}

// blocking holds ApplySystemResetFn until released.
type blocking struct {
	Applier
	entered, release chan struct{}
}

func (b *blocking) ApplySystemResetFn(ctx context.Context, ws uuid.UUID, build func(context.Context, *q.Queries) ([]*pb.Mutation, error)) (uint64, error) {
	close(b.entered)
	<-b.release
	return b.Applier.ApplySystemResetFn(ctx, ws, build)
}

func TestImportRunning(t *testing.T) {
	e := newEnv(t)
	b := &blocking{Applier: e.eng, entered: make(chan struct{}), release: make(chan struct{})}
	e.r.Engine = b
	done := make(chan error, 1)
	go func() {
		_, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...))
		done <- err
	}()
	select {
	case <-b.entered:
	case err := <-done:
		t.Fatalf("the first import ended before its apply: %v", err)
	}
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...)); !errors.Is(err, ErrRunning) {
		t.Fatalf("a second import: %v", err)
	}
	if _, err := e.r.Undo(e.ctx, e.ws, e.user, uuid.New()); !errors.Is(err, ErrRunning) {
		t.Fatalf("an undo meanwhile: %v", err)
	}
	if _, err := e.r.Preview(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(first...)); err != nil {
		t.Fatalf("a preview meanwhile: %v", err)
	}
	// Another workspace is not held.
	user2, ws2 := e.member()
	e.r.Engine = e.eng
	if _, err := e.r.Import(e.ctx, ws2, user2, model.SourceTickTickFile, backup(first...)); err != nil {
		t.Fatalf("another workspace meanwhile: %v", err)
	}
	close(b.release)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if len(e.runs()) != 1 || len(e.tasks()) != 3 {
		t.Fatalf("runs %d, tasks %d", len(e.runs()), len(e.tasks()))
	}
	// The guard is released.
	if _, err := e.r.Undo(e.ctx, e.ws, e.user, e.runs()[0].ID); err != nil {
		t.Fatal(err)
	}
}

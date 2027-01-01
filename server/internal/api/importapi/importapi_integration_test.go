//go:build integration

package importapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/api/importapi"
	"todopia/server/internal/api/router"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/imports/model"
	"todopia/server/internal/imports/plan"
	"todopia/server/internal/imports/run"
	"todopia/server/internal/notify/queue"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

const origin = "https://app.example"

// The tests' clock: after every fixture row's creation, before the reminder test's future tasks.
var t0 = time.Date(2026, 3, 5, 10, 0, 0, 0, time.UTC)

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

// logBuf collects the server log.
type logBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *logBuf) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *logBuf) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

type env struct {
	t    *testing.T
	ctx  context.Context
	pool *pgxpool.Pool
	eng  *engine.Engine
	clk  *clock
	logs *logBuf
	h    http.Handler
	// The signed-in user, their personal workspace and session; and another user with theirs.
	user, ws   uuid.UUID
	tok        string
	other, ows uuid.UUID
	otherTok   string
	sessions   *session.Store
}

type option func(*setup)

type setup struct {
	applier func(*engine.Engine) run.Applier
	runner  importapi.Runner
	members importapi.Members
	db      q.DBTX // the write gate's entitlement reads; the pool when nil
	limits  bool
	funnel  importapi.Activator
	puller  importapi.Puller
}

// withGate runs the runner on a gate over the engine.
func withGate(g *gate) option {
	return func(s *setup) { s.applier = func(eng *engine.Engine) run.Applier { g.Engine = eng; return g } }
}

func withLimits(s *setup) { s.limits = true }

func newEnv(t *testing.T, opts ...option) *env {
	t.Helper()
	var s setup
	for _, o := range opts {
		o(&s)
	}
	pool := dbtest.Pool(t)
	e := &env{t: t, ctx: context.Background(), pool: pool, clk: &clock{t: t0}, logs: &logBuf{}}
	e.eng = engine.New(pool, entity.Default(entity.Options{}), nil, e.clk.now)
	e.eng.OnApply((&queue.Queue{Now: e.clk.now, Log: slog.New(slog.DiscardHandler)}).Hook)
	e.sessions = session.NewStore(pool, e.clk.now)
	var applier run.Applier = e.eng
	if s.applier != nil {
		applier = s.applier(e.eng)
	}
	var runner importapi.Runner = &run.Runner{Pool: pool, Engine: applier, Now: e.clk.now, Log: slog.New(slog.DiscardHandler)}
	if s.runner != nil {
		runner = s.runner
	}
	var members importapi.Members = e.eng
	if s.members != nil {
		members = s.members
	}
	var gateDB q.DBTX = pool
	if s.db != nil {
		gateDB = s.db
	}
	d := &importapi.Deps{Runner: runner, Engine: members, DB: gateDB, Now: e.clk.now, PublicOrigin: origin, Log: slog.New(slog.NewTextHandler(e.logs, nil))}
	if s.limits {
		d.Limits = ratelimit.New(e.clk.now)
	}
	d.Funnel, d.Microsoft = s.funnel, s.puller
	e.h = router.New(router.Deps{Sessions: e.sessions, Imports: d})
	e.user, e.ws, e.tok = e.newUser()
	e.other, e.ows, e.otherTok = e.newUser()
	return e
}

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

// newUser creates a user with a personal workspace and a session.
func (e *env) newUser() (user, ws uuid.UUID, tok string) {
	e.t.Helper()
	user = uuid.New()
	if _, err := q.New(e.pool).CreateUser(e.ctx, q.CreateUserParams{ID: pgUUID(user), Email: user.String() + "@example.test"}); err != nil {
		e.t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspace(e.ctx, user)
	if err != nil {
		e.t.Fatal(err)
	}
	if tok, err = e.sessions.Create(e.ctx, user); err != nil {
		e.t.Fatal(err)
	}
	return user, ws, tok
}

// do sends a request with the given Origin ("" = none) and session token ("" = none).
func (e *env) do(method, path, ctype string, body []byte, org, tok string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, method, path, bytes.NewReader(body))
	if ctype != "" {
		req.Header.Set("Content-Type", ctype)
	}
	if org != "" {
		req.Header.Set("Origin", org)
	}
	if tok != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: tok})
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

// part is one multipart field.
type part struct {
	name string
	data []byte
}

// form builds a multipart body.
func form(t *testing.T, parts ...part) (body []byte, ctype string) {
	t.Helper()
	var b bytes.Buffer
	mw := multipart.NewWriter(&b)
	for _, p := range parts {
		h := textproto.MIMEHeader{}
		h.Set("Content-Disposition", fmt.Sprintf(`form-data; name=%q; filename="backup.csv"`, p.name))
		h.Set("Content-Type", "text/csv")
		w, err := mw.CreatePart(h)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(p.data); err != nil {
			t.Fatal(err)
		}
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes(), mw.FormDataContentType()
}

func fixture(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile("../../imports/ticktick/testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func wsQuery(ws uuid.UUID) string { return "?ws=" + ws.String() }

// upload posts file as the field "file" of the signed-in user.
func (e *env) upload(path string, ws uuid.UUID, file []byte) *httptest.ResponseRecorder {
	e.t.Helper()
	body, ctype := form(e.t, part{"file", file})
	return e.do("POST", path+wsQuery(ws), ctype, body, origin, e.tok)
}

func (e *env) preview(file []byte) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.upload("/api/import/ticktick/preview", e.ws, file)
}

func (e *env) importFile(file []byte) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.upload("/api/import/ticktick", e.ws, file)
}

func (e *env) runs() *httptest.ResponseRecorder {
	e.t.Helper()
	return e.do("GET", "/api/import/runs"+wsQuery(e.ws), "", nil, "", e.tok)
}

func (e *env) undo(id string) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.do("POST", "/api/import/runs/"+id+"/undo"+wsQuery(e.ws), "", nil, origin, e.tok)
}

// jsonBody decodes a 200 answer.
func jsonBody[T any](t *testing.T, rec *httptest.ResponseRecorder, status int) T {
	t.Helper()
	var v T
	if rec.Code != status {
		t.Fatalf("got %d %s, want %d", rec.Code, rec.Body, status)
	}
	if rec.Header().Get("Cache-Control") != "no-store" || rec.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("headers %v", rec.Header())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatal(err)
	}
	return v
}

// wantBody checks the status and the exact JSON body, and that the answer is no-store.
func wantBody(t *testing.T, rec *httptest.ResponseRecorder, status int, body string) {
	t.Helper()
	if rec.Code != status || strings.TrimSpace(rec.Body.String()) != body {
		t.Fatalf("got %d %s, want %d %s", rec.Code, rec.Body, status, body)
	}
	if rec.Header().Get("Cache-Control") != "no-store" || rec.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("headers %v", rec.Header())
	}
}

func wantError(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	wantBody(t, rec, status, `{"error":"`+code+`"}`)
}

// count is the number of rows of a table of the signed-in workspace.
func (e *env) count(table string) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM "+table+" WHERE workspace_id = $1", e.ws).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func TestImportAPI(t *testing.T) {
	t.Parallel()
	basic := fixture(t, "basic.csv")

	t.Run("the four routes, end to end", func(t *testing.T) {
		e := newEnv(t)
		before := e.count("task")
		sum := jsonBody[plan.Summary](t, e.preview(basic), 200)
		if sum.Rows == 0 || sum.Tasks.Open == 0 {
			t.Fatalf("preview summary %+v", sum)
		}
		if e.count("task") != before || e.count("import_run") != 0 {
			t.Fatal("a preview wrote")
		}

		ran := jsonBody[run.Run](t, e.importFile(basic), 200)
		if ran.Source != model.SourceTickTickFile || ran.FinishedAt == nil || ran.UndoneAt != nil || ran.Summary.Rows != sum.Rows {
			t.Fatalf("run %+v", ran)
		}
		created := e.count("task") - before
		if created == 0 {
			t.Fatal("nothing imported")
		}

		list := jsonBody[struct{ Runs []run.Run }](t, e.runs(), 200)
		if len(list.Runs) != 1 || list.Runs[0].ID != ran.ID || list.Runs[0].UndoneAt != nil {
			t.Fatalf("runs %+v", list.Runs)
		}

		res := jsonBody[run.UndoResult](t, e.undo(ran.ID.String()), 200)
		if res.Tasks != created || e.count("task") != before {
			t.Fatalf("undo %+v: %d tasks left of %d", res, e.count("task"), before)
		}
		list = jsonBody[struct{ Runs []run.Run }](t, e.runs(), 200)
		if len(list.Runs) != 1 || list.Runs[0].UndoneAt == nil {
			t.Fatalf("runs after undo %+v", list.Runs)
		}
		wantError(t, e.undo(ran.ID.String()), 409, "already_undone")
	})

	t.Run("no runs is an empty list", func(t *testing.T) {
		e := newEnv(t)
		wantBody(t, e.runs(), 200, `{"runs":[]}`)
	})

	t.Run("the runs of another workspace are not listed", func(t *testing.T) {
		e := newEnv(t)
		e.importFile(basic)
		rec := e.do("GET", "/api/import/runs"+wsQuery(e.ows), "", nil, "", e.otherTok)
		wantBody(t, rec, 200, `{"runs":[]}`)
	})

	t.Run("no session", func(t *testing.T) {
		e := newEnv(t)
		body, ctype := form(t, part{"file", basic})
		id := uuid.NewString()
		for _, c := range []struct{ method, path string }{
			{"POST", "/api/import/ticktick/preview"}, {"POST", "/api/import/ticktick"},
			{"GET", "/api/import/runs"}, {"POST", "/api/import/runs/" + id + "/undo"},
		} {
			rec := e.do(c.method, c.path+wsQuery(e.ws), ctype, body, origin, "")
			wantError(t, rec, 401, "unauthenticated")
		}
	})

	t.Run("a wrong or missing Origin on the POSTs", func(t *testing.T) {
		e := newEnv(t)
		body, ctype := form(t, part{"file", basic})
		id := uuid.NewString()
		for _, org := range []string{"", "https://evil.example"} {
			for _, path := range []string{"/api/import/ticktick/preview", "/api/import/ticktick", "/api/import/runs/" + id + "/undo"} {
				wantError(t, e.do("POST", path+wsQuery(e.ws), ctype, body, org, e.tok), 403, "forbidden_origin")
			}
		}
		if e.count("import_run") != 0 {
			t.Fatal("a cross-site import wrote")
		}
	})

	t.Run("a workspace the user is not a member of", func(t *testing.T) {
		e := newEnv(t)
		for _, path := range []string{"/api/import/ticktick/preview", "/api/import/ticktick"} {
			wantError(t, e.upload(path, e.ows, basic), 403, "forbidden")
		}
		wantError(t, e.do("GET", "/api/import/runs"+wsQuery(e.ows), "", nil, "", e.tok), 403, "forbidden")
		rec := e.do("POST", "/api/import/runs/"+uuid.NewString()+"/undo"+wsQuery(e.ows), "", nil, origin, e.tok)
		wantError(t, rec, 403, "forbidden")
		var n int
		if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM import_run").Scan(&n); err != nil || n != 0 {
			t.Fatalf("%d runs, %v", n, err)
		}
	})

	t.Run("a missing or malformed ws", func(t *testing.T) {
		e := newEnv(t)
		body, ctype := form(t, part{"file", basic})
		for _, ws := range []string{"", "?ws=", "?ws=nope", "?ws=" + strings.Repeat("a", 40)} {
			wantError(t, e.do("POST", "/api/import/ticktick/preview"+ws, ctype, body, origin, e.tok), 400, "bad_workspace")
			wantError(t, e.do("GET", "/api/import/runs"+ws, "", nil, "", e.tok), 400, "bad_workspace")
		}
	})

	t.Run("a run id that is no run of the workspace", func(t *testing.T) {
		e := newEnv(t)
		wantError(t, e.undo("not-a-uuid"), 404, "not_found")
		wantError(t, e.undo(uuid.NewString()), 404, "not_found")
		// another workspace's run
		ran := jsonBody[run.Run](t, e.importFile(basic), 200)
		rec := e.do("POST", "/api/import/runs/"+ran.ID.String()+"/undo"+wsQuery(e.ows), "", nil, origin, e.otherTok)
		wantError(t, rec, 404, "not_found")
	})

	t.Run("not a TickTick backup", func(t *testing.T) {
		e := newEnv(t)
		wantError(t, e.preview([]byte("a,b,c\n1,2,3\n")), 422, "not_ticktick")
		wantError(t, e.importFile([]byte{}), 422, "not_ticktick")
	})

	t.Run("an unsupported version carries it", func(t *testing.T) {
		e := newEnv(t)
		wantBody(t, e.preview(fixture(t, "missing_column.csv")), 422, `{"error":"unsupported_version","version":"6.9"}`)
		wantBody(t, e.importFile(fixture(t, "missing_column.csv")), 422, `{"error":"unsupported_version","version":"6.9"}`)
	})

	t.Run("too many rows", func(t *testing.T) {
		e := newEnv(t)
		var b bytes.Buffer
		b.Write(fixture(t, "header_only.csv"))
		for range 50001 {
			b.WriteString("\"\",\"Inbox\",\"t\",\"TEXT\",\"\",\"\",\"\",\"\",\"\",\"\",\"\",\"0\",\"0\",\"2026-01-01T00:00:00+0000\",\"\",\"0\",\"UTC\",\"false\",\"false\",\"\",\"\",\"\",\"1\",\"\",\"TASK\"\n")
		}
		wantError(t, e.preview(b.Bytes()), 413, "too_large")
		wantError(t, e.importFile(b.Bytes()), 413, "too_large")
	})

	t.Run("a body over 20 MB", func(t *testing.T) {
		e := newEnv(t)
		big := append(basic[:len(basic):len(basic)], bytes.Repeat([]byte("x"), 21<<20)...)
		wantError(t, e.preview(big), 413, "too_large")
		wantError(t, e.importFile(big), 413, "too_large")
		// the cap is hit before the file field is reached
		body, ctype := form(t, part{"other", bytes.Repeat([]byte("x"), 21<<20)}, part{"file", basic})
		rec := e.do("POST", "/api/import/ticktick"+wsQuery(e.ws), ctype, body, origin, e.tok)
		wantError(t, rec, 413, "too_large")
		if e.count("import_run") != 0 {
			t.Fatal("an oversized import wrote")
		}
	})

	t.Run("no file", func(t *testing.T) {
		e := newEnv(t)
		body, ctype := form(t, part{"upload", basic})
		wantError(t, e.do("POST", "/api/import/ticktick"+wsQuery(e.ws), ctype, body, origin, e.tok), 400, "no_file")
		wantError(t, e.do("POST", "/api/import/ticktick/preview"+wsQuery(e.ws), ctype, body, origin, e.tok), 400, "no_file")
		// not multipart at all, a multipart header without a body, an empty form
		wantError(t, e.do("POST", "/api/import/ticktick"+wsQuery(e.ws), "text/csv", basic, origin, e.tok), 400, "no_file")
		wantError(t, e.do("POST", "/api/import/ticktick"+wsQuery(e.ws), "multipart/form-data; boundary=x", []byte("junk"), origin, e.tok), 400, "no_file")
		empty, ctype := form(t)
		wantError(t, e.do("POST", "/api/import/ticktick"+wsQuery(e.ws), ctype, empty, origin, e.tok), 400, "no_file")
	})

	t.Run("the file field after others", func(t *testing.T) {
		e := newEnv(t)
		body, ctype := form(t, part{"note", []byte("hello")}, part{"file", basic})
		rec := e.do("POST", "/api/import/ticktick/preview"+wsQuery(e.ws), ctype, body, origin, e.tok)
		if sum := jsonBody[plan.Summary](t, rec, 200); sum.Rows == 0 {
			t.Fatalf("%+v", sum)
		}
	})

	t.Run("nothing new", func(t *testing.T) {
		e := newEnv(t)
		sum := jsonBody[plan.Summary](t, e.preview(basic), 200)
		jsonBody[run.Run](t, e.importFile(basic), 200)
		wantBody(t, e.preview(basic), 422, fmt.Sprintf(`{"error":"nothing_new","already_imported":%d}`, sum.Rows))
		wantError(t, e.importFile(basic), 422, "nothing_new")
		// the same file, imported again, left one run
		if e.count("import_run") != 1 {
			t.Fatalf("%d runs", e.count("import_run"))
		}
	})

	t.Run("every answer is no-store", func(t *testing.T) {
		e := newEnv(t)
		recs := []*httptest.ResponseRecorder{
			e.preview(basic), e.importFile(basic), e.runs(), e.undo(uuid.NewString()),
			e.preview([]byte("x")), e.do("GET", "/api/import/runs", "", nil, "", ""),
		}
		for i, rec := range recs {
			if rec.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("answer %d: %v", i, rec.Header())
			}
		}
	})
}

// TestPreviewEmptyFile: a new TickTick account's backup (a preamble and the header) previews with no
// rows and records no run (Review Focus 4).
func TestPreviewEmptyFile(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	empty := fixture(t, "header_only.csv")
	sum := jsonBody[plan.Summary](t, e.preview(empty), 200)
	if sum.Rows != 0 || sum.Tasks.Open != 0 {
		t.Fatalf("%+v", sum)
	}
	wantError(t, e.importFile(empty), 422, "nothing_new")
	if e.count("import_run") != 0 {
		t.Fatal("an empty backup recorded a run")
	}
}

// gate holds an apply until released, so a second import arrives while the first is running.
type gate struct {
	*engine.Engine
	once    sync.Once
	entered chan struct{}
	release chan struct{}
}

func (g *gate) ApplySystemResetFn(ctx context.Context, ws uuid.UUID, build func(context.Context, *q.Queries) ([]*pb.Mutation, error)) (uint64, error) {
	g.once.Do(func() { close(g.entered) })
	<-g.release
	return g.Engine.ApplySystemResetFn(ctx, ws, build)
}

// TestImportConcurrent: two imports of one file at once: one 200, the other 409 import_running, the
// tasks once (Review Focus 2).
func TestImportConcurrent(t *testing.T) {
	t.Parallel()
	g := &gate{entered: make(chan struct{}), release: make(chan struct{})}
	e := newEnv(t, withGate(g))
	basic := fixture(t, "basic.csv")
	before := e.count("task")

	first := make(chan *httptest.ResponseRecorder, 1)
	go func() { first <- e.importFile(basic) }()
	<-g.entered
	wantError(t, e.importFile(basic), 409, "import_running")
	// an undo of the workspace waits for no one either
	wantError(t, e.undo(uuid.NewString()), 409, "import_running")
	close(g.release)
	ran := jsonBody[run.Run](t, <-first, 200)
	if ran.Summary.Rows == 0 {
		t.Fatalf("%+v", ran)
	}
	if e.count("import_run") != 1 {
		t.Fatalf("%d runs", e.count("import_run"))
	}
	// the tasks are in once: the preview of the same file has nothing new
	wantBody(t, e.preview(basic), 422, fmt.Sprintf(`{"error":"nothing_new","already_imported":%d}`, ran.Summary.Rows))
	if e.count("task") <= before {
		t.Fatal("nothing imported")
	}
}

// csvHeader is basic.csv's header line.
func csvHeader(t *testing.T) string {
	t.Helper()
	lines := strings.Split(string(fixture(t, "basic.csv")), "\n")
	return strings.Join(lines[:4], "\n") + "\n"
}

// row is a data row of the backup's columns (basic.csv's order).
func row(title, start, due, reminder, created, zone string, allDay bool, id int) string {
	return fmt.Sprintf(`"","Inbox",%q,"TEXT","","","",%q,%q,%q,"","0","0",%q,"","0",%q,"%t","false","","","","%d","","TASK"`+"\n",
		title, start, due, reminder, created, zone, allDay, id)
}

// TestImportReminderQueue (R29): after an import the reminder queue holds the imported tasks' future
// reminders only; the hook runs inside the import's apply.
func TestImportReminderQueue(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	file := csvHeader(t) +
		row("future", "2026-03-10T09:00:00+0000", "2026-03-10T10:00:00+0000", "-PT15M", "2026-01-01T00:00:00+0000", "UTC", false, 1) +
		row("future later", "2026-03-20T12:00:00+0000", "2026-03-20T13:00:00+0000", "-P1D", "2026-01-01T00:00:01+0000", "UTC", false, 2) +
		row("past", "2026-02-01T09:00:00+0000", "2026-02-01T10:00:00+0000", "-PT15M", "2026-01-01T00:00:02+0000", "UTC", false, 3) +
		row("no reminder", "2026-03-11T09:00:00+0000", "2026-03-11T10:00:00+0000", "", "2026-01-01T00:00:03+0000", "UTC", false, 4)
	jsonBody[run.Run](t, e.importFile([]byte(file)), 200)

	rows, err := e.pool.Query(e.ctx, `SELECT t.title FROM reminder_queue rq JOIN task t ON t.id = rq.task_id WHERE rq.workspace_id = $1 ORDER BY 1`, e.ws)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var got []string
	for rows.Next() {
		var title string
		if err := rows.Scan(&title); err != nil {
			t.Fatal(err)
		}
		got = append(got, title)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if strings.Join(got, ",") != "future,future later" {
		t.Fatalf("queued tasks %q, want the two with a future reminder", got)
	}
}

// TestImportRateLimits: 10 previews, 3 imports (an undo spends one) an hour, 600 reads of the runs;
// over them 429 rate_limited with Retry-After; per user.
func TestImportRateLimits(t *testing.T) {
	t.Parallel()
	basic := fixture(t, "basic.csv")

	over := func(t *testing.T, rec *httptest.ResponseRecorder) {
		t.Helper()
		wantError(t, rec, 429, "rate_limited")
		if rec.Header().Get("Retry-After") != "360" { // an hour over 10 tokens
			t.Fatalf("Retry-After %q", rec.Header().Get("Retry-After"))
		}
	}

	t.Run("previews", func(t *testing.T) {
		e := newEnv(t, withLimits)
		for i := range 10 {
			if rec := e.preview(basic); rec.Code != 200 {
				t.Fatalf("preview %d: %d %s", i+1, rec.Code, rec.Body)
			}
		}
		over(t, e.preview(basic))
		// the other user has their own bucket; imports and runs have theirs
		rec := e.do("GET", "/api/import/runs"+wsQuery(e.ows), "", nil, "", e.otherTok)
		wantBody(t, rec, 200, `{"runs":[]}`)
		if rec := e.runs(); rec.Code != 200 {
			t.Fatalf("runs: %d", rec.Code)
		}
	})

	t.Run("imports and undos share three", func(t *testing.T) {
		e := newEnv(t, withLimits)
		ran := jsonBody[run.Run](t, e.importFile(basic), 200)
		wantError(t, e.importFile(basic), 422, "nothing_new") // spends a token too
		jsonBody[run.UndoResult](t, e.undo(ran.ID.String()), 200)
		rec := e.importFile(basic)
		if rec.Code != 429 {
			t.Fatalf("4th: %d %s", rec.Code, rec.Body)
		}
		if rec.Header().Get("Retry-After") != "1200" {
			t.Fatalf("Retry-After %q", rec.Header().Get("Retry-After"))
		}
		rec = e.undo(ran.ID.String())
		wantError(t, rec, 429, "rate_limited")
	})

	t.Run("runs", func(t *testing.T) {
		e := newEnv(t, withLimits)
		for i := range 600 {
			if rec := e.runs(); rec.Code != 200 {
				t.Fatalf("runs %d: %d", i+1, rec.Code)
			}
		}
		wantError(t, e.runs(), 429, "rate_limited")
	})

	t.Run("no limit without a limiter", func(t *testing.T) {
		e := newEnv(t)
		for range 12 {
			if rec := e.preview(basic); rec.Code != 200 {
				t.Fatalf("%d %s", rec.Code, rec.Body)
			}
		}
	})
}

// fake is a Runner that answers what it is given.
type fake struct {
	sum  plan.Summary
	run  run.Run
	runs []run.Run
	res  run.UndoResult
	err  error
}

func (f *fake) Preview(context.Context, uuid.UUID, uuid.UUID, model.Source, io.Reader) (plan.Summary, error) {
	return f.sum, f.err
}

func (f *fake) Import(context.Context, uuid.UUID, uuid.UUID, model.Source, io.Reader) (run.Run, error) {
	return f.run, f.err
}

func (f *fake) PreviewFiles(context.Context, uuid.UUID, uuid.UUID, model.Source, []model.File) (plan.Summary, error) {
	return f.sum, f.err
}

func (f *fake) ImportFiles(context.Context, uuid.UUID, uuid.UUID, model.Source, []model.File) (run.Run, error) {
	return f.run, f.err
}

func (f *fake) Runs(context.Context, uuid.UUID) ([]run.Run, error) { return f.runs, f.err }

func (f *fake) Undo(context.Context, uuid.UUID, uuid.UUID, uuid.UUID) (run.UndoResult, error) {
	return f.res, f.err
}

// TestImportErrors: how each runner error is answered, and what the log keeps.
func TestImportErrors(t *testing.T) {
	t.Parallel()
	boom := errors.New("secret file content boom")
	basic := fixture(t, "basic.csv")
	cases := []struct {
		name               string
		err                error
		preview, imp, undo string // "status code"
		logged             bool
	}{
		{name: "other", err: boom, imp: "500 import_failed", preview: "500 import_failed", undo: "500 undo_failed", logged: true},
		{name: "running", err: run.ErrRunning, imp: "409 import_running", preview: "409 import_running", undo: "409 import_running"},
		{name: "not found", err: run.ErrNotFound, imp: "500 import_failed", preview: "500 import_failed", undo: "404 not_found", logged: true},
		{name: "already undone", err: run.ErrAlreadyUndone, imp: "500 import_failed", preview: "500 import_failed", undo: "409 already_undone", logged: true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e := newEnv(t, func(s *setup) { s.runner = &fake{err: c.err} })
			check := func(rec *httptest.ResponseRecorder, want string) {
				t.Helper()
				var status int
				var code string
				if _, err := fmt.Sscanf(want, "%d %s", &status, &code); err != nil {
					t.Fatal(err)
				}
				wantError(t, rec, status, code)
			}
			check(e.importFile(basic), c.imp)
			check(e.preview(basic), c.preview)
			check(e.undo(uuid.NewString()), c.undo)
			log := e.logs.String()
			if c.logged != strings.Contains(log, "workspace="+e.ws.String()) {
				t.Fatalf("log %q", log)
			}
			if strings.Contains(log, "backup.csv") || strings.Contains(log, "Buy milk") {
				t.Fatalf("the log holds the file: %q", log)
			}
		})
	}

	t.Run("the runs list failing", func(t *testing.T) {
		e := newEnv(t, func(s *setup) { s.runner = &fake{err: boom} })
		wantError(t, e.runs(), 500, "runs_failed")
		if !strings.Contains(e.logs.String(), "workspace="+e.ws.String()) || !strings.Contains(e.logs.String(), "boom") {
			t.Fatalf("log %q", e.logs.String())
		}
	})

	t.Run("a preview that has nothing new and the import's apply failing", func(t *testing.T) {
		e := newEnv(t, func(s *setup) { s.runner = &fake{err: run.ErrNothingNew, sum: plan.Summary{AlreadyImported: 7}} })
		wantBody(t, e.preview(basic), 422, `{"error":"nothing_new","already_imported":7}`)
		wantError(t, e.importFile(basic), 422, "nothing_new")
	})

	t.Run("the membership lookup failing", func(t *testing.T) {
		e := newEnv(t, func(s *setup) { s.members = failingMembers{boom} })
		wantError(t, e.preview(basic), 500, "import_failed")
		wantError(t, e.runs(), 500, "runs_failed")
		wantError(t, e.undo(uuid.NewString()), 500, "undo_failed")
		if !strings.Contains(e.logs.String(), "boom") {
			t.Fatalf("log %q", e.logs.String())
		}
	})

	t.Run("a cancelled request logs nothing", func(t *testing.T) {
		e := newEnv(t, func(s *setup) { s.runner = &fake{err: boom} })
		ctx, cancel := context.WithCancel(e.ctx)
		cancel()
		body, ctype := form(t, part{"file", basic})
		req := httptest.NewRequestWithContext(ctx, "POST", "/api/import/ticktick"+wsQuery(e.ws), bytes.NewReader(body))
		req.Header.Set("Content-Type", ctype)
		req.Header.Set("Origin", origin)
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: e.tok})
		rec := httptest.NewRecorder()
		e.h.ServeHTTP(rec, req)
		if e.logs.String() != "" {
			t.Fatalf("log %q", e.logs.String())
		}
	})
}

// failingDB fails every statement, as a database that went away under the write gate's entitlement read.
type failingDB struct{ err error }

func (f failingDB) Exec(context.Context, string, ...any) (pgconn.CommandTag, error) {
	return pgconn.CommandTag{}, f.err
}

func (f failingDB) Query(context.Context, string, ...any) (pgx.Rows, error) { return nil, f.err }

func (f failingDB) QueryRow(context.Context, string, ...any) pgx.Row { return failingRow(f) }

type failingRow struct{ err error }

func (r failingRow) Scan(...any) error { return r.err }

// The write gate reads the entitlement before an import or an undo; a failing read answers 500 with the route's
// code, logs it and writes nothing.
func TestImportEntitlementReadFailing(t *testing.T) {
	t.Parallel()
	e := newEnv(t, func(s *setup) { s.db = failingDB{errors.New("entitlement boom")} })
	tasks := e.count("task")
	wantError(t, e.importFile(fixture(t, "basic.csv")), 500, "import_failed")
	wantError(t, e.undo(uuid.NewString()), 500, "undo_failed")
	if e.count("task") != tasks || e.count("import_run") != 0 {
		t.Fatal("a refused request wrote")
	}
	if !strings.Contains(e.logs.String(), "entitlement boom") {
		t.Fatalf("log %q", e.logs.String())
	}
}

type failingMembers struct{ err error }

func (f failingMembers) IsMember(context.Context, uuid.UUID, uuid.UUID) (bool, error) {
	return false, f.err
}

// TestRegisterDefaultsTheLog: without a Log the routes still answer a failure.
func TestRegisterDefaultsTheLog(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	mux := http.NewServeMux()
	importapi.Register(mux, importapi.Deps{Runner: &fake{err: errors.New("boom")}, Engine: e.eng, PublicOrigin: origin})
	h := session.Middleware(e.sessions, false)(mux)
	req := httptest.NewRequestWithContext(e.ctx, "GET", "/api/import/runs"+wsQuery(e.ws), nil)
	req.AddCookie(&http.Cookie{Name: session.CookieName, Value: e.tok})
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	wantError(t, rec, 500, "runs_failed")
}

// setAccessUntil writes the signed-in workspace's entitlement row as the billing block would: a trial ending at until,
// or (nil) a lifetime.
func (e *env) setAccessUntil(until *time.Time) {
	e.t.Helper()
	plan := "lifetime"
	if until != nil {
		plan = "trial"
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan, access_until) VALUES ($1, $2, $1, $3, $4)
		ON CONFLICT (id) DO UPDATE SET plan = EXCLUDED.plan, access_until = EXCLUDED.access_until`, e.user, e.ws, plan, until); err != nil {
		e.t.Fatal(err)
	}
}

// Without access (billing spec §5.3) an import and its undo answer 402 payment_required and change nothing; the
// preview and the list of runs, reads, stay open. Access returns with the payment.
func TestImportNoAccess402(t *testing.T) {
	t.Parallel()
	basic := fixture(t, "basic.csv")
	e := newEnv(t)
	ended := t0 // access ends at access_until itself
	e.setAccessUntil(&ended)
	tasks := e.count("task")
	if sum := jsonBody[plan.Summary](t, e.preview(basic), 200); sum.Rows == 0 {
		t.Fatalf("preview summary %+v", sum)
	}
	wantError(t, e.importFile(basic), 402, "payment_required")
	if e.count("task") != tasks || e.count("import_run") != 0 {
		t.Fatal("a refused import wrote")
	}

	e.setAccessUntil(nil)
	ran := jsonBody[run.Run](t, e.importFile(basic), 200)
	tasks = e.count("task")
	e.setAccessUntil(&ended)
	wantError(t, e.undo(ran.ID.String()), 402, "payment_required")
	if e.count("task") != tasks {
		t.Fatal("a refused undo deleted")
	}
	if list := jsonBody[struct{ Runs []run.Run }](t, e.runs(), 200); len(list.Runs) != 1 || list.Runs[0].UndoneAt != nil {
		t.Fatalf("runs %+v", list.Runs)
	}

	e.setAccessUntil(nil)
	jsonBody[run.UndoResult](t, e.undo(ran.ID.String()), 200)
}

// setChill writes the workspace's entitlement at the Chill level: access without an end, the full version over (ADR 0110).
func (e *env) setChill(fullUntil time.Time) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan, full_until) VALUES ($1, $2, $1, 'chill', $3)
		ON CONFLICT (id) DO UPDATE SET plan = 'chill', access_until = NULL, full_until = EXCLUDED.full_until`, e.user, e.ws, fullUntil); err != nil {
		e.t.Fatal(err)
	}
}

// At the Chill level an import answers 402 full_version and changes nothing, from every source; the preview stays open,
// and what was imported before can still be undone. While the full version runs, Chill imports.
func TestImportChill402(t *testing.T) {
	t.Parallel()
	basic := fixture(t, "basic.csv")
	e := newEnv(t)
	e.setChill(t0)
	jsonBody[plan.Summary](t, e.preview(basic), 200)
	e.setChill(t0.Add(time.Hour))
	ran := jsonBody[run.Run](t, e.importFile(basic), 200)
	e.setChill(t0) // the full version ends at full_until itself
	tasks := e.count("task")
	wantError(t, e.importFile(basic), 402, "full_version")
	wantError(t, e.todoist(""), 402, "full_version")
	if e.count("task") != tasks || e.count("import_run") != 1 {
		t.Fatal("a refused import wrote")
	}
	jsonBody[run.UndoResult](t, e.undo(ran.ID.String()), 200)
}

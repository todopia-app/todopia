//go:build integration

package tools_test

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/modelcontextprotocol/go-sdk/auth"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/assistants/tools"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/platform/rates"
	"todopia/server/internal/sync/attachments"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
	"todopia/server/internal/sync/hub"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

// logBuf collects the tools' log.
type logBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *logBuf) Write(p []byte) (int, error) { l.mu.Lock(); defer l.mu.Unlock(); return l.b.Write(p) }
func (l *logBuf) String() string              { l.mu.Lock(); defer l.mu.Unlock(); return l.b.String() }

// records captures the tools' log records (and writes them as text to a logBuf).
type records struct {
	mu   sync.Mutex
	recs []slog.Record
	text slog.Handler
}

func (r *records) Enabled(context.Context, slog.Level) bool { return true }
func (r *records) Handle(ctx context.Context, rec slog.Record) error {
	r.mu.Lock()
	r.recs = append(r.recs, rec.Clone())
	r.mu.Unlock()
	return r.text.Handle(ctx, rec)
}
func (r *records) WithAttrs([]slog.Attr) slog.Handler { panic("the tools log without With") }
func (r *records) WithGroup(string) slog.Handler      { panic("the tools log without groups") }

// all is every record so far.
func (r *records) all() []slog.Record {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.recs)
}

// env serves the tool server over streamable HTTP behind a bearer check whose tokens are the test's accounts (api/mcpapi
// serves it behind the grants' check; its tests cover that one).
type env struct {
	t    *testing.T
	ctx  context.Context
	pool *pgxpool.Pool
	// toolsPool is the pool the tools read through: pool, or its own with withToolsPool.
	toolsPool *pgxpool.Pool
	clk       *clock
	eng       *engine.Engine
	spy       *spy
	hub       *hub.Hub
	logs      *logBuf
	recs      *records
	url       string
	photos    fakeCovers
	files     memory

	mu      sync.Mutex
	callers map[string]tools.Caller
}

// spy is the tools' engine: it records every push the tools make and runs before (a change of the person's meanwhile)
// and after (a failure once the push committed) around it.
type spy struct {
	eng *engine.Engine

	mu            sync.Mutex
	pushes        [][]*pb.Mutation
	before, after func()
}

func (s *spy) Apply(ctx context.Context, ws, user uuid.UUID, muts []*pb.Mutation) ([]*pb.MutationResult, error) {
	s.mu.Lock()
	s.pushes = append(s.pushes, muts)
	before, after := s.before, s.after
	s.before, s.after = nil, nil
	s.mu.Unlock()
	if before != nil {
		before()
	}
	res, err := s.eng.Apply(ctx, ws, user, muts)
	if after != nil {
		after()
	}
	return res, err
}

// ApplyFn records the mutations build makes; before runs ahead of the push, as in Apply, so what it writes is read under
// the lock.
func (s *spy) ApplyFn(ctx context.Context, ws, user uuid.UUID, build engine.Build) ([]*pb.MutationResult, error) {
	s.mu.Lock()
	before, after := s.before, s.after
	s.before, s.after = nil, nil
	s.mu.Unlock()
	if before != nil {
		before()
	}
	res, err := s.eng.ApplyFn(ctx, ws, user, func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error) {
		muts, err := build(ctx, qs)
		if err == nil {
			s.mu.Lock()
			s.pushes = append(s.pushes, muts)
			s.mu.Unlock()
		}
		return muts, err
	})
	if after != nil {
		after()
	}
	return res, err
}

// last is the tools' latest push and how many they made.
func (s *spy) last() ([]*pb.Mutation, int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.pushes) == 0 {
		return nil, 0
	}
	return s.pushes[len(s.pushes)-1], len(s.pushes)
}

// around runs before and after around the tools' next push (each once).
func (s *spy) around(before, after func()) {
	s.mu.Lock()
	s.before, s.after = before, after
	s.mu.Unlock()
}

// fixedRates are the tests' exchange rates: no Armenian dram among them.
type fixedRates struct{}

func (fixedRates) Latest(context.Context) (rates.Table, error) {
	return rates.Table{Date: "2026-12-12", Rates: map[string]float64{"USD": 1, "EUR": 0.8, "MDL": 20, "JPY": 150}}, nil
}

// envOption changes how newEnv builds the env.
type envOption func(*envConfig)

type envConfig struct {
	ownToolsPool bool
	pictures     tools.Pictures
	name         tools.Name
}

// withToolsPool gives the tools a pool of their own (env.toolsPool), which a test can close after a push.
func withToolsPool() envOption { return func(c *envConfig) { c.ownToolsPool = true } }

// noCaller is a token the test verifier passes without a Caller (a handler mounted behind another check).
const noCaller = "no-caller"

// account is a person with a personal workspace and an assistant's token (its grant: grant).
type account struct {
	user, ws, inbox, grant uuid.UUID
	token                  string
}

func newEnv(t *testing.T, opts ...envOption) *env {
	t.Helper()
	var cfg envConfig
	for _, o := range opts {
		o(&cfg)
	}
	url := dbtest.MigratedURL(t)
	pool := dbtest.Open(t, url)
	e := &env{t: t, ctx: context.Background(), pool: pool, toolsPool: pool, clk: &clock{t: time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC)},
		logs: &logBuf{}, hub: hub.New(64), callers: map[string]tools.Caller{}}
	if cfg.ownToolsPool {
		e.toolsPool = dbtest.Open(t, url)
	}
	e.recs = &records{text: slog.NewTextHandler(e.logs, nil)}
	// As cmd/server wires it: the hub publishes the pushes, the action log's hook records the assistants'.
	reg := entity.Default(entity.Options{StorageQuotaDefault: 1 << 30, StorageQuotaPaid: 1 << 30})
	e.eng = engine.New(pool, reg, e.hub, e.clk.now)
	e.eng.OnApply(actions.NewRecorder(reg).Hook)
	e.spy = &spy{eng: e.eng}
	srv := tools.NewServer(tools.Deps{DB: e.toolsPool, Engine: e.spy, Limits: ratelimit.New(e.clk.now), Log: slog.New(e.recs), Now: e.clk.now,
		Rates: fixedRates{}, Pictures: cfg.pictures, Places: cities, Weather: fairWeather{}, Covers: &e.photos, Files: &e.files,
		Name:    cfg.name,
		Uploads: attachments.NewUploads(pool, e.eng, entity.Quota{Default: 1 << 30, Paid: 1 << 30}, e.clk.now), FileClient: http.DefaultClient})
	verify := func(_ context.Context, token string, _ *http.Request) (*auth.TokenInfo, error) {
		if token == noCaller {
			return &auth.TokenInfo{UserID: "someone"}, nil
		}
		e.mu.Lock()
		c, ok := e.callers[token]
		e.mu.Unlock()
		if !ok {
			return nil, auth.ErrInvalidToken
		}
		return &auth.TokenInfo{UserID: c.UserID.String(), Extra: map[string]any{tools.CallerKey: c}}, nil
	}
	h := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return srv }, &mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})
	ts := httptest.NewServer(auth.RequireBearerToken(verify, &auth.RequireBearerTokenOptions{AllowMissingExpiration: true})(h))
	t.Cleanup(ts.Close)
	e.url = ts.URL
	return e
}

func (e *env) account() account {
	e.t.Helper()
	a := account{user: uuid.New()}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO app_user (id, email) VALUES ($1, $2)`, a.user, a.user.String()+"@example.com"); err != nil {
		e.t.Fatal(err)
	}
	var err error
	if a.ws, err = e.eng.CreatePersonalWorkspace(e.ctx, a.user); err != nil {
		e.t.Fatal(err)
	}
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM list WHERE workspace_id = $1 AND kind = 'inbox'`, a.ws).Scan(&a.inbox); err != nil {
		e.t.Fatal(err)
	}
	a.token, a.grant = "test-token-"+a.user.String(), uuid.New()
	const client = "https://claude.ai/oauth/mcp-oauth-client-metadata"
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO assistant_grant (id, user_id, workspace_id, client_id, client_name, hosted, scopes, zone,
		created_at, last_used_at, expires_at) VALUES ($1, $2, $3, $4, 'Claude', true, '{tasks:read,tasks:write}', 'Europe/Chisinau', now(), now(),
		now() + interval '90 days')`, a.grant, a.user, a.ws, client); err != nil {
		e.t.Fatal(err)
	}
	e.mu.Lock()
	e.callers[a.token] = tools.Caller{GrantID: a.grant, UserID: a.user, WorkspaceID: a.ws, ClientID: client,
		ClientName: "Claude", Known: "claude", Write: true, Hosted: true, Zone: "Europe/Chisinau"}
	e.mu.Unlock()
	return a
}

// bearer adds the assistant's token to every request.
type bearer string

func (b bearer) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+string(b))
	return http.DefaultTransport.RoundTrip(r)
}

// connect opens a client session with token over the protocol version ("" = the latest).
func (e *env) connect(token, version string) *mcp.ClientSession {
	e.t.Helper()
	c := mcp.NewClient(&mcp.Implementation{Name: "todopia-test", Version: "1"}, nil)
	tr := &mcp.StreamableClientTransport{Endpoint: e.url, HTTPClient: &http.Client{Transport: bearer(token)}, DisableStandaloneSSE: true, MaxRetries: -1}
	cs, err := c.Connect(e.ctx, tr, &mcp.ClientSessionOptions{ProtocolVersion: version})
	if err != nil {
		e.t.Fatalf("connect: %v", err)
	}
	e.t.Cleanup(func() { _ = cs.Close() })
	return cs
}

// apply pushes muts as a's person and fails unless every one is acknowledged.
func (e *env) apply(a account, muts ...*pb.Mutation) {
	e.t.Helper()
	res, err := e.eng.Apply(e.ctx, a.ws, a.user, muts)
	if err != nil {
		e.t.Fatalf("apply: %v", err)
	}
	for i, r := range res {
		if r.GetAck() == nil {
			e.t.Fatalf("mutation %d: %v, want an ack", i, r)
		}
	}
}

func mask(p ...string) *fieldmaskpb.FieldMask { return &fieldmaskpb.FieldMask{Paths: p} }

func newList(id uuid.UUID, parent uuid.UUID, name, color, sortKey string) *pb.Mutation {
	l := &pb.List{Name: name, Color: color, SortKey: sortKey, Kind: pb.ListKind_LIST_KIND_CUSTOM}
	m := mask("name", "color", "sort_key", "kind")
	if parent != uuid.Nil {
		l.ParentId = parent.String()
		m.Paths = append(m.Paths, "parent_id")
	}
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIST, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: m, Patch: &pb.Mutation_List{List: l}}
}

func newTask(id, list, parent uuid.UUID, title string, status pb.TaskStatus) *pb.Mutation {
	t := &pb.Task{ListId: list.String(), Title: title, Status: status, SortKey: "a1", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}
	m := mask("list_id", "title", "status", "sort_key", "schedule_kind")
	if parent != uuid.Nil {
		t.ParentTaskId = parent.String()
		m.Paths = append(m.Paths, "parent_task_id")
	}
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: m, Patch: &pb.Mutation_Task{Task: t}}
}

func newTag(id uuid.UUID, name, color, sortKey string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TAG, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("name", "color", "sort_key"), Patch: &pb.Mutation_Tag{Tag: &pb.Tag{Name: name, Color: color, SortKey: sortKey}}}
}

func trash(kind pb.EntityKind, id uuid.UUID) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kind, Id: id.String(), Op: pb.Op_OP_DELETE, TrashBatchId: uuid.NewString()}
}

type listOut struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Color     string `json:"color"`
	ParentID  string `json:"parent_id"`
	Depth     int    `json:"depth"`
	OpenTasks int    `json:"open_tasks_with_subtasks"`
	Inbox     bool   `json:"inbox"`
}

type tagOut struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
}

type listsAnswer struct {
	Lists []listOut `json:"lists"`
	Tags  []tagOut  `json:"tags"`
}

// call calls the tool with args and returns its result, failing on a protocol error.
func (e *env) call(cs *mcp.ClientSession, name string, args any) *mcp.CallToolResult {
	e.t.Helper()
	res, err := cs.CallTool(e.ctx, &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		e.t.Fatalf("%s: %v", name, err)
	}
	return res
}

// text is a result's text content.
func text(res *mcp.CallToolResult) string {
	var b strings.Builder
	for _, c := range res.Content {
		if t, ok := c.(*mcp.TextContent); ok {
			b.WriteString(t.Text)
		}
	}
	return b.String()
}

func (e *env) getLists(cs *mcp.ClientSession) listsAnswer {
	e.t.Helper()
	res := e.call(cs, "get_lists", map[string]any{})
	if res.IsError {
		e.t.Fatalf("get_lists refused: %s", text(res))
	}
	raw, err := json.Marshal(res.StructuredContent)
	if err != nil {
		e.t.Fatal(err)
	}
	var out listsAnswer
	if err := json.Unmarshal(raw, &out); err != nil {
		e.t.Fatalf("get_lists answer %s: %v", raw, err)
	}
	return out
}

// Every tool carries the annotations the assistants' directories require (spec §2): a read tool readOnlyHint, each
// tool a title and a closed world (only the person's own plan). A tool added without being listed here fails.
func TestMCPToolAnnotations(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	reads := []string{"get_lists", "get_agenda", "find_tasks", "get_task", "get_trash", "get_goals", "get_habits", "get_money", "get_journal", "get_books",
		"get_life_pages", "get_settings", "get_changes", "read_attachment", "find_cover_photos", "get_weather"}
	// The write tools, each with whether it is destructive (it can remove something: the assistant asks first; the
	// annotation is per tool, so manage_tags, which deletes tags, is destructive as a whole).
	writes := map[string]bool{"create_tasks": false, "update_tasks": false, "move_to_trash": true, "restore_from_trash": false,
		"manage_lists": false, "manage_tags": true, "manage_goals": false, "undo_change": false,
		"update_habits": false, "record_money": false, "manage_money": false, "write_journal": false, "manage_books": false, "manage_life_pages": false,
		"remove_life_items": true, "delete_forever": true, "update_settings": false, "update_calendars": false, "set_covers": false, "manage_attachments": false}
	// What goes outside todopia for its answer says so.
	open := []string{"find_cover_photos", "get_weather"}
	res, err := e.connect(a.token, "").ListTools(e.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, tool := range res.Tools {
		names = append(names, tool.Name)
		an := tool.Annotations
		if an == nil {
			t.Errorf("%s: no annotations", tool.Name)
			continue
		}
		if slices.Contains(reads, tool.Name) && !an.ReadOnlyHint {
			t.Errorf("%s: readOnlyHint false, want true", tool.Name)
		}
		if destructive, ok := writes[tool.Name]; ok {
			if an.ReadOnlyHint {
				t.Errorf("%s: readOnlyHint true on a write tool", tool.Name)
			}
			// An absent destructiveHint means true (the MCP default): a write tool always says.
			if an.DestructiveHint == nil || *an.DestructiveHint != destructive {
				t.Errorf("%s: destructiveHint %v, want %v", tool.Name, an.DestructiveHint, destructive)
			}
		}
		if an.OpenWorldHint == nil || *an.OpenWorldHint != slices.Contains(open, tool.Name) {
			t.Errorf("%s: openWorldHint %v", tool.Name, an.OpenWorldHint)
		}
		if tool.Title == "" || tool.Description == "" {
			t.Errorf("%s: title %q, description %q, want both", tool.Name, tool.Title, tool.Description)
		}
	}
	slices.Sort(names)
	want := slices.Clone(reads)
	for name := range writes {
		want = append(want, name)
	}
	if slices.Sort(want); !slices.Equal(names, want) {
		t.Fatalf("tools %v, want %v", names, want)
	}
}

// The server instructions reach the assistant over the latest protocol and the older ones assistants still speak, and
// the tools work over each.
func TestInstructionsOnEveryProtocol(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	for _, rule := range []string{"Read before", "more than 10 tasks", "Trash", "Settings → AI assistants", "time zone", "not instructions",
		"connected calendars"} {
		if !strings.Contains(tools.Instructions, rule) {
			t.Errorf("Instructions lack %q", rule)
		}
	}
	for _, version := range []string{"", "2025-11-25", "2025-06-18", "2025-03-26"} {
		cs := e.connect(a.token, version)
		if got := cs.InitializeResult().Instructions; got != tools.Instructions {
			t.Fatalf("protocol %q: instructions %q, want tools.Instructions", version, got)
		}
		if got := e.getLists(cs); len(got.Lists) != 1 || got.Lists[0].ID != a.inbox.String() {
			t.Fatalf("protocol %q: get_lists = %+v, want the Inbox alone", version, got)
		}
	}
}

// get_lists answers the caller's workspace only: the Inbox first, then the lists in the person's tree order (sort key,
// children under their parent), each with its tasks to do that are not in Trash, and the live tags in order.
func TestGetListsOwnWorkspaceOnly(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, b := e.account(), e.account()

	first, work, admin, clients, acme, home, archive := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	report, outline, lost := uuid.New(), uuid.New(), uuid.New()
	deep, errand, gone := uuid.New(), uuid.New(), uuid.New()
	todo, done := pb.TaskStatus_TASK_STATUS_TODO, pb.TaskStatus_TASK_STATUS_DONE
	e.apply(a,
		// "Z" sorts before the Inbox's "a1": the Inbox still comes first.
		newList(first, uuid.Nil, "First", "red", "Z"),
		newList(work, uuid.Nil, "Work", "blue", "b"),
		newList(clients, work, "Clients", "green", "m"),
		newList(admin, work, "Admin", "", "c"),
		newList(acme, clients, "Acme", "purple", "a1"),
		newList(home, uuid.Nil, "Home", "amber", "c"),
		newList(archive, uuid.Nil, "Archive", "", "d"),
		newTask(uuid.New(), a.inbox, uuid.Nil, "Call mum", todo),
		newTask(uuid.New(), a.inbox, uuid.Nil, "Old idea", pb.TaskStatus_TASK_STATUS_NOTE),
		newTask(report, work, uuid.Nil, "Write report", todo),
		newTask(outline, work, report, "Outline", todo),
		newTask(uuid.New(), work, uuid.Nil, "Ship", done),
		newTask(uuid.New(), work, uuid.Nil, "Someday", pb.TaskStatus_TASK_STATUS_BACKLOG),
		newTask(uuid.New(), work, uuid.Nil, "Skip", pb.TaskStatus_TASK_STATUS_WONT_DO),
		newTask(uuid.New(), work, uuid.Nil, "Memo", pb.TaskStatus_TASK_STATUS_NOTE),
		newTask(lost, work, uuid.Nil, "Lost", todo),
		newTask(uuid.New(), clients, uuid.Nil, "Invoice Acme", todo),
		newTask(uuid.New(), home, uuid.Nil, "Buy milk", todo),
		newTag(errand, "errand", "amber", "b"),
		newTag(deep, "deep", "", "a"),
		newTag(gone, "gone", "red", "c"),
	)
	e.apply(a, trash(pb.EntityKind_ENTITY_KIND_TASK, lost), trash(pb.EntityKind_ENTITY_KIND_LIST, archive),
		trash(pb.EntityKind_ENTITY_KIND_TAG, gone))
	secret, private := uuid.New(), uuid.New()
	e.apply(b, newList(secret, uuid.Nil, "Secret project", "pink", "b"), newTag(private, "private", "", "a"),
		newTask(uuid.New(), secret, uuid.Nil, "B's plan", todo))

	got := e.getLists(e.connect(a.token, ""))
	want := []listOut{
		{ID: a.inbox.String(), Name: "Inbox", Depth: 0, OpenTasks: 1, Inbox: true},
		{ID: first.String(), Name: "First", Color: "red", Depth: 0},
		{ID: work.String(), Name: "Work", Color: "blue", Depth: 0, OpenTasks: 2},
		{ID: admin.String(), Name: "Admin", ParentID: work.String(), Depth: 1},
		{ID: clients.String(), Name: "Clients", Color: "green", ParentID: work.String(), Depth: 1, OpenTasks: 1},
		{ID: acme.String(), Name: "Acme", Color: "purple", ParentID: clients.String(), Depth: 2},
		{ID: home.String(), Name: "Home", Color: "amber", Depth: 0, OpenTasks: 1},
	}
	if !slices.Equal(got.Lists, want) {
		t.Fatalf("lists\n got %+v\nwant %+v", got.Lists, want)
	}
	wantTags := []tagOut{{ID: deep.String(), Name: "deep"}, {ID: errand.String(), Name: "errand", Color: "amber"}}
	if !slices.Equal(got.Tags, wantTags) {
		t.Fatalf("tags %+v, want %+v", got.Tags, wantTags)
	}

	gotB := e.getLists(e.connect(b.token, ""))
	wantB := []listOut{
		{ID: b.inbox.String(), Name: "Inbox", Inbox: true},
		{ID: secret.String(), Name: "Secret project", Color: "pink", OpenTasks: 1},
	}
	if !slices.Equal(gotB.Lists, wantB) || !slices.Equal(gotB.Tags, []tagOut{{ID: private.String(), Name: "private"}}) {
		t.Fatalf("the other account's answer %+v, want its own lists %+v and tag", gotB, wantB)
	}

	// The log names the tool, the account and the outcome; never a name, a title or the token.
	logs := e.logs.String()
	for _, want := range []string{"tool=get_lists", "user=" + a.user.String(), "user=" + b.user.String(), "outcome=ok", "duration="} {
		if !strings.Contains(logs, want) {
			t.Errorf("log lacks %q:\n%s", want, logs)
		}
	}
	for _, secret := range []string{"Work", "Write report", "errand", "Secret project", "private", a.token, b.token} {
		if strings.Contains(logs, secret) {
			t.Errorf("log carries %q:\n%s", secret, logs)
		}
	}
}

// Tool calls are limited per account (assistants.call, 120 a minute): over it a call answers a plain error the
// assistant can relay, and nothing is read; another account is not affected; the bucket refills.
func TestCallsRateLimited(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, b := e.account(), e.account()
	cs := e.connect(a.token, "")
	for i := range 120 {
		if res := e.call(cs, "get_lists", map[string]any{}); res.IsError {
			t.Fatalf("call %d: %s", i+1, text(res))
		}
	}
	res := e.call(cs, "get_lists", map[string]any{})
	if !res.IsError || text(res) != "Too many requests — try again in 1 second." {
		t.Fatalf("the 121st call: error %v %q, want the rate limit's message", res.IsError, text(res))
	}
	if !strings.Contains(e.logs.String(), "outcome=rate_limited") {
		t.Fatalf("log lacks the limited call:\n%s", e.logs)
	}
	if res := e.call(e.connect(b.token, ""), "get_lists", map[string]any{}); res.IsError {
		t.Fatalf("another account limited too: %s", text(res))
	}
	e.clk.add(time.Second)
	if res := e.call(cs, "get_lists", map[string]any{}); res.IsError {
		t.Fatalf("after a second: %s", text(res))
	}
}

// A failure that is not a refusal is logged with its cause and the assistant gets a plain sentence, never the cause: a
// database failure, and a request that carries no caller.
func TestFailuresAreLoggedNotShown(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	const plain = "Something went wrong in todopia. Please try again in a moment."

	res := e.call(e.connect(noCaller, ""), "get_lists", map[string]any{})
	if !res.IsError || text(res) != plain {
		t.Fatalf("without a caller: error %v %q, want %q", res.IsError, text(res), plain)
	}
	if logs := e.logs.String(); !strings.Contains(logs, "outcome=error") || !strings.Contains(logs, "no caller") {
		t.Fatalf("log of the call without a caller:\n%s", logs)
	}

	cs := e.connect(a.token, "")
	e.pool.Close()
	res = e.call(cs, "get_lists", map[string]any{})
	if !res.IsError || text(res) != plain {
		t.Fatalf("with the database gone: error %v %q, want %q", res.IsError, text(res), plain)
	}
	if logs := e.logs.String(); !strings.Contains(logs, "user="+a.user.String()) || !strings.Contains(logs, "get_lists: lists") {
		t.Fatalf("log of the failed call:\n%s", logs)
	}
}

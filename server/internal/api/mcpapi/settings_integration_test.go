//go:build integration

package mcpapi_test

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/api/mcpapi"
	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/growth/funnel"
	"todopia/server/internal/identity/session"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

// send sends a request with the session cookie tok ("" = none) and the Origin org ("" = none).
func (e *env) send(method, path, org, tok string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, method, path, nil)
	if org != "" {
		req.Header.Set("Origin", org)
	}
	if tok != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: tok})
	}
	return e.serve(req, "")
}

// otherUser is a second account with a session.
func (e *env) otherUser() (user uuid.UUID, tok string) {
	e.t.Helper()
	user = uuid.New()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO app_user (id, email) VALUES ($1, $2)`, user, user.String()+"@example.test"); err != nil {
		e.t.Fatal(err)
	}
	tok, err := session.NewStore(e.pool, e.clk.now).Create(e.ctx, user)
	if err != nil {
		e.t.Fatal(err)
	}
	return user, tok
}

type grantRow struct {
	ID, Name, Known string
	Native, Write   bool
	CreatedAt       time.Time
	LastUsedAt      time.Time
}

func (e *env) grantsOf(tok string) []grantRow {
	e.t.Helper()
	rec := e.get("/api/assistants/grants", tok)
	if rec.Code != http.StatusOK {
		e.t.Fatalf("GET grants = %d %s", rec.Code, rec.Body)
	}
	noStore(e.t, rec)
	var out []grantRow
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		e.t.Fatal(err)
	}
	return out
}

// exchange connects client at redirect, with write, and returns the token endpoint's answer.
func (e *env) exchange(client, redirect string, write bool) tokenAnswer {
	e.t.Helper()
	code, verifier := e.connect(client, redirect, map[string]any{"allow": true, "write": write})
	return tokensOf(e.t, e.form("/oauth/token", exchangeForm(code, verifier, client, redirect), ""))
}

// registerDCR registers a client and returns its id.
func (e *env) registerDCR(name, redirect string) string {
	e.t.Helper()
	rec := e.register(`{"client_name":"`+name+`","redirect_uris":["`+redirect+`"]}`, "")
	var reg struct {
		ClientID string `json:"client_id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &reg); err != nil || rec.Code != http.StatusCreated {
		e.t.Fatalf("register = %d %s", rec.Code, rec.Body)
	}
	return reg.ClientID
}

func TestGrantsListNamesAndNative(t *testing.T) {
	e := newEnv(t)
	if got := e.grantsOf(e.tok); got == nil || len(got) != 0 {
		t.Fatalf("no grants = %v, want []", got)
	}
	e.exchange(claudeID, claudeRedirect, true)
	e.clk.add(time.Minute)
	editor := e.registerDCR("Some Editor", "someeditor://oauth/callback")
	e.exchange(editor, "someeditor://oauth/callback", false)
	e.clk.add(time.Minute)
	local := e.registerDCR("Claude Code", "http://127.0.0.1/callback")
	e.exchange(local, "http://127.0.0.1/callback", true)
	// A self-declared name on a hosted redirect is never a known assistant.
	fake := e.registerDCR("Claude", "https://evil.example/cb")
	e.exchange(fake, "https://evil.example/cb", true)

	got := e.grantsOf(e.tok)
	if len(got) != 4 {
		t.Fatalf("grants = %+v, want 4", got)
	}
	by := map[string]grantRow{}
	for _, g := range got {
		if _, err := uuid.Parse(g.ID); err != nil {
			t.Fatalf("id %q: %v", g.ID, err)
		}
		by[g.Name] = g
	}
	if c := by["Claude"]; c.Native || !c.Write {
		t.Fatalf("grants by name %+v", by)
	}
	// The hosted Claude (known) and the impostor share a stored name: exactly one is known.
	var known int
	for _, g := range got {
		if g.Known == "claude" {
			known++
			if g.Native {
				t.Fatalf("hosted Claude is native: %+v", g)
			}
		}
	}
	if known != 1 {
		t.Fatalf("known claude rows = %d, want 1 (%+v)", known, got)
	}
	if c := by["Claude Code"]; c.Known != "claude-code" || !c.Native || !c.Write {
		t.Fatalf("Claude Code = %+v", c)
	}
	if c := by["Some Editor"]; c.Known != "" || !c.Native || c.Write {
		t.Fatalf("Some Editor = %+v, want native, read-only, not known", c)
	}
	if got[0].CreatedAt.Before(got[len(got)-1].CreatedAt) {
		t.Fatalf("grants are not newest first: %+v", got)
	}
	// Another account sees none.
	_, other := e.otherUser()
	if g := e.grantsOf(other); len(g) != 0 {
		t.Fatalf("another account's grants = %+v", g)
	}
}

func TestSettingsNeedSession(t *testing.T) {
	e := newEnv(t)
	id := uuid.NewString()
	for _, c := range []struct{ method, path string }{
		{"GET", "/api/assistants/grants"}, {"DELETE", "/api/assistants/grants/" + id},
		{"GET", "/api/assistants/actions"}, {"POST", "/api/assistants/actions/" + id + "/undo"},
	} {
		rec := e.send(c.method, c.path, origin, "")
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("%s %s without a session = %d, want 401", c.method, c.path, rec.Code)
		}
		noStore(t, rec)
	}
	// A write needs the app's Origin (a missing one too); a read does not.
	for _, c := range []struct{ method, path string }{
		{"DELETE", "/api/assistants/grants/" + id}, {"POST", "/api/assistants/actions/" + id + "/undo"},
	} {
		for _, org := range []string{"", "https://evil.example"} {
			rec := e.send(c.method, c.path, org, e.tok)
			if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "forbidden_origin") {
				t.Fatalf("%s %s Origin %q = %d %s, want 403 forbidden_origin", c.method, c.path, org, rec.Code, rec.Body)
			}
			noStore(t, rec)
		}
	}
}

func TestDisconnectRevokesGrant(t *testing.T) {
	e := newEnv(t)
	tok := e.exchange(claudeID, claudeRedirect, true)
	g := e.grantsOf(e.tok)
	if len(g) != 1 {
		t.Fatalf("grants = %+v", g)
	}
	if _, err := e.grants.Verify(e.ctx, tok.AccessToken); err != nil {
		t.Fatal(err)
	}
	// Another account's grant, an unknown id and a malformed one: 404, and the grant stays.
	_, other := e.otherUser()
	for _, c := range []struct{ id, tok string }{{g[0].ID, other}, {uuid.NewString(), e.tok}, {"nope", e.tok}} {
		rec := e.send("DELETE", "/api/assistants/grants/"+c.id, origin, c.tok)
		if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), "not_found") {
			t.Fatalf("DELETE %s = %d %s, want 404", c.id, rec.Code, rec.Body)
		}
		noStore(t, rec)
	}
	if len(e.grantsOf(e.tok)) != 1 {
		t.Fatal("a refused disconnect removed the grant")
	}
	rec := e.send("DELETE", "/api/assistants/grants/"+g[0].ID, origin, e.tok)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE = %d %s, want 204", rec.Code, rec.Body)
	}
	noStore(t, rec)
	if len(e.grantsOf(e.tok)) != 0 {
		t.Fatal("grant listed after Disconnect")
	}
	if _, err := e.grants.Verify(e.ctx, tok.AccessToken); err == nil {
		t.Fatal("the disconnected grant's access token still verifies")
	}
}

// record pushes a task create as the assistant's action and returns its id; the action is made at the env's clock.
func (e *env) record(client, clientName string, grantID *uuid.UUID, title string) uuid.UUID {
	return e.recordKnown(client, clientName, "claude", grantID, title)
}

// recordKnown is record by an assistant with the known key.
func (e *env) recordKnown(client, clientName, known string, grantID *uuid.UUID, title string) uuid.UUID {
	e.t.Helper()
	var inbox uuid.UUID
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM list WHERE workspace_id = $1 AND kind = 'inbox'`, e.ws).Scan(&inbox); err != nil {
		e.t.Fatal(err)
	}
	m := actions.Meta{ID: uuid.New(), ClientID: client, ClientName: clientName, Known: known, Tool: "add_tasks", Summary: "Added " + title}
	if grantID != nil {
		m.GrantID = *grantID
	}
	id := uuid.New()
	mut := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask:  &fieldmaskpb.FieldMask{Paths: []string{"list_id", "title", "sort_key", "status", "schedule_kind"}},
		Patch: &pb.Mutation_Task{Task: &pb.Task{ListId: inbox.String(), Title: title, SortKey: "a1", Status: pb.TaskStatus_TASK_STATUS_TODO, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}}}
	res, err := e.eng.Apply(actions.WithMeta(e.ctx, m), e.ws, e.user, []*pb.Mutation{mut})
	if err != nil || len(res) != 1 || res[0].GetAck() == nil {
		e.t.Fatalf("record %q: %v %v", title, res, err)
	}
	return m.ID
}

type actionsPage struct {
	Actions []struct {
		ID, Client, Known, Tool, Summary string
		Titles                           []string
		CreatedAt                        time.Time
		Undone                           bool
	}
	Next string
}

func (e *env) actionsOf(tok, cursor string) (actionsPage, *httptest.ResponseRecorder) {
	e.t.Helper()
	path := "/api/assistants/actions"
	if cursor != "" {
		path += "?cursor=" + cursor
	}
	rec := e.get(path, tok)
	noStore(e.t, rec)
	var p actionsPage
	if rec.Code == http.StatusOK {
		if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
			e.t.Fatal(err)
		}
	}
	return p, rec
}

func TestActionsPagesNewestFirstWithOpaqueCursor(t *testing.T) {
	e := newEnv(t)
	e.exchange(claudeID, claudeRedirect, true)
	var ids []uuid.UUID
	for i := range 25 {
		ids = append(ids, e.record(claudeID, "Claude", nil, "Task "+string(rune('A'+i))))
		e.clk.add(time.Minute)
	}
	p, rec := e.actionsOf(e.tok, "")
	if rec.Code != 200 || len(p.Actions) != 20 || p.Next == "" || p.Actions[0].ID != ids[24].String() || p.Actions[19].ID != ids[5].String() {
		t.Fatalf("first page = %d, %d actions, next %q", rec.Code, len(p.Actions), p.Next)
	}
	a := p.Actions[0]
	if a.Client != "Claude" || a.Known != "claude" || a.Tool != "add_tasks" || a.Summary != "Added Task Y" || !slices.Equal(a.Titles, []string{"Task Y"}) || a.Undone {
		t.Fatalf("action = %+v", a)
	}
	// The action the cursor stands on is pruned: the next page is the same.
	if _, err := e.pool.Exec(e.ctx, `DELETE FROM assistant_action WHERE id = $1`, ids[5]); err != nil {
		t.Fatal(err)
	}
	p2, rec := e.actionsOf(e.tok, p.Next)
	if rec.Code != 200 || len(p2.Actions) != 5 || p2.Next != "" || p2.Actions[0].ID != ids[4].String() {
		t.Fatalf("second page = %d %+v", rec.Code, p2)
	}
	// Another account sees none, and its cursor from this account's page lists none of ours.
	_, other := e.otherUser()
	if po, _ := e.actionsOf(other, p.Next); len(po.Actions) != 0 || po.Next != "" {
		t.Fatalf("another account's page = %+v", po)
	}
}

func TestActionsOnlyTheLast30Days(t *testing.T) {
	e := newEnv(t)
	e.record(claudeID, "Claude", nil, "Old")
	e.clk.add(31 * 24 * time.Hour)
	fresh := e.record(claudeID, "Claude", nil, "Fresh")
	p, _ := e.actionsOf(e.tok, "")
	if len(p.Actions) != 1 || p.Actions[0].ID != fresh.String() {
		t.Fatalf("actions = %+v, want only the fresh one", p.Actions)
	}
}

func TestActionsBadCursor(t *testing.T) {
	e := newEnv(t)
	for _, c := range []string{"!!!", base64.RawURLEncoding.EncodeToString([]byte("nope")), base64.RawURLEncoding.EncodeToString([]byte(`{"t":1}`)), "e30"} {
		_, rec := e.actionsOf(e.tok, c)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "bad_cursor") {
			t.Fatalf("cursor %q = %d %s, want 400 bad_cursor", c, rec.Code, rec.Body)
		}
	}
}

func (e *env) undo(id, tok string) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.send("POST", "/api/assistants/actions/"+id+"/undo", origin, tok)
}

func TestUndoFromSettings(t *testing.T) {
	e := newEnv(t)
	id := e.record(claudeID, "Claude", nil, "Buy milk")
	_, other := e.otherUser()

	// Another account's and an unknown action: 404, nothing changed.
	for _, c := range []struct{ id, tok string }{{id.String(), other}, {uuid.NewString(), e.tok}, {"nope", e.tok}} {
		rec := e.undo(c.id, c.tok)
		if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), "not_found") {
			t.Fatalf("undo %s = %d %s, want 404 not_found", c.id, rec.Code, rec.Body)
		}
	}
	rec := e.undo(id.String(), e.tok)
	if rec.Code != http.StatusOK {
		t.Fatalf("undo = %d %s", rec.Code, rec.Body)
	}
	noStore(t, rec)
	if got, want := strings.TrimSpace(rec.Body.String()), `{"kept":0,"keptKind":"","keptTitles":[],"undone":1}`; got != want {
		t.Fatalf("undo body = %s, want %s", got, want)
	}
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM task WHERE title = 'Buy milk' AND deleted_at IS NOT NULL`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("trashed tasks = %d (%v)", n, err)
	}
	if p, _ := e.actionsOf(e.tok, ""); len(p.Actions) != 1 || !p.Actions[0].Undone {
		t.Fatalf("actions after undo = %+v, want it marked undone", p.Actions)
	}
	rec = e.undo(id.String(), e.tok)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "already_undone") {
		t.Fatalf("second undo = %d %s, want 409 already_undone", rec.Code, rec.Body)
	}
}

func TestUndoReportsKept(t *testing.T) {
	e := newEnv(t)
	e.record(claudeID, "Claude", nil, "Plan trip")
	var task uuid.UUID
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM task WHERE title = 'Plan trip'`).Scan(&task); err != nil {
		t.Fatal(err)
	}
	// The assistant renames it; the person renames it again since: the title stays as the person left it.
	m := actions.Meta{ID: uuid.New(), ClientID: claudeID, ClientName: "Claude", Tool: "update_tasks", Summary: "Renamed"}
	rename := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: task.String(), Op: pb.Op_OP_UPDATE,
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"title"}}, Patch: &pb.Mutation_Task{Task: &pb.Task{Title: "Plan a trip"}}}
	if res, err := e.eng.Apply(actions.WithMeta(e.ctx, m), e.ws, e.user, []*pb.Mutation{rename}); err != nil || res[0].GetAck() == nil {
		t.Fatalf("rename: %v %v", res, err)
	}
	rename.ClientMutId, rename.Patch = uuid.NewString(), &pb.Mutation_Task{Task: &pb.Task{Title: "Holiday"}}
	if res, err := e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{rename}); err != nil || res[0].GetAck() == nil {
		t.Fatalf("the person's rename: %v %v", res, err)
	}
	rec := e.undo(m.ID.String(), e.tok)
	if rec.Code != 200 {
		t.Fatalf("undo = %d %s", rec.Code, rec.Body)
	}
	if got, want := strings.TrimSpace(rec.Body.String()), `{"kept":1,"keptKind":"task","keptTitles":["Holiday"],"undone":0}`; got != want {
		t.Fatalf("undo body = %s, want %s", got, want)
	}
}

func TestUndoTooOld(t *testing.T) {
	e := newEnv(t)
	id := e.record(claudeID, "Claude", nil, "Ancient")
	e.clk.add(31 * 24 * time.Hour)
	rec := e.undo(id.String(), e.tok)
	if rec.Code != http.StatusGone || !strings.Contains(rec.Body.String(), "too_old") {
		t.Fatalf("undo = %d %s, want 410 too_old", rec.Code, rec.Body)
	}
}

// refusing refuses every mutation as the engine does for a change it cannot apply (here: not found), once armed.
type failing struct {
	e    *env
	err  error
	mu   sync.Mutex
	hold bool
}

func (f *failing) Apply(ctx context.Context, ws, user uuid.UUID, muts []*pb.Mutation) ([]*pb.MutationResult, error) {
	f.mu.Lock()
	hold := f.hold
	f.mu.Unlock()
	if hold {
		return nil, f.err
	}
	return f.e.eng.Apply(ctx, ws, user, muts)
}

// ApplyFn is the consent page's push: never held.
func (f *failing) ApplyFn(ctx context.Context, ws, user uuid.UUID, build engine.Build) ([]*pb.MutationResult, error) {
	return f.e.eng.ApplyFn(ctx, ws, user, build)
}

func TestUndoPaymentRequiredAndRefused(t *testing.T) {
	var f *failing
	e := newEnv(t, func(d *mcpapi.Deps, e *env) { f = &failing{e: e}; d.Engine = f })
	id := e.record(claudeID, "Claude", nil, "Quote")
	// An account without access: the engine's gate refuses the push as a client's.
	f.hold, f.err = true, actions.ErrPaymentRequired
	rec := e.undo(id.String(), e.tok)
	if rec.Code != http.StatusPaymentRequired || strings.TrimSpace(rec.Body.String()) != `{"error":"payment_required"}` {
		t.Fatalf("undo = %d %s, want 402 payment_required", rec.Code, rec.Body)
	}
	// Every inverse mutation refused: 409 refused with plain reasons, never an id.
	f.err = &actions.RefusedError{Refused: []actions.Refusal{{
		Kind: pb.EntityKind_ENTITY_KIND_TASK, Title: "Quote", Code: pb.RejectCode_REJECT_CODE_NOT_FOUND, Message: "task 0190-secret-id not found",
	}}}
	rec = e.undo(id.String(), e.tok)
	if rec.Code != http.StatusConflict || strings.Contains(rec.Body.String(), "secret-id") {
		t.Fatalf("undo = %d %s, want 409 without ids", rec.Code, rec.Body)
	}
	var out struct {
		Error   string
		Reasons []struct{ Title, Reason string }
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || out.Error != "refused" || len(out.Reasons) != 1 ||
		out.Reasons[0].Title != "Quote" || out.Reasons[0].Reason == "" {
		t.Fatalf("refused body = %s", rec.Body)
	}
	// The action stays undoable once the blocker is gone.
	f.hold = false
	if rec = e.undo(id.String(), e.tok); rec.Code != http.StatusOK {
		t.Fatalf("retry = %d %s, want 200", rec.Code, rec.Body)
	}
}

func TestUndoRateLimited(t *testing.T) {
	e := newEnv(t, withLimits)
	for i := range 30 {
		if rec := e.undo(uuid.NewString(), e.tok); rec.Code != http.StatusNotFound {
			t.Fatalf("undo %d = %d, want 404", i, rec.Code)
		}
	}
	rec := e.undo(uuid.NewString(), e.tok)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("31st undo = %d, want 429 with Retry-After", rec.Code)
	}
	// Another account has its own bucket.
	_, other := e.otherUser()
	if rec := e.undo(uuid.NewString(), other); rec.Code != http.StatusNotFound {
		t.Fatalf("another account's undo = %d, want 404", rec.Code)
	}
}

// activations records the accounts the token endpoint reported.
type activations struct {
	mu    sync.Mutex
	users []uuid.UUID
	err   error
}

func (a *activations) AssistantConnected(_ context.Context, user uuid.UUID) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.users = append(a.users, user)
	return a.err
}

func TestConnectedGoalAfterExchange(t *testing.T) {
	acts := &activations{err: errors.New("umami down")}
	e := newEnv(t, func(d *mcpapi.Deps, _ *env) { d.Activation = acts })
	// An exchange the funnel fails on still succeeds (tokensOf checks), and the failure is logged.
	tok := e.exchange(claudeID, claudeRedirect, true)
	if len(acts.users) != 1 || acts.users[0] != e.user {
		t.Fatalf("activations after the exchange = %v, want [%s]", acts.users, e.user)
	}
	if !strings.Contains(e.logs.String(), "umami down") {
		t.Fatalf("log = %q, want the funnel failure", e.logs.String())
	}
	// A refresh is not a connection.
	rec := e.form("/oauth/token", map[string][]string{"grant_type": {"refresh_token"}, "client_id": {claudeID}, "refresh_token": {tok.RefreshToken}}, "")
	tokensOf(t, rec)
	// A refused exchange is not either.
	e.form("/oauth/token", exchangeForm("tpc_bad", "v", claudeID, claudeRedirect), "")
	if len(acts.users) != 1 {
		t.Fatalf("activations = %v, want one", acts.users)
	}
}

func TestFirstGrantRecordsGoalOnce(t *testing.T) {
	// The funnel's real recorder over the database (no Umami: the goal's own record is app_user.assistant_connected_at,
	// which gates the event; funnel's TestAssistantConnectedOnce counts the events): two connections count once.
	e := newEnv(t, func(d *mcpapi.Deps, e *env) { d.Activation = funnel.New(e.pool, nil, nil, e.clk.now) })
	e.exchange(claudeID, claudeRedirect, true)
	first := e.connectedAt()
	if first == nil || !first.Equal(t0) {
		t.Fatalf("assistant_connected_at = %v, want the first exchange (%v)", first, t0)
	}
	e.clk.add(time.Hour)
	editor := e.registerDCR("Some Editor", "someeditor://oauth/callback")
	e.exchange(editor, "someeditor://oauth/callback", false)
	if got := e.connectedAt(); got == nil || !got.Equal(*first) {
		t.Fatalf("assistant_connected_at after a second connection = %v, want %v", got, first)
	}
}

func (e *env) connectedAt() *time.Time {
	e.t.Helper()
	var at *time.Time
	if err := e.pool.QueryRow(e.ctx, `SELECT assistant_connected_at FROM app_user WHERE id = $1`, e.user).Scan(&at); err != nil {
		e.t.Fatal(err)
	}
	return at
}

// R41: Settings shows what the consent page showed, never a re-derivation from the client's registered redirects.
func TestGrantKnownIsWhatConsentShowed(t *testing.T) {
	two := func(e *env) string {
		rec := e.register(`{"client_name":"Planner","redirect_uris":["https://claude.ai/api/mcp/auth_callback","https://evil.example/cb"]}`, "")
		var reg struct {
			ClientID string `json:"client_id"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &reg); err != nil || rec.Code != http.StatusCreated {
			t.Fatalf("register = %d %s", rec.Code, rec.Body)
		}
		return reg.ClientID
	}
	e := newEnv(t)
	c := two(e)
	e.exchange(c, "https://evil.example/cb", true)
	g := e.grantsOf(e.tok)
	if len(g) != 1 || g[0].Known != "" || g[0].Name != "Planner" || g[0].Native {
		t.Fatalf("approved on the unknown host = %+v, want no known, name Planner", g)
	}
	e.exchange(c, claudeRedirect, true) // the hosted grant is replaced
	g = e.grantsOf(e.tok)
	if len(g) != 1 || g[0].Known != "claude" || g[0].Name != "Claude" {
		t.Fatalf("approved on claude.ai = %+v, want claude", g)
	}
}

// R42: an action keeps the mark the consent page showed, as it keeps the name: Disconnect does not take it away, and
// a reconnect elsewhere does not change it.
func TestActionsKeepTheirMarkAfterDisconnect(t *testing.T) {
	e := newEnv(t)
	e.exchange(claudeID, claudeRedirect, true)
	g := e.grantsOf(e.tok)[0]
	gid := uuid.MustParse(g.ID)
	e.recordKnown(claudeID, "Claude", "claude", &gid, "Before")
	e.clk.add(time.Minute)
	e.recordKnown("tpcl_other", "Planner", "", nil, "Unmarked")
	if rec := e.send("DELETE", "/api/assistants/grants/"+g.ID, origin, e.tok); rec.Code != http.StatusNoContent {
		t.Fatalf("Disconnect = %d", rec.Code)
	}
	p, _ := e.actionsOf(e.tok, "")
	if len(p.Actions) != 2 || p.Actions[0].Known != "" || p.Actions[1].Known != "claude" || p.Actions[1].Client != "Claude" {
		t.Fatalf("actions after Disconnect = %+v, want Claude's mark kept and the other unmarked", p.Actions)
	}
}

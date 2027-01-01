//go:build integration

package mcpapi_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/identity/grant"
)

// Raycast's Client ID Metadata Document as raycast.com served it on 2026-12-16: the todopia Raycast extension signs in
// with it (OAuth.RedirectMethod.ClientIdMetadataDocument, ADR 0080), so todopia needs no registration of its own.
const (
	raycastID       = "https://www.raycast.com/.well-known/oauth-client-metadata/raycast.json"
	raycastRedirect = "com.raycast:/oauth"
	raycastDocument = `{
  "client_id": "https://www.raycast.com/.well-known/oauth-client-metadata/raycast.json",
  "client_name": "Raycast",
  "client_uri": "https://www.raycast.com",
  "grant_types": ["authorization_code", "refresh_token"],
  "redirect_uris": [
    "com.raycast.development:/oauth",
    "com.raycast-x.development:/oauth",
    "com.raycast.internal:/oauth",
    "com.raycast-x.internal:/oauth",
    "com.raycast:/oauth",
    "com.raycast-x:/oauth",
    "raycast://mcp-oauth-callback",
    "http://127.0.0.1/callback"
  ],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none"
}`
)

// callTool posts the Raycast extension's own request (integrations/raycast/src/lib/mcp.ts): one stateless tools/call,
// no initialize, answered as JSON.
func (e *env) callTool(access, name string, args any) *httptest.ResponseRecorder {
	e.t.Helper()
	raw, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/call",
		"params": map[string]any{"name": name, "arguments": args}})
	if err != nil {
		e.t.Fatal(err)
	}
	req := httptest.NewRequestWithContext(e.ctx, http.MethodPost, "/mcp", strings.NewReader(string(raw)))
	req.Header.Set("Authorization", "Bearer "+access)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	req.Header.Set("MCP-Protocol-Version", "2025-11-25")
	return e.serve(req, "")
}

// toolResult decodes a tools/call answer's structured result into out; it fails on a refusal or a protocol error.
func toolResult(t *testing.T, rec *httptest.ResponseRecorder, out any) {
	t.Helper()
	var body struct {
		Result *struct {
			IsError           bool            `json:"isError"`
			StructuredContent json.RawMessage `json:"structuredContent"`
		} `json:"result"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &body) != nil || body.Result == nil ||
		body.Result.IsError {
		t.Fatalf("tools/call = %d %s, want a result", rec.Code, rec.Body)
	}
	if err := json.Unmarshal(body.Result.StructuredContent, out); err != nil {
		t.Fatal(err)
	}
}

// The Raycast extension signs in with Raycast's document and its com.raycast:/oauth redirect (an app on this
// computer, one grant per sign-in), adds a task to the Inbox with create_tasks, finds it with find_tasks by title and
// a UUIDv7 id (its duplicate check), refreshes with the document's URL as its client id, and its change is in the
// person's log under "Raycast".
func TestRaycastExtensionSignsInAndAdds(t *testing.T) {
	e := newEnv(t)
	e.fetch.docs[raycastID] = raycastDocument

	verifier, challenge := pkce(t)
	id := requestID(t, e.authorize(params(raycastID, raycastRedirect, challenge), ""))
	rec := e.get("/api/assistants/requests/"+id, e.tok)
	if got, want := rec.Body.String(), `{"client":{"name":"Raycast","host":"","native":true,"selfDeclared":false},"scopes":["tasks:read","tasks:write"],"sees":{"money":true,"journal":true,"shared":false}}`+"\n"; got != want {
		t.Fatalf("GET request = %d %s, want %s", rec.Code, got, want)
	}
	back := redirectOf(t, e.answer(id, map[string]any{"allow": true, "write": true}, origin, e.tok), raycastRedirect)
	tok := tokensOf(t, e.form("/oauth/token", exchangeForm(back.Get("code"), verifier, raycastID, raycastRedirect), ""))
	if tok.Scope != "tasks:read tasks:write" {
		t.Fatalf("scope %q", tok.Scope)
	}
	g, err := e.grants.Verify(e.ctx, tok.AccessToken)
	if err != nil {
		t.Fatal(err)
	}
	if g.Hosted || g.ClientID != raycastID || g.ClientName != "Raycast" ||
		!slices.Equal(g.Scopes, []grant.Scope{grant.ScopeRead, grant.ScopeWrite}) {
		t.Fatalf("grant %+v", g)
	}

	var created struct {
		Done []struct {
			ID, Title, List string
		} `json:"done"`
	}
	toolResult(t, e.callTool(tok.AccessToken, "create_tasks",
		map[string]any{"tasks": []map[string]any{{"title": "Buy oat milk", "description": "2 cartons"}}}), &created)
	if len(created.Done) != 1 || created.Done[0].Title != "Buy oat milk" || created.Done[0].List != "Inbox" {
		t.Fatalf("create_tasks done %+v, want the task in the Inbox", created.Done)
	}
	if u, err := uuid.Parse(created.Done[0].ID); err != nil || u.Version() != 7 {
		t.Fatalf("task id %q is no UUIDv7 (the extension dates it): %v", created.Done[0].ID, err)
	}

	var found struct {
		Tasks []struct{ ID, Title string } `json:"tasks"`
	}
	toolResult(t, e.callTool(tok.AccessToken, "find_tasks", map[string]any{"text": "Buy oat milk", "limit": 100}), &found)
	if len(found.Tasks) != 1 || found.Tasks[0].ID != created.Done[0].ID {
		t.Fatalf("find_tasks %+v, want the created task", found.Tasks)
	}

	refreshed := tokensOf(t, e.form("/oauth/token", url.Values{"grant_type": {"refresh_token"}, "client_id": {raycastID},
		"refresh_token": {tok.RefreshToken}, "resource": {resource}}, ""))
	if _, err := e.grants.Verify(e.ctx, refreshed.AccessToken); err != nil {
		t.Fatalf("refreshed token: %v", err)
	}

	rec = e.get("/api/assistants/actions", e.tok)
	var log struct {
		Actions []struct {
			Client string   `json:"client"`
			Tool   string   `json:"tool"`
			Titles []string `json:"titles"`
		} `json:"actions"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &log); err != nil || len(log.Actions) != 1 ||
		log.Actions[0].Client != "Raycast" || log.Actions[0].Tool != "create_tasks" ||
		!slices.Equal(log.Actions[0].Titles, []string{"Buy oat milk"}) {
		t.Fatalf("actions = %d %s, want Raycast's create_tasks, undoable from Settings", rec.Code, rec.Body)
	}
}

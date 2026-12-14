//go:build integration

package mcpapi_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/assistants/tools"
	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/session"
)

// publicHost is the transport of an assistant reaching /mcp through Caddy: the server listens on a loopback address and
// the request carries the public host (and, when set, the access token).
type publicHost string

func (tok publicHost) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Host = "todopia.example"
	if tok != "" {
		r.Header.Set("Authorization", "Bearer "+string(tok))
	}
	return http.DefaultTransport.RoundTrip(r)
}

// mcpURL serves the router on a loopback listener and returns its /mcp.
func (e *env) mcpURL() string {
	e.t.Helper()
	srv := httptest.NewServer(e.h)
	e.t.Cleanup(srv.Close)
	return srv.URL + "/mcp"
}

// mcpSession connects an SDK client to url with the access token.
func (e *env) mcpSession(url, access string) (*mcp.ClientSession, error) {
	c := mcp.NewClient(&mcp.Implementation{Name: "todopia-test", Version: "1"}, nil)
	cs, err := c.Connect(e.ctx, &mcp.StreamableClientTransport{Endpoint: url, HTTPClient: &http.Client{Transport: publicHost(access)},
		DisableStandaloneSSE: true, MaxRetries: -1}, nil)
	if err == nil {
		e.t.Cleanup(func() { _ = cs.Close() })
	}
	return cs, err
}

// claudeTokens connects Claude (authorize, Allow, exchange) and returns its tokens.
func (e *env) claudeTokens() tokenAnswer {
	e.t.Helper()
	code, verifier := e.connect(claudeID, claudeRedirect, map[string]any{"allow": true, "write": true, "zone": "Europe/Chisinau"})
	return tokensOf(e.t, e.form("/oauth/token", exchangeForm(code, verifier, claudeID, claudeRedirect), ""))
}

// inboxOf calls get_lists over cs and returns the first list's id.
func inboxOf(t *testing.T, cs *mcp.ClientSession) (string, error) {
	t.Helper()
	res, err := cs.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_lists", Arguments: map[string]any{}})
	if err != nil {
		return "", err
	}
	if res.IsError {
		t.Fatalf("get_lists refused: %+v", res.Content)
	}
	raw, err := json.Marshal(res.StructuredContent)
	if err != nil {
		t.Fatal(err)
	}
	var out struct {
		Lists []struct {
			ID    string `json:"id"`
			Inbox bool   `json:"inbox"`
		} `json:"lists"`
	}
	if err := json.Unmarshal(raw, &out); err != nil || len(out.Lists) == 0 || !out.Lists[0].Inbox {
		t.Fatalf("get_lists answer %s (%v), want the Inbox first", raw, err)
	}
	return out.Lists[0].ID, nil
}

// postMCP sends a raw JSON-RPC POST to /mcp with the Authorization header authz ("" = none) and the session cookie
// cookie ("" = none).
func (e *env) postMCP(authz, cookie string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, http.MethodPost, "/mcp",
		strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	if authz != "" {
		req.Header.Set("Authorization", authz)
	}
	if cookie != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: cookie})
	}
	return e.serve(req, "")
}

// unauthorized checks a 401 that names the protected resource's metadata (RFC 9728 §5.1), never stored.
func unauthorized(t *testing.T, name string, rec *httptest.ResponseRecorder) {
	t.Helper()
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("%s: /mcp = %d %s, want 401", name, rec.Code, rec.Body)
	}
	want := `Bearer resource_metadata="` + origin + `/.well-known/oauth-protected-resource/mcp"`
	if got := rec.Header().Get("WWW-Authenticate"); got != want {
		t.Fatalf("%s: WWW-Authenticate %q, want %q", name, got, want)
	}
	noStore(t, rec)
}

// /mcp answers only an assistant's live access token (spec §3.1): no token, a malformed one, the refresh token, the
// person's session (as a bearer or a cookie) and an expired access token are each a 401 naming the resource metadata.
// The access token is no session either: a session route refuses it.
func TestMCPRequiresToken(t *testing.T) {
	e := newEnv(t)
	tok := e.claudeTokens()
	for name, authz := range map[string]string{
		"no token":          "",
		"another scheme":    "Basic " + tok.AccessToken,
		"a malformed token": "Bearer tpa_nope",
		"the refresh token": "Bearer " + tok.RefreshToken,
		"a session token":   "Bearer " + e.tok,
	} {
		unauthorized(t, name, e.postMCP(authz, ""))
	}
	unauthorized(t, "a session cookie", e.postMCP("", e.tok))

	if rec := e.postMCP("Bearer "+tok.AccessToken, ""); rec.Code != http.StatusOK {
		t.Fatalf("the access token: /mcp = %d %s, want 200", rec.Code, rec.Body)
	}
	req := httptest.NewRequestWithContext(e.ctx, http.MethodGet, "/api/assistants/requests/"+uuid.NewString(), nil)
	req.Header.Set("Authorization", "Bearer "+tok.AccessToken)
	if rec := e.serve(req, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("the access token at a session route = %d, want 401", rec.Code)
	}

	e.clk.add(grant.AccessTTL)
	unauthorized(t, "an expired access token", e.postMCP("Bearer "+tok.AccessToken, ""))
}

// An assistant connected through the whole flow reaches its person's plan at /mcp as Caddy forwards it (a loopback
// listener, the public host): the server instructions, then get_lists of the person's own workspace.
func TestMCPServesTheGrantsAccount(t *testing.T) {
	e := newEnv(t)
	tok := e.claudeTokens()
	cs, err := e.mcpSession(e.mcpURL(), tok.AccessToken)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	if got := cs.InitializeResult().Instructions; got != tools.Instructions {
		t.Fatalf("instructions %q, want tools.Instructions", got)
	}
	var inbox string
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM list WHERE workspace_id = $1 AND kind = 'inbox'`, e.ws).Scan(&inbox); err != nil {
		t.Fatal(err)
	}
	got, err := inboxOf(t, cs)
	if err != nil || got != inbox {
		t.Fatalf("get_lists Inbox %q (%v), want the person's %q", got, err, inbox)
	}
	if logs := e.logs.String(); !strings.Contains(logs, "tool=get_lists") || !strings.Contains(logs, "user="+e.user.String()) ||
		strings.Contains(logs, tok.AccessToken) {
		t.Fatalf("log of the call:\n%s", logs)
	}
}

// A revoked grant's access token stops at the next request (spec §3.2: each /mcp request checks the grant).
func TestRevokedGrantStopsAtOnce(t *testing.T) {
	e := newEnv(t)
	tok := e.claudeTokens()
	cs, err := e.mcpSession(e.mcpURL(), tok.AccessToken)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	if _, err := inboxOf(t, cs); err != nil {
		t.Fatalf("before the revocation: %v", err)
	}
	grants, err := e.grants.List(e.ctx, e.user)
	if err != nil || len(grants) != 1 {
		t.Fatalf("grants %v (%v), want one", grants, err)
	}
	if err := e.grants.Revoke(e.ctx, e.pool, e.user, grants[0].ID); err != nil {
		t.Fatal(err)
	}
	if _, err := inboxOf(t, cs); err == nil {
		t.Fatal("get_lists after the revocation succeeded")
	}
	unauthorized(t, "a revoked grant's token", e.postMCP("Bearer "+tok.AccessToken, ""))
}

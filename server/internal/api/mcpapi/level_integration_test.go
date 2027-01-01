//go:build integration

package mcpapi_test

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// setFullUntil puts the workspace on Chill with the full version until until (ADR 0110).
func (e *env) setFullUntil(until time.Time) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan, full_until) VALUES ($1, $2, $1, 'chill', $3)
		ON CONFLICT (id) DO UPDATE SET plan = 'chill', access_until = NULL, full_until = EXCLUDED.full_until`, e.user, e.ws, until); err != nil {
		e.t.Fatal(err)
	}
}

// At the Chill level a connection made before keeps its tokens and its list of tools, and every tool answers that it is in
// the full version instead of reading or writing; the full version brings it back. No new connection is made.
func TestAssistantsAtChill(t *testing.T) {
	e := newEnv(t)
	tok := e.claudeTokens()
	e.setFullUntil(e.clk.now())
	cs, err := e.mcpSession(e.mcpURL(), tok.AccessToken)
	if err != nil {
		t.Fatal(err)
	}
	if l, err := cs.ListTools(t.Context(), nil); err != nil || len(l.Tools) == 0 {
		t.Fatalf("ListTools = %v, %v", l, err)
	}
	for _, tool := range []string{"get_lists", "create_tasks"} {
		res, err := cs.CallTool(t.Context(), &mcp.CallToolParams{Name: tool, Arguments: map[string]any{"tasks": []any{map[string]any{"title": "x"}}}})
		if err != nil || !res.IsError {
			t.Fatalf("%s = %+v, %v, want a refusal", tool, res, err)
		}
		if text, _ := res.Content[0].(*mcp.TextContent); text == nil || !strings.Contains(text.Text, "full version") {
			t.Fatalf("%s says %+v", tool, text)
		}
	}
	_, challenge := pkce(t)
	id := requestID(t, e.authorize(params(claudeID, claudeRedirect, challenge), ""))
	if rec := e.answer(id, map[string]any{"allow": true}, origin, e.tok); rec.Code != http.StatusPaymentRequired || !strings.Contains(rec.Body.String(), "full_version") {
		t.Fatalf("Allow at Chill = %d %s", rec.Code, rec.Body)
	}

	e.setFullUntil(e.clk.now().Add(time.Hour))
	if _, err := inboxOf(t, cs); err != nil {
		t.Fatal(err)
	}
	if rec := e.answer(id, map[string]any{"allow": true}, origin, e.tok); rec.Code != http.StatusOK {
		t.Fatalf("Allow with the full version = %d %s", rec.Code, rec.Body)
	}
}

//go:build integration

package tools_test

import (
	"encoding/json"
	"strings"
	"testing"

	"todopia/server/internal/assistants/tools"
)

// On the second site (ADR 0111) the assistants are told the planner's name there, in every word this server writes, and
// what the person wrote stays as it is.
func TestTheSecondSitesName(t *testing.T) {
	t.Parallel()
	e := newEnv(t, func(c *envConfig) { c.name = tools.Name{Product: "Chill Planner", Host: "chillplanner.com"} })
	a := e.account()
	cs := e.connect(a.token, "")

	hello := cs.InitializeResult()
	if hello.ServerInfo.Name != "Chill Planner" || hello.ServerInfo.Title != "Chill Planner" || !strings.HasPrefix(hello.Instructions, "Chill Planner is the person's planner") {
		t.Errorf("hello = %+v, %.60s", hello.ServerInfo, hello.Instructions)
	}
	listed, err := cs.ListTools(e.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(listed)
	if err != nil {
		t.Fatal(err)
	}
	if said := hello.Instructions + string(raw); strings.Contains(strings.ToLower(said), "todopia") || !strings.Contains(said, "Chill Planner does not know") {
		i := max(strings.Index(strings.ToLower(said), "todopia"), 0)
		t.Errorf("the other name is left: …%s…", said[max(i-60, 0):min(i+60, len(said))])
	}

	out := e.create(cs, []map[string]any{{"title": "Write about todopia"}})
	if out.Undo != "You can undo this in Chill Planner: Settings → AI assistants." || len(out.Done) != 1 || out.Done[0].Title != "Write about todopia" {
		t.Errorf("a change = %+v", out)
	}
	if got := e.refusal(cs, "update_settings", map[string]any{"settings": map[string]any{"time_zone": "todopia/Nowhere"}}); strings.Contains(got, "todopia knows") || !strings.Contains(got, "“todopia/Nowhere”") {
		t.Errorf("a refusal = %s", got)
	}
	e.expire(a)
	if got := e.refusal(cs, "create_tasks", map[string]any{"tasks": []map[string]any{{"title": "x"}}}); !strings.Contains(got, "chillplanner.com/app/settings/plan") || strings.Contains(got, "todopia") {
		t.Errorf("without access = %s", got)
	}
}

//go:build integration

package tools_test

import (
	"encoding/json"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// get_agenda over a heavy workspace keeps its budget (foundation spec §12.1, "AI assistant read"): 10 000 tasks in
// ten lists over two years around today — a fifth undated, a tenth undated subtasks, a tenth done, the dated ones
// all-day or timed (4 : 3), a third of the all-day ones two days long — and 40 open repeating series (20 daily, 20
// weekly).
// One week's agenda is a full tool call as an assistant makes it (streamable HTTP, the bearer check, the query, the
// occurrences' expansion, the JSON both ways), measured at the client: p50 ≤ 25 ms.
func TestAgendaBudget(t *testing.T) {
	e := newEnv(t)
	a := e.account()
	lists := []uuid.UUID{a.inbox}
	for i := range 9 {
		l := uuid.New()
		e.apply(a, newList(l, uuid.Nil, "List "+string(rune('A'+i)), "blue", "a"+string(rune('a'+i))))
		lists = append(lists, l)
	}
	// Ids from g, so a subtask (g % 10 = 9) names its parent (g - 1, a dated task) in the same statement, in its list.
	if _, err := e.pool.Exec(e.ctx, `
		INSERT INTO task (id, workspace_id, list_id, parent_task_id, title, status, priority, sort_key, completed_at,
			schedule_kind, start_date, end_date, start_at, end_at, tz, rrule, created_at, updated_at)
		SELECT md5($1::uuid::text || g)::uuid, $1::uuid, ($2::uuid[])[1 + (g - (g % 10 / 9)) % 10],
			CASE WHEN g % 10 = 9 THEN md5($1::uuid::text || (g - 1))::uuid END,
			'Task ' || g, CASE WHEN g % 10 = 2 THEN 'done' ELSE 'todo' END, g % 4, 'a' || lpad(g::text, 5, '0'),
			CASE WHEN g % 10 = 2 THEN now() END,
			kind, start_date, start_date + (CASE WHEN g % 3 = 0 THEN 1 ELSE 0 END), start_at, start_at + interval '1 hour',
			CASE WHEN kind = 'timed' THEN 'Europe/Chisinau' END, rrule, now(), now()
		FROM (
			SELECT g, kind, rrule,
				CASE WHEN kind = 'all_day' THEN CASE WHEN rrule <> '' THEN DATE '2026-11-02' ELSE DATE '2026-12-13' + day END END AS start_date,
				CASE WHEN kind = 'timed' THEN (CASE WHEN rrule <> '' THEN TIMESTAMPTZ '2026-11-02 06:00Z'
					ELSE TIMESTAMPTZ '2026-12-13 06:00Z' + day * interval '1 day' END) + (g % 10) * interval '1 hour' END AS start_at
			FROM (
				SELECT g, (g * 7919) % 730 - 365 AS day,
					CASE WHEN g % 10 IN (0, 1, 9) THEN 'none' WHEN g % 2 = 0 THEN 'all_day' ELSE 'timed' END AS kind,
					CASE WHEN g % 1000 IN (3, 4) THEN 'FREQ=DAILY' WHEN g % 1000 IN (5, 6) THEN 'FREQ=WEEKLY' ELSE '' END AS rrule
				FROM generate_series(1, 10000) g
			) s
		) r`, a.ws, lists); err != nil {
		t.Fatal(err)
	}
	var n, series int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*), count(*) FILTER (WHERE rrule <> '') FROM task WHERE workspace_id = $1`, a.ws).Scan(&n, &series); err != nil {
		t.Fatal(err)
	}
	if n != 10000 || series != 40 {
		t.Fatalf("seeded %d tasks with %d series, want 10000 with 40", n, series)
	}
	if _, err := e.pool.Exec(e.ctx, `ANALYZE task`); err != nil { // a production table has its statistics
		t.Fatal(err)
	}

	cs := e.connect(a.token, "")
	week := &mcp.CallToolParams{Name: "get_agenda", Arguments: map[string]any{"from": "2026-12-14", "to": "2026-12-20"}}
	call := func() *mcp.CallToolResult {
		res, err := cs.CallTool(e.ctx, week)
		if err != nil || res.IsError {
			t.Fatalf("get_agenda: %v %v", err, res)
		}
		e.clk.add(time.Second) // under the calls' rate limit
		return res
	}
	var out agendaAnswer
	raw, err := json.Marshal(call().StructuredContent)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	items := 0
	for _, d := range out.Days {
		items += len(d.Tasks)
	}
	if len(out.Days) != 7 || out.Truncated || items < 150 {
		t.Fatalf("the week: %d days, %d items, truncated %v; want 7 whole days of at least 150 items", len(out.Days), items, out.Truncated)
	}
	for range 4 {
		call()
	}
	const runs = 100
	d := make([]time.Duration, 0, runs)
	for range runs {
		start := time.Now()
		call()
		d = append(d, time.Since(start))
	}
	slices.Sort(d)
	p50 := d[len(d)/2]
	t.Logf("get_agenda p50 = %v (p90 %v) over %d calls: a week of %d items from 10000 tasks", p50, d[runs*9/10], runs, items)
	if p50 > 25*time.Millisecond {
		t.Fatalf("get_agenda p50 %v exceeds 25ms", p50)
	}
}

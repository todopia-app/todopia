//go:build integration

package db_test

import (
	"context"
	"regexp"
	"strconv"
	"testing"
	"time"

	"todopia/server/internal/platform/db/dbtest"
)

// The first sync of a workspace reads each task a few times, never once per other task. Without the table's statistics
// (a fresh server, right after an import) the planner takes the workspace for a dozen rows: it then read the whole
// workspace again for every task of an archive, 640 ms for 10 000. Counted in pages, so a slow machine changes nothing.
func TestTasksForBootstrapReadsLinearlyWithoutStatistics(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	const user, ws, list = "00000000-0000-7000-8000-000000000001", "00000000-0000-7000-8000-000000000002", "00000000-0000-7000-8000-000000000003"
	exec(`ALTER TABLE task SET (autovacuum_enabled = false)`)
	exec(`INSERT INTO app_user (id, email) VALUES ($1, 'a@example.com')`, user)
	exec(`INSERT INTO workspace (id, name, kind, owner_id) VALUES ($1, 'w', 'personal', $2)`, ws, user)
	exec(`INSERT INTO list (id, workspace_id, name, sort_key, kind) VALUES ($1, $2, 'Inbox', 'a', 'inbox')`, list, ws)
	const tasks = 2000
	exec(`INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, completed_at)
		SELECT gen_random_uuid(), $1, $2, 'x', CASE WHEN i % 2 = 0 THEN 'done' ELSE 'todo' END, 'a',
			CASE WHEN i % 2 = 0 THEN now() - interval '100 days' END
		FROM generate_series(1, $3::int) i`, ws, list, tasks)

	rows, err := pool.Query(ctx, "EXPLAIN (ANALYZE, BUFFERS, TIMING OFF) "+namedQuery(t, "task.sql", "TasksForBootstrap"), ws, time.Now().AddDate(0, 0, -90))
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var plan string
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			t.Fatal(err)
		}
		plan += line + "\n"
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	// The first line with buffers is the whole query's.
	m := regexp.MustCompile(`Buffers: shared hit=(\d+)`).FindStringSubmatch(plan)
	if m == nil {
		t.Fatalf("no buffers in the plan:\n%s", plan)
	}
	if pages, _ := strconv.Atoi(m[1]); pages > 2*tasks {
		t.Errorf("%d pages read for %d tasks, want at most %d:\n%s", pages, tasks, 2*tasks, plan)
	}
}

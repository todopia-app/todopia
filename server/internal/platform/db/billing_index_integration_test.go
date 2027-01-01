//go:build integration

package db_test

import (
	"context"
	"os"
	"regexp"
	"strings"
	"testing"

	"todopia/server/internal/platform/db/dbtest"
)

// namedQuery is the SQL of queries/<file>'s "-- name: <name>" block without its comment lines, each sqlc @param
// numbered $1, $2, … in order of first use, so a test runs the query exactly as the generated code does.
func namedQuery(t *testing.T, file, name string) string {
	t.Helper()
	raw, err := os.ReadFile("queries/" + file)
	if err != nil {
		t.Fatal(err)
	}
	s := string(raw)
	i := strings.Index(s, "-- name: "+name+" ")
	if i < 0 {
		t.Fatalf("no query %s in %s", name, file)
	}
	s = s[i+len("-- name: "+name):]
	s = s[strings.Index(s, "\n")+1:]
	if j := strings.Index(s, "-- name: "); j >= 0 {
		s = s[:j]
	}
	var lines []string
	for _, l := range strings.Split(s, "\n") {
		if !strings.HasPrefix(strings.TrimSpace(l), "--") {
			lines = append(lines, l)
		}
	}
	params := map[string]string{}
	return regexp.MustCompile(`@([a-z_]+)`).ReplaceAllStringFunc(strings.TrimRight(strings.Join(lines, "\n"), "\n;"), func(m string) string {
		if p, ok := params[m]; ok {
			return p
		}
		params[m] = "$" + string(rune('0'+len(params)+1))
		return params[m]
	})
}

// The webhook's lookups of earlier adjustments (billing spec §5.6) read billing_event's jsonb by an expression: each
// has its partial expression index (migration 00042), so a growing inbox is never scanned whole per event. With
// sequential scans off, the planner must pick the index: it proves the index's expression and predicate match the
// query's as sqlc runs it.
func TestBillingEventAdjustmentIndexesUsed(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	conn, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Release()
	if _, err := conn.Exec(ctx, `SET enable_seqscan = off`); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = conn.Exec(ctx, `RESET enable_seqscan; RESET plan_cache_mode`) }()
	for _, mode := range []string{"force_custom_plan", "force_generic_plan"} { // the parameters' values known, or not
		if _, err := conn.Exec(ctx, `SET plan_cache_mode = `+mode); err != nil {
			t.Fatal(err)
		}
		for _, tc := range []struct {
			query, index string
			args         []any
		}{
			{"BillingTransactionRefundsBefore", "billing_event_adjustment_transaction_idx", []any{"paddle", "txn_1"}},
			{"BillingAdjustmentApprovedBefore", "billing_event_adjustment_id_idx", []any{"paddle", "evt_1", "adj_1"}},
		} {
			sql := namedQuery(t, "billing.sql", tc.query)
			rows, err := conn.Query(ctx, "EXPLAIN "+sql, tc.args...)
			if err != nil {
				t.Fatalf("%s: %v\n%s", tc.query, err, sql)
			}
			var plan []string
			for rows.Next() {
				var line string
				if err := rows.Scan(&line); err != nil {
					t.Fatal(err)
				}
				plan = append(plan, line)
			}
			rows.Close()
			if p := strings.Join(plan, "\n"); !strings.Contains(p, tc.index) {
				t.Errorf("%s (%s) does not use %s:\n%s", tc.query, mode, tc.index, p)
			}
		}
	}
}

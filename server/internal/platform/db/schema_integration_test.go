//go:build integration

package db_test

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
)

const (
	uniqueViolation = "23505"
	checkViolation  = "23514"
)

func wantCode(t *testing.T, err error, code string) {
	t.Helper()
	var pe *pgconn.PgError
	if !errors.As(err, &pe) || pe.Code != code {
		t.Fatalf("got error %v, want SQLSTATE %s", err, code)
	}
}

const (
	uid = "00000000-0000-0000-0000-000000000001"
	wid = "00000000-0000-0000-0000-000000000002"
)

func seedWorkspace(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()
	if _, err := pool.Exec(ctx, `INSERT INTO app_user (id, email) VALUES ($1, 'u@x.io')`, uid); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO workspace (id, name, kind, owner_id) VALUES ($1, 'w', 'personal', $2)`, wid, uid); err != nil {
		t.Fatal(err)
	}
}

func insertList(pool *pgxpool.Pool, id, kind string) error {
	_, err := pool.Exec(context.Background(),
		`INSERT INTO list (id, workspace_id, name, sort_key, kind) VALUES ($1, $2, 'l', 'a', $3)`, id, wid, kind)
	return err
}

func TestInboxUniquePerWorkspace(t *testing.T) {
	pool := dbtest.Pool(t)
	seedWorkspace(t, pool)
	if err := insertList(pool, "00000000-0000-0000-0000-0000000000a1", "inbox"); err != nil {
		t.Fatal(err)
	}
	if err := insertList(pool, "00000000-0000-0000-0000-0000000000a2", "custom"); err != nil {
		t.Fatal(err)
	}
	wantCode(t, insertList(pool, "00000000-0000-0000-0000-0000000000a3", "inbox"), uniqueViolation)
}

func TestScheduleCheck(t *testing.T) {
	pool := dbtest.Pool(t)
	seedWorkspace(t, pool)
	lid := "00000000-0000-0000-0000-0000000000a1"
	if err := insertList(pool, lid, "inbox"); err != nil {
		t.Fatal(err)
	}
	ins := func(kind, sd, ed, sa, ea, tz any) error {
		_, err := pool.Exec(context.Background(), `
INSERT INTO task (id, workspace_id, list_id, title, sort_key, schedule_kind, start_date, end_date, start_at, end_at, tz)
VALUES (gen_random_uuid(), $1, $2, 't', 'a', $3, $4::date, $5::date, $6::timestamptz, $7::timestamptz, $8)`,
			wid, lid, kind, sd, ed, sa, ea, tz)
		return err
	}
	// valid rows
	for name, err := range map[string]error{
		"none":    ins("none", nil, nil, nil, nil, nil),
		"all_day": ins("all_day", "2026-01-01", "2026-01-02", nil, nil, nil),
		"timed":   ins("timed", nil, nil, "2026-01-01T10:00:00Z", "2026-01-01T11:00:00Z", "UTC"),
	} {
		if err != nil {
			t.Fatalf("valid %s row rejected: %v", name, err)
		}
	}
	wantCode(t, ins("timed", nil, nil, "2026-01-01T10:00:00Z", "2026-01-01T11:00:00Z", nil), checkViolation)
	wantCode(t, ins("timed", nil, nil, "2026-01-01T11:00:00Z", "2026-01-01T11:00:00Z", "UTC"), checkViolation)
	wantCode(t, ins("all_day", "2026-01-02", "2026-01-01", nil, nil, nil), checkViolation)
	wantCode(t, ins("all_day", "2026-01-01", "2026-01-01", "2026-01-01T10:00:00Z", nil, nil), checkViolation)
	wantCode(t, ins("none", "2026-01-01", nil, nil, nil, nil), checkViolation)
}

func TestCitextEmail(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	if _, err := pool.Exec(ctx, `INSERT INTO app_user (id, email) VALUES (gen_random_uuid(), 'A@x.io')`); err != nil {
		t.Fatal(err)
	}
	_, err := pool.Exec(ctx, `INSERT INTO app_user (id, email) VALUES (gen_random_uuid(), 'a@x.io')`)
	wantCode(t, err, uniqueViolation)
}

func TestChangesPK(t *testing.T) {
	pool := dbtest.Pool(t)
	seedWorkspace(t, pool)
	ctx := context.Background()
	ins := func() error {
		_, err := pool.Exec(ctx, `INSERT INTO changes (workspace_id, sync_id, entity, entity_id, op) VALUES ($1, 1, 1, gen_random_uuid(), 1)`, wid)
		return err
	}
	if err := ins(); err != nil {
		t.Fatal(err)
	}
	wantCode(t, ins(), uniqueViolation)
}

func TestTreeQueries(t *testing.T) {
	pool := dbtest.Pool(t)
	seedWorkspace(t, pool)
	ctx := context.Background()
	ids := []string{
		"00000000-0000-0000-0000-0000000000b1",
		"00000000-0000-0000-0000-0000000000b2",
		"00000000-0000-0000-0000-0000000000b3",
	}
	for i, id := range ids {
		parent := any(nil)
		if i > 0 {
			parent = ids[i-1]
		}
		if _, err := pool.Exec(ctx, `INSERT INTO list (id, workspace_id, parent_id, name, sort_key, kind) VALUES ($1, $2, $3, 'l', 'a', 'custom')`, id, wid, parent); err != nil {
			t.Fatal(err)
		}
	}
	qs := q.New(pool)
	anc, err := qs.ListAncestors(ctx, uuidOf(ids[2]))
	if err != nil || len(anc) != 2 || anc[0].ID != uuidOf(ids[1]) || anc[1].ID != uuidOf(ids[0]) {
		t.Fatalf("ListAncestors = %v, %v", anc, err)
	}
	desc, err := qs.ListDescendants(ctx, uuidOf(ids[0]))
	if err != nil || len(desc) != 2 {
		t.Fatalf("ListDescendants = %v, %v", desc, err)
	}
	// A corrupt cycle must terminate (depth-bounded).
	if _, err := pool.Exec(ctx, `UPDATE list SET parent_id = $1 WHERE id = $2`, ids[2], ids[0]); err != nil {
		t.Fatal(err)
	}
	if _, err := qs.ListAncestors(ctx, uuidOf(ids[2])); err != nil {
		t.Fatal(err)
	}
	if _, err := qs.ListDescendants(ctx, uuidOf(ids[0])); err != nil {
		t.Fatal(err)
	}
}

func uuidOf(s string) pgtype.UUID {
	var u pgtype.UUID
	if err := u.Scan(s); err != nil {
		panic(err)
	}
	return u
}

// Sort keys are byte-ordered base-62: uppercase sorts before lowercase.
func TestSortKeyByteOrder(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	seedWorkspace(t, pool)
	for i, k := range []string{"a1", "Z1", "B2"} {
		id := "00000000-0000-0000-0000-00000000010" + string(rune('0'+i))
		if _, err := pool.Exec(ctx, `INSERT INTO list (id, workspace_id, name, sort_key, kind) VALUES ($1, $2, 'l', $3, 'custom')`, id, wid, k); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO task (id, workspace_id, list_id, title, sort_key) VALUES ($1, $2, $1, 't', $3)`, id, wid, k); err != nil {
			// task.list_id references list(id): same id as the list just created.
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO tag (id, workspace_id, name, sort_key) VALUES ($1, $2, 'g', $3)`, id, wid, k); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO goal (id, workspace_id, title, color, start_value, start_date, target_value, sort_key)
			VALUES ($1, $2, 'g', 'blue', 0, '2026-01-01', 1, $3)`, id, wid, k); err != nil {
			t.Fatal(err)
		}
	}
	for _, tbl := range []string{"list", "task", "tag", "goal"} {
		rows, err := pool.Query(ctx, `SELECT sort_key FROM `+tbl+` ORDER BY sort_key`)
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for rows.Next() {
			var k string
			if err := rows.Scan(&k); err != nil {
				t.Fatal(err)
			}
			got = append(got, k)
		}
		rows.Close()
		if len(got) != 3 || got[0] != "B2" || got[1] != "Z1" || got[2] != "a1" {
			t.Fatalf("%s order = %v, want [B2 Z1 a1]", tbl, got)
		}
	}
}

// Every foreign key of the assistants' tables leads an index, so deleting an account or a workspace (their cascades)
// and the lookups by owner never scan a table.
func TestAssistantForeignKeysIndexed(t *testing.T) {
	pool := dbtest.Pool(t)
	rows, err := pool.Query(context.Background(), `
		SELECT c.conrelid::regclass::text || '.' || a.attname
		FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
		WHERE c.contype = 'f' AND c.conrelid::regclass::text LIKE 'assistant\_%'
		  AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])
		ORDER BY 1`)
	if err != nil {
		t.Fatal(err)
	}
	var missing []string
	for rows.Next() {
		var col string
		if err := rows.Scan(&col); err != nil {
			t.Fatal(err)
		}
		missing = append(missing, col)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if len(missing) > 0 {
		t.Fatalf("foreign keys without an index: %v", missing)
	}
}

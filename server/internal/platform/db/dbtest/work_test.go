//go:build integration

package dbtest_test

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5"

	"todopia/server/internal/platform/db/dbtest"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

func TestMeasureCountsStatementsAndRows(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	pool, other := dbtest.Pool(t), dbtest.Pool(t)
	exec := func(sql string) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	exec(`CREATE TABLE box (id int PRIMARY KEY, name text)`)
	exec(`INSERT INTO box SELECT g, 'box' FROM generate_series(1, 5000) g`)
	exec(`ANALYZE box`)

	one := func() { exec(`SELECT * FROM box WHERE id = 7`) }
	all := func() { exec(`SELECT * FROM box WHERE name = 'none'`) }
	if w := dbtest.Measure(t, pool, func() { one(); one(); one() }); w.Statements != 3 || w.Rows != 3 {
		t.Errorf("three lookups by key = %+v, want 3 statements and 3 rows", w)
	}
	if w := dbtest.Measure(t, pool, all); w.Statements != 1 || w.Rows != 5000 {
		t.Errorf("a scan without an index = %+v, want 1 statement and 5000 rows", w)
	}
	if w := dbtest.Measure(t, pool, func() {
		if _, err := other.Exec(ctx, `SELECT 1`); err != nil {
			t.Fatal(err)
		}
	}); w != (dbtest.Work{}) {
		t.Errorf("another database's statement = %+v, want nothing", w)
	}
	if w := dbtest.Measure(t, pool, func() {
		b := &pgx.Batch{}
		b.Queue(`SELECT * FROM box WHERE id = 1`)
		b.Queue(`SELECT * FROM box WHERE id = 2`)
		if err := pool.SendBatch(ctx, b).Close(); err != nil {
			t.Fatal(err)
		}
	}); w.Statements != 2 {
		t.Errorf("a batch of two = %+v, want 2 statements", w)
	}
}

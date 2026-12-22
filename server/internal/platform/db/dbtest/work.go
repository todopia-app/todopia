//go:build integration

package dbtest

import (
	"context"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/platform/db"
)

// Work is what a call cost the database: a number that is the same on every machine, unlike its time (ADR 0090).
type Work struct {
	// Statements sent on the pool, a transaction's begin and commit among them: a query per row shows here.
	Statements int64
	// Rows of user tables read, by scans and through indexes: a lost index or paging by offset shows here.
	Rows int64
}

// Open returns a pool on url whose statements Measure counts; closed on cleanup. It is db.Open's pool otherwise.
func Open(t *testing.T, url string) *pgxpool.Pool {
	t.Helper()
	ctx := context.Background()
	plain, err := db.Open(ctx, url)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	cfg := plain.Config()
	plain.Close()
	cfg.ConnConfig.Tracer = &counter{}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool
}

// Measure runs f and returns what it cost on pool (from Pool or Open). Nothing else may use the pool's database
// meanwhile.
func Measure(t *testing.T, pool *pgxpool.Pool, f func()) Work {
	t.Helper()
	c, ok := pool.Config().ConnConfig.Tracer.(*counter)
	if !ok {
		t.Fatal("dbtest.Measure: the pool is not dbtest's")
	}
	rows := rowsRead(t, pool)
	n := c.n.Load()
	f()
	n = c.n.Load() - n
	return Work{Statements: n, Rows: rowsRead(t, pool) - rows}
}

// rowsRead is the database's count of rows read so far. A session reports its own counts at most once a second unless
// told to, so every idle connection of the pool is told first.
func rowsRead(t *testing.T, pool *pgxpool.Pool) int64 {
	t.Helper()
	ctx := context.Background()
	for _, conn := range pool.AcquireAllIdle(ctx) {
		_, err := conn.Exec(ctx, `SELECT pg_stat_force_next_flush()`)
		conn.Release()
		if err != nil {
			t.Fatalf("flush the statistics: %v", err)
		}
	}
	var n int64
	if err := pool.QueryRow(ctx, `SELECT coalesce(sum(seq_tup_read + coalesce(idx_tup_fetch, 0)), 0)::bigint FROM pg_stat_user_tables`).Scan(&n); err != nil {
		t.Fatalf("read the statistics: %v", err)
	}
	return n
}

// counter counts the statements of a pool's connections.
type counter struct{ n atomic.Int64 }

func (c *counter) TraceQueryStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData) context.Context {
	c.n.Add(1)
	return ctx
}

func (c *counter) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

func (c *counter) TraceBatchStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceBatchStartData) context.Context {
	return ctx
}

func (c *counter) TraceBatchQuery(context.Context, *pgx.Conn, pgx.TraceBatchQueryData) { c.n.Add(1) }

func (c *counter) TraceBatchEnd(context.Context, *pgx.Conn, pgx.TraceBatchEndData) {}

func (c *counter) TraceCopyFromStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceCopyFromStartData) context.Context {
	c.n.Add(1)
	return ctx
}

func (c *counter) TraceCopyFromEnd(context.Context, *pgx.Conn, pgx.TraceCopyFromEndData) {}

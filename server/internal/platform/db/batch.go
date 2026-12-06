package db

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/platform/db/q"
)

// BatchSender is satisfied by *pgxpool.Pool, *pgx.Conn and pgx.Tx.
type BatchSender interface {
	SendBatch(ctx context.Context, b *pgx.Batch) pgx.BatchResults
}

// RunBatch pipelines independent sqlc queries into a single pgx.Batch round-trip.
// Each fn is invoked twice: first against a recording DBTX that queues its SQL
// statements into the batch without touching the network, then against the
// BatchResults reader in the same order. Each fn must unconditionally issue the
// same sqlc calls on both passes (without branching on values scanned in pass 1).
func RunBatch(ctx context.Context, s BatchSender, fns ...func(qs *q.Queries) error) error {
	if len(fns) == 0 {
		return nil
	}
	var rec batchRecorder
	rqs := q.New(&rec)
	for _, fn := range fns {
		if err := fn(rqs); err != nil {
			return err
		}
	}
	if rec.b.Len() == 0 {
		return nil
	}
	br := s.SendBatch(ctx, &rec.b)
	closed := false
	defer func() {
		if !closed {
			_ = br.Close()
		}
	}()
	eqs := q.New(&batchReader{br: br})
	for _, fn := range fns {
		if err := fn(eqs); err != nil {
			return err
		}
	}
	closed = true
	return br.Close()
}

// ExecBatch collects exec-only sqlc queries (and optional control statements like
// SAVEPOINT / RELEASE SAVEPOINT) and flushes them in a single pgx.Batch round-trip.
type ExecBatch struct {
	b pgx.Batch
}

// Queries returns a *q.Queries whose Exec calls append to the batch. Query and
// QueryRow are not supported on ExecBatch and return an error.
func (e *ExecBatch) Queries() *q.Queries { return q.New(&execRecorder{b: &e.b}) }

// Queue appends a raw statement (such as SAVEPOINT or RELEASE SAVEPOINT).
func (e *ExecBatch) Queue(sql string, args ...any) { e.b.Queue(sql, args...) }

// Len returns the number of queued statements.
func (e *ExecBatch) Len() int { return e.b.Len() }

// Send executes the queued statements in one round-trip, returning the zero-based
// index of the first statement that failed (or -1 on success).
func (e *ExecBatch) Send(ctx context.Context, s BatchSender) (int, error) {
	n := e.b.Len()
	if n == 0 {
		return -1, nil
	}
	br := s.SendBatch(ctx, &e.b)
	for i := 0; i < n; i++ {
		if _, err := br.Exec(); err != nil {
			_ = br.Close()
			return i, err
		}
	}
	if err := br.Close(); err != nil {
		return n - 1, err
	}
	return -1, nil
}

type batchRecorder struct{ b pgx.Batch }

func (r *batchRecorder) Exec(_ context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	r.b.Queue(sql, args...)
	return pgconn.CommandTag{}, nil
}

func (r *batchRecorder) Query(_ context.Context, sql string, args ...any) (pgx.Rows, error) {
	r.b.Queue(sql, args...)
	return emptyRows{}, nil
}

func (r *batchRecorder) QueryRow(_ context.Context, sql string, args ...any) pgx.Row {
	r.b.Queue(sql, args...)
	return emptyRow{}
}

type batchReader struct{ br pgx.BatchResults }

func (r *batchReader) Exec(context.Context, string, ...any) (pgconn.CommandTag, error) {
	return r.br.Exec()
}

func (r *batchReader) Query(context.Context, string, ...any) (pgx.Rows, error) {
	return r.br.Query()
}

func (r *batchReader) QueryRow(context.Context, string, ...any) pgx.Row {
	return r.br.QueryRow()
}

var errExecBatchQuery = errors.New("db: ExecBatch supports exec queries only")

type execRecorder struct{ b *pgx.Batch }

func (r *execRecorder) Exec(_ context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	r.b.Queue(sql, args...)
	return pgconn.CommandTag{}, nil
}

func (r *execRecorder) Query(context.Context, string, ...any) (pgx.Rows, error) {
	return nil, errExecBatchQuery
}

func (r *execRecorder) QueryRow(context.Context, string, ...any) pgx.Row {
	return errRow{err: errExecBatchQuery}
}

type emptyRow struct{}

func (emptyRow) Scan(...any) error { return nil }

type errRow struct{ err error }

func (r errRow) Scan(...any) error { return r.err }

type emptyRows struct{}

func (emptyRows) Close()                                       {}
func (emptyRows) Err() error                                   { return nil }
func (emptyRows) CommandTag() pgconn.CommandTag                { return pgconn.CommandTag{} }
func (emptyRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (emptyRows) Next() bool                                   { return false }
func (emptyRows) Scan(...any) error                            { return nil }
func (emptyRows) Values() ([]any, error)                       { return nil, nil }
func (emptyRows) RawValues() [][]byte                          { return nil }
func (emptyRows) Conn() *pgx.Conn                              { return nil }
func (emptyRows) TypeMap() *pgtype.Map                         { return nil }

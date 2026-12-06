package db_test

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
)

type fakeSender struct {
	sent    *pgx.Batch
	execErr map[int]error
	closed  bool
}

func (f *fakeSender) SendBatch(_ context.Context, b *pgx.Batch) pgx.BatchResults {
	f.sent = b
	return &fakeResults{f: f}
}

type fakeResults struct {
	f   *fakeSender
	idx int
}

func (r *fakeResults) Exec() (pgconn.CommandTag, error) {
	i := r.idx
	r.idx++
	return pgconn.CommandTag{}, r.f.execErr[i]
}

func (r *fakeResults) Query() (pgx.Rows, error) {
	r.idx++
	return nil, errors.New("unexpected query")
}

func (r *fakeResults) QueryRow() pgx.Row {
	r.idx++
	return fakeRow{}
}

func (r *fakeResults) Close() error {
	r.f.closed = true
	return nil
}

func (*fakeResults) Tx() pgx.Tx { return nil }

type fakeRow struct{}

func (fakeRow) Scan(...any) error { return nil }

func TestExecBatchReportsFailedIndexAndCloses(t *testing.T) {
	want := errors.New("boom")
	s := &fakeSender{execErr: map[int]error{1: want}}
	var b db.ExecBatch
	b.Queue("SAVEPOINT tp_mut")
	b.Queue("UPDATE task SET title = $1", "x")
	b.Queue("RELEASE SAVEPOINT tp_mut")
	if b.Len() != 3 {
		t.Fatalf("len = %d, want 3", b.Len())
	}
	idx, err := b.Send(context.Background(), s)
	if idx != 1 || !errors.Is(err, want) {
		t.Fatalf("Send = (%d, %v), want (1, %v)", idx, err, want)
	}
	if !s.closed {
		t.Fatal("BatchResults not closed on error")
	}
}

func TestRunBatchPipelinesOnce(t *testing.T) {
	s := &fakeSender{}
	calls := 0
	err := db.RunBatch(context.Background(), s,
		func(qs *q.Queries) error {
			calls++
			return qs.NotifyReminders(context.Background())
		},
		func(qs *q.Queries) error {
			calls++
			return qs.NotifyBlobDeletion(context.Background())
		},
	)
	if err != nil {
		t.Fatalf("RunBatch: %v", err)
	}
	if calls != 4 { // 2 record + 2 read
		t.Fatalf("calls = %d, want 4", calls)
	}
	if s.sent == nil || s.sent.Len() != 2 || !s.closed {
		t.Fatalf("sent = %v, closed = %v", s.sent, s.closed)
	}
}

//go:build integration

package attachments_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/platform/blob"
	"todopia/server/internal/platform/blob/blobtest"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/sync/attachments"
)

var t0 = time.Date(2026, 11, 18, 12, 0, 0, 0, time.UTC)

func newStore(t *testing.T) *blob.Store {
	t.Helper()
	s, err := blob.New(context.Background(), blobtest.Start(t))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// putObject stores one byte at key through a presigned PUT, the way a browser does.
func putObject(t *testing.T, s *blob.Store, key string) {
	t.Helper()
	p, err := s.PresignPut(context.Background(), key, "text/plain", 1, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPut, p.URL, bytes.NewReader([]byte("x")))
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range p.Headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("PUT %s: %d", key, res.StatusCode)
	}
}

func exists(t *testing.T, s *blob.Store, key string) bool {
	t.Helper()
	_, err := s.Head(context.Background(), key)
	if errors.Is(err, blob.ErrNotFound) {
		return false
	}
	if err != nil {
		t.Fatal(err)
	}
	return true
}

func enqueue(t *testing.T, pool *pgxpool.Pool, prefix string, notBefore time.Time) int64 {
	t.Helper()
	var id int64
	if err := pool.QueryRow(context.Background(), `INSERT INTO blob_deletion (prefix, not_before) VALUES ($1, $2) RETURNING id`, prefix, notBefore).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func rowCount(t *testing.T, pool *pgxpool.Pool) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM blob_deletion`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// Sweep deletes a due prefix's objects and its row, leaves a row that is not due yet, and goes through
// rows oldest first in batches.
func TestSweep(t *testing.T) {
	ctx := context.Background()
	pool, s := dbtest.Pool(t), newStore(t)
	due, later := "ws/w/a/", "ws/w/b/"
	for _, k := range []string{due + "o", due + "p", later + "o"} {
		putObject(t, s, k)
	}
	enqueue(t, pool, due, t0.Add(-time.Hour))
	enqueue(t, pool, later, t0.Add(time.Minute))

	n, err := attachments.Sweep(ctx, pool, s, t0)
	if err != nil || n != 1 {
		t.Fatalf("Sweep = %d, %v; want 1", n, err)
	}
	if exists(t, s, due+"o") || exists(t, s, due+"p") || !exists(t, s, later+"o") {
		t.Fatal("objects: want the due prefix gone and the other kept")
	}
	if got := rowCount(t, pool); got != 1 {
		t.Fatalf("rows left = %d, want the not-yet-due one", got)
	}
	// An hour later the second is due.
	if n, err := attachments.Sweep(ctx, pool, s, t0.Add(time.Hour)); err != nil || n != 1 || rowCount(t, pool) != 0 || exists(t, s, later+"o") {
		t.Fatalf("second Sweep = %d, %v, rows %d", n, err, rowCount(t, pool))
	}
	// Nothing to do is not an error.
	if n, err := attachments.Sweep(ctx, pool, s, t0.Add(time.Hour)); err != nil || n != 0 {
		t.Fatalf("empty Sweep = %d, %v", n, err)
	}
}

// A prefix that holds nothing (the second pass of a purge, usually) is a success: the row goes.
func TestSweepEmptyPrefix(t *testing.T) {
	pool, s := dbtest.Pool(t), newStore(t)
	enqueue(t, pool, "ws/w/none/", t0)
	if n, err := attachments.Sweep(context.Background(), pool, s, t0); err != nil || n != 1 || rowCount(t, pool) != 0 {
		t.Fatalf("Sweep = %d, %v, rows %d", n, err, rowCount(t, pool))
	}
}

// failing refuses the prefixes containing "bad".
type failing struct{ calls []string }

func (f *failing) DeletePrefix(_ context.Context, prefix string) (int, error) {
	f.calls = append(f.calls, prefix)
	if strings.Contains(prefix, "bad") {
		return 0, errors.New(strings.Repeat("e", 1500))
	}
	return 1, nil
}

// A failing delete bumps attempts and stores the (truncated) error, keeps not_before and the row, and
// does not stop the other rows nor repeat itself within the sweep; batches are drained.
func TestSweepFailure(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.Pool(t)
	notBefore := t0.Add(-time.Hour)
	bad := enqueue(t, pool, "ws/w/bad/", notBefore)
	for i := range 5 {
		enqueue(t, pool, "ws/w/"+string(rune('a'+i))+"/", notBefore.Add(time.Duration(i+1)*time.Second))
	}
	f := &failing{}
	n, err := attachments.SweepBatch(ctx, pool, f, t0, 2)
	if n != 5 || err == nil || !strings.Contains(err.Error(), "ws/w/bad/") {
		t.Fatalf("Sweep = %d, %v; want 5 and an error naming the prefix", n, err)
	}
	if len(f.calls) != 6 || f.calls[0] != "ws/w/bad/" {
		t.Fatalf("calls %v: want each row once, oldest first", f.calls)
	}
	var attempts int
	var lastErr string
	var nb time.Time
	if err := pool.QueryRow(ctx, `SELECT attempts, last_error, not_before FROM blob_deletion WHERE id = $1`, bad).Scan(&attempts, &lastErr, &nb); err != nil {
		t.Fatal(err)
	}
	if attempts != 1 || len(lastErr) != 1000 || !nb.Equal(notBefore) || rowCount(t, pool) != 1 {
		t.Fatalf("failed row: attempts %d, error length %d, not_before %v, rows %d", attempts, len(lastErr), nb, rowCount(t, pool))
	}
	// Retried by the next pass.
	if _, err := attachments.Sweep(ctx, pool, f, t0); err == nil {
		t.Fatal("the second Sweep should fail again")
	}
	if err := pool.QueryRow(ctx, `SELECT attempts FROM blob_deletion WHERE id = $1`, bad).Scan(&attempts); err != nil || attempts != 2 {
		t.Fatalf("attempts = %d, %v", attempts, err)
	}
}

// Run sweeps at once, wakes on pg_notify('tp_blobs') within a second (the ticker is far off), and
// returns nil when its context ends.
func TestLoopRun(t *testing.T) {
	pool, s := dbtest.Pool(t), newStore(t)
	// The loop's clock is the real one: the rows are due in the past.
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	l := attachments.NewLoop(pool, s, log, time.Now)

	putObject(t, s, "ws/w/start/o")
	enqueue(t, pool, "ws/w/start/", time.Now().Add(-time.Minute))

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- l.Run(ctx) }()
	waitFor(t, 5*time.Second, "the first pass", func() bool { return rowCount(t, pool) == 0 && !exists(t, s, "ws/w/start/o") })

	time.Sleep(500 * time.Millisecond) // the first pass is over and the connection listens
	putObject(t, s, "ws/w/woken/o")
	enqueue(t, pool, "ws/w/woken/", time.Now().Add(-time.Second))
	if _, err := pool.Exec(context.Background(), `SELECT pg_notify('tp_blobs', '')`); err != nil {
		t.Fatal(err)
	}
	waitFor(t, time.Second, "the wake-up", func() bool { return rowCount(t, pool) == 0 })
	if exists(t, s, "ws/w/woken/o") {
		t.Fatal("the woken prefix's object is still there")
	}

	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("Run = %v, want nil", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Run did not return")
	}
}

func waitFor(t *testing.T, d time.Duration, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(d)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

package main

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeReconcile fails its first fails calls; pingDown answers the ping with an error while true.
type fakeReconcile struct {
	mu       sync.Mutex
	calls    int
	fails    int
	pingDown bool
}

func (f *fakeReconcile) Reconcile(context.Context) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.calls <= f.fails {
		return errors.New("reconcile failed")
	}
	return nil
}

func (f *fakeReconcile) Ping(context.Context) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.pingDown {
		return errors.New("connection refused")
	}
	return nil
}

func (f *fakeReconcile) set(down bool) { f.mu.Lock(); f.pingDown = down; f.mu.Unlock() }
func (f *fakeReconcile) n() int        { f.mu.Lock(); defer f.mu.Unlock(); return f.calls }

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(time.Millisecond) {
		if cond() {
			return
		}
	}
	t.Fatal("condition not met within 5 s")
}

func TestReconcileBillingFatalWhenTheDatabaseAnswers(t *testing.T) {
	f := &fakeReconcile{fails: 1}
	wait, err := reconcileBilling(context.Background(), f, f, slog.New(slog.DiscardHandler), time.Millisecond)
	if err == nil || !strings.Contains(err.Error(), "billing reconcile") {
		t.Fatalf("err = %v, want the reconcile's failure", err)
	}
	wait()
}

// Deferred while the database is down; once it answers and the reconcile still fails, the retry logs an error and
// stops instead of retrying forever.
func TestReconcileBillingRetryStopsOnALiveFailure(t *testing.T) {
	f := &fakeReconcile{fails: 1000, pingDown: true}
	var logs syncBuf
	wait, err := reconcileBilling(context.Background(), f, f, slog.New(slog.NewTextHandler(&logs, nil)), time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return f.n() >= 3 })
	f.set(false)
	wait()
	n := f.n()
	time.Sleep(20 * time.Millisecond)
	if f.n() != n {
		t.Fatalf("calls went on after the stop: %d → %d", n, f.n())
	}
	if !strings.Contains(logs.String(), "level=ERROR") || !strings.Contains(logs.String(), "billing reconcile failed") {
		t.Fatalf("logs = %s, want an error", logs.String())
	}
}

func TestReconcileBillingRetrySucceeds(t *testing.T) {
	f := &fakeReconcile{fails: 3, pingDown: true}
	var logs syncBuf
	wait, err := reconcileBilling(context.Background(), f, f, slog.New(slog.NewTextHandler(&logs, nil)), time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	wait()
	if f.n() != 4 || !strings.Contains(logs.String(), "billing reconcile done") {
		t.Fatalf("calls = %d, logs = %s", f.n(), logs.String())
	}
}

// Shutdown stops the retry: wait returns once ctx ends.
func TestReconcileBillingRetryStopsOnShutdown(t *testing.T) {
	f := &fakeReconcile{fails: 1 << 30, pingDown: true}
	ctx, cancel := context.WithCancel(context.Background())
	wait, err := reconcileBilling(ctx, f, f, slog.New(slog.DiscardHandler), time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return f.n() >= 2 })
	cancel()
	done := make(chan struct{})
	go func() { wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the retry did not stop on shutdown")
	}
}

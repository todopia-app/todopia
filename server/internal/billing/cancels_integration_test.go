//go:build integration

package billing_test

import (
	"net/http"
	"strings"
	"testing"
	"time"
)

// queueCancel puts a deleted account's subscription in the outbox, as identity's account deletion does.
func (p *paid) queueCancel(sub string) {
	p.t.Helper()
	if _, err := p.pool.Exec(p.ctx, `INSERT INTO billing_cancel_outbox (paddle_subscription_id, not_before) VALUES ($1, $2)`,
		sub, p.clk.now()); err != nil {
		p.t.Fatal(err)
	}
}

func (p *paid) outbox() map[string]int {
	p.t.Helper()
	rows, err := p.pool.Query(p.ctx, `SELECT paddle_subscription_id, attempts FROM billing_cancel_outbox`)
	if err != nil {
		p.t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var id string
		var n int
		if err := rows.Scan(&id, &n); err != nil {
			p.t.Fatal(err)
		}
		out[id] = n
	}
	return out
}

// The drain cancels each queued subscription at Paddle at once (the account is gone) and empties the outbox.
func TestDrainCancelsCancelsImmediately(t *testing.T) {
	p := newPaid(t)
	p.queueCancel("sub_gone_1")
	p.queueCancel("sub_gone_2")
	n, err := p.svc.DrainCancels(p.ctx)
	if err != nil || n != 2 {
		t.Fatalf("DrainCancels = %d, %v; want 2, nil", n, err)
	}
	var paths []string
	for _, c := range p.paddle.seen() {
		if c.method == http.MethodPost && strings.HasSuffix(c.path, "/cancel") {
			paths = append(paths, c.path)
			if c.body["effective_from"] != "immediately" {
				t.Fatalf("cancel body = %v, want effective_from immediately", c.body)
			}
		}
	}
	if len(paths) != 2 || !strings.Contains(strings.Join(paths, ","), "/subscriptions/sub_gone_1/cancel") {
		t.Fatalf("cancels = %v", paths)
	}
	if left := p.outbox(); len(left) != 0 {
		t.Fatalf("outbox = %v, want empty", left)
	}
}

// Paddle's refusal (a 4xx but 429: already canceled, unknown) is logged at Error and dropped: a retry gets the same.
func TestDrainCancelsDropsRefusal(t *testing.T) {
	p := newPaid(t)
	p.queueCancel("sub_refused")
	p.paddle.failCancels, p.paddle.cancelStatus = 1, http.StatusBadRequest
	if _, err := p.svc.DrainCancels(p.ctx); err != nil {
		t.Fatal(err)
	}
	if left := p.outbox(); len(left) != 0 {
		t.Fatalf("outbox = %v, want the refused cancel dropped", left)
	}
	if logs := p.logs.String(); !strings.Contains(logs, "level=ERROR") || !strings.Contains(logs, "sub_refused") {
		t.Fatalf("logs = %s, want an error naming the subscription", logs)
	}
}

// A transient failure (5xx, 429, the network) stays queued with a backoff and is retried once due.
func TestDrainCancelsRetriesTransient(t *testing.T) {
	for _, status := range []int{http.StatusInternalServerError, http.StatusTooManyRequests} {
		p := newPaid(t)
		p.queueCancel("sub_retry")
		p.paddle.failCancels, p.paddle.cancelStatus = 1, status
		if _, err := p.svc.DrainCancels(p.ctx); err == nil {
			t.Fatalf("%d: DrainCancels = nil, want the transient error", status)
		}
		if left := p.outbox(); left["sub_retry"] != 1 {
			t.Fatalf("%d: outbox = %v, want sub_retry with one attempt", status, left)
		}
		// Not due yet: nothing is sent.
		before := len(p.paddle.to(http.MethodPost, "/subscriptions/sub_retry/cancel"))
		if n, err := p.svc.DrainCancels(p.ctx); err != nil || n != 0 {
			t.Fatalf("%d: early drain = %d, %v", status, n, err)
		}
		if after := len(p.paddle.to(http.MethodPost, "/subscriptions/sub_retry/cancel")); after != before {
			t.Fatalf("%d: a cancel was sent before its backoff", status)
		}
		p.clk.add(time.Hour)
		if n, err := p.svc.DrainCancels(p.ctx); err != nil || n != 1 {
			t.Fatalf("%d: retry = %d, %v", status, n, err)
		}
		if left := p.outbox(); len(left) != 0 {
			t.Fatalf("%d: outbox = %v, want empty after the retry", status, left)
		}
	}
}

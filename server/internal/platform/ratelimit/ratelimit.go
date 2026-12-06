// Package ratelimit provides keyed in-memory token buckets on an injected clock.
package ratelimit

import (
	"sync"
	"time"
)

const (
	idleAfter     = time.Hour
	sweepInterval = time.Minute
)

// Rule describes one limit: Burst tokens, refilled evenly over Per.
type Rule struct {
	Name  string
	Burst int
	Per   time.Duration
}

// Check applies a Rule to one key (an IP, an email, ...).
type Check struct {
	Rule Rule
	Key  string
}

type bucketID struct{ rule, key string }

type bucket struct {
	tokens float64
	last   time.Time
	rule   Rule // for the sweep's fullness check
}

// Limiter holds the buckets. It is safe for concurrent use.
type Limiter struct {
	now       func() time.Time
	mu        sync.Mutex
	buckets   map[bucketID]*bucket
	lastSweep time.Time
}

// New returns an empty Limiter that reads time from now.
func New(now func() time.Time) *Limiter {
	return &Limiter{now: now, buckets: make(map[bucketID]*bucket), lastSweep: now()}
}

// rate is tokens per nanosecond.
func rate(r Rule) float64 { return float64(r.Burst) / float64(r.Per) }

// level is the token count of b at now, capped at the rule's burst. A missing
// bucket is full.
func level(b *bucket, r Rule, now time.Time) float64 {
	if b == nil {
		return float64(r.Burst)
	}
	t := b.tokens + float64(now.Sub(b.last))*rate(r)
	if max := float64(r.Burst); t > max {
		return max
	}
	return t
}

// wait is how long until a bucket at tokens holds one whole token.
func wait(tokens float64, r Rule) time.Duration {
	if tokens >= 1 {
		return 0
	}
	return time.Duration((1 - tokens) / rate(r))
}

// Allow consumes one token from every check's bucket, or from none: if any
// bucket is empty it returns false and the longest wait among the empty ones.
// A denied call does not consume, but it counts as activity for the idle sweep.
func (l *Limiter) Allow(checks ...Check) (ok bool, retryAfter time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.sweep(now)

	levels := make([]float64, len(checks))
	for i, c := range checks {
		id := bucketID{c.Rule.Name, c.Key}
		levels[i] = level(l.buckets[id], c.Rule, now)
		if w := wait(levels[i], c.Rule); w > retryAfter {
			retryAfter = w
		}
	}
	denied := retryAfter > 0
	for i, c := range checks {
		id := bucketID{c.Rule.Name, c.Key}
		b := l.buckets[id]
		if b == nil {
			b = &bucket{rule: c.Rule}
			l.buckets[id] = b
		}
		b.tokens, b.last = levels[i], now
		if !denied {
			b.tokens--
		}
	}
	return !denied, retryAfter
}

// Has reports whether Allow(c) would pass now, without consuming or touching
// any bucket.
func (l *Limiter) Has(c Check) (ok bool, retryAfter time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	w := wait(level(l.buckets[bucketID{c.Rule.Name, c.Key}], c.Rule, l.now()), c.Rule)
	return w == 0, w
}

// Refund gives one token back to every check's bucket, capped at Burst. Use it
// to undo an Allow whose work did not happen (for example a failed email send).
func (l *Limiter) Refund(checks ...Check) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	for _, c := range checks {
		b := l.buckets[bucketID{c.Rule.Name, c.Key}]
		if b == nil {
			continue // a missing bucket is already full
		}
		b.tokens, b.last = level(b, c.Rule, now)+1, now
		if max := float64(c.Rule.Burst); b.tokens > max {
			b.tokens = max
		}
	}
}

// sweep drops buckets that have been idle for an hour and are full again, at
// most once a minute. A dropped bucket is a full one, so dropping changes no
// decision; a rule that refills more slowly than an hour (e.g. 3 / 24 h) keeps
// its bucket until it is full. Callers hold l.mu.
func (l *Limiter) sweep(now time.Time) {
	if now.Sub(l.lastSweep) < sweepInterval {
		return
	}
	l.lastSweep = now
	for id, b := range l.buckets {
		if now.Sub(b.last) >= idleAfter && level(b, b.rule, now) >= float64(b.rule.Burst) {
			delete(l.buckets, id)
		}
	}
}

// size is the number of live buckets (tests).
func (l *Limiter) size() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.buckets)
}

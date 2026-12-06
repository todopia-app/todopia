package ratelimit

import (
	"testing"
	"time"
)

type clock struct{ t time.Time }

func (c *clock) now() time.Time          { return c.t }
func (c *clock) advance(d time.Duration) { c.t = c.t.Add(d) }

func newClock() *clock { return &clock{t: time.Date(2026, 11, 12, 10, 0, 0, 0, time.UTC)} }

var perMinute = Rule{Name: "test-minute", Burst: 1, Per: time.Minute}

func TestBurstThenRefill(t *testing.T) {
	c := newClock()
	l := New(c.now)
	chk := Check{Rule: perMinute, Key: "a"}

	if ok, _ := l.Allow(chk); !ok {
		t.Fatal("first Allow must pass")
	}
	ok, retry := l.Allow(chk)
	if ok {
		t.Fatal("second Allow must be denied")
	}
	if retry < 59*time.Second || retry > 60*time.Second {
		t.Fatalf("retryAfter = %v, want about 60s", retry)
	}
	c.advance(60 * time.Second)
	if ok, _ := l.Allow(chk); !ok {
		t.Fatal("Allow after a full refill period must pass")
	}
}

func TestPartialRefill(t *testing.T) {
	c := newClock()
	l := New(c.now)
	chk := Check{Rule: Rule{Name: "r", Burst: 5, Per: time.Hour}, Key: "a"}
	for i := 0; i < 5; i++ {
		if ok, _ := l.Allow(chk); !ok {
			t.Fatalf("Allow %d must pass", i)
		}
	}
	if ok, _ := l.Allow(chk); ok {
		t.Fatal("burst exhausted")
	}
	c.advance(12 * time.Minute) // one token (Per/Burst)
	if ok, _ := l.Allow(chk); !ok {
		t.Fatal("one token must have refilled")
	}
	if ok, _ := l.Allow(chk); ok {
		t.Fatal("only one token must have refilled")
	}
}

func TestKeysAndRulesAreIndependent(t *testing.T) {
	l := New(newClock().now)
	if ok, _ := l.Allow(Check{Rule: perMinute, Key: "a"}); !ok {
		t.Fatal("a")
	}
	if ok, _ := l.Allow(Check{Rule: perMinute, Key: "b"}); !ok {
		t.Fatal("another key has its own bucket")
	}
	other := Rule{Name: "other", Burst: 1, Per: time.Minute}
	if ok, _ := l.Allow(Check{Rule: other, Key: "a"}); !ok {
		t.Fatal("another rule has its own bucket")
	}
}

func TestAllowIsAllOrNothing(t *testing.T) {
	c := newClock()
	l := New(c.now)
	first := Check{Rule: Rule{Name: "first", Burst: 3, Per: time.Minute}, Key: "k"}
	second := Check{Rule: perMinute, Key: "k"}

	if ok, _ := l.Allow(second); !ok { // exhaust the second
		t.Fatal("setup")
	}
	ok, retry := l.Allow(first, second)
	if ok {
		t.Fatal("must be denied while the second check is exhausted")
	}
	if retry <= 0 {
		t.Fatalf("retryAfter = %v, want > 0", retry)
	}
	// The first bucket must still hold its full burst of 3.
	for i := 0; i < 3; i++ {
		if ok, _ := l.Allow(first); !ok {
			t.Fatalf("first bucket lost a token on the denied call (Allow %d)", i)
		}
	}
}

func TestDeniedRetryAfterIsTheLongestWait(t *testing.T) {
	l := New(newClock().now)
	short := Check{Rule: Rule{Name: "short", Burst: 1, Per: time.Minute}, Key: "k"}
	long := Check{Rule: Rule{Name: "long", Burst: 1, Per: time.Hour}, Key: "k"}
	l.Allow(short, long)
	_, retry := l.Allow(short, long)
	if retry < 59*time.Minute {
		t.Fatalf("retryAfter = %v, want about 1h", retry)
	}
}

func TestHasDoesNotConsume(t *testing.T) {
	l := New(newClock().now)
	chk := Check{Rule: perMinute, Key: "a"}
	for i := 0; i < 3; i++ {
		if ok, _ := l.Has(chk); !ok {
			t.Fatalf("Has %d must report available", i)
		}
	}
	if ok, _ := l.Allow(chk); !ok {
		t.Fatal("Has must not have consumed the token")
	}
	ok, retry := l.Has(chk)
	if ok || retry <= 0 {
		t.Fatalf("Has after exhaustion = %v, %v; want false, > 0", ok, retry)
	}
}

func TestRefundCapsAtBurst(t *testing.T) {
	l := New(newClock().now)
	chk := Check{Rule: Rule{Name: "r", Burst: 2, Per: time.Hour}, Key: "a"}

	l.Allow(chk)
	l.Refund(chk)
	l.Refund(chk) // already full: must not exceed Burst
	for i := 0; i < 2; i++ {
		if ok, _ := l.Allow(chk); !ok {
			t.Fatalf("Allow %d must pass", i)
		}
	}
	if ok, _ := l.Allow(chk); ok {
		t.Fatal("refund must not raise the bucket above Burst")
	}
}

func TestRefundRestoresAToken(t *testing.T) {
	l := New(newClock().now)
	chk := Check{Rule: perMinute, Key: "a"}
	l.Allow(chk)
	l.Refund(chk)
	if ok, _ := l.Allow(chk); !ok {
		t.Fatal("refunded token must be usable")
	}
}

func TestIdleBucketsSwept(t *testing.T) {
	c := newClock()
	l := New(c.now)
	l.Allow(Check{Rule: perMinute, Key: "a"}, Check{Rule: perMinute, Key: "b"})
	if n := l.size(); n != 2 {
		t.Fatalf("size = %d, want 2", n)
	}
	c.advance(time.Hour)
	l.Allow(Check{Rule: perMinute, Key: "c"}) // triggers the lazy sweep
	if n := l.size(); n != 1 {
		t.Fatalf("size after sweep = %d, want 1 (only c)", n)
	}
}

func TestSweepRunsAtMostOncePerMinute(t *testing.T) {
	c := newClock()
	l := New(c.now)
	l.Allow(Check{Rule: perMinute, Key: "a"}) // sweep at t0 (nothing to drop)
	c.advance(time.Hour)
	l.Allow(Check{Rule: perMinute, Key: "b"}) // sweeps a
	c.advance(30 * time.Second)
	l.Allow(Check{Rule: perMinute, Key: "c"})
	if n := l.size(); n != 2 {
		t.Fatalf("size = %d, want 2 (b, c)", n)
	}
}

// A rule slower than the idle hour keeps its (non-full) bucket, so an hour of quiet does not
// reset the limit.
func TestSweepKeepsBucketsUntilFull(t *testing.T) {
	c := newClock()
	l := New(c.now)
	daily := Check{Rule: Rule{Name: "daily", Burst: 3, Per: 24 * time.Hour}, Key: "a"}
	for i := 0; i < 3; i++ {
		l.Allow(daily)
	}
	c.advance(2 * time.Hour)
	l.Allow(Check{Rule: perMinute, Key: "b"}) // triggers the lazy sweep
	if ok, _ := l.Has(daily); ok {
		t.Fatal("an idle, still-empty daily bucket was swept (limit reset)")
	}
	c.advance(24 * time.Hour)
	l.Allow(Check{Rule: perMinute, Key: "c"}) // b is full and idle too
	if n := l.size(); n != 1 {
		t.Fatalf("size after the daily bucket refilled = %d, want 1 (only c)", n)
	}
}

package hub

import (
	"testing"

	"github.com/google/uuid"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

func ch(ids ...uint64) []*pb.Change {
	var out []*pb.Change
	for _, id := range ids {
		out = append(out, &pb.Change{SyncId: id})
	}
	return out
}

func TestPublishFanout(t *testing.T) {
	h := New(4)
	ws, other := uuid.New(), uuid.New()
	a, ua := h.Subscribe(ws)
	b, ub := h.Subscribe(ws)
	o, uo := h.Subscribe(other)
	defer ua()
	defer ub()
	defer uo()

	h.Publish(ws, ch(5, 6))
	for _, s := range []*Sub{a, b} {
		d := <-s.C
		if d.WorkspaceId != ws.String() || d.FromSyncId != 4 || d.ToSyncId != 6 || len(d.Changes) != 2 {
			t.Fatalf("delta = %v", d)
		}
	}
	select {
	case d := <-o.C:
		t.Fatalf("other workspace got %v", d)
	default:
	}

	ub()
	ub() // idempotent
	h.Publish(ws, ch(7))
	if d := <-a.C; d.ToSyncId != 7 {
		t.Fatalf("delta = %v", d)
	}
	select {
	case d := <-b.C:
		t.Fatalf("unsubscribed got %v", d)
	default:
	}
	h.Publish(ws, nil) // no-op
}

func TestOverflowSignals(t *testing.T) {
	h := New(2)
	ws := uuid.New()
	slow, us := h.Subscribe(ws)
	fast, uf := h.Subscribe(ws)
	defer us()
	defer uf()

	for i := uint64(1); i <= 3; i++ {
		h.Publish(ws, ch(i))
		<-fast.C // fast keeps up
		select {
		case <-slow.Overflowed():
			if i != 3 {
				t.Fatalf("overflowed early at %d", i)
			}
		default:
			if i == 3 {
				t.Fatal("not overflowed after 3 publishes with buffer 2")
			}
		}
	}
	h.Publish(ws, ch(4)) // slow is already dropped: must not panic (double close)
	if d := <-fast.C; d.ToSyncId != 4 {
		t.Fatalf("fast delta = %v", d)
	}
	select {
	case <-fast.Overflowed():
		t.Fatal("fast subscriber overflowed")
	default:
	}
	if n := len(slow.C); n != 2 {
		t.Fatalf("slow buffered %d, want the 2 delivered before overflow", n)
	}
}

func isClosed(c <-chan struct{}) bool {
	select {
	case <-c:
		return true
	default:
		return false
	}
}

func TestCloseSessions(t *testing.T) {
	h := New(1)
	a, b := uuid.New(), uuid.New()
	s1, s2 := []byte("session-1"), []byte("session-2")
	a1, ua1 := h.Register(a, s1)
	a2, ua2 := h.Register(a, s2)
	a2b, ua2b := h.Register(a, s2) // a second socket of the same session
	b1, ub1 := h.Register(b, []byte("session-b"))
	defer ua1()
	defer ub1()

	if n := h.CloseSessions(a, s1); n != 2 {
		t.Fatalf("CloseSessions = %d, want 2", n)
	}
	if isClosed(a1) || !isClosed(a2) || !isClosed(a2b) || isClosed(b1) {
		t.Fatalf("closed: a1=%v a2=%v a2b=%v b1=%v", isClosed(a1), isClosed(a2), isClosed(a2b), isClosed(b1))
	}
	// Closed registrations are gone: neither counted nor closed twice.
	if n := h.CloseSessions(a, s1); n != 0 {
		t.Fatalf("second CloseSessions = %d, want 0", n)
	}
	ua2()
	ua2()
	ua2b()

	// keep nil keeps none.
	if n := h.CloseSessions(a, nil); n != 1 || !isClosed(a1) {
		t.Fatalf("CloseSessions(nil) = %d, a1 closed=%v", n, isClosed(a1))
	}
	if isClosed(b1) {
		t.Fatal("other user's connection closed")
	}
}

func TestCloseSession(t *testing.T) {
	h := New(1)
	a := uuid.New()
	s1, s2 := []byte("session-1"), []byte("session-2")
	c1, u1 := h.Register(a, s1)
	c2, u2 := h.Register(a, s2)
	defer u2()
	if n := h.CloseSession(s1); n != 1 || !isClosed(c1) || isClosed(c2) {
		t.Fatalf("CloseSession = %d c1=%v c2=%v", n, isClosed(c1), isClosed(c2))
	}
	if n := h.CloseSession(s1); n != 0 {
		t.Fatalf("second CloseSession = %d", n)
	}
	u1() // after close: a no-op
	u1()
}

func TestUnregisterIdempotent(t *testing.T) {
	h := New(1)
	a := uuid.New()
	s := []byte("session")
	c, u := h.Register(a, s)
	u()
	u()
	if n := h.CloseSessions(a, nil); n != 0 || isClosed(c) {
		t.Fatalf("unregistered connection closed: n=%d closed=%v", n, isClosed(c))
	}
	if n := h.CloseSession(s); n != 0 {
		t.Fatalf("CloseSession after unregister = %d", n)
	}
	if len(h.conns) != 0 || len(h.sessions) != 0 {
		t.Fatalf("registry not empty: %d users, %d sessions", len(h.conns), len(h.sessions))
	}
}

func TestHubReset(t *testing.T) {
	h := New(4)
	ws, other := uuid.New(), uuid.New()
	a, ua := h.Subscribe(ws)
	b, ub := h.Subscribe(ws)
	o, uo := h.Subscribe(other)
	defer ua()
	defer ub()
	defer uo()

	h.Reset(ws)
	if !isClosed(a.Reset()) || !isClosed(b.Reset()) {
		t.Fatalf("reset: a=%v b=%v", isClosed(a.Reset()), isClosed(b.Reset()))
	}
	if isClosed(o.Reset()) || isClosed(o.Overflowed()) {
		t.Fatal("a subscriber of another workspace was reset")
	}
	if isClosed(a.Overflowed()) {
		t.Fatal("a reset subscriber overflowed")
	}
	// A reset subscriber is dropped: it gets no more deltas; the other workspace still does.
	if n := h.Subscribers(ws); n != 0 {
		t.Fatalf("subscribers after reset = %d", n)
	}
	h.Publish(ws, ch(9))
	if len(a.C) != 0 {
		t.Fatal("a reset subscriber got a delta")
	}
	h.Reset(ws) // a second reset must not panic (double close)
	ua()        // unsubscribing after the reset is a no-op

	// A later subscriber is unaffected by the earlier reset.
	l, ul := h.Subscribe(ws)
	defer ul()
	if isClosed(l.Reset()) {
		t.Fatal("a later subscriber starts reset")
	}
	h.Publish(other, ch(3))
	if d := <-o.C; d.ToSyncId != 3 {
		t.Fatalf("other delta = %v", d)
	}
}

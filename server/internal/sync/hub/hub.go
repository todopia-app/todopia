// Package hub is the in-process fan-out of committed changes to WebSocket
// subscribers, and the registry of open WebSocket connections by session.
//
// Contract: Publish is called by the sync engine AFTER commit, while the engine
// holds the workspace's mutex. It therefore never blocks (every send is
// non-blocking) and never calls back into the engine. A subscriber whose buffer
// is full is marked overflowed and dropped; it must reconnect and catch up.
// Reset (the server's bulk writes, ADR 0037) is called the same way instead of
// Publish: it signals and drops every current subscriber of the workspace, which
// must re-bootstrap.
//
// The connection registry (Register, CloseSessions, CloseSession) is separate
// from the subscriptions: a revoked session's connections are signalled to
// close, whatever they subscribed to.
package hub

import (
	"bytes"
	"sync"

	"github.com/google/uuid"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Sub is one subscription to a workspace's deltas.
type Sub struct {
	// C delivers deltas in publish order. It is never closed; stop reading
	// after Overflowed or Reset fires or after unsubscribing.
	C <-chan *pb.Delta

	c         chan *pb.Delta
	overflow  chan struct{}
	once      sync.Once
	reset     chan struct{}
	resetOnce sync.Once
}

// Overflowed is closed (once) when the subscriber's buffer filled up and it was
// dropped from the hub.
func (s *Sub) Overflowed() <-chan struct{} { return s.overflow }

// Reset is closed (once) when Hub.Reset reset the subscriber's workspace: the
// subscriber was dropped from the hub and its client must re-bootstrap.
func (s *Sub) Reset() <-chan struct{} { return s.reset }

// Hub fans deltas out per workspace and tracks connections per session.
type Hub struct {
	buf  int
	mu   sync.Mutex
	subs map[uuid.UUID]map[*Sub]struct{}

	// regMu guards the connection registry; it is separate from mu so a
	// revocation never contends with Publish.
	regMu    sync.Mutex
	conns    map[uuid.UUID]map[*conn]struct{} // by user
	sessions map[string]map[*conn]struct{}    // by token hash
}

// conn is one registered connection.
type conn struct {
	user    uuid.UUID
	hash    []byte
	revoked chan struct{}
}

// New returns a Hub whose subscribers buffer bufferFrames deltas (min 1).
func New(bufferFrames int) *Hub {
	if bufferFrames < 1 {
		bufferFrames = 1
	}
	return &Hub{
		buf: bufferFrames, subs: map[uuid.UUID]map[*Sub]struct{}{},
		conns: map[uuid.UUID]map[*conn]struct{}{}, sessions: map[string]map[*conn]struct{}{},
	}
}

// Register records a connection authenticated by the session whose token
// hashes to tokenHash. revoked is closed (once) when CloseSessions or
// CloseSession revokes it; unregister removes it and is safe to call more than
// once, also after revocation.
func (h *Hub) Register(userID uuid.UUID, tokenHash []byte) (revoked <-chan struct{}, unregister func()) {
	c := &conn{user: userID, hash: bytes.Clone(tokenHash), revoked: make(chan struct{})}
	h.regMu.Lock()
	add(h.conns, userID, c)
	add(h.sessions, string(c.hash), c)
	h.regMu.Unlock()
	return c.revoked, func() {
		h.regMu.Lock()
		h.unregisterLocked(c)
		h.regMu.Unlock()
	}
}

// CloseSessions revokes every registered connection of userID except those of
// the session whose token hashes to keep (nil keeps none). It returns how many
// it revoked.
func (h *Hub) CloseSessions(userID uuid.UUID, keep []byte) int {
	h.regMu.Lock()
	defer h.regMu.Unlock()
	n := 0
	for c := range h.conns[userID] {
		if keep != nil && bytes.Equal(c.hash, keep) {
			continue
		}
		h.revokeLocked(c)
		n++
	}
	return n
}

// CloseSession revokes every registered connection of the session whose token
// hashes to tokenHash and returns how many it revoked.
func (h *Hub) CloseSession(tokenHash []byte) int {
	h.regMu.Lock()
	defer h.regMu.Unlock()
	n := 0
	for c := range h.sessions[string(tokenHash)] {
		h.revokeLocked(c)
		n++
	}
	return n
}

// revokeLocked signals c and drops it, so it is neither revoked nor counted
// again. Deleting from the map being ranged over is safe in Go.
func (h *Hub) revokeLocked(c *conn) {
	close(c.revoked)
	h.unregisterLocked(c)
}

func (h *Hub) unregisterLocked(c *conn) {
	drop(h.conns, c.user, c)
	drop(h.sessions, string(c.hash), c)
}

func add[K comparable](m map[K]map[*conn]struct{}, k K, c *conn) {
	set := m[k]
	if set == nil {
		set = map[*conn]struct{}{}
		m[k] = set
	}
	set[c] = struct{}{}
}

func drop[K comparable](m map[K]map[*conn]struct{}, k K, c *conn) {
	set := m[k]
	delete(set, c)
	if len(set) == 0 {
		delete(m, k)
	}
}

// Subscribe registers a subscriber for ws. The returned func unsubscribes and
// is safe to call more than once.
func (h *Hub) Subscribe(ws uuid.UUID) (*Sub, func()) {
	c := make(chan *pb.Delta, h.buf)
	s := &Sub{C: c, c: c, overflow: make(chan struct{}), reset: make(chan struct{})}
	h.mu.Lock()
	m := h.subs[ws]
	if m == nil {
		m = map[*Sub]struct{}{}
		h.subs[ws] = m
	}
	m[s] = struct{}{}
	h.mu.Unlock()
	return s, func() { h.remove(ws, s) }
}

func (h *Hub) remove(ws uuid.UUID, s *Sub) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.removeLocked(ws, s)
}

func (h *Hub) removeLocked(ws uuid.UUID, s *Sub) {
	m := h.subs[ws]
	delete(m, s)
	if len(m) == 0 {
		delete(h.subs, ws)
	}
}

// Publish sends one Delta covering changes (ascending, contiguous sync_ids) to
// every subscriber of ws. It never blocks. The Delta is shared between
// subscribers and must be treated as read-only.
func (h *Hub) Publish(ws uuid.UUID, changes []*pb.Change) {
	if len(changes) == 0 {
		return
	}
	d := &pb.Delta{
		WorkspaceId: ws.String(),
		FromSyncId:  changes[0].SyncId - 1,
		ToSyncId:    changes[len(changes)-1].SyncId,
		Changes:     changes,
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.subs[ws] {
		select {
		case s.c <- d:
		default:
			s.once.Do(func() { close(s.overflow) })
			h.removeLocked(ws, s)
		}
	}
}

// Reset closes the Reset channel of every current subscriber of ws and drops
// them (they get no more deltas). It never blocks. A later subscriber is not
// affected; it finds the workspace's reset floor through Pull instead.
func (h *Hub) Reset(ws uuid.UUID) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.subs[ws] {
		s.resetOnce.Do(func() { close(s.reset) })
		h.removeLocked(ws, s)
	}
}

// Subscribers returns the number of live subscriptions to ws.
func (h *Hub) Subscribers(ws uuid.UUID) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.subs[ws])
}

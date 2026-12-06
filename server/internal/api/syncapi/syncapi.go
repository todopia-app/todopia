// Package syncapi exposes the sync engine over the network: the WebSocket
// session (/sync/ws) and the protobuf HTTP fallback (/sync/push, /sync/pull,
// /sync/bootstrap, /sync/archive). Handlers decode, call the engine or hub, and encode; every
// rule lives in lower blocks.
package syncapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/identity/session"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/hub"
)

// paymentProtocol is the first protocol version whose clients know REJECT_CODE_PAYMENT_REQUIRED and
// hold such a mutation (ADR 0064). An older client would roll it back, so a push of its that gets the
// code is answered with UpgradeRequired{min: paymentProtocol} (426 on HTTP) instead of a push result.
const paymentProtocol uint32 = 9

// paymentRequired reports whether a push result refuses a mutation for want of access.
func paymentRequired(res []*pb.MutationResult) bool {
	for _, r := range res {
		if r.GetReject().GetCode() == pb.RejectCode_REJECT_CODE_PAYMENT_REQUIRED {
			return true
		}
	}
	return false
}

// DefaultIdleTimeout is how long a WebSocket may stay silent before the server
// closes it. Clients ping every 25 s.
const DefaultIdleTimeout = 60 * time.Second

// Deps are the collaborators of the sync endpoints.
type Deps struct {
	Engine *engine.Engine
	Hub    *hub.Hub
	// Sessions re-checks a WebSocket's session right after it registered with
	// the hub, so a revocation that committed during the handshake is caught.
	Sessions *session.Store
	// PublicOrigin is the only Origin accepted on the WebSocket upgrade; a
	// request without an Origin header (non-browser client) is allowed.
	PublicOrigin string
	Log          *slog.Logger
	// IdleTimeout closes a WebSocket with no client frame for this long
	// (default DefaultIdleTimeout).
	IdleTimeout time.Duration

	// Limits, when non-nil, rate-limits GET /sync/archive per user (archiveRule); nil means no
	// limit. cmd/server passes the process's one limiter.
	Limits *ratelimit.Limiter

	// OnConnect, when non-nil, hears every workspace a WebSocket's Hello subscribed to, after the
	// HelloAck, on its own goroutine (it never holds the socket up): cmd/server wires the calendars
	// loop, which refreshes a returning person's stale calendars (spec 2026-11-27 §6.4), so sync
	// imports nothing of calendars.
	OnConnect func(ctx context.Context, ws, user uuid.UUID)

	// Life, when non-nil, tracks open WebSockets so a server shutdown can send
	// them GoingAway and wait for their handlers (http.Server.Shutdown does
	// not touch hijacked connections).
	Life *Lifecycle

	// writeGate, when non-nil, makes the WebSocket writer wait for a receive
	// before each frame. Tests close it to release the writer.
	writeGate chan struct{}
	// afterUpgrade, when non-nil, runs between websocket.Accept and
	// Hub.Register. Tests revoke the session in it to exercise the re-check.
	afterUpgrade func()
}

// Register mounts the sync routes on mux, all behind session.Require and noStore.
func Register(mux *http.ServeMux, d Deps) {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.IdleTimeout <= 0 {
		d.IdleTimeout = DefaultIdleTimeout
	}
	h := &d
	route := func(f http.HandlerFunc) http.Handler { return noStore(session.Require(f)) }
	mux.Handle("GET /sync/ws", route(h.serveWS))
	mux.Handle("POST /sync/push", route(h.httpPush))
	mux.Handle("GET /sync/pull", route(h.httpPull))
	mux.Handle("GET /sync/bootstrap", route(h.httpBootstrap))
	mux.Handle("GET /sync/archive", route(h.httpArchive))
}

// noStore marks every sync response, errors included, as never to be stored: a bootstrap or a
// pull page is the user's data, and a client's HTTP cache (URLSession's URLCache.shared on iOS
// keeps it in Library/Caches) would outlive a sign-out.
func noStore(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

// DefaultMaxSockets caps the open WebSockets of the process, sized for the one CX23 (4 GB) with
// room left for the rest of the server.
const DefaultMaxSockets = 4000

// DefaultMaxSocketsPerUser caps one person's open WebSockets: their tabs plus their devices.
const DefaultMaxSocketsPerUser = 16

// The reasons enter refuses a connection.
var (
	errShuttingDown       = errors.New("syncapi: shutting down")
	errTooManySockets     = errors.New("syncapi: too many sockets")
	errTooManyUserSockets = errors.New("syncapi: too many sockets for the user")
)

// Lifecycle ties WebSocket connections to the server's shutdown and caps their number, in total
// and per user.
type Lifecycle struct {
	ctx     context.Context
	cancel  context.CancelFunc
	total   int // cap on active
	perUser int // cap on each entry of users
	mu      sync.Mutex
	closed  bool
	active  int
	users   map[uuid.UUID]int // open sockets per user; no zero entries
	wg      sync.WaitGroup
}

// NewLifecycle returns a running Lifecycle with the default caps.
func NewLifecycle() *Lifecycle {
	return newLifecycleLimits(DefaultMaxSockets, DefaultMaxSocketsPerUser)
}

// newLifecycleLimits returns a running Lifecycle that admits at most total sockets, perUser of
// them for one user.
func newLifecycleLimits(total, perUser int) *Lifecycle {
	ctx, cancel := context.WithCancel(context.Background())
	return &Lifecycle{ctx: ctx, cancel: cancel, total: total, perUser: perUser, users: map[uuid.UUID]int{}}
}

// enter registers a connection of user; it refuses one once shutdown has begun
// (errShuttingDown) or when a cap is reached (errTooManySockets, errTooManyUserSockets).
// Every nil return must be paired with leave(user).
func (l *Lifecycle) enter(user uuid.UUID) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	switch {
	case l.closed:
		return errShuttingDown
	case l.active >= l.total:
		return errTooManySockets
	case l.users[user] >= l.perUser:
		return errTooManyUserSockets
	}
	l.active++
	l.users[user]++
	l.wg.Add(1)
	return nil
}

func (l *Lifecycle) leave(user uuid.UUID) {
	l.mu.Lock()
	l.active--
	if l.users[user]--; l.users[user] <= 0 {
		delete(l.users, user)
	}
	l.mu.Unlock()
	l.wg.Done()
}

func (l *Lifecycle) count() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.active
}

// Shutdown refuses new connections, closes open ones with StatusGoingAway and
// waits for their handlers to return or ctx to expire.
func (l *Lifecycle) Shutdown(ctx context.Context) error {
	l.mu.Lock()
	l.closed = true
	l.mu.Unlock()
	l.cancel()
	done := make(chan struct{})
	go func() { l.wg.Wait(); close(done) }()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

package syncapi

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"

	"todopia/server/internal/identity/session"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/protocol"
)

const (
	writeTimeout  = 30 * time.Second
	closeWait     = 10 * time.Second
	outFrames     = 64
	maxSubs       = 32
	maxCloseBytes = 120  // websocket close reasons are limited to 123 bytes
	retryAfterCap = "30" // seconds; the Retry-After of an upgrade refused by a socket cap
)

// closeErr ends the connection with a WebSocket close status.
type closeErr struct {
	code   websocket.StatusCode
	reason string
}

func (e *closeErr) Error() string { return "close: " + e.reason }

var errInternal = &closeErr{websocket.StatusInternalError, "internal error"}

// statusUnauthenticated is the application close code for a revoked session;
// clients treat it like an HTTP 401.
const statusUnauthenticated websocket.StatusCode = 4401

var errUnauthenticated = &closeErr{statusUnauthenticated, "unauthenticated"}

// item is one entry of the writer queue: a frame, or (closing) the close
// handshake that ends the connection after all earlier frames.
type item struct {
	msg *pb.ServerMessage
	end *closeErr
}

type conn struct {
	d    *Deps
	c    *websocket.Conn
	user uuid.UUID
	ctx  context.Context
	stop context.CancelFunc

	out     chan item
	closeCh chan *closeErr // out-of-band close (slow consumer); the writer honours it between frames
	done    chan struct{}  // closed when the writer exits
	subs    sync.WaitGroup // followers and the revocation watcher
	helloed bool
	// protocol is the version the client's Hello announced (a supported one: set after the check).
	protocol uint32
}

func (d *Deps) serveWS(w http.ResponseWriter, r *http.Request) {
	// The library's own origin check would compare against the Host header;
	// the contract here is Origin == TP_PUBLIC_ORIGIN (or absent), so skip it
	// and enforce ours before upgrading.
	if o := r.Header.Get("Origin"); o != "" && o != d.PublicOrigin {
		http.Error(w, "forbidden origin", http.StatusForbidden)
		return
	}
	// session.Require wraps this handler, so the session is known before the upgrade.
	info, _ := session.Current(r.Context())
	if l := d.Life; l != nil {
		switch err := l.enter(info.UserID); {
		case errors.Is(err, errShuttingDown):
			http.Error(w, "shutting down", http.StatusServiceUnavailable)
			return
		case err != nil: // a cap: the client retries after its backoff
			w.Header().Set("Retry-After", retryAfterCap)
			http.Error(w, "too many connections", http.StatusServiceUnavailable)
			return
		}
		defer l.leave(info.UserID)
	}
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
		CompressionMode:    websocket.CompressionDisabled,
	})
	if err != nil {
		return // Accept already answered
	}
	c.SetReadLimit(protocol.MaxFrame)
	if d.afterUpgrade != nil {
		d.afterUpgrade()
	}
	revoked, unregister := d.Hub.Register(info.UserID, info.TokenHash)
	defer unregister()
	ctx, stop := context.WithCancel(r.Context())
	cn := &conn{
		d: d, c: c, user: info.UserID, ctx: ctx, stop: stop,
		out: make(chan item, outFrames), closeCh: make(chan *closeErr, 1), done: make(chan struct{}),
	}
	if l := d.Life; l != nil {
		defer context.AfterFunc(l.ctx, func() { cn.fail(&closeErr{websocket.StatusGoingAway, "server shutting down"}) })()
	}
	go cn.writer()
	cn.subs.Go(func() {
		select {
		case <-revoked:
			cn.fail(errUnauthenticated)
		case <-ctx.Done():
		}
	})
	// A revocation commits before it closes sockets, so one that committed
	// before Register found nothing to close: the row must still exist now.
	ok, err := d.Sessions.Exists(ctx, info.TokenHash)
	switch {
	case err != nil:
		cn.shutdown(cn.internal("session check", err))
	case !ok:
		cn.shutdown(errUnauthenticated)
	default:
		cn.shutdown(cn.readLoop(r.Context()))
	}
}

// shutdown ends the connection after the read loop returned err. A closeErr or
// an undecodable frame is answered with a close frame (queued behind pending
// frames); transport errors, peer closes and idle timeouts just tear down.
func (cn *conn) shutdown(err error) {
	var ce *closeErr
	var de *protocol.DecodeError
	switch {
	case errors.As(err, &ce):
	case errors.As(err, &de):
		ce = &closeErr{websocket.StatusUnsupportedData, "invalid frame"}
	}
	if ce != nil {
		cn.queueClose(ce)
		select {
		case <-cn.done:
		case <-time.After(closeWait):
		}
	}
	cn.stop()
	<-cn.done
	_ = cn.c.CloseNow()
	cn.subs.Wait()
}

func (cn *conn) queueClose(ce *closeErr) {
	select {
	case cn.out <- item{end: ce}:
	default:
		cn.fail(ce)
	}
}

// fail requests an immediate close (first request wins). It never blocks.
func (cn *conn) fail(ce *closeErr) {
	select {
	case cn.closeCh <- ce:
	default:
	}
}

func (cn *conn) closeNow(ce *closeErr) {
	reason := ce.reason
	if len(reason) > maxCloseBytes {
		reason = reason[:maxCloseBytes]
	}
	_ = cn.c.Close(ce.code, reason)
}

// writer is the connection's single writer goroutine.
func (cn *conn) writer() {
	defer close(cn.done)
	// Whatever way the writer ends, release everything blocked on the
	// connection (a reader waiting in send, the followers).
	defer cn.stop()
	for {
		select {
		case <-cn.ctx.Done():
			return
		case ce := <-cn.closeCh:
			cn.closeNow(ce)
			return
		case it := <-cn.out:
			if it.end != nil {
				cn.closeNow(it.end)
				return
			}
			if g := cn.d.writeGate; g != nil {
				select {
				case <-g:
				case <-cn.ctx.Done():
					return
				}
			}
			wctx, cancel := context.WithTimeout(cn.ctx, writeTimeout)
			err := protocol.WriteServer(wctx, cn.c, it.msg)
			cancel()
			if err != nil {
				if cn.ctx.Err() == nil {
					cn.d.Log.Debug("sync ws: write failed", "err", err)
				}
				cn.stop()
				_ = cn.c.CloseNow()
				return
			}
		}
	}
}

// send queues a frame, applying backpressure to the caller. over, when non-nil,
// aborts the send once that subscription overflowed.
func (cn *conn) send(msg *pb.ServerMessage, over <-chan struct{}) error {
	select {
	case cn.out <- item{msg: msg}:
		return nil
	case <-cn.ctx.Done():
		return cn.ctx.Err()
	case <-over:
		cn.fail(&closeErr{websocket.StatusPolicyViolation, "slow consumer"})
		return errors.New("slow consumer")
	}
}

func (cn *conn) readLoop(base context.Context) error {
	for {
		rctx, cancel := context.WithTimeout(base, cn.d.IdleTimeout)
		m, err := protocol.ReadClient(rctx, cn.c)
		cancel()
		if err != nil {
			return err
		}
		switch v := m.Msg.(type) {
		case *pb.ClientMessage_Hello:
			err = cn.hello(v.Hello)
		case *pb.ClientMessage_Push:
			err = cn.push(v.Push)
		case *pb.ClientMessage_Ping:
			err = cn.send(&pb.ServerMessage{Msg: &pb.ServerMessage_Pong{Pong: &pb.Pong{}}}, nil)
		default:
			err = &closeErr{websocket.StatusProtocolError, "empty message"}
		}
		if err != nil {
			return err
		}
	}
}

func (cn *conn) internal(what string, err error) error {
	if cn.ctx.Err() == nil {
		cn.d.Log.ErrorContext(cn.ctx, "sync ws: "+what, "err", err)
	}
	return errInternal
}

func (cn *conn) hello(h *pb.Hello) error {
	if cn.helloed {
		return &closeErr{websocket.StatusPolicyViolation, "duplicate hello"}
	}
	cn.helloed = true
	if !protocol.Supported(h.ProtocolVersion) {
		_ = cn.send(&pb.ServerMessage{Msg: &pb.ServerMessage_UpgradeRequired{
			UpgradeRequired: &pb.UpgradeRequired{MinProtocolVersion: protocol.MinVersion}}}, nil)
		return &closeErr{websocket.StatusPolicyViolation, "upgrade required"}
	}
	cn.protocol = h.ProtocolVersion
	if len(h.Subscriptions) > maxSubs {
		return &closeErr{websocket.StatusPolicyViolation, "too many subscriptions"}
	}
	type sub struct {
		ws    uuid.UUID
		since uint64
	}
	subs := make([]sub, 0, len(h.Subscriptions))
	seen := map[uuid.UUID]bool{}
	for _, s := range h.Subscriptions {
		ws, err := uuid.Parse(s.WorkspaceId)
		if err != nil || seen[ws] {
			return &closeErr{websocket.StatusPolicyViolation, "invalid subscription"}
		}
		seen[ws] = true
		member, err := cn.d.Engine.IsMember(cn.ctx, ws, cn.user)
		if err != nil {
			return cn.internal("membership", err)
		}
		if !member {
			return &closeErr{websocket.StatusPolicyViolation, "forbidden"}
		}
		subs = append(subs, sub{ws, s.Since})
	}
	if err := cn.send(&pb.ServerMessage{Msg: &pb.ServerMessage_HelloAck{HelloAck: &pb.HelloAck{ProtocolVersion: protocol.Version}}}, nil); err != nil {
		return err
	}
	for _, s := range subs {
		cn.subs.Go(func() { cn.follow(s.ws, s.since) })
		if cn.d.OnConnect != nil {
			go cn.onConnect(s.ws)
		}
	}
	return nil
}

// onConnectTimeout bounds one OnConnect call, which outlives the socket if it must.
const onConnectTimeout = 30 * time.Second

// onConnect reports the subscription to Deps.OnConnect, detached from the socket's life.
func (cn *conn) onConnect(ws uuid.UUID) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(cn.ctx), onConnectTimeout)
	defer cancel()
	cn.d.OnConnect(ctx, ws, cn.user)
}

func (cn *conn) push(p *pb.Push) error {
	if !cn.helloed {
		return &closeErr{websocket.StatusPolicyViolation, "hello required"}
	}
	ws, err := uuid.Parse(p.WorkspaceId)
	if err != nil {
		return &closeErr{websocket.StatusPolicyViolation, "invalid workspace id"}
	}
	res, err := cn.d.Engine.Apply(cn.ctx, ws, cn.user, p.Mutations)
	switch {
	case errors.Is(err, engine.ErrTooManyMutations):
		return &closeErr{websocket.StatusPolicyViolation, "too many mutations"}
	case errors.Is(err, engine.ErrWorkspaceNotFound):
		return &closeErr{websocket.StatusPolicyViolation, "workspace not found"}
	case err != nil:
		return cn.internal("apply", err)
	}
	if cn.protocol < paymentProtocol && paymentRequired(res) {
		// The client would roll the refused mutations back: it must upgrade, and keeps its outbox. The
		// push's user_settings mutations were applied; the upgraded client resends them and gets their
		// stored results (dedupe by client_mut_id).
		_ = cn.send(&pb.ServerMessage{Msg: &pb.ServerMessage_UpgradeRequired{
			UpgradeRequired: &pb.UpgradeRequired{MinProtocolVersion: paymentProtocol}}}, nil)
		return &closeErr{websocket.StatusPolicyViolation, "upgrade required"}
	}
	return cn.send(&pb.ServerMessage{Msg: &pb.ServerMessage_PushResult{PushResult: &pb.PushResult{Results: res}}}, nil)
}

// trim drops the changes with sync_id <= last and reports whether the first
// remaining change leaves a gap after last.
func trim(changes []*pb.Change, last uint64) (rest []*pb.Change, gap bool) {
	i := 0
	for i < len(changes) && changes[i].SyncId <= last {
		i++
	}
	rest = changes[i:]
	return rest, len(rest) > 0 && rest[0].SyncId > last+1
}

// follow streams one workspace to the client: it subscribes to the hub FIRST,
// then pages the log from since, then forwards live deltas, de-duplicated and
// gap-checked against the last sync_id it sent. A hub reset (a server bulk
// write, ADR 0037) ends it with ResetRequired, as a Pull reset does.
func (cn *conn) follow(ws uuid.UUID, since uint64) {
	sub, unsub := cn.d.Hub.Subscribe(ws)
	defer unsub()
	wsID := ws.String()
	last := since
	reset := func() {
		_ = cn.send(&pb.ServerMessage{Msg: &pb.ServerMessage_ResetRequired{ResetRequired: &pb.ResetRequired{WorkspaceId: wsID}}}, sub.Overflowed())
	}

	// catchUp sends everything after last from the log. It returns false when
	// the stream must end (reset, error, closed connection).
	catchUp := func() bool {
		for {
			resp, err := cn.d.Engine.Pull(cn.ctx, ws, last, engine.MaxPullPage)
			switch {
			case errors.Is(err, engine.ErrResetRequired):
				reset()
				return false
			case err != nil:
				if cn.ctx.Err() == nil {
					_ = cn.internal("pull", err)
					cn.fail(errInternal)
				}
				return false
			}
			// The last page (or an empty one) is marked caught_up so the client knows the
			// catch-up is over without guessing.
			if len(resp.Changes) > 0 || !resp.HasMore {
				to := last
				if len(resp.Changes) > 0 {
					to = resp.ToSyncId
				}
				d := &pb.Delta{WorkspaceId: wsID, FromSyncId: last, ToSyncId: to, Changes: resp.Changes, CaughtUp: !resp.HasMore}
				if cn.send(&pb.ServerMessage{Msg: &pb.ServerMessage_Delta{Delta: d}}, sub.Overflowed()) != nil {
					return false
				}
				last = to
			}
			if !resp.HasMore {
				return true
			}
		}
	}
	if !catchUp() {
		return
	}
	for {
		select {
		case <-cn.ctx.Done():
			return
		case <-sub.Overflowed():
			cn.fail(&closeErr{websocket.StatusPolicyViolation, "slow consumer"})
			return
		case <-sub.Reset():
			reset()
			return
		case d := <-sub.C:
			rest, gap := trim(d.Changes, last)
			if gap {
				if !catchUp() {
					return
				}
				rest, gap = trim(rest, last)
			}
			if gap {
				// Cannot happen after a successful catch-up; do not drop changes silently.
				cn.d.Log.ErrorContext(cn.ctx, "sync ws: gap survived catch-up", "workspace", wsID, "last", last)
				cn.fail(errInternal)
				return
			}
			if len(rest) == 0 {
				continue
			}
			out := &pb.Delta{WorkspaceId: wsID, FromSyncId: last, ToSyncId: rest[len(rest)-1].SyncId, Changes: rest}
			if cn.send(&pb.ServerMessage{Msg: &pb.ServerMessage_Delta{Delta: out}}, sub.Overflowed()) != nil {
				return
			}
			last = out.ToSyncId
		}
	}
}

//go:build integration

package syncapi

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
	"todopia/server/internal/sync/hub"
	"todopia/server/internal/sync/protocol"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

const origin = "https://app.example"

type fx struct {
	t      *testing.T
	pool   *pgxpool.Pool
	hub    *hub.Hub
	eng    *engine.Engine
	store  *session.Store
	srv    *httptest.Server
	user   uuid.UUID
	ws     uuid.UUID
	cookie string
}

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func (f *fx) newUser() (uuid.UUID, uuid.UUID, string) {
	f.t.Helper()
	ctx := context.Background()
	u := uuid.New()
	if _, err := q.New(f.pool).CreateUser(ctx, q.CreateUserParams{ID: pgu(u), Email: u.String() + "@example.com"}); err != nil {
		f.t.Fatal(err)
	}
	ws, err := f.eng.CreatePersonalWorkspace(ctx, u)
	if err != nil {
		f.t.Fatal(err)
	}
	tok, err := f.store.Create(ctx, u)
	if err != nil {
		f.t.Fatal(err)
	}
	return u, ws, tok
}

// newFx builds a server with the real engine; tweak edits Deps before Register.
func newFx(t *testing.T, hubBuf int, tweak func(*Deps)) *fx {
	t.Helper()
	pool := dbtest.Pool(t)
	h := hub.New(hubBuf)
	eng := engine.New(pool, entity.Default(entity.Options{}), h, time.Now)
	store := session.NewStore(pool, time.Now)
	d := Deps{Engine: eng, Hub: h, Sessions: store, PublicOrigin: origin}
	if tweak != nil {
		tweak(&d)
	}
	mux := http.NewServeMux()
	Register(mux, d)
	srv := httptest.NewServer(session.Middleware(store, false)(mux))
	t.Cleanup(srv.Close)
	f := &fx{t: t, pool: pool, hub: h, eng: eng, store: store, srv: srv}
	f.user, f.ws, f.cookie = f.newUser()
	return f
}

func (f *fx) header(cookie string, extra ...string) http.Header {
	h := http.Header{}
	if cookie != "" {
		h.Set("Cookie", session.CookieName+"="+cookie)
	}
	for i := 0; i+1 < len(extra); i += 2 {
		h.Set(extra[i], extra[i+1])
	}
	return h
}

func (f *fx) dial(ctx context.Context, cookie string, extra ...string) (*websocket.Conn, int, error) {
	c, resp, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(f.srv.URL, "http")+"/sync/ws", &websocket.DialOptions{HTTPHeader: f.header(cookie, extra...)})
	status := 0
	if resp != nil {
		status = resp.StatusCode
		if resp.Body != nil {
			_ = resp.Body.Close()
		}
	}
	return c, status, err
}

func (f *fx) connect(ctx context.Context) *websocket.Conn {
	f.t.Helper()
	return f.connectAs(ctx, f.cookie)
}

func (f *fx) connectAs(ctx context.Context, cookie string) *websocket.Conn {
	f.t.Helper()
	c, _, err := f.dial(ctx, cookie)
	if err != nil {
		f.t.Fatalf("dial: %v", err)
	}
	c.SetReadLimit(protocol.MaxFrame)
	f.t.Cleanup(func() { _ = c.CloseNow() })
	return c
}

func ctxT(t *testing.T) context.Context {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	t.Cleanup(cancel)
	return ctx
}

func hello(ctx context.Context, t *testing.T, c *websocket.Conn, version uint32, ws uuid.UUID, since uint64) {
	t.Helper()
	err := protocol.WriteClient(ctx, c, &pb.ClientMessage{Msg: &pb.ClientMessage_Hello{Hello: &pb.Hello{
		ProtocolVersion: version, ClientId: "c1",
		Subscriptions: []*pb.Subscription{{WorkspaceId: ws.String(), Since: since}},
	}}})
	if err != nil {
		t.Fatal(err)
	}
}

func next(ctx context.Context, t *testing.T, c *websocket.Conn) *pb.ServerMessage {
	t.Helper()
	m, err := protocol.ReadServer(ctx, c)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	return m
}

func nextDelta(ctx context.Context, t *testing.T, c *websocket.Conn) *pb.Delta {
	t.Helper()
	d := next(ctx, t, c).GetDelta()
	if d == nil {
		t.Fatal("expected delta")
	}
	return d
}

func wantClose(ctx context.Context, t *testing.T, c *websocket.Conn, code websocket.StatusCode, reason string) {
	t.Helper()
	for {
		_, err := protocol.ReadServer(ctx, c)
		if err == nil {
			continue
		}
		if got := websocket.CloseStatus(err); got != code {
			t.Fatalf("close status = %d (%v), want %d", got, err, code)
		}
		var ce websocket.CloseError
		if errors.As(err, &ce) && ce.Reason != reason {
			t.Fatalf("close reason = %q, want %q", ce.Reason, reason)
		}
		return
	}
}

func mask(p ...string) *fieldmaskpb.FieldMask { return &fieldmaskpb.FieldMask{Paths: p} }

func (f *fx) inbox() uuid.UUID {
	f.t.Helper()
	snap, err := f.eng.Bootstrap(context.Background(), f.ws)
	if err != nil {
		f.t.Fatal(err)
	}
	for _, l := range snap.Lists {
		if l.Kind == pb.ListKind_LIST_KIND_INBOX {
			return uuid.MustParse(l.Id)
		}
	}
	f.t.Fatal("no inbox")
	return uuid.Nil
}

func taskMut(list uuid.UUID, title, desc, key string) *pb.Mutation {
	return &pb.Mutation{
		ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: uuid.NewString(), Op: pb.Op_OP_CREATE,
		Mask: mask("list_id", "title", "description_md", "status", "sort_key", "schedule_kind"),
		Patch: &pb.Mutation_Task{Task: &pb.Task{ListId: list.String(), Title: title, DescriptionMd: desc, Status: pb.TaskStatus_TASK_STATUS_TODO,
			SortKey: key, ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}},
	}
}

var seeded int

func (f *fx) seed(n int) {
	f.t.Helper()
	inbox := f.inbox()
	var muts []*pb.Mutation
	for i := 0; i < n; i++ {
		seeded++
		k := seeded
		key := string([]byte{byte('a' + k/676%26), byte('a' + k/26%26), byte('a' + k%26)})
		muts = append(muts, taskMut(inbox, "t", "", key))
	}
	if _, err := f.eng.Apply(context.Background(), f.ws, f.user, muts); err != nil {
		f.t.Fatal(err)
	}
}

func push(ctx context.Context, t *testing.T, c *websocket.Conn, ws uuid.UUID, muts ...*pb.Mutation) []*pb.MutationResult {
	t.Helper()
	err := protocol.WriteClient(ctx, c, &pb.ClientMessage{Msg: &pb.ClientMessage_Push{Push: &pb.Push{WorkspaceId: ws.String(), Mutations: muts}}})
	if err != nil {
		t.Fatal(err)
	}
	for {
		m := next(ctx, t, c)
		if pr := m.GetPushResult(); pr != nil {
			return pr.Results
		}
	}
}

func TestWSUnauthorized(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	_, status, err := f.dial(ctxT(t), "")
	if err == nil || status != http.StatusUnauthorized {
		t.Fatalf("err = %v status = %d", err, status)
	}
}

func TestWSBadOrigin(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ctx := ctxT(t)
	_, status, err := f.dial(ctx, f.cookie, "Origin", "https://evil.example")
	if err == nil || status != http.StatusForbidden {
		t.Fatalf("bad origin: err = %v status = %d", err, status)
	}
	c, _, err := f.dial(ctx, f.cookie) // no Origin header
	if err != nil {
		t.Fatalf("no origin: %v", err)
	}
	_ = c.CloseNow()
	c, _, err = f.dial(ctx, f.cookie, "Origin", origin)
	if err != nil {
		t.Fatalf("good origin: %v", err)
	}
	_ = c.CloseNow()
}

func TestWSForbiddenWorkspace(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	_, otherWS, _ := f.newUser()
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, otherWS, 0)
	wantClose(ctx, t, c, websocket.StatusPolicyViolation, "forbidden")
}

// A version-3 editor drops `att:` targets when it saves (M5d A23), a version-4 one does not know the
// note status (ADR 0030), a version-5 one reads won't do as unknown (ADR 0035), a version-6 one would paint a NONE cover as unknown: each must upgrade like any older client.
func TestWSUpgradeRequired(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ctx := ctxT(t)
	for _, v := range []uint32{0, 1, 2, 3, 4, 5, 6} {
		c := f.connect(ctx)
		hello(ctx, t, c, v, f.ws, 0)
		m := next(ctx, t, c)
		if ur := m.GetUpgradeRequired(); ur == nil || ur.MinProtocolVersion != 7 {
			t.Fatalf("version %d: msg = %v", v, m)
		}
		wantClose(ctx, t, c, websocket.StatusPolicyViolation, "upgrade required")
	}
}

// The HTTP fallback requires the protocol too (M5d A23): a missing or older X-TP-Protocol is 426
// with the minimum, on every sync endpoint.
func TestHTTPProtocolRequired(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ws := f.ws.String()
	push, _ := proto.Marshal(&pb.Push{})
	for _, ep := range []struct {
		method, path string
		body         []byte
	}{
		{"GET", "/sync/bootstrap?ws=" + ws, nil},
		{"GET", "/sync/pull?ws=" + ws + "&since=0", nil},
		{"POST", "/sync/push?ws=" + ws, push},
		{"GET", "/sync/archive?ws=" + ws + "&kind=done", nil},
	} {
		for _, v := range []string{"", "3", "4", "5", "6", "0", "x", "7.0"} {
			resp := f.do(ep.method, ep.path, f.cookie, ep.body, "X-TP-Protocol", v)
			if resp.StatusCode != http.StatusUpgradeRequired || resp.Header.Get("Content-Type") != "application/json" ||
				strings.TrimSpace(string(resp.body)) != `{"error":"upgrade_required","min":7}` {
				t.Fatalf("%s %s with X-TP-Protocol %q: %d %v %s", ep.method, ep.path, v, resp.StatusCode, resp.Header, resp.body)
			}
		}
		for _, v := range []string{"7", "8"} {
			if resp := f.do(ep.method, ep.path, f.cookie, ep.body, "X-TP-Protocol", v); resp.StatusCode != http.StatusOK {
				t.Fatalf("%s %s with X-TP-Protocol %s: %d %s", ep.method, ep.path, v, resp.StatusCode, resp.body)
			}
		}
	}
}

func TestWSCatchUpThenLive(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	f.seed(2) // inbox change + settings change + 2 tasks = sync_id 1..4
	ctx := ctxT(t)
	c1 := f.connect(ctx)
	hello(ctx, t, c1, protocol.Version, f.ws, 0)
	if ack := next(ctx, t, c1).GetHelloAck(); ack == nil || ack.ProtocolVersion != protocol.Version {
		t.Fatal("expected hello_ack")
	}
	d := nextDelta(ctx, t, c1)
	if d.WorkspaceId != f.ws.String() || d.FromSyncId != 0 || d.ToSyncId != 4 || len(d.Changes) != 4 || !d.CaughtUp {
		t.Fatalf("catch-up delta = %v", d)
	}

	c2 := f.connect(ctx)
	hello(ctx, t, c2, protocol.Version, f.ws, 4)
	res := push(ctx, t, c2, f.ws, taskMut(f.inbox(), "live", "", "z"))
	if len(res) != 1 || res[0].GetAck() == nil || res[0].GetAck().SyncId != 5 {
		t.Fatalf("results = %v", res)
	}
	d = nextDelta(ctx, t, c1)
	if d.FromSyncId != 4 || d.ToSyncId != 5 || len(d.Changes) != 1 || d.Changes[0].GetTask().Title != "live" {
		t.Fatalf("live delta = %v", d)
	}

	// Reconnect from a cursor in the middle: only the tail arrives, no duplicates.
	c3 := f.connect(ctx)
	hello(ctx, t, c3, protocol.Version, f.ws, 3)
	next(ctx, t, c3) // hello_ack
	d = nextDelta(ctx, t, c3)
	if d.FromSyncId != 3 || d.ToSyncId != 5 || len(d.Changes) != 2 {
		t.Fatalf("tail delta = %v", d)
	}
}

func TestWSCaughtUpMarksTheLastCatchUpPage(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	for i := 0; i < 11; i++ {
		f.seed(100)
	}
	// 1 inbox change + 1 settings change + 1100 tasks = 1102 changes: pages of 1000 and 102.
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 0)
	next(ctx, t, c) // hello_ack
	d1 := nextDelta(ctx, t, c)
	d2 := nextDelta(ctx, t, c)
	if len(d1.Changes) != 1000 || d1.CaughtUp {
		t.Fatalf("page 1: %d changes, caught_up=%v", len(d1.Changes), d1.CaughtUp)
	}
	if len(d2.Changes) != 102 || !d2.CaughtUp || d2.FromSyncId != 1000 || d2.ToSyncId != 1102 {
		t.Fatalf("page 2 = %v", d2)
	}
	// Live deltas are not catch-up pages.
	c2 := f.connect(ctx)
	hello(ctx, t, c2, protocol.Version, f.ws, 1102)
	next(ctx, t, c2) // hello_ack
	nextDelta(ctx, t, c2)
	push(ctx, t, c2, f.ws, taskMut(f.inbox(), "live", "", "zz"))
	if live := nextDelta(ctx, t, c); live.CaughtUp {
		t.Fatalf("live delta marked caught_up: %v", live)
	}
}

func TestWSCaughtUpWhenThereIsNothingToSend(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	f.seed(2) // sync ids 1..4
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 4)
	next(ctx, t, c) // hello_ack
	d := nextDelta(ctx, t, c)
	if d.WorkspaceId != f.ws.String() || d.FromSyncId != 4 || d.ToSyncId != 4 || len(d.Changes) != 0 || !d.CaughtUp {
		t.Fatalf("empty catch-up delta = %v", d)
	}
}

func TestWSPushResult(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 1)
	good := taskMut(f.inbox(), "ok", "", "a")
	bad := taskMut(uuid.New(), "orphan", "", "b") // unknown list
	res := push(ctx, t, c, f.ws, good, bad)
	if len(res) != 2 || res[0].ClientMutId != good.ClientMutId || res[0].GetAck() == nil || res[1].ClientMutId != bad.ClientMutId || res[1].GetReject() == nil {
		t.Fatalf("results = %v", res)
	}
	// Ping answered with Pong.
	if err := protocol.WriteClient(ctx, c, &pb.ClientMessage{Msg: &pb.ClientMessage_Ping{Ping: &pb.Ping{}}}); err != nil {
		t.Fatal(err)
	}
	for next(ctx, t, c).GetPong() == nil {
	}
}

func TestWSTooManyMutations(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 1)
	var muts []*pb.Mutation
	for i := 0; i < engine.MaxMutations+1; i++ {
		muts = append(muts, taskMut(f.inbox(), "x", "", "a"))
	}
	_ = protocol.WriteClient(ctx, c, &pb.ClientMessage{Msg: &pb.ClientMessage_Push{Push: &pb.Push{WorkspaceId: f.ws.String(), Mutations: muts}}})
	wantClose(ctx, t, c, websocket.StatusPolicyViolation, "too many mutations")
}

func TestWSLargeDescription(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 1)
	inbox := f.inbox()
	big := strings.Repeat("x", 100_000)
	var muts []*pb.Mutation
	for i := 0; i < 10; i++ {
		muts = append(muts, taskMut(inbox, "big", big, string(rune('a'+i))))
	}
	res := push(ctx, t, c, f.ws, muts...)
	if len(res) != 10 {
		t.Fatalf("results = %d", len(res))
	}
	for i, r := range res {
		if r.GetAck() == nil {
			t.Fatalf("result %d = %v", i, r)
		}
	}
	// Connection is still open and usable.
	if err := protocol.WriteClient(ctx, c, &pb.ClientMessage{Msg: &pb.ClientMessage_Ping{Ping: &pb.Ping{}}}); err != nil {
		t.Fatal(err)
	}
	got, pong := 0, false
	for got < 10 || !pong {
		m := next(ctx, t, c)
		got += len(m.GetDelta().GetChanges())
		pong = pong || m.GetPong() != nil
	}
	if got != 10 {
		t.Fatalf("live changes = %d, want 10", got)
	}
}

func TestWSSlowConsumerClosed(t *testing.T) {
	t.Parallel()
	gate := make(chan struct{})
	f := newFx(t, 2, func(d *Deps) { d.writeGate = gate })
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 1)

	// The writer is gated, so the connection cannot drain: wait until the
	// server has subscribed, then publish more frames than the buffers hold.
	deadline := time.Now().Add(10 * time.Second)
	for f.hub.Subscribers(f.ws) == 0 {
		if time.Now().After(deadline) {
			t.Fatal("server never subscribed")
		}
		time.Sleep(time.Millisecond)
	}
	inbox := f.inbox()
	for i := 0; i < 100; i++ {
		if _, err := f.eng.Apply(ctx, f.ws, f.user, []*pb.Mutation{taskMut(inbox, "s", "", "a")}); err != nil {
			t.Fatal(err)
		}
	}
	if n := f.hub.Subscribers(f.ws); n != 0 {
		t.Fatalf("slow subscriber still registered (%d)", n)
	}
	close(gate) // release the writer; the queued frames drain, then the close arrives
	wantClose(ctx, t, c, websocket.StatusPolicyViolation, "slow consumer")
}

func TestWSPushBeforeHello(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ctx := ctxT(t)
	c := f.connect(ctx)
	_ = protocol.WriteClient(ctx, c, &pb.ClientMessage{Msg: &pb.ClientMessage_Push{Push: &pb.Push{WorkspaceId: f.ws.String()}}})
	wantClose(ctx, t, c, websocket.StatusPolicyViolation, "hello required")
}

func TestWSPushForbiddenWorkspace(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	_, otherWS, _ := f.newUser()
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 1)
	res := push(ctx, t, c, otherWS, taskMut(f.inbox(), "x", "", "a"))
	if len(res) != 1 || res[0].GetReject().GetCode() != pb.RejectCode_REJECT_CODE_FORBIDDEN {
		t.Fatalf("results = %v", res)
	}
}

func TestWSTwoSubscriptions(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ws2, err := f.eng.CreatePersonalWorkspace(context.Background(), f.user)
	if err != nil {
		t.Fatal(err)
	}
	ctx := ctxT(t)
	c := f.connect(ctx)
	err = protocol.WriteClient(ctx, c, &pb.ClientMessage{Msg: &pb.ClientMessage_Hello{Hello: &pb.Hello{
		ProtocolVersion: protocol.Version, ClientId: "c",
		Subscriptions: []*pb.Subscription{{WorkspaceId: f.ws.String()}, {WorkspaceId: ws2.String()}},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	next(ctx, t, c) // hello_ack
	seen := map[string]uint64{}
	for len(seen) < 2 {
		d := nextDelta(ctx, t, c)
		seen[d.WorkspaceId] = d.ToSyncId
	}
	if seen[f.ws.String()] != 2 || seen[ws2.String()] != 2 {
		t.Fatalf("catch-up = %v", seen)
	}
	// Live deltas for both workspaces over the same connection.
	for _, ws := range []uuid.UUID{f.ws, ws2} {
		snap, err := f.eng.Bootstrap(ctx, ws)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.eng.Apply(ctx, ws, f.user, []*pb.Mutation{taskMut(uuid.MustParse(snap.Lists[0].Id), "live", "", "a")}); err != nil {
			t.Fatal(err)
		}
	}
	live := map[string]uint64{}
	for len(live) < 2 {
		d := nextDelta(ctx, t, c)
		live[d.WorkspaceId] = d.ToSyncId
	}
	if live[f.ws.String()] != 3 || live[ws2.String()] != 3 {
		t.Fatalf("live = %v", live)
	}
}

func TestWSSlowConsumerWhileClientKeepsSending(t *testing.T) {
	t.Parallel()
	gate := make(chan struct{})
	life := NewLifecycle()
	f := newFx(t, 2, func(d *Deps) { d.writeGate = gate; d.Life = life })
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 1)
	waitFor(t, "subscription", func() bool { return f.hub.Subscribers(f.ws) > 0 })
	// Pings fill the gated writer queue until the reader blocks in send.
	for i := 0; i < 200; i++ {
		if err := protocol.WriteClient(ctx, c, &pb.ClientMessage{Msg: &pb.ClientMessage_Ping{Ping: &pb.Ping{}}}); err != nil {
			t.Fatal(err)
		}
	}
	inbox := f.inbox()
	for i := 0; i < 100; i++ {
		if _, err := f.eng.Apply(ctx, f.ws, f.user, []*pb.Mutation{taskMut(inbox, "s", "", "a")}); err != nil {
			t.Fatal(err)
		}
	}
	waitFor(t, "overflow", func() bool { return f.hub.Subscribers(f.ws) == 0 })
	close(gate)
	wantClose(ctx, t, c, websocket.StatusPolicyViolation, "slow consumer")
	waitFor(t, "handler to return", func() bool { return life.count() == 0 })
}

func TestWSShutdownGoingAway(t *testing.T) {
	t.Parallel()
	life := NewLifecycle()
	f := newFx(t, 256, func(d *Deps) { d.Life = life })
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 1)
	next(ctx, t, c)
	waitFor(t, "subscription", func() bool { return f.hub.Subscribers(f.ws) > 0 })

	done := make(chan error, 1)
	go func() { done <- life.Shutdown(ctx) }()
	wantClose(ctx, t, c, websocket.StatusGoingAway, "server shutting down")
	if err := <-done; err != nil {
		t.Fatalf("shutdown: %v", err)
	}
	if n := f.hub.Subscribers(f.ws); n != 0 {
		t.Fatalf("subscribers after shutdown = %d", n)
	}
	if _, status, err := f.dial(ctx, f.cookie); err == nil || status != http.StatusServiceUnavailable {
		t.Fatalf("dial after shutdown: status %d err %v", status, err)
	}
}

func TestWSRefusedOverCap(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, func(d *Deps) { d.Life = newLifecycleLimits(100, 1) })
	ctx := ctxT(t)
	c := f.helloed(ctx, f.cookie, f.ws)

	// A second socket of the same user is refused before the upgrade.
	nonce := uuid.New() // the handshake's key: 16 bytes, base64
	resp := f.do(http.MethodGet, "/sync/ws", f.cookie, nil, "Connection", "Upgrade", "Upgrade", "websocket",
		"Sec-WebSocket-Version", "13", "Sec-WebSocket-Key", base64.StdEncoding.EncodeToString(nonce[:]))
	if resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("second upgrade = %d %s, want 503", resp.StatusCode, resp.body)
	}
	if got := resp.Header.Get("Retry-After"); got != "30" {
		t.Fatalf("Retry-After = %q, want 30", got)
	}
	if got := strings.TrimSpace(string(resp.body)); got != "too many connections" {
		t.Fatalf("body = %q", got)
	}
	if _, status, err := f.dial(ctx, f.cookie); err == nil || status != http.StatusServiceUnavailable {
		t.Fatalf("dial over the cap: status %d err %v", status, err)
	}

	// The first socket stays usable: it answers a ping and receives a delta.
	alive(ctx, t, c)
	if _, err := f.eng.Apply(ctx, f.ws, f.user, []*pb.Mutation{taskMut(f.inbox(), "live", "", "a")}); err != nil {
		t.Fatal(err)
	}
	if d := nextDelta(ctx, t, c); len(d.Changes) != 1 || d.Changes[0].GetTask().Title != "live" {
		t.Fatalf("delta = %v", d)
	}
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(time.Millisecond)
	}
}

func TestWSResetRequired(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 999) // cursor ahead of the server
	next(ctx, t, c)                               // hello_ack
	m := next(ctx, t, c)
	if rr := m.GetResetRequired(); rr == nil || rr.WorkspaceId != f.ws.String() {
		t.Fatalf("msg = %v", m)
	}
}

// A server bulk write (ApplySystemReset) resets a live subscriber: ResetRequired, then that
// workspace's stream ends (no more deltas) while the connection stays open.
func TestFollowReset(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 2)
	next(ctx, t, c) // hello_ack
	if d := nextDelta(ctx, t, c); !d.CaughtUp || len(d.Changes) != 0 {
		t.Fatalf("catch-up = %v", d)
	}
	inbox := f.inbox()
	if _, err := f.eng.ApplySystemReset(ctx, f.ws, []*pb.Mutation{taskMut(inbox, "imported", "", "a")}); err != nil {
		t.Fatal(err)
	}
	m := next(ctx, t, c)
	if rr := m.GetResetRequired(); rr == nil || rr.WorkspaceId != f.ws.String() {
		t.Fatalf("msg = %v, want reset_required", m)
	}
	waitFor(t, "the follower to end", func() bool { return f.hub.Subscribers(f.ws) == 0 })
	if _, err := f.eng.Apply(ctx, f.ws, f.user, []*pb.Mutation{taskMut(inbox, "after", "", "b")}); err != nil {
		t.Fatal(err)
	}
	if err := protocol.WriteClient(ctx, c, &pb.ClientMessage{Msg: &pb.ClientMessage_Ping{Ping: &pb.Ping{}}}); err != nil {
		t.Fatal(err)
	}
	if m := next(ctx, t, c); m.GetPong() == nil {
		t.Fatalf("after the reset: %v, want only the pong", m)
	}
}

func TestWSIdleClose(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, func(d *Deps) { d.IdleTimeout = 300 * time.Millisecond })
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 1)
	next(ctx, t, c)      // hello_ack
	nextDelta(ctx, t, c) // empty caught_up delta
	rctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	_, err := protocol.ReadServer(rctx, c)
	if err == nil || rctx.Err() != nil || errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected the server to close the idle connection before the client timeout, err = %v", err)
	}
}

type result struct {
	StatusCode int
	Header     http.Header
	body       []byte
}

func (f *fx) do(method, path, cookie string, body []byte, hdr ...string) *result {
	f.t.Helper()
	req, err := http.NewRequestWithContext(ctxT(f.t), method, f.srv.URL+path, bytes.NewReader(body))
	if err != nil {
		f.t.Fatal(err)
	}
	if cookie != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: cookie})
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/x-protobuf")
	}
	req.Header.Set("X-TP-Protocol", strconv.Itoa(int(protocol.Version)))
	for i := 0; i+1 < len(hdr); i += 2 {
		if hdr[i+1] == "" {
			req.Header.Del(hdr[i]) // an empty value drops a default header
			continue
		}
		req.Header.Set(hdr[i], hdr[i+1])
	}
	resp, err := (&http.Client{Transport: &http.Transport{DisableCompression: true}}).Do(req)
	if err != nil {
		f.t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		f.t.Fatal(err)
	}
	return &result{StatusCode: resp.StatusCode, Header: resp.Header, body: b}
}

func readBody(t *testing.T, resp *result, m proto.Message) {
	t.Helper()
	b := resp.body
	if resp.Header.Get("Content-Encoding") == "gzip" {
		zr, err := gzip.NewReader(bytes.NewReader(b))
		if err != nil {
			t.Fatal(err)
		}
		if b, err = io.ReadAll(zr); err != nil {
			t.Fatal(err)
		}
	}
	if err := proto.Unmarshal(b, m); err != nil {
		t.Fatal(err)
	}
}

func TestHTTPPushPullBootstrap(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ws := f.ws.String()
	m := taskMut(f.inbox(), "http", "", "a")
	body, _ := proto.Marshal(&pb.Push{Mutations: []*pb.Mutation{m}})

	resp := f.do("POST", "/sync/push?ws="+ws, f.cookie, body)
	if resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "application/x-protobuf" || resp.Header.Get("Content-Encoding") != "" {
		t.Fatalf("push: %d %v", resp.StatusCode, resp.Header)
	}
	var pr pb.PushResult
	readBody(t, resp, &pr)
	if len(pr.Results) != 1 || pr.Results[0].GetAck().GetSyncId() != 3 {
		t.Fatalf("push result = %v", &pr)
	}

	resp = f.do("GET", "/sync/pull?ws="+ws+"&since=0", f.cookie, nil, "Accept-Encoding", "gzip")
	if resp.StatusCode != 200 || resp.Header.Get("Content-Encoding") != "gzip" {
		t.Fatalf("pull: %d %v", resp.StatusCode, resp.Header)
	}
	var pull pb.PullResponse
	readBody(t, resp, &pull)
	if len(pull.Changes) != 3 || pull.ToSyncId != 3 || pull.HasMore {
		t.Fatalf("pull = %v", &pull)
	}

	resp = f.do("GET", "/sync/bootstrap?ws="+ws, f.cookie, nil, "Accept-Encoding", "gzip")
	var snap pb.Snapshot
	readBody(t, resp, &snap)
	if resp.StatusCode != 200 || snap.SyncId != 3 || len(snap.Tasks) != 1 || len(snap.Lists) != 1 || len(snap.UserSettings) != 1 {
		t.Fatalf("bootstrap: %d %v", resp.StatusCode, &snap)
	}

	// Cursor ahead of the server: 409 with a ResetRequired body.
	resp = f.do("GET", "/sync/pull?ws="+ws+"&since=999", f.cookie, nil)
	var rr pb.ResetRequired
	readBody(t, resp, &rr)
	if resp.StatusCode != http.StatusConflict || rr.WorkspaceId != ws {
		t.Fatalf("reset: %d %v", resp.StatusCode, &rr)
	}
}

func TestHTTPPullPaging(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	for i := 0; i < 11; i++ {
		f.seed(100)
	}
	// 1 inbox change + 1 settings change + 1100 tasks = 1102 changes.
	ws := f.ws.String()
	var p1, p2 pb.PullResponse
	readBody(t, f.do("GET", "/sync/pull?ws="+ws+"&since=0", f.cookie, nil), &p1)
	if len(p1.Changes) != 1000 || !p1.HasMore || p1.ToSyncId != 1000 {
		t.Fatalf("page 1: %d changes, more=%v, to=%d", len(p1.Changes), p1.HasMore, p1.ToSyncId)
	}
	readBody(t, f.do("GET", "/sync/pull?ws="+ws+"&since=1000", f.cookie, nil), &p2)
	if len(p2.Changes) != 102 || p2.HasMore || p2.ToSyncId != 1102 {
		t.Fatalf("page 2: %d changes, more=%v, to=%d", len(p2.Changes), p2.HasMore, p2.ToSyncId)
	}
}

func TestHTTPErrors(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	_, otherWS, _ := f.newUser()
	for name, tc := range map[string]struct {
		method, path, cookie string
		body                 []byte
		want                 int
	}{
		"no session":      {"GET", "/sync/bootstrap?ws=" + f.ws.String(), "", nil, 401},
		"bad ws":          {"GET", "/sync/bootstrap?ws=nope", f.cookie, nil, 400},
		"missing ws":      {"GET", "/sync/bootstrap", f.cookie, nil, 400},
		"bad since":       {"GET", "/sync/pull?ws=" + f.ws.String() + "&since=-1", f.cookie, nil, 400},
		"missing since":   {"GET", "/sync/pull?ws=" + f.ws.String(), f.cookie, nil, 400},
		"not a member":    {"GET", "/sync/bootstrap?ws=" + otherWS.String(), f.cookie, nil, 403},
		"unknown":         {"GET", "/sync/bootstrap?ws=" + uuid.NewString(), f.cookie, nil, 404},
		"unknown pull":    {"GET", "/sync/pull?ws=" + uuid.NewString() + "&since=0", f.cookie, nil, 404},
		"garbage body":    {"POST", "/sync/push?ws=" + f.ws.String(), f.cookie, []byte{0xff, 0xff, 0xff}, 400},
		"push not member": {"POST", "/sync/push?ws=" + otherWS.String(), f.cookie, []byte{}, 403},
		"push unknown":    {"POST", "/sync/push?ws=" + uuid.NewString(), f.cookie, []byte{}, 404},
		"too large":       {"POST", "/sync/push?ws=" + f.ws.String(), f.cookie, make([]byte, protocol.MaxFrame+1), 413},
		"wrong method":    {"DELETE", "/sync/pull?ws=" + f.ws.String(), f.cookie, nil, 405},
	} {
		t.Run(name, func(t *testing.T) {
			if got := f.do(tc.method, tc.path, tc.cookie, tc.body).StatusCode; got != tc.want {
				t.Fatalf("status = %d, want %d", got, tc.want)
			}
		})
	}
}

func TestHTTPPushWrongContentType(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	resp := f.do("POST", "/sync/push?ws="+f.ws.String(), f.cookie, []byte{}, "Content-Type", "text/plain")
	if resp.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("status = %d", resp.StatusCode)
	}
}

func TestHTTPOriginCheck(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ws := f.ws.String()
	for _, tc := range []struct{ method, path string }{
		{"GET", "/sync/bootstrap?ws=" + ws},
		{"GET", "/sync/pull?ws=" + ws + "&since=0"},
		{"POST", "/sync/push?ws=" + ws},
	} {
		if got := f.do(tc.method, tc.path, f.cookie, nil, "Origin", "https://evil.example").StatusCode; got != http.StatusForbidden {
			t.Fatalf("%s %s with foreign Origin = %d, want 403", tc.method, tc.path, got)
		}
	}
	if got := f.do("GET", "/sync/bootstrap?ws="+ws, f.cookie, nil, "Origin", origin).StatusCode; got != 200 {
		t.Fatalf("own Origin = %d", got)
	}
	if got := f.do("GET", "/sync/bootstrap?ws="+ws, f.cookie, nil).StatusCode; got != 200 {
		t.Fatalf("no Origin = %d", got)
	}
}

func tokenHash(tok string) []byte { h := sha256.Sum256([]byte(tok)); return h[:] }

// alive proves c is still open: a Ping is answered with a Pong.
func alive(ctx context.Context, t *testing.T, c *websocket.Conn) {
	t.Helper()
	if err := protocol.WriteClient(ctx, c, &pb.ClientMessage{Msg: &pb.ClientMessage_Ping{Ping: &pb.Ping{}}}); err != nil {
		t.Fatalf("ping: %v", err)
	}
	for next(ctx, t, c).GetPong() == nil {
	}
}

// helloed opens a socket with cookie, says Hello for ws and reads HelloAck and the caught-up delta.
func (f *fx) helloed(ctx context.Context, cookie string, ws uuid.UUID) *websocket.Conn {
	f.t.Helper()
	c := f.connectAs(ctx, cookie)
	hello(ctx, f.t, c, protocol.Version, ws, 1)
	if next(ctx, f.t, c).GetHelloAck() == nil {
		f.t.Fatal("expected hello_ack")
	}
	nextDelta(ctx, f.t, c)
	return c
}

func TestWSRevokedSessionsClose4401(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ctx := ctxT(t)
	s1 := f.cookie
	s2, err := f.store.Create(ctx, f.user)
	if err != nil {
		t.Fatal(err)
	}
	_, wsB, sB := f.newUser()
	c1 := f.helloed(ctx, s1, f.ws)
	c2 := f.helloed(ctx, s2, f.ws)
	cB := f.helloed(ctx, sB, wsB)

	// A revocation commits first, then closes sockets.
	if err := f.store.RevokeHash(ctx, f.pool, tokenHash(s2)); err != nil {
		t.Fatal(err)
	}
	if n := f.hub.CloseSessions(f.user, tokenHash(s1)); n != 1 {
		t.Fatalf("CloseSessions = %d, want 1", n)
	}
	wantClose(ctx, t, c2, 4401, "unauthenticated")
	alive(ctx, t, c1)
	alive(ctx, t, cB)
	waitFor(t, "revoked subscription to end", func() bool { return f.hub.Subscribers(f.ws) == 1 })
}

// A revocation that commits after the upgrade but before Hub.Register finds no
// registered socket to close; the re-check after registering must catch it.
func TestWSRevokedDuringHandshake(t *testing.T) {
	t.Parallel()
	var hook atomic.Pointer[func()]
	f := newFx(t, 256, func(d *Deps) {
		d.afterUpgrade = func() {
			if fn := hook.Load(); fn != nil {
				(*fn)()
			}
		}
	})
	ctx := ctxT(t)
	s3, err := f.store.Create(ctx, f.user)
	if err != nil {
		t.Fatal(err)
	}
	revoke := func() {
		if err := f.store.RevokeHash(ctx, f.pool, tokenHash(s3)); err != nil {
			t.Error(err)
		}
		if n := f.hub.CloseSessions(f.user, nil); n != 0 {
			t.Errorf("CloseSessions before Register = %d, want 0", n)
		}
	}
	hook.Store(&revoke)
	c := f.connectAs(ctx, s3)
	wantClose(ctx, t, c, 4401, "unauthenticated") // before any Hello
}

func TestWSSessionRecheckFailureIsInternal(t *testing.T) {
	t.Parallel()
	broken, err := pgxpool.New(context.Background(), dbtest.URL(t))
	if err != nil {
		t.Fatal(err)
	}
	broken.Close()
	f := newFx(t, 256, func(d *Deps) { d.Sessions = session.NewStore(broken, time.Now) })
	ctx := ctxT(t)
	c := f.connect(ctx)
	wantClose(ctx, t, c, websocket.StatusInternalError, "internal error")
}

// ageDone inserts n done tasks of the fixture's workspace, completed 120 days ago.
func (f *fx) ageDone(n int) {
	f.t.Helper()
	if _, err := f.pool.Exec(context.Background(), `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, completed_at, created_at, updated_at)
		SELECT gen_random_uuid(), $1, $2, 'old ' || g, 'done', 'a1', 'none', now() - interval '120 days' - make_interval(secs => g), now(), now()
		FROM generate_series(1, $3) g`, f.ws, f.inbox(), n); err != nil {
		f.t.Fatal(err)
	}
}

func TestHTTPArchive(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	f.seed(2) // open tasks never reach the archive
	f.ageDone(engine.ArchivePageSize + 1)
	path := "/sync/archive?ws=" + f.ws.String() + "&kind=done"

	resp := f.do("GET", path, f.cookie, nil, "Accept-Encoding", "gzip")
	if resp.StatusCode != 200 || resp.Header.Get("Content-Type") != protoType || resp.Header.Get("Content-Encoding") != "gzip" {
		t.Fatalf("archive: %d %v", resp.StatusCode, resp.Header)
	}
	var p1 pb.ArchivePage
	readBody(t, resp, &p1)
	if len(p1.Tasks) != engine.ArchivePageSize || p1.NextCursor == "" || p1.SyncId == 0 {
		t.Fatalf("page 1: %d tasks, cursor %q, sync_id %d", len(p1.Tasks), p1.NextCursor, p1.SyncId)
	}
	// The cursor is echoed verbatim; the empty cursor parameter is the first page.
	var p2 pb.ArchivePage
	readBody(t, f.do("GET", path+"&cursor="+p1.NextCursor, f.cookie, nil), &p2)
	if len(p2.Tasks) != 1 || p2.NextCursor != "" || p2.SyncId != p1.SyncId {
		t.Fatalf("page 2: %d tasks, cursor %q, sync_id %d", len(p2.Tasks), p2.NextCursor, p2.SyncId)
	}
	var again pb.ArchivePage
	readBody(t, f.do("GET", path+"&cursor=", f.cookie, nil), &again)
	if len(again.Tasks) != engine.ArchivePageSize || again.NextCursor == "" { // its own cutoff: the cursor differs
		t.Fatalf("empty cursor: %d tasks, cursor %q", len(again.Tasks), again.NextCursor)
	}
}

func TestHTTPArchiveErrors(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	_, otherWS, _ := f.newUser()
	ws := f.ws.String()
	for name, tc := range map[string]struct {
		method, path, cookie string
		hdr                  []string
		want                 int
	}{
		"no session":   {"GET", "/sync/archive?ws=" + ws + "&kind=done", "", nil, 401},
		"bad ws":       {"GET", "/sync/archive?ws=nope&kind=done", f.cookie, nil, 400},
		"missing ws":   {"GET", "/sync/archive?kind=done", f.cookie, nil, 400},
		"trash kind":   {"GET", "/sync/archive?ws=" + ws + "&kind=trash", f.cookie, nil, 400},
		"missing kind": {"GET", "/sync/archive?ws=" + ws, f.cookie, nil, 400},
		"unknown kind": {"GET", "/sync/archive?ws=" + ws + "&kind=bogus", f.cookie, nil, 400},
		"garbage":      {"GET", "/sync/archive?ws=" + ws + "&kind=done&cursor=garbage", f.cookie, nil, 400},
		"trash cursor": {"GET", "/sync/archive?ws=" + ws + "&kind=done&cursor=trash.1.2.00000000-0000-0000-0000-000000000000", f.cookie, nil, 400},
		"not a member": {"GET", "/sync/archive?ws=" + otherWS.String() + "&kind=done", f.cookie, nil, 403},
		"unknown":      {"GET", "/sync/archive?ws=" + uuid.NewString() + "&kind=done", f.cookie, nil, 404},
		"foreign":      {"GET", "/sync/archive?ws=" + ws + "&kind=done", f.cookie, []string{"Origin", "https://evil.example"}, 403},
		"own origin":   {"GET", "/sync/archive?ws=" + ws + "&kind=done", f.cookie, []string{"Origin", origin}, 200},
		"wrong method": {"POST", "/sync/archive?ws=" + ws + "&kind=done", f.cookie, nil, 405},
		"empty cursor": {"GET", "/sync/archive?ws=" + ws + "&kind=done&cursor=", f.cookie, nil, 200},
	} {
		t.Run(name, func(t *testing.T) {
			if got := f.do(tc.method, tc.path, tc.cookie, nil, tc.hdr...).StatusCode; got != tc.want {
				t.Fatalf("status = %d, want %d", got, tc.want)
			}
		})
	}
}

func TestHTTPArchiveRateLimit(t *testing.T) {
	t.Parallel()
	frozen := time.Date(2026, 11, 16, 0, 0, 0, 0, time.UTC)
	f := newFx(t, 256, func(d *Deps) { d.Limits = ratelimit.New(func() time.Time { return frozen }) })
	path := "/sync/archive?ws=" + f.ws.String() + "&kind=done"
	for i := 0; i < 120; i++ {
		if got := f.do("GET", path, f.cookie, nil).StatusCode; got != 200 {
			t.Fatalf("request %d = %d, want 200", i+1, got)
		}
	}
	resp := f.do("GET", path, f.cookie, nil)
	if resp.StatusCode != http.StatusTooManyRequests || resp.Header.Get("Retry-After") != "1" {
		t.Fatalf("request 121 = %d, Retry-After %q", resp.StatusCode, resp.Header.Get("Retry-After"))
	}
	// The limit is per user and only counts requests that passed the membership check.
	_, otherWS, otherCookie := f.newUser()
	if got := f.do("GET", "/sync/archive?ws="+otherWS.String()+"&kind=done", otherCookie, nil).StatusCode; got != 200 {
		t.Fatalf("another user = %d, want 200", got)
	}
	if got := f.do("GET", "/sync/archive?ws="+otherWS.String()+"&kind=done", f.cookie, nil).StatusCode; got != 403 {
		t.Fatalf("a non-member over the limit = %d, want 403", got)
	}
	// Other endpoints are not limited.
	if got := f.do("GET", "/sync/bootstrap?ws="+f.ws.String(), f.cookie, nil).StatusCode; got != 200 {
		t.Fatalf("bootstrap = %d", got)
	}
}

// A native client (ADR 0044) upgrades with Authorization: Bearer and no cookie and no Origin; its
// socket is registered under the same session hash, so a revocation closes it with 4401. A bad
// bearer is refused at the upgrade even next to a valid cookie.
func TestWSBearer(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	ctx := ctxT(t)
	tok, err := f.store.Create(ctx, f.user)
	if err != nil {
		t.Fatal(err)
	}
	c, status, err := f.dial(ctx, "", "Authorization", "Bearer "+tok)
	if err != nil {
		t.Fatalf("bearer dial: %d %v", status, err)
	}
	c.SetReadLimit(protocol.MaxFrame)
	t.Cleanup(func() { _ = c.CloseNow() })
	hello(ctx, t, c, protocol.Version, f.ws, 1)
	if next(ctx, t, c).GetHelloAck() == nil {
		t.Fatal("expected hello_ack")
	}
	nextDelta(ctx, t, c)

	if _, status, err := f.dial(ctx, f.cookie, "Authorization", "Bearer "+strings.Repeat("a", 43)); err == nil || status != http.StatusUnauthorized {
		t.Fatalf("bad bearer + valid cookie: status %d err %v, want 401", status, err)
	}

	if err := f.store.RevokeHash(ctx, f.pool, tokenHash(tok)); err != nil {
		t.Fatal(err)
	}
	if n := f.hub.CloseSessions(f.user, tokenHash(f.cookie)); n != 1 {
		t.Fatalf("CloseSessions = %d, want 1", n)
	}
	wantClose(ctx, t, c, 4401, "unauthenticated")
}

// A device's Hello reports the connection to OnConnect (the calendars' refresh, spec §6.4) once per
// subscribed workspace, after the HelloAck, and a slow callback never holds the socket up.
func TestOnConnectCalled(t *testing.T) {
	t.Parallel()
	type call struct{ ws, user uuid.UUID }
	calls := make(chan call, 4)
	release := make(chan struct{})
	f := newFx(t, 256, func(d *Deps) {
		d.OnConnect = func(_ context.Context, ws, user uuid.UUID) {
			calls <- call{ws, user}
			<-release
		}
	})
	defer close(release)
	f.seed(1)
	ctx := ctxT(t)
	c := f.connect(ctx)
	hello(ctx, t, c, protocol.Version, f.ws, 0)
	if ack := next(ctx, t, c).GetHelloAck(); ack == nil {
		t.Fatal("expected hello_ack")
	}
	if d := nextDelta(ctx, t, c); !d.CaughtUp {
		t.Fatalf("catch-up delta = %v", d)
	}
	select {
	case got := <-calls:
		if got.ws != f.ws || got.user != f.user {
			t.Fatalf("OnConnect(%v, %v), want (%v, %v)", got.ws, got.user, f.ws, f.user)
		}
	case <-ctx.Done():
		t.Fatal("OnConnect not called")
	}
	select {
	case got := <-calls:
		t.Fatalf("a second OnConnect: %v", got)
	case <-time.After(50 * time.Millisecond):
	}
}

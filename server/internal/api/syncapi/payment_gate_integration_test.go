//go:build integration

package syncapi

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/protocol"
)

// The push gate seen by a connection (billing spec §5.3, ADR 0064): a client below protocol 9 does not know
// PAYMENT_REQUIRED and would roll the mutation back, so a push of its that gets the code is answered with
// UpgradeRequired{min: 9} (WebSocket) or 426 (HTTP) instead of a push result. Accounts with access are unaffected.

// oldProtocol is the last protocol without PAYMENT_REQUIRED.
const oldProtocol = 8

// entitle gives the fixture's account an entitlement whose access ends at until (the engine's clock is time.Now).
func (f *fx) entitle(until time.Time) {
	f.t.Helper()
	now := time.Now()
	err := q.New(f.pool).InsertEntitlement(context.Background(), q.InsertEntitlementParams{
		ID: pgu(f.user), WorkspaceID: pgu(f.ws), UserID: pgu(f.user), Plan: "trial",
		AccessUntil: pgtype.Timestamptz{Time: until, Valid: true}, TrialEndsAt: pgtype.Timestamptz{Time: until, Valid: true},
		CreatedAt: pgtype.Timestamptz{Time: now, Valid: true}, UpdatedAt: pgtype.Timestamptz{Time: now, Valid: true},
	})
	if err != nil {
		f.t.Fatal(err)
	}
}

func (f *fx) settingsMut(weekStart uint32) *pb.Mutation {
	f.t.Helper()
	snap, err := f.eng.Bootstrap(context.Background(), f.ws)
	if err != nil {
		f.t.Fatal(err)
	}
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: snap.UserSettings[0].Id,
		Op: pb.Op_OP_UPDATE, Mask: mask("week_start"), Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{WeekStart: weekStart}}}
}

func (f *fx) taskCount() int {
	f.t.Helper()
	var n int
	if err := f.pool.QueryRow(context.Background(), `SELECT count(*) FROM task WHERE workspace_id = $1`, f.ws).Scan(&n); err != nil {
		f.t.Fatal(err)
	}
	return n
}

// helloAs opens a socket that said Hello with version and drained the HelloAck.
func (f *fx) helloAs(ctx context.Context, version uint32) *websocket.Conn {
	f.t.Helper()
	c := f.connect(ctx)
	hello(ctx, f.t, c, version, f.ws, 0)
	if ack := next(ctx, f.t, c).GetHelloAck(); ack == nil {
		f.t.Fatal("expected hello_ack")
	}
	return c
}

func TestPushOldProtocolNoAccessUpgradeRequired(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	f.entitle(time.Now().Add(-time.Hour))
	ctx := ctxT(t)
	c := f.helloAs(ctx, oldProtocol)
	settings := f.settingsMut(1)
	task := taskMut(f.inbox(), "held", "", "a")
	if err := protocol.WriteClient(ctx, c, &pb.ClientMessage{Msg: &pb.ClientMessage_Push{Push: &pb.Push{
		WorkspaceId: f.ws.String(), Mutations: []*pb.Mutation{settings, task}}}}); err != nil {
		t.Fatal(err)
	}
	for {
		m := next(ctx, t, c)
		if m.GetPushResult() != nil {
			t.Fatalf("an old client got a push result: %v", m)
		}
		if ur := m.GetUpgradeRequired(); ur != nil {
			if ur.MinProtocolVersion != 9 {
				t.Fatalf("UpgradeRequired min = %d, want 9", ur.MinProtocolVersion)
			}
			break
		}
	}
	wantClose(ctx, t, c, websocket.StatusPolicyViolation, "upgrade required")
	if n := f.taskCount(); n != 0 {
		t.Fatalf("tasks = %d, want none", n)
	}

	// The settings mutation of that push was applied; the upgraded client resends the whole outbox and gets the
	// stored ack for it (dedupe by client_mut_id) and PAYMENT_REQUIRED, held, for the task.
	c9 := f.helloAs(ctx, protocol.Version)
	res := push(ctx, t, c9, f.ws, settings, task)
	if res[0].GetAck() == nil {
		t.Fatalf("resent settings = %v, want its stored ack", res[0])
	}
	if r := res[1].GetReject(); r == nil || r.Code != pb.RejectCode_REJECT_CODE_PAYMENT_REQUIRED {
		t.Fatalf("resent task = %v, want PAYMENT_REQUIRED", res[1])
	}
	var syncID int64
	if err := f.pool.QueryRow(context.Background(), `SELECT sync_id FROM applied_mutation WHERE client_mut_id = $1`, settings.ClientMutId).Scan(&syncID); err != nil {
		t.Fatal(err)
	}
	if uint64(syncID) != res[0].GetAck().SyncId {
		t.Fatalf("resent settings ack = %d, want the stored %d", res[0].GetAck().SyncId, syncID)
	}
}

func TestPushOldProtocolWithAccessAcks(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	f.entitle(time.Now().Add(14 * 24 * time.Hour))
	ctx := ctxT(t)
	c := f.helloAs(ctx, oldProtocol)
	res := push(ctx, t, c, f.ws, taskMut(f.inbox(), "trial", "", "a"))
	if res[0].GetAck() == nil {
		t.Fatalf("push result = %v, want an ack", res[0])
	}
	// A refusal for another reason is still a push result for an old client.
	bad := taskMut(f.inbox(), "bad", "", "b")
	bad.Id = "not-a-uuid"
	if r := push(ctx, t, c, f.ws, bad)[0].GetReject(); r == nil || r.Code != pb.RejectCode_REJECT_CODE_INVALID {
		t.Fatalf("push result = %v, want INVALID", r)
	}
}

func TestHTTPPushOldProtocolNoAccess426(t *testing.T) {
	t.Parallel()
	f := newFx(t, 256, nil)
	f.entitle(time.Now().Add(-time.Hour))
	path := "/sync/push?ws=" + f.ws.String()
	body, _ := proto.Marshal(&pb.Push{Mutations: []*pb.Mutation{taskMut(f.inbox(), "held", "", "a")}})

	resp := f.do("POST", path, f.cookie, body, "X-TP-Protocol", "8")
	if resp.StatusCode != http.StatusUpgradeRequired || resp.Header.Get("Content-Type") != "application/json" ||
		resp.Header.Get("Cache-Control") != "no-store" || strings.TrimSpace(string(resp.body)) != `{"error":"upgrade_required","min":9}` {
		t.Fatalf("old push without access: %d %v %s", resp.StatusCode, resp.Header, resp.body)
	}
	if n := f.taskCount(); n != 0 {
		t.Fatalf("tasks = %d, want none", n)
	}

	// Settings alone get no PAYMENT_REQUIRED, so an old client's push of them is answered as usual.
	sb, _ := proto.Marshal(&pb.Push{Mutations: []*pb.Mutation{f.settingsMut(1)}})
	var pr pb.PushResult
	resp = f.do("POST", path, f.cookie, sb, "X-TP-Protocol", "8")
	readBody(t, resp, &pr)
	if resp.StatusCode != http.StatusOK || len(pr.Results) != 1 || pr.Results[0].GetAck() == nil {
		t.Fatalf("old settings push: %d %v", resp.StatusCode, &pr)
	}

	// A current client gets the code itself.
	resp = f.do("POST", path, f.cookie, body)
	pr.Reset()
	readBody(t, resp, &pr)
	if resp.StatusCode != http.StatusOK || len(pr.Results) != 1 || pr.Results[0].GetReject().GetCode() != pb.RejectCode_REJECT_CODE_PAYMENT_REQUIRED {
		t.Fatalf("current push without access: %d %v", resp.StatusCode, &pr)
	}
}

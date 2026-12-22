//go:build integration

package engine_test

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"todopia/server/internal/planner"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

func readyMut(id uuid.UUID) *pb.Mutation {
	return &pb.Mutation{Entity: kindAtt, Id: id.String(), Op: pb.Op_OP_UPDATE, Mask: mask("upload_state"),
		Patch: &pb.Mutation_Attachment{Attachment: &pb.Attachment{UploadState: pb.UploadState_UPLOAD_STATE_READY}}}
}

// ApplySystem (A11): the server's own mutations through the push path, under the workspace lock,
// with the system actor, a minted UUIDv7 client_mut_id per mutation, the hooks and the publish.
func TestApplySystem(t *testing.T) {
	t.Parallel()
	e := newAttEnv(t)
	var hooked []engine.Change
	e.eng.OnApply(func(_ context.Context, _ pgx.Tx, chs []engine.Change) error {
		hooked = append(hooked, chs...)
		return nil
	})
	task, a := uuid.New(), uuid.Must(uuid.NewV7())
	e.applyAll(newTaskMut(task, e.inbox(), "t", "a1"), attMut(a, task))

	// A client may not do it.
	client := readyMut(a)
	client.ClientMutId = uuid.NewString()
	wantReject(t, e.apply(client)[0], pb.RejectCode_REJECT_CODE_INVALID)

	since, published, hooks := e.lastSync(), len(e.pub.got), len(hooked)
	m := readyMut(a)
	if err := e.eng.ApplySystem(e.ctx, e.ws, []*pb.Mutation{m}); err != nil {
		t.Fatal(err)
	}
	if m.ClientMutId != "" {
		t.Fatalf("ApplySystem changed the caller's mutation: %v", m)
	}
	chs := e.changes(since)
	if len(chs) != 1 {
		t.Fatalf("system update: %v", chs)
	}
	c := chs[0]
	cmid, err := uuid.Parse(c.ClientMutId)
	if err != nil || cmid.Version() != 7 || c.Op != pb.Op_OP_UPDATE || c.GetAttachment().GetUploadState() != pb.UploadState_UPLOAD_STATE_READY ||
		!c.GetAttachment().GetUpdatedAt().AsTime().Equal(e.clk.now()) {
		t.Fatalf("system change: %v (cmid %v)", c, err)
	}
	if len(e.pub.got) != published+1 || len(hooked) != hooks+1 || hooked[hooks].Msg.ClientMutId != c.ClientMutId {
		t.Fatalf("publish %d -> %d, hooks %d -> %d", published, len(e.pub.got), hooks, len(hooked))
	}
	var readyAt bool
	if err := e.pool.QueryRow(e.ctx, `SELECT ready_at IS NOT NULL FROM attachment WHERE id = $1`, a).Scan(&readyAt); err != nil || !readyAt {
		t.Fatalf("ready_at stamped: %v %v", readyAt, err)
	}

	// Two mutations get two client_mut_ids; a domain reject rolls the whole call back and is
	// returned as a *planner.Error.
	since = e.lastSync()
	err = e.eng.ApplySystem(e.ctx, e.ws, []*pb.Mutation{readyMut(a), readyMut(uuid.Must(uuid.NewV7()))})
	var pe *planner.Error
	if !errors.As(err, &pe) || pe.Code != planner.CodeNotFound {
		t.Fatalf("a system mutation of a missing row: %v", err)
	}
	if chs := e.changes(since); len(chs) != 0 {
		t.Fatalf("a rejected system call wrote %v", chs)
	}
	if err := e.eng.ApplySystem(e.ctx, e.ws, []*pb.Mutation{readyMut(a), readyMut(a)}); err != nil {
		t.Fatal(err)
	}
	if chs := e.changes(since); len(chs) != 2 || chs[0].ClientMutId == chs[1].ClientMutId {
		t.Fatalf("two system mutations: %v", chs)
	}

	// A system PURGE (the GC) enqueues the prefix.
	if err := e.eng.ApplySystem(e.ctx, e.ws, []*pb.Mutation{{Entity: kindAtt, Id: a.String(), Op: pb.Op_OP_PURGE}}); err != nil {
		t.Fatal(err)
	}
	if r := e.att(a); r.exists {
		t.Fatalf("system purge left %+v", r)
	}
	e.wantPurgedBlob(e.ws, a, e.clk.now())

	if err := e.eng.ApplySystem(e.ctx, uuid.New(), []*pb.Mutation{readyMut(a)}); !errors.Is(err, engine.ErrWorkspaceNotFound) {
		t.Fatalf("unknown workspace: %v", err)
	}
}

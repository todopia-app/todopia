//go:build integration

package engine_test

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

func lifeMut(id uuid.UUID, op pb.Op, data string, paths ...string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIFE_RECORD, Id: id.String(), Op: op, Mask: mask(paths...),
		Patch: &pb.Mutation_LifeRecord{LifeRecord: &pb.LifeRecord{Collection: "moods", Key: "2027-01-01", Data: data}}}
}

// ApplyFn builds its mutations after the workspace lock (ADR 0101): of many at once none is made from a copy that another
// has changed; the changes are Apply's, each in the log.
func TestApplyFnBuildsUnderTheLock(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := uuid.Must(uuid.NewV7())
	ackID(t, e.apply(lifeMut(id, pb.Op_OP_CREATE, `{"text":""}`, "collection", "key", "data"))[0])
	const n = 20
	errs := make(chan error, n)
	for range n {
		go func() {
			res, err := e.eng.ApplyFn(e.ctx, e.ws, e.user, func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error) {
				row, err := qs.GetLifeRecord(ctx, pgu(id))
				if err != nil {
					return nil, err
				}
				return []*pb.Mutation{lifeMut(id, pb.Op_OP_UPDATE, row.Data[:len(row.Data)-2]+`x"}`, "data")}, nil
			})
			if err == nil && res[0].GetAck() == nil {
				err = errors.New(res[0].String())
			}
			errs <- err
		}()
	}
	for range n {
		if err := <-errs; err != nil {
			t.Fatal(err)
		}
	}
	var data string
	if err := e.pool.QueryRow(e.ctx, `SELECT data FROM life_record WHERE id = $1`, id).Scan(&data); err != nil {
		t.Fatal(err)
	}
	if want := len(`{"text":""}`) + n; len(data) != want {
		t.Fatalf("%s: %d letters are lost", data, want-len(data))
	}
}

// build's error comes back as it is and nothing is written; too many mutations are refused; none built writes nothing;
// one who is no member never builds.
func TestApplyFnRefusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	boom := errors.New("boom")
	if _, err := e.eng.ApplyFn(e.ctx, e.ws, e.user, func(context.Context, *q.Queries) ([]*pb.Mutation, error) { return nil, boom }); !errors.Is(err, boom) {
		t.Errorf("build failed: %v", err)
	}
	if _, err := e.eng.ApplyFn(e.ctx, e.ws, e.user, func(context.Context, *q.Queries) ([]*pb.Mutation, error) {
		return make([]*pb.Mutation, engine.MaxMutations+1), nil
	}); !errors.Is(err, engine.ErrTooManyMutations) {
		t.Errorf("too many: %v", err)
	}
	if res, err := e.eng.ApplyFn(e.ctx, e.ws, e.user, func(context.Context, *q.Queries) ([]*pb.Mutation, error) { return nil, nil }); err != nil || len(res) != 0 {
		t.Errorf("none built: %v, %v", res, err)
	}
	if _, err := e.eng.ApplyFn(e.ctx, e.ws, uuid.New(), func(context.Context, *q.Queries) ([]*pb.Mutation, error) {
		t.Error("a stranger's mutations were built")
		return nil, nil
	}); !errors.Is(err, engine.ErrWorkspaceNotFound) {
		t.Errorf("a stranger: %v", err)
	}
}

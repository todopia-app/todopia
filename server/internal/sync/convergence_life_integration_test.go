//go:build integration

package sync_test

import (
	"sort"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"
	"pgregory.net/rapid"

	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

// Life records in the convergence test (ADR 0096): a create under one of a few keys (so that two devices often make the
// same one), an edit of the whole record, a purge; and the two-device scenario of one key made offline.

const kindLife = pb.EntityKind_ENTITY_KIND_LIFE_RECORD

const hitLifeSameKey = "life: two records of one collection and key"

var lifeOps = []string{"createLife", "createLife", "editLife", "editLife", "editLife", "purgeLife"}

func withLife(m *pb.Mutation, r *pb.LifeRecord, paths ...string) *pb.Mutation {
	m.Patch, m.Mask = &pb.Mutation_LifeRecord{LifeRecord: r}, mask(paths...)
	return m
}

func drawLifeData(rt *rapid.T) string {
	return rapid.SampledFrom([]string{`{}`, `{"mood":4}`, `{"text":"день\n🙂"}`, `{"n":[1,2,3],"x":null}`}).Draw(rt, "lifedata")
}

func (w *world) lifeStep(rt *rapid.T, c *simClient, rows map[string]proto.Message, op string) {
	if op == "createLife" {
		r := &pb.LifeRecord{Collection: rapid.SampledFrom([]string{"moods", "doc"}).Draw(rt, "lifecollection"),
			Key: rapid.SampledFrom([]string{"2026-11-12", "2026-11-13"}).Draw(rt, "lifekey"), Data: drawLifeData(rt)}
		w.enqueue(c, withLife(w.newMut(kindLife, w.id(), pb.Op_OP_CREATE), r, "collection", "key", "data"))
		return
	}
	var ids []string
	for id, r := range rows {
		if _, ok := r.(*pb.LifeRecord); ok {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return
	}
	sort.Strings(ids)
	id := pick(rt, "lifetarget", ids)
	if op == "purgeLife" {
		w.enqueue(c, w.newMut(kindLife, id, pb.Op_OP_PURGE))
		return
	}
	w.enqueue(c, withLife(w.newMut(kindLife, id, pb.Op_OP_UPDATE), &pb.LifeRecord{Data: drawLifeData(rt)}, "data"))
}

// dbLifeRows adds the workspace's life records to out.
func (w *world) dbLifeRows(rt *rapid.T, out map[string]proto.Message) {
	rows, err := w.pool.Query(w.ctx, `SELECT * FROM life_record WHERE workspace_id = $1`, pgtype.UUID{Bytes: w.ws, Valid: true})
	if err != nil {
		rt.Fatalf("life records: %v", err)
	}
	recs, err := pgx.CollectRows(rows, pgx.RowToStructByPos[q.LifeRecord])
	if err != nil {
		rt.Fatalf("collect life records: %v", err)
	}
	seen := map[string]bool{}
	for _, r := range recs {
		m := entity.LifeRecordToPB(r)
		out[m.Id] = m
		k := m.Collection + "/" + m.Key
		if seen[k] {
			w.hits[hitLifeSameKey] = true
		}
		seen[k] = true
	}
}

// Two devices make one journal day offline: both rows are kept and both devices hold the same two; the later arrival has
// the later updated_at, and an edit of the earlier row makes it the later one, in the bootstrap's order too.
func TestConvergenceLifeSameKeyOffline(t *testing.T) {
	p := newGoalPair(t)
	p.a.online, p.b.online = false, false
	create := func(c *simClient, data string) string {
		return p.mut(c, kindLife, uuid.NewString(), pb.Op_OP_CREATE, &pb.LifeRecord{Collection: "moods", Key: "2026-11-12", Data: data},
			"collection", "key", "data").Id
	}
	a, b := create(p.a, `{"mood":1}`), create(p.b, `{"mood":2}`)
	p.sync(p.a, p.b)
	p.converged()
	latest := func() string {
		t.Helper()
		snap, err := p.eng.Bootstrap(p.ctx, p.a.ws)
		if err != nil || len(snap.LifeRecords) != 2 {
			t.Fatalf("bootstrap: %v, records %v", err, snap.GetLifeRecords())
		}
		first, last := snap.LifeRecords[0], snap.LifeRecords[1]
		if !last.UpdatedAt.AsTime().After(first.UpdatedAt.AsTime()) {
			t.Fatalf("the later arrival is not later: %v %v", first, last)
		}
		return last.Id
	}
	if got := latest(); got != b {
		t.Fatalf("latest %s, want b's %s", got, b)
	}
	p.mut(p.b, kindLife, a, pb.Op_OP_UPDATE, &pb.LifeRecord{Data: `{"mood":3}`}, "data")
	p.sync(p.b)
	p.converged()
	if got := latest(); got != a {
		t.Fatalf("latest %s, want a's edited %s", got, a)
	}
	// Deleting the day purges both rows, each once.
	p.mut(p.a, kindLife, a, pb.Op_OP_PURGE, nil)
	p.mut(p.a, kindLife, b, pb.Op_OP_PURGE, nil)
	p.sync(p.a)
	p.converged()
	if len(p.reject) != 0 || p.b.confirmed[a] != nil || p.b.confirmed[b] != nil {
		t.Fatalf("after the purges: rejects %v, rows %v %v", p.reject, p.b.confirmed[a], p.b.confirmed[b])
	}
}

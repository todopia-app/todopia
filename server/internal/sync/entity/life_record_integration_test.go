//go:build integration

package entity_test

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/planner/liferecord"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

const kindLife = pb.EntityKind_ENTITY_KIND_LIFE_RECORD

func lifeMut(op pb.Op, id uuid.UUID, r *pb.LifeRecord, paths ...string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindLife, Id: id.String(), Op: op,
		Mask: &fieldmaskpb.FieldMask{Paths: paths}, Patch: &pb.Mutation_LifeRecord{LifeRecord: r}}
}

func lifeCreate(id uuid.UUID, collection, key, data string) *pb.Mutation {
	return lifeMut(pb.Op_OP_CREATE, id, &pb.LifeRecord{Collection: collection, Key: key, Data: data}, "collection", "key", "data")
}

func lifeOp(op pb.Op, id uuid.UUID, batch string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindLife, Id: id.String(), Op: op, TrashBatchId: batch}
}

// A record's CREATE, UPDATE and PURGE round-trip through Apply, the change log and Bootstrap, its data byte for byte.
func TestLifeRecordApplyRoundTrip(t *testing.T) {
	e := newAttEnv(t)
	id := uuid.Must(uuid.NewV7())
	const data = `{ "b": 1, "a": "nul \u0000, день 🙂" }`
	s := e.ack(e.apply(lifeCreate(id, "moods", "2026-12-31", data))[0])
	c := e.lastChange(s - 1)
	got := c.GetLifeRecord()
	if c.Entity != kindLife || c.Op != pb.Op_OP_CREATE || got.GetId() != id.String() || got.GetWorkspaceId() != e.ws.String() ||
		got.GetCollection() != "moods" || got.GetKey() != "2026-12-31" || got.GetData() != data || !got.GetCreatedAt().AsTime().Equal(e.now) {
		t.Fatalf("create change: %v", c)
	}
	if snap := e.snapshot().LifeRecords; len(snap) != 1 || snap[0].GetId() != id.String() || snap[0].GetData() != data {
		t.Fatalf("bootstrap records: %v", snap)
	}

	created := e.now
	e.now = e.now.Add(time.Minute)
	s = e.ack(e.apply(lifeMut(pb.Op_OP_UPDATE, id, &pb.LifeRecord{Data: `{"mood":5}`}, "data"))[0])
	if got := e.lastChange(s - 1).GetLifeRecord(); got.GetData() != `{"mood":5}` || got.GetKey() != "2026-12-31" ||
		!got.GetUpdatedAt().AsTime().Equal(e.now) || !got.GetCreatedAt().AsTime().Equal(created) {
		t.Fatalf("update change: %v", got)
	}

	// The same key again is a second row (ADR 0096 §3).
	twin := uuid.Must(uuid.NewV7())
	e.ack(e.apply(lifeCreate(twin, "moods", "2026-12-31", `{}`))[0])
	if snap := e.snapshot().LifeRecords; len(snap) != 2 {
		t.Fatalf("bootstrap after the same key: %v", snap)
	}

	s = e.ack(e.apply(lifeOp(pb.Op_OP_PURGE, id, ""))[0])
	if c := e.lastChange(s - 1); c.Op != pb.Op_OP_PURGE || c.EntityId != id.String() || c.Row != nil {
		t.Fatalf("purge change: %v", c)
	}
	if snap := e.snapshot().LifeRecords; len(snap) != 1 || snap[0].GetId() != twin.String() {
		t.Fatalf("bootstrap after purge: %v", snap)
	}
	e.reject(e.apply(lifeOp(pb.Op_OP_PURGE, id, ""))[0], pb.RejectCode_REJECT_CODE_NOT_FOUND)
	e.reject(e.apply(lifeMut(pb.Op_OP_UPDATE, id, &pb.LifeRecord{Data: `{}`}, "data"))[0], pb.RejectCode_REJECT_CODE_NOT_FOUND)
	// Undo of the purge re-creates it with the same id.
	e.ack(e.apply(lifeCreate(id, "moods", "2026-12-31", `{"mood":5}`))[0])
}

func TestLifeRecordRefusals(t *testing.T) {
	e := newAttEnv(t)
	id, other := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	e.ack(e.apply(lifeCreate(id, "board", "n1", `{"a":1}`))[0])
	for name, m := range map[string]*pb.Mutation{
		"existing id":           lifeCreate(id, "board", "n1", `{}`),
		"unknown collection":    lifeCreate(other, "tasks", "n1", `{}`),
		"empty key":             lifeCreate(other, "board", "", `{}`),
		"key too long":          lifeCreate(other, "board", strings.Repeat("k", 129), `{}`),
		"not JSON":              lifeCreate(other, "board", "n2", `{"a":`),
		"not an object":         lifeCreate(other, "board", "n2", `[1]`),
		"no data":               lifeMut(pb.Op_OP_CREATE, other, &pb.LifeRecord{Collection: "board", Key: "n2"}, "collection", "key"),
		"oversize":              lifeCreate(other, "board", "n2", `{"a":"`+strings.Repeat("x", liferecord.MaxDataBytes)+`"}`),
		"update to not JSON":    lifeMut(pb.Op_OP_UPDATE, id, &pb.LifeRecord{Data: "x"}, "data"),
		"update of the key":     lifeMut(pb.Op_OP_UPDATE, id, &pb.LifeRecord{Key: "n9"}, "key"),
		"of the collection":     lifeMut(pb.Op_OP_UPDATE, id, &pb.LifeRecord{Collection: "books"}, "collection"),
		"a server-owned field":  lifeMut(pb.Op_OP_UPDATE, id, &pb.LifeRecord{WorkspaceId: uuid.NewString()}, "workspace_id"),
		"client delete":         lifeOp(pb.Op_OP_DELETE, id, uuid.NewString()),
		"client restore":        lifeOp(pb.Op_OP_RESTORE, id, uuid.NewString()),
		"batch purge":           lifeOp(pb.Op_OP_PURGE, id, uuid.NewString()),
		"a patch of other kind": {ClientMutId: uuid.NewString(), Entity: kindLife, Id: id.String(), Op: pb.Op_OP_UPDATE, Mask: &fieldmaskpb.FieldMask{Paths: []string{"data"}}, Patch: &pb.Mutation_Goal{Goal: &pb.Goal{}}},
	} {
		t.Run(name, func(t *testing.T) { e.t = t; e.reject(e.apply(m)[0], pb.RejectCode_REJECT_CODE_INVALID) })
	}
	e.t = t

	// Another workspace neither sees the record nor takes its id.
	user2, ws2, _ := e.newAccount()
	e.reject(e.applyAs(ws2, user2, lifeMut(pb.Op_OP_UPDATE, id, &pb.LifeRecord{Data: `{}`}, "data"))[0], pb.RejectCode_REJECT_CODE_NOT_FOUND)
	e.reject(e.applyAs(ws2, user2, lifeOp(pb.Op_OP_PURGE, id, ""))[0], pb.RejectCode_REJECT_CODE_NOT_FOUND)
	e.reject(e.applyAs(ws2, user2, lifeCreate(id, "board", "n1", `{}`))[0], pb.RejectCode_REJECT_CODE_INVALID)

	// The largest record and the longest key are stored: the planner's bounds are the columns'.
	e.ack(e.apply(lifeCreate(other, "board", strings.Repeat("я", 128), `{"a":"`+strings.Repeat("x", liferecord.MaxDataBytes-8)+`"}`))[0])
	if snap := e.snapshot().LifeRecords; len(snap) != 2 {
		t.Fatalf("bootstrap: %d records", len(snap))
	}
	for _, c := range []string{"habits", "tx", "books", "budgets", "board", "doc", "heat", "moods", "accounts", "moves"} {
		e.ack(e.apply(lifeCreate(uuid.Must(uuid.NewV7()), c, "k", `{}`))[0])
	}
}

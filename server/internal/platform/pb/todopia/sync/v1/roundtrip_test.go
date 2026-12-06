package syncv1

import (
	"bytes"
	"testing"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
)

func TestHelloRoundTrip(t *testing.T) {
	in := &Hello{ProtocolVersion: 1, ClientId: "c1"}
	b, err := proto.Marshal(in)
	if err != nil {
		t.Fatal(err)
	}
	// Cross-language fixture: web/src/lib/core/pb.test.ts decodes these same bytes.
	if want := []byte{0x08, 0x01, 0x12, 0x02, 0x63, 0x31}; !bytes.Equal(b, want) {
		t.Fatalf("wire bytes = %x, want %x", b, want)
	}
	out := &Hello{}
	if err := proto.Unmarshal(b, out); err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(in, out) {
		t.Fatalf("round trip mismatch: %v != %v", in, out)
	}
}

func TestMutationRoundTrip(t *testing.T) {
	in := &Mutation{
		ClientMutId: "m1",
		Entity:      EntityKind_ENTITY_KIND_TASK,
		Id:          "t1",
		Op:          Op_OP_UPDATE,
		Mask:        &fieldmaskpb.FieldMask{Paths: []string{"title", "priority"}},
		Patch:       &Mutation_Task{Task: &Task{Title: "a", Priority: 3}},
	}
	b, err := proto.Marshal(in)
	if err != nil {
		t.Fatal(err)
	}
	out := &Mutation{}
	if err := proto.Unmarshal(b, out); err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(in, out) {
		t.Fatalf("round trip mismatch: %v != %v", in, out)
	}
}

func TestClientMessageOneof(t *testing.T) {
	in := &ClientMessage{Msg: &ClientMessage_Push{Push: &Push{
		WorkspaceId: "w1",
		Mutations:   []*Mutation{{ClientMutId: "m1"}},
	}}}
	b, err := proto.Marshal(in)
	if err != nil {
		t.Fatal(err)
	}
	out := &ClientMessage{}
	if err := proto.Unmarshal(b, out); err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(in, out) {
		t.Fatalf("round trip mismatch: %v != %v", in, out)
	}
	if n := len(out.GetPush().GetMutations()); n != 1 {
		t.Fatalf("mutations = %d, want 1", n)
	}
}

func TestAckWireBytes(t *testing.T) {
	b, err := proto.Marshal(&Ack{SyncId: 7})
	if err != nil {
		t.Fatal(err)
	}
	// Cross-language fixture: web/src/lib/core/pb.test.ts decodes these same bytes.
	if want := []byte{0x08, 0x07}; !bytes.Equal(b, want) {
		t.Fatalf("wire bytes = %x, want %x", b, want)
	}
}

package entity_test

import (
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/cover"
	"todopia/server/internal/planner/list"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

func wantInvalid(t *testing.T, err error, contains string) {
	t.Helper()
	var pe *planner.Error
	if !errors.As(err, &pe) || pe.Code != planner.CodeInvalid {
		t.Fatalf("want *planner.Error{CodeInvalid}, got %v", err)
	}
	if contains != "" && !strings.Contains(pe.Message, contains) {
		t.Fatalf("message %q does not name %q", pe.Message, contains)
	}
}

func TestListMergeMask(t *testing.T) {
	c := entity.ListCodec{}
	ws, id, parent := uuid.New(), uuid.New(), uuid.New()
	patch := &pb.List{
		Id: uuid.NewString(), WorkspaceId: uuid.NewString(), // must never be taken
		ParentId: parent.String(), Name: "Work", Color: "blue", Emoji: "x", SortKey: "a5",
		Kind: pb.ListKind_LIST_KIND_CUSTOM,
	}
	curParent := uuid.New() // differs from the patch's parent
	cur := entity.ListRow{List: list.List{ID: id, WorkspaceID: ws, Name: "Old", Color: "neutral", Emoji: "o",
		SortKey: "a1", Kind: list.KindCustom, ParentID: &curParent, CreatedAt: time.Unix(5, 0).UTC()}}

	for _, path := range []string{"parent_id", "name", "color", "emoji", "sort_key"} {
		got, err := c.Merge(cur, patch, []string{path}, ws, id)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		want := cur.List
		switch path {
		case "parent_id":
			want.ParentID = &parent
		case "name":
			want.Name = "Work"
		case "color":
			want.Color = "blue"
		case "emoji":
			want.Emoji = "x"
		case "sort_key":
			want.SortKey = "a5"
		}
		if g := got.(entity.ListRow).List; !reflect.DeepEqual(g, want) {
			t.Fatalf("%s: got %+v want %+v", path, g, want)
		}
	}
	if *cur.ParentID != curParent {
		t.Fatal("Merge mutated cur")
	}

	// create takes kind and sets id/workspace from the mutation
	got, err := c.Merge(nil, patch, []string{"kind", "name"}, ws, id)
	if err != nil {
		t.Fatal(err)
	}
	l := got.(entity.ListRow).List
	if l.ID != id || l.WorkspaceID != ws || l.Kind != list.KindCustom || l.Name != "Work" || l.SortKey != "" {
		t.Fatalf("create: %+v", l)
	}

	// kind is create-only
	_, err = c.Merge(cur, patch, []string{"kind"}, ws, id)
	wantInvalid(t, err, "kind")

	// empty parent_id with the path present clears the parent
	got, err = c.Merge(cur, &pb.List{}, []string{"parent_id"}, ws, id)
	if err != nil || got.(entity.ListRow).ParentID != nil {
		t.Fatalf("clear parent: %v %+v", err, got)
	}

	for _, bad := range []string{"workspace_id", "id", "created_at", "updated_at", "deleted_at", "trash_batch_id", "bogus", "name.x", ""} {
		_, err = c.Merge(cur, patch, []string{bad}, ws, id)
		wantInvalid(t, err, bad)
	}
	_, err = c.Merge(cur, &pb.List{ParentId: "not-a-uuid"}, []string{"parent_id"}, ws, id)
	wantInvalid(t, err, "parent_id")
	_, err = c.Merge(cur, &pb.Task{}, []string{"name"}, ws, id)
	wantInvalid(t, err, "")
	_, err = c.Merge(cur, nil, []string{"name"}, ws, id)
	wantInvalid(t, err, "")
	if _, err = c.Merge(cur, nil, nil, ws, id); err != nil {
		t.Fatalf("empty mask with nil patch: %v", err)
	}
}

func TestListPBRoundTrip(t *testing.T) {
	now := time.Date(2026, 5, 1, 10, 0, 0, 123000, time.UTC)
	p, b := uuid.New(), uuid.New()
	for _, in := range []list.List{
		{ID: uuid.New(), WorkspaceID: uuid.New(), Name: "A", SortKey: "a1", Kind: list.KindInbox, CreatedAt: now, UpdatedAt: now},
		{ID: uuid.New(), WorkspaceID: uuid.New(), ParentID: &p, Name: "B", Color: "pink", Emoji: "e", SortKey: "a2",
			Kind: list.KindCustom, CreatedAt: now, UpdatedAt: now, DeletedAt: &now, TrashBatchID: &b},
	} {
		out, err := entity.FromPBList(entity.ToPBList(in))
		if err != nil {
			t.Fatal(err)
		}
		if out.ID != in.ID || out.WorkspaceID != in.WorkspaceID || out.Name != in.Name || out.Color != in.Color ||
			out.Emoji != in.Emoji || out.SortKey != in.SortKey || out.Kind != in.Kind ||
			!out.CreatedAt.Equal(in.CreatedAt) || !out.UpdatedAt.Equal(in.UpdatedAt) {
			t.Fatalf("round trip: %+v != %+v", out, in)
		}
		if !reflect.DeepEqual(out.ParentID, in.ParentID) || !reflect.DeepEqual(out.TrashBatchID, in.TrashBatchID) {
			t.Fatalf("ids lost: %+v vs %+v", out, in)
		}
		if (out.DeletedAt == nil) != (in.DeletedAt == nil) || (in.DeletedAt != nil && !out.DeletedAt.Equal(*in.DeletedAt)) {
			t.Fatalf("deleted_at lost: %+v vs %+v", out, in)
		}
	}
	m := entity.ToPBList(list.List{Kind: list.KindCustom})
	if m.ParentId != "" || m.DeletedAt != nil || m.TrashBatchId != "" {
		t.Fatalf("nulls must encode as empty/unset: %+v", m)
	}
	if _, err := entity.FromPBList(&pb.List{Id: "zzz"}); err == nil {
		t.Fatal("bad id must error")
	}
	if _, err := entity.FromPBList(&pb.List{Kind: pb.ListKind_LIST_KIND_UNSPECIFIED}); err == nil {
		t.Fatal("unspecified kind must error")
	}
}

func TestRegistry(t *testing.T) {
	r := entity.Default(entity.Options{})
	for _, k := range []pb.EntityKind{pb.EntityKind_ENTITY_KIND_LIST, pb.EntityKind_ENTITY_KIND_TASK} {
		e, ok := r.Get(k)
		if !ok || e.Kind() != k {
			t.Fatalf("kind %v: %v %v", k, e, ok)
		}
	}
	if _, ok := r.Get(pb.EntityKind_ENTITY_KIND_UNSPECIFIED); ok {
		t.Fatal("unspecified must not resolve")
	}
}

func TestListMergeCover(t *testing.T) {
	c := entity.ListCodec{}
	ws, id := uuid.New(), uuid.New()
	photo := &cover.Cover{Source: cover.Unsplash, Ref: "https://images.unsplash.com/photo-1?ixid=abc&ixlib=rb-4.0.3",
		Color: "#c98a5a", FocusX: 50, FocusY: 30, PhotoID: "Dwu85P9SOIk", AuthorName: "Ana", AuthorUsername: "ana_m"}
	cur := entity.ListRow{List: list.List{ID: id, WorkspaceID: ws, Name: "Old", SortKey: "a1", Kind: list.KindCustom}}
	patch := &pb.List{Name: "New", Cover: &pb.TaskCover{
		Source: pb.CoverSource_COVER_SOURCE_UNSPLASH, Ref: photo.Ref, Color: photo.Color, FocusX: 50, FocusY: 30,
		PhotoId: photo.PhotoID, AuthorName: "Ana", AuthorUsername: "ana_m"}}
	got, err := c.Merge(cur, patch, []string{"cover"}, ws, id)
	if err != nil {
		t.Fatal(err)
	}
	set := got.(entity.ListRow)
	if set.Cover == nil || *set.Cover != *photo || set.Name != "Old" {
		t.Fatalf("set: %+v", set.List)
	}
	// a patch without a cover under the mask clears it
	got, err = c.Merge(set, &pb.List{}, []string{"cover"}, ws, id)
	if err != nil || got.(entity.ListRow).Cover != nil {
		t.Fatalf("clear: %v %+v", err, got)
	}
	// another mask path keeps it
	got, err = c.Merge(set, patch, []string{"name"}, ws, id)
	if err != nil || got.(entity.ListRow).Cover == nil || *got.(entity.ListRow).Cover != *photo || got.(entity.ListRow).Name != "New" {
		t.Fatalf("keep: %v %+v", err, got)
	}
	// the cover reaches the protocol message and back
	m := entity.ToPBList(set.List)
	if !proto.Equal(m.Cover, patch.Cover) {
		t.Fatalf("to pb: %v", m.Cover)
	}
	back, err := entity.FromPBList(m)
	if err != nil || back.Cover == nil || *back.Cover != *photo {
		t.Fatalf("from pb: %v %+v", err, back.Cover)
	}
	if _, err := c.Merge(cur, &pb.List{Cover: &pb.TaskCover{Source: pb.CoverSource(4)}}, []string{"cover"}, ws, id); err == nil {
		t.Fatal("source 4 must be an error")
	}
}

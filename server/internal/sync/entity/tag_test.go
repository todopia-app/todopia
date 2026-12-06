package entity_test

import (
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner/tag"
	"todopia/server/internal/planner/tasktag"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

func TestTagMergeMask(t *testing.T) {
	c := entity.TagCodec{}
	ws, id := uuid.New(), uuid.New()
	patch := &pb.Tag{Id: uuid.NewString(), WorkspaceId: uuid.NewString(), Name: "work", Color: "blue", SortKey: "a5"}
	cur := entity.TagRow{Tag: tag.Tag{ID: id, WorkspaceID: ws, Name: "old", Color: "red", SortKey: "a1", CreatedAt: time.Unix(5, 0).UTC()}}

	for _, path := range []string{"name", "color", "sort_key"} {
		got, err := c.Merge(cur, patch, []string{path}, ws, id)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		want := cur.Tag
		switch path {
		case "name":
			want.Name = "work"
		case "color":
			want.Color = "blue"
		case "sort_key":
			want.SortKey = "a5"
		}
		if g := got.(entity.TagRow).Tag; !reflect.DeepEqual(g, want) {
			t.Fatalf("%s: got %+v want %+v", path, g, want)
		}
	}
	if cur.Name != "old" {
		t.Fatal("Merge mutated cur")
	}

	got, err := c.Merge(nil, patch, []string{"name", "sort_key"}, ws, id)
	if err != nil {
		t.Fatal(err)
	}
	if g := got.(entity.TagRow).Tag; g.ID != id || g.WorkspaceID != ws || g.Name != "work" || g.Color != "" {
		t.Fatalf("create: %+v", g)
	}

	for _, p := range []string{"id", "workspace_id", "created_at", "updated_at", "deleted_at", "trash_batch_id", "emoji", "kind"} {
		_, err := c.Merge(cur, patch, []string{p}, ws, id)
		wantInvalid(t, err, p)
	}
	_, err = c.Merge(cur, &pb.List{}, []string{"name"}, ws, id)
	wantInvalid(t, err, "")
}

func TestTaskTagMergeMask(t *testing.T) {
	c := entity.TaskTagCodec{}
	ws, task, tg := uuid.New(), uuid.New(), uuid.New()
	id := tasktag.LinkID(task, tg)
	patch := &pb.TaskTag{Id: uuid.NewString(), WorkspaceId: uuid.NewString(), TaskId: task.String(), TagId: tg.String()}

	got, err := c.Merge(nil, patch, []string{"task_id", "tag_id"}, ws, id)
	if err != nil {
		t.Fatal(err)
	}
	if l := got.(entity.TaskTagRow).TaskTag; l.ID != id || l.WorkspaceID != ws || l.TaskID != task || l.TagID != tg {
		t.Fatalf("create: %+v", l)
	}

	cur := got
	for _, p := range []string{"task_id", "tag_id"} { // create-only
		_, err := c.Merge(cur, patch, []string{p}, ws, id)
		wantInvalid(t, err, p)
	}
	for _, p := range []string{"id", "workspace_id", "created_at", "updated_at", "deleted_at", "trash_batch_id", "name"} {
		_, err := c.Merge(nil, patch, []string{"task_id", "tag_id", p}, ws, id)
		wantInvalid(t, err, p)
	}
	for _, m := range []*pb.TaskTag{{TaskId: task.String()}, {TagId: tg.String()}, {TaskId: "nope", TagId: tg.String()}} {
		_, err := c.Merge(nil, m, []string{"task_id", "tag_id"}, ws, id)
		wantInvalid(t, err, "")
	}

	at := time.Unix(9, 0).UTC()
	_, err = c.SetTrash(cur, &at, &id, at)
	wantInvalid(t, err, "")
}

func TestTagPBRoundTrip(t *testing.T) {
	at := time.Date(2026, 11, 14, 10, 0, 0, 123000, time.UTC)
	batch := uuid.New()
	g := tag.Tag{ID: uuid.New(), WorkspaceID: uuid.New(), Name: "work", Color: "amber", SortKey: "a1",
		CreatedAt: at, UpdatedAt: at.Add(time.Second), DeletedAt: &at, TrashBatchID: &batch}
	back, err := entity.FromPBTag(entity.ToPBTag(g))
	if err != nil || !reflect.DeepEqual(back, g) {
		t.Fatalf("tag round trip: %+v %v", back, err)
	}
	task, tg := uuid.New(), uuid.New()
	l := tasktag.TaskTag{ID: tasktag.LinkID(task, tg), WorkspaceID: uuid.New(), TaskID: task, TagID: tg, CreatedAt: at, UpdatedAt: at}
	lb, err := entity.FromPBTaskTag(entity.ToPBTaskTag(l))
	if err != nil || !reflect.DeepEqual(lb, l) {
		t.Fatalf("link round trip: %+v %v", lb, err)
	}
	if _, err := entity.FromPBTaskTag(&pb.TaskTag{Id: "x"}); err == nil {
		t.Fatal("malformed link id accepted")
	}

	// Encode is deterministic and decodes to the same message.
	enc, err := entity.TagCodec{}.Encode(entity.TagRow{Tag: g})
	if err != nil {
		t.Fatal(err)
	}
	var m pb.Tag
	if err := proto.Unmarshal(enc, &m); err != nil || !proto.Equal(&m, entity.ToPBTag(g)) {
		t.Fatalf("encode: %v %v", &m, err)
	}
}

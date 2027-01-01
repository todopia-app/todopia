package entity_test

import (
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/planner/goal"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

var goalPaths = []string{"title", "color", "unit", "prefix", "start_value", "start_date", "target_value", "deadline", "milestones", "sort_key",
	"measure", "why", "area"}

func TestGoalMergeMask(t *testing.T) {
	c := entity.GoalCodec{}
	ws, id := uuid.New(), uuid.New()
	patch := &pb.Goal{Id: uuid.NewString(), WorkspaceId: uuid.NewString(), Title: "Weight", Color: "green", Unit: "kg", Prefix: "~",
		StartValue: 92, StartDate: "2026-03-01", TargetValue: 80, Deadline: "2026-09-01", Milestones: []float64{90, 85}, SortKey: "a5",
		Measure: pb.GoalMeasure_GOAL_MEASURE_STEPS, Why: "To run again", Area: "body"}
	cur := entity.GoalRow{Goal: goal.Goal{ID: id, WorkspaceID: ws, Title: "old", Color: "red", Unit: "lb", StartValue: 1,
		StartDate: "2026-01-01", TargetValue: 2, Milestones: []float64{1.5}, SortKey: "a1", CreatedAt: time.Unix(5, 0).UTC()}}

	for _, path := range goalPaths {
		got, err := c.Merge(cur, patch, []string{path}, ws, id)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		want := cur.Goal
		switch path {
		case "title":
			want.Title = "Weight"
		case "color":
			want.Color = "green"
		case "unit":
			want.Unit = "kg"
		case "prefix":
			want.Prefix = "~"
		case "start_value":
			want.StartValue = 92
		case "start_date":
			want.StartDate = "2026-03-01"
		case "target_value":
			want.TargetValue = 80
		case "deadline":
			want.Deadline = "2026-09-01"
		case "milestones":
			want.Milestones = []float64{90, 85}
		case "sort_key":
			want.SortKey = "a5"
		case "measure":
			want.Measure = goal.MeasureSteps
		case "why":
			want.Why = "To run again"
		case "area":
			want.Area = "body"
		}
		if g := got.(entity.GoalRow).Goal; !reflect.DeepEqual(g, want) {
			t.Fatalf("%s: got %+v want %+v", path, g, want)
		}
	}
	if cur.Title != "old" || !reflect.DeepEqual(cur.Milestones, []float64{1.5}) {
		t.Fatal("Merge mutated cur")
	}
	// The merged milestones do not alias the patch's.
	got, err := c.Merge(nil, patch, goalPaths, ws, id)
	if err != nil {
		t.Fatal(err)
	}
	patch.Milestones[0] = 0
	if g := got.(entity.GoalRow).Goal; g.ID != id || g.WorkspaceID != ws || g.Title != "Weight" || g.Milestones[0] != 90 {
		t.Fatalf("create: %+v", g)
	}

	for _, p := range []string{"id", "workspace_id", "created_at", "updated_at", "deleted_at", "trash_batch_id", "name", "emoji"} {
		_, err := c.Merge(cur, patch, []string{p}, ws, id)
		wantInvalid(t, err, p)
	}
	_, err = c.Merge(cur, &pb.Goal{Measure: 9}, []string{"measure"}, ws, id)
	wantInvalid(t, err, "measure")
	_, err = c.Merge(cur, &pb.Tag{}, []string{"title"}, ws, id)
	wantInvalid(t, err, "")
}

func TestGoalPBAndEncode(t *testing.T) {
	at := time.Date(2026, 12, 13, 10, 0, 0, 123000, time.UTC)
	batch := uuid.New()
	g := goal.Goal{ID: uuid.New(), WorkspaceID: uuid.New(), Title: "Weight", Color: "green", Unit: "kg", Prefix: "~",
		StartValue: 92.5, StartDate: "2026-03-01", TargetValue: 80, Deadline: "2026-09-01", Milestones: []float64{90, 85}, SortKey: "a1",
		CreatedAt: at, UpdatedAt: at.Add(time.Second), DeletedAt: &at, TrashBatchID: &batch}
	want := &pb.Goal{Id: g.ID.String(), WorkspaceId: g.WorkspaceID.String(), Title: "Weight", Color: "green", Unit: "kg", Prefix: "~",
		StartValue: 92.5, StartDate: "2026-03-01", TargetValue: 80, Deadline: "2026-09-01", Milestones: []float64{90, 85}, SortKey: "a1",
		CreatedAt: timestamppb.New(at), UpdatedAt: timestamppb.New(at.Add(time.Second)), DeletedAt: timestamppb.New(at), TrashBatchId: batch.String()}
	if got := entity.ToPBGoal(g); !proto.Equal(got, want) {
		t.Fatalf("ToPBGoal: %v, want %v", got, want)
	}
	enc, err := entity.GoalCodec{}.Encode(entity.GoalRow{Goal: g})
	if err != nil {
		t.Fatal(err)
	}
	var m pb.Goal
	if err := proto.Unmarshal(enc, &m); err != nil || !proto.Equal(&m, want) {
		t.Fatalf("encode: %v %v", &m, err)
	}
	var ch pb.Change
	if _, err := (entity.GoalCodec{}).EncodeChange(entity.GoalRow{Goal: g}, &ch); err != nil || !proto.Equal(ch.GetGoal(), want) {
		t.Fatalf("encode change: %v %v", &ch, err)
	}

	// The stored row converts to the same message (bootstrap); no deadline, no milestones.
	r := q.Goal{ID: pgtype.UUID{Bytes: g.ID, Valid: true}, WorkspaceID: pgtype.UUID{Bytes: g.WorkspaceID, Valid: true}, Title: "Weight",
		Color: "green", Unit: "kg", StartValue: 92.5, StartDate: pgtype.Date{Time: time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC), Valid: true},
		TargetValue: 80, Milestones: []float64{}, SortKey: "a1", Measure: "number",
		CreatedAt: pgtype.Timestamptz{Time: at, Valid: true}, UpdatedAt: pgtype.Timestamptz{Time: at, Valid: true}}
	wantRow := &pb.Goal{Id: g.ID.String(), WorkspaceId: g.WorkspaceID.String(), Title: "Weight", Color: "green", Unit: "kg",
		StartValue: 92.5, StartDate: "2026-03-01", TargetValue: 80, SortKey: "a1", CreatedAt: timestamppb.New(at), UpdatedAt: timestamppb.New(at)}
	if got := entity.GoalToPB(r); !proto.Equal(got, wantRow) {
		t.Fatalf("GoalToPB: %v, want %v", got, wantRow)
	}

	// A goal is trashable: SetTrash stamps the trash fields (truncated to microseconds, the batch kept) and clears them.
	live := g
	live.DeletedAt, live.TrashBatchID = nil, nil
	trashAt, batch2 := at.Add(time.Hour+999), uuid.New()
	n, err := entity.GoalCodec{}.SetTrash(entity.GoalRow{Goal: live}, &trashAt, &batch2, trashAt)
	if gr := n.(entity.GoalRow); err != nil || gr.DeletedAt == nil || !gr.DeletedAt.Equal(at.Add(time.Hour)) ||
		gr.TrashBatchID == nil || *gr.TrashBatchID != batch2 || !gr.UpdatedAt.Equal(at.Add(time.Hour)) {
		t.Fatalf("set trash: %+v %v", n, err)
	}
	n, err = entity.GoalCodec{}.SetTrash(n, nil, nil, at.Add(2*time.Hour))
	if gr := n.(entity.GoalRow); err != nil || gr.DeletedAt != nil || gr.TrashBatchID != nil || !gr.UpdatedAt.Equal(at.Add(2*time.Hour)) {
		t.Fatalf("clear trash: %+v %v", n, err)
	}
}

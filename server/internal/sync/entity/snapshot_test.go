package entity_test

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner/cover"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/sync/entity"
)

// The bootstrap's and the archive's direct row → message conversions (ListToPB, TaskToPB,
// TagToPB, TaskTagToPB) skip the domain value for speed; they must give exactly what the change
// log's path gives (ToPB of FromDB), field for field, or a bootstrapped client and a pulling one
// would disagree. A field added to a row must be added to both.

func pgID() pgtype.UUID { return pgtype.UUID{Bytes: uuid.New(), Valid: true} }

func pgTime(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

func pgDay(y int, m time.Month, d int) pgtype.Date {
	return pgtype.Date{Time: time.Date(y, m, d, 0, 0, 0, 0, time.UTC), Valid: true}
}

func TestTaskToPBMatchesTheDomainPath(t *testing.T) {
	at := time.Date(2026, 11, 21, 9, 30, 15, 123456000, time.FixedZone("x", 3*3600))
	coverJSON, err := entity.CoverJSON(&cover.Cover{
		Source: cover.Unsplash, Ref: "https://images.unsplash.com/photo-1", Color: "#112233",
		FocusX: 40, FocusY: 60, PhotoID: "abc_1", AuthorName: "A B", AuthorUsername: "ab",
	})
	if err != nil {
		t.Fatal(err)
	}
	rows := map[string]q.Task{
		"minimal": {
			ID: pgID(), WorkspaceID: pgID(), ListID: pgID(), Title: "t", Status: "todo", SortKey: "a1",
			ScheduleKind: "none", RepeatMode: "", Reminders: []byte("[]"), CreatedAt: pgTime(at), UpdatedAt: pgTime(at),
		},
		"timed, repeating, trashed, with reminders, cover and exdates": {
			ID: pgID(), WorkspaceID: pgID(), ListID: pgID(), ParentTaskID: pgID(), Title: "full", DescriptionMd: "**md** att:x",
			Status: "done", Priority: 3, SortKey: "b2", CompletedAt: pgTime(at.Add(time.Hour)), ScheduleKind: "timed",
			StartAt: pgTime(at), EndAt: pgTime(at.Add(90 * time.Minute)), Tz: pgtype.Text{String: "Europe/Kyiv", Valid: true},
			CreatedAt: pgTime(at.Add(-time.Hour)), UpdatedAt: pgTime(at), DeletedAt: pgTime(at.Add(2 * time.Hour)), TrashBatchID: pgID(),
			Rrule: "FREQ=WEEKLY;BYDAY=MO,WE", RepeatMode: "due", Exdates: []pgtype.Date{pgDay(2026, 11, 23), pgDay(2026, 11, 25)},
			Reminders: []byte(`[{"before_min":15},{"before_min":0}]`), Cover: coverJSON, HeaderSortKey: "h1",
		},
		"all-day backlog": {
			ID: pgID(), WorkspaceID: pgID(), ListID: pgID(), Title: "day", Status: "backlog", Priority: 1, SortKey: "c",
			ScheduleKind: "all_day", StartDate: pgDay(2026, 11, 21), EndDate: pgDay(2026, 11, 22),
			Reminders: []byte(`[{"days_before":1,"minute":540}]`), CreatedAt: pgTime(at), UpdatedAt: pgTime(at),
		},
		"note": {
			ID: pgID(), WorkspaceID: pgID(), ListID: pgID(), Title: "n", Status: "note", SortKey: "d",
			ScheduleKind: "none", Reminders: []byte("[]"), CreatedAt: pgTime(at), UpdatedAt: pgTime(at),
		},
	}
	for name, r := range rows {
		t.Run(name, func(t *testing.T) {
			got, err := entity.TaskToPB(r)
			if err != nil {
				t.Fatal(err)
			}
			d, err := entity.TaskFromDB(r)
			if err != nil {
				t.Fatal(err)
			}
			want, err := entity.ToPBTask(d)
			if err != nil {
				t.Fatal(err)
			}
			if !proto.Equal(got, want) {
				t.Fatalf("direct %v\n domain %v", got, want)
			}
		})
	}
	bad := rows["minimal"]
	bad.Priority = 4
	if _, err := entity.TaskToPB(bad); err == nil {
		t.Fatal("priority 4 must be refused, as TaskFromDB refuses it")
	}
}

func TestListTagLinkToPBMatchTheDomainPath(t *testing.T) {
	at := time.Date(2026, 11, 21, 9, 30, 15, 0, time.UTC)
	listCover, err := entity.CoverJSON(domainCover())
	if err != nil {
		t.Fatal(err)
	}
	for name, r := range map[string]q.List{
		"covered": {ID: pgID(), WorkspaceID: pgID(), Name: "Trip", SortKey: "c", Kind: "custom", CreatedAt: pgTime(at), UpdatedAt: pgTime(at), Cover: listCover},
		"inbox":   {ID: pgID(), WorkspaceID: pgID(), Name: "Inbox", SortKey: "a", Kind: "inbox", CreatedAt: pgTime(at), UpdatedAt: pgTime(at)},
		"nested, trashed": {ID: pgID(), WorkspaceID: pgID(), ParentID: pgID(), Name: "Sub", Color: "#ff0000", Emoji: "📚", SortKey: "b",
			Kind: "custom", CreatedAt: pgTime(at), UpdatedAt: pgTime(at), DeletedAt: pgTime(at), TrashBatchID: pgID()},
	} {
		got, err := entity.ListToPB(r)
		if err != nil {
			t.Fatal(err)
		}
		dom, err := entity.ListFromDB(r)
		if err != nil {
			t.Fatal(err)
		}
		if want := entity.ToPBList(dom); !proto.Equal(got, want) {
			t.Fatalf("list %s: direct %v\n domain %v", name, got, want)
		}
	}
	for name, r := range map[string]q.Tag{
		"live":    {ID: pgID(), WorkspaceID: pgID(), Name: "work", Color: "#00ff00", SortKey: "a", CreatedAt: pgTime(at), UpdatedAt: pgTime(at)},
		"trashed": {ID: pgID(), WorkspaceID: pgID(), Name: "old", SortKey: "b", CreatedAt: pgTime(at), UpdatedAt: pgTime(at), DeletedAt: pgTime(at), TrashBatchID: pgID()},
	} {
		if got, want := entity.TagToPB(r), entity.ToPBTag(entity.TagFromDB(r)); !proto.Equal(got, want) {
			t.Fatalf("tag %s: direct %v\n domain %v", name, got, want)
		}
	}
	l := q.TaskTag{ID: pgID(), WorkspaceID: pgID(), TaskID: pgID(), TagID: pgID(), CreatedAt: pgTime(at), UpdatedAt: pgTime(at.Add(time.Second))}
	if got, want := entity.TaskTagToPB(l), entity.ToPBTaskTag(entity.TaskTagFromDB(l)); !proto.Equal(got, want) {
		t.Fatalf("task_tag: direct %v\n domain %v", got, want)
	}
}

package tasktag_test

import (
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/tasktag"
)

// The web client mirrors Namespace and this vector; both sides must agree. The expected id was
// computed independently (Python: SHA-1 over namespace || task || tag, version 5, RFC 4122 variant).
func TestLinkIDVector(t *testing.T) {
	task := uuid.MustParse("01900000-0000-7000-8000-000000000001")
	tag := uuid.MustParse("01900000-0000-7000-8000-000000000002")
	want := uuid.MustParse("de2cde0f-1a39-55a1-bcaa-43c445f1f470")
	if got := tasktag.LinkID(task, tag); got != want {
		t.Fatalf("LinkID = %s, want %s", got, want)
	}
	if tasktag.LinkID(tag, task) == want {
		t.Fatal("LinkID must depend on argument order")
	}
}

func TestTaskTagValidate(t *testing.T) {
	okFacts := tasktag.Facts{TaskFound: true, TaskLive: true, TaskSameWS: true, TagFound: true, TagLive: true, TagSameWS: true}
	code := func(c planner.Code) *planner.Code { return &c }
	tests := []struct {
		name string
		mod  func(l *tasktag.TaskTag, f *tasktag.Facts)
		op   planner.Op
		want *planner.Code // nil = accepted
	}{
		{"create ok", func(l *tasktag.TaskTag, f *tasktag.Facts) {}, planner.OpCreate, nil},
		{"id mismatch", func(l *tasktag.TaskTag, f *tasktag.Facts) { l.ID = uuid.New() }, planner.OpCreate, code(planner.CodeInvalid)},
		{"task missing", func(l *tasktag.TaskTag, f *tasktag.Facts) { f.TaskFound = false }, planner.OpCreate, code(planner.CodeNotFound)},
		{"tag missing", func(l *tasktag.TaskTag, f *tasktag.Facts) { f.TagFound = false }, planner.OpCreate, code(planner.CodeNotFound)},
		{"task trashed", func(l *tasktag.TaskTag, f *tasktag.Facts) { f.TaskLive = false }, planner.OpCreate, code(planner.CodeDeleted)},
		{"tag trashed", func(l *tasktag.TaskTag, f *tasktag.Facts) { f.TagLive = false }, planner.OpCreate, code(planner.CodeDeleted)},
		{"foreign task", func(l *tasktag.TaskTag, f *tasktag.Facts) { f.TaskSameWS = false }, planner.OpCreate, code(planner.CodeForbidden)},
		{"foreign tag", func(l *tasktag.TaskTag, f *tasktag.Facts) { f.TagSameWS = false }, planner.OpCreate, code(planner.CodeForbidden)},
		{"update", func(l *tasktag.TaskTag, f *tasktag.Facts) {}, planner.OpUpdate, code(planner.CodeInvalid)},
		{"delete", func(l *tasktag.TaskTag, f *tasktag.Facts) {}, planner.OpDelete, code(planner.CodeInvalid)},
		{"purge ok", func(l *tasktag.TaskTag, f *tasktag.Facts) { *f = tasktag.Facts{} }, planner.OpPurge, nil},
		{"purge ignores id", func(l *tasktag.TaskTag, f *tasktag.Facts) { l.ID = uuid.New() }, planner.OpPurge, nil},
		{"restore unsupported", func(l *tasktag.TaskTag, f *tasktag.Facts) {}, planner.OpRestore, code(planner.CodeInvalid)},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			task, tag := uuid.New(), uuid.New()
			l := tasktag.TaskTag{ID: tasktag.LinkID(task, tag), WorkspaceID: uuid.New(), TaskID: task, TagID: tag}
			f := okFacts
			tc.mod(&l, &f)
			err := tasktag.Validate(l, tc.op, f)
			switch {
			case tc.want == nil && err != nil:
				t.Fatalf("want accepted, got %v (code %d)", err, err.Code)
			case tc.want != nil && err == nil:
				t.Fatalf("want code %d, got accepted", *tc.want)
			case tc.want != nil && err.Code != *tc.want:
				t.Fatalf("want code %d, got %d (%v)", *tc.want, err.Code, err)
			}
		})
	}
}

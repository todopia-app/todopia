package tag_test

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/tag"
)

func base() tag.Tag {
	return tag.Tag{ID: uuid.New(), WorkspaceID: uuid.New(), Name: "work", SortKey: "a1"}
}

func TestTagValidate(t *testing.T) {
	invalid := planner.CodeInvalid
	tests := []struct {
		name string
		mod  func(g *tag.Tag)
		op   planner.Op
		want *planner.Code // nil = accepted
	}{
		{"name ok", func(g *tag.Tag) {}, planner.OpCreate, nil},
		{"name trimmed", func(g *tag.Tag) { g.Name = "  work\t" }, planner.OpUpdate, nil},
		{"64 runes", func(g *tag.Tag) { g.Name = strings.Repeat("é", 64) }, planner.OpCreate, nil},
		{"empty", func(g *tag.Tag) { g.Name = "" }, planner.OpCreate, &invalid},
		{"blank", func(g *tag.Tag) { g.Name = " \t " }, planner.OpCreate, &invalid},
		{"65 runes", func(g *tag.Tag) { g.Name = strings.Repeat("é", 65) }, planner.OpCreate, &invalid},
		{"space inside", func(g *tag.Tag) { g.Name = "to do" }, planner.OpCreate, &invalid},
		{"tab", func(g *tag.Tag) { g.Name = "to\tdo" }, planner.OpUpdate, &invalid},
		{"newline", func(g *tag.Tag) { g.Name = "to\ndo" }, planner.OpCreate, &invalid},
		{"unicode space", func(g *tag.Tag) { g.Name = "to\u00a0do" }, planner.OpCreate, &invalid},
		{"NUL", func(g *tag.Tag) { g.Name = "wo\x00rk" }, planner.OpCreate, &invalid},
		{"hue ok", func(g *tag.Tag) { g.Color = "purple" }, planner.OpCreate, nil},
		{"no colour ok", func(g *tag.Tag) { g.Color = "" }, planner.OpCreate, nil},
		{"hex colour", func(g *tag.Tag) { g.Color = "#ff0000" }, planner.OpCreate, &invalid},
		{"NUL colour", func(g *tag.Tag) { g.Color = "blue\x00" }, planner.OpCreate, &invalid},
		{"bad sort key", func(g *tag.Tag) { g.SortKey = "a0" }, planner.OpUpdate, &invalid},
		{"empty sort key", func(g *tag.Tag) { g.SortKey = "" }, planner.OpCreate, &invalid},
		{"delete skips fields", func(g *tag.Tag) { g.Name = "to do"; g.SortKey = "" }, planner.OpDelete, nil},
		{"purge skips fields", func(g *tag.Tag) { g.Name = ""; g.Color = "#fff" }, planner.OpPurge, nil},
		{"restore unsupported", func(g *tag.Tag) {}, planner.OpRestore, &invalid},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			g := base()
			tc.mod(&g)
			var f tag.Facts
			if tc.op != planner.OpCreate {
				prev := base()
				f.Prev = &prev
			}
			err := tag.Validate(g, tc.op, f)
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

func TestTagValidatePrev(t *testing.T) {
	trashed := base()
	at := time.Unix(1, 0)
	trashed.DeletedAt = &at
	live := base()
	code := func(c planner.Code) *planner.Code { return &c }
	tests := []struct {
		name string
		op   planner.Op
		prev *tag.Tag
		want *planner.Code
	}{
		{"create of an existing id", planner.OpCreate, &live, code(planner.CodeInvalid)},
		{"update missing", planner.OpUpdate, nil, code(planner.CodeNotFound)},
		{"update trashed", planner.OpUpdate, &trashed, code(planner.CodeDeleted)},
		{"delete missing", planner.OpDelete, nil, code(planner.CodeNotFound)},
		{"delete trashed", planner.OpDelete, &trashed, code(planner.CodeDeleted)},
		{"delete live", planner.OpDelete, &live, nil},
		{"purge missing", planner.OpPurge, nil, code(planner.CodeNotFound)},
		{"purge trashed", planner.OpPurge, &trashed, nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			err := tag.Validate(base(), tc.op, tag.Facts{Prev: tc.prev})
			switch {
			case tc.want == nil && err != nil:
				t.Fatalf("want accepted, got %v", err)
			case tc.want != nil && (err == nil || err.Code != *tc.want):
				t.Fatalf("want code %d, got %v", *tc.want, err)
			}
		})
	}
}

func TestNormalizeTrimsName(t *testing.T) {
	g := base()
	g.Name = " \twork\n"
	tag.Normalize(&g)
	if g.Name != "work" {
		t.Fatalf("name = %q, want %q", g.Name, "work")
	}
}

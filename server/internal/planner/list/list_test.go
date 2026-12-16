package list_test

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/cover"
	"todopia/server/internal/planner/list"
)

func ids(n int) []uuid.UUID {
	out := make([]uuid.UUID, n)
	for i := range out {
		out[i] = uuid.New()
	}
	return out
}

func base() list.List {
	return list.List{ID: uuid.New(), WorkspaceID: uuid.New(), Name: "Work", Kind: "custom", SortKey: "a1"}
}

func TestListValidate(t *testing.T) {
	now := time.Now()
	pid := uuid.New()
	okParent := list.Facts{ParentFound: true, ParentLive: true, ParentSameWS: true}

	type tc struct {
		name string
		mod  func(l *list.List)
		op   planner.Op
		f    func(l list.List) list.Facts
		want *planner.Code
	}
	c := func(x planner.Code) *planner.Code { return &x }
	live := func(l list.List) *list.List { p := l; p.Kind = "custom"; return &p }
	inbox := func(l list.List) *list.List { p := l; p.Kind = "inbox"; p.Name = "Inbox"; p.ParentID = nil; return &p }
	trashed := func(l list.List) *list.List { p := l; p.DeletedAt = &now; return &p }
	withParent := func(l *list.List) { l.ParentID = &pid }

	cases := []tc{
		{"create ok", nil, planner.OpCreate, nil, nil},
		{"create inbox", func(l *list.List) { l.Kind = "inbox" }, planner.OpCreate, nil, c(planner.CodeInboxImmutable)},
		{"create existing", nil, planner.OpCreate, func(l list.List) list.Facts { return list.Facts{Prev: live(l)} }, c(planner.CodeInvalid)},
		{"parent ok", withParent, planner.OpCreate, func(list.List) list.Facts { return okParent }, nil},
		{"parent not found", withParent, planner.OpCreate, func(list.List) list.Facts { return list.Facts{} }, c(planner.CodeNotFound)},
		{"parent trashed", withParent, planner.OpCreate, func(list.List) list.Facts {
			return list.Facts{ParentFound: true, ParentSameWS: true}
		}, c(planner.CodeDeleted)},
		{"parent other ws", withParent, planner.OpCreate, func(list.List) list.Facts {
			return list.Facts{ParentFound: true, ParentLive: true}
		}, c(planner.CodeForbidden)},
		{"depth 9 ancestors ok", withParent, planner.OpCreate, func(list.List) list.Facts {
			f := okParent
			f.AncestorIDs = ids(9)
			return f
		}, nil},
		{"depth 10 ancestors exceeded", withParent, planner.OpCreate, func(list.List) list.Facts {
			f := okParent
			f.AncestorIDs = ids(10)
			return f
		}, c(planner.CodeDepthExceeded)},
		{"subtree 3 under chain 7 ok", withParent, planner.OpUpdate, func(l list.List) list.Facts {
			f := okParent
			f.Prev = live(l)
			f.AncestorIDs = ids(7)
			f.SubtreeHeight = 3
			return f
		}, nil},
		{"subtree 3 under chain 8 exceeded", withParent, planner.OpUpdate, func(l list.List) list.Facts {
			f := okParent
			f.Prev = live(l)
			f.AncestorIDs = ids(8)
			f.SubtreeHeight = 3
			return f
		}, c(planner.CodeDepthExceeded)},
		{"subtree height 0 counts as leaf", withParent, planner.OpCreate, func(list.List) list.Facts {
			f := okParent
			f.AncestorIDs = ids(9)
			return f
		}, nil},
		{"cycle", withParent, planner.OpUpdate, func(l list.List) list.Facts {
			f := okParent
			f.Prev = live(l)
			f.AncestorIDs = append(ids(2), l.ID)
			return f
		}, c(planner.CodeCycle)},
		{"self parent", func(l *list.List) { l.ParentID = &l.ID }, planner.OpUpdate, func(l list.List) list.Facts {
			f := okParent
			f.Prev = live(l)
			f.AncestorIDs = ids(1)
			return f
		}, c(planner.CodeCycle)},
		{"update ok", func(l *list.List) { l.Name = "New" }, planner.OpUpdate, func(l list.List) list.Facts { return list.Facts{Prev: live(l)} }, nil},
		{"update missing prev", nil, planner.OpUpdate, nil, c(planner.CodeNotFound)},
		{"update trashed", nil, planner.OpUpdate, func(l list.List) list.Facts { return list.Facts{Prev: trashed(l)} }, c(planner.CodeDeleted)},
		{"inbox rename", func(l *list.List) { l.Kind = "inbox"; l.Name = "X" }, planner.OpUpdate, func(l list.List) list.Facts {
			p := inbox(l)
			return list.Facts{Prev: p}
		}, c(planner.CodeInboxImmutable)},
		{"inbox move", func(l *list.List) { l.Kind = "inbox"; l.Name = "Inbox"; l.ParentID = &pid }, planner.OpUpdate, func(l list.List) list.Facts {
			f := okParent
			f.Prev = inbox(l)
			return f
		}, c(planner.CodeInboxImmutable)},
		{"inbox kind change", func(l *list.List) { l.Kind = "custom"; l.Name = "Inbox" }, planner.OpUpdate, func(l list.List) list.Facts {
			return list.Facts{Prev: inbox(l)}
		}, c(planner.CodeInboxImmutable)},
		{"custom to inbox", func(l *list.List) { l.Kind = "inbox" }, planner.OpUpdate, func(l list.List) list.Facts {
			return list.Facts{Prev: live(l)}
		}, c(planner.CodeInboxImmutable)},
		{"inbox update color ok", func(l *list.List) { l.Kind = "inbox"; l.Name = "Inbox"; l.Color = "green" }, planner.OpUpdate, func(l list.List) list.Facts {
			return list.Facts{Prev: inbox(l)}
		}, nil},
		{"delete ok", nil, planner.OpDelete, func(l list.List) list.Facts { return list.Facts{Prev: live(l)} }, nil},
		{"delete inbox", nil, planner.OpDelete, func(l list.List) list.Facts { return list.Facts{Prev: inbox(l)} }, c(planner.CodeInboxImmutable)},
		{"delete trashed", nil, planner.OpDelete, func(l list.List) list.Facts { return list.Facts{Prev: trashed(l)} }, c(planner.CodeDeleted)},
		{"delete missing", nil, planner.OpDelete, nil, c(planner.CodeNotFound)},
		{"delete skips field validation", func(l *list.List) { l.Name = "" }, planner.OpDelete, func(l list.List) list.Facts { return list.Facts{Prev: live(l)} }, nil},
		{"restore is not a Validate op", nil, planner.OpRestore, func(l list.List) list.Facts { return list.Facts{Prev: trashed(l)} }, c(planner.CodeInvalid)},
		{"purge ok", nil, planner.OpPurge, func(l list.List) list.Facts { return list.Facts{Prev: live(l)} }, nil},
		{"purge inbox", nil, planner.OpPurge, func(l list.List) list.Facts { return list.Facts{Prev: inbox(l)} }, c(planner.CodeInboxImmutable)},
		{"purge with children", nil, planner.OpPurge, func(l list.List) list.Facts { return list.Facts{Prev: live(l), HasChildren: true} }, c(planner.CodeHasChildren)},
		{"purge trashed ok", nil, planner.OpPurge, func(l list.List) list.Facts { return list.Facts{Prev: trashed(l)} }, nil},
		{"name empty", func(l *list.List) { l.Name = "" }, planner.OpCreate, nil, c(planner.CodeInvalid)},
		{"name blank", func(l *list.List) { l.Name = "   " }, planner.OpCreate, nil, c(planner.CodeInvalid)},
		{"color hue ok", func(l *list.List) { l.Color = "blue" }, planner.OpCreate, nil, nil},
		{"color neutral ok", func(l *list.List) { l.Color = "neutral" }, planner.OpCreate, nil, nil},
		{"color empty ok", func(l *list.List) { l.Color = "" }, planner.OpCreate, nil, nil},
		{"color hex rejected", func(l *list.List) { l.Color = "#A1B2C3" }, planner.OpCreate, nil, c(planner.CodeInvalid)},
		{"color unknown name", func(l *list.List) { l.Color = "teal" }, planner.OpCreate, nil, c(planner.CodeInvalid)},
		{"color upper case", func(l *list.List) { l.Color = "Blue" }, planner.OpCreate, nil, c(planner.CodeInvalid)},
		{"emoji 16 ok", func(l *list.List) { l.Emoji = strings.Repeat("a", 16) }, planner.OpCreate, nil, nil},
		{"emoji 17", func(l *list.List) { l.Emoji = strings.Repeat("a", 17) }, planner.OpCreate, nil, c(planner.CodeInvalid)},
		{"sort key a0", func(l *list.List) { l.SortKey = "a0" }, planner.OpCreate, nil, c(planner.CodeInvalid)},
		{"sort key a1", func(l *list.List) { l.SortKey = "a1" }, planner.OpCreate, nil, nil},
		{"kind unknown", func(l *list.List) { l.Kind = "weird" }, planner.OpCreate, nil, c(planner.CodeInvalid)},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			l := base()
			if tt.mod != nil {
				tt.mod(&l)
			}
			var f list.Facts
			if tt.f != nil {
				f = tt.f(l)
			}
			got := list.Validate(l, tt.op, f)
			switch {
			case tt.want == nil && got != nil:
				t.Fatalf("want nil, got %v", got)
			case tt.want != nil && got == nil:
				t.Fatalf("want code %d, got nil", *tt.want)
			case tt.want != nil && got.Code != *tt.want:
				t.Fatalf("want code %d, got %d (%s)", *tt.want, got.Code, got.Message)
			}
		})
	}
}

func TestListNameRunes(t *testing.T) {
	for _, tt := range []struct {
		n    int
		want bool
	}{{200, true}, {201, false}} {
		l := base()
		l.Name = strings.Repeat("😀", tt.n)
		got := list.Validate(l, planner.OpCreate, list.Facts{})
		if (got == nil) != tt.want || (got != nil && got.Code != planner.CodeInvalid) {
			t.Errorf("n=%d got %v", tt.n, got)
		}
	}
}

func TestListRejectsNUL(t *testing.T) {
	for field, mod := range map[string]func(*list.List){
		"name":     func(l *list.List) { l.Name = "a\x00b" },
		"color":    func(l *list.List) { l.Color = "bl\x00ue" },
		"emoji":    func(l *list.List) { l.Emoji = "\x00" },
		"sort_key": func(l *list.List) { l.SortKey = "a1\x00x" },
	} {
		l := base()
		mod(&l)
		err := list.Validate(l, planner.OpCreate, list.Facts{})
		if err == nil || err.Code != planner.CodeInvalid {
			t.Errorf("%s: want INVALID, got %v", field, err)
		}
	}
}

func TestNextHue(t *testing.T) {
	for _, tt := range []struct{ newest, want string }{
		{"", "blue"}, {"blue", "green"}, {"amber", "neutral"}, {"neutral", "blue"}, {"teal", "blue"},
	} {
		if got := list.NextHue(tt.newest); got != tt.want {
			t.Errorf("NextHue(%q) = %q, want %q", tt.newest, got, tt.want)
		}
	}
}

func TestListCover(t *testing.T) {
	photo := func() *cover.Cover {
		return &cover.Cover{
			Source: cover.Unsplash, Ref: "https://images.unsplash.com/photo-1", Color: "#c98a5a",
			FocusX: 50, FocusY: 50, PhotoID: "a", AuthorUsername: "b",
		}
	}
	prev := base()
	for name, tc := range map[string]struct {
		c    *cover.Cover
		want *planner.Code
	}{
		"none set":    {nil, nil},
		"unsplash":    {photo(), nil},
		"none source": {&cover.Cover{Source: cover.None}, ptr(planner.CodeInvalid)},
		"upload":      {&cover.Cover{Source: cover.Upload}, ptr(planner.CodeInvalid)},
		"bad ref":     {&cover.Cover{Source: cover.Unsplash, Ref: "https://evil.example/x"}, ptr(planner.CodeInvalid)},
	} {
		x := base()
		x.Cover = tc.c
		for _, op := range []planner.Op{planner.OpCreate, planner.OpUpdate} {
			f := list.Facts{}
			if op == planner.OpUpdate {
				p := prev
				x.ID = p.ID
				f.Prev = &p
			}
			got := list.Validate(x, op, f)
			switch {
			case tc.want == nil && got != nil:
				t.Errorf("%s op %v: want nil, got %v", name, op, got)
			case tc.want != nil && (got == nil || got.Code != *tc.want):
				t.Errorf("%s op %v: want %v, got %v", name, op, *tc.want, got)
			}
		}
	}
	// the Inbox accepts a cover change: only name, parent and kind are immutable
	in := base()
	in.Kind, in.Name = "inbox", "Inbox"
	next := in
	next.Cover = photo()
	if got := list.Validate(next, planner.OpUpdate, list.Facts{Prev: &in}); got != nil {
		t.Errorf("inbox cover: want nil, got %v", got)
	}
}

func ptr(c planner.Code) *planner.Code { return &c }

// The list's goal follows the task's goal rules (ADR 0075, ADR 0069 §4): checked on CREATE and when it changes.
func TestValidateGoal(t *testing.T) {
	gid := uuid.New()
	withGoal := func() list.List { l := base(); l.GoalID = &gid; return l }
	ok := func(prev *list.List) list.Facts {
		return list.Facts{Prev: prev, GoalChecked: true, GoalFound: true, GoalLive: true, GoalSameWS: true}
	}
	code := func(e *planner.Error) planner.Code {
		if e == nil {
			return -1
		}
		return e.Code
	}

	t.Run("create with a live goal", func(t *testing.T) {
		if e := list.Validate(withGoal(), planner.OpCreate, ok(nil)); e != nil {
			t.Fatalf("got %v", e)
		}
	})
	t.Run("create keeps a trashed goal", func(t *testing.T) {
		f := ok(nil)
		f.GoalLive = false
		if e := list.Validate(withGoal(), planner.OpCreate, f); e != nil {
			t.Fatalf("got %v", e)
		}
	})
	t.Run("create drops a goal that does not exist", func(t *testing.T) {
		n := withGoal()
		f := list.Facts{GoalChecked: true}
		list.NormalizeGoal(&n, f)
		if n.GoalID != nil {
			t.Fatalf("goal kept: %v", *n.GoalID)
		}
		if e := list.Validate(n, planner.OpCreate, f); e != nil {
			t.Fatalf("got %v", e)
		}
	})
	t.Run("a goal of another workspace is refused", func(t *testing.T) {
		f := ok(nil)
		f.GoalSameWS = false
		if c := code(list.Validate(withGoal(), planner.OpCreate, f)); c != planner.CodeInvalid {
			t.Fatalf("got code %d", c)
		}
	})
	t.Run("an update to a trashed goal is refused", func(t *testing.T) {
		prev := base()
		f := ok(&prev)
		f.GoalLive = false
		if c := code(list.Validate(withGoal(), planner.OpUpdate, f)); c != planner.CodeInvalid {
			t.Fatalf("got code %d", c)
		}
	})
	t.Run("an update to a missing goal is refused, not normalized", func(t *testing.T) {
		prev := base()
		n := withGoal()
		f := list.Facts{Prev: &prev, GoalChecked: true}
		list.NormalizeGoal(&n, f)
		if n.GoalID == nil {
			t.Fatal("an update's goal was dropped")
		}
		if c := code(list.Validate(n, planner.OpUpdate, f)); c != planner.CodeInvalid {
			t.Fatalf("got code %d", c)
		}
	})
	t.Run("an unchanged dangling link is never re-checked", func(t *testing.T) {
		prev := withGoal()
		n := withGoal()
		n.Name = "Renamed"
		if list.GoalChanged(&prev, &n) {
			t.Fatal("unchanged link reported as changed")
		}
		if e := list.Validate(n, planner.OpUpdate, list.Facts{Prev: &prev}); e != nil {
			t.Fatalf("got %v", e)
		}
	})
	t.Run("clearing is not a change to check", func(t *testing.T) {
		prev := withGoal()
		n := base()
		if list.GoalChanged(&prev, &n) {
			t.Fatal("clearing reported as a link to check")
		}
	})
}

// DefaultGoal is the goal a task created in or moved into a list takes (ADR 0075): the list's own, else the nearest
// ancestor's; lists without a live goal are absent from goal.
func TestDefaultGoal(t *testing.T) {
	root, mid, leaf, other := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	g1, g2 := uuid.New(), uuid.New()
	parent := map[uuid.UUID]*uuid.UUID{root: nil, mid: &root, leaf: &mid, other: nil}
	cases := []struct {
		name string
		goal map[uuid.UUID]uuid.UUID
		id   uuid.UUID
		want *uuid.UUID
	}{
		{"own", map[uuid.UUID]uuid.UUID{leaf: g1}, leaf, &g1},
		{"from the grandparent", map[uuid.UUID]uuid.UUID{root: g1}, leaf, &g1},
		{"nearest wins", map[uuid.UUID]uuid.UUID{root: g1, mid: g2}, leaf, &g2},
		{"none", map[uuid.UUID]uuid.UUID{root: g1}, other, nil},
		{"an unknown list", map[uuid.UUID]uuid.UUID{root: g1}, uuid.New(), nil},
	}
	for _, c := range cases {
		got := list.DefaultGoal(c.id, parent, c.goal)
		if (got == nil) != (c.want == nil) || (got != nil && *got != *c.want) {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}

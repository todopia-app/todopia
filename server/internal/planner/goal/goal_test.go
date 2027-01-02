package goal_test

import (
	"math"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/goal"
)

const today = "2026-12-14" // Facts.ClientToday: the server's UTC today + 1 day

// up is a valid goal that goes up: 0 → 50,000 subscribers.
func up() goal.Goal {
	return goal.Goal{ID: uuid.New(), WorkspaceID: uuid.New(), Title: "50,000 subscribers", Color: "red", Unit: "subscribers",
		StartValue: 0, StartDate: "2026-01-01", TargetValue: 50000, Deadline: "2026-12-31",
		Milestones: []float64{1000, 10000, 25000}, SortKey: "a1"}
}

// down is a valid goal that goes down: 92 → 80 kg.
func down() goal.Goal {
	return goal.Goal{ID: uuid.New(), WorkspaceID: uuid.New(), Title: "Weight", Color: "green", Unit: "kg",
		StartValue: 92, StartDate: "2026-03-01", TargetValue: 80, Milestones: []float64{90, 85}, SortKey: "a2"}
}

func code(c planner.Code) *planner.Code { return &c }

func check(t *testing.T, err *planner.Error, want *planner.Code) {
	t.Helper()
	switch {
	case want == nil && err != nil:
		t.Fatalf("want accepted, got %v (code %d)", err, err.Code)
	case want != nil && err == nil:
		t.Fatalf("want code %d, got accepted", *want)
	case want != nil && err.Code != *want:
		t.Fatalf("want code %d, got %d (%v)", *want, err.Code, err)
	}
}

func TestGoalValidateFields(t *testing.T) {
	invalid := code(planner.CodeInvalid)
	tests := []struct {
		name string
		base func() goal.Goal
		mod  func(g *goal.Goal)
		want *planner.Code // nil = accepted
	}{
		{"up goal", up, func(g *goal.Goal) {}, nil},
		{"down goal", down, func(g *goal.Goal) {}, nil},
		{"no milestones, no deadline, no unit", up, func(g *goal.Goal) { g.Milestones, g.Deadline, g.Unit = nil, "", "" }, nil},
		{"negative values", up, func(g *goal.Goal) { g.StartValue, g.TargetValue, g.Milestones = -10, -2, []float64{-5} }, nil},
		{"prefix", up, func(g *goal.Goal) { g.Prefix = "$" }, nil},
		{"3-char prefix", up, func(g *goal.Goal) { g.Prefix = "CHF" }, nil},
		{"200-rune title", up, func(g *goal.Goal) { g.Title = strings.Repeat("é", 200) }, nil},
		{"24-rune unit", up, func(g *goal.Goal) { g.Unit = strings.Repeat("ü", 24) }, nil},
		{"10 milestones", up, func(g *goal.Goal) { g.Milestones = []float64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10} }, nil},
		{"start date is the latest client today", up, func(g *goal.Goal) { g.StartDate, g.Deadline = today, "" }, nil},
		{"by steps, its numbers kept", up, func(g *goal.Goal) { g.Measure = goal.MeasureSteps }, nil},
		{"5000-rune description in a life area", up, func(g *goal.Goal) { g.Why, g.Area = strings.Repeat("é", 5000), "growth" }, nil},
		{"5001-rune description", up, func(g *goal.Goal) { g.Why = strings.Repeat("é", 5001) }, invalid},
		{"NUL description", up, func(g *goal.Goal) { g.Why = "a\x00b" }, invalid},
		{"unknown area", up, func(g *goal.Goal) { g.Area = "soul" }, invalid},
		{"unknown measure", up, func(g *goal.Goal) { g.Measure = "mood" }, invalid},
		{"deadline the day after the start", up, func(g *goal.Goal) { g.Deadline = "2026-01-02" }, nil},

		{"empty title", up, func(g *goal.Goal) { g.Title = "" }, invalid},
		{"blank title", up, func(g *goal.Goal) { g.Title = " \t " }, invalid},
		{"201-rune title", up, func(g *goal.Goal) { g.Title = strings.Repeat("é", 201) }, invalid},
		{"NUL title", up, func(g *goal.Goal) { g.Title = "a\x00b" }, invalid},
		{"no colour", up, func(g *goal.Goal) { g.Color = "" }, invalid},
		{"unknown colour", up, func(g *goal.Goal) { g.Color = "teal-ish" }, invalid},
		{"25-rune unit", up, func(g *goal.Goal) { g.Unit = strings.Repeat("u", 25) }, invalid},
		{"NUL unit", up, func(g *goal.Goal) { g.Unit = "k\x00g" }, invalid},
		{"4-rune prefix", up, func(g *goal.Goal) { g.Prefix = "USD$" }, invalid},
		{"NaN start", up, func(g *goal.Goal) { g.StartValue = math.NaN() }, invalid},
		{"+Inf target", up, func(g *goal.Goal) { g.TargetValue = math.Inf(1) }, invalid},
		{"-Inf start", up, func(g *goal.Goal) { g.StartValue = math.Inf(-1) }, invalid},
		{"target equals start", up, func(g *goal.Goal) { g.TargetValue, g.Milestones = g.StartValue, nil }, invalid},
		{"no start date", up, func(g *goal.Goal) { g.StartDate = "" }, invalid},
		{"malformed start date", up, func(g *goal.Goal) { g.StartDate = "2026-1-01" }, invalid},
		{"impossible start date", up, func(g *goal.Goal) { g.StartDate = "2026-02-30" }, invalid},
		{"start date after the latest client today", up, func(g *goal.Goal) { g.StartDate, g.Deadline = "2026-12-15", "" }, invalid},
		{"deadline equals start date", up, func(g *goal.Goal) { g.Deadline = g.StartDate }, invalid},
		{"deadline before start date", up, func(g *goal.Goal) { g.Deadline = "2025-12-31" }, invalid},
		{"malformed deadline", up, func(g *goal.Goal) { g.Deadline = "31.12.2026" }, invalid},
		{"11 milestones", up, func(g *goal.Goal) { g.Milestones = []float64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11} }, invalid},
		{"duplicate milestone", up, func(g *goal.Goal) { g.Milestones = []float64{1000, 1000} }, invalid},
		{"milestone equal to the target", down, func(g *goal.Goal) { g.Milestones = []float64{90, 80} }, invalid},
		{"milestone equal to the start", down, func(g *goal.Goal) { g.Milestones = []float64{92, 85} }, invalid},
		{"milestone beyond the target", up, func(g *goal.Goal) { g.Milestones = []float64{60000} }, invalid},
		{"unsorted milestones on a down goal", down, func(g *goal.Goal) { g.Milestones = []float64{85, 90} }, invalid},
		{"unsorted milestones on an up goal", up, func(g *goal.Goal) { g.Milestones = []float64{25000, 1000} }, invalid},
		{"NaN milestone", up, func(g *goal.Goal) { g.Milestones = []float64{math.NaN()} }, invalid},
		{"bad sort key", up, func(g *goal.Goal) { g.SortKey = "a0" }, invalid},
		{"empty sort key", up, func(g *goal.Goal) { g.SortKey = "" }, invalid},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			g := tc.base()
			tc.mod(&g)
			check(t, goal.Validate(g, planner.OpCreate, goal.Facts{ClientToday: today}), tc.want)
			prev := tc.base()
			check(t, goal.Validate(g, planner.OpUpdate, goal.Facts{Prev: &prev, ClientToday: today}), tc.want)
		})
	}
}

// An UPDATE may not move start_date after the goal's earliest live check-in.
func TestGoalStartDateAfterEarliestCheckin(t *testing.T) {
	prev := down()
	f := goal.Facts{Prev: &prev, EarliestCheckin: "2026-03-01", ClientToday: today}
	g := down()
	g.StartDate = "2026-03-02"
	check(t, goal.Validate(g, planner.OpUpdate, f), code(planner.CodeInvalid))
	g.StartDate = "2026-03-01"
	check(t, goal.Validate(g, planner.OpUpdate, f), nil)
	g.StartDate = "2026-02-01"
	check(t, goal.Validate(g, planner.OpUpdate, f), nil)
}

func TestGoalValidatePrev(t *testing.T) {
	trashed := up()
	at := time.Unix(1, 0)
	trashed.DeletedAt = &at
	live := up()
	tests := []struct {
		name string
		op   planner.Op
		prev *goal.Goal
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
		{"restore unsupported", planner.OpRestore, &trashed, code(planner.CodeInvalid)},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			check(t, goal.Validate(up(), tc.op, goal.Facts{Prev: tc.prev, ClientToday: today}), tc.want)
		})
	}
	// Delete and purge skip the fields.
	bad := up()
	bad.Title, bad.Color, bad.SortKey = "", "", ""
	check(t, goal.Validate(bad, planner.OpDelete, goal.Facts{Prev: &live, ClientToday: today}), nil)
	check(t, goal.Validate(bad, planner.OpPurge, goal.Facts{Prev: &trashed, ClientToday: today}), nil)
}

func TestNormalizeTrims(t *testing.T) {
	g := up()
	g.Title, g.Unit, g.Prefix = " \tGoal\n", "  kg ", " $ "
	goal.Normalize(&g)
	if g.Title != "Goal" || g.Unit != "kg" || g.Prefix != "$" {
		t.Fatalf("normalized: %q %q %q", g.Title, g.Unit, g.Prefix)
	}
}

// A goal of an older client has no measure: it is a number.
func TestGoalNormalizeMeasureAndReason(t *testing.T) {
	g := up()
	g.Why = "  so that a quiet month is just quiet \n"
	goal.Normalize(&g)
	if g.Measure != goal.MeasureNumber || g.Why != "so that a quiet month is just quiet" {
		t.Fatalf("normalized %+v", g)
	}
}

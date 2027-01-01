package goalcheckin_test

import (
	"math"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/goalcheckin"
)

const (
	start = "2026-03-01" // Facts.GoalStartDate
	today = "2026-12-14" // Facts.ClientToday: the server's UTC today + 1 day
)

func valid() goalcheckin.Checkin {
	return goalcheckin.Checkin{ID: uuid.New(), WorkspaceID: uuid.New(), GoalID: uuid.New(), Date: "2026-12-13", Value: 23400,
		Source: goalcheckin.SourceManual}
}

// live are the facts of a check-in of a live goal of its workspace.
func live() goalcheckin.Facts {
	return goalcheckin.Facts{GoalFound: true, GoalLive: true, GoalSameWS: true, GoalStartDate: start, ClientToday: today}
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

func TestCheckinValidateFields(t *testing.T) {
	invalid := code(planner.CodeInvalid)
	tests := []struct {
		name string
		mod  func(c *goalcheckin.Checkin, f *goalcheckin.Facts)
		want *planner.Code // nil = accepted
	}{
		{"valid", func(*goalcheckin.Checkin, *goalcheckin.Facts) {}, nil},
		{"on the goal's start date", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Date = start }, nil},
		{"on the latest client today", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Date = today }, nil},
		{"negative and fractional value", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Value = -0.25 }, nil},

		{"before the goal's start date", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Date = "2026-02-28" }, invalid},
		{"after the latest client today", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Date = "2026-12-15" }, invalid},
		{"no date", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Date = "" }, invalid},
		{"malformed date", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Date = "2026-3-01" }, invalid},
		{"impossible date", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Date = "2026-04-31" }, invalid},
		{"NaN value", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Value = math.NaN() }, invalid},
		{"+Inf value", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Value = math.Inf(1) }, invalid},
		{"-Inf value", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Value = math.Inf(-1) }, invalid},
		{"source unspecified", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Source = 0 }, invalid},
		{"unknown source", func(c *goalcheckin.Checkin, _ *goalcheckin.Facts) { c.Source = 2 }, invalid},
		{"goal not found", func(_ *goalcheckin.Checkin, f *goalcheckin.Facts) { *f = goalcheckin.Facts{ClientToday: today} }, invalid},
		{"goal measured by its steps", func(_ *goalcheckin.Checkin, f *goalcheckin.Facts) { f.GoalBySteps = true }, invalid},
		{"goal trashed", func(_ *goalcheckin.Checkin, f *goalcheckin.Facts) { f.GoalLive = false }, invalid},
		{"goal of another workspace", func(_ *goalcheckin.Checkin, f *goalcheckin.Facts) { f.GoalSameWS = false }, invalid},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			c, f := valid(), live()
			tc.mod(&c, &f)
			check(t, goalcheckin.Validate(c, planner.OpCreate, f), tc.want)
			prev := valid()
			f.Prev = &prev
			check(t, goalcheckin.Validate(c, planner.OpUpdate, f), tc.want)
		})
	}
}

// A check-in is trashed and restored only with its goal (its codec's cascade), and deleted by a hard PURGE: a client
// DELETE or RESTORE of one is INVALID.
func TestCheckinValidateOps(t *testing.T) {
	at := time.Unix(1, 0)
	stored := valid()
	trashed := valid()
	trashed.DeletedAt = &at
	tests := []struct {
		name string
		op   planner.Op
		prev *goalcheckin.Checkin
		want *planner.Code
	}{
		{"create of an existing id", planner.OpCreate, &stored, code(planner.CodeInvalid)},
		{"update missing", planner.OpUpdate, nil, code(planner.CodeNotFound)},
		{"update trashed with its goal", planner.OpUpdate, &trashed, code(planner.CodeDeleted)},
		{"client delete", planner.OpDelete, &stored, code(planner.CodeInvalid)},
		{"client restore", planner.OpRestore, &trashed, code(planner.CodeInvalid)},
		{"purge missing", planner.OpPurge, nil, code(planner.CodeNotFound)},
		{"purge", planner.OpPurge, &stored, nil},
		{"purge trashed with its goal", planner.OpPurge, &trashed, nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			f := live()
			f.Prev = tc.prev
			check(t, goalcheckin.Validate(valid(), tc.op, f), tc.want)
		})
	}
	// A purge checks no field and no goal: the undo of a check-in's create lands whatever happened to its goal.
	bad := valid()
	bad.Value, bad.Date = math.NaN(), ""
	check(t, goalcheckin.Validate(bad, planner.OpPurge, goalcheckin.Facts{Prev: &stored}), nil)
}

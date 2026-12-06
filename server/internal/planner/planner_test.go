package planner_test

import (
	"errors"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
)

func TestIsValidSortKey(t *testing.T) {
	cases := map[string]bool{"a1": true, "Zz": true, "": false, "a0": false, "a-1": false, "a1 ": false}
	for k, want := range cases {
		if got := planner.IsValidSortKey(k); got != want {
			t.Errorf("IsValidSortKey(%q) = %v, want %v", k, got, want)
		}
	}
}

func TestReject(t *testing.T) {
	e := planner.Reject(planner.CodeCycle, "list %d loops", 3)
	if e.Code != planner.CodeCycle || e.Message != "list 3 loops" || e.Error() == "" {
		t.Fatalf("unexpected: %+v", e)
	}
	var err error = e
	var pe *planner.Error
	if !errors.As(err, &pe) {
		t.Fatal("errors.As failed")
	}
	if planner.MaxDepth != 10 {
		t.Fatal("MaxDepth")
	}
}

func TestCheckAncestrySubtreeHeight(t *testing.T) {
	id := uuid.New()
	chain := func(n int) []uuid.UUID {
		out := make([]uuid.UUID, n)
		for i := range out {
			out[i] = uuid.New()
		}
		return out
	}
	cases := []struct {
		name   string
		chain  int
		height int
		want   bool
	}{
		{"leaf under 9", 9, 1, true},
		{"leaf under 10", 10, 1, false},
		{"height 0 is a leaf", 9, 0, true},
		{"height 3 under 7", 7, 3, true},
		{"height 3 under 8", 8, 3, false},
	}
	for _, c := range cases {
		err := planner.CheckAncestry(id, chain(c.chain), c.height)
		if c.want && err != nil || !c.want && (err == nil || err.Code != planner.CodeDepthExceeded) {
			t.Errorf("%s: got %v", c.name, err)
		}
	}
}

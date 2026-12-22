//go:build integration

package importapi_test

import (
	"context"
	"net/http"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/imports/plan"
	"todopia/server/internal/imports/run"
)

type activations struct{ users []uuid.UUID }

func (a *activations) Activated(_ context.Context, user uuid.UUID) error {
	a.users = append(a.users, user)
	return nil
}

func TestImportActivates(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		sum  plan.Summary
		want int
	}{
		{"tasks created", plan.Summary{Tasks: plan.Counts{Open: 3}}, 1},
		{"a list created", plan.Summary{Lists: []plan.Named{{Name: "Work"}}}, 1},
		{"only merged into the Inbox", plan.Summary{Lists: []plan.Named{{Name: "Inbox", Merged: true}}}, 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			acts := &activations{}
			e := newEnv(t, func(s *setup) {
				s.runner = &fake{run: run.Run{ID: uuid.New(), Summary: c.sum}}
				s.funnel = acts
			})
			if rec := e.importFile(fixture(t, "basic.csv")); rec.Code != http.StatusOK {
				t.Fatalf("import answered %d: %s", rec.Code, rec.Body)
			}
			if len(acts.users) != c.want || (c.want == 1 && acts.users[0] != e.user) {
				t.Fatalf("Activated calls = %v, want %d for %s", acts.users, c.want, e.user)
			}
		})
	}
}

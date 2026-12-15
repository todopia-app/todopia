package planner_test

import (
	"encoding/json"
	"os"
	"testing"

	"todopia/server/internal/planner"
)

// The corpus is proto/testdata/order/between.json, shared with the web's keyBetween
// (web/src/lib/core/order.corpus.test.ts). A null end is "" here.
func TestKeyBetweenCorpus(t *testing.T) {
	b, err := os.ReadFile("../../../proto/testdata/order/between.json")
	if err != nil {
		t.Fatal(err)
	}
	var corpus struct {
		Cases []struct {
			A    *string `json:"a"`
			B    *string `json:"b"`
			Want string  `json:"want"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(b, &corpus); err != nil {
		t.Fatal(err)
	}
	if len(corpus.Cases) < 30 {
		t.Fatalf("corpus has %d cases, want at least 30", len(corpus.Cases))
	}
	str := func(p *string) string {
		if p == nil {
			return ""
		}
		return *p
	}
	for _, c := range corpus.Cases {
		a, bb := str(c.A), str(c.B)
		if got := planner.KeyBetween(a, bb); got != c.Want {
			t.Errorf("KeyBetween(%q, %q) = %q, want %q", a, bb, got, c.Want)
		}
	}
}

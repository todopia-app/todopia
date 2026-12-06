package planner_test

import (
	"slices"
	"testing"

	"todopia/server/internal/planner"
)

func TestKeysAfter(t *testing.T) {
	for _, last := range []string{"", "V", "a1", "zz"} {
		for _, n := range []int{1, 2, 61, 62, 5000} {
			keys := planner.KeysAfter(last, n)
			if len(keys) != n {
				t.Fatalf("KeysAfter(%q, %d): %d keys", last, n, len(keys))
			}
			for i, k := range keys {
				if !planner.IsValidSortKey(k) {
					t.Fatalf("KeysAfter(%q, %d)[%d] = %q is not a valid key", last, n, i, k)
				}
				if i > 0 && keys[i-1] >= k {
					t.Fatalf("KeysAfter(%q, %d): %q is not before %q", last, n, keys[i-1], k)
				}
			}
			if keys[0] <= last {
				t.Fatalf("KeysAfter(%q, %d)[0] = %q is not after last", last, n, keys[0])
			}
			if again := planner.KeysAfter(last, n); !slices.Equal(keys, again) {
				t.Fatalf("KeysAfter(%q, %d) is not deterministic", last, n)
			}
		}
	}
}

// The literals are the web's after("") + evenKeys(n) (web/src/lib/core/order.ts): after("") is
// "V", evenKeys(3) is F V k.
func TestKeysAfterMatchesTheWeb(t *testing.T) {
	got := planner.KeysAfter("", 3)
	if want := []string{"VF", "VV", "Vk"}; !slices.Equal(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestKeysAfterNone(t *testing.T) {
	for _, n := range []int{0, -1} {
		if keys := planner.KeysAfter("a", n); keys == nil || len(keys) != 0 {
			t.Fatalf("n=%d: got %#v, want an empty slice", n, keys)
		}
	}
}

// A last that is no valid sort key counts as "": the keys are those of an empty container.
func TestKeysAfterInvalidLast(t *testing.T) {
	for _, last := range []string{"~bad~", "-", "a0", "é", "\x00"} {
		if got, want := planner.KeysAfter(last, 3), planner.KeysAfter("", 3); !slices.Equal(got, want) {
			t.Fatalf("KeysAfter(%q, 3) = %v, want %v", last, got, want)
		}
	}
}

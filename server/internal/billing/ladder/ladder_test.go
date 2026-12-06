package ladder

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// The shared corpus proto/testdata/founding-ladder/cases.json binds this port to the landing's ladderState
// (web/src/landing/founding-ladder.ts). The bars are the page's alone.
type corpusCase struct {
	Name  string `json:"name"`
	Sold  int    `json:"sold"`
	State struct {
		Closed   bool `json:"closed"`
		Tier     int  `json:"tier"`
		Price    int  `json:"price"`
		Next     *int `json:"next"`
		Left     int  `json:"left"`
		Founders int  `json:"founders"`
	} `json:"state"`
}

func TestStateOfCorpus(t *testing.T) {
	b, err := os.ReadFile("../../../../proto/testdata/founding-ladder/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []corpusCase
	if err := json.Unmarshal(b, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) == 0 {
		t.Fatal("empty corpus")
	}
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			want := State{Closed: c.State.Closed, Tier: c.State.Tier, Price: c.State.Price, Next: c.State.Next,
				Left: c.State.Left, Founders: c.State.Founders}
			if got := StateOf(c.Sold); !reflect.DeepEqual(got, want) {
				t.Fatalf("StateOf(%d) = %s, want %s", c.Sold, show(got), show(want))
			}
		})
	}
}

func TestStateOfNegativeIsLaunch(t *testing.T) {
	if got, want := StateOf(-3), StateOf(0); !reflect.DeepEqual(got, want) {
		t.Fatalf("StateOf(-3) = %s, want the launch %s", show(got), show(want))
	}
}

func show(s State) string {
	b, _ := json.Marshal(s)
	return string(b)
}

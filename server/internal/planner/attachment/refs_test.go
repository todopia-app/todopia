package attachment_test

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner/attachment"
)

// refCase is a case of proto/testdata/attachments/refs.json, shared with the web client's
// attachmentRefs (M5d §4.2).
type refCase struct {
	Name string   `json:"name"`
	MD   string   `json:"md"`
	Refs []string `json:"refs"`
}

func TestRefsCorpus(t *testing.T) {
	b, err := os.ReadFile("../../../../proto/testdata/attachments/refs.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []refCase
	if err := json.Unmarshal(b, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) == 0 {
		t.Fatal("empty corpus")
	}
	for _, c := range cases {
		got := attachment.Refs(c.MD)
		ids := make([]string, len(got))
		for i, u := range got {
			ids[i] = u.String()
		}
		if strings.Join(ids, ",") != strings.Join(c.Refs, ",") {
			t.Errorf("%s: Refs = %v, want %v", c.Name, ids, c.Refs)
		}
	}
}

func TestRefsNoneIsNil(t *testing.T) {
	if got := attachment.Refs("plain text"); got != nil {
		t.Fatalf("Refs = %v, want nil", got)
	}
}

func TestRefsMany(t *testing.T) {
	var sb strings.Builder
	var want []uuid.UUID
	for range 50 {
		u := uuid.New()
		want = append(want, u)
		sb.WriteString("![p](att:" + u.String() + ")\n\n")
	}
	got := attachment.Refs(sb.String() + "[again](att:" + want[7].String() + ")")
	if len(got) != len(want) {
		t.Fatalf("got %d refs, want %d", len(got), len(want))
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("ref %d = %v, want %v", i, got[i], want[i])
		}
	}
}

// TestRefsBudget: a 100 KB description without references scans in under 0.1 ms (the reference
// diff runs on every description save, spec §11.2).
func TestRefsBudget(t *testing.T) {
	text := strings.Repeat("Lorem ipsum dolor sit amet, [a link](https://example.com/x) and `code`: at at: ", 1300)[:100_000]
	if got := attachment.Refs(text); got != nil {
		t.Fatalf("refs in plain text: %v", got)
	}
	res := testing.Benchmark(func(b *testing.B) {
		for b.Loop() {
			attachment.Refs(text)
		}
	})
	if res.N == 0 {
		t.Fatal("the benchmark did not run")
	}
	per := time.Duration(res.NsPerOp())
	t.Logf("Refs over 100 KB: %v/op over %d runs", per, res.N)
	if per > 100*time.Microsecond {
		t.Errorf("Refs over 100 KB: %v/op exceeds 0.1 ms", per)
	}
}

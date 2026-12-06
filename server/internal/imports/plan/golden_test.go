package plan

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
	"google.golang.org/protobuf/encoding/protojson"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/imports/ticktick"
)

var update = flag.Bool("update", false, "rewrite testdata/*.golden.json")

// goldenState is the workspace the golden plans run against: an Inbox, a live
// "work" list (Work merges into it) and a live "Home" tag.
func goldenState() State {
	st := baseState()
	st.Lists = append(st.Lists, List{ID: sid(2), Name: "work", SortKey: "V"})
	st.Tags = []Tag{{ID: sid(20), Name: "Home", SortKey: "V"}}
	st.NewestListColor, st.NewestTagColor = "blue", "green"
	st.LastKey = func(l uuid.UUID, parent *uuid.UUID) string {
		if l == sid(1) && parent == nil {
			return "V"
		}
		return ""
	}
	return st
}

// golden renders a plan stably: protojson randomizes its spacing, so each
// mutation goes through encoding/json again.
func golden(t *testing.T, p Plan) []byte {
	t.Helper()
	var muts []json.RawMessage
	for _, m := range p.Mutations {
		b, err := protojson.MarshalOptions{UseProtoNames: true}.Marshal(m)
		if err != nil {
			t.Fatal(err)
		}
		var v any
		if err := json.Unmarshal(b, &v); err != nil {
			t.Fatal(err)
		}
		b, err = json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		muts = append(muts, b)
	}
	out, err := json.MarshalIndent(struct {
		Mutations []json.RawMessage `json:"mutations"`
		Entities  []Entity          `json:"entities"`
		Summary   Summary           `json:"summary"`
	}{muts, p.Entities, p.Summary}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	return append(out, '\n')
}

func TestPlanGolden(t *testing.T) {
	for _, name := range []string{"basic", "shapes"} {
		t.Run(name, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("..", "ticktick", "testdata", name+".csv"))
			if err != nil {
				t.Fatal(err)
			}
			s, err := ticktick.Read(bytes.NewReader(raw))
			if err != nil {
				t.Fatal(err)
			}
			got := golden(t, build(t, s, goldenState()))
			path := filepath.Join("testdata", name+".golden.json")
			if *update {
				if err := os.WriteFile(path, got, 0o644); err != nil {
					t.Fatal(err)
				}
			}
			want, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(got, want) {
				gl, wl := strings.Split(string(got), "\n"), strings.Split(string(want), "\n")
				for i := range min(len(gl), len(wl)) {
					if gl[i] != wl[i] {
						t.Fatalf("%s differs at line %d:\n got %s\nwant %s\n(go test -run TestPlanGolden -update rewrites it)", path, i+1, gl[i], wl[i])
					}
				}
				t.Fatalf("%s differs in length: got %d lines, want %d", path, len(gl), len(wl))
			}
		})
	}
}

func TestSummaryJSON(t *testing.T) {
	b, err := json.Marshal(Plan{}.Summary)
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{`"rows"`, `"already_imported"`, `"watermark"`, `"lists"`, `"tags"`, `"tasks"`, `"open"`, `"done"`, `"wont_do"`, `"notes"`, `"subtasks"`, `"checklist_items"`, `"skips"`, `"changes"`, `"dropped"`, `"unknown_columns"`} {
		if !strings.Contains(string(b), key) {
			t.Errorf("summary JSON lacks %s: %s", key, b)
		}
	}
	b, err = json.Marshal(Summary{Skips: []model.Issue{{Line: 1, Title: "t", Code: "c", Detail: "d"}}, Lists: []Named{{Name: "n", Parent: "p", Merged: true}}})
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{`"line":1`, `"title":"t"`, `"code":"c"`, `"detail":"d"`, `"name":"n"`, `"parent":"p"`, `"merged":true`} {
		if !strings.Contains(string(b), key) {
			t.Errorf("summary JSON lacks %s: %s", key, b)
		}
	}
}

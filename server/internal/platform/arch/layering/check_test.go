package layering

import "testing"

const mod = "todopia/server"

func pkg(path string, imports ...string) Package { return Package{Path: path, Imports: imports} }

func TestCheck(t *testing.T) {
	tests := []struct {
		name string
		pkgs []Package
		want []Violation
	}{
		{"upward import",
			[]Package{pkg(mod+"/internal/platform/config", mod+"/internal/api/router")},
			[]Violation{{From: "platform/config", To: "api/router", Reason: "platform (layer 1) may not import api (layer 6)"}}},
		{"downward ok",
			[]Package{pkg(mod+"/internal/api/router", mod+"/internal/platform/config")}, nil},
		{"unregistered package",
			[]Package{pkg(mod + "/internal/planner/ghost")},
			[]Violation{{From: "planner/ghost", Reason: "package planner/ghost is not in layering.Blocks"}}},
		{"external and cmd ignored",
			[]Package{
				pkg(mod+"/cmd/server", mod+"/internal/api/router"),
				pkg(mod+"/internal/api/router", "github.com/x/y", "net/http"),
			}, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := Check(mod, tt.pkgs)
			if len(got) != len(tt.want) {
				t.Fatalf("got %v, want %v", got, tt.want)
			}
			for i := range got {
				if got[i] != tt.want[i] {
					t.Errorf("got %v, want %v", got[i], tt.want[i])
				}
			}
		})
	}
}

func TestCheckSameLayerBothDirections(t *testing.T) {
	layers := map[string]int{"a": 4, "b": 4}
	blocks := map[string][]string{"a": {"a"}, "b": {"b"}}
	pkgs := []Package{
		pkg(mod+"/internal/a", mod+"/internal/b"),
		pkg(mod+"/internal/b", mod+"/internal/a"),
	}
	got := check(mod, layers, blocks, pkgs)
	if len(got) != 2 {
		t.Fatalf("want 2 violations, got %v", got)
	}
	if got[0].Reason != "a (layer 4) may not import b (layer 4)" || got[1].Reason != "b (layer 4) may not import a (layer 4)" {
		t.Errorf("unexpected reasons: %v", got)
	}
}

func TestLoadSeesTestAndTaggedImports(t *testing.T) {
	pkgs, err := Load("testdata/badmod", []string{"integration"})
	if err != nil {
		t.Fatal(err)
	}
	got := Check(mod, pkgs)
	if len(got) != 2 {
		t.Fatalf("want 2 violations, got %v", got)
	}
	if got[0].From != "platform/config" || got[1].From != "platform/log" {
		t.Errorf("unexpected violations: %v", got)
	}
}

func TestRealTablesValid(t *testing.T) {
	if bad := validateTables(Layers, Blocks); len(bad) > 0 {
		t.Fatalf("Layers/Blocks inconsistent: %v", bad)
	}
}

func TestCheckRejectsInconsistentTables(t *testing.T) {
	tests := []struct {
		name   string
		layers map[string]int
		blocks map[string][]string
		want   string
	}{
		{"block missing from Layers", map[string]int{"a": 1}, map[string][]string{"a": {"a"}, "b": {"b"}},
			"invalid layering table: block b is in Blocks but not in Layers"},
		{"block missing from Blocks", map[string]int{"a": 1, "b": 2}, map[string][]string{"a": {"a"}},
			"invalid layering table: block b is in Layers but not in Blocks"},
		{"package in two blocks", map[string]int{"a": 1, "b": 2}, map[string][]string{"a": {"a", "a/x"}, "b": {"b", "a/x"}},
			"invalid layering table: package a/x is listed in both a and b"},
		{"package outside its block", map[string]int{"a": 1}, map[string][]string{"a": {"other/x"}},
			"invalid layering table: package other/x must equal or start with its block name a/"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// A clean-looking package set must still be rejected.
			got := check(mod, tt.layers, tt.blocks, []Package{pkg(mod + "/internal/a")})
			found := false
			for _, v := range got {
				if v.Reason == tt.want {
					found = true
				}
			}
			if !found {
				t.Errorf("want reason %q, got %v", tt.want, got)
			}
		})
	}
}

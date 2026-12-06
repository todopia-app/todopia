package layering

import (
	"fmt"
	"sort"
	"strings"
)

// Package is one Go package and the import paths it uses (test imports merged).
type Package struct {
	Path    string
	Imports []string
}

// Violation is one forbidden dependency edge, or an unregistered package.
type Violation struct {
	From, To, Reason string
}

// Check reports every layering violation among pkgs. Only packages under
// <modPath>/internal/ are inspected, as importers and as targets.
func Check(modPath string, pkgs []Package) []Violation {
	return check(modPath, Layers, Blocks, pkgs)
}

func check(modPath string, layers map[string]int, blocks map[string][]string, pkgs []Package) []Violation {
	if bad := validateTables(layers, blocks); len(bad) > 0 {
		return bad // inconsistent tables: fail loudly instead of mis-owning packages
	}
	owner := map[string]string{}
	for b, ps := range blocks {
		for _, p := range ps {
			owner[p] = b
		}
	}
	prefix := modPath + "/internal/"
	var out []Violation
	seen := map[Violation]bool{}
	add := func(v Violation) {
		if !seen[v] {
			seen[v] = true
			out = append(out, v)
		}
	}
	for _, p := range pkgs {
		from, ok := strings.CutPrefix(p.Path, prefix)
		if !ok {
			continue
		}
		fromBlock, ok := owner[from]
		if !ok {
			add(Violation{From: from, Reason: fmt.Sprintf("package %s is not in layering.Blocks", from)})
			continue
		}
		for _, imp := range p.Imports {
			to, ok := strings.CutPrefix(imp, prefix)
			if !ok {
				continue
			}
			toBlock, ok := owner[to]
			if !ok || toBlock == fromBlock {
				continue
			}
			if layers[toBlock] >= layers[fromBlock] {
				add(Violation{From: from, To: to, Reason: fmt.Sprintf("%s (layer %d) may not import %s (layer %d)",
					fromBlock, layers[fromBlock], toBlock, layers[toBlock])})
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].From != out[j].From {
			return out[i].From < out[j].From
		}
		return out[i].To < out[j].To
	})
	return out
}

// validateTables reports inconsistencies in the layer/block tables, as
// Violations whose Reason starts with "invalid layering table:". Output is
// sorted so it is deterministic.
func validateTables(layers map[string]int, blocks map[string][]string) []Violation {
	var reasons []string
	for b := range blocks {
		if _, ok := layers[b]; !ok {
			reasons = append(reasons, fmt.Sprintf("block %s is in Blocks but not in Layers", b))
		}
	}
	for b := range layers {
		if _, ok := blocks[b]; !ok {
			reasons = append(reasons, fmt.Sprintf("block %s is in Layers but not in Blocks", b))
		}
	}
	owner := map[string]string{}
	for b, ps := range blocks {
		for _, p := range ps {
			if p != b && !strings.HasPrefix(p, b+"/") {
				reasons = append(reasons, fmt.Sprintf("package %s must equal or start with its block name %s/", p, b))
			}
			if prev, dup := owner[p]; dup && prev != b {
				first, second := prev, b
				if first > second {
					first, second = second, first
				}
				reasons = append(reasons, fmt.Sprintf("package %s is listed in both %s and %s", p, first, second))
			}
			owner[p] = b
		}
	}
	sort.Strings(reasons)
	out := make([]Violation, len(reasons))
	for i, r := range reasons {
		out[i] = Violation{Reason: "invalid layering table: " + r}
	}
	return out
}

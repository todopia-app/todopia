package layering

import (
	"fmt"
	"sort"
	"strings"
)

const depguardIndent = "        "

// DepguardYAML renders the depguard `rules:` mapping body (one rule per block,
// denying every other block at or above its layer), indented for .golangci.yml.
func DepguardYAML(modPath string) string {
	names := make([]string, 0, len(Layers))
	for b := range Layers {
		names = append(names, b)
	}
	byLayer := func(i, j int) bool {
		if Layers[names[i]] != Layers[names[j]] {
			return Layers[names[i]] < Layers[names[j]]
		}
		return names[i] < names[j]
	}
	sort.Slice(names, byLayer)

	var b strings.Builder
	for _, from := range names {
		var deny []string
		for _, to := range names {
			if to == from || Layers[to] < Layers[from] {
				continue
			}
			deny = append(deny, fmt.Sprintf("%s    - pkg: %s/internal/%s\n%s      desc: \"%s is layer %d; %s is layer %d. A block imports only blocks strictly below it.\"\n",
				depguardIndent, modPath, to, depguardIndent, from, Layers[from], to, Layers[to]))
		}
		if len(deny) == 0 { // depguard rejects a rule without deny; the top layer has none
			continue
		}
		fmt.Fprintf(&b, "%sblock-%s:\n", depguardIndent, from)
		fmt.Fprintf(&b, "%s  files: [\"**/internal/%s/**\"]\n", depguardIndent, from)
		fmt.Fprintf(&b, "%s  deny:\n", depguardIndent)
		for _, d := range deny {
			b.WriteString(d)
		}
	}
	return b.String()
}

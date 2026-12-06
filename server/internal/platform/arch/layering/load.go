package layering

import (
	"fmt"
	"sort"
	"strings"

	"golang.org/x/tools/go/packages"
)

// Load type-loads the module at dir (including test files and files behind the
// given build tags) and returns its packages with test imports merged in.
func Load(dir string, tags []string) ([]Package, error) {
	cfg := &packages.Config{
		Mode:       packages.NeedName | packages.NeedImports | packages.NeedFiles,
		Dir:        dir,
		Tests:      true,
		BuildFlags: []string{"-tags=" + strings.Join(tags, ",")},
	}
	loaded, err := packages.Load(cfg, "./...")
	if err != nil {
		return nil, err
	}
	merged := map[string]map[string]bool{}
	for _, p := range loaded {
		if len(p.Errors) > 0 {
			return nil, fmt.Errorf("loading %s: %v", p.ID, p.Errors[0])
		}
		path := p.PkgPath
		if strings.HasSuffix(path, ".test") { // generated test main
			continue
		}
		path = strings.TrimSuffix(path, "_test") // external test package
		set := merged[path]
		if set == nil {
			set = map[string]bool{}
			merged[path] = set
		}
		for imp := range p.Imports {
			set[imp] = true
		}
	}
	var out []Package
	for path, set := range merged {
		pkg := Package{Path: path}
		for imp := range set {
			pkg.Imports = append(pkg.Imports, imp)
		}
		sort.Strings(pkg.Imports)
		out = append(out, pkg)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out, nil
}

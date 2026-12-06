// Command geonames-build turns GeoNames' dumps into the compact, gzip-compressed
// city file embedded by platform/places. Rerun it to refresh the data:
//
//	cd server && go run ./cmd/geonames-build -out internal/platform/places/data/cities.tsv.gz
//
// It downloads cities1000.zip, admin1CodesASCII.txt and countryInfo.txt from
// download.geonames.org into -dir (a temporary directory by default; files
// already there are reused). Data: GeoNames, CC BY 4.0.
package main

import (
	"archive/zip"
	"bufio"
	"compress/gzip"
	"context"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"todopia/server/internal/platform/places"
)

const base = "https://download.geonames.org/export/dump/"

func main() {
	out := flag.String("out", "internal/platform/places/data/cities.tsv.gz", "output file")
	dir := flag.String("dir", "", "directory of the GeoNames dumps (downloaded when missing; default: a temporary one)")
	altMinPop := flag.Int("alt-min-pop", 15000, "keep alternate names only for cities with at least this population (the full file is over 8 MB)")
	flag.Parse()
	if err := run(*out, *dir, *altMinPop); err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "geonames-build:", err)
		os.Exit(1)
	}
}

type row struct {
	name, ascii, region, country string
	alts                         []string
	lat, lon                     string
	pop                          int
}

func run(out, dir string, altMinPop int) error {
	if dir == "" {
		d, err := os.MkdirTemp("", "geonames")
		if err != nil {
			return err
		}
		defer func() { _ = os.RemoveAll(d) }()
		dir = d
	}
	for _, f := range []string{"cities1000.zip", "admin1CodesASCII.txt", "countryInfo.txt"} {
		if err := fetch(filepath.Join(dir, f), base+f); err != nil {
			return err
		}
	}
	countries, err := readCountries(filepath.Join(dir, "countryInfo.txt"))
	if err != nil {
		return err
	}
	regions, err := readRegions(filepath.Join(dir, "admin1CodesASCII.txt"))
	if err != nil {
		return err
	}
	rows, err := readCities(filepath.Join(dir, "cities1000.zip"), countries, regions, altMinPop)
	if err != nil {
		return err
	}
	st, err := os.Stat(filepath.Join(dir, "cities1000.zip"))
	if err != nil {
		return err
	}
	return write(out, rows, st.ModTime().UTC().Format(time.DateOnly))
}

func fetch(dest, url string) error {
	if _, err := os.Stat(dest); err == nil {
		return nil
	}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: %s", url, resp.Status)
	}
	f, err := os.Create(dest)
	if err != nil {
		return err
	}
	if _, err := io.Copy(f, resp.Body); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if lm, err := http.ParseTime(resp.Header.Get("Last-Modified")); err == nil {
		return os.Chtimes(dest, lm, lm)
	}
	return nil
}

func lines(path string, fn func(f []string) error) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer func() { _ = file.Close() }()
	return scan(file, fn)
}

func scan(r io.Reader, fn func(f []string) error) error {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		t := sc.Text()
		if t == "" || t[0] == '#' {
			continue
		}
		if err := fn(strings.Split(t, "\t")); err != nil {
			return err
		}
	}
	return sc.Err()
}

func readCountries(path string) (map[string]string, error) {
	m := map[string]string{}
	err := lines(path, func(f []string) error {
		if len(f) > 4 {
			m[f[0]] = f[4]
		}
		return nil
	})
	return m, err
}

func readRegions(path string) (map[string]string, error) {
	m := map[string]string{}
	err := lines(path, func(f []string) error {
		if len(f) > 1 {
			m[f[0]] = f[1]
		}
		return nil
	})
	return m, err
}

func readCities(zipPath string, countries, regions map[string]string, altMinPop int) ([]row, error) {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return nil, err
	}
	defer func() { _ = zr.Close() }()
	var rows []row
	for _, zf := range zr.File {
		if zf.Name != "cities1000.txt" {
			continue
		}
		rc, err := zf.Open()
		if err != nil {
			return nil, err
		}
		err = scan(rc, func(f []string) error {
			if len(f) < 15 {
				return fmt.Errorf("cities1000: %d fields", len(f))
			}
			if f[7] == "PPLX" {
				return nil // a section of a populated place (a district): the town itself is a row of its own
			}
			pop, _ := strconv.Atoi(f[14])
			r := row{name: f[1], ascii: f[2], lat: f[4], lon: f[5], pop: pop, country: countries[f[8]], region: regions[f[8]+"."+f[10]]}
			if r.country == "" {
				r.country = f[8]
			}
			if altMinPop == 0 || pop >= altMinPop {
				r.alts = alternates(f[1], f[2], f[3], pop)
			}
			rows = append(rows, r)
			return nil
		})
		_ = rc.Close()
		if err != nil {
			return nil, err
		}
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("%s has no cities1000.txt", zipPath)
	}
	// Most populous first, then GeoNames' order: stable, so the output is reproducible.
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].pop > rows[j].pop })
	return rows, nil
}

// maxAlts is the limit of alternate names a city keeps; the large cities
// (bigCity people and more), where a spelling in any script is likely typed,
// keep maxAltsBig.
const (
	maxAlts    = 20
	maxAltsBig = 60
	bigCity    = 500_000
)

// alternates keeps the alternate names worth searching: made of letters (with
// spaces, hyphens, apostrophes and dots), not the same as the name or its ASCII
// form once folded, each once. Over the limit, scripts take turns, so that a
// city keeps its Cyrillic, Han, Arabic names beside the Latin ones.
func alternates(name, ascii, raw string, pop int) []string {
	limit := maxAlts
	if pop >= bigCity {
		limit = maxAltsBig
	}
	if raw == "" {
		return nil
	}
	seen := map[string]bool{places.Fold(name): true, places.Fold(ascii): true}
	var order []string
	groups := map[string][]string{}
	for _, a := range strings.Split(raw, ",") {
		a = strings.TrimSpace(a)
		if a == "" || strings.ContainsAny(a, "\t") || !wordLike(a) {
			continue
		}
		k := places.Fold(a)
		if len(k) < 2 || seen[k] {
			continue
		}
		seen[k] = true
		s := script(a)
		if _, ok := groups[s]; !ok {
			order = append(order, s)
		}
		groups[s] = append(groups[s], a)
	}
	var out []string
	for len(out) < limit {
		took := false
		for _, s := range order {
			if g := groups[s]; len(g) > 0 && len(out) < limit {
				out = append(out, g[0])
				groups[s] = g[1:]
				took = true
			}
		}
		if !took {
			break
		}
	}
	return out
}

// wordLike: letters of one script (a mixed-script spelling is a transliteration
// artefact), with spaces, hyphens, apostrophes and dots.
func wordLike(s string) bool {
	first := ""
	for _, r := range s {
		if strings.ContainsRune(" -'.", r) {
			continue
		}
		if !unicode.IsLetter(r) && !unicode.IsMark(r) {
			return false
		}
		if unicode.IsLetter(r) {
			sc := script(string(r))
			if first == "" {
				first = sc
			} else if sc != first {
				return false
			}
		}
	}
	return true
}

func script(s string) string {
	for _, r := range s {
		for name, t := range unicode.Scripts {
			if unicode.Is(t, r) && name != "Common" && name != "Inherited" {
				if name == "Hiragana" || name == "Katakana" {
					return "Han" // Japanese writes both in one word
				}
				return name
			}
		}
	}
	return "Common"
}

func write(out string, rows []row, date string) error {
	f, err := os.Create(out)
	if err != nil {
		return err
	}
	zw, err := gzip.NewWriterLevel(f, gzip.BestCompression)
	if err != nil {
		_ = f.Close()
		return err
	}
	bw := bufio.NewWriter(zw)
	_, _ = fmt.Fprintf(bw, "# GeoNames cities1000, %s. CC BY 4.0, GeoNames (https://www.geonames.org). Generated by server/cmd/geonames-build; do not edit.\n", date)
	_, _ = fmt.Fprintln(bw, "# name\tascii name\talternate names\tregion\tcountry\tlat\tlon\tpopulation")
	for _, r := range rows {
		alts := slices.Clone(r.alts)
		_, _ = fmt.Fprintf(bw, "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%d\n", clean(r.name), clean(r.ascii), clean(strings.Join(alts, ",")), clean(r.region), clean(r.country), r.lat, r.lon, r.pop)
	}
	if err := bw.Flush(); err != nil {
		_ = f.Close()
		return err
	}
	if err := zw.Close(); err != nil {
		_ = f.Close()
		return err
	}
	return f.Close()
}

func clean(s string) string { return strings.NewReplacer("\t", " ", "\n", " ", "\r", " ").Replace(s) }

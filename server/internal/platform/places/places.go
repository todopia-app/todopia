// Package places is the city index of the weather feature: GeoNames' cities of
// 1 000 people and more, embedded in the binary, searched by name prefix and by
// nearest point. Nothing leaves the server (spec weather §7).
package places

import (
	"bufio"
	"bytes"
	"compress/gzip"
	_ "embed"
	"fmt"
	"io"
	"math"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

//go:embed data/cities.tsv.gz
var embedded []byte

// Place is one city as the API returns it: GeoNames' name, its region and its
// country in English.
type Place struct {
	Name, Region, Country string
	Lat, Lon              float64
}

type city struct {
	name, region, country string
	lat, lon              float32
	pop                   uint32
}

// key is one normalized name of a city in the pool.
type key struct {
	off, city uint32
	n         uint16
}

// Index holds the cities (most populous first), their normalized names sorted
// for prefix search, and a 1-degree grid for the nearest city.
type Index struct {
	cities []city
	pool   []byte
	keys   []key // sorted by the bytes of the name
	// grid: the cities of cell c are cellCity[cellOff[c]:cellOff[c+1]].
	cellOff  []uint32
	cellCity []uint32
}

const (
	gridW        = 360
	gridH        = 180
	maxQueryRune = 100
	maxLimit     = 20
)

// Load reads the embedded index.
func Load() (*Index, error) { return load(bytes.NewReader(embedded)) }

// Fold normalizes a name for matching: letters only, lowercase, accents of
// Latin, Cyrillic and Greek letters removed, every run of other characters one
// space. The build script and the search use it alike.
func Fold(s string) string { return string(appendFold(nil, s)) }

var special = map[rune]string{
	'ø': "o", 'đ': "d", 'ł': "l", 'ß': "ss", 'æ': "ae", 'œ': "oe", 'ı': "i", 'þ': "th", 'ð': "d", 'ħ': "h",
}

// appendFold appends the folded s to dst.
func appendFold(dst []byte, s string) []byte {
	start := len(dst)
	space := false
	var prev rune
	emit := func(r rune) {
		if space && len(dst) > start {
			dst = append(dst, ' ')
		}
		space = false
		dst = utf8.AppendRune(dst, r)
	}
	handle := func(r rune) {
		switch {
		case unicode.IsMark(r):
			if prev != 0 && (unicode.Is(unicode.Latin, prev) || unicode.Is(unicode.Cyrillic, prev) || unicode.Is(unicode.Greek, prev)) {
				return // an accent: dropped
			}
			if prev != 0 {
				emit(r) // a vowel sign or virama of another script: part of the letter
			}
		case unicode.IsLetter(r):
			r = unicode.ToLower(r)
			if rep, ok := special[r]; ok {
				for _, c := range rep {
					emit(c)
				}
			} else {
				emit(r)
			}
			prev = r
		default:
			space = true
			prev = 0
		}
	}
	if isASCII(s) {
		for i := 0; i < len(s); i++ {
			handle(rune(s[i]))
		}
		return dst
	}
	for _, r := range norm.NFKD.String(s) {
		handle(r)
	}
	return dst
}

func isASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= utf8.RuneSelf {
			return false
		}
	}
	return true
}

// load parses the gzip-compressed TSV, most populous first (the order the build script writes): name, ascii name, alternate names
// (comma-separated), region, country, lat, lon, population; '#' lines are comments.
func load(r io.Reader) (*Index, error) {
	zr, err := gzip.NewReader(bufio.NewReaderSize(r, 64<<10))
	if err != nil {
		return nil, fmt.Errorf("places: %w", err)
	}
	// Decompress in a goroutine while this one parses: the two take about the same time.
	pr, pw := io.Pipe()
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, err := io.CopyBuffer(pw, zr, make([]byte, 256<<10))
		_ = pw.CloseWithError(err)
	}()
	defer func() {
		_ = pr.Close() // unblocks the goroutine on an early return
		<-done
		_ = zr.Close()
	}()
	sc := bufio.NewScanner(pr)
	sc.Buffer(make([]byte, 64<<10), 1<<20)

	x := &Index{}
	intern := map[string]string{}
	in := func(s string) string {
		if v, ok := intern[s]; ok {
			return v
		}
		s = strings.Clone(s)
		intern[s] = s
		return s
	}
	x.pool = make([]byte, 0, 6<<20)
	for ln := 1; sc.Scan(); ln++ {
		line := sc.Text()
		if line == "" || line[0] == '#' {
			continue
		}
		f := strings.Split(line, "\t")
		if len(f) != 8 {
			return nil, fmt.Errorf("places: line %d: %d fields, want 8", ln, len(f))
		}
		lat, e1 := strconv.ParseFloat(f[5], 32)
		lon, e2 := strconv.ParseFloat(f[6], 32)
		pop, e3 := strconv.ParseUint(f[7], 10, 32)
		if e1 != nil || e2 != nil || e3 != nil || lat < -90 || lat > 90 || lon < -180 || lon > 180 {
			return nil, fmt.Errorf("places: line %d: bad number", ln)
		}
		ci := uint32(len(x.cities))
		if ci > 0 && uint32(pop) > x.cities[ci-1].pop {
			return nil, fmt.Errorf("places: line %d: not sorted by population", ln)
		}
		x.cities = append(x.cities, city{name: strings.Clone(f[0]), region: in(f[3]), country: in(f[4]), lat: float32(lat), lon: float32(lon), pop: uint32(pop)})
		first := len(x.keys)
		addKey := func(n string) {
			off := len(x.pool)
			x.pool = appendFold(x.pool, n)
			k := x.pool[off:]
			if len(k) < 2 || len(k) > math.MaxUint16 || slices.ContainsFunc(x.keys[first:], func(o key) bool { return bytes.Equal(x.name(o), k) }) {
				x.pool = x.pool[:off]
				return
			}
			x.keys = append(x.keys, key{off: uint32(off), city: ci, n: uint16(len(k))})
		}
		addKey(f[0])
		addKey(f[1])
		for rest := f[2]; rest != ""; {
			var n string
			n, rest, _ = strings.Cut(rest, ",")
			addKey(n)
		}
	}
	if err := sc.Err(); err != nil {
		return nil, fmt.Errorf("places: %w", err)
	}
	x.cities = slices.Clip(x.cities)
	x.keys = slices.Clip(x.keys)
	x.sortKeys()
	x.buildGrid()
	return x, nil
}

// sortKeys sorts the names: spread by first byte, then each bucket sorted on
// its own core. Equal names stay in any order: Search takes the best rank of a range.
func (x *Index) sortKeys() {
	var start [257]int
	for _, k := range x.keys {
		start[x.pool[k.off]+1]++
	}
	for i := 1; i < len(start); i++ {
		start[i] += start[i-1]
	}
	sorted := make([]key, len(x.keys))
	next := start
	for _, k := range x.keys {
		b := x.pool[k.off]
		sorted[next[b]] = k
		next[b]++
	}
	x.keys = sorted
	var wg sync.WaitGroup
	jobs := make(chan int)
	for range runtime.GOMAXPROCS(0) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for b := range jobs {
				slices.SortFunc(sorted[start[b]:start[b+1]], func(a, c key) int { return bytes.Compare(x.name(a), x.name(c)) })
			}
		}()
	}
	for b := 0; b < 256; b++ {
		if start[b+1]-start[b] > 1 {
			jobs <- b
		}
	}
	close(jobs)
	wg.Wait()
}

func (x *Index) name(k key) []byte { return x.pool[k.off : k.off+uint32(k.n)] }

func cell(lat, lon float64) int {
	la := int(math.Floor(lat + 90))
	lo := int(math.Floor(lon + 180))
	la = min(max(la, 0), gridH-1)
	lo = min(max(lo, 0), gridW-1)
	return la*gridW + lo
}

func (x *Index) buildGrid() {
	x.cellOff = make([]uint32, gridW*gridH+1)
	for _, c := range x.cities {
		x.cellOff[cell(float64(c.lat), float64(c.lon))+1]++
	}
	for i := 1; i < len(x.cellOff); i++ {
		x.cellOff[i] += x.cellOff[i-1]
	}
	x.cellCity = make([]uint32, len(x.cities))
	fill := make([]uint32, gridW*gridH)
	for i, c := range x.cities {
		g := cell(float64(c.lat), float64(c.lon))
		x.cellCity[x.cellOff[g]+fill[g]] = uint32(i)
		fill[g]++
	}
}

func (x *Index) place(i uint32) Place {
	c := &x.cities[i]
	return Place{Name: c.name, Region: c.region, Country: c.country, Lat: round2(float64(c.lat)), Lon: round2(float64(c.lon))}
}

// Search returns up to limit cities whose name (or an alternate name) starts
// with q after normalization, most populous first. A q with fewer than two
// letters finds nothing.
func (x *Index) Search(q string, limit int) []Place {
	if limit <= 0 {
		return nil
	}
	limit = min(limit, maxLimit)
	if utf8.RuneCountInString(q) > maxQueryRune {
		q = string([]rune(q)[:maxQueryRune])
	}
	p := Fold(q)
	if utf8.RuneCountInString(strings.ReplaceAll(p, " ", "")) < 2 {
		return nil
	}
	pb := []byte(p)
	i := sort.Search(len(x.keys), func(i int) bool { return bytes.Compare(x.name(x.keys[i]), pb) >= 0 })
	top := make([]uint32, 0, limit) // city indexes, ascending: the best ranks
	for ; i < len(x.keys) && bytes.HasPrefix(x.name(x.keys[i]), pb); i++ {
		c := x.keys[i].city
		if len(top) == limit && c >= top[limit-1] {
			continue
		}
		at, found := slices.BinarySearch(top, c)
		if found {
			continue
		}
		if len(top) < limit {
			top = append(top, 0)
		}
		copy(top[at+1:], top[at:])
		top[at] = c
	}
	out := make([]Place, len(top))
	for j, c := range top {
		out[j] = x.place(c)
	}
	return out
}

// Nearest returns the city closest to the point within maxKm.
func (x *Index) Nearest(lat, lon, maxKm float64) (Place, bool) {
	if maxKm <= 0 || lat < -90 || lat > 90 || math.IsNaN(lat) || math.IsNaN(lon) {
		return Place{}, false
	}
	const kmPerDeg = 111.195
	dLat := maxKm/kmPerDeg + 0.0001
	la0 := int(math.Floor(math.Max(lat-dLat, -90) + 90))
	la1 := int(math.Floor(math.Min(lat+dLat, 90) + 90))
	la0, la1 = min(max(la0, 0), gridH-1), min(max(la1, 0), gridH-1)
	// the parallel nearest a pole in the band decides how many columns to look at
	edge := math.Min(math.Abs(lat)+dLat, 90)
	first, count := 0, gridW
	if c := math.Cos(edge * math.Pi / 180); c > 1e-6 {
		if w := int(math.Ceil(dLat/c)) + 1; 2*w+1 < gridW {
			first, count = int(math.Floor(lon+180))-w, 2*w+1
		}
	}
	best, bestKm := -1, math.Inf(1)
	for la := la0; la <= la1; la++ {
		for d := 0; d < count; d++ {
			g := la*gridW + ((first+d)%gridW+gridW)%gridW
			for _, ci := range x.cellCity[x.cellOff[g]:x.cellOff[g+1]] {
				c := &x.cities[ci]
				if km := haversineKm(lat, lon, float64(c.lat), float64(c.lon)); km < bestKm {
					best, bestKm = int(ci), km
				}
			}
		}
	}
	if best < 0 || bestKm > maxKm {
		return Place{}, false
	}
	return x.place(uint32(best)), true
}

func haversineKm(lat1, lon1, lat2, lon2 float64) float64 {
	const r = 6371.0088
	rad := math.Pi / 180
	dLat := (lat2 - lat1) * rad
	dLon := (lon2 - lon1) * rad
	a := math.Sin(dLat/2)*math.Sin(dLat/2) + math.Cos(lat1*rad)*math.Cos(lat2*rad)*math.Sin(dLon/2)*math.Sin(dLon/2)
	return 2 * r * math.Asin(math.Min(1, math.Sqrt(a)))
}

// round2: coordinates are 2 decimals everywhere (spec weather).
func round2(v float64) float64 { return math.Round(v*100) / 100 }

package places

import (
	"bytes"
	"compress/gzip"
	"os"
	"testing"
)

func fixture(t testing.TB) *Index {
	t.Helper()
	raw, err := os.ReadFile("testdata/cities.tsv")
	if err != nil {
		t.Fatal(err)
	}
	x, err := load(gz(t, raw))
	if err != nil {
		t.Fatal(err)
	}
	return x
}

func gz(t testing.TB, raw []byte) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	if _, err := zw.Write(raw); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return &buf
}

func names(ps []Place) []string {
	var out []string
	for _, p := range ps {
		out = append(out, p.Name+", "+p.Country)
	}
	return out
}

func TestSearchRanksByPopulation(t *testing.T) {
	got := names(fixture(t).Search("mos", 5))
	want := []string{"Moscow, Russia", "Mosul, Iraq", "Mosonmagyaróvár, Hungary"}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
}

func TestSearchAlternateNamesAndFolding(t *testing.T) {
	x := fixture(t)
	for q, want := range map[string]string{
		"москва":    "Moscow",
		"Москв":     "Moscow",
		"sao paulo": "São Paulo",
		"SÃO PAU":   "São Paulo",
		"tokyo":     "Tokyo",
		"東京":        "Tokyo",
		"krakow":    "Kraków",
		"lodz":      "Łódź",
		"lillestr":  "Lillestrøm",
		"मुंबई":     "Mumbai",
		"bombay":    "Mumbai",
	} {
		got := x.Search(q, 3)
		if len(got) == 0 || got[0].Name != want {
			t.Errorf("Search(%q) = %v, want %s first", q, got, want)
		}
	}
}

func TestSearchDedupesCitiesAndFillsFields(t *testing.T) {
	got := fixture(t).Search("lond", 5)
	if len(got) != 2 || got[0].Country != "United Kingdom" || got[1].Country != "Canada" || got[1].Region != "Ontario" {
		t.Fatalf("got %+v", got)
	}
	o := fixture(t).Search("oslo", 5)
	if len(o) != 1 || o[0].Name != "Oslo" || o[0].Region != "Oslo" || o[0].Lat < 59.9 || o[0].Lat > 59.92 {
		t.Fatalf("oslo: %+v", o)
	}
}

func TestSearchLimitIsClamped(t *testing.T) {
	if got := embeddedIndex(t).Search("san", 1000); len(got) != maxLimit {
		t.Errorf("%d results, want %d", len(got), maxLimit)
	}
}

func TestPlaceCoordinatesAreRounded(t *testing.T) {
	p := fixture(t).Search("oslo", 1)[0]
	if p.Lat != 59.91 || p.Lon != 10.75 {
		t.Errorf("got %v, %v", p.Lat, p.Lon)
	}
}

func embeddedIndex(t testing.TB) *Index {
	t.Helper()
	x, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	return x
}

func TestSearchLimitsAndShortQueries(t *testing.T) {
	x := fixture(t)
	for _, q := range []string{"x", "", " ", "a", "-", "1", "m 1"} {
		if got := x.Search(q, 5); len(got) != 0 {
			t.Errorf("Search(%q) = %v, want none", q, got)
		}
	}
	if got := x.Search("mo", 1); len(got) != 1 || got[0].Name != "Moscow" {
		t.Errorf("limit 1: %v", got)
	}
	if got := x.Search("м", 5); len(got) != 0 {
		t.Errorf("one Cyrillic letter: %v", got)
	}
	if got := x.Search("мо", 5); len(got) == 0 || got[0].Name != "Moscow" {
		t.Errorf("two Cyrillic letters: %v", got)
	}
	if got := x.Search("mo", 0); got != nil {
		t.Errorf("limit 0: %v", got)
	}
}

func TestNearest(t *testing.T) {
	x := fixture(t)
	if p, ok := x.Nearest(59.95, 10.8, 50); !ok || p.Name != "Oslo" {
		t.Errorf("Nearest(59.95, 10.8) = %+v, %v; want Oslo", p, ok)
	}
	if p, ok := x.Nearest(0, -30, 50); ok {
		t.Errorf("mid-Atlantic found %+v", p)
	}
	if p, ok := x.Nearest(59.913, 10.746, 1); !ok || p.Name != "Oslo" {
		t.Errorf("within 1 km: %+v, %v", p, ok)
	}
	if p, ok := x.Nearest(60.5, 10.75, 20); ok {
		t.Errorf("beyond maxKm found %+v", p)
	}
}

func TestNearestAcrossTheAntimeridian(t *testing.T) {
	x := fixture(t)
	p, ok := x.Nearest(-16.5, 179.99, 50)
	if !ok || p.Name != "Somosomo" {
		t.Errorf("east of the line: %+v, %v", p, ok)
	}
	p, ok = x.Nearest(-16.8, -179.99, 50)
	if !ok || p.Name != "Somosomo" {
		t.Errorf("west of the line: %+v, %v", p, ok)
	}
	// Lautoka (177.47) is 360 km from here, Somosomo 92 km: nothing within 50 km
	if p, ok := x.Nearest(-17.6, -179.9, 50); ok {
		t.Errorf("found %+v within 50 km", p)
	}
	if p, ok := x.Nearest(-17.6, -179.9, 150); !ok || p.Name != "Somosomo" {
		t.Errorf("within 150 km: %+v, %v", p, ok)
	}
}

func TestNearestHighLatitude(t *testing.T) {
	x := fixture(t)
	if p, ok := x.Nearest(78.0, 14.0, 50); !ok || p.Name != "Longyearbyen" {
		t.Errorf("Svalbard: %+v, %v", p, ok)
	}
	if p, ok := x.Nearest(89.9, 120, 50); ok {
		t.Errorf("pole found %+v", p)
	}
}

func TestLoadRejectsBadInput(t *testing.T) {
	for name, body := range map[string]string{
		"fields": "a\tb\n",
		"number": "A\tA\t\tR\tC\tx\t1\t5\n",
		"range":  "A\tA\t\tR\tC\t95\t1\t5\n",
		"order":  "A\tA\t\tR\tC\t1\t1\t5\nB\tB\t\tR\tC\t1\t1\t9\n",
	} {
		if _, err := load(gz(t, []byte(body))); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	if _, err := load(bytes.NewReader([]byte("not gzip"))); err == nil {
		t.Error("not gzip: no error")
	}
}

func TestEmbeddedIndex(t *testing.T) {
	x, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if o := x.Search("oslo", 1); len(o) != 1 || o[0].Country != "Norway" {
		t.Errorf("oslo: %+v", o)
	}
	for q, want := range map[string]string{"москва": "Moscow", "東京": "Tokyo", "köln": "Köln", "münchen": "Munich", "モスクワ": "Moscow"} {
		if got := x.Search(q, 3); len(got) == 0 || got[0].Name != want {
			t.Errorf("Search(%q) = %+v, want %s first", q, got, want)
		}
	}
	// cities1000 holds Oslo's suburbs too: the nearest is one of its places
	if p, ok := x.Nearest(59.95, 10.8, 50); !ok || p.Country != "Norway" || p.Region != "Oslo" {
		t.Errorf("Nearest Oslo: %+v, %v", p, ok)
	}
	if got := x.Search("москва", 1); len(got) != 1 || got[0].Country != "Russia" {
		t.Errorf("москва: %+v", got)
	}
}

// What the city index allocates, a number that is the same on every machine (ADR 0089): its load is once per process, a
// search once per letter typed.
func TestLoadAndSearchAllocate(t *testing.T) {
	x, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	load := testing.AllocsPerRun(1, func() { _, _ = Load() })
	t.Logf("Load: %v allocations for %d cities and %d names", load, len(x.cities), len(x.keys))
	if perName := load / float64(len(x.keys)); perName > 1.8 {
		t.Errorf("Load: %.2f allocations a name, at most 1.8", perName)
	}
	for _, q := range []string{"mos", "oslo", "san", "new yo", "berl", "toky", "lon", "москв"} {
		n := testing.AllocsPerRun(20, func() { x.Search(q, 5) })
		t.Logf("Search %q: %v allocations", q, n)
		if n > 3 {
			t.Errorf("Search %q: %v allocations, at most 3", q, n)
		}
	}
}

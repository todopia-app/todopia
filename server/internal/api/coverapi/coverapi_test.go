package coverapi

import (
	"strings"
	"testing"
	"time"

	"todopia/server/internal/platform/unsplash"
)

func TestNormalizeQuery(t *testing.T) {
	for raw, want := range map[string]string{
		" Sea  ":                               "sea",
		"sea":                                  "sea",
		"  Blue \t SEA\n ":                     "blue sea",
		"Ölz Café":                             "ölz café",
		"":                                     "nature",
		"   ":                                  "nature",
		strings.Repeat("a", 100):               strings.Repeat("a", 100),
		strings.Repeat("ж", 100):               strings.Repeat("ж", 100),
		"  " + strings.Repeat("b", 100) + "  ": strings.Repeat("b", 100),
	} {
		got, ok := normalizeQuery(raw)
		if !ok || got != want {
			t.Errorf("normalizeQuery(%q) = %q, %v; want %q", raw, got, ok, want)
		}
	}
	for _, raw := range []string{
		strings.Repeat("a", 101),
		strings.Repeat("ж", 101),
		"sea\x00",
		"sea\u0007x",
		"a\xffb",
	} {
		if got, ok := normalizeQuery(raw); ok {
			t.Errorf("normalizeQuery(%q) = %q, want refused", raw, got)
		}
	}
}

func TestParsePage(t *testing.T) {
	for raw, want := range map[string]int{"": 1, "1": 1, "2": 2, "3": 3} {
		if got, ok := parsePage(raw); !ok || got != want {
			t.Errorf("parsePage(%q) = %d, %v", raw, got, ok)
		}
	}
	for _, raw := range []string{"0", "4", "-1", "x", "1.5", "99999999999999999999"} {
		if _, ok := parsePage(raw); ok {
			t.Errorf("parsePage(%q) accepted", raw)
		}
	}
}

func TestCacheTTLAndLRU(t *testing.T) {
	now := time.Date(2026, 11, 18, 10, 0, 0, 0, time.UTC)
	c := newCache(2, 10*time.Minute, func() time.Time { return now })
	a, b, d := cacheKey{"sea", 1}, cacheKey{"sea", 2}, cacheKey{"lake", 1}
	c.put(a, []byte("A"))
	c.put(b, []byte("B"))
	if got, ok := c.get(a); !ok || string(got) != "A" { // a is now the most recent
		t.Fatalf("get a = %q, %v", got, ok)
	}
	c.put(d, []byte("D")) // evicts b, the least recently used
	if _, ok := c.get(b); ok {
		t.Fatal("b survived eviction")
	}
	if _, ok := c.get(a); !ok {
		t.Fatal("a evicted")
	}
	now = now.Add(10*time.Minute - time.Nanosecond)
	if _, ok := c.get(d); !ok {
		t.Fatal("d expired early")
	}
	now = now.Add(time.Nanosecond)
	if _, ok := c.get(d); ok {
		t.Fatal("d outlived its TTL")
	}
	if len(c.items) != 1 || c.order.Len() != 1 {
		t.Fatalf("expired entry not removed: %d items", len(c.items))
	}
	c.put(a, []byte("A2")) // a refresh restarts the TTL
	now = now.Add(9 * time.Minute)
	if got, ok := c.get(a); !ok || string(got) != "A2" {
		t.Fatalf("refreshed a = %q, %v", got, ok)
	}
}

func TestSettableDropsWhatATaskRefuses(t *testing.T) {
	good := unsplash.Photo{
		ID: "Dwu85P9SOIk", Raw: "https://images.unsplash.com/photo-1?ixid=M3wx&ixlib=rb-4.0.3", Color: "#c98a5a",
		AuthorName: "Ana", AuthorUsername: "ana", DownloadLocation: "https://api.unsplash.com/photos/Dwu85P9SOIk/download",
		Width: 6000, Height: 4000, Alt: "a lake",
	}
	quote := good
	quote.ID, quote.Raw = "quoteRaw001", `https://images.unsplash.com/photo-2?x="`
	paren := good
	paren.ID, paren.Raw = "parenRaw001", "https://images.unsplash.com/photo-3?x=)"
	noColor := good
	noColor.ID, noColor.Color = "noColor0001", ""
	longName := good
	longName.ID, longName.AuthorName = "longName001", strings.Repeat("a", 129)

	got := settable(unsplash.Page{Photos: []unsplash.Photo{good, quote, paren, noColor, longName}, TotalPages: 7})
	if len(got.Photos) != 1 || got.Photos[0].ID != good.ID || got.TotalPages != 7 {
		t.Fatalf("settable = %+v", got)
	}
	p := got.Photos[0]
	if p.Raw != good.Raw || p.Color != good.Color || p.Width != 6000 || p.Height != 4000 || p.Alt != "a lake" ||
		p.AuthorName != "Ana" || p.AuthorUsername != "ana" || p.DownloadLocation != good.DownloadLocation {
		t.Fatalf("photo = %+v", p)
	}
	if empty := settable(unsplash.Page{}); empty.Photos == nil {
		t.Fatal("photos must encode as [], not null")
	}
}

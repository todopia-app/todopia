package planner

import (
	"testing"
	_ "time/tzdata" // a fallback when the host has no zoneinfo
)

// zoneVariants load through time.LoadLocation (it opens <zoneinfo>/<name>) but the web's IANA
// grammar refuses them, and Temporal resolves none of them.
var zoneVariants = []string{"Europe/./Berlin", "Europe//Berlin", "./Europe/Berlin", "Europe/Berlin/", "/Europe/Berlin", "../zoneinfo/UTC", "Local", "", "Europe/Berlin\x00", " UTC"}

func TestZoneNames(t *testing.T) {
	for _, s := range []string{"UTC", "Europe/Berlin", "America/Argentina/Buenos_Aires", "Etc/GMT+5", "Etc/GMT-14", "America/Port-au-Prince", "GMT0"} {
		if !IsZoneName(s) {
			t.Errorf("IsZoneName(%q) = false", s)
		}
		if loc, ok := LoadZone(s); !ok || loc.String() != s {
			t.Errorf("LoadZone(%q) = %v, %v", s, loc, ok)
		}
	}
	for _, s := range append(zoneVariants, "Mars/Olympus") {
		if IsZoneName(s) && s != "Mars/Olympus" {
			t.Errorf("IsZoneName(%q) = true", s)
		}
		if loc, ok := LoadZone(s); ok {
			t.Errorf("LoadZone(%q) = %v", s, loc)
		}
		if _, cached := zones.Load(s); cached {
			t.Errorf("%q is cached", s)
		}
	}
}

func TestZoneCacheBounded(t *testing.T) {
	if _, ok := LoadZone("Europe/Berlin"); !ok {
		t.Fatal("Europe/Berlin")
	}
	a, _ := LoadZone("Europe/Berlin")
	b, _ := LoadZone("Europe/Berlin")
	if a != b {
		t.Error("a known zone is loaded once")
	}
	saved := zoneCount.Load()
	zoneCount.Store(maxZones)
	defer zoneCount.Store(saved)
	if loc, ok := LoadZone("Asia/Kathmandu"); !ok || loc.String() != "Asia/Kathmandu" {
		t.Fatalf("a full cache still loads: %v %v", loc, ok)
	}
	if _, cached := zones.Load("Asia/Kathmandu"); cached {
		t.Error("a full cache stores nothing more")
	}
}

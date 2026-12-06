package series_test

import (
	"testing"
	"time"
	_ "time/tzdata" // a fallback when the host has no zoneinfo (the host's, if any, wins)

	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/series"
)

func loc(t *testing.T, name string) *time.Location {
	t.Helper()
	l, err := time.LoadLocation(name)
	if err != nil {
		t.Fatal(err)
	}
	return l
}

// AtWall resolves like Temporal's "compatible" (A33): a gap moves forward by its length, an overlap
// takes the earlier instant.
func TestAtWall(t *testing.T) {
	for _, c := range []struct {
		zone, date string
		minute     int
		want       string
	}{
		{"Europe/Berlin", "2026-03-29", 150, "2026-03-29T01:30:00Z"},       // gap 02:00-03:00 → 03:30 CEST
		{"Europe/Berlin", "2026-10-25", 150, "2026-10-25T00:30:00Z"},       // overlap → the earlier (CEST)
		{"America/New_York", "2026-03-08", 150, "2026-03-08T07:30:00Z"},    // gap → 03:30 EDT
		{"America/New_York", "2026-11-01", 90, "2026-11-01T05:30:00Z"},     // overlap → the earlier (EDT)
		{"Australia/Lord_Howe", "2026-10-04", 135, "2026-10-03T15:45:00Z"}, // 30-minute gap → 02:45 +11
		{"Australia/Lord_Howe", "2026-04-05", 105, "2026-04-04T14:45:00Z"}, // 30-minute overlap → the earlier (+11)
		{"Asia/Kolkata", "2026-03-29", 150, "2026-03-28T21:00:00Z"},        // no DST
		{"Europe/Berlin", "2026-03-29", 120, "2026-03-29T01:00:00Z"},       // the gap's first minute
		{"Europe/Berlin", "2026-03-29", 180, "2026-03-29T01:00:00Z"},       // the first minute after the gap
		{"Europe/Berlin", "2026-10-25", 120, "2026-10-25T00:00:00Z"},       // the overlap's first minute, earlier
		{"Europe/Berlin", "2026-10-25", 180, "2026-10-25T02:00:00Z"},       // after the overlap
		{"Europe/Berlin", "2026-11-23", 600, "2026-11-23T09:00:00Z"},
		{"Europe/Berlin", "2026-11-23", 1440, "2026-11-23T23:00:00Z"}, // minute 1440 is the next midnight
		{"UTC", "2026-11-23", 0, "2026-11-23T00:00:00Z"},
		{"Pacific/Chatham", "2026-09-27", 165, "2026-09-26T14:00:00Z"}, // 45-minute zone, gap 02:45-03:45 → forward 1 h
		{"Pacific/Chatham", "2026-09-27", 180, "2026-09-26T14:15:00Z"},
		{"Pacific/Chatham", "2026-04-05", 165, "2026-04-04T13:00:00Z"}, // overlap 02:45-03:45 → the earlier
		{"Pacific/Chatham", "2026-04-05", 225, "2026-04-04T15:00:00Z"},
	} {
		d, err := recurrence.ParseDay(c.date)
		if err != nil {
			t.Fatal(err)
		}
		got := series.AtWall(d, c.minute, loc(t, c.zone))
		if s := got.UTC().Format(time.RFC3339); s != c.want {
			t.Errorf("%s %s +%d min: %s, want %s", c.zone, c.date, c.minute, s, c.want)
		}
	}
}

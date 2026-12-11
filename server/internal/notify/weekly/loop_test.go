package weekly_test

import (
	"context"
	"testing"
	"time"

	"todopia/server/internal/notify/weekly"
)

// Outside the UTC span where some zone has Monday 09:00–12:00 a tick returns before any query: the loop has no pool
// here, so a query would panic.
func TestTickOutsideTheWeeksWindowQueriesNothing(t *testing.T) {
	for _, now := range []time.Time{
		time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC),  // Wednesday
		time.Date(2026, 12, 13, 18, 59, 0, 0, time.UTC), // Sunday, a minute before Kiritimati's Monday 09:00
		time.Date(2026, 12, 15, 0, 0, 0, 0, time.UTC),   // Tuesday 00:00, UTC−12's Monday 12:00
	} {
		l := &weekly.Loop{Now: func() time.Time { return now }}
		if n, err := l.Tick(context.Background()); n != 0 || err != nil {
			t.Errorf("%v: tick = %d, %v; want 0, nil", now, n, err)
		}
	}
}

// MayBeDue spans exactly the instants at which Due holds in some zone: from Monday 09:00 at UTC+14 (Sunday 19:00 UTC)
// to Monday 12:00 at UTC−12 (Tuesday 00:00 UTC).
func TestMayBeDueCoversEveryZone(t *testing.T) {
	var zones []*time.Location
	for _, name := range []string{"Etc/GMT+12", "Pacific/Honolulu", "America/New_York", "UTC", "Europe/Berlin",
		"Asia/Kolkata", "Asia/Kathmandu", "Pacific/Chatham", "Pacific/Kiritimati"} {
		loc, err := time.LoadLocation(name)
		if err != nil {
			t.Fatal(err)
		}
		zones = append(zones, loc)
	}
	for ts := time.Date(2026, 12, 12, 0, 0, 0, 0, time.UTC); ts.Before(time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)); ts = ts.Add(time.Minute) {
		for _, loc := range zones {
			if weekly.Due(ts, loc) && !weekly.MayBeDue(ts) {
				t.Fatalf("%v is due in %s but outside MayBeDue", ts, loc)
			}
		}
	}
	for _, tc := range []struct {
		at   time.Time
		want bool
	}{
		{time.Date(2026, 12, 13, 18, 59, 59, 0, time.UTC), false},
		{time.Date(2026, 12, 13, 19, 0, 0, 0, time.UTC), true},
		{time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC), true},
		{time.Date(2026, 12, 14, 23, 59, 59, 0, time.UTC), true},
		{time.Date(2026, 12, 15, 0, 0, 0, 0, time.UTC), false},
		{time.Date(2026, 12, 13, 19, 0, 0, 0, time.FixedZone("UTC+3", 3*3600)), false}, // 16:00 UTC: read in UTC
	} {
		if got := weekly.MayBeDue(tc.at); got != tc.want {
			t.Errorf("MayBeDue(%v) = %v, want %v", tc.at, got, tc.want)
		}
	}
}

package weekly

import (
	"testing"
	"time"
)

func zone(t *testing.T, name string) *time.Location {
	t.Helper()
	l, err := time.LoadLocation(name)
	if err != nil {
		t.Fatal(err)
	}
	return l
}

func TestWeekOf(t *testing.T) {
	chi := zone(t, "Europe/Chisinau")
	tests := []struct {
		name       string
		now        time.Time
		start, end time.Time
	}{
		{"monday 09:30", time.Date(2026, 12, 14, 9, 30, 0, 0, chi), time.Date(2026, 12, 7, 0, 0, 0, 0, chi), time.Date(2026, 12, 14, 0, 0, 0, 0, chi)},
		{"sunday 23:00", time.Date(2026, 12, 13, 23, 0, 0, 0, chi), time.Date(2026, 11, 30, 0, 0, 0, 0, chi), time.Date(2026, 12, 7, 0, 0, 0, 0, chi)},
		{"wednesday", time.Date(2026, 12, 9, 12, 0, 0, 0, chi), time.Date(2026, 11, 30, 0, 0, 0, 0, chi), time.Date(2026, 12, 7, 0, 0, 0, 0, chi)},
		{"given in utc", time.Date(2026, 12, 14, 7, 30, 0, 0, time.UTC), time.Date(2026, 12, 7, 0, 0, 0, 0, chi), time.Date(2026, 12, 14, 0, 0, 0, 0, chi)},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			s, e := WeekOf(tc.now, chi)
			if !s.Equal(tc.start) || !e.Equal(tc.end) {
				t.Fatalf("WeekOf = %v – %v, want %v – %v", s, e, tc.start, tc.end)
			}
			if s.Location() != chi || e.Location() != chi {
				t.Fatalf("not in the zone: %v %v", s.Location(), e.Location())
			}
		})
	}
}

func TestWeekOfDST(t *testing.T) {
	chi := zone(t, "Europe/Chisinau") // springs forward on 2027-03-28
	s, e := WeekOf(time.Date(2027, 3, 29, 9, 30, 0, 0, chi), chi)
	if d := e.Sub(s); d != 167*time.Hour {
		t.Fatalf("week length = %v, want 167h", d)
	}
	dates := map[string]bool{}
	for d := s; d.Before(e); d = d.Add(24 * time.Hour) {
		dates[d.In(chi).Format("2006-01-02")] = true
	}
	// Walking by 24 h skips no date but may repeat none: count by calendar days instead.
	n := 0
	for d := s; d.Before(e); d = time.Date(d.Year(), d.Month(), d.Day()+1, 0, 0, 0, 0, chi) {
		n++
	}
	if n != 7 {
		t.Fatalf("local dates = %d, want 7", n)
	}
}

func TestDue(t *testing.T) {
	chi := zone(t, "Europe/Chisinau")
	kir := zone(t, "Pacific/Kiritimati")
	hon := zone(t, "Pacific/Honolulu")
	tests := []struct {
		name string
		now  time.Time
		loc  *time.Location
		want bool
	}{
		{"08:59", time.Date(2026, 12, 14, 8, 59, 0, 0, chi), chi, false},
		{"09:00", time.Date(2026, 12, 14, 9, 0, 0, 0, chi), chi, true},
		{"11:59", time.Date(2026, 12, 14, 11, 59, 59, 0, chi), chi, true},
		{"12:00", time.Date(2026, 12, 14, 12, 0, 0, 0, chi), chi, false},
		{"tuesday", time.Date(2026, 12, 15, 10, 0, 0, 0, chi), chi, false},
		{"kiritimati monday", time.Date(2026, 12, 14, 10, 0, 0, 0, kir), kir, true},
		{"kiritimati when utc is still sunday", time.Date(2026, 12, 13, 20, 0, 0, 0, time.UTC), kir, true}, // Mon 10:00 at +14
		{"honolulu monday", time.Date(2026, 12, 14, 10, 0, 0, 0, hon), hon, true},
		{"honolulu when utc is tuesday", time.Date(2026, 12, 15, 2, 0, 0, 0, time.UTC), hon, false}, // Mon 16:00 at -10
		{"honolulu 09:00 is utc 19:00", time.Date(2026, 12, 14, 19, 0, 0, 0, time.UTC), hon, true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := Due(tc.now, tc.loc); got != tc.want {
				t.Fatalf("Due = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestResolveZone(t *testing.T) {
	if got := ResolveZone("Europe/Chisinau", "Asia/Tokyo"); got.String() != "Europe/Chisinau" {
		t.Fatalf("settings first: %v", got)
	}
	if got := ResolveZone("Not/AZone", "Asia/Tokyo"); got.String() != "Asia/Tokyo" {
		t.Fatalf("bad falls through: %v", got)
	}
	if got := ResolveZone("", "Asia/Tokyo"); got.String() != "Asia/Tokyo" {
		t.Fatalf("empty falls through: %v", got)
	}
	if got := ResolveZone("", ""); got != time.UTC {
		t.Fatalf("both empty: %v", got)
	}
	if got := ResolveZone("Local", "nope"); got != time.UTC {
		t.Fatalf("Local is no zone: %v", got)
	}
}

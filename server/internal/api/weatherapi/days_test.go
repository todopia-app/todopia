package weatherapi

import (
	"testing"
	"time"

	"todopia/server/internal/platform/metno"
)

func mustZone(t *testing.T, name string) *time.Location {
	t.Helper()
	z, err := time.LoadLocation(name)
	if err != nil {
		t.Fatal(err)
	}
	return z
}

// hourly makes n hourly steps from start (UTC), temperature f(i), sky s, 1 mm each.
func hourly(start time.Time, n int, f func(i int) float64, s func(i int) metno.Sky) []metno.Step {
	out := make([]metno.Step, n)
	for i := range out {
		out[i] = metno.Step{At: start.Add(time.Duration(i) * time.Hour), TempC: f(i), Sky: s(i), PrecipMM: 1, Hours: 1}
	}
	return out
}

func clear(int) metno.Sky { return metno.SkyClear }

func TestDaysMaxMinSumInZone(t *testing.T) {
	oslo := mustZone(t, "Europe/Oslo")
	start := time.Date(2026, 6, 1, 0, 0, 0, 0, oslo).UTC()
	steps := hourly(start, 48, func(i int) float64 { return float64(i % 24) }, clear)
	now := time.Date(2026, 6, 1, 0, 0, 0, 0, oslo)
	days := Days(steps, oslo, now)
	if len(days) != 2 {
		t.Fatalf("days = %d, want 2", len(days))
	}
	if days[0].Date != "2026-06-01" || days[1].Date != "2026-06-02" {
		t.Fatalf("dates = %v", days)
	}
	for _, d := range days {
		if d.MaxC != 23 || d.MinC != 0 || d.PrecipMM != 24 {
			t.Fatalf("day = %+v", d)
		}
	}
}

func TestDaysSkyDaytimeBeatsNight(t *testing.T) {
	oslo := mustZone(t, "Europe/Oslo")
	start := time.Date(2026, 6, 1, 0, 0, 0, 0, oslo).UTC()
	now := start
	withThunderAt := func(h int) metno.Sky {
		steps := hourly(start, 24, func(int) float64 { return 10 }, func(i int) metno.Sky {
			if i == h {
				return metno.SkyThunder
			}
			return metno.SkyClear
		})
		return Days(steps, oslo, now)[0].Sky
	}
	if got := withThunderAt(14); got != metno.SkyThunder {
		t.Fatalf("thunder at 14:00 = %s", got)
	}
	if got := withThunderAt(3); got != metno.SkyClear {
		t.Fatalf("thunder at 03:00 only = %s", got)
	}
}

func TestDaysSkyFallsBackToAllSteps(t *testing.T) {
	oslo := mustZone(t, "Europe/Oslo")
	// Six-hourly steps at 02:00 and 05:00..: only night steps (00-07 local) -> 4 needed, use today.
	start := time.Date(2026, 6, 1, 0, 0, 0, 0, oslo).UTC()
	steps := hourly(start, 5, func(int) float64 { return 1 }, func(i int) metno.Sky {
		if i == 2 {
			return metno.SkyRain
		}
		return metno.SkyClear
	})
	got := Days(steps, oslo, start)
	if len(got) != 1 || got[0].Sky != metno.SkyRain {
		t.Fatalf("days = %+v", got)
	}
}

func TestDaysSixHourly(t *testing.T) {
	oslo := mustZone(t, "Europe/Oslo")
	var steps []metno.Step
	for _, h := range []int{0, 6, 12, 18} {
		steps = append(steps, metno.Step{
			At: time.Date(2026, 6, 1, h, 0, 0, 0, oslo).UTC(), TempC: float64(h), Sky: metno.SkyRain, PrecipMM: 2, Hours: 6,
		})
	}
	now := time.Date(2026, 5, 31, 12, 0, 0, 0, oslo)
	days := Days(steps, oslo, now)
	if len(days) != 1 || days[0].PrecipMM != 8 || days[0].MaxC != 18 || days[0].MinC != 0 || days[0].Sky != metno.SkyRain {
		t.Fatalf("days = %+v", days)
	}
}

func TestDaysDropsThinLastDayKeepsToday(t *testing.T) {
	oslo := mustZone(t, "Europe/Oslo")
	start := time.Date(2026, 6, 1, 21, 0, 0, 0, oslo).UTC()
	// 3 steps on day 1 (21,22,23), 24 on day 2, 2 on day 3.
	steps := hourly(start, 3+24+2, func(int) float64 { return 5 }, clear)

	days := Days(steps, oslo, time.Date(2026, 6, 1, 21, 0, 0, 0, oslo))
	if len(days) != 2 || days[0].Date != "2026-06-01" || days[1].Date != "2026-06-02" {
		t.Fatalf("today with 3 steps kept, last with 2 dropped: %+v", days)
	}

	days = Days(steps, oslo, time.Date(2026, 6, 2, 0, 0, 0, 0, oslo))
	if len(days) != 1 || days[0].Date != "2026-06-02" {
		t.Fatalf("days before today and a thin non-today day dropped: %+v", days)
	}
}

func TestDaysTodayCountsPastHours(t *testing.T) {
	oslo := mustZone(t, "Europe/Oslo")
	start := time.Date(2026, 6, 1, 0, 0, 0, 0, oslo).UTC()
	steps := hourly(start, 24, func(i int) float64 { return float64(i) }, clear)
	days := Days(steps, oslo, time.Date(2026, 6, 1, 20, 30, 0, 0, oslo))
	// Hours already gone still count: the day's high is the whole day's.
	if len(days) != 1 || days[0].MinC != 0 || days[0].MaxC != 23 || days[0].PrecipMM != 24 {
		t.Fatalf("days = %+v", days)
	}
}

func TestDaysDST(t *testing.T) {
	oslo := mustZone(t, "Europe/Oslo")
	start := time.Date(2026, 3, 29, 0, 0, 0, 0, oslo).UTC()
	steps := hourly(start, 23, func(int) float64 { return 3 }, clear)
	days := Days(steps, oslo, time.Date(2026, 3, 28, 12, 0, 0, 0, oslo))
	if len(days) != 1 || days[0].Date != "2026-03-29" || days[0].PrecipMM != 23 {
		t.Fatalf("days = %+v", days)
	}
}

func TestDaysSplitByZone(t *testing.T) {
	steps := hourly(time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC), 24, func(int) float64 { return 1 }, clear)
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	ny := Days(steps, mustZone(t, "America/New_York"), now)
	tk := Days(steps, mustZone(t, "Asia/Tokyo"), now)
	// NY: 08:00..07:00 -> 06-01 (16 steps) and 06-02 (8). Tokyo: 21:00..20:00 -> 06-01 (3) and 06-02 (21).
	if len(ny) != 2 || ny[0].Date != "2026-06-01" || ny[0].PrecipMM != 16 || ny[1].PrecipMM != 8 {
		t.Fatalf("ny = %+v", ny)
	}
	if len(tk) != 2 || tk[0].PrecipMM != 3 || tk[1].PrecipMM != 21 {
		t.Fatalf("tokyo = %+v", tk)
	}
}

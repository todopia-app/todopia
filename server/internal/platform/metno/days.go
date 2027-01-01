// The pure day summary the forecast endpoint and the assistants' weather read build from MET's time steps (spec weather §7).
package metno

import (
	"sort"
	"time"
)

// Day is one local day's summary. Values are unrounded; the handler rounds for the wire.
type Day struct {
	Date     string // YYYY-MM-DD in the device zone
	Sky      Sky
	MaxC     float64
	MinC     float64
	PrecipMM float64
}

// minSteps is the fewest steps a day needs to be shown (the horizon's edge is left out).
const minSteps = 4

// Days summarises steps into local days of zone, by date ascending. Today (the local date of now)
// counts all its steps, the past hours included, and is kept with one step; days before today are
// not returned; any other day with fewer than minSteps steps is dropped. A step belongs to the
// day of its At, so a 6 h amount is counted once and never split across midnight.
func Days(steps []Step, zone *time.Location, now time.Time) []Day {
	today := now.In(zone).Format(time.DateOnly)
	byDate := map[string][]Step{}
	for _, s := range steps {
		date := s.At.In(zone).Format(time.DateOnly)
		if date < today {
			continue
		}
		byDate[date] = append(byDate[date], s)
	}
	dates := make([]string, 0, len(byDate))
	for d := range byDate {
		dates = append(dates, d)
	}
	sort.Strings(dates)

	out := make([]Day, 0, len(dates))
	for _, date := range dates {
		ds := byDate[date]
		if date != today && len(ds) < minSteps {
			continue
		}
		out = append(out, summarise(date, ds, zone))
	}
	return out
}

func summarise(date string, steps []Step, zone *time.Location) Day {
	d := Day{Date: date, MaxC: steps[0].TempC, MinC: steps[0].TempC}
	var daytime []Step
	for _, s := range steps {
		d.MaxC = max(d.MaxC, s.TempC)
		d.MinC = min(d.MinC, s.TempC)
		d.PrecipMM += s.PrecipMM
		if h := s.At.In(zone).Hour(); h >= 8 && h < 20 {
			daytime = append(daytime, s)
		}
	}
	if len(daytime) == 0 {
		daytime = steps
	}
	d.Sky = daytime[0].Sky
	for _, s := range daytime[1:] {
		if skyRank(s.Sky) > skyRank(d.Sky) {
			d.Sky = s.Sky
		}
	}
	return d
}

// skyRank orders the buckets by significance: thunder is the highest.
func skyRank(s Sky) int {
	switch s {
	case SkyThunder:
		return 7
	case SkySnow:
		return 6
	case SkyRain:
		return 5
	case SkyDrizzle:
		return 4
	case SkyFog:
		return 3
	case SkyCloudy:
		return 2
	case SkyPartlyCloudy:
		return 1
	}
	return 0
}

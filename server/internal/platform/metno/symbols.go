package metno

import "strings"

// Sky is the provider-neutral weather bucket of the wire contract (spec §5.3).
type Sky string

const (
	SkyClear        Sky = "clear"
	SkyPartlyCloudy Sky = "partly_cloudy"
	SkyCloudy       Sky = "cloudy"
	SkyFog          Sky = "fog"
	SkyDrizzle      Sky = "drizzle"
	SkyRain         Sky = "rain"
	SkySnow         Sky = "snow"
	SkyThunder      Sky = "thunder"
)

// SkyOf maps one of MET's symbol codes (https://api.met.no/weatherapi/weathericon/2.0/documentation)
// to its bucket and reports whether it is a daytime symbol. The _day / _night / _polartwilight
// suffix says which; polar twilight counts as day, and a code without a suffix (the 6-hourly
// ones) is day too. An unknown code is (cloudy, true): a forecast never fails over a new symbol.
func SkyOf(symbol string) (Sky, bool) {
	base, day := symbol, true
	if i := strings.LastIndexByte(symbol, '_'); i >= 0 {
		switch symbol[i+1:] {
		case "day", "polartwilight":
			base = symbol[:i]
		case "night":
			base, day = symbol[:i], false
		}
	}
	switch {
	case strings.Contains(base, "thunder"):
		return SkyThunder, day
	case strings.Contains(base, "sleet"), strings.Contains(base, "snow"):
		return SkySnow, day
	case base == "lightrain":
		return SkyDrizzle, day
	case strings.Contains(base, "rain"):
		return SkyRain, day
	}
	switch base {
	case "clearsky":
		return SkyClear, day
	case "fair", "partlycloudy":
		return SkyPartlyCloudy, day
	case "fog":
		return SkyFog, day
	}
	return SkyCloudy, day
}

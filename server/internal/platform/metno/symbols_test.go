package metno

import "testing"

func TestSkyOf(t *testing.T) {
	for _, c := range []struct {
		symbol string
		sky    Sky
		day    bool
	}{
		{"clearsky_day", SkyClear, true},
		{"clearsky_night", SkyClear, false},
		{"fair_polartwilight", SkyPartlyCloudy, true},
		{"lightrainshowers_day", SkyRain, true},
		{"lightrain", SkyDrizzle, true},
		{"heavysnow", SkySnow, true},
		{"sleet", SkySnow, true},
		{"fog", SkyFog, true},
		{"rainandthunder", SkyThunder, true},
		{"lightsleetshowersandthunder_night", SkyThunder, false},
		{"cloudy", SkyCloudy, true},
		{"partlycloudy_night", SkyPartlyCloudy, false},
		{"heavyrain", SkyRain, true},
		{"nonsense", SkyCloudy, true},
		{"", SkyCloudy, true},
	} {
		sky, day := SkyOf(c.symbol)
		if sky != c.sky || day != c.day {
			t.Errorf("SkyOf(%q) = (%s, %v), want (%s, %v)", c.symbol, sky, day, c.sky, c.day)
		}
	}
}

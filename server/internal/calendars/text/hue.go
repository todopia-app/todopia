package text

import (
	"math"
	"strconv"
	"strings"
)

// Hue is the list hue of a colour ("#rgb" or "#rrggbb", an alpha after it ignored) by its hue angle; greys,
// near-whites, near-blacks and anything unreadable are neutral.
func Hue(hex string) string {
	hex = strings.ToLower(hex)
	if len(hex) == 9 { // "#rrggbbaa", as CalDAV's calendar-color gives it
		hex = hex[:7]
	}
	r, g, b, ok := parseHex(hex)
	if !ok {
		return "neutral"
	}
	hue, sat, light := hsl(r, g, b)
	switch {
	case sat < 0.15 || light > 0.92 || light < 0.08:
		return "neutral"
	case hue < 15 || hue >= 345:
		return "red"
	case hue < 40:
		return "orange"
	case hue < 65:
		return "amber"
	case hue < 170:
		return "green"
	case hue < 255:
		return "blue"
	case hue < 300:
		return "purple"
	default:
		return "pink"
	}
}

func parseHex(hex string) (r, g, b float64, ok bool) {
	if !strings.HasPrefix(hex, "#") {
		return 0, 0, 0, false
	}
	s := hex[1:]
	if len(s) == 3 {
		s = string([]byte{s[0], s[0], s[1], s[1], s[2], s[2]})
	}
	if len(s) != 6 {
		return 0, 0, 0, false
	}
	v, err := strconv.ParseUint(s, 16, 32)
	if err != nil {
		return 0, 0, 0, false
	}
	return float64(v>>16&0xff) / 255, float64(v>>8&0xff) / 255, float64(v&0xff) / 255, true
}

// hsl is the colour's hue (degrees), saturation and lightness (0..1).
func hsl(r, g, b float64) (h, s, l float64) {
	maxc, minc := math.Max(r, math.Max(g, b)), math.Min(r, math.Min(g, b))
	l = (maxc + minc) / 2
	d := maxc - minc
	if d == 0 {
		return 0, 0, l
	}
	s = d / (1 - math.Abs(2*l-1))
	switch maxc {
	case r:
		h = math.Mod((g-b)/d, 6)
	case g:
		h = (b-r)/d + 2
	default:
		h = (r-g)/d + 4
	}
	h *= 60
	if h < 0 {
		h += 360
	}
	return h, s, l
}

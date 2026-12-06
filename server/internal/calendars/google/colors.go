package google

import (
	"math"
	"strconv"
	"strings"
)

// palette maps Google's own colours (the API's 24 calendar and 11 event colours, and the current
// web UI's named colours) to todopia's list hues (spec 2026-11-27 §5.2).
var palette = map[string]string{
	"#ac725e": "orange", "#d06b64": "red", "#f83a22": "red", "#fa573c": "red", "#ff7537": "orange", "#ffad46": "orange",
	"#42d692": "green", "#16a765": "green", "#7bd148": "green", "#b3dc6c": "green", "#fbe983": "amber", "#fad165": "amber",
	"#92e1c0": "green", "#9fe1e7": "blue", "#9fc6e7": "blue", "#4986e7": "blue", "#9a9cff": "purple", "#b99aff": "purple",
	"#c2c2c2": "neutral", "#cabdbf": "neutral", "#cca6ac": "pink", "#f691b2": "pink", "#cd74e6": "purple", "#a47ae2": "purple",
	"#a4bdfc": "blue", "#7ae7bf": "green", "#dbadff": "purple", "#ff887c": "red", "#fbd75b": "amber", "#ffb878": "orange",
	"#46d6db": "blue", "#e1e1e1": "neutral", "#5484ed": "blue", "#51b749": "green", "#dc2127": "red",
	"#d50000": "red", "#e67c73": "pink", "#f4511e": "orange", "#f6bf26": "amber", "#33b679": "green", "#0b8043": "green",
	"#039be5": "blue", "#3f51b5": "blue", "#7986cb": "purple", "#8e24aa": "purple", "#616161": "neutral",
}

// HueOf is the list hue of a provider colour ("#rgb" or "#rrggbb"): Google's own colours by table,
// any other by its hue angle; greys, near-whites, near-blacks and anything unreadable are neutral.
func HueOf(hex string) string {
	hex = strings.ToLower(hex)
	if h, ok := palette[hex]; ok {
		return h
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

package weekly

// hueHex is each list hue's colour in the report: the web's light-theme `--pop-<hue>-ink`
// (web/src/lib/ui/tokens.css, the colour of a list's dot), converted from oklch to sRGB hex,
// since mail clients know no oklch. Mid-dark inks read on white and stay apart when a client
// inverts the mail for dark mode. The keys are web/src/lib/model/list.ts's HUES
// (TestHueHexCoversHues reads that line).
var hueHex = map[string]string{
	"blue":    "#0059b0", // oklch(0.46 0.17 248)
	"green":   "#005820", // oklch(0.4 0.12 150)
	"red":     "#a51e24", // oklch(0.47 0.17 25)
	"orange":  "#a44100", // oklch(0.5 0.16 55)
	"purple":  "#5e3ba3", // oklch(0.45 0.16 295)
	"pink":    "#902880", // oklch(0.47 0.17 335)
	"amber":   "#7c4c00", // oklch(0.46 0.115 75)
	"neutral": "#585550", // oklch(0.45 0.008 75)
}

// The report's own colours, from the same light theme: the text (--foreground), the
// secondary text (--muted-foreground), lines and empty days (--border), the button
// (--primary) and its label (--primary-foreground). Never pure black or white text,
// so a client's dark-mode inversion keeps the contrast.
const (
	inkText   = "#32302d"
	inkMuted  = "#696660"
	inkLine   = "#dfdcd5"
	inkButton = "#1f1e1c"
	inkOnBtn  = "#fbfaf8"
)

// hexOf is a list colour's hex; an unknown or empty colour is neutral (as list.ts's hueOf).
func hexOf(color string) string {
	if h, ok := hueHex[color]; ok {
		return h
	}
	return hueHex["neutral"]
}

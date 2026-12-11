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

// hueTint is each list hue's light tint, a done task's pill in the report's calendar: the web's
// light-theme `--pop-<hue>-surface` (the same tokens.css, a task card's fill), converted the same
// way (an sRGB channel past its gamut clipped). The pill's title and its left edge are the hue's ink.
var hueTint = map[string]string{
	"blue":    "#c9ecff", // oklch(0.93 0.06 248)
	"green":   "#ccf4d3", // oklch(0.93 0.06 150)
	"red":     "#ffdcd7", // oklch(0.94 0.06 25)
	"orange":  "#ffe1c6", // oklch(0.94 0.06 55)
	"purple":  "#eae1ff", // oklch(0.93 0.06 295)
	"pink":    "#ffddfb", // oklch(0.94 0.06 335)
	"amber":   "#fceabe", // oklch(0.94 0.06 88)
	"neutral": "#f0eeeb", // oklch(0.95 0.004 75)
}

// The report's own colours, from the same light theme: the text (--foreground), the
// secondary text (--muted-foreground), the button and the headings (--primary) and the
// button's label (--primary-foreground). Never pure black or white text, so a client's
// dark-mode inversion keeps the contrast.
const (
	inkText   = "#32302d"
	inkMuted  = "#696660"
	inkButton = "#1f1e1c"
	inkOnBtn  = "#fbfaf8"
)

// The calendar mail's own colours (the owner's approved design B, 2026-12-11; the web has no
// such token): the page behind the card, the card, the small labels and the footer, an empty
// day's "rest", the busiest day's column and the week's rise (a fall is the orange ink).
const (
	inkPage  = "#f4f3f0"
	inkCard  = "#ffffff"
	inkFaint = "#8a877f"
	inkRest  = "#b3afa6"
	inkBusy  = "#fff7e6"
	inkUp    = "#1f8a4c"
)

// inkBtnEdge is the button's 2 px border: a mid-grey that keeps the button's shape when a
// client's dark mode darkens the page around the near-black fill (Gmail's Android app leaves
// a dark fill dark), and stays mid-grey when a client inverts the fill to light instead.
const inkBtnEdge = "#8a877f"

// hexOf is a list colour's hex; an unknown or empty colour is neutral (as list.ts's hueOf).
func hexOf(color string) string { return hueOf(hueHex, color) }

// tintOf is a list colour's tint, neutral for an unknown or empty colour as hexOf.
func tintOf(color string) string { return hueOf(hueTint, color) }

func hueOf(m map[string]string, color string) string {
	if h, ok := m[color]; ok {
		return h
	}
	return m["neutral"]
}

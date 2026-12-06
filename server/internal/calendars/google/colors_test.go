package google

import "testing"

func TestHueOfGooglePalette(t *testing.T) {
	for hex, want := range map[string]string{
		// calendar colours (the API's classic palette)
		"#ac725e": "orange", "#d06b64": "red", "#f83a22": "red", "#fa573c": "red", "#ff7537": "orange", "#ffad46": "orange",
		"#42d692": "green", "#16a765": "green", "#7bd148": "green", "#b3dc6c": "green", "#fbe983": "amber", "#fad165": "amber",
		"#92e1c0": "green", "#9fe1e7": "blue", "#9fc6e7": "blue", "#4986e7": "blue", "#9a9cff": "purple", "#b99aff": "purple",
		"#c2c2c2": "neutral", "#cabdbf": "neutral", "#cca6ac": "pink", "#f691b2": "pink", "#cd74e6": "purple", "#a47ae2": "purple",
		// event colours
		"#a4bdfc": "blue", "#7ae7bf": "green", "#dbadff": "purple", "#ff887c": "red", "#fbd75b": "amber", "#ffb878": "orange",
		"#46d6db": "blue", "#e1e1e1": "neutral", "#5484ed": "blue", "#51b749": "green", "#dc2127": "red",
		// the current UI's named colours
		"#d50000": "red", "#e67c73": "pink", "#f4511e": "orange", "#f6bf26": "amber", "#33b679": "green", "#0b8043": "green",
		"#039be5": "blue", "#3f51b5": "blue", "#7986cb": "purple", "#8e24aa": "purple", "#616161": "neutral",
	} {
		if got := HueOf(hex); got != want {
			t.Errorf("HueOf(%s) = %s, want %s", hex, got, want)
		}
	}
}

func TestHueOfCustom(t *testing.T) {
	for hex, want := range map[string]string{
		"#ff0000": "red", "#FF0000": "red", "#00ff00": "green", "#0000ff": "blue", "#ffff00": "amber",
		"#ff8000": "orange", "#8000ff": "purple", "#ff00c0": "pink", "#00ffff": "blue",
		"#999999": "neutral", "#fafafa": "neutral", "#050505": "neutral", "#f0f": "pink",
		"": "neutral", "red": "neutral", "#12345": "neutral", "#gggggg": "neutral",
	} {
		if got := HueOf(hex); got != want {
			t.Errorf("HueOf(%q) = %s, want %s", hex, got, want)
		}
	}
}

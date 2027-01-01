package tools

import (
	"os"
	"regexp"
	"slices"
	"testing"
)

// The lists the tools repeat are the web's: a theme, a language or a picture added there is offered by the tools too.
func TestTheToolsWordsAreTheWebs(t *testing.T) {
	web := func(path, pattern string) []string {
		b, err := os.ReadFile("../../../../web/src/lib/" + path)
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, m := range regexp.MustCompile(pattern).FindAllStringSubmatch(string(b), -1) {
			out = append(out, m[1])
		}
		slices.Sort(out)
		return out
	}
	of := func(kind string) []string {
		var out []string
		for _, x := range themes {
			if x.Kind == kind && x.ID != kind { // the two defaults are named by constants there
				out = append(out, x.ID)
			}
		}
		slices.Sort(out)
		return out
	}
	for name, c := range map[string]struct{ got, want []string }{
		"light themes":       {of("light"), web("ui/themes/catalog.ts", `id: "([a-z]+)", title: [^,]+, scheme: "light"`)},
		"dark themes":        {of("dark"), web("ui/themes/catalog.ts", `id: "([a-z]+)", title: [^,]+, scheme: "dark"`)},
		"languages":          {slices.Sorted(slices.Values(languages)), web("core/i18n/languages.ts", `\{ code: "([a-z]+)"`)},
		"countdown pictures": {slices.Sorted(slices.Values(tripPictures)), web("life/domain/trip-places.ts", `(?m)^  ([a-z]+): \{$`)},
	} {
		if !slices.Equal(c.got, c.want) {
			t.Errorf("%s: %v, the web has %v", name, c.got, c.want)
		}
	}
}

func TestPhotoID(t *testing.T) {
	for in, want := range map[string]string{"Dwu85P9SOIk": "Dwu85P9SOIk", " https://unsplash.com/photos/a-lake-Dwu85P9SOIk ": "Dwu85P9SOIk",
		"https://unsplash.com/photos/Dwu-5P_SOIk/?utm=1": "Dwu-5P_SOIk", "https://evil.example/photos/a-lake-Dwu85P9SOIk": "", "https://unsplash.com/@ana": ""} {
		if got, err := photoID(in); got != want || (err == nil) != (want != "") {
			t.Errorf("photoID(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
}

func TestWithoutFile(t *testing.T) {
	const a, b = "0193f5a2-7c1d-4b3e-9f00-1a2b3c4d5e6f", "0193f5a2-7c1d-4b3e-9f00-1a2b3c4d5e60"
	text := "Pack.\n\n![a \\[1\\].png](att:" + a + "?w=50)\n\nSee [b](att:" + b + ") first."
	if got, ok := withoutFile(text, a); !ok || got != "Pack.\n\nSee [b](att:"+b+") first." {
		t.Errorf("without a: %q, %v", got, ok)
	}
	if got, ok := withoutFile(text, b); !ok || got != "Pack.\n\n![a \\[1\\].png](att:"+a+"?w=50)\n\nSee  first." {
		t.Errorf("without b: %q, %v", got, ok)
	}
	if got, ok := withoutFile(text, "0193f5a2-7c1d-4b3e-9f00-000000000000"); ok || got != text {
		t.Errorf("without a stranger: %q, %v", got, ok)
	}
}

package cover

import (
	"strings"
	"testing"

	"todopia/server/internal/planner"
)

// unsplash is a valid Unsplash cover (spec task cover A23).
func unsplash() *Cover {
	return &Cover{
		Source: Unsplash,
		Ref:    "https://images.unsplash.com/photo-1417325384643-aac51acc9e5d?ixid=M3wxMjA3fDB8MXxzZWFyY2h8MXx8&ixlib=rb-4.0.3",
		Color:  "#c98a5a", FocusX: 50, FocusY: 50,
		PhotoID: "Dwu85P9SOIk", AuthorName: "Ana María Ölz", AuthorUsername: "ana_m-1",
	}
}

func TestValidate(t *testing.T) {
	for _, tt := range []struct {
		name string
		mod  func(c *Cover)
		ok   bool
	}{
		{"valid", func(*Cover) {}, true},
		{"uppercase colour", func(c *Cover) { c.Color = "#C98A5A" }, true},
		{"focus 0 and 100", func(c *Cover) { c.FocusX, c.FocusY = 0, 100 }, true},
		{"empty author name", func(c *Cover) { c.AuthorName = "" }, true},
		{"author name 128 runes", func(c *Cover) { c.AuthorName = strings.Repeat("😀", 128) }, true},
		{"ref 512 bytes", func(c *Cover) {
			c.Ref = "https://images.unsplash.com/photo-1?ixid=" + strings.Repeat("a", 512-len("https://images.unsplash.com/photo-1?ixid="))
		}, true},
		{"ids 64", func(c *Cover) { c.PhotoID, c.AuthorUsername = strings.Repeat("a", 64), strings.Repeat("Z", 64) }, true},

		{"source unspecified", func(c *Cover) { c.Source = 0 }, false},
		{"source upload waits for M5d", func(c *Cover) { c.Source = Upload }, false},
		{"source unknown", func(c *Cover) { c.Source = 4 }, false},
		{"source none with a photo", func(c *Cover) { c.Source = None }, false},
		{"ref empty", func(c *Cover) { c.Ref = "" }, false},
		{"ref http", func(c *Cover) { c.Ref = "http://images.unsplash.com/photo-1" }, false},
		{"ref other host", func(c *Cover) { c.Ref = "https://evil.example/photo-1" }, false},
		{"ref subdomain look-alike", func(c *Cover) { c.Ref = "https://images.unsplash.com.evil.example/photo-1" }, false},
		{"ref plus.unsplash.com", func(c *Cover) { c.Ref = "https://plus.unsplash.com/photo-1" }, false},
		{"ref with a port", func(c *Cover) { c.Ref = "https://images.unsplash.com:8443/photo-1" }, false},
		{"ref upper-case host", func(c *Cover) { c.Ref = "https://IMAGES.unsplash.com/photo-1" }, false},
		{"ref with userinfo", func(c *Cover) { c.Ref = "https://user:pw@images.unsplash.com/photo-1" }, false},
		{"ref with user only", func(c *Cover) { c.Ref = "https://user@images.unsplash.com/photo-1" }, false},
		{"ref with a fragment", func(c *Cover) { c.Ref = "https://images.unsplash.com/photo-1#x" }, false},
		{"ref with an empty fragment", func(c *Cover) { c.Ref = "https://images.unsplash.com/photo-1#" }, false},
		{"ref without a path", func(c *Cover) { c.Ref = "https://images.unsplash.com/" }, false},
		{"ref relative", func(c *Cover) { c.Ref = "//images.unsplash.com/photo-1" }, false},
		{"ref 513 bytes", func(c *Cover) {
			c.Ref = "https://images.unsplash.com/photo-1?ixid=" + strings.Repeat("a", 513-len("https://images.unsplash.com/photo-1?ixid="))
		}, false},
		{"ref with a quote", func(c *Cover) { c.Ref = `https://images.unsplash.com/photo-1?x="` }, false},
		{"ref with a parenthesis", func(c *Cover) { c.Ref = "https://images.unsplash.com/photo-1?x=)" }, false},
		{"ref with a backslash", func(c *Cover) { c.Ref = `https://images.unsplash.com/photo-1\x` }, false},
		{"ref with a space", func(c *Cover) { c.Ref = "https://images.unsplash.com/photo 1" }, false},
		{"ref with a control character", func(c *Cover) { c.Ref = "https://images.unsplash.com/photo-1\n" }, false},
		{"ref with a NUL", func(c *Cover) { c.Ref = "https://images.unsplash.com/photo-1\x00" }, false},
		{"photo id empty", func(c *Cover) { c.PhotoID = "" }, false},
		{"photo id 65", func(c *Cover) { c.PhotoID = strings.Repeat("a", 65) }, false},
		{"photo id with a dot", func(c *Cover) { c.PhotoID = "a.b" }, false},
		{"photo id with a slash", func(c *Cover) { c.PhotoID = "../a" }, false},
		{"username empty", func(c *Cover) { c.AuthorUsername = "" }, false},
		{"username 65", func(c *Cover) { c.AuthorUsername = strings.Repeat("a", 65) }, false},
		{"username with an @", func(c *Cover) { c.AuthorUsername = "@ana" }, false},
		{"username non-ASCII", func(c *Cover) { c.AuthorUsername = "anä" }, false},
		{"author name 129 runes", func(c *Cover) { c.AuthorName = strings.Repeat("a", 129) }, false},
		{"author name with a NUL", func(c *Cover) { c.AuthorName = "a\x00" }, false},
		{"author name with a control character", func(c *Cover) { c.AuthorName = "a\u0007" }, false},
		{"author name invalid UTF-8", func(c *Cover) { c.AuthorName = "a\xff" }, false},
		{"colour empty", func(c *Cover) { c.Color = "" }, false},
		{"colour short", func(c *Cover) { c.Color = "#abc" }, false},
		{"colour without hash", func(c *Cover) { c.Color = "c98a5a" }, false},
		{"colour not hex", func(c *Cover) { c.Color = "#c98a5g" }, false},
		{"colour with alpha", func(c *Cover) { c.Color = "#c98a5a80" }, false},
		{"colour name", func(c *Cover) { c.Color = "red" }, false},
		{"focus x 101", func(c *Cover) { c.FocusX = 101 }, false},
		{"focus y 255", func(c *Cover) { c.FocusY = 255 }, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			c := unsplash()
			tt.mod(c)
			if got := Validate(c, true); (got == nil) != tt.ok {
				t.Fatalf("Validate: ok = %v, got %v", tt.ok, got)
			} else if !tt.ok && got.Code != planner.CodeInvalid {
				t.Fatalf("want INVALID, got %v", got)
			}
		})
	}
}

func TestValidateNone(t *testing.T) {
	if got := Validate(&Cover{Source: None}, true); got != nil {
		t.Fatalf("none on a task: %v", got)
	}
	if got := Validate(nil, false); got != nil {
		t.Fatalf("nil: %v", got)
	}
	for name, c := range map[string]struct {
		c     Cover
		allow bool
	}{
		"not allowed":    {Cover{Source: None}, false},
		"with a colour":  {Cover{Source: None, Color: "#112233"}, true},
		"with a focus":   {Cover{Source: None, FocusX: 50}, true},
		"with a ref":     {Cover{Source: None, Ref: "x"}, true},
		"with an author": {Cover{Source: None, AuthorName: "x"}, true},
	} {
		if got := Validate(&c.c, c.allow); got == nil || got.Code != planner.CodeInvalid {
			t.Errorf("%s: want INVALID, got %v", name, got)
		}
	}
}

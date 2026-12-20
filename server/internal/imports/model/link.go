package model

import (
	"net/url"
	"strings"
)

var (
	linkText = strings.NewReplacer(`\`, `\\`, "[", `\[`, "]", `\]`, "\n", " ")
	linkURL  = strings.NewReplacer("(", "%28", ")", "%29", " ", "%20")
)

// Link is a markdown link for a description, or the text alone when raw is no web address.
func Link(text, raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") {
		return text
	}
	return "[" + linkText.Replace(text) + "](" + linkURL.Replace(raw) + ")"
}

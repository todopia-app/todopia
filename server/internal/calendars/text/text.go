// Package text is what every calendar reader does to a provider's words, links and colours so they fit a
// synced row (planner/calendar's bounds): clipped titles, plain-text descriptions, https links only, a
// meeting's link, a colour as a list hue. Pure.
package text

import (
	"html"
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"

	"todopia/server/internal/planner/calendar"
)

const (
	maxTitleRunes    = 500
	maxLocationRunes = 1000
	maxURLRunes      = 2048
	noTitle          = "(No title)"
	// maxRaw is how much of a description is read before it becomes plain text.
	maxRaw = 64 << 10
)

// Name is a calendar's name within its bounds.
func Name(s string) string { return Clip(strings.TrimSpace(s), maxTitleRunes) }

// Title is an event's title within its bounds; an empty one reads "(No title)".
func Title(s string) string {
	if t := Clip(strings.TrimSpace(s), maxTitleRunes); t != "" {
		return t
	}
	return noTitle
}

// Location is an event's place within its bounds.
func Location(s string) string { return Clip(strings.TrimSpace(s), maxLocationRunes) }

// meetingHost reports whether a link to host in an event's words is its meeting link.
func meetingHost(host string) bool {
	switch {
	case host == "meet.google.com", host == "teams.microsoft.com", host == "teams.live.com":
		return true
	case host == "zoom.us", strings.HasSuffix(host, ".zoom.us"), strings.HasSuffix(host, ".webex.com"):
		return true
	}
	return false
}

var httpsInText = regexp.MustCompile(`https://[^\s,;)"'<>]+`)

// MeetingLink is the first https link to a known meeting host (Meet, Teams, Zoom, Webex) in the texts, in their
// order; "" without one.
func MeetingLink(texts ...string) string {
	for _, t := range texts {
		for _, m := range httpsInText.FindAllString(t, -1) {
			if u, err := url.Parse(m); err == nil && meetingHost(strings.ToLower(u.Hostname())) {
				return HTTPS(m)
			}
		}
	}
	return ""
}

// HTTPS keeps an https URL of at most maxURLRunes, else "".
func HTTPS(s string) string {
	// A NUL would fail the jsonb and text columns and poison the calendar for good.
	s = strings.TrimSpace(strings.ReplaceAll(s, "\x00", ""))
	if !strings.HasPrefix(s, "https://") || !utf8.ValidString(s) || utf8.RuneCountInString(s) > maxURLRunes {
		return ""
	}
	return s
}

// Clip makes s valid UTF-8 without NULs and cuts it to max runes.
func Clip(s string, max int) string {
	s = strings.ReplaceAll(strings.ToValidUTF8(s, "�"), "\x00", "")
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	r := []rune(s)
	return string(r[:max])
}

var blankLines = regexp.MustCompile(`\n{3,}`)

// PlainText turns an HTML description into plain text (spec §5.4): line breaks for <br>,
// paragraphs and list items; a link as "text (url)" (or the url alone when they are the same) for
// http(s) only; scripts and styles dropped; entities decoded; at most three line breaks in a row
// become two; trimmed; cut to calendar.MaxDescriptionBytes on a rune.
func PlainText(s string) string {
	s = strings.ReplaceAll(strings.ToValidUTF8(s, "�"), "\x00", "")
	var out strings.Builder
	var hrefs []string // the open <a>s' links ("" when not http(s))
	var starts []int   // where each open <a>'s text starts in out
	text := func(t string) { out.WriteString(html.UnescapeString(t)) }
	for len(s) > 0 {
		i := strings.IndexByte(s, '<')
		if i < 0 || strings.IndexByte(s[i:], '>') < 0 { // no tag is left to close: one look, not one for every '<'
			text(s)
			break
		}
		text(s[:i])
		s = s[i:]
		name, attrs, closing, n := readTag(s)
		if n == 0 { // a literal '<'
			out.WriteByte('<')
			s = s[1:]
			continue
		}
		s = s[n:]
		switch name {
		case "br":
			out.WriteByte('\n')
		case "p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6":
			if closing {
				out.WriteByte('\n')
			}
		case "script", "style":
			if !closing {
				end := closingTag(s, name)
				if end < 0 {
					s = ""
				} else {
					s = s[end:]
				}
			}
		case "a":
			if !closing {
				hrefs = append(hrefs, linkOf(attrs))
				starts = append(starts, out.Len())
			} else if len(hrefs) > 0 {
				href, start := hrefs[len(hrefs)-1], starts[len(starts)-1]
				hrefs, starts = hrefs[:len(hrefs)-1], starts[:len(starts)-1]
				label := strings.TrimSpace(out.String()[start:])
				switch {
				case href == "" || label == href:
				case label == "":
					out.WriteString(href)
				default:
					out.WriteString(" (" + href + ")")
				}
			}
		}
	}
	return tidy(out.String())
}

// Description is an event's description that may be plain text or HTML (calendar files carry both) as plain
// text within its bounds.
func Description(s string) string {
	s = cut(s, maxRaw)
	low := strings.ToLower(s)
	if strings.Contains(low, "</") || strings.Contains(low, "<br") {
		return PlainText(s)
	}
	return tidy(strings.ReplaceAll(strings.ToValidUTF8(s, "\uFFFD"), "\x00", ""))
}

// tidy keeps at most one empty line in a row, trims, and cuts to calendar.MaxDescriptionBytes on a rune.
func tidy(s string) string {
	t := strings.ReplaceAll(s, "\r\n", "\n")
	t = strings.TrimSpace(blankLines.ReplaceAllString(t, "\n\n"))
	return cut(t, calendar.MaxDescriptionBytes)
}

// cut is at most n bytes of s, ending on a rune.
func cut(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}

// readTag reads a tag at the start of s ("<name ...>" or "</name>"): its lower-case name, its
// attribute text, whether it closes, and its length; n == 0 when s does not start a tag.
func readTag(s string) (name, attrs string, closing bool, n int) {
	i := 1
	if i < len(s) && s[i] == '/' {
		closing = true
		i++
	}
	j := i
	for j < len(s) && (s[j] >= 'a' && s[j] <= 'z' || s[j] >= 'A' && s[j] <= 'Z' || j > i && s[j] >= '0' && s[j] <= '9') {
		j++
	}
	if j == i {
		return "", "", false, 0
	}
	end := strings.IndexByte(s[j:], '>')
	if end < 0 {
		return "", "", false, 0
	}
	return strings.ToLower(s[i:j]), s[j : j+end], closing, j + end + 1
}

var hrefAttr = regexp.MustCompile(`(?i)\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`)

// linkOf is an <a>'s http(s) link, entities decoded; "" for any other scheme.
func linkOf(attrs string) string {
	m := hrefAttr.FindStringSubmatch(attrs)
	if m == nil {
		return ""
	}
	href := strings.TrimSpace(html.UnescapeString(m[1] + m[2] + m[3]))
	lower := strings.ToLower(href)
	if !strings.HasPrefix(lower, "https://") && !strings.HasPrefix(lower, "http://") {
		return ""
	}
	return href
}

// closingTag is where "</name" starts in s, in any ASCII case, or -1. It compares bytes of the original string: a
// lower-cased copy has other byte offsets for runes whose case changes their length (Ⱥ, the Kelvin sign), which
// sliced the original out of bounds or mid-rune.
func closingTag(s, name string) int {
	pat := "</" + name
	for i := strings.IndexByte(s, '<'); i >= 0 && i+len(pat) <= len(s); {
		if asciiEqualFold(s[i:i+len(pat)], pat) {
			return i
		}
		next := strings.IndexByte(s[i+1:], '<')
		if next < 0 {
			return -1
		}
		i += 1 + next
	}
	return -1
}

// asciiEqualFold compares a with lower (of one length, already lower case), folding a's ASCII letters only.
func asciiEqualFold(a, lower string) bool {
	for i := 0; i < len(a); i++ {
		x := a[i]
		if 'A' <= x && x <= 'Z' {
			x += 'a' - 'A'
		}
		if x != lower[i] {
			return false
		}
	}
	return true
}

// Package attribution is the touch a visit arrived with (its UTM tags, or an external referrer's
// host) and the channel derived from it (funnel analytics spec §5.1). The touch travels only in
// URLs and is stored on the account when the account is created.
package attribution

import (
	"net/url"
	"strings"
	"unicode"
)

// Direct is the channel of a touch with neither a UTM source nor an external referrer.
const Direct = "direct"

const (
	maxField   = 128
	maxChannel = 64
)

// Touch is a visit's attribution: the five UTM tags and ref, the host of an external referrer.
type Touch struct {
	Source   string `json:"utm_source,omitempty"`
	Medium   string `json:"utm_medium,omitempty"`
	Campaign string `json:"utm_campaign,omitempty"`
	Content  string `json:"utm_content,omitempty"`
	Term     string `json:"utm_term,omitempty"`
	Ref      string `json:"ref,omitempty"`
}

// FromValues reads a touch from query parameters (utm_source … utm_term, ref). Call Clean on it.
func FromValues(v url.Values) Touch {
	return Touch{
		Source:   v.Get("utm_source"),
		Medium:   v.Get("utm_medium"),
		Campaign: v.Get("utm_campaign"),
		Content:  v.Get("utm_content"),
		Term:     v.Get("utm_term"),
		Ref:      v.Get("ref"),
	}
}

// Clean trims every field, drops control characters and cuts each to 128 bytes on a rune boundary.
// Ref becomes a bare lowercase host without "www." (empty when it is not a host, or when it is
// ownHost, the site itself).
func (t Touch) Clean(ownHost string) Touch {
	c := Touch{
		Source:   field(t.Source),
		Medium:   field(t.Medium),
		Campaign: field(t.Campaign),
		Content:  field(t.Content),
		Term:     field(t.Term),
		Ref:      host(t.Ref),
	}
	own := strings.TrimPrefix(strings.ToLower(ownHost), "www.")
	if c.Ref != "" && c.Ref == own {
		c.Ref = ""
	}
	return c
}

// Empty reports whether the touch carries nothing.
func (t Touch) Empty() bool { return t == Touch{} }

// Channel is the touch's channel: the UTM source as a slug, else the referrer's host, else Direct.
// Call it on a cleaned touch.
func (t Touch) Channel() string {
	if s := slug(t.Source); s != "" {
		return s
	}
	if t.Ref != "" {
		return t.Ref
	}
	return Direct
}

// Query is the touch's non-empty UTM tags as query parameters (ref is not a UTM tag and is left out).
func (t Touch) Query() url.Values {
	v := url.Values{}
	for _, kv := range [...][2]string{
		{"utm_source", t.Source}, {"utm_medium", t.Medium}, {"utm_campaign", t.Campaign},
		{"utm_content", t.Content}, {"utm_term", t.Term},
	} {
		if kv[1] != "" {
			v.Set(kv[0], kv[1])
		}
	}
	return v
}

func field(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, strings.TrimSpace(s))
	return cut(strings.TrimSpace(s), maxField)
}

// cut shortens s to at most n bytes without splitting a rune.
func cut(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !isRuneStart(s[n]) {
		n--
	}
	return s[:n]
}

func isRuneStart(b byte) bool { return b&0xC0 != 0x80 }

// slug lowercases s and turns every character outside [a-z0-9._-] into '-', at most 64 bytes.
func slug(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if b.Len() >= maxChannel {
			break
		}
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '.', r == '_', r == '-':
			b.WriteRune(r)
		default:
			b.WriteByte('-')
		}
	}
	return strings.Trim(b.String(), "-")
}

// host is s as a bare lowercase DNS host without "www.", or "" when s is not one. A full URL is
// reduced to its host.
func host(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	if strings.Contains(s, "://") {
		u, err := url.Parse(s)
		if err != nil {
			return ""
		}
		s = u.Hostname()
	}
	s = strings.TrimSuffix(strings.TrimPrefix(s, "www."), ".")
	if s == "" || len(s) > 253 || !strings.Contains(s, ".") {
		return ""
	}
	for _, label := range strings.Split(s, ".") {
		if label == "" || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return ""
		}
		for _, r := range label {
			if (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' {
				return ""
			}
		}
	}
	return s
}

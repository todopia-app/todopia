package ical

import (
	"bytes"
	"strconv"
	"strings"
	"time"
)

// line is a content line: its name and its parameters' names in upper case; the zero line is an absent one.
type line struct {
	name, value string
	params      map[string]string
}

// component is a BEGIN…END block with its own lines and the blocks inside it.
type component struct {
	name     string
	lines    []line
	children []*component
}

// get is the component's first line of that name, the zero line without one.
func (c *component) get(name string) line {
	for _, l := range c.lines {
		if l.name == name {
			return l
		}
	}
	return line{}
}

// maxDepth bounds nesting (a VALARM in a VEVENT is 3): deeper blocks join the deepest one.
const maxDepth = 16

// components reads the file's tree; the root stands for every VCALENDAR in it. Unfolds lines (RFC 5545 §3.1) and
// skips what is no content line.
func components(data []byte) *component {
	root := &component{}
	stack := []*component{root}
	take := func(raw string) {
		l, ok := parseLine(raw)
		if !ok {
			return
		}
		top := stack[len(stack)-1]
		switch l.name {
		case "BEGIN":
			name := strings.ToUpper(strings.TrimSpace(l.value))
			if name == "VCALENDAR" || len(stack) == maxDepth {
				return
			}
			c := &component{name: name}
			top.children = append(top.children, c)
			stack = append(stack, c)
		case "END":
			name := strings.ToUpper(strings.TrimSpace(l.value))
			for i := len(stack) - 1; i > 0; i-- {
				if stack[i].name == name {
					stack = stack[:i]
					break
				}
			}
		default:
			top.lines = append(top.lines, l)
		}
	}
	var cur strings.Builder
	for len(data) > 0 {
		raw, rest, _ := bytes.Cut(data, []byte("\n"))
		data = rest
		raw = bytes.TrimSuffix(raw, []byte("\r"))
		if len(raw) > 0 && (raw[0] == ' ' || raw[0] == '\t') {
			cur.Write(raw[1:])
			continue
		}
		take(cur.String())
		cur.Reset()
		cur.Write(raw)
	}
	take(cur.String())
	return root
}

// parseLine reads NAME;PARAM=value;PARAM="quoted: value":the value.
func parseLine(s string) (line, bool) {
	quoted := false
	colon := -1
	for i := range len(s) {
		if s[i] == '"' {
			quoted = !quoted
		} else if s[i] == ':' && !quoted {
			colon = i
			break
		}
	}
	if colon <= 0 {
		return line{}, false
	}
	l := line{value: s[colon+1:], params: map[string]string{}}
	for i, p := range splitUnquoted(s[:colon]) {
		if i == 0 {
			l.name = strings.ToUpper(strings.TrimSpace(p))
			continue
		}
		k, v, _ := strings.Cut(p, "=")
		l.params[strings.ToUpper(strings.TrimSpace(k))] = strings.Trim(strings.TrimSpace(v), `"`)
	}
	return l, l.name != ""
}

func splitUnquoted(s string) []string {
	var out []string
	quoted, from := false, 0
	for i := range len(s) {
		switch {
		case s[i] == '"':
			quoted = !quoted
		case s[i] == ';' && !quoted:
			out = append(out, s[from:i])
			from = i + 1
		}
	}
	return append(out, s[from:])
}

// unescape is a TEXT value as it reads (RFC 5545 §3.3.11).
func unescape(s string) string {
	if !strings.Contains(s, `\`) {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] != '\\' || i+1 == len(s) {
			b.WriteByte(s[i])
			continue
		}
		i++
		switch s[i] {
		case 'n', 'N':
			b.WriteByte('\n')
		default:
			b.WriteByte(s[i])
		}
	}
	return b.String()
}

func hasPrefixFold(data []byte, prefix string) bool {
	return len(data) >= len(prefix) && strings.EqualFold(string(data[:len(prefix)]), prefix)
}

// maxDuration is the longest DURATION read: an event is cut far below it anyway.
const maxDuration = 10 * 366 * 24 * time.Hour

// duration reads a DURATION ("PT1H30M", "P1D", "P2W"); a negative or unreadable one is none.
func duration(s string) (time.Duration, bool) {
	s = strings.ToUpper(strings.TrimSpace(s))
	s = strings.TrimPrefix(s, "+")
	if len(s) < 3 || s[0] != 'P' {
		return 0, false
	}
	var d time.Duration
	num, inTime := "", false
	for _, r := range s[1:] {
		unit := time.Duration(0)
		switch {
		case r >= '0' && r <= '9':
			num += string(r)
			continue
		case r == 'T' && num == "" && !inTime:
			inTime = true
			continue
		case r == 'W' && !inTime:
			unit = 7 * 24 * time.Hour
		case r == 'D' && !inTime:
			unit = 24 * time.Hour
		case r == 'H' && inTime:
			unit = time.Hour
		case r == 'M' && inTime:
			unit = time.Minute
		case r == 'S' && inTime:
			unit = time.Second
		}
		n, err := strconv.Atoi(num)
		if unit == 0 || err != nil || n > int(maxDuration/time.Second) {
			return 0, false
		}
		if n > int(maxDuration/unit) {
			return 0, false
		}
		d, num = d+time.Duration(n)*unit, ""
	}
	if num != "" || d > maxDuration {
		return 0, false
	}
	return d, true
}

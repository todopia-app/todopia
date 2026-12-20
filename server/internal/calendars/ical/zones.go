package ical

import (
	"slices"
	"strconv"
	"strings"
	"time"

	"todopia/server/internal/planner"
)

const utcForm = "20060102T150405Z"

// stamp is a DATE or DATE-TIME value.
type stamp struct {
	// date: a DATE, no time of day.
	date bool
	// wall is the value as written (its clock in UTC), at the instant it means, zone the IANA zone it was written in.
	wall, at time.Time
	zone     string
}

// day is the stamp's own day, as a UTC midnight.
func (s stamp) day() time.Time {
	return time.Date(s.wall.Year(), s.wall.Month(), s.wall.Day(), 0, 0, 0, 0, time.UTC)
}

func (s stamp) midnight() bool { return s.wall.Equal(s.day()) }

// dayOf is the day an all-day series means by s: a date or a wall time as written, an instant on the clock of the place
// the calendar lives in (a Berlin series ends at 23:00Z the evening before).
func (z *zones) dayOf(s stamp) time.Time {
	if s.date || s.zone != "UTC" {
		return s.wall
	}
	return s.at.In(location(z.def))
}

// zones names a file's time zones as IANA does.
type zones struct {
	// own are the file's VTIMEZONEs by their TZID.
	own map[string]*component
	// seen keeps the resolved names; def is the zone of a time without one.
	seen map[string]string
	def  string
}

func newZones(root *component) *zones {
	z := &zones{own: map[string]*component{}, seen: map[string]string{}, def: "UTC"}
	for _, c := range root.children {
		if c.name == "VTIMEZONE" {
			z.own[strings.TrimSpace(c.get("TZID").value)] = c
		}
	}
	return z
}

// stamp reads a date or time line; false when it is absent or unreadable.
func (z *zones) stamp(l line) (stamp, bool) {
	v := strings.TrimSpace(l.value)
	if t, err := time.Parse("20060102", v); err == nil {
		if !sane(t) {
			return stamp{}, false
		}
		return stamp{date: true, wall: t, at: t, zone: z.def}, true
	}
	utc := strings.HasSuffix(v, "Z")
	t, err := time.Parse("20060102T150405", strings.TrimSuffix(v, "Z"))
	if err != nil || !sane(t) {
		return stamp{}, false
	}
	if utc {
		return stamp{wall: t, at: t, zone: "UTC"}, true
	}
	zone := z.resolve(l.params["TZID"])
	if zone == "" {
		zone = z.def
	}
	at := time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), t.Minute(), t.Second(), 0, location(zone))
	return stamp{wall: t, at: at, zone: zone}, true
}

// sane keeps years PostgreSQL, the wire and a rule's expansion can hold.
func sane(t time.Time) bool { return t.Year() >= 1900 && t.Year() <= 2200 }

// resolve is the IANA name of a zone as the file writes it: that name, Windows' (Outlook), a path that ends in one
// ("/mozilla.org/20050126_1/Europe/Berlin"), else what the file's own VTIMEZONE describes; "" when nothing helps.
func (z *zones) resolve(name string) string {
	name = strings.Trim(strings.TrimSpace(name), `"`)
	if name == "" {
		return ""
	}
	if v, ok := z.seen[name]; ok {
		return v
	}
	v := z.lookup(name)
	z.seen[name] = v
	return v
}

func (z *zones) lookup(name string) string {
	if _, ok := planner.LoadZone(name); ok {
		return name
	}
	if v, ok := windowsZones[name]; ok {
		return v
	}
	if parts := strings.Split(strings.Trim(name, "/"), "/"); len(parts) > 2 {
		for _, n := range []int{3, 2} {
			if len(parts) > n {
				if tail := strings.Join(parts[len(parts)-n:], "/"); loads(tail) {
					return tail
				}
			}
		}
	}
	c, ok := z.own[name]
	if !ok {
		return ""
	}
	if v := strings.TrimSpace(c.get("X-LIC-LOCATION").value); loads(v) {
		return v
	}
	return byOffsets(c)
}

func loads(name string) bool {
	_, ok := planner.LoadZone(name)
	return ok
}

// location is a zone resolve gave.
func location(name string) *time.Location {
	if loc, ok := planner.LoadZone(name); ok {
		return loc
	}
	return time.UTC
}

// preferred are the zones tried first for a pair of offsets: several zones share one.
var preferred = []string{"Europe/Berlin", "Europe/London", "Europe/Bucharest", "America/New_York", "America/Chicago",
	"America/Denver", "America/Los_Angeles", "Australia/Sydney"}

// byOffsets is a zone with the offsets a VTIMEZONE describes in January and in July (Outlook's "Customized Time
// Zone" and its like), "" when none has them.
func byOffsets(c *component) string {
	std, dst, month := 0, 0, 0
	hasStd, hasDst := false, false
	for _, o := range c.children {
		off, ok := offset(o.get("TZOFFSETTO").value)
		if !ok {
			continue
		}
		switch o.name {
		case "STANDARD":
			std, hasStd = off, true
		case "DAYLIGHT":
			dst, hasDst = off, true
			month = ruleMonth(o)
		}
	}
	if !hasStd && !hasDst {
		return ""
	}
	if !hasStd {
		std = dst
	}
	jan, jul := std, std
	if hasDst {
		if jul = dst; month >= 7 { // summer time that begins late in the year: the southern half
			jan, jul = dst, std
		}
	}
	names := make([]string, 0, len(windowsZones))
	for _, n := range windowsZones {
		names = append(names, n)
	}
	slices.Sort(names)
	for _, n := range append(slices.Clone(preferred), names...) {
		loc := location(n)
		_, a := time.Date(2026, 1, 15, 12, 0, 0, 0, time.UTC).In(loc).Zone()
		_, b := time.Date(2026, 7, 15, 12, 0, 0, 0, time.UTC).In(loc).Zone()
		if a == jan && b == jul {
			return n
		}
	}
	return ""
}

// ruleMonth is the month an observance begins: its rule's BYMONTH, else its DTSTART's.
func ruleMonth(o *component) int {
	for _, p := range strings.Split(strings.ToUpper(o.get("RRULE").value), ";") {
		if v, ok := strings.CutPrefix(p, "BYMONTH="); ok {
			if m, err := strconv.Atoi(v); err == nil {
				return m
			}
		}
	}
	if t, err := time.Parse("20060102T150405", strings.TrimSuffix(o.get("DTSTART").value, "Z")); err == nil {
		return int(t.Month())
	}
	return 0
}

// offset reads a UTC offset ("+0530", "-080000") in seconds.
func offset(s string) (int, bool) {
	s = strings.TrimSpace(s)
	for _, form := range []string{"-0700", "-070000"} {
		if t, err := time.Parse(form, s); err == nil {
			_, o := t.Zone()
			return o, true
		}
	}
	return 0, false
}

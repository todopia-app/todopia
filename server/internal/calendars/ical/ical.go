// Package ical reads iCalendar files (RFC 5545), the format of calendar links and of CalDAV (spec
// 2026-12-20 §4.3): bytes in, the calendars block's source events out. It keeps recurrence rules for
// calendars/expand, names zones as IANA does (Outlook writes Windows' names) and keeps every value inside
// planner/calendar's bounds. Pure; nothing of a file reaches an error.
package ical

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"

	"todopia/server/internal/calendars/model"
	"todopia/server/internal/calendars/text"
	"todopia/server/internal/planner/calendar"
)

//go:generate go run ./gen

var (
	// ErrNotCalendar: the bytes are no iCalendar file (a web page, a sign-in form, nothing).
	ErrNotCalendar = errors.New("ical: not a calendar")
	// ErrTruncated: a calendar without its end (a cut answer); what is missing must not read as deleted.
	ErrTruncated = errors.New("ical: the calendar is cut short")
)

// Options tell what a file cannot. Zone is the IANA zone of times without one when the file names none (UTC
// when empty); Self are the person's own addresses, whose answer to an invitation counts.
type Options struct {
	Zone string
	Self []string
}

// File is a calendar file.
type File struct {
	// Name, Color (a list hue) and Zone (IANA) as the file gives them; "" without one.
	Name, Color, Zone string
	Events            []model.SourceEvent
	// Dropped counts the events that could not be read.
	Dropped int
	// BusyOnly: the file was published without details, every title is a free/busy word.
	BusyOnly bool
}

// exceptionSep joins a series' UID and an instance's original start into the exception's own id.
const exceptionSep = "\x1f"

// maxUID is the longest UID kept as it is; a longer one is named by its hash.
const maxUID = 500

// Parse reads a calendar file. An event that cannot be read is Dropped, never an error.
func Parse(data []byte, o Options) (File, error) {
	data = bytes.TrimSpace(bytes.TrimPrefix(data, []byte("\xef\xbb\xbf")))
	if !hasPrefixFold(data, "BEGIN:VCALENDAR") {
		return File{}, ErrNotCalendar
	}
	if tail := data[max(0, len(data)-64):]; !bytes.Contains(bytes.ToUpper(tail), []byte("END:VCALENDAR")) {
		return File{}, ErrTruncated
	}
	root := components(data)
	var f File
	for _, l := range root.lines {
		switch l.name {
		case "X-WR-CALNAME", "NAME":
			if f.Name == "" {
				f.Name = text.Name(unescape(l.value))
			}
		case "X-APPLE-CALENDAR-COLOR":
			f.Color = text.Hue(strings.TrimSpace(l.value))
		}
	}
	z := newZones(root)
	f.Zone = z.resolve(root.get("X-WR-TIMEZONE").value)
	if f.Zone == "" {
		f.Zone = z.resolve(root.get("TIMEZONE-ID").value)
	}
	z.def = f.Zone
	if z.def == "" {
		z.def = z.resolve(o.Zone)
	}
	if z.def == "" {
		z.def = "UTC"
	}
	self := make([]string, len(o.Self))
	for i, a := range o.Self {
		self[i] = address(a)
	}
	var read []event
	for _, c := range root.children {
		if c.name != "VEVENT" {
			continue
		}
		e, ok := readEvent(c, z, self)
		if !ok {
			f.Dropped++
			continue
		}
		read = append(read, e)
	}
	f.Events = settle(read)
	f.BusyOnly = busyOnly(f.Events)
	if f.BusyOnly {
		for i := range f.Events {
			f.Events[i].BusyOnly, f.Events[i].Title = true, ""
		}
	}
	return f, nil
}

// ZoneOf is the IANA zone of a file that holds a time zone alone (CalDAV's calendar-timezone), "" without one.
func ZoneOf(data []byte) string {
	for _, c := range components(data).children {
		if c.name == "VTIMEZONE" {
			return newZones(&component{children: []*component{c}}).resolve(c.get("TZID").value)
		}
	}
	return ""
}

// event is a read VEVENT with what settle needs.
type event struct {
	model.SourceEvent
	sequence int
	// recurrenceID of an exception, before it is named as its series names instances.
	recurrenceID stamp
}

// settle names the exceptions as their series' instances are named (a date for an all-day series, an instant for a
// timed one, whatever form the file gave) and keeps one event per id, the latest revision.
func settle(read []event) []model.SourceEvent {
	masters := map[string]model.SourceEvent{}
	for _, e := range read {
		if e.RecurringID == "" {
			masters[e.ProviderID] = e.SourceEvent
		}
	}
	at := map[string]int{}
	out := make([]event, 0, len(read))
	for _, e := range read {
		if e.RecurringID != "" {
			m, ok := masters[e.RecurringID]
			allDay := e.recurrenceID.date
			if ok {
				allDay = m.AllDay
			}
			switch r := e.recurrenceID; {
			case allDay:
				e.OriginalStart = r.wall.Format(time.DateOnly)
			case r.date && ok: // a date naming an instance of a timed series: that day at the series' own time
				loc := location(m.Zone)
				s := m.Start.In(loc)
				e.OriginalStart = time.Date(r.wall.Year(), r.wall.Month(), r.wall.Day(), s.Hour(), s.Minute(), s.Second(), 0, loc).UTC().Format(time.RFC3339)
			default:
				e.OriginalStart = r.at.UTC().Format(time.RFC3339)
			}
			e.ProviderID = e.RecurringID + exceptionSep + e.OriginalStart
		}
		if i, ok := at[e.ProviderID]; ok {
			if e.sequence >= out[i].sequence {
				out[i] = e
			}
			continue
		}
		at[e.ProviderID] = len(out)
		out = append(out, e)
	}
	events := make([]model.SourceEvent, len(out))
	for i, e := range out {
		events[i] = e.SourceEvent
	}
	return events
}

func readEvent(c *component, z *zones, self []string) (event, bool) {
	var e event
	start, ok := z.stamp(c.get("DTSTART"))
	e.ProviderID = uid(c, start)
	e.sequence, _ = strconv.Atoi(strings.TrimSpace(c.get("SEQUENCE").value))
	e.Status = model.StatusConfirmed
	switch strings.ToUpper(strings.TrimSpace(c.get("STATUS").value)) {
	case "CANCELLED":
		e.Status = model.StatusCancelled
	case "TENTATIVE":
		e.Status = model.StatusTentative
	}
	if r := c.get("RECURRENCE-ID"); r.name != "" {
		rid, ok := z.stamp(r)
		if !ok {
			return e, false
		}
		e.RecurringID, e.recurrenceID = e.ProviderID, rid
	}
	if e.Status == model.StatusCancelled {
		return e, true
	}
	if !ok || !schedule(&e.SourceEvent, c, z, start) {
		return e, false
	}
	if e.RecurringID == "" {
		e.Recurrence = recurrence(c, z, e.SourceEvent, start)
	}
	e.Title = text.Title(unescape(c.get("SUMMARY").value))
	e.Location = text.Location(unescape(c.get("LOCATION").value))
	e.Description = text.Description(unescape(c.get("DESCRIPTION").value))
	e.ConferenceURL = conference(c, e.Location, e.Description)
	if u := text.HTTPS(c.get("URL").value); u != e.ConferenceURL {
		e.HTMLLink = u
	}
	e.Kind = calendar.KindDefault
	busy := strings.ToUpper(strings.TrimSpace(c.get("X-MICROSOFT-CDO-BUSYSTATUS").value))
	if busy == "OOF" {
		e.Kind = calendar.KindOutOfOffice
	}
	e.Response, e.Declined = answer(c, self)
	if e.Response == calendar.ResponseNone && (e.Status == model.StatusTentative || busy == "TENTATIVE") {
		e.Response = calendar.ResponseTentative
	}
	return e, true
}

// uid is the event's id: its UID, a long one by its hash; one without a UID is named by its start and title.
func uid(c *component, start stamp) string {
	id := strings.TrimSpace(strings.ReplaceAll(strings.ToValidUTF8(c.get("UID").value, "\uFFFD"), "\x00", ""))
	switch {
	case id == "":
		id = start.wall.String() + exceptionSep + c.get("SUMMARY").value
	case len(id) <= maxUID:
		return id
	}
	h := sha256.Sum256([]byte(id))
	return "sha256:" + hex.EncodeToString(h[:])
}

// schedule gives e its days or instants from DTSTART with DTEND or DURATION. Without either, a date is one day
// and an instant has no length.
func schedule(e *model.SourceEvent, c *component, z *zones, start stamp) bool {
	end, hasEnd := z.stamp(c.get("DTEND"))
	length, hasLength := duration(c.get("DURATION").value)
	// Outlook's mark of an all-day event whose times are midnights.
	allDay := start.date || strings.EqualFold(strings.TrimSpace(c.get("X-MICROSOFT-CDO-ALLDAYEVENT").value), "TRUE") && start.midnight()
	if allDay {
		s, x := start.day(), start.day().AddDate(0, 0, 1)
		switch {
		case hasEnd:
			x = end.day()
			if !end.date && !end.midnight() {
				x = x.AddDate(0, 0, 1)
			}
		case hasLength:
			x = s.Add(length).Truncate(24 * time.Hour)
		}
		e.SetAllDay(s, x)
		return true
	}
	x := start.at
	switch {
	case hasEnd && end.date:
		x = time.Date(end.wall.Year(), end.wall.Month(), end.wall.Day(), 0, 0, 0, 0, location(start.zone))
	case hasEnd:
		x = end.at
	case hasLength:
		x = start.at.Add(length)
	}
	e.SetTimed(start.at, x, start.zone)
	return true
}

// recurrence is a master's RRULE, RDATE and EXDATE lines in the form calendars/expand reads: dates for an
// all-day series, UTC instants for a timed one, so no zone name is left in them.
func recurrence(c *component, z *zones, e model.SourceEvent, start stamp) []string {
	var out []string
	rules := false
	for _, l := range c.lines {
		switch l.name {
		case "RRULE":
			if v := rule(l.value, e, z); v != "" {
				out = append(out, "RRULE:"+v)
				rules = true
			}
		case "RDATE", "EXDATE":
			var vals []string
			for _, v := range strings.Split(l.value, ",") {
				v, _, _ = strings.Cut(v, "/") // a PERIOD: its start
				s, ok := z.stamp(line{name: l.name, params: l.params, value: v})
				switch {
				case !ok:
				case e.AllDay:
					vals = append(vals, s.wall.Format("20060102"))
				case s.date: // a date in a timed series: that day at the series' time
					w := start.at.In(location(start.zone))
					at := time.Date(s.wall.Year(), s.wall.Month(), s.wall.Day(), w.Hour(), w.Minute(), w.Second(), 0, w.Location())
					vals = append(vals, at.UTC().Format(utcForm))
				default:
					vals = append(vals, s.at.UTC().Format(utcForm))
				}
			}
			if len(vals) == 0 {
				continue
			}
			prefix := l.name + ":"
			if e.AllDay {
				prefix = l.name + ";VALUE=DATE:"
			}
			out = append(out, prefix+strings.Join(vals, ","))
			rules = rules || l.name == "RDATE"
		}
	}
	if !rules {
		return nil
	}
	// A set of dates alone leaves DTSTART out of the expansion (RFC 5545 counts it in).
	if !slices.ContainsFunc(out, func(l string) bool { return strings.HasPrefix(l, "RRULE:") }) {
		if e.AllDay {
			out = append(out, "RDATE;VALUE=DATE:"+strings.ReplaceAll(e.StartDate, "-", ""))
		} else {
			out = append(out, "RDATE:"+e.Start.UTC().Format(utcForm))
		}
	}
	return out
}

// rule is an RRULE whose UNTIL matches the series: a date for an all-day one, an instant for a timed one (a date
// there means that whole day).
func rule(v string, e model.SourceEvent, z *zones) string {
	parts := strings.Split(strings.TrimSpace(v), ";")
	for i, p := range parts {
		k, until, _ := strings.Cut(p, "=")
		if !strings.EqualFold(k, "UNTIL") {
			continue
		}
		s, ok := z.stamp(line{name: "UNTIL", value: until})
		switch {
		case !ok:
			return ""
		case e.AllDay && s.date:
		case e.AllDay:
			// An instant: the day it falls on where the calendar lives (Outlook ends a Berlin series at 23:00Z).
			parts[i] = "UNTIL=" + s.at.In(location(z.def)).Format("20060102")
		case s.date:
			d := s.wall
			parts[i] = "UNTIL=" + time.Date(d.Year(), d.Month(), d.Day(), 23, 59, 59, 0, location(e.Zone)).UTC().Format(utcForm)
		default:
			if !strings.HasSuffix(until, "Z") { // a wall time is the series' own, not the calendar's
				d := s.wall
				s.at = time.Date(d.Year(), d.Month(), d.Day(), d.Hour(), d.Minute(), d.Second(), 0, location(e.Zone))
			}
			parts[i] = "UNTIL=" + s.at.UTC().Format(utcForm)
		}
	}
	return strings.Join(slices.DeleteFunc(parts, func(p string) bool { return p == "" }), ";")
}

// conference is the meeting link: a field made for it, else a known meeting host's link in the place, the URL or
// the description.
func conference(c *component, location, description string) string {
	for _, name := range []string{"X-GOOGLE-CONFERENCE", "X-MICROSOFT-SKYPETEAMSMEETINGURL", "CONFERENCE"} {
		if u := text.HTTPS(c.get(name).value); u != "" {
			return u
		}
	}
	return text.MeetingLink(location, c.get("URL").value, description)
}

// answer is the person's reply to an invitation, by their own addresses; none for their own event, for one they are
// not invited to, and without addresses (a link does not say whose it is).
func answer(c *component, self []string) (response string, declined bool) {
	if len(self) == 0 || slices.Contains(self, address(c.get("ORGANIZER").value)) {
		return calendar.ResponseNone, false
	}
	for _, l := range c.lines {
		if l.name != "ATTENDEE" || !slices.Contains(self, address(l.value)) {
			continue
		}
		switch strings.ToUpper(l.params["PARTSTAT"]) {
		case "ACCEPTED":
			return calendar.ResponseAccepted, false
		case "TENTATIVE":
			return calendar.ResponseTentative, false
		case "DECLINED":
			return calendar.ResponseNone, true
		default:
			return calendar.ResponseNeedsAction, false
		}
	}
	return calendar.ResponseNone, false
}

// address is a calendar address without its scheme, in lower case.
func address(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	return strings.TrimPrefix(s, "mailto:")
}

// busyWords are the titles Outlook publishes in place of the events' own ("Can view when I'm busy").
var busyWords = map[string]bool{"busy": true, "free": true, "tentative": true, "away": true, "oof": true,
	"out of office": true, "working elsewhere": true, "workingelsewhere": true}

// busyOnly reports whether every event's title is a free/busy word; a couple of events prove nothing.
func busyOnly(events []model.SourceEvent) bool {
	n := 0
	for _, e := range events {
		if e.Status == model.StatusCancelled {
			continue
		}
		if !busyWords[strings.ToLower(e.Title)] || e.Description != "" || e.Location != "" {
			return false
		}
		n++
	}
	return n >= 3
}

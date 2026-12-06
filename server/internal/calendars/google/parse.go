package google

import (
	"encoding/json"
	"fmt"
	"html"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"todopia/server/internal/calendars/model"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/calendar"
)

// Reading Google Calendar's JSON (spec 2026-11-27 §5.3, §5.4, §5.10, §6.3 step 3). Pure: bytes in,
// the source-neutral model out. The reader keeps what it produces inside planner/calendar's bounds
// (cut titles, plain-text descriptions, https links only), so a write never fails on Google's data.

// CalendarListPage is one page of calendarList.list.
type CalendarListPage struct {
	Items []model.Calendar
	// Removed are the provider ids of calendars gone from the list (deleted or unsubscribed).
	Removed                      []string
	NextPageToken, NextSyncToken string
}

// EventsPage is one page of events.list.
type EventsPage struct {
	Items []model.SourceEvent
	// Dropped counts the items not read: Google's working-location chips and malformed items.
	Dropped                      int
	NextPageToken, NextSyncToken string
	// TimeZone is the calendar's zone as the response gives it.
	TimeZone string
}

// eventColors is Google's event palette (colorId → hex).
var eventColors = map[string]string{
	"1": "#a4bdfc", "2": "#7ae7bf", "3": "#dbadff", "4": "#ff887c", "5": "#fbd75b", "6": "#ffb878",
	"7": "#46d6db", "8": "#e1e1e1", "9": "#5484ed", "10": "#51b749", "11": "#dc2127",
}

const (
	maxTitleRunes    = 500
	maxLocationRunes = 1000
	maxURLRunes      = 2048
	noTitle          = "(No title)"
)

type wireCalendarList struct {
	Items []struct {
		ID              string `json:"id"`
		Summary         string `json:"summary"`
		SummaryOverride string `json:"summaryOverride"`
		BackgroundColor string `json:"backgroundColor"`
		TimeZone        string `json:"timeZone"`
		Primary         bool   `json:"primary"`
		Selected        bool   `json:"selected"`
		Hidden          bool   `json:"hidden"`
		Deleted         bool   `json:"deleted"`
		AccessRole      string `json:"accessRole"`
	} `json:"items"`
	NextPageToken string `json:"nextPageToken"`
	NextSyncToken string `json:"nextSyncToken"`
}

// ParseCalendarList reads one page of calendarList.list. A calendar is Selected when Google's own
// list ticks it and does not hide it; a deleted entry goes to Removed.
func ParseCalendarList(body []byte) (CalendarListPage, error) {
	var w wireCalendarList
	if err := json.Unmarshal(body, &w); err != nil {
		return CalendarListPage{}, fmt.Errorf("google calendar list: %w", err)
	}
	p := CalendarListPage{NextPageToken: w.NextPageToken, NextSyncToken: w.NextSyncToken}
	for _, it := range w.Items {
		if it.ID == "" {
			continue
		}
		if it.Deleted {
			p.Removed = append(p.Removed, it.ID)
			continue
		}
		name := it.SummaryOverride
		if name == "" {
			name = it.Summary
		}
		zone := ""
		if _, ok := planner.LoadZone(it.TimeZone); ok {
			zone = it.TimeZone
		}
		p.Items = append(p.Items, model.Calendar{
			ProviderID: it.ID, Name: clip(name, maxTitleRunes), Color: HueOf(it.BackgroundColor), Zone: zone,
			Primary: it.Primary, Selected: it.Selected && !it.Hidden, Access: accessOf(it.AccessRole),
		})
	}
	return p, nil
}

func accessOf(role string) string {
	switch role {
	case "owner":
		return calendar.AccessOwner
	case "writer":
		return calendar.AccessWriter
	case "freeBusyReader":
		return calendar.AccessFreeBusy
	default:
		return calendar.AccessReader
	}
}

type wireTime struct {
	Date     string `json:"date"`
	DateTime string `json:"dateTime"`
	TimeZone string `json:"timeZone"`
}

type wireEvent struct {
	ID                string    `json:"id"`
	Status            string    `json:"status"`
	Summary           string    `json:"summary"`
	Description       string    `json:"description"`
	Location          string    `json:"location"`
	HTMLLink          string    `json:"htmlLink"`
	ColorID           string    `json:"colorId"`
	EventType         string    `json:"eventType"`
	Start             *wireTime `json:"start"`
	End               *wireTime `json:"end"`
	Recurrence        []string  `json:"recurrence"`
	RecurringEventID  string    `json:"recurringEventId"`
	OriginalStartTime *wireTime `json:"originalStartTime"`
	HangoutLink       string    `json:"hangoutLink"`
	Organizer         struct {
		Self bool `json:"self"`
	} `json:"organizer"`
	Attendees []struct {
		Self           bool   `json:"self"`
		Organizer      bool   `json:"organizer"`
		ResponseStatus string `json:"responseStatus"`
	} `json:"attendees"`
	ConferenceData struct {
		EntryPoints []struct {
			EntryPointType string `json:"entryPointType"`
			URI            string `json:"uri"`
		} `json:"entryPoints"`
	} `json:"conferenceData"`
}

type wireEvents struct {
	Items         []json.RawMessage `json:"items"`
	NextPageToken string            `json:"nextPageToken"`
	NextSyncToken string            `json:"nextSyncToken"`
	TimeZone      string            `json:"timeZone"`
}

// ParseEvents reads one page of events.list (singleEvents=false: masters, exceptions and
// cancellations). zone is the calendar's zone when the response gives none; busyOnly marks a
// free/busy calendar's events (no titles). An item that cannot be read is Dropped, never an error.
func ParseEvents(body []byte, zone string, busyOnly bool) (EventsPage, error) {
	var w wireEvents
	if err := json.Unmarshal(body, &w); err != nil {
		return EventsPage{}, fmt.Errorf("google events: %w", err)
	}
	p := EventsPage{NextPageToken: w.NextPageToken, NextSyncToken: w.NextSyncToken, TimeZone: w.TimeZone}
	calZone := "UTC"
	for _, z := range []string{w.TimeZone, zone} {
		if _, ok := planner.LoadZone(z); ok && z != "" {
			calZone = z
			break
		}
	}
	for _, raw := range w.Items {
		var we wireEvent
		if json.Unmarshal(raw, &we) != nil {
			p.Dropped++
			continue
		}
		e, ok := readEvent(we, calZone, busyOnly)
		if !ok {
			p.Dropped++
			continue
		}
		p.Items = append(p.Items, e)
	}
	return p, nil
}

func readEvent(we wireEvent, calZone string, busyOnly bool) (model.SourceEvent, bool) {
	if we.ID == "" || we.EventType == "workingLocation" {
		return model.SourceEvent{}, false
	}
	e := model.SourceEvent{ProviderID: we.ID, RecurringID: we.RecurringEventID, Status: statusOf(we.Status)}
	if we.OriginalStartTime != nil {
		os, ok := originalStart(*we.OriginalStartTime)
		if !ok {
			return model.SourceEvent{}, false
		}
		e.OriginalStart = os
	}
	if e.Status == model.StatusCancelled {
		return e, true
	}
	if we.Start == nil || we.End == nil || !readSchedule(&e, *we.Start, *we.End, calZone) {
		return model.SourceEvent{}, false
	}
	e.Recurrence = we.Recurrence
	e.BusyOnly = busyOnly
	if !busyOnly {
		e.Title = clip(strings.TrimSpace(we.Summary), maxTitleRunes)
		if e.Title == "" {
			e.Title = noTitle
		}
		e.Location = clip(strings.TrimSpace(we.Location), maxLocationRunes)
		e.Description = PlainText(we.Description)
	}
	e.HTMLLink = httpsOrEmpty(we.HTMLLink)
	e.ConferenceURL = conference(we)
	e.Kind = kindOf(we.EventType)
	if hex, ok := eventColors[we.ColorID]; ok {
		e.Color = HueOf(hex)
	}
	e.Response, e.Declined = responseOf(we)
	return e, true
}

func statusOf(s string) string {
	switch s {
	case "cancelled":
		return model.StatusCancelled
	case "tentative":
		return model.StatusTentative
	default:
		return model.StatusConfirmed
	}
}

func kindOf(t string) string {
	switch t {
	case "outOfOffice":
		return calendar.KindOutOfOffice
	case "focusTime":
		return calendar.KindFocusTime
	case "birthday":
		return calendar.KindBirthday
	default:
		return calendar.KindDefault
	}
}

// responseOf is the person's answer: none for their own event or when they are not invited.
func responseOf(we wireEvent) (response string, declined bool) {
	if we.Organizer.Self {
		return calendar.ResponseNone, false
	}
	for _, a := range we.Attendees {
		if !a.Self {
			continue
		}
		if a.Organizer {
			return calendar.ResponseNone, false
		}
		switch a.ResponseStatus {
		case "accepted":
			return calendar.ResponseAccepted, false
		case "tentative":
			return calendar.ResponseTentative, false
		case "declined":
			return calendar.ResponseNone, true
		default:
			return calendar.ResponseNeedsAction, false
		}
	}
	return calendar.ResponseNone, false
}

// originalStart is an instance's original start as the expansion names instances: a date, or the
// instant in UTC RFC 3339.
func originalStart(t wireTime) (string, bool) {
	if t.Date != "" {
		if _, err := time.Parse(time.DateOnly, t.Date); err != nil {
			return "", false
		}
		return t.Date, true
	}
	at, err := time.Parse(time.RFC3339, t.DateTime)
	if err != nil {
		return "", false
	}
	return at.UTC().Format(time.RFC3339), true
}

// readSchedule fills e's dates (all-day, Google's end exclusive → inclusive) or instants and zone,
// keeping the end at or after the start and the span within planner/calendar.MaxSpanDays.
func readSchedule(e *model.SourceEvent, start, end wireTime, calZone string) bool {
	if start.Date != "" {
		s, err1 := time.Parse(time.DateOnly, start.Date)
		x, err2 := time.Parse(time.DateOnly, end.Date)
		if err1 != nil || err2 != nil {
			return false
		}
		last := x.AddDate(0, 0, -1)
		if last.Before(s) {
			last = s
		}
		if max := s.AddDate(0, 0, calendar.MaxSpanDays-1); last.After(max) {
			last = max
		}
		e.AllDay, e.StartDate, e.EndDate = true, s.Format(time.DateOnly), last.Format(time.DateOnly)
		return true
	}
	s, err1 := time.Parse(time.RFC3339, start.DateTime)
	x, err2 := time.Parse(time.RFC3339, end.DateTime)
	if err1 != nil || err2 != nil {
		return false
	}
	if x.Before(s) {
		x = s
	}
	if max := s.Add(calendar.MaxSpanDays * 24 * time.Hour); x.After(max) {
		x = max
	}
	e.Start, e.End, e.Zone = s.UTC(), x.UTC(), calZone
	if _, ok := planner.LoadZone(start.TimeZone); ok && start.TimeZone != "" {
		e.Zone = start.TimeZone
	}
	return true
}

// meetingHosts are the hosts whose link in a location counts as the meeting link.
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

// conference is the event's meeting link: its video entry point, else Meet's hangout link, else the
// first link in the location on a known meeting host; https only.
func conference(we wireEvent) string {
	for _, ep := range we.ConferenceData.EntryPoints {
		if ep.EntryPointType == "video" {
			if u := httpsOrEmpty(ep.URI); u != "" {
				return u
			}
		}
	}
	if u := httpsOrEmpty(we.HangoutLink); u != "" {
		return u
	}
	for _, m := range httpsInText.FindAllString(we.Location, -1) {
		if u, err := url.Parse(m); err == nil && meetingHost(strings.ToLower(u.Hostname())) {
			return httpsOrEmpty(m)
		}
	}
	return ""
}

// httpsOrEmpty keeps an https URL of at most maxURLRunes, else "".
func httpsOrEmpty(s string) string {
	// A NUL would fail the jsonb and text columns and poison the calendar for good.
	s = strings.TrimSpace(strings.ReplaceAll(s, "\x00", ""))
	if !strings.HasPrefix(s, "https://") || !utf8.ValidString(s) || utf8.RuneCountInString(s) > maxURLRunes {
		return ""
	}
	return s
}

// clip makes s valid UTF-8 without NULs and cuts it to max runes.
func clip(s string, max int) string {
	s = strings.ReplaceAll(strings.ToValidUTF8(s, "�"), "\x00", "")
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	r := []rune(s)
	return string(r[:max])
}

var blankLines = regexp.MustCompile(`\n{3,}`)

// PlainText turns Google's HTML description into plain text (spec §5.4): line breaks for <br>,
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
		if i < 0 {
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
	t := strings.ReplaceAll(out.String(), "\r\n", "\n")
	t = strings.TrimSpace(blankLines.ReplaceAllString(t, "\n\n"))
	if len(t) > calendar.MaxDescriptionBytes {
		cut := calendar.MaxDescriptionBytes
		for cut > 0 && !utf8.RuneStart(t[cut]) {
			cut--
		}
		t = t[:cut]
	}
	return t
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

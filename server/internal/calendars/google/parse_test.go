package google

import (
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"todopia/server/internal/calendars/model"
	"todopia/server/internal/calendars/text"
	"todopia/server/internal/planner/calendar"
)

func events(t *testing.T, body, zone string, busyOnly bool) EventsPage {
	t.Helper()
	p, err := ParseEvents([]byte(body), zone, busyOnly)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func one(t *testing.T, item string) model.SourceEvent {
	t.Helper()
	p := events(t, `{"timeZone":"Europe/Berlin","items":[`+item+`]}`, "", false)
	if len(p.Items) != 1 {
		t.Fatalf("items = %d (dropped %d), want 1", len(p.Items), p.Dropped)
	}
	return p.Items[0]
}

func TestParseTimed(t *testing.T) {
	e := one(t, `{"id":"e1","status":"confirmed","summary":"Weekly sync","htmlLink":"https://www.google.com/calendar/event?eid=x",
		"start":{"dateTime":"2026-11-27T10:00:00+01:00","timeZone":"Europe/Berlin"},"end":{"dateTime":"2026-11-27T10:30:00+01:00","timeZone":"Europe/Berlin"},
		"location":"Room 4.12"}`)
	if e.ProviderID != "e1" || e.Status != model.StatusConfirmed || e.Title != "Weekly sync" || e.AllDay || e.Location != "Room 4.12" {
		t.Fatalf("event = %+v", e)
	}
	if !e.Start.Equal(time.Date(2026, 11, 27, 9, 0, 0, 0, time.UTC)) || !e.End.Equal(time.Date(2026, 11, 27, 9, 30, 0, 0, time.UTC)) || e.Zone != "Europe/Berlin" {
		t.Fatalf("times = %v %v %s", e.Start, e.End, e.Zone)
	}
	if e.HTMLLink != "https://www.google.com/calendar/event?eid=x" || e.Response != calendar.ResponseNone || e.Kind != calendar.KindDefault {
		t.Fatalf("link %q response %q kind %q", e.HTMLLink, e.Response, e.Kind)
	}
}

func TestParseAllDayEndExclusive(t *testing.T) {
	e := one(t, `{"id":"e2","status":"confirmed","summary":"Offsite","start":{"date":"2026-12-01"},"end":{"date":"2026-12-03"}}`)
	if !e.AllDay || e.StartDate != "2026-12-01" || e.EndDate != "2026-12-02" || !e.Start.IsZero() {
		t.Fatalf("all-day = %+v", e)
	}
	// A one-day all-day event: end = start + 1 day at Google.
	e = one(t, `{"id":"e3","status":"confirmed","summary":"Holiday","start":{"date":"2026-12-25"},"end":{"date":"2026-12-26"}}`)
	if e.StartDate != "2026-12-25" || e.EndDate != "2026-12-25" {
		t.Fatalf("one day = %s..%s", e.StartDate, e.EndDate)
	}
	// A malformed end (not after the start) keeps the start day.
	e = one(t, `{"id":"e4","status":"confirmed","start":{"date":"2026-12-25"},"end":{"date":"2026-12-25"}}`)
	if e.EndDate != "2026-12-25" {
		t.Fatalf("degenerate end = %s", e.EndDate)
	}
}

func TestParseEventZoneFallback(t *testing.T) {
	// No timeZone on the event: the calendar's (the response's), here America/New_York.
	p := events(t, `{"timeZone":"America/New_York","items":[{"id":"e1","status":"confirmed","summary":"x",
		"start":{"dateTime":"2026-11-27T10:00:00-05:00"},"end":{"dateTime":"2026-11-27T11:00:00-05:00"}}]}`, "Europe/Berlin", false)
	e := p.Items[0]
	ny, _ := time.LoadLocation("America/New_York")
	if e.Zone != "America/New_York" || e.Start.In(ny).Hour() != 10 {
		t.Fatalf("zone %s start %v", e.Zone, e.Start.In(ny))
	}
	// No zone in the response: the calendar zone passed in; none at all: UTC.
	p = events(t, `{"items":[{"id":"e1","status":"confirmed","start":{"dateTime":"2026-11-27T10:00:00Z"},"end":{"dateTime":"2026-11-27T11:00:00Z"}}]}`, "Asia/Tokyo", false)
	if p.Items[0].Zone != "Asia/Tokyo" {
		t.Fatalf("zone = %s", p.Items[0].Zone)
	}
	p = events(t, `{"items":[{"id":"e1","status":"confirmed","start":{"dateTime":"2026-11-27T10:00:00Z","timeZone":"Mars/Base"},"end":{"dateTime":"2026-11-27T11:00:00Z"}}]}`, "", false)
	if p.Items[0].Zone != "UTC" {
		t.Fatalf("an unknown zone and no fallback: %s, want UTC", p.Items[0].Zone)
	}
}

func TestParseRecurringMaster(t *testing.T) {
	e := one(t, `{"id":"m1","status":"confirmed","summary":"Standup","start":{"dateTime":"2026-11-02T09:00:00+01:00","timeZone":"Europe/Berlin"},
		"end":{"dateTime":"2026-11-02T09:15:00+01:00","timeZone":"Europe/Berlin"},
		"recurrence":["RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR","EXDATE;TZID=Europe/Berlin:20261104T090000"]}`)
	if len(e.Recurrence) != 2 || e.Recurrence[0] != "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR" || e.RecurringID != "" {
		t.Fatalf("recurrence = %v", e.Recurrence)
	}
}

func TestParseException(t *testing.T) {
	e := one(t, `{"id":"m1_20261104T080000Z","status":"confirmed","summary":"Standup (moved)","recurringEventId":"m1",
		"originalStartTime":{"dateTime":"2026-11-04T09:00:00+01:00","timeZone":"Europe/Berlin"},
		"start":{"dateTime":"2026-11-04T11:00:00+01:00"},"end":{"dateTime":"2026-11-04T11:15:00+01:00"}}`)
	if e.RecurringID != "m1" || e.OriginalStart != "2026-11-04T08:00:00Z" {
		t.Fatalf("exception = %s / %s", e.RecurringID, e.OriginalStart)
	}
	e = one(t, `{"id":"a1_20261225","status":"cancelled","recurringEventId":"a1","originalStartTime":{"date":"2026-12-25"}}`)
	if e.OriginalStart != "2026-12-25" || e.Status != model.StatusCancelled {
		t.Fatalf("all-day exception = %+v", e)
	}
}

func TestParseCancelled(t *testing.T) {
	// An incremental sync's deletion carries only the id and the status.
	e := one(t, `{"id":"e9","status":"cancelled"}`)
	if e.Status != model.StatusCancelled || e.ProviderID != "e9" {
		t.Fatalf("cancelled = %+v", e)
	}
}

func TestParseDeclined(t *testing.T) {
	e := one(t, `{"id":"e1","status":"confirmed","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"},
		"attendees":[{"email":"a@x.com","responseStatus":"accepted"},{"email":"me@x.com","self":true,"responseStatus":"declined"}]}`)
	if !e.Declined {
		t.Fatal("not declined")
	}
	for status, want := range map[string]string{"accepted": calendar.ResponseAccepted, "tentative": calendar.ResponseTentative, "needsAction": calendar.ResponseNeedsAction} {
		e := one(t, `{"id":"e1","status":"confirmed","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"},
			"attendees":[{"email":"me@x.com","self":true,"responseStatus":"`+status+`"}]}`)
		if e.Response != want || e.Declined {
			t.Errorf("%s: response %q declined %v", status, e.Response, e.Declined)
		}
	}
	// The organizer's own event: no answer shown.
	e = one(t, `{"id":"e1","status":"confirmed","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"},"organizer":{"self":true},
		"attendees":[{"email":"me@x.com","self":true,"organizer":true,"responseStatus":"accepted"}]}`)
	if e.Response != calendar.ResponseNone {
		t.Fatalf("own event response = %q", e.Response)
	}
}

func TestParseWorkingLocationDropped(t *testing.T) {
	p := events(t, `{"items":[{"id":"w1","status":"confirmed","eventType":"workingLocation","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}},
		{"id":"e1","status":"confirmed","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}}]}`, "", false)
	if len(p.Items) != 1 || p.Items[0].ProviderID != "e1" || p.Dropped != 1 {
		t.Fatalf("items %v dropped %d", p.Items, p.Dropped)
	}
}

func TestParseKinds(t *testing.T) {
	for typ, want := range map[string]string{"outOfOffice": calendar.KindOutOfOffice, "focusTime": calendar.KindFocusTime,
		"birthday": calendar.KindBirthday, "default": calendar.KindDefault, "fromGmail": calendar.KindDefault, "": calendar.KindDefault} {
		e := one(t, `{"id":"e1","status":"confirmed","eventType":"`+typ+`","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}}`)
		if e.Kind != want {
			t.Errorf("%s: kind %q, want %q", typ, e.Kind, want)
		}
	}
}

func TestParseConference(t *testing.T) {
	base := `"id":"e1","status":"confirmed","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}`
	for name, c := range map[string]struct{ fields, want string }{
		"meet entry point": {`"conferenceData":{"entryPoints":[{"entryPointType":"phone","uri":"tel:+1"},{"entryPointType":"video","uri":"https://meet.google.com/abc-defg-hij"}]}`, "https://meet.google.com/abc-defg-hij"},
		"hangout link":     {`"hangoutLink":"https://meet.google.com/xyz"`, "https://meet.google.com/xyz"},
		"zoom in location": {`"location":"Zoom: https://acme.zoom.us/j/123?pwd=x, room 2"`, "https://acme.zoom.us/j/123?pwd=x"},
		"teams":            {`"location":"https://teams.microsoft.com/l/meetup-join/abc"`, "https://teams.microsoft.com/l/meetup-join/abc"},
		"webex":            {`"location":"https://acme.webex.com/meet/bob"`, "https://acme.webex.com/meet/bob"},
		"unknown host":     {`"location":"https://example.com/room"`, ""},
		"http video":       {`"conferenceData":{"entryPoints":[{"entryPointType":"video","uri":"http://meet.example/abc"}]}`, ""},
		"zoom lookalike":   {`"location":"https://zoom.us.evil.com/j/1"`, ""},
	} {
		e := one(t, "{"+base+","+c.fields+"}")
		if e.ConferenceURL != c.want {
			t.Errorf("%s: conference %q, want %q", name, e.ConferenceURL, c.want)
		}
	}
}

func TestParseDescriptionHTML(t *testing.T) {
	desc := func(html string) string {
		t.Helper()
		e := one(t, `{"id":"e1","status":"confirmed","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"},"description":`+jsonString(html)+`}`)
		return e.Description
	}
	for in, want := range map[string]string{
		"<b>Agenda</b><br>1. Roadmap<br/>2. Hiring":             "Agenda\n1. Roadmap\n2. Hiring",
		"<p>One</p><p>Two</p>":                                  "One\nTwo",
		"<ul><li>a</li><li>b</li></ul>":                         "a\nb",
		`See <a href="https://docs.example.com/x">the doc</a>.`: "See the doc (https://docs.example.com/x).",
		`<a href="https://x.example/">https://x.example/</a>`:   "https://x.example/",
		`<a href="javascript:alert(1)">click</a>`:               "click",
		"<script>steal()</script>Hi<style>p{}</style>":          "Hi",
		"Tom &amp; Jerry &lt;3":                                 "Tom & Jerry <3",
		"a < b and c > d":                                       "a < b and c > d",
		"Plain\n\n\n\ntext  ":                                   "Plain\n\ntext",
		`<a href='https://q.example/a?b=1&amp;c=2'>q</a>`:       "q (https://q.example/a?b=1&c=2)",
	} {
		if got := desc(in); got != want {
			t.Errorf("desc(%q) = %q, want %q", in, got, want)
		}
	}
	long := strings.Repeat("ж", 5000) // 10 000 bytes
	got := desc(long)
	if len(got) > calendar.MaxDescriptionBytes || !utf8.ValidString(got) || len(got) < calendar.MaxDescriptionBytes-1 {
		t.Fatalf("cut to %d bytes (valid %v)", len(got), utf8.ValidString(got))
	}
}

func TestParseFreeBusy(t *testing.T) {
	p := events(t, `{"items":[{"id":"b1","status":"confirmed","start":{"dateTime":"2026-11-27T10:00:00Z"},"end":{"dateTime":"2026-11-27T11:00:00Z"}}]}`, "UTC", true)
	if e := p.Items[0]; !e.BusyOnly || e.Title != "" {
		t.Fatalf("free/busy = %+v", e)
	}
	if e := one(t, `{"id":"b1","status":"confirmed","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}}`); e.Title != "(No title)" {
		t.Fatalf("an untitled event reads %q", e.Title)
	}
}

func TestParseEventColor(t *testing.T) {
	e := one(t, `{"id":"e1","status":"confirmed","colorId":"11","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}}`)
	if e.Color != "red" {
		t.Fatalf("colour = %q", e.Color)
	}
	if e := one(t, `{"id":"e1","status":"confirmed","colorId":"99","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}}`); e.Color != "" {
		t.Fatalf("unknown colour id = %q", e.Color)
	}
}

func TestParseBadItemsDropped(t *testing.T) {
	p := events(t, `{"items":[{"id":"x1","status":"confirmed"},{"status":"confirmed","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}},
		{"id":"x2","status":"confirmed","start":{"dateTime":"yesterday"},"end":{"dateTime":"2026-11-27T11:00:00Z"}},
		{"id":"x3","status":"confirmed","start":{"date":"2026-13-01"},"end":{"date":"2026-13-02"}}]}`, "", false)
	if len(p.Items) != 0 || p.Dropped != 4 {
		t.Fatalf("items %v dropped %d", p.Items, p.Dropped)
	}
	if _, err := ParseEvents([]byte(`not json`), "", false); err == nil {
		t.Fatal("not JSON parsed")
	}
}

func TestParsePageTokens(t *testing.T) {
	p := events(t, `{"nextPageToken":"p2","items":[]}`, "", false)
	if p.NextPageToken != "p2" || p.NextSyncToken != "" {
		t.Fatalf("tokens = %q %q", p.NextPageToken, p.NextSyncToken)
	}
	p = events(t, `{"nextSyncToken":"s1","items":[]}`, "", false)
	if p.NextSyncToken != "s1" {
		t.Fatalf("sync token = %q", p.NextSyncToken)
	}
}

func TestParseCalendarList(t *testing.T) {
	p, err := ParseCalendarList([]byte(`{"nextSyncToken":"L1","items":[
		{"id":"me@x.com","summary":"me@x.com","summaryOverride":"Meetings","backgroundColor":"#4986e7","timeZone":"Europe/Berlin","primary":true,"selected":true,"accessRole":"owner"},
		{"id":"team@group.calendar.google.com","summary":"Team OOO","backgroundColor":"#FAD165","accessRole":"reader"},
		{"id":"anna@x.com","summary":"Anna","accessRole":"freeBusyReader","selected":true,"hidden":true},
		{"id":"old@x.com","deleted":true},
		{"id":"w@x.com","summary":"Writable","accessRole":"writer","selected":true}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if p.NextSyncToken != "L1" || len(p.Items) != 4 || len(p.Removed) != 1 || p.Removed[0] != "old@x.com" {
		t.Fatalf("page = %+v", p)
	}
	me := p.Items[0]
	if me.ProviderID != "me@x.com" || me.Name != "Meetings" || me.Color != "blue" || me.Zone != "Europe/Berlin" || !me.Primary || !me.Selected || me.Access != calendar.AccessOwner {
		t.Fatalf("primary = %+v", me)
	}
	if team := p.Items[1]; team.Selected || team.Access != calendar.AccessReader || team.Name != "Team OOO" || team.Color != "amber" {
		t.Fatalf("team = %+v", team)
	}
	if anna := p.Items[2]; anna.Selected || anna.Access != calendar.AccessFreeBusy {
		t.Fatalf("a hidden list entry starts hidden: %+v", anna)
	}
	if p.Items[3].Access != calendar.AccessWriter {
		t.Fatalf("writer = %+v", p.Items[3])
	}
	if _, err := ParseCalendarList([]byte(`[`)); err == nil {
		t.Fatal("not JSON parsed")
	}
}

// jsonString quotes s as a JSON string.
func jsonString(s string) string {
	var b strings.Builder
	b.WriteByte('"')
	for _, r := range s {
		switch r {
		case '"':
			b.WriteString(`\"`)
		case '\\':
			b.WriteString(`\\`)
		case '\n':
			b.WriteString(`\n`)
		default:
			b.WriteRune(r)
		}
	}
	b.WriteByte('"')
	return b.String()
}

func TestParseEdges(t *testing.T) {
	// A calendar list entry without an id is skipped.
	cl, err := ParseCalendarList([]byte(`{"items":[{"summary":"no id"}]}`))
	if err != nil || len(cl.Items) != 0 {
		t.Fatalf("list = %+v, %v", cl, err)
	}
	// Items of the wrong shape, or with an unreadable original start, are dropped.
	p := events(t, `{"items":[{"id":"x","start":5},
		{"id":"y","status":"cancelled","recurringEventId":"m","originalStartTime":{"date":"2026-02-30"}},
		{"id":"z","status":"cancelled","recurringEventId":"m","originalStartTime":{"dateTime":"soon"}}]}`, "", false)
	if len(p.Items) != 0 || p.Dropped != 3 {
		t.Fatalf("items %v dropped %d", p.Items, p.Dropped)
	}
	if e := one(t, `{"id":"e1","status":"tentative","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}}`); e.Status != model.StatusTentative {
		t.Fatalf("status = %q", e.Status)
	}
	// The organizer's attendee entry, without organizer.self.
	if e := one(t, `{"id":"e1","status":"confirmed","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"},
		"attendees":[{"self":true,"organizer":true,"responseStatus":"needsAction"}]}`); e.Response != calendar.ResponseNone {
		t.Fatalf("organizer response = %q", e.Response)
	}
	// Spans: an all-day event cut to 400 days; a timed end before its start; a timed event cut to 400 days.
	if e := one(t, `{"id":"e1","status":"confirmed","start":{"date":"2026-01-01"},"end":{"date":"2028-01-01"}}`); e.EndDate != "2027-02-04" {
		t.Fatalf("all-day cut to %s", e.EndDate)
	}
	if e := one(t, `{"id":"e1","status":"confirmed","start":{"dateTime":"2026-01-01T10:00:00Z"},"end":{"dateTime":"2026-01-01T09:00:00Z"}}`); !e.End.Equal(e.Start) {
		t.Fatalf("end before start kept: %v %v", e.Start, e.End)
	}
	if e := one(t, `{"id":"e1","status":"confirmed","start":{"dateTime":"2026-01-01T10:00:00Z"},"end":{"dateTime":"2030-01-01T10:00:00Z"}}`); e.End.Sub(e.Start) != calendar.MaxSpanDays*24*time.Hour {
		t.Fatalf("timed span = %v", e.End.Sub(e.Start))
	}
	// A title over 500 characters is cut; NULs and invalid UTF-8 are cleaned.
	if e := one(t, `{"id":"e1","status":"confirmed","summary":`+jsonString(strings.Repeat("ж", 600))+`,"start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}}`); utf8.RuneCountInString(e.Title) != 500 {
		t.Fatalf("title runes = %d", utf8.RuneCountInString(e.Title))
	}
	if got := text.Clip("a\x00b\xffc", 10); got != "ab�c" {
		t.Fatalf("clip = %q", got)
	}
	for in, want := range map[string]string{
		"before<script>never closed":       "before",
		`<a href="https://x.example"></a>`: "https://x.example",
		"<a>no href</a>":                   "no href",
		"x <b unclosed":                    "x <b unclosed",
		"</a>stray":                        "stray",
		"<p>one<p>":                        "one",
		`<a href=https://u.example>u</a>`:  "u (https://u.example)",
	} {
		if got := text.PlainText(in); got != want {
			t.Errorf("PlainText(%q) = %q, want %q", in, got, want)
		}
	}
	// A cut that would split a three-byte rune backs off to the rune's start.
	long := strings.Repeat("€", 3000) // 9 000 bytes
	if got := text.PlainText(long); len(got) != 8190 || !utf8.ValidString(got) {
		t.Fatalf("cut to %d bytes", len(got))
	}
}

// A script or style body holding runes whose lower case has another byte length (Ⱥ grows, the Kelvin sign
// shrinks) is skipped whole: no panic, valid UTF-8, the text after it kept (final review C1).
func TestPlainTextScriptWithCaseChangingRunes(t *testing.T) {
	for _, body := range []string{strings.Repeat("Ⱥ", 20), strings.Repeat("K", 20), "İΩ" + strings.Repeat("Ⱥ", 7)} {
		for _, tag := range []string{"script", "style", "SCRIPT"} {
			in := "a<" + tag + ">" + body + "</" + tag + ">b"
			got := text.PlainText(in)
			if got != "ab" || !utf8.ValidString(got) {
				t.Fatalf("PlainText(%q) = %q", in, got)
			}
		}
	}
	if got := text.PlainText("x<script>" + strings.Repeat("Ⱥ", 5)); got != "x" {
		t.Fatalf("an unclosed script = %q", got)
	}
	// A '<' inside the body that closes nothing, a closing tag of another name, an uppercase closing tag, and a body
	// that ends on a '<' too short to close it.
	for in, want := range map[string]string{
		"a<script>if (x<y) {}</ScRiPt>b": "ab",
		"a<script>x</style>y</script>b":  "ab",
		"a<style>x<":                     "a",
		"a<style>x":                      "a",
		"a<script>x<yyyyyyyyyyyy":        "a",
	} {
		if got := text.PlainText(in); got != want {
			t.Fatalf("PlainText(%q) = %q, want %q", in, got, want)
		}
	}
}

// A NUL in a location or a meeting link is cleaned out: it would fail the jsonb and text columns and poison the
// calendar for good (final review Minor 14).
func TestParseNULInLocationAndLinks(t *testing.T) {
	body := `{"items":[{"id":"e1","status":"confirmed","summary":"Sync","location":"Room 4\u0000 https://meet.google.com/abc\u0000",
		"hangoutLink":"https://meet.google.com/x\u0000y","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}}]}`
	p, err := ParseEvents([]byte(body), "UTC", false)
	if err != nil || len(p.Items) != 1 {
		t.Fatalf("items %d, err %v", len(p.Items), err)
	}
	e := p.Items[0]
	if strings.ContainsRune(e.Location, 0) || strings.ContainsRune(e.ConferenceURL, 0) || e.ConferenceURL == "" {
		t.Fatalf("location %q, conference %q", e.Location, e.ConferenceURL)
	}
}

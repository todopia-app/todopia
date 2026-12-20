package ical

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/calendars/expand"
	"todopia/server/internal/calendars/model"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/calendar"
)

// file wraps lines in a calendar, with the CRLF line ends of the format.
func file(lines ...string) []byte {
	return []byte("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n" + strings.Join(lines, "\r\n") + "\r\nEND:VCALENDAR\r\n")
}

func vevent(lines ...string) string {
	return "BEGIN:VEVENT\r\n" + strings.Join(lines, "\r\n") + "\r\nEND:VEVENT"
}

func parse(t *testing.T, data []byte, o Options) File {
	t.Helper()
	f, err := Parse(data, o)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func one(t *testing.T, o Options, lines ...string) model.SourceEvent {
	t.Helper()
	f := parse(t, file(vevent(lines...)), o)
	if len(f.Events) != 1 {
		t.Fatalf("events = %+v, dropped %d", f.Events, f.Dropped)
	}
	return f.Events[0]
}

// days are the starts of the events' occurrences in December 2026, in zone.
func days(t *testing.T, events []model.SourceEvent, zone string) []string {
	t.Helper()
	loc, err := time.LoadLocation(zone)
	if err != nil {
		t.Fatal(err)
	}
	w := model.Window{From: time.Date(2026, 12, 1, 0, 0, 0, 0, loc), To: time.Date(2027, 1, 1, 0, 0, 0, 0, loc)}
	occ, err := expand.Expand(uuid.New(), events, w, 100)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, o := range occ {
		if o.StartAt != nil {
			out = append(out, o.StartAt.In(loc).Format("02 15:04"))
		} else {
			out = append(out, time.Date(o.StartDate.Year, o.StartDate.Month, o.StartDate.Day, 0, 0, 0, 0, time.UTC).Format("02"))
		}
	}
	return out
}

func equal(t *testing.T, got []string, want ...string) {
	t.Helper()
	if strings.Join(got, ", ") != strings.Join(want, ", ") {
		t.Fatalf("got  %v\nwant %v", got, want)
	}
}

func TestNotACalendar(t *testing.T) {
	for _, s := range []string{"", "<!DOCTYPE html><html><body>Sign in</body></html>", "BEGIN:VCARD\r\nEND:VCARD", "{}"} {
		if _, err := Parse([]byte(s), Options{}); !errors.Is(err, ErrNotCalendar) {
			t.Errorf("%q: %v", s, err)
		}
	}
	whole := string(file(vevent("UID:1", "DTSTART:20261201T100000Z")))
	if _, err := Parse([]byte(whole[:len(whole)-30]), Options{}); !errors.Is(err, ErrTruncated) {
		t.Fatalf("a cut file: %v", err)
	}
	if f, err := Parse([]byte("\xef\xbb\xbf"+string(file())), Options{}); err != nil || len(f.Events) != 0 {
		t.Fatalf("an empty calendar with a byte order mark: %+v %v", f, err)
	}
}

func TestFileFields(t *testing.T) {
	f := parse(t, file("X-WR-CALNAME:Work\\, mine", "X-WR-TIMEZONE:W. Europe Standard Time", "X-APPLE-CALENDAR-COLOR:#1BADF8FF"), Options{})
	if f.Name != "Work, mine" || f.Zone != "Europe/Berlin" || f.Color != "blue" {
		t.Fatalf("%+v", f)
	}
}

func TestTimed(t *testing.T) {
	e := one(t, Options{}, "UID:a", "DTSTART;TZID=Europe/Berlin:20261201T100000", "DTEND;TZID=Europe/Berlin:20261201T113000",
		"SUMMARY:Weekly\\; sync", "LOCATION:Room 4", "DESCRIPTION:Line one\\nLine ", " two")
	if e.ProviderID != "a" || e.Title != "Weekly; sync" || e.Location != "Room 4" || e.Description != "Line one\nLine two" ||
		e.Zone != "Europe/Berlin" || !e.Start.Equal(time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)) || e.End.Sub(e.Start) != 90*time.Minute ||
		e.Status != model.StatusConfirmed || e.Response != calendar.ResponseNone || e.Kind != calendar.KindDefault {
		t.Fatalf("%+v", e)
	}
}

func TestEnds(t *testing.T) {
	for want, lines := range map[time.Duration][]string{
		0:                {"DTSTART:20261201T100000Z"},
		45 * time.Minute: {"DTSTART:20261201T100000Z", "DURATION:PT45M"},
		26 * time.Hour:   {"DTSTART:20261201T100000Z", "DURATION:P1DT2H"},
	} {
		if e := one(t, Options{}, append([]string{"UID:a"}, lines...)...); e.End.Sub(e.Start) != want {
			t.Errorf("%v: %v", lines, e.End.Sub(e.Start))
		}
	}
	// An end before the start is the start.
	if e := one(t, Options{}, "UID:a", "DTSTART:20261201T100000Z", "DTEND:20261201T090000Z"); !e.End.Equal(e.Start) {
		t.Fatalf("%+v", e)
	}
}

func TestAllDay(t *testing.T) {
	for name, tc := range map[string]struct {
		lines    []string
		from, to string
	}{
		"end exclusive":   {[]string{"DTSTART;VALUE=DATE:20261201", "DTEND;VALUE=DATE:20261203"}, "2026-12-01", "2026-12-02"},
		"no end":          {[]string{"DTSTART;VALUE=DATE:20261201"}, "2026-12-01", "2026-12-01"},
		"same day":        {[]string{"DTSTART;VALUE=DATE:20261201", "DTEND;VALUE=DATE:20261201"}, "2026-12-01", "2026-12-01"},
		"duration":        {[]string{"DTSTART;VALUE=DATE:20261201", "DURATION:P3D"}, "2026-12-01", "2026-12-03"},
		"Outlook's marks": {[]string{"DTSTART;TZID=W. Europe Standard Time:20261201T000000", "DTEND;TZID=W. Europe Standard Time:20261202T000000", "X-MICROSOFT-CDO-ALLDAYEVENT:TRUE"}, "2026-12-01", "2026-12-01"},
	} {
		e := one(t, Options{Zone: "America/New_York"}, append([]string{"UID:a"}, tc.lines...)...)
		if !e.AllDay || e.StartDate != tc.from || e.EndDate != tc.to {
			t.Errorf("%s: %+v", name, e)
		}
	}
}

func TestZones(t *testing.T) {
	custom := []string{"BEGIN:VTIMEZONE", "TZID:Customized Time Zone", "BEGIN:STANDARD", "DTSTART:16010101T030000", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100",
		"RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10", "END:STANDARD", "BEGIN:DAYLIGHT", "DTSTART:16010101T020000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200",
		"RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3", "END:DAYLIGHT", "END:VTIMEZONE"}
	south := []string{"BEGIN:VTIMEZONE", "TZID:South", "BEGIN:STANDARD", "DTSTART:16010101T030000", "TZOFFSETTO:+1000", "RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=4", "END:STANDARD",
		"BEGIN:DAYLIGHT", "DTSTART:16010101T020000", "TZOFFSETTO:+1100", "RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=10", "END:DAYLIGHT", "END:VTIMEZONE"}
	fixed := []string{"BEGIN:VTIMEZONE", "TZID:India", "BEGIN:STANDARD", "DTSTART:16010101T000000", "TZOFFSETTO:+0530", "END:STANDARD", "END:VTIMEZONE"}
	for name, tc := range map[string]struct {
		file  []string
		start string
		opt   Options
		zone  string
	}{
		"IANA":                 {nil, "DTSTART;TZID=America/New_York:20261201T100000", Options{}, "America/New_York"},
		"Windows":              {nil, "DTSTART;TZID=Pacific Standard Time:20261201T100000", Options{}, "America/Los_Angeles"},
		"quoted Windows":       {nil, `DTSTART;TZID="FLE Standard Time":20261201T100000`, Options{}, "Europe/Kiev"},
		"a path":               {nil, "DTSTART;TZID=/mozilla.org/20050126_1/America/Argentina/Buenos_Aires:20261201T100000", Options{}, "America/Argentina/Buenos_Aires"},
		"the file's own":       {custom, "DTSTART;TZID=Customized Time Zone:20261201T100000", Options{}, "Europe/Berlin"},
		"the southern half":    {south, "DTSTART;TZID=South:20261201T100000", Options{}, "Australia/Sydney"},
		"no summer time":       {fixed, "DTSTART;TZID=India:20261201T100000", Options{}, "Asia/Calcutta"},
		"none: the calendar's": {[]string{"X-WR-TIMEZONE:Asia/Tokyo"}, "DTSTART:20261201T100000", Options{Zone: "Europe/Berlin"}, "Asia/Tokyo"},
		"none: the person's":   {nil, "DTSTART:20261201T100000", Options{Zone: "Europe/Berlin"}, "Europe/Berlin"},
		"unknown":              {nil, "DTSTART;TZID=Nowhere:20261201T100000", Options{Zone: "Europe/Berlin"}, "Europe/Berlin"},
		"UTC":                  {nil, "DTSTART:20261201T100000Z", Options{Zone: "Europe/Berlin"}, "UTC"},
	} {
		f := parse(t, file(append(tc.file, vevent("UID:a", tc.start))...), tc.opt)
		if len(f.Events) != 1 {
			t.Errorf("%s: %+v", name, f)
			continue
		}
		loc, err := time.LoadLocation(tc.zone)
		if err != nil {
			t.Fatal(err)
		}
		if e := f.Events[0]; e.Zone != tc.zone || !e.Start.Equal(time.Date(2026, 12, 1, 10, 0, 0, 0, loc)) {
			t.Errorf("%s: zone %q start %v", name, e.Zone, e.Start)
		}
	}
}

func TestWindowsZonesLoad(t *testing.T) {
	for name, zone := range windowsZones {
		if _, ok := planner.LoadZone(zone); !ok {
			t.Errorf("%s: %s does not load", name, zone)
		}
	}
}

// A series as Outlook writes it: Windows' zone names in the start, the exclusions and the moved instance.
func TestOutlookSeries(t *testing.T) {
	const tz = ";TZID=W. Europe Standard Time:"
	f := parse(t, file(
		vevent("UID:s", "SUMMARY:Sync", "RRULE:FREQ=WEEKLY;UNTIL=20261222T090000Z;INTERVAL=1;BYDAY=TU;WKST=MO",
			"EXDATE"+tz+"20261208T100000", "DTSTART"+tz+"20261201T100000", "DTEND"+tz+"20261201T103000"),
		vevent("UID:s", "RECURRENCE-ID"+tz+"20261215T100000", "SUMMARY:Sync, later", "DTSTART"+tz+"20261216T140000", "DTEND"+tz+"20261216T143000"),
	), Options{})
	if len(f.Events) != 2 || f.Events[1].RecurringID != "s" || f.Events[1].OriginalStart != "2026-12-15T09:00:00Z" {
		t.Fatalf("%+v", f.Events)
	}
	equal(t, days(t, f.Events, "Europe/Berlin"), "01 10:00", "16 14:00", "22 10:00")
}

func TestSeriesKeepsItsClockAcrossDaylightSaving(t *testing.T) {
	e := one(t, Options{}, "UID:s", "DTSTART;TZID=Europe/Berlin:20261020T100000", "RRULE:FREQ=WEEKLY;COUNT=8")
	equal(t, days(t, []model.SourceEvent{e}, "Europe/Berlin"), "01 10:00", "08 10:00")
}

func TestUntilForms(t *testing.T) {
	for name, tc := range map[string]struct {
		lines []string
		want  []string
	}{
		"a date in a timed series is that whole day": {[]string{"DTSTART;TZID=Europe/Berlin:20261201T100000", "RRULE:FREQ=DAILY;UNTIL=20261203"}, []string{"01 10:00", "02 10:00", "03 10:00"}},
		"a wall time":                           {[]string{"DTSTART;TZID=America/New_York:20261201T100000", "RRULE:FREQ=DAILY;UNTIL=20261202T100000"}, []string{"01 16:00", "02 16:00"}},
		"an instant in an all-day series":       {[]string{"DTSTART;VALUE=DATE:20261201", "RRULE:FREQ=DAILY;UNTIL=20261202T230000Z"}, []string{"01", "02", "03"}},
		"a date in an all-day series":           {[]string{"DTSTART;VALUE=DATE:20261201", "RRULE:FREQ=DAILY;UNTIL=20261202"}, []string{"01", "02"}},
		"an unreadable one leaves the instance": {[]string{"DTSTART;VALUE=DATE:20261201", "RRULE:FREQ=DAILY;UNTIL=soon"}, []string{"01"}},
	} {
		f := parse(t, file(append([]string{"X-WR-TIMEZONE:Europe/Berlin"}, vevent(append([]string{"UID:s"}, tc.lines...)...))...), Options{})
		if got := days(t, f.Events, "Europe/Berlin"); strings.Join(got, ",") != strings.Join(tc.want, ",") {
			t.Errorf("%s: %v, want %v", name, got, tc.want)
		}
	}
}

func TestDates(t *testing.T) {
	// An all-day series with a cancelled day, a named one added, a period's start.
	e := one(t, Options{}, "UID:s", "DTSTART;VALUE=DATE:20261201", "RRULE:FREQ=DAILY;COUNT=3", "EXDATE;VALUE=DATE:20261202", "RDATE;VALUE=DATE:20261224")
	equal(t, days(t, []model.SourceEvent{e}, "UTC"), "01", "03", "24")
	// Dates alone: the start counts too.
	e = one(t, Options{}, "UID:s", "DTSTART:20261201T100000Z", "RDATE;VALUE=PERIOD:20261205T100000Z/PT1H,20261207T120000Z/PT1H")
	equal(t, days(t, []model.SourceEvent{e}, "UTC"), "01 10:00", "05 10:00", "07 12:00")
	// A date excluded from a timed series means that day's instance.
	e = one(t, Options{}, "UID:s", "DTSTART;TZID=Europe/Berlin:20261201T100000", "RRULE:FREQ=DAILY;COUNT=3", "EXDATE;VALUE=DATE:20261202")
	equal(t, days(t, []model.SourceEvent{e}, "Europe/Berlin"), "01 10:00", "03 10:00")
	// Exclusions without a rule make no series.
	if e = one(t, Options{}, "UID:s", "DTSTART:20261201T100000Z", "EXDATE:20261202T100000Z"); e.Recurrence != nil {
		t.Fatalf("%v", e.Recurrence)
	}
}

func TestExceptions(t *testing.T) {
	master := vevent("UID:s", "DTSTART;TZID=Europe/Berlin:20261201T100000", "RRULE:FREQ=DAILY;COUNT=3")
	for name, exception := range map[string]string{
		"cancelled":                      vevent("UID:s", "RECURRENCE-ID:20261202T090000Z", "STATUS:CANCELLED"),
		"cancelled, named by a date":     vevent("UID:s", "RECURRENCE-ID;VALUE=DATE:20261202", "STATUS:CANCELLED"),
		"cancelled, in another zone":     vevent("UID:s", "RECURRENCE-ID;TZID=America/New_York:20261202T040000", "STATUS:CANCELLED"),
		"cancelled, before its revision": vevent("UID:s", "SEQUENCE:2", "RECURRENCE-ID:20261202T090000Z", "STATUS:CANCELLED") + "\r\n" + vevent("UID:s", "SEQUENCE:1", "RECURRENCE-ID:20261202T090000Z", "DTSTART:20261202T090000Z"),
	} {
		// In either order: a file need not put the series first.
		for _, data := range [][]byte{file(master, exception), file(exception, master)} {
			if got := days(t, parse(t, data, Options{}).Events, "Europe/Berlin"); strings.Join(got, ",") != "01 10:00,03 10:00" {
				t.Errorf("%s: %v", name, got)
			}
		}
	}
	// An instance moved on its own, its series outside the file, still shows.
	equal(t, days(t, parse(t, file(vevent("UID:x", "RECURRENCE-ID:20261202T090000Z", "DTSTART:20261203T090000Z")), Options{}).Events, "UTC"), "03 09:00")
	// An all-day series names its instances by date, whatever the exception says.
	f := parse(t, file(vevent("UID:d", "DTSTART;VALUE=DATE:20261201", "RRULE:FREQ=DAILY;COUNT=2"),
		vevent("UID:d", "RECURRENCE-ID:20261202T000000Z", "STATUS:CANCELLED")), Options{})
	equal(t, days(t, f.Events, "UTC"), "01")
}

func TestOneEventPerID(t *testing.T) {
	f := parse(t, file(vevent("UID:a", "SEQUENCE:3", "SUMMARY:new", "DTSTART:20261201T100000Z"), vevent("UID:a", "SEQUENCE:1", "SUMMARY:old", "DTSTART:20261201T100000Z")), Options{})
	if len(f.Events) != 1 || f.Events[0].Title != "new" {
		t.Fatalf("%+v", f.Events)
	}
	// Without a UID an event is named by its start and title, the same at every read.
	lines := []string{"SUMMARY:x", "DTSTART:20261201T100000Z"}
	if a, b := one(t, Options{}, lines...), one(t, Options{}, lines...); a.ProviderID == "" || a.ProviderID != b.ProviderID {
		t.Fatalf("%q %q", a.ProviderID, b.ProviderID)
	}
	if e := one(t, Options{}, "UID:"+strings.Repeat("u", 5000), "DTSTART:20261201T100000Z"); len(e.ProviderID) > 100 {
		t.Fatalf("a long UID is %d bytes", len(e.ProviderID))
	}
}

func TestAnswers(t *testing.T) {
	me := Options{Self: []string{"Ada@Example.com"}}
	att := func(s string) string { return "ATTENDEE;CN=Ada;PARTSTAT=" + s + ":MAILTO:ada@example.com" }
	for lines, want := range map[string]string{
		att("ACCEPTED"): calendar.ResponseAccepted, att("TENTATIVE"): calendar.ResponseTentative, att("NEEDS-ACTION"): calendar.ResponseNeedsAction,
		att("ACCEPTED") + "\r\nORGANIZER:mailto:ada@example.com": calendar.ResponseNone,
		"ATTENDEE;PARTSTAT=ACCEPTED:mailto:bob@example.com":      calendar.ResponseNone,
		"STATUS:TENTATIVE": calendar.ResponseTentative, "X-MICROSOFT-CDO-BUSYSTATUS:TENTATIVE": calendar.ResponseTentative,
	} {
		if e := one(t, me, "UID:a", "DTSTART:20261201T100000Z", lines); e.Response != want || e.Declined {
			t.Errorf("%q: %s", lines, e.Response)
		}
	}
	if e := one(t, me, "UID:a", "DTSTART:20261201T100000Z", att("DECLINED")); !e.Declined {
		t.Fatal("declined is not")
	}
	// A link does not say whose it is.
	if e := one(t, Options{}, "UID:a", "DTSTART:20261201T100000Z", att("DECLINED")); e.Declined || e.Response != calendar.ResponseNone {
		t.Fatalf("%+v", e)
	}
	if e := one(t, me, "UID:a", "DTSTART:20261201T100000Z", "X-MICROSOFT-CDO-BUSYSTATUS:OOF"); e.Kind != calendar.KindOutOfOffice {
		t.Fatalf("%+v", e)
	}
}

func TestMeetingLinks(t *testing.T) {
	for lines, want := range map[string]string{
		"X-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.microsoft.com/l/a": "https://teams.microsoft.com/l/a",
		"X-GOOGLE-CONFERENCE:https://meet.google.com/abc":                  "https://meet.google.com/abc",
		"LOCATION:https://us02web.zoom.us/j/1":                             "https://us02web.zoom.us/j/1",
		"DESCRIPTION:Join: https://acme.webex.com/meet/ada\\nthanks":       "https://acme.webex.com/meet/ada",
		"DESCRIPTION:See https://example.com/agenda":                       "",
	} {
		if e := one(t, Options{}, "UID:a", "DTSTART:20261201T100000Z", lines); e.ConferenceURL != want {
			t.Errorf("%s: %q", lines, e.ConferenceURL)
		}
	}
	e := one(t, Options{}, "UID:a", "DTSTART:20261201T100000Z", "URL:https://example.com/e/1")
	if e.HTMLLink != "https://example.com/e/1" {
		t.Fatalf("%q", e.HTMLLink)
	}
	if e = one(t, Options{}, "UID:a", "DTSTART:20261201T100000Z", "URL:https://zoom.us/j/1"); e.HTMLLink != "" || e.ConferenceURL != "https://zoom.us/j/1" {
		t.Fatalf("%+v", e)
	}
}

func TestBusyOnly(t *testing.T) {
	ev := func(id, title string) string { return vevent("UID:"+id, "DTSTART:20261201T100000Z", "SUMMARY:"+title) }
	f := parse(t, file(ev("1", "Busy"), ev("2", "Tentative"), ev("3", "Away")), Options{})
	if !f.BusyOnly || !f.Events[0].BusyOnly || f.Events[0].Title != "" {
		t.Fatalf("%+v", f)
	}
	for _, data := range [][]byte{file(ev("1", "Busy"), ev("2", "Busy")), file(ev("1", "Busy"), ev("2", "Busy"), ev("3", "Lunch"))} {
		if f = parse(t, data, Options{}); f.BusyOnly || f.Events[0].Title != "Busy" {
			t.Fatalf("%+v", f)
		}
	}
}

func TestDropped(t *testing.T) {
	f := parse(t, file(vevent("UID:1"), vevent("UID:2", "DTSTART:tomorrow"), vevent("UID:3", "DTSTART:99991231T100000Z"), vevent("UID:4", "DTSTART:20261201T100000Z"),
		"BEGIN:VTODO\r\nUID:5\r\nEND:VTODO"), Options{})
	if len(f.Events) != 1 || f.Dropped != 3 {
		t.Fatalf("%+v", f)
	}
	// An alarm's own lines are not the event's.
	e := one(t, Options{}, "UID:a", "DTSTART:20261201T100000Z", "BEGIN:VALARM", "DESCRIPTION:Reminder", "END:VALARM", "SUMMARY:x")
	if e.Description != "" || e.Title != "x" {
		t.Fatalf("%+v", e)
	}
}

func FuzzParse(f *testing.F) {
	f.Add(file(vevent("UID:s", "DTSTART;TZID=W. Europe Standard Time:20261201T100000", "RRULE:FREQ=WEEKLY;UNTIL=20261222", "EXDATE:20261208")))
	f.Add(file(vevent("UID:s", "DTSTART;VALUE=DATE:20261201", "DURATION:P1W", "RECURRENCE-ID:20261201")))
	f.Add(file("BEGIN:VTIMEZONE\r\nTZID:x\r\nBEGIN:STANDARD\r\nTZOFFSETTO:+0530\r\nEND:STANDARD\r\nEND:VTIMEZONE", vevent("DTSTART;TZID=x:20261201T100000")))
	f.Fuzz(func(t *testing.T, data []byte) {
		got, err := Parse(data, Options{Zone: "Europe/Berlin", Self: []string{"a@b.c"}})
		if err != nil {
			return
		}
		seen := map[string]bool{}
		for _, e := range got.Events {
			if e.ProviderID == "" || seen[e.ProviderID] {
				t.Fatalf("id %q empty or twice", e.ProviderID)
			}
			seen[e.ProviderID] = true
		}
		w := model.Window{From: time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC), To: time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)}
		occ, err := expand.Expand(uuid.New(), got.Events, w, 1000)
		if err != nil {
			return
		}
		for _, o := range occ {
			if e := calendar.ValidateEvent(o.Event); e != nil {
				t.Fatalf("an event the database refuses: %v\n%+v", e, o.Event)
			}
		}
	})
}

// A file may come from anyone: a rule that would hang the library or fill the memory leaves the event's own instance.
func TestHostileRules(t *testing.T) {
	many := strings.TrimSuffix(strings.Repeat("1,2,3,4,5,6,7,8,9,", 300), ",")
	for name, r := range map[string]string{
		"an hour never reached": "FREQ=HOURLY;INTERVAL=24;BYHOUR=5", "every second": "FREQ=SECONDLY", "every minute": "FREQ=MINUTELY;INTERVAL=5",
		"a product of times": "FREQ=DAILY;BYHOUR=1,2,3,4,5,6,7,8;BYMINUTE=1,2,3,4,5,6,7,8", "no such day": "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30",
		"no step": "FREQ=DAILY;INTERVAL=0", "a huge step": "FREQ=DAILY;INTERVAL=999999999999", "out of range": "FREQ=DAILY;BYHOUR=77", "twice": "FREQ=DAILY;FREQ=DAILY",
		"unknown": "FREQ=DAILY;BYEASTER=1", "no frequency": "COUNT=3", "nonsense": "FREQ=DAILY;BYDAY=XX",
	} {
		start := time.Now()
		e := one(t, Options{}, "UID:s", "DTSTART:20261201T090000Z", "RRULE:"+r)
		if got := days(t, []model.SourceEvent{e}, "UTC"); strings.Join(got, ",") != "01 09:00" || e.Recurrence != nil {
			t.Errorf("%s: %v %v", name, e.Recurrence, got)
		}
		if d := time.Since(start); d > time.Second {
			t.Errorf("%s took %v", name, d)
		}
	}
	// Repeats are one value, and an ordinary rule keeps its lists.
	e := one(t, Options{}, "UID:s", "DTSTART:20261201T010000Z", "RRULE:FREQ=DAILY;COUNT=3;BYHOUR="+many)
	if len(e.Recurrence) != 1 || e.Recurrence[0] != "RRULE:FREQ=DAILY;COUNT=3;BYHOUR=1,2,3,4,5,6,7,8,9" {
		t.Fatalf("%v", e.Recurrence)
	}
	e = one(t, Options{}, "UID:s", "DTSTART:20261201T090000Z", "RRULE:FREQ=MONTHLY;BYDAY=-1FR,2TU;WKST=SU;INTERVAL=2")
	if len(e.Recurrence) != 1 || e.Recurrence[0] != "RRULE:FREQ=MONTHLY;BYDAY=-1FR,2TU;WKST=SU;INTERVAL=2" {
		t.Fatalf("%v", e.Recurrence)
	}
}

func TestHostileDescription(t *testing.T) {
	start := time.Now()
	e := one(t, Options{}, "UID:a", "DTSTART:20261201T090000Z", "DESCRIPTION:</b>"+strings.Repeat("<a", 4<<20))
	if len(e.Description) > calendar.MaxDescriptionBytes || time.Since(start) > 2*time.Second {
		t.Fatalf("%d bytes in %v", len(e.Description), time.Since(start))
	}
}

// Instants in an all-day series name the day they fall on where the calendar lives.
func TestAllDaySeriesWithInstants(t *testing.T) {
	f := parse(t, file("X-WR-TIMEZONE:Europe/Berlin", vevent("UID:s", "DTSTART;VALUE=DATE:20261201", "RRULE:FREQ=DAILY;COUNT=4", "EXDATE:20261201T230000Z"),
		vevent("UID:s", "RECURRENCE-ID:20261202T230000Z", "STATUS:CANCELLED")), Options{})
	equal(t, days(t, f.Events, "Europe/Berlin"), "01", "04")
}

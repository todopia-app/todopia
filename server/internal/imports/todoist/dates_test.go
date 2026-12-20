package todoist

import (
	"testing"
	"time"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/task"
)

var sunday = date(2026, 12, 20) // the file's day

// text is a reading as "2026-11-26", "2026-11-26 17:45" or an instant, then its rule; "" when it was not read.
func text(r reading, ok bool) string {
	if !ok {
		return ""
	}
	out := r.day.Format(time.DateOnly)
	if !r.instant.IsZero() {
		out = r.instant.Format(time.RFC3339)
	} else if r.timed {
		out += " " + date(2000, 1, 1).Add(time.Duration(r.minute)*time.Minute).Format("15:04")
	}
	if r.rule != "" {
		out += " " + r.rule
	}
	return out
}

func TestReadDate(t *testing.T) {
	cases := []struct {
		lang, in, want string
		assumed        bool
	}{
		{"en", "2026-11-15", "2026-11-15", false},
		{"en", "2026-11-15T09:30:00", "2026-11-15 09:30", false},
		{"en", "2026-11-15T09:30:00.123456", "2026-11-15 09:30", false},
		{"en", "2026-11-15T09:30", "2026-11-15 09:30", false},
		{"en", "2026-11-15T09:30:00.123456Z", "2026-11-15T09:30:00Z", false},
		{"en", "2026-11-15T09:30:00+02:00", "2026-11-15T07:30:00Z", false},
		{"en", "2026-11-15 17:45", "2026-11-15 17:45", false},
		{"en", "Nov 26 2027", "2027-11-26", false},
		{"en", "26th Nov, 2027 at 4:30 PM", "2027-11-26 16:30", false},
		{"en", "Nov 26", "2026-11-26", true},
		{"en", "  nov   26 @ 13:00", "2026-11-26 13:00", true},
		{"en", "Nov 26 12am", "2026-11-26 00:00", true},
		{"en", "Nov 26 at 12pm", "2026-11-26 12:00", true},
		{"en", "Nov 26 at noon", "2026-11-26 12:00", true},
		{"pt", "nov 20", "2026-11-20", true},
		{"pt_BR", "20 de nov às 9:05", "2026-11-20 09:05", true},
		{"de", "21 Okt.", "2026-10-21", true},
		{"de", "3. März 2027 um 8:00", "2027-03-03 08:00", false},
		{"de", "3 Sept.", "2026-09-03", true},
		{"fr", "1er déc. à 18:00", "2026-12-01 18:00", true},
		{"es", "3 sept 2027 a las 7:00", "2027-09-03 07:00", false},
		{"it", "2 gen 2027 alle ore 7:00", "2027-01-02 07:00", false},
		{"nl", "4 mrt 2027 om 7:00", "2027-03-04 07:00", false},
		{"sv", "5 maj 2027 kl. 7:00", "2027-05-05 07:00", false},
		{"da", "5 okt", "2026-10-05", true},
		{"nb", "5 des", "2026-12-05", true},
		{"fi", "5 marras klo 7:00", "2026-11-05 07:00", true},
		{"pl", "5 paź o 7:00", "2026-10-05 07:00", true},
		{"ru", "26 окт 17:45", "2026-10-26 17:45", true},
		{"ru", "28 ноября 2027", "2027-11-28", false},
		{"ru", "9 мая 2027 в 10:00", "2027-05-09 10:00", false},
		{"ja", "11月26日", "2026-11-26", true},
		{"ja", "2027年1月5日 9:00", "2027-01-05 09:00", false},
		{"ko", "11월 26일", "2026-11-26", true},
		{"en", "today", "2026-12-20", true},
		{"en", "tomorrow at 9am", "2026-12-21 09:00", true},
		{"en", "yesterday", "2026-12-19", true},
		{"en", "in 1 day", "2026-12-21", true},
		{"en", "in 25 days at 19:00", "2027-01-14 19:00", true},
		{"en", "63 days ago at 09:30", "2026-10-18 09:30", true},

		// This January or the next one: the file does not say (spec §4).
		{"en", "Jan 5", "", false},
		{"en", "Jan 5 2027", "2027-01-05", false},
		{"en", "Jun 20", "2026-06-20", true}, // 183 days before
		{"en", "Jun 19", "", false},

		{"en", "", "", false},
		{"en", "monday", "", false},
		{"en", "17:45", "", false},
		{"en", "Nov 31", "", false},
		{"en", "Nov 26 25:00", "", false},
		{"en", "Nov 26 13pm", "", false},
		{"en", "Nov 26 Dec 1", "", false},
		{"en", "Nov 2027", "", false},
		{"en", "26/11/2027", "", false},
		{"en", "13月1日", "", false},
		{"en", "ju 5", "", false},
		{"fr", "5 jui", "", false}, // juin or juillet
		{"en", "5 мая", "", false}, // another language than the row's
	}
	for _, c := range cases {
		got, ok := reader{lang: c.lang, today: sunday, relative: true}.read(c.in)
		equal(t, c.lang+" "+c.in, []any{text(got, ok), got.assumed}, []any{c.want, c.assumed})
	}
}

// TestReadDateWithoutDay: a file of an unknown day gives only what needs none.
func TestReadDateWithoutDay(t *testing.T) {
	for in, want := range map[string]string{"Nov 26 2027": "2027-11-26", "Nov 26": "", "tomorrow": "", "every day": ""} {
		got, ok := reader{lang: "en", relative: true}.read(in)
		equal(t, in, text(got, ok), want)
	}
}

func TestReadRepeat(t *testing.T) {
	for in, want := range map[string]string{
		"every day":                "2026-12-20 FREQ=DAILY",
		"Everyday at 9am":          "2026-12-20 09:00 FREQ=DAILY",
		"daily":                    "2026-12-20 FREQ=DAILY",
		"every weekday":            "2026-12-21 FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
		"ev workday @ 8:00":        "2026-12-21 08:00 FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
		"Every Sunday at 10am":     "2026-12-20 10:00 FREQ=WEEKLY;BYDAY=SU",
		"every fri, mon":           "2026-12-21 FREQ=WEEKLY;BYDAY=MO,FR",
		"every monday and friday":  "2026-12-21 FREQ=WEEKLY;BYDAY=MO,FR",
		"every 1st":                "2027-01-01 FREQ=MONTHLY;BYMONTHDAY=1",
		"every 20":                 "2026-12-20 FREQ=MONTHLY;BYMONTHDAY=20",
		"every 3rd tuesday at 4pm": "2027-01-19 16:00 FREQ=MONTHLY;BYDAY=3TU",
		"every last fri":           "2026-12-25 FREQ=MONTHLY;BYDAY=-1FR",
		"every 14 jan":             "2027-01-14 FREQ=YEARLY;BYMONTHDAY=14;BYMONTH=1",
		"every Jan 14th":           "2027-01-14 FREQ=YEARLY;BYMONTHDAY=14;BYMONTH=1",
	} {
		got, ok := reader{lang: "pt", today: sunday}.read(in) // repeats are read in English whatever the row's language
		equal(t, in, text(got, ok), want)
		equal(t, in+" is assumed", got.assumed, true)
		if _, err := recurrence.Parse(got.rule); err != nil {
			t.Errorf("%s: %v", in, err)
		}
	}
}

// TestRepeatLeft: a repeat whose text does not name its dates is never turned into another one.
func TestRepeatLeft(t *testing.T) {
	for _, in := range []string{
		"every week", "every month", "every month @ 13:00", "every year", "every 2 weeks", "every other fri", "every 3 days", "every quarter", "every! day", "ev! 3 days",
		"after 10 days", "weekly", "monthly", "yearly", "quarterly", "every 31", "every 29th", "every 0", "every 2, 15, 27", "every 5th monday", "every second monday",
		"every 3rd workday", "every 29 feb", "every 30 feb", "every 14 jan, 14 apr", "every monday until aug 3", "every day starting 2027-01-01", "every 12 hours",
		"every and", "every mon 25:00", "every last day",
	} {
		if got, ok := (reader{lang: "en", today: sunday, relative: true}).read(in); ok {
			t.Errorf("%s was read as %s", in, text(got, ok))
		}
		if !isRepeat(in) {
			t.Errorf("%s is not taken for a repeat", in)
		}
	}
	for _, in := range []string{"Nov 26", "evening", "elke woensdag", "everest", "dailyish"} {
		if isRepeat(in) {
			t.Errorf("%s is taken for a repeat", in)
		}
	}
}

func TestSchedule(t *testing.T) {
	get := func(pairs ...string) model.Task {
		t.Helper()
		return one(t, item("a", append([]string{"DATE_LANG", "en"}, pairs...)...)).Tasks[0]
	}
	day := func(y int, m time.Month, d int) *task.Date { return &task.Date{Year: y, Month: m, Day: d} }
	check := func(what string, got model.Task, want model.Schedule, changes ...string) {
		t.Helper()
		g := got.Schedule
		for _, p := range [][2]*task.Date{{g.StartDate, want.StartDate}, {g.EndDate, want.EndDate}} {
			if (p[0] == nil) != (p[1] == nil) || p[0] != nil && *p[0] != *p[1] {
				t.Errorf("%s: date %v, want %v", what, p[0], p[1])
			}
		}
		g.StartDate, g.EndDate, want.StartDate, want.EndDate = nil, nil, nil, nil
		equal(t, what, g, want)
		equal(t, what+": changes", notes(got.Changes), append([]string{}, changes...))
	}

	nine := time.Date(2027, 1, 5, 8, 0, 0, 0, time.UTC) // 09:00 in Berlin
	check("none", get("TIMEZONE", "Europe/Berlin"), model.Schedule{Kind: task.ScheduleNone})
	check("all day", get("DATE", "2027-01-05", "TIMEZONE", "Europe/Berlin"), model.Schedule{Kind: task.ScheduleAllDay, StartDate: day(2027, 1, 5), EndDate: day(2027, 1, 5)})
	check("timed in the account's zone", get("DATE", "Jan 5 2027 9am", "TIMEZONE", "Europe/Berlin"),
		model.Schedule{Kind: task.ScheduleTimed, Start: nine, End: nine, Zone: "Europe/Berlin", NoDuration: true})
	check("with a length", get("DATE", "Jan 5 2027 9am", "TIMEZONE", "Europe/Berlin", "DURATION", "45", "DURATION_UNIT", "minute"),
		model.Schedule{Kind: task.ScheduleTimed, Start: nine, End: nine.Add(45 * time.Minute), Zone: "Europe/Berlin"})
	check("a length without its unit", get("DATE", "Jan 5 2027 9am", "TIMEZONE", "Europe/Berlin", "DURATION", "45"),
		model.Schedule{Kind: task.ScheduleTimed, Start: nine, End: nine.Add(45 * time.Minute), Zone: "Europe/Berlin"})
	check("a length of nothing", get("DATE", "Jan 5 2027 9am", "TIMEZONE", "Europe/Berlin", "DURATION", "0"),
		model.Schedule{Kind: task.ScheduleTimed, Start: nine, End: nine, Zone: "Europe/Berlin", NoDuration: true})
	wall := time.Date(2027, 1, 5, 9, 0, 0, 0, time.UTC)
	check("without a zone: the wall clock", get("DATE", "Jan 5 2027 9am"), model.Schedule{Kind: task.ScheduleTimed, Start: wall, End: wall, Floating: true, NoDuration: true})
	check("an instant", get("DATE", "2027-01-05T08:00:00Z", "TIMEZONE", "Europe/Berlin"),
		model.Schedule{Kind: task.ScheduleTimed, Start: nine, End: nine, Zone: "Europe/Berlin", NoDuration: true})
	check("days", get("DATE", "2027-01-30", "DURATION", "3", "DURATION_UNIT", "day"), model.Schedule{Kind: task.ScheduleAllDay, StartDate: day(2027, 1, 30), EndDate: day(2027, 2, 1)})
	check("minutes of a day", get("DATE", "2027-01-30", "DURATION", "30", "DURATION_UNIT", "minute"),
		model.Schedule{Kind: task.ScheduleAllDay, StartDate: day(2027, 1, 30), EndDate: day(2027, 1, 30)}, "duration_dropped 30 minute")
	check("an unreadable length", get("DURATION", "1h"), model.Schedule{Kind: task.ScheduleNone}, "duration_dropped 1h")

	// The file's day is the one of the row's zone: noon in UTC is already the 21st on Kiritimati.
	check("tomorrow", get("DATE", "tomorrow", "TIMEZONE", "Pacific/Kiritimati"),
		model.Schedule{Kind: task.ScheduleAllDay, StartDate: day(2026, 12, 22), EndDate: day(2026, 12, 22)}, "date_assumed tomorrow → 2026-12-22")

	// A row without a zone takes the day of the account's, as another row said it.
	s := one(t, item("a", "TIMEZONE", "Pacific/Kiritimati"), item("b", "DATE", "tomorrow", "DATE_LANG", "en"))
	equal(t, "the account's day", *titled(t, s, "b").Schedule.StartDate, task.Date{Year: 2026, Month: 12, Day: 22})

	left := get("DATE", "volgende week")
	check("unread", left, model.Schedule{Kind: task.ScheduleNone}, "date_kept volgende week")
	equal(t, "kept as text", left.Description, "Todoist date: volgende week")
}

package todoist

import (
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/task"
)

// A DATE cell is text for a person ("Nov 26", "26 окт 17:45", "every friday at
// 4pm"), read whole or not at all (spec §4).

// maxYearless is how far from the file's day a date without a year may fall.
// Within half a year both readings of such a date (this year's, and what was
// once typed) are the same one; further out they differ.
const maxYearless = 183

// reading is a DATE cell that could be read.
type reading struct {
	day     time.Time // the date, as UTC midnight
	timed   bool
	minute  int       // the minute of the day on the wall clock, when timed
	instant time.Time // set instead of both for a time with a UTC offset
	rule    string    // a canonical repeat rule, day being its first date
	assumed bool      // the file's day was needed to read it
}

// reader reads DATE cells of one language against the file's day.
type reader struct {
	lang string
	// today is the file's day as UTC midnight, zero when it is unknown.
	today time.Time
	// relative says whether "tomorrow" means the day after today: not in a backup,
	// whose dates are absolute, so that such a word is one typed long ago.
	relative bool
}

// repeats are how a repeating date starts, in English.
var repeats = regexp.MustCompile(`^(?:(?:every|ev)(?:\s|!)|after\s|(?:everyday|daily|weekly|monthly|quarterly|yearly)\b)`)

func isRepeat(text string) bool { return repeats.MatchString(normal(text)) }

// normal is a cell lower-cased with single spaces.
func normal(text string) string { return strings.ToLower(strings.Join(strings.Fields(text), " ")) }

var instantLayouts = []string{time.RFC3339, "2006-01-02T15:04Z07:00"}
var wallLayouts = []string{"2006-01-02T15:04:05", "2006-01-02T15:04"}

func (r reader) read(text string) (reading, bool) {
	raw := strings.TrimSpace(text)
	for _, layout := range instantLayouts {
		if t, err := time.Parse(layout, raw); err == nil {
			return reading{instant: t.UTC(), timed: true}, true
		}
	}
	for _, layout := range wallLayouts {
		if t, err := time.Parse(layout, raw); err == nil {
			return reading{day: midnight(t), timed: true, minute: t.Hour()*60 + t.Minute()}, true
		}
	}
	day, minute, timed := splitTime(normal(raw))
	out := reading{timed: timed, minute: minute}
	if rest, ok := cutEvery(day); ok {
		if r.today.IsZero() {
			return reading{}, false
		}
		if out.rule, ok = everyRule(rest); !ok {
			return reading{}, false
		}
		rule, err := recurrence.Parse(out.rule)
		if err != nil {
			return reading{}, false
		}
		today := recurrence.DayOf(r.today.Year(), int(r.today.Month()), r.today.Day())
		first, ok := rule.Next(today, today-1)
		y, m, d := first.Civil()
		out.day, out.assumed = date(y, time.Month(m), d), true
		return out, ok
	}
	var ok bool
	if out.day, out.assumed, ok = r.date(day); !ok {
		return reading{}, false
	}
	return out, true
}

func date(y int, m time.Month, d int) time.Time { return time.Date(y, m, d, 0, 0, 0, 0, time.UTC) }

func midnight(t time.Time) time.Time { return date(t.Year(), t.Month(), t.Day()) }

// The time that ends a date: "17:45", "at 4pm", "um 9:30", "@ 13:00". The words
// before it are those of Todoist's languages.
const timeWords = `(?:\s+(?:at|um|à|a las|às|as|alle|alle ore|om|kl\.?|o|в|klo))?(?:\s+|\s+@\s?)`

var (
	clock24 = regexp.MustCompile(`^(.+?)` + timeWords + `(\d{1,2}):(\d{2})$`)
	clock12 = regexp.MustCompile(`^(.+?)` + timeWords + `(\d{1,2})(?::(\d{2}))?\s?(am|pm)$`)
	noon    = regexp.MustCompile(`^(.+?)(?:\s+at\s+|\s+@\s?)noon$`)
)

// splitTime takes the time off the end of a normal text; without a time that
// exists the text comes back whole (and its date will not be read).
func splitTime(s string) (day string, minute int, timed bool) {
	if m := clock12.FindStringSubmatch(s); m != nil {
		h, _ := strconv.Atoi(m[2])
		mi, _ := strconv.Atoi(m[3]) // "" is 0
		if h < 1 || h > 12 || mi > 59 {
			return s, 0, false
		}
		h %= 12
		if m[4] == "pm" {
			h += 12
		}
		return m[1], h*60 + mi, true
	}
	if m := clock24.FindStringSubmatch(s); m != nil {
		h, _ := strconv.Atoi(m[2])
		mi, _ := strconv.Atoi(m[3])
		if h > 23 || mi > 59 {
			return s, 0, false
		}
		return m[1], h*60 + mi, true
	}
	if m := noon.FindStringSubmatch(s); m != nil {
		return m[1], 12 * 60, true
	}
	return s, 0, false
}

var (
	inDays  = regexp.MustCompile(`^in (\d{1,4}) days?$`)
	daysAgo = regexp.MustCompile(`^(\d{1,4}) days? ago$`)
	// cjkDate is 2026年11月26日 and 2026년 11월 26일, the year optional.
	cjkDate = regexp.MustCompile(`^(?:(\d{4})(?:年|년) ?)?(\d{1,2})(?:月|월) ?(\d{1,2})(?:日|일)$`)
	dayWord = regexp.MustCompile(`^(\d{1,2})(?:st|nd|rd|th|er|º|\.)?$`)
)

// date reads a date without its time; assumed says the file's day was needed.
func (r reader) date(s string) (day time.Time, assumed, ok bool) {
	if t, err := time.Parse(time.DateOnly, s); err == nil {
		return t, false, true
	}
	if m := cjkDate.FindStringSubmatch(s); m != nil {
		y, _ := strconv.Atoi(m[1]) // "" is 0: no year
		mo, _ := strconv.Atoi(m[2])
		d, _ := strconv.Atoi(m[3])
		return r.resolve(y, mo, d)
	}
	if n, found := relativeDays(s); found {
		if !r.relative || r.today.IsZero() {
			return time.Time{}, false, false
		}
		return r.today.AddDate(0, 0, n), true, true
	}
	y, mo, d, found := namedDate(s, r.lang)
	if !found {
		return time.Time{}, false, false
	}
	return r.resolve(y, mo, d)
}

func relativeDays(s string) (int, bool) {
	switch s {
	case "today":
		return 0, true
	case "tomorrow":
		return 1, true
	case "yesterday":
		return -1, true
	}
	if m := inDays.FindStringSubmatch(s); m != nil {
		n, _ := strconv.Atoi(m[1])
		return n, true
	}
	if m := daysAgo.FindStringSubmatch(s); m != nil {
		n, _ := strconv.Atoi(m[1])
		return -n, true
	}
	return 0, false
}

// resolve checks a date and gives one without a year (0) the year of the
// file's day, when it then falls within maxYearless days of it.
func (r reader) resolve(y, m, d int) (day time.Time, assumed, ok bool) {
	if y == 0 {
		if r.today.IsZero() {
			return time.Time{}, false, false
		}
		y, assumed = r.today.Year(), true
	}
	day = date(y, time.Month(m), d)
	if m < 1 || m > 12 || day.Day() != d || int(day.Month()) != m {
		return time.Time{}, false, false
	}
	if assumed && day.Sub(r.today).Abs() > maxYearless*24*time.Hour {
		return time.Time{}, false, false
	}
	return day, assumed, true
}

// namedDate reads a day, a month by name and maybe a four-digit year, in any
// order ("26 Nov 2027", "nov 20", "20 de nov", "21 Okt."); y is 0 without one.
func namedDate(s, lang string) (y, m, d int, ok bool) {
	for _, w := range strings.Fields(strings.ReplaceAll(s, ",", " ")) {
		if w == "de" || w == "del" || w == "of" {
			continue
		}
		if n := dayWord.FindStringSubmatch(w); n != nil && d == 0 {
			d, _ = strconv.Atoi(n[1])
			continue
		}
		if t, err := time.Parse("2006", w); err == nil && y == 0 {
			y = t.Year()
			continue
		}
		if n := monthOf(w, lang); n != 0 && m == 0 {
			m = n
			continue
		}
		return 0, 0, 0, false
	}
	return y, m, d, d != 0 && m != 0
}

// months are the names of the months, January first, in Todoist's languages
// that write them as words: the form used in a date, others after "|".
var months = map[string]string{
	"en": "january february march april may june july august september october november december",
	"de": "januar|jänner februar märz|mrz april mai juni juli august september oktober november dezember",
	"fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre",
	"es": "enero febrero marzo abril mayo junio julio agosto septiembre|setiembre octubre noviembre diciembre",
	"pt": "janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro",
	"it": "gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre",
	"nl": "januari februari maart|mrt april mei juni juli augustus september oktober november december",
	"sv": "januari februari mars april maj juni juli augusti september oktober november december",
	"da": "januar februar marts april maj juni juli august september oktober november december",
	"nb": "januar februar mars april mai juni juli august september oktober november desember",
	"fi": "tammikuuta helmikuuta maaliskuuta huhtikuuta toukokuuta kesäkuuta heinäkuuta elokuuta syyskuuta lokakuuta marraskuuta joulukuuta",
	"pl": "stycznia|styczeń lutego|luty marca|marzec kwietnia|kwiecień maja czerwca|czerwiec lipca|lipiec sierpnia|sierpień września|wrzesień października|październik listopada grudnia|grudzień",
	"ru": "января|январь февраля|февраль марта апреля|апрель мая|май июня|июнь июля|июль августа сентября|сентябрь октября|октябрь ноября|ноябрь декабря|декабрь",
}

// monthOf is the month a word names in a language (English when the language
// has no names here): a whole name, or at least its first three letters when no
// other month starts so. 0 for none.
func monthOf(word, lang string) int {
	lang, _, _ = strings.Cut(strings.ReplaceAll(strings.ToLower(lang), "-", "_"), "_")
	names, ok := months[lang]
	if !ok {
		names = months["en"]
	}
	word = strings.TrimSuffix(word, ".")
	short := len([]rune(word)) < 3
	found := 0
	for i, forms := range strings.Fields(names) {
		for _, name := range strings.Split(forms, "|") {
			switch {
			case name == word:
				return i + 1
			case short || !strings.HasPrefix(name, word) || found == i+1:
			case found != 0:
				return 0
			default:
				found = i + 1
			}
		}
	}
	return found
}

// cutEvery takes the "every" off a repeat that counts from its dates; "daily"
// and "everyday" are "every day". An "every!" counts from the completion, whose
// next date the file does not say.
func cutEvery(s string) (string, bool) {
	if s == "daily" || s == "everyday" {
		return "day", true
	}
	if rest, ok := strings.CutPrefix(s, "every "); ok {
		return rest, true
	}
	return strings.CutPrefix(s, "ev ")
}

var weekdays = map[string]string{
	"mon": "MO", "monday": "MO", "tue": "TU", "tues": "TU", "tuesday": "TU", "wed": "WE", "weds": "WE", "wednesday": "WE",
	"thu": "TH", "thur": "TH", "thurs": "TH", "thursday": "TH", "fri": "FR", "friday": "FR", "sat": "SA", "saturday": "SA", "sun": "SU", "sunday": "SU",
}

// ordinals of a weekday in its month. "second" is not among them: "every second
// monday" may as well be every other one.
var ordinals = map[string]string{"1st": "1", "first": "1", "2nd": "2", "3rd": "3", "4th": "4", "last": "-1"}

// maxMonthDay is the last day every month has: what Todoist does with the 31st
// in a shorter month is not documented.
const maxMonthDay = 28

// everyRule is the rule of a repeat whose text names every date it falls on. An
// interval ("2 weeks", "month", "other friday") does not: it counts from a date
// the file does not say.
func everyRule(s string) (string, bool) {
	switch s {
	case "day":
		return "FREQ=DAILY", true
	case "weekday", "workday":
		return "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", true
	}
	var words []string
	for _, w := range strings.Fields(strings.ReplaceAll(s, ",", " ")) {
		if w != "and" {
			words = append(words, w)
		}
	}
	if len(words) == 0 {
		return "", false
	}
	if !slices.ContainsFunc(words, func(w string) bool { return weekdays[w] == "" }) {
		var days []string
		for _, w := range words {
			days = append(days, weekdays[w])
		}
		rule, err := model.CanonicalRule("FREQ=WEEKLY;BYDAY=" + strings.Join(days, ",")) // sorts the days
		return rule, err == nil
	}
	if m := dayWord.FindStringSubmatch(words[0]); len(words) == 1 && m != nil {
		d, _ := strconv.Atoi(m[1])
		return "FREQ=MONTHLY;BYMONTHDAY=" + strconv.Itoa(d), d >= 1 && d <= maxMonthDay
	}
	if len(words) != 2 {
		return "", false
	}
	if n, day := ordinals[words[0]], weekdays[words[1]]; n != "" && day != "" {
		return "FREQ=MONTHLY;BYDAY=" + n + day, true
	}
	y, m, d, ok := namedDate(strings.Join(words, " "), "en")
	leap := m == 2 && d == 29 // falls on no date of a common year
	return "FREQ=YEARLY;BYMONTHDAY=" + strconv.Itoa(d) + ";BYMONTH=" + strconv.Itoa(m), ok && y == 0 && !leap
}

// schedule reads a row's date, length and repeat; what it cannot read stays on
// the task as text. account is the account's zone, whose day the file's day is.
func (r *row) schedule(c cells, p project, account *time.Location) {
	t := &r.task
	t.Schedule = model.Schedule{Kind: task.ScheduleNone}
	length, unit := c.value("DURATION"), strings.ToLower(c.value("DURATION_UNIT"))
	if text := c.text("DATE"); text != "" {
		zone := c.text("TIMEZONE")
		loc, known := planner.LoadZone(zone)
		if !known {
			zone, loc = "", time.UTC
		}
		rd := reader{lang: c.text("DATE_LANG"), relative: !p.backup}
		if !p.asOf.IsZero() {
			rd.today = midnight(p.asOf.In(account))
		}
		got, ok := rd.read(text)
		switch {
		case ok:
			t.Schedule = got.schedule(zone, loc)
			t.Repeat = got.rule
			read := clip(text) + " → " + got.day.Format(time.DateOnly)
			if got.rule != "" {
				r.change(model.CodeRepeatStartAssumed, read)
			} else if got.assumed {
				r.change(model.CodeDateAssumed, read)
			}
		case isRepeat(text):
			r.keep("repeat", text, model.CodeRepeatKept)
		default:
			r.keep("date", text, model.CodeDateKept)
		}
	}
	if length != "" && !setLength(&t.Schedule, length, unit) {
		r.change(model.CodeDurationDropped, clip(strings.TrimSpace(length+" "+unit)))
	}
}

// schedule is the reading as a task's: timed in the account's zone, or on the
// wall clock when the file has no zone (the planner reads it in the user's).
func (g reading) schedule(zone string, loc *time.Location) model.Schedule {
	if !g.timed {
		d := task.Date{Year: g.day.Year(), Month: g.day.Month(), Day: g.day.Day()}
		last := d
		return model.Schedule{Kind: task.ScheduleAllDay, StartDate: &d, EndDate: &last}
	}
	s := model.Schedule{Kind: task.ScheduleTimed, Zone: zone, NoDuration: true}
	switch {
	case !g.instant.IsZero():
		s.Start = g.instant
	default:
		s.Start = time.Date(g.day.Year(), g.day.Month(), g.day.Day(), g.minute/60, g.minute%60, 0, 0, loc).UTC()
		s.Floating = zone == ""
	}
	s.End = s.Start
	return s
}

// maxLength bounds a length's number (the planner bounds the span itself).
const maxLength = 1_000_000

// setLength gives a timed schedule its minutes, or an all-day one its days;
// false when the length is unreadable or of the other kind.
func setLength(s *model.Schedule, length, unit string) bool {
	n, err := strconv.Atoi(length)
	if err != nil || n < 0 || n > maxLength {
		return false
	}
	minutes := unit == "" || unit == "minute"
	switch {
	case n == 0:
		return true
	case s.Kind == task.ScheduleTimed && minutes:
		s.End, s.NoDuration = s.Start.Add(time.Duration(n)*time.Minute), false
		return true
	case s.Kind == task.ScheduleAllDay && unit == "day":
		last := date(s.StartDate.Year, s.StartDate.Month, s.StartDate.Day).AddDate(0, 0, n-1)
		*s.EndDate = task.Date{Year: last.Year(), Month: last.Month(), Day: last.Day()}
		return true
	}
	return false
}

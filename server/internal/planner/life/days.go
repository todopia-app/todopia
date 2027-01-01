package life

import (
	"regexp"
	"time"
)

var dayShape = regexp.MustCompile(`^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$`)

// IsDay reports whether s is a calendar day as the records write one. 2027-02-31 passes, as on the web.
func IsDay(s string) bool { return dayShape.MatchString(s) }

// at is day at midnight UTC; a day beyond its month runs into the next one, as in JavaScript.
func at(day string) time.Time {
	t, err := time.Parse(time.DateOnly, day)
	if err == nil {
		return t
	}
	var y, m, d int
	for i, part := range []*int{&y, &m, &d} {
		from, to := []int{0, 5, 8}[i], []int{4, 7, 10}[i]
		for _, c := range day[from:to] {
			*part = *part*10 + int(c-'0')
		}
	}
	return time.Date(y, time.Month(m), d, 0, 0, 0, 0, time.UTC)
}

// AddDays is the day n days after day, which must be one (IsDay).
func AddDays(day string, n int) string { return at(day).AddDate(0, 0, n).Format(time.DateOnly) }

// DaysBetween is how many days to is after from; both must be days.
func DaysBetween(from, to string) int { return int(at(to).Sub(at(from)) / (24 * time.Hour)) }

// DayOf is the calendar day of t in its own zone.
func DayOf(t time.Time) string { return t.Format(time.DateOnly) }

// Monday is the Monday of day's week.
func Monday(day string) string { return AddDays(day, -(int(at(day).Weekday())+6)%7) }

// MonthDays is how many days the month ("2027-01") has.
func MonthDays(month string) int { return at(month+"-01").AddDate(0, 1, -1).Day() }

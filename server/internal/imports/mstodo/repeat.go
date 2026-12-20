package mstodo

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner/task"
)

// recurrence is Graph's patternedRecurrence. Pattern.Type says which fields mean something; the others hold
// defaults (a month 0, the first of January of the year 1).
type recurrence struct {
	Pattern struct {
		Type       string   `json:"type"`
		Interval   int      `json:"interval"`
		Days       []string `json:"daysOfWeek"`
		DayOfMonth int      `json:"dayOfMonth"`
		Month      int      `json:"month"`
		Index      string   `json:"index"`
		WeekStart  string   `json:"firstDayOfWeek"`
	} `json:"pattern"`
	Range struct {
		Type  string `json:"type"`
		Start string `json:"startDate"`
		End   string `json:"endDate"`
		Count int    `json:"numberOfOccurrences"`
	} `json:"range"`
}

var (
	weekdays = []string{"monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"}
	codes    = []string{"MO", "TU", "WE", "TH", "FR", "SA", "SU"}
	indexes  = map[string]string{"": "1", "first": "1", "second": "2", "third": "3", "fourth": "4", "last": "-1"}
)

func code(day string) string {
	if i := slices.Index(weekdays, strings.ToLower(day)); i >= 0 {
		return codes[i]
	}
	return "?" // no weekday: the rule is refused
}

// rule is the repeat as a canonical rule of planner/recurrence (spec §5), and whether it falls on a day some months
// lack, which are skipped here; false when there is no rule that means the same.
func (r *recurrence) rule(due *task.Date) (rule string, short, ok bool) {
	p := &r.Pattern
	every := max(p.Interval, 1)
	var parts []string
	switch p.Type {
	case "daily":
		parts = []string{"FREQ=DAILY"}
	case "weekly":
		days := make([]string, len(p.Days))
		for i, d := range p.Days {
			days[i] = code(d)
		}
		parts = []string{"FREQ=WEEKLY", "BYDAY=" + strings.Join(days, ",")}
		if p.WeekStart != "" {
			parts = append(parts, "WKST="+code(p.WeekStart))
		} else {
			parts = append(parts, "WKST=SU") // Graph's default
		}
	case "absoluteMonthly":
		day := p.DayOfMonth
		if day == 31 {
			day = -1 // Exchange: the last day of a shorter month
		}
		short = day > 28
		parts = []string{"FREQ=MONTHLY", "BYMONTHDAY=" + strconv.Itoa(day)}
	case "absoluteYearly":
		short = p.Month == 2 && p.DayOfMonth == 29
		parts = []string{"FREQ=YEARLY", "BYMONTHDAY=" + strconv.Itoa(p.DayOfMonth), "BYMONTH=" + strconv.Itoa(p.Month)}
	case "relativeMonthly", "relativeYearly":
		if p.Type == "relativeYearly" {
			if due == nil || int(due.Month) != p.Month {
				return "", false, false
			}
			every *= 12
		}
		on, known := r.ordinal()
		if !known {
			return "", false, false
		}
		parts = []string{"FREQ=MONTHLY", on}
	default:
		return "", false, false
	}
	parts = append(parts, "INTERVAL="+strconv.Itoa(every))
	switch r.Range.Type {
	case "", "noEnd":
	case "endDate":
		parts = append(parts, "UNTIL="+strings.ReplaceAll(r.Range.End, "-", ""))
	default: // a count: whether it counts what is done is not documented
		return "", false, false
	}
	rule, err := model.CanonicalRule(strings.Join(parts, ";"))
	return rule, short && err == nil, err == nil
}

// ordinal is "the second Thursday" as a rule's part: one weekday, or all seven, which is a day of the month.
func (r *recurrence) ordinal() (string, bool) {
	n, known := indexes[r.Pattern.Index]
	days := r.Pattern.Days
	switch {
	case known && len(days) == 1:
		return "BYDAY=" + n + code(days[0]), true
	case known && len(days) == 7:
		return "BYMONTHDAY=" + n, true
	}
	return "", false
}

var units = map[string]string{"daily": "day", "weekly": "week", "absoluteMonthly": "month", "relativeMonthly": "month",
	"absoluteYearly": "year", "relativeYearly": "year"}

// text is the repeat in words, for a person.
func (r *recurrence) text() string {
	p := &r.Pattern
	unit := units[p.Type]
	if unit == "" {
		return "of an unknown kind"
	}
	out := "every " + unit
	if p.Interval > 1 {
		out = fmt.Sprintf("every %d %ss", p.Interval, unit)
	}
	days := make([]string, len(p.Days))
	for i, d := range p.Days {
		if days[i] = d; slices.Contains(weekdays, d) {
			days[i] = strings.ToUpper(d[:1]) + d[1:]
		}
	}
	names := strings.Join(days, ", ")
	switch p.Type {
	case "weekly":
		out += " on " + names
	case "absoluteMonthly":
		out += fmt.Sprintf(" on day %d", p.DayOfMonth)
	case "absoluteYearly":
		out += fmt.Sprintf(" on %d %s", p.DayOfMonth, time.Month(p.Month))
	case "relativeMonthly", "relativeYearly":
		index := p.Index
		if index == "" {
			index = "first"
		}
		out += " on the " + index + " of " + names
		if p.Type == "relativeYearly" {
			out += " in " + time.Month(p.Month).String()
		}
	}
	switch r.Range.Type {
	case "endDate":
		out += " until " + r.Range.End
	case "numbered":
		out += fmt.Sprintf(", %d times from %s", r.Range.Count, r.Range.Start)
	}
	return out
}

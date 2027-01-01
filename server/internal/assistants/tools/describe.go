package tools

import (
	"fmt"
	"strings"

	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/reminder"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

var (
	weekdayShort = [...]string{"", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"}
	weekdayLong  = [...]string{"", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"}
	monthShort   = [...]string{"", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"}
	ordinals     = map[int8]string{1: "first", 2: "second", 3: "third", 4: "fourth", -1: "last"}
	units        = map[recurrence.Freq]string{recurrence.FreqDaily: "day", recurrence.FreqWeekly: "week",
		recurrence.FreqMonthly: "month", recurrence.FreqYearly: "year"}
)

// Describe is a repeat rule in words, as the web's repeat-rules describe says it, in lower case: "every day", "every 2
// weeks on Mon, Wed", "every weekday", "every month on day 3", "every month on the last Friday", "every year on 5 Mar",
// then " after completion" in completion mode and the end (", 3 times", ", until 2027-03-01"). It names only the BY
// parts the rule carries (a rule without them takes its days from the task's start). "" for a rule outside ADR 0017's
// subset (no frequency); the tools' results carry the rule itself beside its words.
func Describe(rule recurrence.Rule, mode pb.RepeatMode) string {
	unit, ok := units[rule.Freq]
	if !ok {
		return ""
	}
	var b strings.Builder
	if rule.Interval > 1 {
		fmt.Fprintf(&b, "every %d %ss", rule.Interval, unit)
	} else {
		b.WriteString("every " + unit)
	}
	switch {
	case rule.Freq == recurrence.FreqWeekly && rule.Interval <= 1 && weekdaysOnly(rule.ByDay):
		b.Reset()
		b.WriteString("every weekday")
	case rule.Freq == recurrence.FreqWeekly && len(rule.ByDay) > 0:
		days := make([]string, len(rule.ByDay))
		for i, d := range rule.ByDay {
			days[i] = weekdayShort[d]
		}
		b.WriteString(" on " + strings.Join(days, ", "))
	case rule.Freq == recurrence.FreqMonthly && rule.Nth != nil:
		fmt.Fprintf(&b, " on the %s %s", ordinals[rule.Nth.N], weekdayLong[rule.Nth.Weekday])
	case rule.Freq == recurrence.FreqMonthly && rule.MonthDay == -1:
		b.WriteString(" on the last day")
	case rule.Freq == recurrence.FreqMonthly && rule.MonthDay > 0:
		fmt.Fprintf(&b, " on day %d", rule.MonthDay)
	case rule.Freq == recurrence.FreqYearly && rule.Month > 0:
		fmt.Fprintf(&b, " on %d %s", rule.MonthDay, monthShort[rule.Month])
	}
	if mode == pb.RepeatMode_REPEAT_MODE_COMPLETION {
		b.WriteString(" after completion")
	}
	switch {
	case rule.Count > 0:
		fmt.Fprintf(&b, ", %s", plural(rule.Count, "time"))
	case rule.Until != nil:
		fmt.Fprintf(&b, ", until %04d-%02d-%02d", rule.Until.Year, rule.Until.Month, rule.Until.Day)
	}
	return b.String()
}

// weekdaysOnly reports whether days is exactly Monday to Friday.
func weekdaysOnly(days []recurrence.Weekday) bool {
	if len(days) != 5 {
		return false
	}
	for i, d := range days {
		if d != recurrence.Monday+recurrence.Weekday(i) {
			return false
		}
	}
	return true
}

// DescribeReminder is a reminder in words, in the numbers the write tools take: a timed task's "at the start", "15
// minutes before", "1 hour 30 minutes before", "2 days 3 hours before"; an all-day task's "on the day at 09:00", "1 day
// before at 17:30" (a 24-hour time on the person's clock). "" for an unknown kind.
func DescribeReminder(r reminder.Reminder) string {
	switch r.Kind {
	case reminder.Timed:
		if r.BeforeMin == 0 {
			return "at the start"
		}
		var parts []string
		for _, p := range []struct {
			n    int
			unit string
		}{{r.BeforeMin / 1440, "day"}, {r.BeforeMin % 1440 / 60, "hour"}, {r.BeforeMin % 60, "minute"}} {
			if p.n > 0 {
				parts = append(parts, plural(p.n, p.unit))
			}
		}
		return strings.Join(parts, " ") + " before"
	case reminder.AllDay:
		day := "on the day"
		if r.DaysBefore > 0 {
			day = plural(r.DaysBefore, "day") + " before"
		}
		return fmt.Sprintf("%s at %02d:%02d", day, r.Minute/60, r.Minute%60)
	}
	return ""
}

// plural is "1 day", "2 days".
func plural(n int, unit string) string {
	if n == 1 {
		return "1 " + unit
	}
	if stem, ok := strings.CutSuffix(unit, "ry"); ok { // category, entry
		return fmt.Sprintf("%d %sries", n, stem)
	}
	return fmt.Sprintf("%d %ss", n, unit)
}

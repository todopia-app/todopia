package ticktick

import (
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/task"
)

// durationRe is an ISO 8601 duration as TickTick writes a reminder: an optional
// sign, P, weeks and days, then T with hours, minutes and whole seconds.
var durationRe = regexp.MustCompile(`^([+-])?P(?:(\d{1,6})W)?(?:(\d{1,6})D)?(?:T(?:(\d{1,6})H)?(?:(\d{1,6})M)?(?:(\d{1,6})S)?)?$`)

var durationUnits = [...]int{7 * 24 * 3600, 24 * 3600, 3600, 60, 1} // seconds of W, D, H, M, S

// parseDuration reads an ISO 8601 duration as signed minutes, seconds rounded to the nearest minute.
func parseDuration(s string) (int, error) {
	m := durationRe.FindStringSubmatch(s)
	if m == nil || strings.HasSuffix(s, "P") || strings.HasSuffix(s, "T") {
		return 0, fmt.Errorf("%q is not an ISO 8601 duration", s)
	}
	secs := 0
	for i, unit := range durationUnits {
		n, _ := strconv.Atoi(m[i+2]) // a part the duration lacks is ""
		secs += n * unit
	}
	minutes := (secs + 30) / 60
	if m[1] == "-" {
		return -minutes, nil
	}
	return minutes, nil
}

// toReminder maps a trigger, in signed minutes from the start (negative is before
// it), to a reminder. A timed one counts minutes before the start; an all-day one
// is measured from the start day's midnight: its day and its minute of that day.
// A trigger after the start comes out negative (for the planner to drop).
func toReminder(minutes int, kind task.ScheduleKind) reminder.Reminder {
	if kind == task.ScheduleTimed {
		return reminder.Reminder{Kind: reminder.Timed, BeforeMin: -minutes}
	}
	days := minutes / 1440
	if minutes%1440 < 0 {
		days--
	}
	return reminder.Reminder{Kind: reminder.AllDay, DaysBefore: -days, Minute: minutes - days*1440}
}

// reminders reads a Reminder cell (one duration per line) for a schedule of the
// given kind: the reminders in canonical order without duplicates, and what was
// dropped, each as a short note. A row without a schedule takes none.
func reminders(cell string, kind task.ScheduleKind) (list []reminder.Reminder, dropped []string) {
	for _, line := range strings.Split(cell, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		minutes, err := parseDuration(line)
		switch {
		case kind == task.ScheduleNone:
			dropped = append(dropped, clip(line)+": no schedule")
		case err != nil:
			dropped = append(dropped, clip(line)+": unreadable")
		default:
			list = append(list, toReminder(minutes, kind))
		}
	}
	slices.SortFunc(list, func(a, b reminder.Reminder) int {
		switch {
		case reminder.Less(a, b):
			return -1
		case reminder.Less(b, a):
			return 1
		}
		return 0
	})
	return slices.Compact(list), dropped
}

// clip shortens a cell's text for a report note.
func clip(s string) string {
	if r := []rune(s); len(r) > 40 {
		return string(r[:40]) + "…"
	}
	return s
}

package tools

import (
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
)

// The write tools' inputs (spec §2): structured values the assistant resolved itself ("tomorrow 6 pm" arrives as
// 2026-12-14T18:00), read here into the planner's types. Each reader is pure and answers what is wrong in words the
// assistant can act on; the caller names the item.

// ScheduleIn is a task's schedule: a day or days (date, end_date), or a time (start, then end or duration_min, else the
// person's default length), local times on the call's zone's clock.
type ScheduleIn struct {
	Date        string `json:"date,omitempty" jsonschema:"An all-day task's day, YYYY-MM-DD."`
	EndDate     string `json:"end_date,omitempty" jsonschema:"An all-day task's last day, when it spans several days."`
	Start       string `json:"start,omitempty" jsonschema:"A task at a time: its start, a local time without an offset, as 2026-12-14T18:00."`
	End         string `json:"end,omitempty" jsonschema:"Its end, as start (at most 14 days later). Give end or duration_min; with neither it lasts the person's default length."`
	DurationMin int    `json:"duration_min,omitempty" jsonschema:"Its length in minutes, instead of end."`
}

// RepeatIn is how a task repeats (ADR 0017): a rule of the planner's subset and its mode.
type RepeatIn struct {
	Rule string `json:"rule" jsonschema:"An RRULE of this subset, its parts in this order: FREQ=DAILY, WEEKLY, MONTHLY or YEARLY; INTERVAL=2-99 (absent for 1); BYDAY (weekly: MO,WE,FR; monthly: one weekday with its ordinal 1-4 or -1, as 2TU or -1FR); BYMONTHDAY (monthly: 1-31 or -1 for the last day; yearly: with BYMONTH); BYMONTH (yearly, 1-12); COUNT=1-999 or UNTIL=YYYYMMDD. Example: FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE."`
	Mode string `json:"mode,omitempty" jsonschema:"due (the default): the dates follow the rule; completion: the next date counts from the day it is done (FREQ, INTERVAL, COUNT and UNTIL only)."`
}

// ReminderIn is one reminder relative to the task's start: minutes before a timed task's, or days before an all-day
// task's day at a time of day.
type ReminderIn struct {
	MinutesBefore *int   `json:"minutes_before,omitempty" jsonschema:"For a task at a time: minutes before its start, 0 (at the start) to 40320 (28 days)."`
	DaysBefore    *int   `json:"days_before,omitempty" jsonschema:"For an all-day task: days before its day, 0 (on the day) to 28."`
	At            string `json:"at,omitempty" jsonschema:"For an all-day task: the time of day on the person's clock, HH:MM; 09:00 when absent."`
}

// localTimes are the layouts a local time is written in: to the minute, the seconds optional (and zero).
var localTimes = []string{"2006-01-02T15:04", "2006-01-02T15:04:05"}

// readSchedule reads s (nil: no date) into a task's six schedule fields: an all-day day or span, or a timed start
// with its end, duration or defaultMin minutes, read on loc's wall clock as the web's atWallTime reads one (series.AtWall:
// a time a spring-forward gap skips moves forward by the gap) and stored with zone. loc is needed for a timed s only.
// The spans' limits (366 days, 14 days) are the planner's, checked with the task.
func readSchedule(s *ScheduleIn, zone string, loc *time.Location, defaultMin int) (task.Task, error) {
	t := task.Task{ScheduleKind: task.ScheduleNone}
	if s == nil {
		return t, nil
	}
	allDay := s.Date != "" || s.EndDate != ""
	timed := s.Start != "" || s.End != "" || s.DurationMin != 0
	switch {
	case allDay && timed:
		return t, errors.New("a schedule is all-day (date, end_date) or at a time (start, end or duration_min), not both")
	case allDay:
		if s.Date == "" {
			return t, errors.New("schedule: end_date needs date, the first day")
		}
		first, err := readDay("date", s.Date)
		if err != nil {
			return t, err
		}
		last := first
		if s.EndDate != "" {
			if last, err = readDay("end_date", s.EndDate); err != nil {
				return t, err
			}
			if dayOfDate(last) < dayOfDate(first) {
				return t, errors.New("schedule: end_date is before date")
			}
		}
		t.ScheduleKind, t.StartDate, t.EndDate = task.ScheduleAllDay, &first, &last
	case timed:
		if s.Start == "" {
			return t, errors.New("schedule: end and duration_min need start")
		}
		if s.End != "" && s.DurationMin != 0 {
			return t, errors.New("schedule: give end or duration_min, not both")
		}
		if loc == nil {
			return t, errNoZone
		}
		start, err := readWall("start", s.Start, loc)
		if err != nil {
			return t, err
		}
		var end time.Time
		switch {
		case s.End != "":
			if end, err = readWall("end", s.End, loc); err != nil {
				return t, err
			}
		case s.DurationMin < 0:
			return t, errors.New("schedule: duration_min must be a number of minutes above 0")
		case s.DurationMin > 0:
			end = start.Add(time.Duration(s.DurationMin) * time.Minute)
		default:
			end = start.Add(time.Duration(defaultMin) * time.Minute)
		}
		if !end.After(start) {
			return t, errors.New("schedule: end must be after start")
		}
		t.ScheduleKind, t.StartAt, t.EndAt, t.TZ = task.ScheduleTimed, &start, &end, zone
	default:
		return t, errors.New("schedule needs date (all-day) or start (at a time); leave it out for a task without a date")
	}
	return t, nil
}

// readDay reads a YYYY-MM-DD day in the years the planner stores.
func readDay(field, s string) (task.Date, error) {
	d, err := task.ParseDate(s)
	if err != nil {
		return task.Date{}, fmt.Errorf("schedule: %s must be a day as 2026-12-14, not “%s”", field, clip(s))
	}
	if d.Year < 1 || d.Year > 9999 {
		return task.Date{}, fmt.Errorf("schedule: the year of %s must be 1 to 9999", field)
	}
	return d, nil
}

// readWall reads a local time, without an offset and to the minute, as the instant loc's wall clock shows it at.
func readWall(field, s string, loc *time.Location) (time.Time, error) {
	var w time.Time
	err := errors.New("no layout")
	for _, layout := range localTimes {
		if w, err = time.Parse(layout, s); err == nil {
			break
		}
	}
	switch {
	case err != nil:
		return time.Time{}, fmt.Errorf("schedule: %s must be a local time without an offset, as 2026-12-14T18:00 (the zone is given apart), not “%s”", field, clip(s))
	case w.Second() != 0 || w.Nanosecond() != 0:
		return time.Time{}, fmt.Errorf("schedule: %s is to the minute, without seconds", field)
	case w.Year() < 1 || w.Year() > 9999:
		return time.Time{}, fmt.Errorf("schedule: the year of %s must be 1 to 9999", field)
	}
	return series.AtWall(dayOf(w), w.Hour()*60+w.Minute(), loc), nil
}

// readReminders reads in as the reminders of a task scheduled as kind, in the planner's canonical order (earliest
// first, a repeat dropped); nil for none. A reminder of the other kind, any on an undated task, more than five or one
// out of bounds is refused.
func readReminders(in []ReminderIn, kind task.ScheduleKind) ([]reminder.Reminder, error) {
	if len(in) == 0 {
		return nil, nil
	}
	k, ok := task.ReminderKind(kind)
	if !ok {
		return nil, errors.New("a task without a date has no reminders")
	}
	out := make([]reminder.Reminder, 0, len(in))
	for _, r := range in {
		if k == reminder.Timed {
			if r.MinutesBefore == nil || r.DaysBefore != nil || r.At != "" {
				return nil, errors.New("reminders: a task at a time takes minutes_before (0 = at the start), not days_before or at")
			}
			out = append(out, reminder.Reminder{Kind: reminder.Timed, BeforeMin: *r.MinutesBefore})
			continue
		}
		if r.MinutesBefore != nil {
			return nil, errors.New("reminders: an all-day task takes days_before and at, not minutes_before")
		}
		days, minute := 0, 9*60
		if r.DaysBefore != nil {
			days = *r.DaysBefore
		}
		if r.At != "" {
			if minute, ok = clockMinute(r.At); !ok {
				return nil, fmt.Errorf("reminders: at must be a time of day as 09:00, not “%s”", clip(r.At))
			}
		}
		out = append(out, reminder.Reminder{Kind: reminder.AllDay, DaysBefore: days, Minute: minute})
	}
	slices.SortStableFunc(out, func(a, b reminder.Reminder) int {
		switch {
		case reminder.Less(a, b):
			return -1
		case reminder.Less(b, a):
			return 1
		}
		return 0
	})
	out = slices.Compact(out)
	if e := reminder.Validate(out); e != nil {
		return nil, errors.New(e.Message)
	}
	return out, nil
}

// clockMinute reads HH:MM (H:MM too) as a minute of the day.
func clockMinute(s string) (int, bool) {
	h, m, ok := strings.Cut(s, ":")
	if !ok || len(h) < 1 || len(h) > 2 || len(m) != 2 {
		return 0, false
	}
	hh, err1 := strconv.Atoi(h)
	mm, err2 := strconv.Atoi(m)
	if err1 != nil || err2 != nil || hh < 0 || hh > 23 || mm < 0 || mm > 59 {
		return 0, false
	}
	return hh*60 + mm, true
}

// readRepeat reads r as a rule of planner/recurrence's subset and its mode: the rule trimmed, upper case, without an
// "RRULE:" prefix, then as the planner parses it (its reason names what is wrong); the mode in any case, "" when not
// given (create_tasks writes due, update_tasks keeps the task's own, as the web's setRepeat command); completion mode
// takes no BY parts.
func readRepeat(r *RepeatIn) (string, task.RepeatMode, error) {
	rule := strings.ToUpper(strings.TrimSpace(r.Rule))
	rule = strings.TrimPrefix(rule, "RRULE:")
	if rule == "" {
		return "", "", errors.New("repeat needs a rule, as FREQ=WEEKLY;BYDAY=MO")
	}
	parsed, err := recurrence.Parse(rule)
	if err != nil {
		return "", "", fmt.Errorf("repeat: todopia does not take the rule “%s”: %v", clip(r.Rule), err)
	}
	var mode task.RepeatMode
	switch strings.ToLower(strings.TrimSpace(r.Mode)) {
	case "":
	case "due":
		mode = task.RepeatDue
	case "completion":
		mode = task.RepeatCompletion
		if !parsed.Simple() {
			return "", "", errors.New("repeat: completion mode takes only FREQ, INTERVAL, COUNT and UNTIL")
		}
	default:
		return "", "", errors.New("repeat: mode must be due or completion")
	}
	return rule, mode, nil
}

// readPriority reads high, medium, low or none ("" too) as the planner's 3..0.
func readPriority(s string) (int, error) {
	s = strings.ToLower(strings.TrimSpace(s))
	if s == "" {
		return 0, nil
	}
	if i := slices.Index(priorities[:], s); i >= 0 {
		return i, nil
	}
	return 0, errors.New("priority must be high, medium, low or none")
}

// readStatus reads a new task's status: todo ("" too), backlog or note.
func readStatus(s string) (task.Status, error) {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "", "todo":
		return task.StatusTodo, nil
	case "backlog":
		return task.StatusBacklog, nil
	case "note":
		return task.StatusNote, nil
	}
	return "", errors.New("status must be todo, backlog or note (a new task is not done yet)")
}

// cleanText is the web's cleanTitle: NUL dropped (PostgreSQL text cannot hold it), trimmed.
func cleanText(s string) string { return strings.TrimSpace(strings.ReplaceAll(s, "\x00", "")) }

// maxTagName is the planner's tag-name limit, in characters (the web's TAG_NAME_MAX).
const maxTagName = 64

// readTagName is the web's cleanTagName: NUL dropped, trimmed, 1-64 characters, no whitespace (tags read as hashtags).
func readTagName(s string) (string, error) {
	name := strings.TrimFunc(strings.ReplaceAll(s, "\x00", ""), unicode.IsSpace)
	switch {
	case name == "":
		return "", errors.New("a tag needs a name")
	case strings.IndexFunc(name, unicode.IsSpace) >= 0:
		return "", fmt.Errorf("a tag name has no spaces: “%s” (deep-work, say)", clip(name))
	case utf8.RuneCountInString(name) > maxTagName:
		return "", fmt.Errorf("a tag name is at most %d characters", maxTagName)
	}
	return name, nil
}

// maxSummary is the most characters an assistant's own summary of a change has (spec §4).
const maxSummary = 120

// readSummary reads the assistant's summary as one line of plain text: control characters dropped, whitespace runs one
// space; "" when it gave none. Over 120 characters is refused.
func readSummary(s string) (string, error) {
	s = strings.Join(strings.Fields(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) && !unicode.IsSpace(r) {
			return -1
		}
		return r
	}, s)), " ")
	if utf8.RuneCountInString(s) > maxSummary {
		return "", &refusal{msg: fmt.Sprintf("The summary is at most %d characters: say it shorter.", maxSummary)}
	}
	return s, nil
}

// countSummary is the server's summary of a change: "Created 1 task", "Created 3 tasks".
func countSummary(verb string, n int, unit string) string { return verb + " " + plural(n, unit) }

// tally is one count of a write's summary: what was done ("created") and to how many.
type tally struct {
	verb string
	n    int
}

// summarize is the server's summary of a call doing several things to units: each count above zero, in order,
// "Created 1 list and changed 2 lists"; "" when every count is zero.
func summarize(unit string, ts ...tally) string {
	var parts []string
	for _, t := range ts {
		if t.n > 0 {
			parts = append(parts, t.verb+" "+plural(t.n, unit))
		}
	}
	if len(parts) == 0 {
		return ""
	}
	s := parts[len(parts)-1]
	if len(parts) > 1 {
		s = strings.Join(parts[:len(parts)-1], ", ") + " and " + s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// itemName names item i (from 0) of a call by its place and title, cut to 40 characters: "Task 2 (“Buy milk”)".
func itemName(i int, title string) string { return numbered("Task", i, title) }

// numbered names item i (from 0) of a call's array of kind by its place and title, cut to 40 characters: "List change 2
// (“Work”)"; its place alone without a title.
func numbered(kind string, i int, title string) string {
	name := fmt.Sprintf("%s %d", kind, i+1)
	if t := cleanText(title); t != "" {
		name += " (“" + clip(t) + "”)"
	}
	return name
}

// readHue reads a list's or a tag's colour: one of the list hues (list.Hues), in any case — the web's colour menus offer
// those alone.
func readHue(s string) (string, error) {
	h := strings.ToLower(strings.TrimSpace(s))
	if !slices.Contains(list.Hues, h) {
		return "", errors.New("color must be " + strings.Join(list.Hues[:len(list.Hues)-1], ", ") + " or " + list.Hues[len(list.Hues)-1])
	}
	return h, nil
}

// maxListName is the planner's list-name limit, in characters (the web's MAX_LIST_NAME).
const maxListName = 200

// readListName is the web's cleanName within the planner's limit: NUL dropped, trimmed, 1-200 characters.
func readListName(s string) (string, error) {
	name := cleanText(s)
	switch {
	case name == "":
		return "", errors.New("a list needs a name")
	case utf8.RuneCountInString(name) > maxListName:
		return "", fmt.Errorf("a list name is at most %d characters", maxListName)
	}
	return name, nil
}

// clip cuts s to 40 characters with an ellipsis: an argument quoted back to the assistant.
func clip(s string) string {
	if r := []rune(s); len(r) > 40 {
		return string(r[:40]) + "…"
	}
	return s
}

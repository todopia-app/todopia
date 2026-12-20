package ical

import (
	"slices"
	"strconv"
	"strings"
)

// A file may come from anyone, and the rule library trusts its rules: it loops forever on some (an hour an HOURLY rule
// never reaches) and multiplies BYHOUR, BYMINUTE and BYSECOND into memory. So a rule is checked before it is kept; one
// that does not pass leaves its event's own instance, as one the library cannot read does.

const (
	// maxInterval is the longest step; maxTimes the most times of one day a rule may name.
	maxInterval = 1000
	maxTimes    = 48
)

// byRange are the values of a rule's BY lists (a weekday may carry an ordinal).
var byRange = map[string]struct{ from, to int }{
	"BYMONTH": {1, 12}, "BYMONTHDAY": {-31, 31}, "BYYEARDAY": {-366, 366}, "BYWEEKNO": {-53, 53}, "BYSETPOS": {-366, 366},
	"BYHOUR": {0, 23}, "BYMINUTE": {0, 59}, "BYSECOND": {0, 59},
}

var weekdays = []string{"MO", "TU", "WE", "TH", "FR", "SA", "SU"}

// saneRule is the rule's parts with their lists sorted and without repeats; false for one that is not kept: more often
// than daily, out of range, more than maxTimes times a day, or a day that no month has.
func saneRule(v string) ([]string, bool) {
	var parts []string
	seen := map[string]bool{}
	times := 1
	var months, days []int
	for _, p := range strings.Split(strings.ToUpper(strings.TrimSpace(v)), ";") {
		k, val, ok := strings.Cut(strings.TrimSpace(p), "=")
		if k == "" && !ok {
			continue
		}
		if !ok || seen[k] {
			return nil, false
		}
		seen[k] = true
		switch k {
		case "FREQ":
			if !slices.Contains([]string{"DAILY", "WEEKLY", "MONTHLY", "YEARLY"}, val) {
				return nil, false
			}
		case "INTERVAL":
			if n, err := strconv.Atoi(val); err != nil || n < 1 || n > maxInterval {
				return nil, false
			}
		case "COUNT":
			if n, err := strconv.Atoi(val); err != nil || n < 1 {
				return nil, false
			}
		case "UNTIL":
		case "WKST":
			if !slices.Contains(weekdays, val) {
				return nil, false
			}
		case "BYDAY":
			list := strings.Split(val, ",")
			slices.Sort(list)
			list = slices.Compact(list)
			for _, d := range list {
				if len(d) < 2 || !slices.Contains(weekdays, d[len(d)-2:]) {
					return nil, false
				}
				if ord := d[:len(d)-2]; ord != "" {
					if n, err := strconv.Atoi(ord); err != nil || n == 0 || n < -53 || n > 53 {
						return nil, false
					}
				}
			}
			val = strings.Join(list, ",")
		default:
			r, known := byRange[k]
			if !known {
				return nil, false
			}
			var list []int
			for _, s := range strings.Split(val, ",") {
				n, err := strconv.Atoi(s)
				if err != nil || n < r.from || n > r.to || n == 0 && r.from < 0 {
					return nil, false
				}
				list = append(list, n)
			}
			slices.Sort(list)
			list = slices.Compact(list)
			switch k {
			case "BYHOUR", "BYMINUTE", "BYSECOND":
				times *= len(list)
			case "BYMONTH":
				months = list
			case "BYMONTHDAY":
				days = list
			}
			words := make([]string, len(list))
			for i, n := range list {
				words[i] = strconv.Itoa(n)
			}
			val = strings.Join(words, ",")
		}
		parts = append(parts, k+"="+val)
	}
	return parts, seen["FREQ"] && times <= maxTimes && dayExists(months, days)
}

// dayExists reports whether any of the months has any of the days (30 February has the library look for it until the
// year 9999).
func dayExists(months, days []int) bool {
	if len(months) == 0 || len(days) == 0 {
		return true
	}
	for _, m := range months {
		most := 31
		switch m {
		case 2:
			most = 29
		case 4, 6, 9, 11:
			most = 30
		}
		for _, d := range days {
			if max(d, -d) <= most {
				return true
			}
		}
	}
	return false
}

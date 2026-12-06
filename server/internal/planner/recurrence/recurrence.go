package recurrence

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Freq is a rule's frequency.
type Freq uint8

// Frequencies.
const (
	FreqDaily Freq = iota + 1
	FreqWeekly
	FreqMonthly
	FreqYearly
)

var freqNames = map[Freq]string{FreqDaily: "DAILY", FreqWeekly: "WEEKLY", FreqMonthly: "MONTHLY", FreqYearly: "YEARLY"}

// Weekday is an ISO weekday: 1 Monday … 7 Sunday.
type Weekday uint8

// Weekdays.
const (
	Monday Weekday = iota + 1
	Tuesday
	Wednesday
	Thursday
	Friday
	Saturday
	Sunday
)

var weekdayCodes = [...]string{"", "MO", "TU", "WE", "TH", "FR", "SA", "SU"}

func (d Weekday) String() string {
	if d < Monday || d > Sunday {
		return "?"
	}
	return weekdayCodes[d]
}

func weekdayOf(code string) (Weekday, bool) {
	for i := Monday; i <= Sunday; i++ {
		if weekdayCodes[i] == code {
			return i, true
		}
	}
	return 0, false
}

// Nth is a monthly rule's ordinal weekday: N is 1–4, or -1 for the last.
type Nth struct {
	N       int8
	Weekday Weekday
}

// Date is an UNTIL date on the series' wall clock (A3).
type Date struct{ Year, Month, Day int }

// Rule is a parsed rule of the subset (spec M5b §4.1, A1). Zero values mean
// "absent": no ByDay, Nth, MonthDay, Month, Wkst, Count or Until. Interval is
// 1–99 (1 is not written).
type Rule struct {
	Freq     Freq
	Interval int
	// ByDay is a weekly rule's set of weekdays, ascending and unique.
	ByDay []Weekday
	// Nth is a monthly rule's ordinal weekday.
	Nth *Nth
	// MonthDay is 1–31, or -1 (the last day) for a monthly rule.
	MonthDay int
	// Month is a yearly rule's month, 1–12.
	Month int
	// Wkst is a weekly rule's week start (only with Interval > 1 and two or more
	// days; never Monday, the RFC default, which is written as no WKST: A34).
	Wkst  Weekday
	Count int
	Until *Date
}

// order is the canonical order of the parts.
var order = []string{"FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST", "COUNT", "UNTIL"}

// Parse parses a rule in the canonical form of the subset: parts joined by
// ";" in the canonical order, upper case, no spaces, no leading zeros, no
// "RRULE:" prefix, each part only where it applies. Anything else, including
// a rule that means the same in another spelling, is an error, so
// Parse(s).String() == s for every accepted s.
func Parse(s string) (Rule, error) {
	if s == "" {
		return Rule{}, errors.New("empty rule")
	}
	parts := map[string]string{}
	last := -1
	for _, part := range strings.Split(s, ";") {
		k, v, ok := strings.Cut(part, "=")
		if !ok || k == "" || v == "" {
			return Rule{}, fmt.Errorf("part %q is not NAME=VALUE", part)
		}
		i := indexOf(order, k)
		if i < 0 {
			return Rule{}, fmt.Errorf("unknown part %q", k)
		}
		if i <= last {
			return Rule{}, fmt.Errorf("part %s is repeated or out of order", k)
		}
		last = i
		parts[k] = v
	}
	r := Rule{Interval: 1}
	if err := r.parseParts(parts); err != nil {
		return Rule{}, err
	}
	if err := r.check(); err != nil {
		return Rule{}, err
	}
	if c := r.String(); c != s {
		return Rule{}, fmt.Errorf("not canonical (want %q)", c)
	}
	return r, nil
}

func indexOf(xs []string, x string) int {
	for i, y := range xs {
		if y == x {
			return i
		}
	}
	return -1
}

func (r *Rule) parseParts(parts map[string]string) error {
	f, ok := parts["FREQ"]
	if !ok {
		return errors.New("FREQ is required")
	}
	for k, name := range freqNames {
		if name == f {
			r.Freq = k
		}
	}
	if r.Freq == 0 {
		return fmt.Errorf("unsupported FREQ %q", f)
	}
	var err error
	if v, ok := parts["INTERVAL"]; ok {
		if r.Interval, err = number(v, 2, 99); err != nil {
			return fmt.Errorf("INTERVAL: %w (2-99; 1 is not written)", err)
		}
	}
	if v, ok := parts["BYDAY"]; ok {
		if err := r.parseByDay(v); err != nil {
			return fmt.Errorf("BYDAY: %w", err)
		}
	}
	if v, ok := parts["BYMONTHDAY"]; ok {
		if v == "-1" {
			r.MonthDay = -1
		} else if r.MonthDay, err = number(v, 1, 31); err != nil {
			return fmt.Errorf("BYMONTHDAY: %w (1-31 or -1)", err)
		}
	}
	if v, ok := parts["BYMONTH"]; ok {
		if r.Month, err = number(v, 1, 12); err != nil {
			return fmt.Errorf("BYMONTH: %w (1-12)", err)
		}
	}
	if v, ok := parts["WKST"]; ok {
		if r.Wkst, ok = weekdayOf(v); !ok {
			return fmt.Errorf("WKST: unknown weekday %q", v)
		}
	}
	if v, ok := parts["COUNT"]; ok {
		if r.Count, err = number(v, 1, 999); err != nil {
			return fmt.Errorf("COUNT: %w (1-999)", err)
		}
	}
	if v, ok := parts["UNTIL"]; ok {
		t, err := time.Parse("20060102", v)
		if err != nil || len(v) != 8 || t.Format("20060102") != v {
			return fmt.Errorf("UNTIL: %q is not a date YYYYMMDD", v)
		}
		r.Until = &Date{Year: t.Year(), Month: int(t.Month()), Day: t.Day()}
	}
	return nil
}

// parseByDay reads a weekly weekday list (MO,TH) or a monthly ordinal weekday (3MO, -1FR).
func (r *Rule) parseByDay(v string) error {
	if r.Freq == FreqMonthly {
		code := v[max(0, len(v)-2):]
		d, ok := weekdayOf(code)
		if !ok {
			return fmt.Errorf("unknown weekday in %q", v)
		}
		switch n := v[:len(v)-2]; n {
		case "1", "2", "3", "4":
			r.Nth = &Nth{N: int8(n[0] - '0'), Weekday: d}
		case "-1":
			r.Nth = &Nth{N: -1, Weekday: d}
		default:
			return fmt.Errorf("%q needs one ordinal 1-4 or -1", v)
		}
		return nil
	}
	for _, code := range strings.Split(v, ",") {
		d, ok := weekdayOf(code)
		if !ok {
			return fmt.Errorf("unknown weekday %q", code)
		}
		if n := len(r.ByDay); n > 0 && d <= r.ByDay[n-1] {
			return errors.New("weekdays must be unique, in MO..SU order")
		}
		r.ByDay = append(r.ByDay, d)
	}
	return nil
}

// number parses a decimal integer in lo..hi without a sign or leading zeros.
func number(v string, lo, hi int) (int, error) {
	if v == "" || len(v) > 3 || v[0] == '0' {
		return 0, fmt.Errorf("%q is not a number in range", v)
	}
	for i := 0; i < len(v); i++ {
		if v[i] < '0' || v[i] > '9' {
			return 0, fmt.Errorf("%q is not a number in range", v)
		}
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < lo || n > hi {
		return 0, fmt.Errorf("%q is not a number in range", v)
	}
	return n, nil
}

// maxDay is the longest a month gets (29 for February: leap years, A35).
var maxDay = [...]int{0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31}

// check enforces which parts apply to which frequency (A1). Every frequency
// also has a simple form without BY parts (completion mode, A9).
func (r *Rule) check() error {
	switch r.Freq {
	case FreqDaily:
		if len(r.ByDay) > 0 || r.Nth != nil || r.MonthDay != 0 || r.Month != 0 {
			return errors.New("a daily rule takes no BY parts")
		}
	case FreqWeekly:
		if r.MonthDay != 0 || r.Month != 0 {
			return errors.New("a weekly rule takes only BYDAY")
		}
	case FreqMonthly:
		if r.Month != 0 {
			return errors.New("a monthly rule takes no BYMONTH")
		}
		if r.Nth != nil && r.MonthDay != 0 {
			return errors.New("a monthly rule takes BYMONTHDAY or an ordinal BYDAY, not both")
		}
	case FreqYearly:
		if len(r.ByDay) > 0 || r.Nth != nil {
			return errors.New("a yearly rule takes no BYDAY")
		}
		if (r.Month == 0) != (r.MonthDay == 0) {
			return errors.New("a yearly rule takes BYMONTH and BYMONTHDAY together")
		}
		if r.MonthDay < 0 || r.MonthDay > maxDay[r.Month] {
			return fmt.Errorf("day %d of month %d never occurs", r.MonthDay, r.Month)
		}
	}
	if r.Wkst != 0 && (r.Freq != FreqWeekly || r.Interval < 2 || len(r.ByDay) < 2) {
		return errors.New("WKST only on a weekly rule with INTERVAL > 1 and two or more weekdays")
	}
	if r.Wkst == Monday {
		return errors.New("WKST=MO is the default and is not written")
	}
	if r.Count != 0 && r.Until != nil {
		return errors.New("COUNT and UNTIL exclude each other")
	}
	return nil
}

// String is the rule's canonical form.
func (r Rule) String() string {
	var b strings.Builder
	b.WriteString("FREQ=")
	b.WriteString(freqNames[r.Freq])
	if r.Interval > 1 {
		fmt.Fprintf(&b, ";INTERVAL=%d", r.Interval)
	}
	if len(r.ByDay) > 0 {
		b.WriteString(";BYDAY=")
		for i, d := range r.ByDay {
			if i > 0 {
				b.WriteByte(',')
			}
			b.WriteString(d.String())
		}
	}
	if r.Nth != nil {
		fmt.Fprintf(&b, ";BYDAY=%d%s", r.Nth.N, r.Nth.Weekday)
	}
	if r.MonthDay != 0 {
		fmt.Fprintf(&b, ";BYMONTHDAY=%d", r.MonthDay)
	}
	if r.Month != 0 {
		fmt.Fprintf(&b, ";BYMONTH=%d", r.Month)
	}
	if r.Wkst != 0 {
		b.WriteString(";WKST=")
		b.WriteString(r.Wkst.String())
	}
	if r.Count != 0 {
		fmt.Fprintf(&b, ";COUNT=%d", r.Count)
	}
	if r.Until != nil {
		fmt.Fprintf(&b, ";UNTIL=%04d%02d%02d", r.Until.Year, r.Until.Month, r.Until.Day)
	}
	return b.String()
}

// Simple reports whether completion mode accepts the rule: no BY parts (A9).
func (r Rule) Simple() bool {
	return len(r.ByDay) == 0 && r.Nth == nil && r.MonthDay == 0 && r.Month == 0
}

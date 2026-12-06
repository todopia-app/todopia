package recurrence

import (
	"errors"
	"fmt"
	"math"
)

// The expansion (M5c, ADR 0018): a port of the web's model/recurrence matches /
// nextDate / addInterval line for line over epoch days, with core/time's civil
// arithmetic (H. Hinnant's algorithms), so the server's occurrences are the
// calendar's. Both sides are bound by proto/testdata/recurrence/expand.json.

// Day is an epoch day: days since 1970-01-01 on some wall clock (negative before it).
type Day int32

// maxPeriods is where Next gives up (only 29 February with a large interval or a far UNTIL gets near it).
const maxPeriods = 1000

// floorDiv is a / b rounded toward negative infinity (b > 0).
func floorDiv(a, b int) int {
	q := a / b
	if a%b != 0 && a < 0 {
		q--
	}
	return q
}

// mod is a modulo n in 0..n-1 (n > 0).
func mod(a, n int) int { return ((a % n) + n) % n }

// DayOf is the epoch day of a civil date. No validation: the day is linear, so
// day 0 is the last day of the month before and day 32 runs into the next one.
func DayOf(y, m, d int) Day {
	if m <= 2 {
		y--
	}
	era := floorDiv(y, 400)
	yoe := y - era*400
	mp := m - 3
	if m <= 2 {
		mp = m + 9
	}
	doy := (153*mp+2)/5 + d - 1
	doe := yoe*365 + yoe/4 - yoe/100 + doy
	return Day(era*146097 + doe - 719468)
}

// Civil is the day's proleptic Gregorian date.
func (d Day) Civil() (y, m, dd int) {
	z := int(d) + 719468
	era := floorDiv(z, 146097)
	doe := z - era*146097
	yoe := (doe - doe/1460 + doe/36524 - doe/146096) / 365
	doy := doe - (365*yoe + yoe/4 - yoe/100)
	mp := (5*doy + 2) / 153
	dd = doy - (153*mp+2)/5 + 1
	m = mp + 3
	if mp >= 10 {
		m = mp - 9
	}
	y = yoe + era*400
	if m <= 2 {
		y++
	}
	return y, m, dd
}

// Weekday is the day's ISO weekday; 1970-01-01 is a Thursday.
func (d Day) Weekday() Weekday { return Weekday(mod(int(d)+3, 7) + 1) }

// String is YYYY-MM-DD (years 0–9999).
func (d Day) String() string {
	y, m, dd := d.Civil()
	return fmt.Sprintf("%04d-%02d-%02d", y, m, dd)
}

// ParseDay reads a real YYYY-MM-DD date (2026-02-31 is not 3 March).
func ParseDay(s string) (Day, error) {
	if len(s) != 10 || s[4] != '-' || s[7] != '-' {
		return 0, fmt.Errorf("invalid date %q, want YYYY-MM-DD", s)
	}
	var n [3]int
	for i, part := range [3]string{s[:4], s[5:7], s[8:]} {
		for j := 0; j < len(part); j++ {
			if part[j] < '0' || part[j] > '9' {
				return 0, fmt.Errorf("invalid date %q, want YYYY-MM-DD", s)
			}
			n[i] = n[i]*10 + int(part[j]-'0')
		}
	}
	d := DayOf(n[0], n[1], n[2])
	if y, m, dd := d.Civil(); y != n[0] || m != n[1] || dd != n[2] {
		return 0, errors.New("invalid date " + s)
	}
	return d, nil
}

// daysIn is the length of a month (1–12) of the proleptic Gregorian calendar.
func daysIn(y, m int) int {
	if m != 2 {
		return maxDay[m]
	}
	if y%4 == 0 && (y%100 != 0 || y%400 == 0) {
		return 29
	}
	return 28
}

// UntilDay is UNTIL as an epoch day; false without one.
func (r Rule) UntilDay() (Day, bool) {
	if r.Until == nil {
		return 0, false
	}
	return DayOf(r.Until.Year, r.Until.Month, r.Until.Day), true
}

// A rule without its BY parts takes them from the anchor, as RFC 5545 takes them from DTSTART:
// weekly on the anchor's weekday, monthly on its day, yearly on its month and day.

func (r Rule) wkst() int {
	if r.Wkst == 0 {
		return int(Monday)
	}
	return int(r.Wkst)
}

// weekStart is the first day of n's week, weeks starting on wkst.
func weekStart(n Day, wkst int) Day { return n - Day(mod(int(n.Weekday())-wkst, 7)) }

// dayInMonth is the rule's date in the month starting on first with dim days; false when the month has none (A35).
func (r Rule) dayInMonth(first Day, dim, anchorDay int) (Day, bool) {
	if r.Nth != nil {
		n, wd := int(r.Nth.N), int(r.Nth.Weekday)
		if n > 0 {
			return first + Day(mod(wd-int(first.Weekday()), 7)+(n-1)*7), true
		}
		last := first + Day(dim-1)
		return last - Day(mod(int(last.Weekday())-wd, 7)), true
	}
	md := r.MonthDay
	if md == 0 {
		md = anchorDay
	}
	if md == -1 {
		return first + Day(dim-1), true
	}
	if md <= dim {
		return first + Day(md-1), true
	}
	return 0, false
}

// Matches reports whether d is a date of the rule whose phase is anchored at
// anchor (COUNT, UNTIL and exdates ignored).
func (r Rule) Matches(anchor, d Day) bool {
	switch r.Freq {
	case FreqDaily:
		return mod(int(d-anchor), r.Interval) == 0
	case FreqWeekly:
		wd := d.Weekday()
		if len(r.ByDay) == 0 {
			if wd != anchor.Weekday() {
				return false
			}
		} else if !containsDay(r.ByDay, wd) {
			return false
		}
		return mod(int(weekStart(d, r.wkst())-weekStart(anchor, r.wkst()))/7, r.Interval) == 0
	case FreqMonthly:
		cy, cm, cd := d.Civil()
		ay, am, ad := anchor.Civil()
		if mod(cy*12+cm-(ay*12+am), r.Interval) != 0 {
			return false
		}
		got, ok := r.dayInMonth(d-Day(cd-1), daysIn(cy, cm), ad)
		return ok && got == d
	case FreqYearly:
		cy, cm, cd := d.Civil()
		ay, am, ad := anchor.Civil()
		month, md := r.Month, r.MonthDay
		if month == 0 {
			month = am
		}
		if md == 0 {
			md = ad
		}
		return mod(cy-ay, r.Interval) == 0 && cm == month && cd == md
	}
	return false
}

func containsDay(days []Weekday, d Weekday) bool {
	for _, x := range days {
		if x == d {
			return true
		}
	}
	return false
}

// Next is the first rule date strictly after after (phase anchored at anchor,
// UNTIL applied, COUNT and exdates ignored); false when none. It steps by
// periods (days, weeks, months, years by the interval), checking each period's
// candidates, and gives up after 1 000 periods.
func (r Rule) Next(anchor, after Day) (Day, bool) {
	until := Day(math.MaxInt32)
	if u, ok := r.UntilDay(); ok {
		until = u
	}
	iv := r.Interval
	within := func(d Day) (Day, bool) {
		if d > until {
			return 0, false
		}
		return d, true
	}
	switch r.Freq {
	case FreqDaily:
		return within(after + 1 + Day(mod(int(anchor-after-1), iv)))
	case FreqWeekly:
		wkst := r.wkst()
		var offsets [7]bool // offsets from the week's first day, in week order
		if len(r.ByDay) == 0 {
			offsets[mod(int(anchor.Weekday())-wkst, 7)] = true
		}
		for _, d := range r.ByDay {
			offsets[mod(int(d)-wkst, 7)] = true
		}
		w := weekStart(after+1, wkst)
		w += Day(mod(int(weekStart(anchor, wkst)-w), 7*iv))
		for i := 0; i < maxPeriods && w <= until; i, w = i+1, w+Day(7*iv) {
			for o, on := range offsets {
				if on && w+Day(o) > after {
					return within(w + Day(o))
				}
			}
		}
		return 0, false
	case FreqMonthly:
		ay, am, ad := anchor.Civil()
		cy, cm, _ := after.Civil()
		mi := cy*12 + cm - 1
		mi += mod(ay*12+am-1-mi, iv)
		for i := 0; i < maxPeriods; i, mi = i+1, mi+iv {
			year := floorDiv(mi, 12)
			month := mi - year*12 + 1
			first := DayOf(year, month, 1)
			if first > until {
				return 0, false
			}
			if d, ok := r.dayInMonth(first, daysIn(year, month), ad); ok && d > after {
				return within(d)
			}
		}
		return 0, false
	case FreqYearly:
		ay, am, ad := anchor.Civil()
		month, md := r.Month, r.MonthDay
		if month == 0 {
			month = am
		}
		if md == 0 {
			md = ad
		}
		// Years are compared with UNTIL's year, so a period that has no date costs no epoch day.
		untilYear := math.MaxInt32
		if r.Until != nil {
			untilYear, _, _ = until.Civil()
		}
		year, _, _ := after.Civil()
		year += mod(ay-year, iv)
		for i := 0; i < maxPeriods && year <= untilYear; i, year = i+1, year+iv {
			if md > daysIn(year, month) {
				continue // 29 February in a common year (A35)
			}
			if d := DayOf(year, month, md); d > after {
				return within(d)
			}
		}
		return 0, false
	}
	return 0, false
}

// AddInterval is the completion-mode next start: d plus the interval, months
// and years clamped to the month's last day (A9).
func (r Rule) AddInterval(d Day) Day {
	switch r.Freq {
	case FreqDaily:
		return d + Day(r.Interval)
	case FreqWeekly:
		return d + Day(7*r.Interval)
	}
	y, m, dd := d.Civil()
	step := r.Interval
	if r.Freq == FreqYearly {
		step = 12 * r.Interval
	}
	mi := y*12 + m - 1 + step
	year := floorDiv(mi, 12)
	month := mi - year*12 + 1
	return DayOf(year, month, min(dd, daysIn(year, month)))
}

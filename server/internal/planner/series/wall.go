package series

import (
	"time"

	"todopia/server/internal/planner/recurrence"
)

// AtWall is the instant at which loc's wall clock shows minute (0–1440) on day
// d, resolved like Temporal's "compatible" (A33): a time in a spring-forward gap
// moves forward by the gap's length, a repeated one takes the earlier instant.
// It is written out over the zone's offsets a day before and a day after,
// never left to time.Date, whose choice in a gap or an overlap is unspecified.
// The result is in UTC.
func AtWall(d recurrence.Day, minute int, loc *time.Location) time.Time {
	y, m, dd := d.Civil()
	wall := time.Date(y, time.Month(m), dd, 0, 0, 0, 0, time.UTC).Add(time.Duration(minute) * time.Minute)
	o1 := offsetAt(wall.Add(-24*time.Hour), loc)
	o2 := offsetAt(wall.Add(24*time.Hour), loc)
	c1, c2 := wall.Add(-o1), wall.Add(-o2)
	ok1, ok2 := offsetAt(c1, loc) == o1, offsetAt(c2, loc) == o2
	switch {
	case ok1 && ok2:
		if c2.Before(c1) {
			return c2
		}
		return c1
	case ok1:
		return c1
	case ok2:
		return c2
	}
	return c1 // a gap: the offset before it, which lands after the gap by its length
}

// offsetAt is loc's UTC offset at instant i.
func offsetAt(i time.Time, loc *time.Location) time.Duration {
	_, off := i.In(loc).Zone()
	return time.Duration(off) * time.Second
}

// wallDay is the date and minute of day that loc's wall clock shows at i.
func wallDay(i time.Time, loc *time.Location) (recurrence.Day, int) {
	w := i.In(loc)
	return recurrence.DayOf(w.Year(), int(w.Month()), w.Day()), w.Hour()*60 + w.Minute()
}

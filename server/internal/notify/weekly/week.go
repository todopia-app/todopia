package weekly

import (
	"time"

	"todopia/server/internal/planner"
)

// WeekOf is the week a report sent at now covers: the Monday-to-Monday week
// that ended at the Monday 00:00 (in loc) of now's own week, end exclusive. A
// Monday report covers the week that just ended, a Sunday one the same (the
// running week is never reported). Both bounds are local midnights, so a week
// holds seven local dates even across a DST change (167 or 169 hours then).
func WeekOf(now time.Time, loc *time.Location) (start, end time.Time) {
	n := now.In(loc)
	sinceMonday := (int(n.Weekday()) + 6) % 7
	end = time.Date(n.Year(), n.Month(), n.Day()-sinceMonday, 0, 0, 0, 0, loc)
	start = time.Date(end.Year(), end.Month(), end.Day()-7, 0, 0, 0, 0, loc)
	return start, end
}

// Due reports whether now is Monday between 09:00 (inclusive) and 12:00
// (exclusive) in loc: the window in which a report goes out.
func Due(now time.Time, loc *time.Location) bool {
	n := now.In(loc)
	return n.Weekday() == time.Monday && n.Hour() >= 9 && n.Hour() < 12
}

// ResolveZone is the zone a user's report speaks in: the first of the settings
// zone and the zone of their latest timed task that planner.LoadZone loads,
// else UTC.
func ResolveZone(settingsTZ, lastTimedTaskTZ string) *time.Location {
	for _, name := range [...]string{settingsTZ, lastTimedTaskTZ} {
		if l, ok := planner.LoadZone(name); ok {
			return l
		}
	}
	return time.UTC
}

// The widest offsets from UTC any IANA zone uses: UTC−12 (Etc/GMT+12, Baker Island) and UTC+14 (Pacific/Kiritimati).
const (
	minZoneOffset = -12 * time.Hour
	maxZoneOffset = 14 * time.Hour
)

// MayBeDue reports whether now lies in the one UTC span of the week in which Due can hold in some zone: from Monday
// 09:00 at the widest east offset (Sunday 19:00 UTC) to Monday 12:00 at the widest west offset (Tuesday 00:00 UTC,
// exclusive). Outside it no user is due, so a tick reads nothing.
func MayBeDue(now time.Time) bool {
	const week = 7 * 24 * time.Hour
	u := now.UTC()
	monday := time.Date(u.Year(), u.Month(), u.Day()-(int(u.Weekday())+6)%7, 0, 0, 0, 0, time.UTC)
	from, to := 9*time.Hour-maxZoneOffset, 12*time.Hour-minZoneOffset // from Monday 00:00 UTC: −5 h, +24 h
	since := u.Sub(monday)
	return (since >= from && since < to) || (since-week >= from && since-week < to)
}

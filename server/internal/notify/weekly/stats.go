package weekly

import (
	"slices"
	"strings"
	"time"
)

// Done is one task completed in the week (a live task of status done).
type Done struct {
	CompletedAt time.Time
	ListColor   string
	ListName    string
}

// Planned is one task scheduled in the coming week; Day is its local date
// (midnight in the report's zone).
type Planned struct{ Day time.Time }

// ColorCount is the number of done tasks of one list colour.
type ColorCount struct {
	Color string
	Count int
}

// DayStat is one local day: its midnight, the done count and the count split by
// list colour (largest first, ties by colour).
type DayStat struct {
	Date    time.Time
	Count   int
	ByColor []ColorCount
}

// ListCount is the number of done tasks of one list.
type ListCount struct {
	Name, Color string
	Count       int
}

// Stats are the numbers of one weekly report.
type Stats struct {
	Done, PrevDone int
	ChangePct      *int // nil when PrevDone is 0
	Days           [7]DayStat
	TopLists       []ListCount // at most 3: count descending, then name
	Streak         int         // the longest run of days with a done task inside the week
	BestStreak     int         // the same over all completion dates; at least Streak
	Busiest        *DayStat    // nil when nothing was done; the earliest of equal days
	NextPlanned    int
	NextBusiest    *DayStat // nil when nothing is planned
	Quiet          bool     // Done == 0
}

// Compute derives the numbers of the week starting at start (a local Monday
// midnight in loc). week and prev are the done tasks of this and the previous
// week, allDoneDates every completion instant of the user, next the tasks planned
// in the following Monday-Sunday. week must lie in [start, start+7d) and next in the
// following 7 days (the caller's queries bound them); rows outside those windows
// are left out of Days, TopLists and NextPlanned (Done and PrevDone are the slice lengths).
func Compute(week, prev []Done, allDoneDates []time.Time, next []Planned, start time.Time, loc *time.Location) Stats {
	st := Stats{Done: len(week), PrevDone: len(prev), Quiet: len(week) == 0}
	if len(prev) > 0 {
		// Half away from zero, in integers.
		diff := (len(week) - len(prev)) * 100
		pct := (2*diff + sign(diff)*len(prev)) / (2 * len(prev))
		st.ChangePct = &pct
	}

	first := start.In(loc)
	dayStart := func(i int) time.Time {
		return time.Date(first.Year(), first.Month(), first.Day()+i, 0, 0, 0, 0, loc)
	}
	index := make(map[int]int, 14) // day number → offset from start, 0..13
	for i := range 14 {
		index[dayNumber(dayStart(i))] = i
	}

	colors := [7]map[string]int{}
	lists := map[[2]string]int{}
	for _, d := range week {
		i, ok := index[dayNumber(d.CompletedAt.In(loc))]
		if !ok || i > 6 {
			continue
		}
		st.Days[i].Count++
		if colors[i] == nil {
			colors[i] = map[string]int{}
		}
		colors[i][d.ListColor]++
		lists[[2]string{d.ListName, d.ListColor}]++
	}
	for i := range st.Days {
		st.Days[i].Date = dayStart(i)
		for c, n := range colors[i] {
			st.Days[i].ByColor = append(st.Days[i].ByColor, ColorCount{c, n})
		}
		slices.SortFunc(st.Days[i].ByColor, func(a, b ColorCount) int {
			if a.Count != b.Count {
				return b.Count - a.Count
			}
			return strings.Compare(a.Color, b.Color)
		})
	}

	for k, n := range lists {
		st.TopLists = append(st.TopLists, ListCount{Name: k[0], Color: k[1], Count: n})
	}
	slices.SortFunc(st.TopLists, func(a, b ListCount) int {
		if a.Count != b.Count {
			return b.Count - a.Count
		}
		if c := strings.Compare(a.Name, b.Name); c != 0 {
			return c
		}
		return strings.Compare(a.Color, b.Color)
	})
	if len(st.TopLists) > 3 {
		st.TopLists = st.TopLists[:3]
	}

	run := 0
	for _, d := range st.Days {
		if d.Count > 0 {
			run++
			st.Streak = max(st.Streak, run)
		} else {
			run = 0
		}
		if d.Count > 0 && (st.Busiest == nil || d.Count > st.Busiest.Count) {
			b := d
			st.Busiest = &b
		}
	}

	nums := make([]int, 0, len(allDoneDates))
	for _, t := range allDoneDates {
		nums = append(nums, dayNumber(t.In(loc)))
	}
	slices.Sort(nums)
	nums = slices.Compact(nums)
	run = 0
	for i, n := range nums {
		if i > 0 && n == nums[i-1]+1 {
			run++
		} else {
			run = 1
		}
		st.BestStreak = max(st.BestStreak, run)
	}
	st.BestStreak = max(st.BestStreak, st.Streak)

	st.NextPlanned = 0
	var nextDays [7]DayStat
	for i := range nextDays {
		nextDays[i].Date = dayStart(7 + i)
	}
	for _, p := range next {
		// Planned.Day is a local date: read its calendar fields as they are.
		if i, ok := index[dayNumber(p.Day)]; ok && i >= 7 {
			st.NextPlanned++
			nextDays[i-7].Count++
		}
	}
	for _, d := range nextDays {
		if d.Count > 0 && (st.NextBusiest == nil || d.Count > st.NextBusiest.Count) {
			b := d
			st.NextBusiest = &b
		}
	}
	return st
}

// dayNumber is the number of the calendar date t shows (in t's own zone), days
// since the Unix epoch, so dates compare and count without a DST hour in play.
func dayNumber(t time.Time) int {
	return int(time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC).Unix() / 86400)
}

func sign(n int) int {
	if n < 0 {
		return -1
	}
	return 1
}

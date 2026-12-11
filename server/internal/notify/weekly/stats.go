package weekly

import (
	"bytes"
	"slices"
	"strings"
	"time"
)

// Done is one task completed in the week (a live task of status done).
type Done struct {
	ID          [16]byte // the task's id: the tie-break of same-instant completions
	CompletedAt time.Time
	Title       string
	ListColor   string
	ListName    string
}

// Planned is one task scheduled in the coming week; Day is its local date
// (midnight in the report's zone).
type Planned struct{ Day time.Time }

// The report's calendar shows at most maxPills done tasks a day (the rest are counted
// in DayStat.More), each title cut to titleMax characters and each word in it to wordMax:
// a word of 9 letters fits a desktop column at 10.5 px (measured in Chromium: "Wednesday"
// 61 px of 64), a cut one ("Appointm…") too, so no word ever breaks inside itself. The phone's
// stacked rows have room for more and no columns, so there a title is cut to phoneMax only.
const (
	maxPills = 6
	titleMax = 18
	wordMax  = 9
	phoneMax = 24
)

// DoneTask is one done task as the report's calendar shows it: its title for the desktop
// columns (Title, shortTitle), for the phone's rows and the text part (Phone, phoneTitle) and
// its list's colour.
type DoneTask struct{ Title, Phone, Color string }

// DayStat is one local day: its midnight, the done count, its first maxPills done
// tasks in completion order and the number of the rest.
type DayStat struct {
	Date  time.Time
	Count int
	Tasks []DoneTask
	More  int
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
// in the following Monday-Sunday. A day's Tasks follow the completion instants, whatever
// week's order. week must lie in [start, start+7d) and next in the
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

	ordered := slices.Clone(week)
	slices.SortStableFunc(ordered, func(a, b Done) int {
		if c := a.CompletedAt.Compare(b.CompletedAt); c != 0 {
			return c
		}
		return bytes.Compare(a.ID[:], b.ID[:])
	})
	lists := map[[2]string]int{}
	for _, d := range ordered {
		i, ok := index[dayNumber(d.CompletedAt.In(loc))]
		if !ok || i > 6 {
			continue
		}
		day := &st.Days[i]
		day.Count++
		if len(day.Tasks) < maxPills {
			day.Tasks = append(day.Tasks, DoneTask{Title: shortTitle(d.Title), Phone: phoneTitle(d.Title), Color: d.ListColor})
		} else {
			day.More++
		}
		lists[[2]string{d.ListName, d.ListColor}]++
	}
	for i := range st.Days {
		st.Days[i].Date = dayStart(i)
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

// shortTitle is a task's title as the report shows it: its whitespace runs folded to one
// space, each word cut to wordMax characters and the whole to titleMax (runes, never inside
// one), "…" the last of a cut, and "Untitled task" when nothing is left (as the web names an
// empty title).
func shortTitle(title string) string {
	words := strings.Fields(title)
	if len(words) == 0 {
		return "Untitled task"
	}
	for i, w := range words {
		words[i] = cut(w, wordMax)
	}
	return cut(strings.Join(words, " "), titleMax)
}

// phoneTitle is a task's title as the phone's rows and the text part show it: whitespace
// folded as in shortTitle, no word cut, the whole cut to phoneMax runes with "…" at its end,
// "Untitled task" when nothing is left.
func phoneTitle(title string) string {
	words := strings.Fields(title)
	if len(words) == 0 {
		return "Untitled task"
	}
	return cut(strings.Join(words, " "), phoneMax)
}

// cut is s in at most n runes: s itself, or its first n-1 with "…" (no space before it, and
// none added after a word that already ends in one).
func cut(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	t := strings.TrimRight(string(r[:n-1]), " ")
	if strings.HasSuffix(t, "…") {
		return t
	}
	return t + "…"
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

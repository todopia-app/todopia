package weekly

import "time"

// Sample is a made-up week (fictional lists, no one's data) and its start, for the
// report's look review (`worker weekly-preview`) and the template's golden files:
// the full week (23 done, up 35%, a six-day streak, three lists) or, quiet, a week
// with nothing done and three tasks planned for the next one.
func Sample(quiet bool) (Stats, time.Time) {
	start := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC) // a Monday
	day := func(i int) time.Time { return start.AddDate(0, 0, i) }
	var s Stats
	if quiet {
		s = Stats{PrevDone: 5, Quiet: true, BestStreak: 4, NextPlanned: 3}
		for i := range s.Days {
			s.Days[i].Date = day(i)
		}
		s.NextBusiest = &DayStat{Date: day(7), Count: 2}
		return s, start
	}
	split := [7][]ColorCount{
		{{"blue", 3}, {"green", 1}},
		{{"blue", 3}, {"green", 1}, {"orange", 1}},
		{{"blue", 3}, {"green", 2}, {"orange", 2}},
		{{"green", 2}, {"blue", 1}},
		{{"blue", 1}, {"green", 1}, {"orange", 1}},
		{{"orange", 1}},
		nil,
	}
	for i, cs := range split {
		s.Days[i] = DayStat{Date: day(i), ByColor: cs}
		for _, c := range cs {
			s.Days[i].Count += c.Count
		}
		s.Done += s.Days[i].Count
	}
	pct := 35
	busiest := s.Days[2]
	s.PrevDone, s.ChangePct = 17, &pct
	s.TopLists = []ListCount{{"Work", "blue", 11}, {"Health", "green", 7}, {"Home", "orange", 5}}
	s.Streak, s.BestStreak = 6, 9
	s.Busiest = &busiest
	s.NextPlanned = 8
	s.NextBusiest = &DayStat{Date: day(7), Count: 3}
	return s, start
}

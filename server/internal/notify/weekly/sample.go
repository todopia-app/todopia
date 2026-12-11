package weekly

import "time"

// Sample is a made-up week (fictional lists and tasks, no one's data) and its start, for
// the report's look review (`worker weekly-preview`) and the template's golden files: the
// full week (23 done, up 35%, a six-day streak of a best nine, Wednesday's seven tasks over
// the calendar's six, three lists) or, quiet, a week with nothing done and three tasks
// planned for the next one. Both go through Compute, in UTC.
func Sample(quiet bool) (Stats, time.Time) {
	start := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC) // a Monday
	day := func(i int) time.Time { return start.AddDate(0, 0, i) }
	plan := func(days ...int) []Planned {
		out := make([]Planned, len(days))
		for i, d := range days {
			out[i] = Planned{Day: day(d)}
		}
		return out
	}
	runOf := func(from, n int) []time.Time { // a completion on each of n days from day(from)
		out := make([]time.Time, n)
		for i := range out {
			out[i] = day(from + i).Add(18 * time.Hour)
		}
		return out
	}
	if quiet {
		return Compute(nil, make([]Done, 5), runOf(-20, 4), plan(7, 7, 9), start, time.UTC), start
	}
	lists := map[string]string{"blue": "Work", "green": "Health", "orange": "Home"}
	tasks := [7][][2]string{ // title, colour, in completion order
		{{"Standup", "blue"}, {"Write spec", "blue"}, {"Review PR", "blue"}, {"Gym", "green"}},
		{{"Design call", "blue"}, {"Fix sync bug", "blue"}, {"Write docs", "blue"}, {"Run 5k", "green"}, {"Groceries", "orange"}},
		{{"Ship v1.2", "blue"}, {"Team sync", "blue"}, {"Inbox zero", "blue"}, {"Yoga", "green"}, {"Meal prep", "green"},
			{"Laundry", "orange"}, {"Call mom", "orange"}},
		{{"Plan Q1", "blue"}, {"Swim", "green"}, {"Read 30m", "green"}},
		{{"Demo", "blue"}, {"Gym", "green"}, {"Clean desk", "orange"}},
		{{"Market", "orange"}},
		nil, // a rest day
	}
	var week []Done
	for i, ts := range tasks {
		for j, t := range ts {
			week = append(week, Done{
				CompletedAt: day(i).Add(time.Duration(9+j) * time.Hour), Title: t[0], ListColor: t[1], ListName: lists[t[1]],
			})
		}
	}
	all := runOf(-3, 9) // Friday to Saturday: the best streak, nine days
	return Compute(week, make([]Done, 17), all, plan(7, 7, 7, 8, 9, 9, 10, 11), start, time.UTC), start
}

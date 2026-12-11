package weekly

import (
	"testing"
	"time"
)

var tzTest = time.FixedZone("test", 2*3600)

func at(day, hour int) time.Time { // December 2026; day 7 is a Monday
	return time.Date(2026, 12, day, hour, 0, 0, 0, tzTest)
}

func done(day int, name, color string) Done {
	return Done{CompletedAt: at(day, 10), ListName: name, ListColor: color}
}

func TestComputeFull(t *testing.T) {
	start := at(7, 0)
	var week []Done
	add := func(day, n int, name, color string) {
		for range n {
			week = append(week, done(day, name, color))
		}
	}
	add(7, 2, "Work", "#a")
	add(8, 3, "Work", "#a")
	add(9, 4, "Work", "#a")
	add(9, 3, "Home", "#b") // Wednesday: 7 in two colours
	add(10, 1, "Health", "#c")
	add(11, 3, "Health", "#c")
	add(12, 2, "Misc", "#d")
	add(13, 5, "Work", "#a")
	// 2+3+4+3+1+3+2+5 = 23; Work 14, Health 4, Home 3, Misc 2
	if len(week) != 23 {
		t.Fatal(len(week))
	}
	prev := make([]Done, 17)
	next := []Planned{{Day: at(14, 0)}, {Day: at(14, 0)}, {Day: at(16, 0)}}

	s := Compute(week, prev, nil, next, start, tzTest)

	if s.Done != 23 || s.PrevDone != 17 {
		t.Fatalf("done %d prev %d", s.Done, s.PrevDone)
	}
	if s.ChangePct == nil || *s.ChangePct != 35 {
		t.Fatalf("change = %v", s.ChangePct)
	}
	if s.Quiet {
		t.Fatal("quiet")
	}
	if s.Busiest == nil || s.Busiest.Count != 7 || !s.Busiest.Date.Equal(at(9, 0)) {
		t.Fatalf("busiest = %+v", s.Busiest)
	}
	if len(s.Days[2].ByColor) != 2 || s.Days[2].ByColor[0] != (ColorCount{"#a", 4}) || s.Days[2].ByColor[1] != (ColorCount{"#b", 3}) {
		t.Fatalf("wednesday colours = %+v", s.Days[2].ByColor)
	}
	for i, d := range s.Days {
		if !d.Date.Equal(at(7+i, 0)) {
			t.Fatalf("day %d date %v", i, d.Date)
		}
	}
	want := []ListCount{{"Work", "#a", 14}, {"Health", "#c", 4}, {"Home", "#b", 3}}
	if len(s.TopLists) != 3 {
		t.Fatalf("top = %+v", s.TopLists)
	}
	for i, w := range want {
		if s.TopLists[i] != w {
			t.Fatalf("top[%d] = %+v, want %+v", i, s.TopLists[i], w)
		}
	}
	if s.NextPlanned != 3 || s.NextBusiest == nil || s.NextBusiest.Count != 2 || !s.NextBusiest.Date.Equal(at(14, 0)) {
		t.Fatalf("next = %d %+v", s.NextPlanned, s.NextBusiest)
	}
}

func TestComputeTopListsTieBreak(t *testing.T) {
	week := []Done{done(7, "Zed", "#z"), done(7, "Alpha", "#a"), done(8, "Mid", "#m"), done(8, "Other", "#o")}
	s := Compute(week, nil, nil, nil, at(7, 0), tzTest)
	if len(s.TopLists) != 3 || s.TopLists[0].Name != "Alpha" || s.TopLists[1].Name != "Mid" || s.TopLists[2].Name != "Other" {
		t.Fatalf("top = %+v", s.TopLists)
	}
}

func TestComputeBusiestTieEarliest(t *testing.T) {
	week := []Done{done(9, "A", "#a"), done(8, "A", "#a")}
	s := Compute(week, nil, nil, nil, at(7, 0), tzTest)
	if s.Busiest == nil || !s.Busiest.Date.Equal(at(8, 0)) {
		t.Fatalf("busiest = %+v", s.Busiest)
	}
}

func TestComputeChangePct(t *testing.T) {
	week := []Done{done(7, "A", "#a"), done(7, "A", "#a")}
	s := Compute(week, nil, nil, nil, at(7, 0), tzTest)
	if s.ChangePct != nil {
		t.Fatalf("hidden when last week was 0, got %d", *s.ChangePct)
	}
	s = Compute(week, make([]Done, 4), nil, nil, at(7, 0), tzTest)
	if s.ChangePct == nil || *s.ChangePct != -50 {
		t.Fatalf("change = %v", s.ChangePct)
	}
}

func TestComputeStreak(t *testing.T) {
	var week []Done
	for _, d := range []int{7, 8, 9, 10, 11, 13} { // Mon-Fri, Sun
		week = append(week, done(d, "A", "#a"))
	}
	s := Compute(week, nil, nil, nil, at(7, 0), tzTest)
	if s.Streak != 5 {
		t.Fatalf("streak = %d", s.Streak)
	}
	if s.BestStreak < s.Streak {
		t.Fatalf("best %d < streak %d", s.BestStreak, s.Streak)
	}
}

func TestComputeBestStreak(t *testing.T) {
	week := []Done{done(7, "A", "#a")}
	var all []time.Time
	for d := 1; d <= 7; d++ { // a run of seven days ending on the week's Monday, duplicates and times mixed in
		all = append(all, time.Date(2026, 12, d, 8, 0, 0, 0, tzTest), time.Date(2026, 12, d, 22, 0, 0, 0, tzTest))
	}
	all = append(all, time.Date(2026, 12, 10, 8, 0, 0, 0, tzTest))
	s := Compute(week, nil, all, nil, at(7, 0), tzTest)
	if s.Streak != 1 || s.BestStreak != 7 {
		t.Fatalf("streak %d best %d", s.Streak, s.BestStreak)
	}
}

func TestComputeBestStreakAcrossDST(t *testing.T) {
	loc := zone(t, "Europe/Chisinau")
	var all []time.Time
	for d := 25; d <= 31; d++ { // Mar 28 2027 is 23 h long
		all = append(all, time.Date(2027, 3, d, 0, 30, 0, 0, loc))
	}
	s := Compute(nil, nil, all, nil, time.Date(2027, 3, 22, 0, 0, 0, 0, loc), loc)
	if s.BestStreak != 7 {
		t.Fatalf("best = %d", s.BestStreak)
	}
}

func TestComputeQuiet(t *testing.T) {
	next := []Planned{{Day: at(15, 0)}}
	s := Compute(nil, nil, nil, next, at(7, 0), tzTest)
	if !s.Quiet || s.Done != 0 || s.Streak != 0 || s.Busiest != nil || len(s.TopLists) != 0 {
		t.Fatalf("quiet = %+v", s)
	}
	if s.NextPlanned != 1 || s.NextBusiest == nil || !s.NextBusiest.Date.Equal(at(15, 0)) {
		t.Fatalf("next = %d %+v", s.NextPlanned, s.NextBusiest)
	}
	if s := Compute(nil, nil, nil, nil, at(7, 0), tzTest); s.NextBusiest != nil {
		t.Fatalf("nothing planned: %+v", s.NextBusiest)
	}
}

func TestComputeDSTWeek(t *testing.T) {
	loc := zone(t, "Europe/Chisinau") // Sunday 2027-03-28 has 23 hours
	start := time.Date(2027, 3, 22, 0, 0, 0, 0, loc)
	end := time.Date(2027, 3, 29, 0, 0, 0, 0, loc)
	mk := func(t time.Time) Done { return Done{CompletedAt: t, ListName: "A", ListColor: "#a"} }
	week := []Done{
		mk(start), // exactly at start: Monday
		mk(time.Date(2027, 3, 27, 23, 30, 0, 0, loc)), // Saturday
		mk(time.Date(2027, 3, 28, 0, 30, 0, 0, loc)),  // Sunday, the 23 h day
		mk(time.Date(2027, 3, 28, 23, 30, 0, 0, loc)), // still Sunday
		mk(end), // exactly at end: next week, not in Days
	}
	s := Compute(week, nil, nil, nil, start, loc)
	want := [7]int{1, 0, 0, 0, 0, 1, 2}
	for i, d := range s.Days {
		if d.Count != want[i] {
			t.Fatalf("day %d count = %d, want %d (%+v)", i, d.Count, want[i], s.Days)
		}
		if !d.Date.Equal(time.Date(2027, 3, 22+i, 0, 0, 0, 0, loc)) {
			t.Fatalf("day %d date = %v", i, d.Date)
		}
	}
	next := []Planned{{Day: end}, {Day: time.Date(2027, 3, 31, 0, 0, 0, 0, loc)}, {Day: time.Date(2027, 3, 31, 0, 0, 0, 0, loc)}, {Day: start}}
	s = Compute(nil, nil, nil, next, start, loc)
	if s.NextPlanned != 3 || s.NextBusiest == nil || s.NextBusiest.Count != 2 || !s.NextBusiest.Date.Equal(time.Date(2027, 3, 31, 0, 0, 0, 0, loc)) {
		t.Fatalf("next = %d %+v", s.NextPlanned, s.NextBusiest)
	}
}

func TestComputeChangePctHalves(t *testing.T) {
	for _, tc := range []struct{ done, prev, want int }{{3, 2, 50}, {1, 8, -88}, {5, 8, -38}, {1, 3, -67}} {
		s := Compute(make([]Done, tc.done), make([]Done, tc.prev), nil, nil, at(7, 0), tzTest)
		if s.ChangePct == nil || *s.ChangePct != tc.want {
			t.Fatalf("%d vs %d = %v, want %d", tc.done, tc.prev, s.ChangePct, tc.want)
		}
	}
}

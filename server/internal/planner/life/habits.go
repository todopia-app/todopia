package life

import (
	"maps"
	"math"
	"slices"
)

// Habit is a habit as it is on a day.
type Habit struct {
	Key               string
	Name, Icon        string
	Area, When, Unit  string
	Goal, Val, Streak float64
	// Week are the six days before, oldest first.
	Week [6]bool
	// Since is the day it was begun, "" when nobody knows: then the whole week counts.
	Since string
}

// Areas are the life areas, Parts the parts of a day, Icons what a habit can wear (features/life/ui/icons.ts HABIT_ICONS).
var (
	Areas = []string{"body", "mind", "work", "money", "home", "social", "growth"}
	Parts = []string{"Morning", "Day", "Evening"}
	Icons = []string{"flower", "sprout", "person", "pen", "target", "message", "cook", "dumbbell", "droplets", "moon", "leaf", "book",
		"laptop", "sparkles", "piggy", "phone", "activity", "notebook", "languages", "footprints", "heart", "music", "home"}
	palette = []string{"#d9776a", "#e59a5c", "#d9ab52", "#77a877", "#5f9c86", "#5f9fcf", "#6b7cc4", "#9a7fc4", "#d98aa8", "#b98a62"}
	flowers = []string{"daisy", "tulip", "cosmos", "pansy", "bell", "poppy"}
	// Flowers are all a habit can grow as: a new one gets one of flowers by its place.
	Flowers = []string{"daisy", "tulip", "cosmos", "pansy", "bell", "poppy", "spire"}
	// ColourNames are what the colours of palette are called, in its order.
	ColourNames = []string{"red", "orange", "yellow", "green", "grey green", "light blue", "blue", "violet", "pink", "brown"}
)

// ColourOf is the colour of a habit or a category by its name, "" for none of them.
func ColourOf(name string) string {
	if i := slices.Index(ColourNames, name); i >= 0 {
		return palette[i]
	}
	return ""
}

// Count adds n to one of the things that happened and leave no other trace (domain/types.ts Counters): breaths, checkIns.
func Count(r *Records, what string, n int) {
	o := Object{}
	for field, value := range r.Get(Doc, "counters") {
		o[field] = value
	}
	o.Set(what, count(o, what)+n)
	r.Put(Doc, "counters", o)
}

// readHabit reads a record and the day its progress belongs to.
func readHabit(i Item) (h Habit, on string) {
	o := i.Data
	h = Habit{Key: i.Key, Name: o.Text("name", "New habit"), Icon: o.Text("icon", "flower"), Unit: o.Text("unit", ""),
		Area: o.oneOf("area", "body", Areas...), When: o.oneOf("when", "Day", Parts...), Since: o.Day("since"),
		Goal: math.Max(1, o.Number("goal", 1)), Val: math.Max(0, o.Number("val", 0)), Streak: math.Max(0, o.Number("streak", 0))}
	week := o.List("week")
	week = week[max(0, len(week)-6):]
	for n, done := range week {
		h.Week[6-len(week)+n] = flag(done)
	}
	return h, o.Day("_d")
}

// Done reports whether today's goal is reached.
func (h Habit) Done() bool { return h.Val >= h.Goal }

// doneOn reports whether it was done on day, current being the day h is of; its memory reaches six days back.
func (h Habit) doneOn(current, day string) bool {
	switch ago := DaysBetween(day, current); {
	case ago == 0:
		return h.Done()
	case ago > 0 && ago <= 6:
		return h.Week[6-ago]
	}
	return false
}

// roll is h some days later: what was done goes into its week and the count starts again.
func (h Habit) roll(days int) Habit {
	if days <= 0 {
		return h
	}
	line := append(append(make([]bool, 0, 14), h.Week[:]...), h.Done())
	for range min(days, 7) - 1 {
		line = append(line, false)
	}
	if days != 1 || !h.Done() {
		h.Streak = 0
	}
	h.Val = 0
	copy(h.Week[:], line[len(line)-6:])
	return h
}

// With is h after today's count or goal changed: the streak gains or gives back today.
func (h Habit) With(val, goal float64) Habit {
	next := h
	next.Val, next.Goal = math.Max(0, val), math.Max(1, goal)
	switch {
	case next.Done() && !h.Done():
		next.Streak++
	case h.Done() && !next.Done():
		next.Streak = math.Max(0, h.Streak-1)
	}
	return next
}

// WithPast is h once it was done, or not, some days ago (1 to 6). Its days in a row are counted again from its week;
// behind a full week only the old count knows more.
func (h Habit) WithPast(ago int, done bool) Habit {
	h.Week[6-ago] = done
	run := 0.0
	for n := 5; n >= 0 && h.Week[n]; n-- {
		run++
	}
	streak := run
	if h.Done() {
		streak++
	}
	if run < 6 || h.Streak < streak {
		h.Streak = streak
	}
	return h
}

// put writes h's progress, as of day, into its record.
func (h Habit) put(r *Records, day string) {
	o := r.Get(Habits, h.Key).Clone()
	week := make([]int, 6)
	for n, done := range h.Week {
		if done {
			week[n] = 1
		}
	}
	o.Set("val", h.Val)
	o.Set("goal", h.Goal)
	o.Set("streak", h.Streak)
	o.Set("week", week)
	o.Set("_d", day)
	r.Put(Habits, h.Key, o)
}

// Garden is the habits of a day with what belongs to all of them.
type Garden struct {
	r *Records
	// Today is the person's day. A device further east can be in tomorrow already: then everybody is.
	Today  string
	Habits []Habit
	// Streak is how many days in a row had a habit done, before today; DaysOff how many missed days it survives.
	Streak, DaysOff int

	clock string   // the day of the person's clock
	on    []string // the day each habit's record belongs to
}

// NewGarden reads the habits as they are on today, the day of the person's clock.
func NewGarden(r *Records, today string) *Garden {
	g := &Garden{r: r, Today: today, clock: today}
	items := r.List(Habits)
	for _, i := range items {
		if _, on := readHabit(i); on == AddDays(today, 1) {
			g.Today = on
		}
	}
	stored := make([]Habit, len(items))
	for n, i := range items {
		h, on := readHabit(i)
		if on == "" || on > g.Today {
			on = g.Today
		}
		stored[n] = h
		g.on = append(g.on, on)
		g.Habits = append(g.Habits, h.roll(DaysBetween(on, g.Today)))
	}
	s := continueStreak(g.settled(), stored, g.on, g.Today)
	g.Streak, g.DaysOff = s.streak, s.freezes
	return g
}

// Put writes a habit of the garden, its progress being today's.
func (g *Garden) Put(h Habit) { h.put(g.r, g.Today) }

// Plant adds a habit after the others and answers its record's first object.
func (g *Garden) Plant(key, name string) Object {
	n := len(g.r.List(Habits))
	o := Object{}
	for field, value := range map[string]any{"name": name, "icon": "flower", "c": palette[n%len(palette)], "flower": flowers[n%len(flowers)],
		"area": "body", "when": "Day", "goal": 1, "val": 0, "unit": "", "step": 1, "streak": 0, "week": []int{0, 0, 0, 0, 0, 0},
		"since": g.Today, "_d": g.Today, "_o": g.r.Append(Habits)} {
		o.Set(field, value)
	}
	g.r.Put(Habits, key, o)
	return o
}

// streak is the day streak with the day it is settled at: what came later is counted from the habits.
type streak struct {
	day             string
	streak, freezes int
	shares          map[string]float64
}

const (
	openDays    = 5   // days that stay open for late news before the streak is settled
	stillOpen   = 2   // how far back settling goes then
	longestAway = 400 // nobody comes back to a streak after so long
)

func (g *Garden) settled() streak {
	p := g.r.Get(Doc, "progress")
	if p == nil {
		return streak{day: g.clock, freezes: 1} // a new planner's: the first missed day never ends it
	}
	day := p.Day("day")
	if day == "" || day > g.Today {
		day = g.Today
	}
	freezes := count(p, "freezes")
	if DaysBetween(day, g.Today) > longestAway {
		return streak{day: g.Today, freezes: freezes}
	}
	return streak{day: day, streak: count(p, "streak"), freezes: freezes}
}

func count(o Object, field string) int { return int(math.Min(math.Max(0, o.Number(field, 0)), 1e6)) }

// continueStreak counts the days from the settled one to the day before until.
func continueStreak(from streak, habits []Habit, on []string, until string) streak {
	s := streak{day: until, streak: from.streak, freezes: from.freezes, shares: map[string]float64{}}
	missed := 0
	cover := func() {
		if missed > 0 && s.streak > 0 {
			if missed <= s.freezes {
				s.freezes -= missed
			} else {
				s.streak = 0
			}
		}
		missed = 0
	}
	for day := from.day; day < until; day = AddDays(day, 1) {
		planted, done := 0, 0
		for n, h := range habits {
			if h.Since != "" && h.Since > day {
				continue
			}
			planted++
			if h.doneOn(on[n], day) {
				done++
			}
		}
		if done == 0 {
			missed++
			continue
		}
		cover()
		s.shares[day] = float64(done) / float64(planted)
		s.streak++
		if s.streak%7 == 0 {
			s.freezes++ // a full week earns a day off
		}
	}
	cover()
	return s
}

// Settle moves the starting point of the day streak forward when it is time to, and writes down the days it passes
// (records.ts settle). It is called before a change of the habits is made; changed says that one is added or removed:
// the days behind would be counted by other habits than they had.
func (g *Garden) Settle(changed bool) {
	p := g.r.Get(Doc, "progress")
	from := g.settled()
	age := DaysBetween(from.day, g.Today)
	brokenClock := p != nil && p.Day("day") > AddDays(g.Today, 1)
	stored, on := make([]Habit, 0, len(g.Habits)), make([]string, 0, len(g.Habits))
	until := g.Today
	switch {
	case p == nil || (changed && age > 0) || brokenClock:
	case age > openDays:
		until = AddDays(g.Today, -stillOpen)
	default:
		return
	}
	for _, i := range g.r.List(Habits) {
		h, day := readHabit(i)
		if day == "" {
			day = until
		}
		stored, on = append(stored, h), append(on, day)
	}
	s := continueStreak(from, stored, on, until)
	o := Object{}
	if p != nil {
		o = p.Clone()
	}
	o.Set("day", s.day)
	o.Set("streak", s.streak)
	o.Set("freezes", s.freezes)
	g.r.Put(Doc, "progress", o)
	for _, day := range slices.Sorted(maps.Keys(s.shares)) {
		share := s.shares[day]
		if h := g.r.Get(Heat, day); h != nil && math.Min(1, math.Max(0, h.Number("v", 0))) == share {
			continue
		}
		h := Object{}
		h.Set("v", share)
		g.r.Put(Heat, day, h)
	}
}

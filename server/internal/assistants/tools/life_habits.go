package tools

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/life"
)

const (
	toolGetHabits    = "get_habits"
	toolUpdateHabits = "update_habits"
)

// LifeIn is the input of a life page's read that has no filter.
type LifeIn struct {
	Zone string `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) when the person says where they are; theirs when absent."`
}

// HabitOut is a habit as the tools answer it.
type HabitOut struct {
	ID     string   `json:"id"`
	Name   string   `json:"name"`
	Done   bool     `json:"done" jsonschema:"Whether today's goal is reached."`
	Today  float64  `json:"today" jsonschema:"How much was done today, in its unit."`
	Goal   float64  `json:"goal" jsonschema:"How much makes a day done; 1 for a habit that is just done or not."`
	Unit   string   `json:"unit,omitempty" jsonschema:"glasses, pages, min, hours, steps or the person's own word."`
	When   string   `json:"when" jsonschema:"The part of the day it belongs to: Morning, Day or Evening."`
	Area   string   `json:"area" jsonschema:"Its life area: body, mind, work, money, home, social or growth."`
	Streak float64  `json:"streak" jsonschema:"How many days in a row it was done."`
	DoneOn []string `json:"done_on" jsonschema:"On which of the six days before today it was done."`
	Since  string   `json:"since,omitempty" jsonschema:"The day it was begun."`
}

// NightOut is a night as the tools answer it.
type NightOut struct {
	Day   string  `json:"day" jsonschema:"The day the person woke up on."`
	Bed   string  `json:"bed" jsonschema:"When they went to bed, HH:MM."`
	Wake  string  `json:"wake"`
	Hours float64 `json:"hours"`
}

// HabitsOut is get_habits' answer.
type HabitsOut struct {
	Today     string     `json:"today"`
	Zone      string     `json:"zone"`
	ZoneNote  string     `json:"zone_note,omitempty"`
	Habits    []HabitOut `json:"habits" jsonschema:"In the person's order. Water is one of them, counted in glasses."`
	DayStreak int        `json:"day_streak" jsonschema:"Days in a row with at least one habit done, before today."`
	DaysOff   int        `json:"days_off" jsonschema:"How many missed days that streak survives."`
	Nights    []NightOut `json:"nights" jsonschema:"The nights written down among the last seven, oldest first."`
}

// HabitLog is one habit's day in update_habits.
type HabitLog struct {
	Habit  string   `json:"habit" jsonschema:"Its id or name (get_habits); water for the glasses of water."`
	Done   *bool    `json:"done,omitempty" jsonschema:"true ticks it, false takes the tick away. What is meant when done, amount and add are all absent: true."`
	Amount *float64 `json:"amount,omitempty" jsonschema:"How much was done that day in all, in its unit."`
	Add    *float64 `json:"add,omitempty" jsonschema:"How much more was done today (2 for two more glasses)."`
	Day    string   `json:"day,omitempty" jsonschema:"YYYY-MM-DD, today or one of the six days before; today when absent. For a past day only whether it was done is kept."`
}

// NightIn is one night in update_habits.
type NightIn struct {
	Day   string `json:"day,omitempty" jsonschema:"The day the person woke up on, YYYY-MM-DD, at most six days ago; today when absent."`
	Bed   string `json:"bed,omitempty" jsonschema:"When they went to bed, HH:MM in 24 hours, from 20:00 on."`
	Wake  string `json:"wake,omitempty" jsonschema:"When they woke up, HH:MM, until 12:00."`
	Clear bool   `json:"clear,omitempty" jsonschema:"true takes the night away."`
}

// NewHabit is one habit update_habits creates.
type NewHabit struct {
	Name   string  `json:"name"`
	Goal   float64 `json:"goal,omitempty" jsonschema:"How much makes a day done, in its unit (8 for eight glasses); 1 when absent: done or not."`
	Unit   string  `json:"unit,omitempty" jsonschema:"glasses, pages, min, hours, steps or another word of at most 24 characters; none when absent."`
	When   string  `json:"when,omitempty" jsonschema:"Morning, Day or Evening; Day when absent."`
	Area   string  `json:"area,omitempty" jsonschema:"body, mind, work, money, home, social or growth; body when absent."`
	Icon   string  `json:"icon,omitempty" jsonschema:"flower, sprout, person, pen, target, message, cook, dumbbell, droplets, moon, leaf, book, laptop, sparkles, piggy, phone, activity, notebook, languages, footprints, heart, music or home."`
	Color  string  `json:"color,omitempty" jsonschema:"red, orange, yellow, green, grey green, light blue, blue, violet, pink or brown."`
	Flower string  `json:"flower,omitempty" jsonschema:"What it grows as on Today: daisy, tulip, cosmos, pansy, bell, poppy or spire."`
}

// HabitPatch is one habit's change: what is left out stays.
type HabitPatch struct {
	Habit  string   `json:"habit" jsonschema:"Its id or name."`
	Name   string   `json:"name,omitempty"`
	Goal   *float64 `json:"goal,omitempty"`
	Unit   *string  `json:"unit,omitempty" jsonschema:"An empty one removes it."`
	When   string   `json:"when,omitempty"`
	Area   string   `json:"area,omitempty"`
	Icon   string   `json:"icon,omitempty"`
	Color  string   `json:"color,omitempty" jsonschema:"As of a new one."`
	Flower string   `json:"flower,omitempty" jsonschema:"As of a new one."`
	Before string   `json:"before,omitempty" jsonschema:"Puts it right before this habit (id or name)."`
	After  string   `json:"after,omitempty" jsonschema:"Puts it right after this habit."`
}

// UpdateHabitsIn is update_habits' input.
type UpdateHabitsIn struct {
	Create  []NewHabit   `json:"create,omitempty" jsonschema:"New habits, made first, so log can name them."`
	Update  []HabitPatch `json:"update,omitempty" jsonschema:"Changes of what a habit is."`
	Log     []HabitLog   `json:"log,omitempty" jsonschema:"What was done: ticks and amounts."`
	Sleep   []NightIn    `json:"sleep,omitempty"`
	Breaths int          `json:"breaths,omitempty" jsonschema:"How many whole minutes of the breathing exercise the person did just now, away from todopia: 1 to 60. They count toward a keepsake."`
	Zone    string       `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) when the person says where they are; theirs when absent."`
	Summary string       `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia."`
}

// UpdateHabitsOut is update_habits' answer.
type UpdateHabitsOut struct {
	ActionID string     `json:"action_id,omitempty" jsonschema:"The id of this change, which names it to undo it; absent when nothing changed."`
	Summary  string     `json:"summary"`
	Today    string     `json:"today"`
	Habits   []HabitOut `json:"habits" jsonschema:"The habits the call named, as they are now."`
	Nights   []NightOut `json:"nights" jsonschema:"The last seven nights, when the call changed one."`
	Failed   []Failure  `json:"failed"`
	Undo     string     `json:"undo,omitempty" jsonschema:"Where the person undoes the change; tell them."`
}

func addGetHabits(s *mcp.Server, t *toolset) {
	add(s, t, readTool(toolGetHabits, "Habits, water and sleep",
		"The person's habits as they are today, the glasses of water among them, each with its goal, days in a row and the last six "+
			"days; and the nights of the last week. Read it before update_habits for the habits' names."), t.getHabits)
}

func addUpdateHabits(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolUpdateHabits, "Tick habits, log water and sleep",
		"Writes down what the person did: ticks a habit, counts glasses, pages or minutes, for today or one of the six days before; "+
			"the times they slept; and makes new habits or changes what one is. Up to 50 in a call, one change the person can undo. A "+
			"problem with any item changes nothing and names it. To take a habit away use remove_life_items.", false), t.updateHabits)
}

// habitNames are what the habit tools read.
var (
	habitCollections = []string{life.Habits, life.Heat}
	habitDocs        = []string{"doc/progress", "doc/sleep"}
)

func (t *toolset) getHabits(ctx context.Context, c Caller, in LifeIn) (HabitsOut, error) {
	v, err := t.openLife(ctx, c, in.Zone)
	if err != nil {
		return HabitsOut{}, fmt.Errorf("%s: %w", toolGetHabits, err)
	}
	r, err := lifeRecords(ctx, t.q, c, []string{life.Habits}, habitDocs)
	if err != nil {
		return HabitsOut{}, fmt.Errorf("%s: %w", toolGetHabits, err)
	}
	g := life.NewGarden(r, v.today)
	out := HabitsOut{Today: g.Today, Zone: v.zone.Name, ZoneNote: v.zone.Note, Habits: []HabitOut{}, DayStreak: g.Streak, DaysOff: g.DaysOff,
		Nights: nightsOut(life.Nights(r, g.Today), g.Today)}
	for _, h := range g.Habits {
		out.Habits = append(out.Habits, habitOut(h, g.Today))
	}
	return out, nil
}

func habitOut(h life.Habit, today string) HabitOut {
	o := HabitOut{ID: h.Key, Name: h.Name, Done: h.Done(), Today: h.Val, Goal: h.Goal, Unit: h.Unit, When: h.When, Area: h.Area, Streak: h.Streak,
		DoneOn: []string{}, Since: h.Since}
	for n, done := range h.Week {
		if done {
			o.DoneOn = append(o.DoneOn, life.AddDays(today, n-6))
		}
	}
	return o
}

func nightsOut(nights [7]*life.Night, today string) []NightOut {
	out := []NightOut{}
	for n, night := range nights {
		if night != nil {
			out = append(out, NightOut{Day: life.AddDays(today, n-6), Bed: nightClock(night.Bed), Wake: nightClock(night.Wake), Hours: math.Round((night.Wake-night.Bed)*100) / 100})
		}
	}
	return out
}

// nightClock is hours after 8 pm as a time of day.
func nightClock(hours float64) string {
	m := (int(math.Round(hours*60)) + 20*60) % (24 * 60)
	return fmt.Sprintf("%02d:%02d", m/60, m%60)
}

// nightHours is a time of day as hours after 8 pm.
func nightHours(s string) (float64, bool) {
	m, ok := clockMinute(strings.TrimSpace(s))
	return float64((m+4*60)%(24*60)) / 60, ok
}

var errNoHabits error = &refusal{msg: "Say what to write down: a habit to log, a night, a habit to create or to change."}

func (t *toolset) updateHabits(ctx context.Context, c Caller, in UpdateHabitsIn) (UpdateHabitsOut, error) {
	lc, err := t.startLife(ctx, c, toolUpdateHabits, in.Summary, in.Zone)
	if err != nil {
		return UpdateHabitsOut{}, err
	}
	switch n := len(in.Create) + len(in.Update) + len(in.Log) + len(in.Sleep); {
	case in.Breaths < 0 || in.Breaths > 60:
		return UpdateHabitsOut{}, &refusal{msg: "Breathing is counted in whole minutes, 1 to 60."}
	case n == 0 && in.Breaths == 0:
		return UpdateHabitsOut{}, errNoHabits
	case n > maxOrganize:
		return UpdateHabitsOut{}, &refusal{msg: fmt.Sprintf("At most %d in one call; this one has %d: send them in parts.", maxOrganize, n)}
	}
	lc.collections, lc.names = habitCollections, append([]string{"doc/counters"}, habitDocs...)
	var g *life.Garden
	var named []string
	w, id, failed, err := t.writeLife(ctx, c, lc, func(w *lifeWrite) error {
		g = life.NewGarden(w.Records, w.today)
		if len(in.Create) > 0 || (len(g.Habits) > 0 && len(in.Update)+len(in.Log) > 0) {
			g.Settle(len(in.Create) > 0)
		}
		for i, h := range in.Create {
			key, err := plantHabit(g, h)
			if err != nil {
				return itemRefusal(lc.tool, numbered("New habit", i, h.Name), err)
			}
			named = append(named, key)
		}
		for i, p := range in.Update {
			key, err := changeHabit(w.Records, p)
			if err != nil {
				return itemRefusal(lc.tool, numbered("Habit change", i, p.Habit), err)
			}
			named = append(named, key)
		}
		g = life.NewGarden(w.Records, w.today)
		for i, p := range in.Update {
			if p.Goal != nil {
				h := &g.Habits[habitAt(g, named[len(in.Create)+i])]
				*h = h.With(h.Val, *p.Goal) // a lower goal can finish today, a higher one can reopen it
				g.Put(*h)
			}
		}
		for i, l := range in.Log {
			key, err := logHabit(g, l)
			if err != nil {
				return itemRefusal(lc.tool, numbered("Habit", i, l.Habit), err)
			}
			named = append(named, key)
		}
		if err := writeNights(w.Records, g.Today, in.Sleep); err != nil {
			return err
		}
		if in.Breaths > 0 {
			life.Count(w.Records, "breaths", in.Breaths)
		}
		w.say(sentence(did("created", len(in.Create), "habit"), did("changed", len(in.Update), "habit"), did("logged", len(in.Log), "habit"), did("wrote down", len(in.Sleep), "night"), did("counted", in.Breaths, "breathing minute")))
		return nil
	})
	if err != nil {
		return UpdateHabitsOut{}, err
	}
	out := UpdateHabitsOut{Summary: w.summary, Today: g.Today, Habits: []HabitOut{}, Nights: []NightOut{}, Failed: failed}
	out.ActionID, out.Undo = actionText(id)
	seen := map[string]bool{}
	for _, key := range named {
		if !seen[key] {
			seen[key] = true
			out.Habits = append(out.Habits, habitOut(g.Habits[habitAt(g, key)], g.Today))
		}
	}
	if len(in.Sleep) > 0 {
		out.Nights = nightsOut(life.Nights(w.Records, g.Today), g.Today)
	}
	return out, nil
}

// habitAt is the place of the habit key in g; the callers know it is there.
func habitAt(g *life.Garden, key string) int {
	for n, h := range g.Habits {
		if h.Key == key {
			return n
		}
	}
	panic("tools: a habit that was just written is not there")
}

const maxHabitName = 80

// goalOf reads a goal as the habit's form does: a whole number, at least 1.
func goalOf(v float64) (float64, error) {
	if math.IsNaN(v) || v < 0 || v > 1e6 {
		return 0, errors.New("its goal must be a number from 1 to 1000000")
	}
	return math.Max(1, math.Round(v)), nil
}

func plantHabit(g *life.Garden, in NewHabit) (string, error) {
	name, err := oneLine("its name", in.Name, maxHabitName)
	if err != nil {
		return "", err
	}
	goal := 1.0
	if in.Goal != 0 {
		if goal, err = goalOf(in.Goal); err != nil {
			return "", err
		}
	}
	when, err := choice("when", in.When, "Day", life.Parts...)
	if err != nil {
		return "", err
	}
	area, err := choice("area", in.Area, "body", life.Areas...)
	if err != nil {
		return "", err
	}
	icon, err := choice("icon", in.Icon, "flower", life.Icons...)
	if err != nil {
		return "", err
	}
	unit, err := unitOf(in.Unit)
	if err != nil {
		return "", err
	}
	key, colour := newKey(), ""
	if unit == "glasses" && !slices.ContainsFunc(g.Habits, func(h life.Habit) bool { return h.Key == waterHabit || h.Unit == unit }) {
		key, colour = waterHabit, "#5f9fcf" // the one Today's glass pours into, so the app does not offer it again
	}
	c, flower, err := habitLook(in.Color, in.Flower)
	if err != nil {
		return "", err
	}
	o := g.Plant(key, name)
	if flower != "" {
		o.Set("flower", flower)
	}
	if c != "" {
		colour = c
	}
	if colour != "" {
		o.Set("c", colour)
	}
	o.Set("goal", goal)
	o.Set("when", when)
	o.Set("area", area)
	o.Set("icon", icon)
	o.Set("unit", unit)
	return key, nil
}

func unitOf(s string) (string, error) {
	if cleanText(s) == "" {
		return "", nil
	}
	return oneLine("its unit", s, 24)
}

func changeHabit(r *life.Records, p HabitPatch) (string, error) {
	items := r.List(life.Habits)
	n, err := pick("habit", toolGetHabits, p.Habit, len(items), func(i int) (string, string) { return items[i].Key, items[i].Data.Text("name", "") })
	if err != nil {
		return "", err
	}
	if p.Name == "" && p.Goal == nil && p.Unit == nil && p.When == "" && p.Area == "" && p.Icon == "" && p.Color == "" && p.Flower == "" && p.Before == "" && p.After == "" {
		return "", errors.New("nothing to change: give a field besides the habit")
	}
	o := items[n].Data.Clone()
	if p.Name != "" {
		name, err := oneLine("its name", p.Name, maxHabitName)
		if err != nil {
			return "", err
		}
		o.Set("name", name)
	}
	if p.Goal != nil {
		if *p.Goal, err = goalOf(*p.Goal); err != nil {
			return "", err
		}
	}
	if p.Unit != nil {
		unit, err := unitOf(*p.Unit)
		if err != nil {
			return "", err
		}
		o.Set("unit", unit)
	}
	for _, f := range []struct {
		field, value string
		options      []string
	}{{"when", p.When, life.Parts}, {"area", p.Area, life.Areas}, {"icon", p.Icon, life.Icons}} {
		v, err := choice(f.field, f.value, "", f.options...)
		if err != nil {
			return "", err
		}
		if v != "" {
			o.Set(f.field, v)
		}
	}
	c, flower, err := habitLook(p.Color, p.Flower)
	if err != nil {
		return "", err
	}
	if c != "" {
		o.Set("c", c)
	}
	if flower != "" {
		o.Set("flower", flower)
	}
	r.Put(life.Habits, items[n].Key, o)
	return items[n].Key, placeLife(r, life.Habits, items[n].Key, p.Before, p.After, func(arg string) (string, error) {
		at, err := pick("habit", toolGetHabits, arg, len(items), func(i int) (string, string) { return items[i].Key, items[i].Data.Text("name", "") })
		if err != nil {
			return "", err
		}
		return items[at].Key, nil
	})
}

// habitLook reads a colour's name and a flower, "" for none given.
func habitLook(color, flower string) (c, f string, err error) {
	if c, err = choice("color", color, "", life.ColourNames...); err != nil {
		return "", "", err
	}
	f, err = choice("flower", flower, "", life.Flowers...)
	return life.ColourOf(c), f, err
}

// waterHabit is the key of the app's own water habit (domain/suggestions.ts).
const waterHabit = "water"

// extraGlasses is how many glasses can be added beyond the goal (planner.svelte.ts EXTRA_GLASSES).
const extraGlasses = 4

func logHabit(g *life.Garden, in HabitLog) (string, error) {
	n, err := pick("habit", toolGetHabits, in.Habit, len(g.Habits), func(i int) (string, string) { return g.Habits[i].Key, g.Habits[i].Name })
	if err != nil {
		if !strings.EqualFold(strings.TrimSpace(in.Habit), waterHabit) {
			return "", err
		}
		n = -1
		for i, h := range g.Habits {
			if h.Unit == "glasses" {
				n = i
				break
			}
		}
		if n < 0 {
			return "", errors.New("the person has no water habit: offer to create one, in glasses with a goal of 8")
		}
	}
	h := &g.Habits[n]
	given := 0
	for _, v := range []*float64{in.Amount, in.Add} {
		if v != nil {
			given++
			if math.IsNaN(*v) || math.Abs(*v) > 1e6 {
				return "", errors.New("the amount is no sensible number")
			}
		}
	}
	if in.Done != nil {
		given++
	}
	if given > 1 {
		return "", errors.New("give one of done, amount and add")
	}
	day, err := lifeDay(in.Day, g.Today)
	if err != nil {
		return "", err
	}
	done := in.Done == nil || *in.Done
	switch ago := life.DaysBetween(day, g.Today); {
	case ago < 0:
		return "", errors.New("that day has not come yet")
	case ago > 6:
		return "", fmt.Errorf("only today (%s) and the six days before it can be written down", g.Today)
	case ago > 0:
		switch {
		case h.Since != "" && day < h.Since:
			return "", fmt.Errorf("it was begun on %s", h.Since)
		case in.Add != nil:
			return "", errors.New("for a past day only whether it was done is kept: give done")
		case in.Amount != nil:
			done = *in.Amount >= h.Goal
		}
		*h = h.WithPast(ago, done)
	default:
		val := h.Val
		switch {
		case in.Amount != nil:
			val = *in.Amount
		case in.Add != nil:
			val += *in.Add
			if h.Unit == "glasses" {
				val = math.Min(val, math.Max(h.Val, h.Goal+extraGlasses))
			}
		case done:
			val = math.Max(val, h.Goal)
		default:
			val = 0
		}
		*h = h.With(val, h.Goal)
	}
	g.Put(*h)
	return h.Key, nil
}

func writeNights(r *life.Records, today string, in []NightIn) error {
	if len(in) == 0 {
		return nil
	}
	nights := life.Nights(r, today)
	for i, n := range in {
		refuse := func(err error) error { return itemRefusal(toolUpdateHabits, numbered("Night", i, n.Day), err) }
		day, err := lifeDay(n.Day, today)
		if err != nil {
			return refuse(err)
		}
		ago := life.DaysBetween(day, today)
		if ago < 0 || ago > 6 {
			return refuse(fmt.Errorf("only the nights of the last week are kept, until today (%s)", today))
		}
		if n.Clear {
			nights[6-ago] = nil
			continue
		}
		bed, ok := nightHours(n.Bed)
		wake, ok2 := nightHours(n.Wake)
		if !ok || !ok2 {
			return refuse(errors.New("bed and wake are times of day, as 23:30"))
		}
		if bed >= wake || wake > life.NightSpan {
			return refuse(errors.New("a night lies between 20:00 and 12:00, going to bed before waking up"))
		}
		nights[6-ago] = &life.Night{Bed: bed, Wake: wake}
	}
	life.PutNights(r, today, nights)
	return nil
}

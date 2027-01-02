package tools

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/goal"
	"todopia/server/internal/planner/goalcheckin"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// toolManageGoals is manage_goals' name.
const toolManageGoals = "manage_goals"

// NewGoal is one goal manage_goals creates.
type NewGoal struct {
	Title      string    `json:"title" jsonschema:"What the person wants to reach, in their words (Open my online shop)."`
	Why        string    `json:"why,omitempty" jsonschema:"Its description in the person's words: what they mean by it, what counts, why they want it; line breaks are kept; at most 5000 characters."`
	Area       string    `json:"area,omitempty" jsonschema:"The life area it belongs to: body, mind, work, money, home, social or growth; none when absent."`
	Measure    string    `json:"measure,omitempty" jsonschema:"steps: it is as far as its done tasks are of all its tasks (Open my own studio); number: it moves from start to target (Swim 100 km). When absent: number with a target, else steps."`
	Steps      []string  `json:"steps,omitempty" jsonschema:"Its steps, in order: each becomes a task in the Inbox linked to it, without a date (update_tasks gives one). For steps with dates or subtasks use create_tasks with the goal instead."`
	Target     *float64  `json:"target,omitempty" jsonschema:"By a number: the number it is reached at (10 for ten first orders)."`
	Start      float64   `json:"start,omitempty" jsonschema:"The number it starts from: where the person is today; 0 when absent."`
	Unit       string    `json:"unit,omitempty" jsonschema:"Written after its numbers: orders, km, books; at most 24 characters."`
	Prefix     string    `json:"prefix,omitempty" jsonschema:"Written before its numbers: $; at most 3 characters."`
	Deadline   string    `json:"deadline,omitempty" jsonschema:"The day to reach it by, YYYY-MM-DD, after today; none when absent."`
	Milestones []float64 `json:"milestones,omitempty" jsonschema:"Up to 10 numbers to mark on the way, strictly between start and target."`
	Color      string    `json:"color,omitempty" jsonschema:"blue, green, red, orange, purple, pink, amber or neutral; the colour after the newest goal's when absent."`
	Pinned     bool      `json:"pinned,omitempty" jsonschema:"true shows it in the top bar, which holds 3."`
}

// GoalPatch is one goal's change: every field left out stays as it is.
type GoalPatch struct {
	Goal       string     `json:"goal" jsonschema:"The goal to change: its id or title (get_goals)."`
	Title      *string    `json:"title,omitempty"`
	Why        *string    `json:"why,omitempty" jsonschema:"Its description, as a whole; an empty one removes it."`
	Area       *string    `json:"area,omitempty" jsonschema:"body, mind, work, money, home, social or growth; an empty one removes it."`
	Measure    string     `json:"measure,omitempty" jsonschema:"steps or number: how it is measured from now on. Its numbers and its tasks stay, so it can go back."`
	Target     *float64   `json:"target,omitempty"`
	Start      *float64   `json:"start,omitempty"`
	Unit       *string    `json:"unit,omitempty" jsonschema:"An empty one removes it."`
	Prefix     *string    `json:"prefix,omitempty" jsonschema:"An empty one removes it."`
	Deadline   *string    `json:"deadline,omitempty" jsonschema:"YYYY-MM-DD; an empty one removes it."`
	Milestones *[]float64 `json:"milestones,omitempty" jsonschema:"All its milestones, replacing the ones it has; [] for none."`
	Color      string     `json:"color,omitempty"`
	StartDate  *string    `json:"start_date,omitempty" jsonschema:"The day it starts, YYYY-MM-DD, tomorrow at the latest and before every number logged on it."`
	Pinned     *bool      `json:"pinned,omitempty" jsonschema:"Shows it in the top bar, which holds 3, or takes it off."`
	Before     string     `json:"before,omitempty" jsonschema:"Puts it right before this goal (id or title)."`
	After      string     `json:"after,omitempty" jsonschema:"Puts it right after this goal."`
	StepsOrder []string   `json:"steps_order,omitempty" jsonschema:"The ids of its open steps in the order they should stand; steps left out follow."`
}

// GoalLog is a number logged on a goal.
type GoalLog struct {
	Goal  string  `json:"goal" jsonschema:"Its id or title; a goal created in this call by its title."`
	Value float64 `json:"value" jsonschema:"The number the goal is at, in all, not what was added."`
	Date  string  `json:"date,omitempty" jsonschema:"YYYY-MM-DD; today when absent. A number logged for that day already is replaced."`
}

// CheckinPatch changes a logged number.
type CheckinPatch struct {
	ID     string   `json:"id" jsonschema:"Its id (get_goals with the goal)."`
	Value  *float64 `json:"value,omitempty"`
	Remove bool     `json:"remove,omitempty" jsonschema:"true takes it away."`
}

// ManageGoalsIn is manage_goals' input.
type ManageGoalsIn struct {
	Create  []NewGoal      `json:"create,omitempty" jsonschema:"Goals to create, in order, each after the goals there are."`
	Update  []GoalPatch    `json:"update,omitempty" jsonschema:"Changes to existing goals, each goal once."`
	Log     []GoalLog      `json:"log,omitempty" jsonschema:"Numbers the person is at now, or was on a day: for goals measured by a number."`
	Logged  []CheckinPatch `json:"logged,omitempty" jsonschema:"Mends or takes away numbers that are logged."`
	Zone    string         `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) for today, the day a new goal starts, when the person says where they are; theirs when absent."`
	Summary string         `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia (Set the shop goal); Created N goals / Changed N goals when absent."`
}

func addManageGoals(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolManageGoals, "Manage goals",
		"Creates and changes the person's goals in one change the person can undo, up to 50. A goal is measured by its steps, "+
			"the tasks linked to it (Open my own studio), or by a number moving from a start to a target with milestones on the "+
			"way (10 first orders, 21 km, $10,000 saved). Give simple steps with the goal; for steps with dates and subtasks "+
			"create the goal first, then give its id as goal to create_tasks. log writes down the number a goal is at (“I weigh 71 now”); "+
			"a goal by steps moves when its tasks are done (update_tasks). Also pins, orders and mends; move_to_trash takes a goal away. The whole call is checked "+
			"first: a problem with any goal changes nothing and names it. Answers each goal as it is now and the change's id.", false), t.manageGoals)
}

// errNoGoals answers a manage_goals call without a goal.
var errNoGoals error = &refusal{msg: "Give at least one goal to create or change, or a number to log."}

// goalBook is a write's view of the workspace's goals: every goal, Trash included, as the call's changes leave them.
type goalBook struct {
	rows []*goal.Goal
	// newestColor is the newest goal's: a new one takes the hue after it. lastKey is the last key in the order.
	newestColor, lastKey string
}

// readGoals reads every goal of the workspace into a book.
func (t *toolset) readGoals(ctx context.Context, ws uuid.UUID) (*goalBook, error) {
	rows, err := t.q.GoalsForBootstrap(ctx, pgUUID(ws))
	if err != nil {
		return nil, fmt.Errorf("goals: %w", err)
	}
	b := &goalBook{}
	var newest time.Time
	for _, r := range rows {
		g := entity.GoalFromDB(r)
		b.rows = append(b.rows, &g)
		if b.newestColor == "" || g.CreatedAt.After(newest) {
			b.newestColor, newest = g.Color, g.CreatedAt
		}
		b.lastKey = max(b.lastKey, g.SortKey)
	}
	return b, nil
}

// find is the live goal arg names: its id, or its title in any case; in words when none or several do.
func (b *goalBook) find(arg string) (*goal.Goal, error) {
	arg = strings.TrimSpace(arg)
	id, idErr := uuid.Parse(arg)
	var found []*goal.Goal
	for _, g := range b.rows {
		if idErr == nil && g.ID == id && g.DeletedAt != nil {
			return g, errInTrash
		}
		if g.DeletedAt == nil && ((idErr == nil && g.ID == id) || strings.EqualFold(arg, g.Title)) {
			found = append(found, g)
		}
	}
	switch len(found) {
	case 0:
		return nil, fmt.Errorf("no goal is called or has the id “%s” (get_goals shows them)", clip(arg))
	case 1:
		return found[0], nil
	}
	return nil, fmt.Errorf("%d goals are called “%s”: give the goal's id (get_goals shows them)", len(found), clip(arg))
}

// goalCall is a manage_goals call being validated and built.
type goalCall struct {
	b  *goalBook
	ws uuid.UUID
	// today is the day a new goal starts; latest the latest day any client's today can be (goal.Facts.ClientToday).
	today, latest string
	muts          []*pb.Mutation
	parts         []part
	// steps are the titles of the new goals' steps, each with its goal and item, in the call's order.
	steps []goalStep
	// prefs is the person's settings row, read when a goal is pinned or unpinned, and pinned the goals in the top bar.
	prefs  *pb.UserSettings
	pinned []string
}

// goalStep is a step a new goal is made with.
type goalStep struct {
	title string
	goal  uuid.UUID
	item  int
}

func (t *toolset) manageGoals(ctx context.Context, c Caller, in ManageGoalsIn) (ChangeOut, error) {
	n := len(in.Create) + len(in.Update) + len(in.Log) + len(in.Logged)
	if n == 0 {
		return ChangeOut{}, errNoGoals
	}
	if n > maxOrganize {
		return ChangeOut{}, &refusal{msg: fmt.Sprintf("At most %d goals and numbers in one call; this one has %d: send them in parts.", maxOrganize, n)}
	}
	summary, err := readSummary(in.Summary)
	if err != nil {
		return ChangeOut{}, err
	}
	w, err := t.readWriteContext(ctx, c, toolManageGoals, in.Zone)
	if err != nil {
		return ChangeOut{}, err
	}
	b, err := t.readGoals(ctx, c.WorkspaceID)
	if err != nil {
		return ChangeOut{}, fmt.Errorf("%s: %w", toolManageGoals, err)
	}
	m := &goalCall{b: b, ws: c.WorkspaceID, today: dayOf(w.now.In(w.zone.Loc)).String(), latest: w.now.UTC().AddDate(0, 0, 1).Format(time.DateOnly)}
	if slices.ContainsFunc(in.Create, func(g NewGoal) bool { return g.Pinned }) || slices.ContainsFunc(in.Update, func(p GoalPatch) bool { return p.Pinned != nil }) {
		if m.prefs, err = readPreferences(ctx, t.q, c); err != nil {
			return ChangeOut{}, fmt.Errorf("%s: %w", toolManageGoals, err)
		}
		m.pinned = slices.DeleteFunc(pinnedOf(m.prefs), func(id string) bool { // one in Trash holds no place
			return !slices.ContainsFunc(b.rows, func(g *goal.Goal) bool { return g.ID.String() == id && g.DeletedAt == nil })
		})
	}
	var names []string
	var items []*goal.Goal
	for i, ng := range in.Create {
		g, err := m.create(len(items), ng)
		if err != nil {
			return ChangeOut{}, itemRefusal(toolManageGoals, numbered("New goal", i, ng.Title), err)
		}
		names, items = append(names, numbered("New goal", i, g.Title)), append(items, g)
	}
	changedGoals := 0
	seen := map[uuid.UUID]bool{}
	for i, p := range in.Update {
		g, err := b.find(p.Goal)
		name := numbered("Goal change", i, "")
		if g != nil {
			name = numbered("Goal change", i, g.Title)
		}
		switch {
		case err != nil:
		case slices.Contains(items[:len(in.Create)], g):
			err = errors.New("it is created in this call: give its fields with it")
		case seen[g.ID]:
			err = errors.New("it is changed earlier in this call: give each goal once")
		}
		if err != nil {
			return ChangeOut{}, itemRefusal(toolManageGoals, name, err)
		}
		seen[g.ID] = true
		did, err := m.update(len(items), p, g)
		if err != nil {
			return ChangeOut{}, itemRefusal(toolManageGoals, name, err)
		}
		if did {
			changedGoals++
		}
		if len(p.StepsOrder) > 0 {
			ordered, err := t.orderSteps(ctx, c, m, len(items), g, p.StepsOrder)
			if err != nil {
				return ChangeOut{}, itemRefusal(toolManageGoals, name, err)
			}
			if ordered && !did {
				changedGoals++
			}
		}
		names, items = append(names, name), append(items, g)
	}
	logged, err := t.logNumbers(ctx, c, m, in, &names, &items)
	if err != nil {
		return ChangeOut{}, err
	}
	if m.prefs != nil {
		next := proto.CloneOf(m.prefs)
		if next.PinnedGoalIds, next.PinnedGoalId = m.pinned, ""; len(m.pinned) > 0 {
			next.PinnedGoalId = m.pinned[0]
		}
		mut, err := settingsMutation(c, m.prefs, next)
		if err != nil {
			return ChangeOut{}, err
		}
		if mut != nil {
			if len(m.muts) > 0 {
				if err := t.needAccess(ctx, c); err != nil {
					return ChangeOut{}, err
				}
			}
			m.muts, m.parts = append(m.muts, mut), append(m.parts, part{item: 0, what: "The top bar did not change"})
			if changedGoals == 0 && len(in.Create) == 0 {
				changedGoals = 1
			}
		}
	}
	if summary == "" {
		if summary = summarize("goal", tally{"created", len(in.Create)}, tally{"changed", changedGoals}); logged > 0 {
			verb := "Logged " + plural(logged, "number")
			if len(in.Create)+changedGoals > 0 {
				summary += " and " + strings.ToLower(verb[:1]) + verb[1:]
			} else {
				summary = verb
			}
		}
	}
	out := ChangeOut{Summary: summary, Done: []ItemOut{}, Failed: []Failure{}}
	done := make([]bool, len(items))
	for i := range done {
		done[i] = true
	}
	tasks, err := t.goalSteps(ctx, c, in.Zone, m)
	if err != nil {
		return ChangeOut{}, err
	}
	if len(m.muts) > engine.MaxMutations {
		return ChangeOut{}, &refusal{msg: fmt.Sprintf("These goals with their steps make %d changes; one call makes at most %d: send fewer at once.",
			len(m.muts), engine.MaxMutations)}
	}
	actionID := uuid.Nil
	made := make([]bool, len(tasks))
	if len(m.muts) > 0 {
		var results []*pb.MutationResult
		if actionID, results, err = t.push(ctx, c, toolManageGoals, summary, m.muts); err != nil {
			return ChangeOut{}, err
		}
		done, out.Failed = failures(m.parts, results, names)
		for i := range tasks { // the steps are the push's last mutations
			made[i] = results[len(results)-len(tasks)+i].GetAck() != nil
		}
	}
	for i, g := range items {
		if done[i] && !slices.ContainsFunc(out.Done, func(o ItemOut) bool { return o.ID == g.ID.String() }) {
			out.Done = append(out.Done, ItemOut{Kind: "goal", ID: g.ID.String(), Name: g.Title, Color: g.Color})
		}
	}
	for i, s := range tasks {
		if made[i] {
			out.Done = append(out.Done, ItemOut{Kind: "task", ID: s.ID.String(), Name: s.Title})
		}
	}
	return changed(out, actionID), nil
}

// goalSteps builds the steps of the call's new goals after the goals themselves, one mutation each: tasks at the end of the
// Inbox, as create_tasks makes them.
func (t *toolset) goalSteps(ctx context.Context, c Caller, zone string, m *goalCall) ([]task.Task, error) {
	if len(m.steps) == 0 {
		return nil, nil
	}
	in := CreateIn{Zone: zone}
	for _, s := range m.steps {
		in.Tasks = append(in.Tasks, NewTask{Title: s.title})
	}
	b, err := t.newCreation(ctx, c, in)
	if err != nil {
		return nil, err
	}
	if err := b.plan(ctx); err != nil {
		return nil, err
	}
	out := make([]task.Task, len(b.items))
	for i, it := range b.items {
		it.t.GoalID = &m.steps[i].goal // created in the same push, before it
		mut, err := createMutation(it.t)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", toolManageGoals, err)
		}
		m.muts = append(m.muts, mut)
		m.parts = append(m.parts, part{item: m.steps[i].item, what: "Its step “" + clip(it.t.Title) + "” was not added"})
		out[i] = it.t
	}
	return out, nil
}

// errNumberOfSteps answers a number given to a goal that is measured by its steps.
var errNumberOfSteps = errors.New("it is measured by its steps, not by a number: it moves when its tasks are done (update_tasks) and grows with " +
	"new ones (create_tasks with the goal). Leave out target, start, unit, prefix and milestones, or give measure number")

// readMeasure is a measure argument; empty is def.
func readMeasure(s string, def goal.Measure) (goal.Measure, error) {
	switch m := goal.Measure(strings.ToLower(strings.TrimSpace(s))); m {
	case "":
		return def, nil
	case goal.MeasureNumber, goal.MeasureSteps:
		return m, nil
	}
	return "", fmt.Errorf("its measure is steps or number, not “%s”", clip(s))
}

// readArea is a life area argument; empty is none.
func readArea(s string) (string, error) {
	a := strings.ToLower(strings.TrimSpace(s))
	if a != "" && !slices.Contains(goal.Areas, a) {
		return "", fmt.Errorf("“%s” is not a life area: give one of %s", clip(s), strings.Join(goal.Areas, ", "))
	}
	return a, nil
}

// create validates and builds item i, a new goal (the web's goal.create): it starts today, after every goal there is.
func (m *goalCall) create(i int, ng NewGoal) (*goal.Goal, error) {
	measure := goal.MeasureSteps
	if ng.Target != nil {
		measure = goal.MeasureNumber
	}
	measure, err := readMeasure(ng.Measure, measure)
	if err != nil {
		return nil, err
	}
	area, err := readArea(ng.Area)
	if err != nil {
		return nil, err
	}
	// A goal by steps keeps 0 → 1, so that an older client reads it without an error.
	start, target := 0.0, 1.0
	switch {
	case measure == goal.MeasureSteps && (ng.Target != nil || ng.Start != 0 || ng.Unit != "" || ng.Prefix != "" || len(ng.Milestones) > 0):
		return nil, errNumberOfSteps
	case measure == goal.MeasureNumber && ng.Target == nil:
		return nil, errors.New("a goal by a number needs its target")
	case measure == goal.MeasureNumber:
		start, target = ng.Start, *ng.Target
	}
	color := goal.AreaColor(area)
	if color == "" {
		color = list.NextHue(m.b.newestColor)
	}
	if strings.TrimSpace(ng.Color) != "" {
		var err error
		if color, err = readHue(ng.Color); err != nil {
			return nil, err
		}
	}
	id, err := uuid.NewV7()
	if err != nil {
		return nil, broken{fmt.Errorf("goal id: %w", err)}
	}
	g := &goal.Goal{ID: id, WorkspaceID: m.ws, Title: cleanText(ng.Title), Color: color, Unit: cleanText(ng.Unit), Prefix: cleanText(ng.Prefix),
		SortKey: planner.KeyBetween(m.b.lastKey, ""), StartValue: round2(start), TargetValue: round2(target), StartDate: m.today,
		Deadline: strings.TrimSpace(ng.Deadline), Measure: measure, Why: cleanText(ng.Why), Area: area}
	g.Milestones = onTheWay(*g, ng.Milestones)
	if err := m.check(*g, planner.OpCreate, nil); err != nil {
		return nil, err
	}
	if ng.Pinned {
		if err := m.pin(g.ID.String(), true); err != nil {
			return nil, err
		}
	}
	m.b.rows = append(m.b.rows, g)
	m.b.newestColor, m.b.lastKey = color, g.SortKey
	m.emit(i, *g, pb.Op_OP_CREATE, []string{"title", "color", "unit", "prefix", "start_value", "start_date", "target_value", "deadline", "milestones", "sort_key",
		"measure", "why", "area"})
	for k, s := range ng.Steps {
		title := cleanText(s)
		if title == "" {
			return nil, fmt.Errorf("step %d needs a title", k+1)
		}
		m.steps = append(m.steps, goalStep{title: title, goal: g.ID, item: i})
	}
	return g, nil
}

// update validates and builds item i, the change p of goal g (the web's goal.edit), its UPDATE masking the fields whose
// value changes; did reports whether anything is written.
func (m *goalCall) update(i int, p GoalPatch, g *goal.Goal) (did bool, err error) {
	if p.Title == nil && p.Target == nil && p.Start == nil && p.Unit == nil && p.Prefix == nil && p.Deadline == nil && p.Milestones == nil && p.Color == "" &&
		p.Why == nil && p.Area == nil && p.Measure == "" && p.StartDate == nil && p.Pinned == nil && p.Before == "" && p.After == "" && len(p.StepsOrder) == 0 {
		return false, errors.New("nothing to change: give a field to change besides the goal")
	}
	next := *g
	var paths []string
	measure, err := readMeasure(p.Measure, g.Measure)
	if err != nil {
		return false, err
	}
	if measure == goal.MeasureSteps && (p.Target != nil || p.Start != nil || p.Unit != nil || p.Prefix != nil || p.Milestones != nil) {
		return false, errNumberOfSteps
	}
	if measure != g.Measure {
		// One that was made by steps has no number of its own yet (create's 0 → 1).
		if measure == goal.MeasureNumber && p.Target == nil && g.StartValue == 0 && g.TargetValue == 1 {
			return false, errors.New("a goal by a number needs its target")
		}
		next.Measure, paths = measure, append(paths, "measure")
	}
	text := func(to *string, v *string, path string) {
		if v == nil {
			return
		}
		if s := cleanText(*v); s != *to {
			*to, paths = s, append(paths, path)
		}
	}
	number := func(to *float64, v *float64, path string) {
		if v == nil {
			return
		}
		if n := round2(*v); n != *to {
			*to, paths = n, append(paths, path)
		}
	}
	text(&next.Title, p.Title, "title")
	text(&next.Why, p.Why, "why")
	if p.Area != nil {
		area, err := readArea(*p.Area)
		if err != nil {
			return false, err
		}
		if area != next.Area {
			next.Area, paths = area, append(paths, "area")
		}
	}
	if p.Color != "" {
		hue, err := readHue(p.Color)
		if err != nil {
			return false, err
		}
		if hue != next.Color {
			next.Color, paths = hue, append(paths, "color")
		}
	}
	text(&next.Unit, p.Unit, "unit")
	text(&next.Prefix, p.Prefix, "prefix")
	number(&next.StartValue, p.Start, "start_value")
	number(&next.TargetValue, p.Target, "target_value")
	text(&next.StartDate, p.StartDate, "start_date")
	text(&next.Deadline, p.Deadline, "deadline")
	if p.Milestones != nil {
		if ms := onTheWay(next, *p.Milestones); !slices.Equal(ms, g.Milestones) {
			next.Milestones, paths = ms, append(paths, "milestones")
		}
	}
	if p.Pinned != nil {
		if err := m.pin(g.ID.String(), *p.Pinned); err != nil {
			return false, err
		}
	}
	moved, err := m.place(i, g, &next, p.Before, p.After)
	if err != nil {
		return false, err
	}
	if moved {
		paths = append(paths, "sort_key")
	}
	if len(paths) == 0 {
		return false, nil
	}
	if err := m.check(next, planner.OpUpdate, g); err != nil {
		return false, err
	}
	*g = next
	m.emit(i, next, pb.Op_OP_UPDATE, paths)
	return true, nil
}

// maxPinned is how many goals the top bar holds (ADR 0090).
const maxPinned = 3

// pin puts a goal behind those in the top bar, or takes it off.
func (m *goalCall) pin(id string, on bool) error {
	m.pinned = slices.DeleteFunc(slices.Clone(m.pinned), func(p string) bool { return !on && p == id })
	if !on || slices.Contains(m.pinned, id) {
		return nil
	}
	if len(m.pinned) == maxPinned {
		return fmt.Errorf("the top bar holds %d goals: take one off first (pinned false); ask the person which", maxPinned)
	}
	m.pinned = append(m.pinned, id)
	return nil
}

// place gives next, goal g as its change leaves it, the key right beside the goal before or after names; others that need a new
// key get their own UPDATE.
func (m *goalCall) place(i int, g, next *goal.Goal, before, after string) (bool, error) {
	arg, isAfter, err := beside(before, after)
	if err != nil || arg == "" {
		return false, err
	}
	target, err := m.b.find(arg)
	if err != nil {
		return false, err
	}
	if target == g {
		return false, errors.New("it cannot stand beside itself")
	}
	var set []keyed
	for _, x := range m.b.live() {
		set = append(set, keyed{x.ID, x.SortKey})
	}
	keys := dropKeys(set, g.ID, target.ID, isAfter)
	for _, x := range m.b.live() {
		if key, ok := keys[x.ID]; ok && x != g {
			x.SortKey = key
			m.emit(i, *x, pb.Op_OP_UPDATE, []string{"sort_key"})
		}
	}
	key, ok := keys[g.ID]
	if ok {
		next.SortKey = key
	}
	return ok, nil
}

// live are the goals not in Trash in the person's order.
func (b *goalBook) live() []*goal.Goal {
	out := slices.DeleteFunc(slices.Clone(b.rows), func(g *goal.Goal) bool { return g.DeletedAt != nil })
	slices.SortStableFunc(out, func(x, y *goal.Goal) int {
		return cmp.Or(strings.Compare(x.SortKey, y.SortKey), bytes.Compare(x.ID[:], y.ID[:]))
	})
	return out
}

// orderSteps gives the open steps of g keys in the order of ids (ADR 0069): those named first, then the others that have a
// place; one never placed follows by its date, as in the app.
func (t *toolset) orderSteps(ctx context.Context, c Caller, m *goalCall, item int, g *goal.Goal, ids []string) (bool, error) {
	rows, err := t.q.AssistantGoalSteps(ctx, q.AssistantGoalStepsParams{WorkspaceID: pgUUID(c.WorkspaceID), GoalIds: []pgtype.UUID{pgUUID(g.ID)}})
	if err != nil {
		return false, broken{fmt.Errorf("steps: %w", err)}
	}
	byID := map[uuid.UUID]q.Task{}
	for _, r := range rows {
		byID[r.ID.Bytes] = r
	}
	var order []q.Task
	for k, s := range ids {
		id, err := uuid.Parse(strings.TrimSpace(s))
		r, ok := byID[id]
		if err != nil || !ok {
			return false, fmt.Errorf("step %d is no open step of it, or is named twice (find_tasks gives the ids)", k+1)
		}
		delete(byID, id)
		order = append(order, r)
	}
	var rest []q.Task
	for _, r := range rows {
		if _, ok := byID[r.ID.Bytes]; ok && r.GoalSortKey != "" {
			rest = append(rest, r)
		}
	}
	slices.SortStableFunc(rest, func(x, y q.Task) int { return strings.Compare(x.GoalSortKey, y.GoalSortKey) })
	did := false
	order = append(order, rest...)
	for k, key := range planner.KeysAfter("", len(order)) {
		if order[k].GoalSortKey == key {
			continue
		}
		did = true
		m.muts = append(m.muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: uuid.UUID(order[k].ID.Bytes).String(), Op: pb.Op_OP_UPDATE,
			Patch: &pb.Mutation_Task{Task: &pb.Task{GoalSortKey: key}}, Mask: &fieldmaskpb.FieldMask{Paths: []string{"goal_sort_key"}}})
		m.parts = append(m.parts, part{item: item, what: "Its step “" + clip(order[k].Title) + "” was not moved"})
	}
	return did, nil
}

// logNumbers builds the call's numbers (the web's goal.log, goal.editCheckin and goal.deleteCheckin): one a day, each an item of the
// call under its goal. It answers how many are written.
func (t *toolset) logNumbers(ctx context.Context, c Caller, m *goalCall, in ManageGoalsIn, names *[]string, items *[]*goal.Goal) (int, error) {
	if len(in.Log)+len(in.Logged) == 0 {
		return 0, nil
	}
	var ids []pgtype.UUID
	for _, g := range m.b.rows {
		ids = append(ids, pgUUID(g.ID))
	}
	rows, err := t.q.AssistantCheckinsOfGoals(ctx, q.AssistantCheckinsOfGoalsParams{WorkspaceID: pgUUID(c.WorkspaceID), GoalIds: nonNil(ids)})
	if err != nil {
		return 0, fmt.Errorf("%s: check-ins: %w", toolManageGoals, err)
	}
	stored := make([]*pb.GoalCheckin, len(rows))
	for i, r := range rows {
		stored[i] = entity.GoalCheckinToPB(r)
	}
	written := 0
	emit := func(name string, g *goal.Goal, op pb.Op, row *pb.GoalCheckin, paths ...string) error {
		if op != pb.Op_OP_PURGE {
			id, err := uuid.Parse(row.Id)
			if err != nil {
				return broken{err}
			}
			ck := goalcheckin.Checkin{ID: id, WorkspaceID: c.WorkspaceID, GoalID: g.ID, Date: row.Date, Value: row.Value, Source: goalcheckin.SourceManual}
			f := goalcheckin.Facts{GoalFound: true, GoalLive: true, GoalSameWS: true, GoalStartDate: g.StartDate, GoalBySteps: g.Measure == goal.MeasureSteps, ClientToday: m.latest}
			if f.GoalBySteps {
				return errNumberOfSteps
			}
			if row.Date < g.StartDate {
				return fmt.Errorf("the goal starts on %s: give a later day, or an earlier start_date", g.StartDate)
			}
			if e := goalcheckin.Validate(ck, planner.OpCreate, f); e != nil {
				return errors.New(e.Message)
			}
		}
		mut := &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN, Id: row.Id, Op: op}
		if len(paths) > 0 {
			mut.Patch, mut.Mask = &pb.Mutation_GoalCheckin{GoalCheckin: row}, &fieldmaskpb.FieldMask{Paths: paths}
		}
		m.muts, m.parts = append(m.muts, mut), append(m.parts, part{item: len(*items)})
		*names, *items = append(*names, name), append(*items, g)
		written++
		return nil
	}
	for i, l := range in.Log {
		name := numbered("Number", i, l.Goal)
		g, err := m.b.find(l.Goal)
		if err != nil {
			return 0, itemRefusal(toolManageGoals, name, err)
		}
		date, err := lifeDay(l.Date, max(m.today, g.StartDate)) // one that starts tomorrow is logged on its first day
		if err != nil {
			return 0, itemRefusal(toolManageGoals, name, err)
		}
		value := round2(l.Value)
		at := slices.IndexFunc(stored, func(s *pb.GoalCheckin) bool { return s.GoalId == g.ID.String() && s.Date == date })
		switch {
		case at >= 0 && stored[at].Value == value:
		case at >= 0:
			stored[at].Value = value
			err = emit(name, g, pb.Op_OP_UPDATE, &pb.GoalCheckin{Id: stored[at].Id, Date: date, Value: value}, "value")
		default:
			row := &pb.GoalCheckin{Id: uuid.Must(uuid.NewV7()).String(), GoalId: g.ID.String(), Date: date, Value: value, Source: pb.CheckinSource_CHECKIN_SOURCE_MANUAL}
			stored = append(stored, row)
			err = emit(name, g, pb.Op_OP_CREATE, row, "goal_id", "date", "value", "source")
		}
		if err != nil {
			return 0, itemRefusal(toolManageGoals, name, err)
		}
	}
	for i, p := range in.Logged {
		name := numbered("Logged number", i, "")
		at := slices.IndexFunc(stored, func(s *pb.GoalCheckin) bool { return s.Id == strings.ToLower(strings.TrimSpace(p.ID)) })
		var g *goal.Goal
		if at >= 0 {
			g, err = m.b.find(stored[at].GoalId)
		} else {
			err = errors.New("no number has that id (get_goals with the goal shows them)")
		}
		switch {
		case err != nil:
		case (p.Value == nil) != p.Remove:
			err = errors.New("give a value or remove")
		case p.Remove:
			err = emit(name, g, pb.Op_OP_PURGE, &pb.GoalCheckin{Id: stored[at].Id})
			stored = slices.Delete(stored, at, at+1)
		case round2(*p.Value) != stored[at].Value:
			stored[at].Value = round2(*p.Value)
			err = emit(name, g, pb.Op_OP_UPDATE, &pb.GoalCheckin{Id: stored[at].Id, Date: stored[at].Date, Value: stored[at].Value}, "value")
		}
		if err != nil {
			return 0, itemRefusal(toolManageGoals, name, err)
		}
	}
	return written, nil
}

// check is goal.Validate of g as the engine will run it, its refusal in the tool's words where the planner's name
// fields the tool does not have.
func (m *goalCall) check(g goal.Goal, op planner.Op, prev *goal.Goal) error {
	if g.Deadline != "" && g.Deadline <= g.StartDate {
		return fmt.Errorf("its deadline must be a day after %s, the day it starts", g.StartDate)
	}
	if g.TargetValue == g.StartValue {
		return errors.New("its target must differ from its start")
	}
	if e := goal.Validate(g, op, goal.Facts{Prev: prev, ClientToday: m.latest}); e != nil {
		return errors.New(e.Message)
	}
	return nil
}

func (m *goalCall) emit(i int, g goal.Goal, op pb.Op, paths []string) {
	p := entity.ToPBGoal(g)
	p.WorkspaceId, p.CreatedAt, p.UpdatedAt = "", nil, nil
	m.muts = append(m.muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_GOAL, Id: g.ID.String(), Op: op, Patch: &pb.Mutation_Goal{Goal: p},
		Mask: &fieldmaskpb.FieldMask{Paths: paths}})
	m.parts = append(m.parts, part{item: i})
}

// onTheWay is ms rounded, each once, from g's start toward its target, as the planner wants them.
func onTheWay(g goal.Goal, ms []float64) []float64 {
	if len(ms) == 0 {
		return nil
	}
	out := make([]float64, len(ms))
	for i, v := range ms {
		out[i] = round2(v)
	}
	slices.Sort(out)
	out = slices.Compact(out)
	if g.TargetValue < g.StartValue {
		slices.Reverse(out)
	}
	return out
}

// round2 is v with at most 2 decimals, as the app keeps a goal's numbers (the web's roundValue).
func round2(v float64) float64 {
	if math.IsNaN(v) || math.Abs(v) >= 1e15 { // beyond it a double has no hundredths; not a number: the planner refuses it
		return v
	}
	return math.Round(v*100) / 100
}

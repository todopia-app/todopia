package tools

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/goal"
	"todopia/server/internal/planner/list"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

// toolManageGoals is manage_goals' name.
const toolManageGoals = "manage_goals"

// NewGoal is one goal manage_goals creates.
type NewGoal struct {
	Title      string    `json:"title" jsonschema:"What the person wants to reach, in their words (Open my online shop)."`
	Target     float64   `json:"target" jsonschema:"The number it is reached at (10 for ten first orders). A goal without a number of its own takes a measurable one: agree on it with the person."`
	Start      float64   `json:"start,omitempty" jsonschema:"The number it starts from: where the person is today; 0 when absent."`
	Unit       string    `json:"unit,omitempty" jsonschema:"Written after its numbers: orders, km, books; at most 24 characters."`
	Prefix     string    `json:"prefix,omitempty" jsonschema:"Written before its numbers: $; at most 3 characters."`
	Deadline   string    `json:"deadline,omitempty" jsonschema:"The day to reach it by, YYYY-MM-DD, after today; none when absent."`
	Milestones []float64 `json:"milestones,omitempty" jsonschema:"Up to 10 numbers to mark on the way, strictly between start and target."`
	Color      string    `json:"color,omitempty" jsonschema:"blue, green, red, orange, purple, pink, amber or neutral; the colour after the newest goal's when absent."`
}

// GoalPatch is one goal's change: every field left out stays as it is.
type GoalPatch struct {
	Goal       string     `json:"goal" jsonschema:"The goal to change: its id or title (get_goals)."`
	Title      *string    `json:"title,omitempty"`
	Target     *float64   `json:"target,omitempty"`
	Start      *float64   `json:"start,omitempty"`
	Unit       *string    `json:"unit,omitempty" jsonschema:"An empty one removes it."`
	Prefix     *string    `json:"prefix,omitempty" jsonschema:"An empty one removes it."`
	Deadline   *string    `json:"deadline,omitempty" jsonschema:"YYYY-MM-DD; an empty one removes it."`
	Milestones *[]float64 `json:"milestones,omitempty" jsonschema:"All its milestones, replacing the ones it has; [] for none."`
	Color      string     `json:"color,omitempty"`
}

// ManageGoalsIn is manage_goals' input.
type ManageGoalsIn struct {
	Create  []NewGoal   `json:"create,omitempty" jsonschema:"Goals to create, in order, each after the goals there are."`
	Update  []GoalPatch `json:"update,omitempty" jsonschema:"Changes to existing goals, each goal once."`
	Zone    string      `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) for today, the day a new goal starts, when the person says where they are; theirs when absent."`
	Summary string      `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia (Set the shop goal); Created N goals / Changed N goals when absent."`
}

func addManageGoals(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolManageGoals, "Manage goals",
		"Creates and changes the person's goals in one change the person can undo, up to 50. A goal is a number moving from "+
			"a start to a target by a deadline, with milestones on the way (10 first orders, 21 km, $10,000 saved). To break a "+
			"goal into steps, create it first, then give its id as goal to create_tasks: each step a task with a date, its "+
			"smaller parts as subtasks. The number a goal is at is logged by the person in todopia. The whole call is checked "+
			"first: a problem with any goal changes nothing and names it. Answers each goal as it is now and the change's id.", false), t.manageGoals)
}

// errNoGoals answers a manage_goals call without a goal.
var errNoGoals error = &refusal{msg: "Give at least one goal to create or change."}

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
}

func (t *toolset) manageGoals(ctx context.Context, c Caller, in ManageGoalsIn) (ChangeOut, error) {
	n := len(in.Create) + len(in.Update)
	if n == 0 {
		return ChangeOut{}, errNoGoals
	}
	if n > maxOrganize {
		return ChangeOut{}, &refusal{msg: fmt.Sprintf("At most %d goals in one call; this one has %d: send them in parts.", maxOrganize, n)}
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
		names, items = append(names, name), append(items, g)
	}
	if summary == "" {
		summary = summarize("goal", tally{"created", len(in.Create)}, tally{"changed", changedGoals})
	}
	out := ChangeOut{Summary: summary, Done: []ItemOut{}, Failed: []Failure{}}
	done := make([]bool, len(items))
	for i := range done {
		done[i] = true
	}
	actionID := uuid.Nil
	if len(m.muts) > 0 {
		var results []*pb.MutationResult
		if actionID, results, err = t.push(ctx, c, toolManageGoals, summary, m.muts); err != nil {
			return ChangeOut{}, err
		}
		done, out.Failed = failures(m.parts, results, names)
	}
	for i, g := range items {
		if done[i] {
			out.Done = append(out.Done, ItemOut{Kind: "goal", ID: g.ID.String(), Name: g.Title, Color: g.Color})
		}
	}
	return changed(out, actionID), nil
}

// create validates and builds item i, a new goal (the web's goal.create): it starts today, after every goal there is.
func (m *goalCall) create(i int, ng NewGoal) (*goal.Goal, error) {
	color := list.NextHue(m.b.newestColor)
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
		SortKey: planner.KeyBetween(m.b.lastKey, ""), StartValue: round2(ng.Start), TargetValue: round2(ng.Target), StartDate: m.today,
		Deadline: strings.TrimSpace(ng.Deadline)}
	g.Milestones = onTheWay(*g, ng.Milestones)
	if err := m.check(*g, planner.OpCreate, nil); err != nil {
		return nil, err
	}
	m.b.rows = append(m.b.rows, g)
	m.b.newestColor, m.b.lastKey = color, g.SortKey
	m.emit(i, *g, pb.Op_OP_CREATE, []string{"title", "color", "unit", "prefix", "start_value", "start_date", "target_value", "deadline", "milestones", "sort_key"})
	return g, nil
}

// update validates and builds item i, the change p of goal g (the web's goal.edit), its UPDATE masking the fields whose
// value changes; did reports whether anything is written.
func (m *goalCall) update(i int, p GoalPatch, g *goal.Goal) (did bool, err error) {
	if p.Title == nil && p.Target == nil && p.Start == nil && p.Unit == nil && p.Prefix == nil && p.Deadline == nil && p.Milestones == nil && p.Color == "" {
		return false, errors.New("nothing to change: give a field to change besides the goal")
	}
	next := *g
	var paths []string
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
	text(&next.Deadline, p.Deadline, "deadline")
	if p.Milestones != nil {
		if ms := onTheWay(next, *p.Milestones); !slices.Equal(ms, g.Milestones) {
			next.Milestones, paths = ms, append(paths, "milestones")
		}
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

package actions

import (
	"cmp"
	"fmt"
	"slices"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/planner"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Outcome is what an undo did, counted by item: a task, a list, a tag or a goal the action changed. A link counts as its
// task; a repeating task's completed occurrence or "this and following" split (the copy and its subtasks, the series,
// the subtasks its advance reopened) as the series.
type Outcome struct {
	// Undone counts the items wholly back as they were before the action (or already so: a create the person trashed
	// since, a group the person put back).
	Undone int
	// Kept counts the items of which something stays as it was changed since: a group the person changed, a row moved
	// to Trash or emptied from it, a batch restored, a link whose task or tag is in Trash, a change the engine refused,
	// a list, task or tag the action created or restored that now holds a row of the person's (ruling R50), a goal with
	// a number the person logged.
	Kept int
	// KeptTitles are the kept items' titles (as they are now), in the action's order.
	KeptTitles []string
	// KeptKind is the kind every kept item shares (task, list, tag or goal); ENTITY_KIND_UNSPECIFIED when they differ or
	// nothing is kept.
	KeptKind pb.EntityKind
}

// Inverse is the undo of action a over the rows as they are now (current, by id: tasks, lists, tags and links, trashed
// ones included; a row absent was purged; the tasks' ancestors too) and holding (the lists, tasks and tags a created
// or restored that hold, now, a live row a's steps never touched and its restores did not bring back: a task the
// person put into a created list, a subtask added under it, the person's own task tagged with a created tag — Undo
// reads them) and heights (the height of the live subtree of each row whose place the action changed, 1 for a leaf, a
// row absent 1 — Undo reads them), a pure function:
// the mutations to apply, in order, and what they do, counted by item. It runs the action backwards, each step's
// inverse against the rows as the earlier inverses leave them:
//
//   - the UPDATE steps of a row (consecutive, whatever other rows came between) go back as one UPDATE to the row as it
//     was before the first of them: each group (Groups) the action changed whose values still are what the action
//     wrote; a group changed since is kept, one already back counts as undone; a row in Trash or purged keeps them all
//     (delete beats update: nothing in Trash is changed or brought back). A place the engine would not take the row
//     back to (returns: the container it was in gone, in Trash, below the row now, or too deep for its subtree) is
//     kept as the person's change since: no move back is sent, the row counts kept and stays where it is, holding the
//     container it is in, and its other groups go back;
//   - a create goes to Trash even if edited since (a DELETE with no batch: Undo mints one per root); a row it created
//     under another one it created goes with that one (no batch of its own) unless the person moved it out since; the
//     links it made on what it created go to Trash with their task; a row in Trash or purged already is left as it is;
//   - a move to Trash restores its batch while the row is still in it; a restore moves its root to Trash again while it
//     is live;
//   - a list, a task or a tag it created or restored that holds (holds) a live row of the person's — one holding names,
//     or a row of the steps the inverse leaves inside it, a row of the person's whose move into it is kept — is kept,
//     counted with its title, and what the action created inside it goes to Trash on its own (ruling R50: the person's
//     rows never go to Trash with it);
//   - a link it made is unlinked while it is there, one it removed is made again (its own id) while it is absent, both
//     only while its task and its tag are live (a link of a row in Trash is kept with it);
//   - a life record goes back by groups of its fields, and one the action made is purged only while nobody changed it
//     (life.go, ADR 0101);
//   - a repeating task's completed occurrence (a copy created by the action beside a series whose repeat or schedule
//     it changed: the copy's list, parent and title are the series' as the series' next UPDATE step found it) is one
//     unit with the series' repeat and schedule and the series' subtasks its advance reopened: undone together while
//     the series is live and its repeat and schedule are still what the action wrote, else kept whole. A "this and
//     following" split, whose new series is such a copy with its copied subtasks, is one unit likewise.
//
// err is a row that does not decode or encode on the way (bad stored data, named by its kind and id): the inverse is
// then not to be applied.
func Inverse(a Action, current map[uuid.UUID]*pb.Change, holding map[uuid.UUID]bool, heights map[uuid.UUID]int) ([]*pb.Mutation, Outcome, error) {
	p, err := newPlan(a, current, holding, heights)
	if err != nil {
		return nil, Outcome{}, err
	}
	return p.muts, p.outcome(), nil
}

// plan is an inverse being built: its mutations, the item each one is for, and the items' outcomes.
type plan struct {
	a       Action
	current map[uuid.UUID]*pb.Change

	logs    map[uuid.UUID]*rowLog
	created map[uuid.UUID]bool
	// restored are the rows the action's restores brought back with their roots (Step.Restored): they go back to
	// Trash with their batch, so none of them makes a container hold.
	restored map[uuid.UUID]bool
	// series are the repeat units by series id, unitOf the unit of a copy (a created row whose creation root is a
	// copy) and of a reopened subtask.
	series map[uuid.UUID]*unit
	unitOf map[uuid.UUID]*unit
	// trashing are the created rows the undo moves to Trash (live, their unit undone, not holding a row of the
	// person's); holding the containers Undo found holding one (see Inverse); deferred, by container, the created rows
	// that were to go to Trash with it, sent on their own when it turns out to hold one.
	trashing map[uuid.UUID]bool
	holding  map[uuid.UUID]bool
	deferred map[uuid.UUID][]uuid.UUID
	// heights are the live subtree heights of the rows whose place the action changed (see Inverse).
	heights map[uuid.UUID]int
	// sim is each row as the inverse so far leaves it (a clone of current; nil = absent), links by presence.
	sim   map[uuid.UUID]protoreflect.Message
	links map[uuid.UUID]bool
	lives lives

	muts  []*pb.Mutation
	owner []uuid.UUID
	items map[uuid.UUID]*item
	order []uuid.UUID
	// err is the first row that did not decode or encode: the plan stops there.
	err error
}

// fail records err as the plan's (the first one stands).
func (p *plan) fail(err error) {
	if p.err == nil {
		p.err = fmt.Errorf("actions: inverse: %w", err)
	}
}

// rowLog is a row's steps in the action, in order.
type rowLog struct {
	kind  pb.EntityKind
	id    uuid.UUID
	steps []int
}

// trashable reports whether a row of kind goes to Trash: a create of it is undone by that. A link, a life record and a
// goal's check-in have logs of their own, an attachment none (see attachment in run).
func trashable(kind pb.EntityKind) bool {
	switch kind {
	case pb.EntityKind_ENTITY_KIND_TASK, pb.EntityKind_ENTITY_KIND_LIST, pb.EntityKind_ENTITY_KIND_TAG, pb.EntityKind_ENTITY_KIND_GOAL:
		return true
	}
	return false
}

// logsOf is each row's steps in action a, the rows it created (the trashable ones) and the rows its restores
// brought back with their roots (Step.Restored).
func logsOf(a Action) (logs map[uuid.UUID]*rowLog, created, restored map[uuid.UUID]bool) {
	logs, created, restored = map[uuid.UUID]*rowLog{}, map[uuid.UUID]bool{}, map[uuid.UUID]bool{}
	for i, s := range a.Steps {
		for _, r := range s.Restored {
			restored[r] = true
		}
		l, ok := logs[s.ID]
		if !ok {
			l = &rowLog{kind: s.Entity, id: s.ID}
			logs[s.ID] = l
			if s.Op == pb.Op_OP_CREATE && trashable(s.Entity) {
				created[s.ID] = true
			}
		}
		l.steps = append(l.steps, i)
	}
	return logs, created, restored
}

// unit is a repeating task's completed occurrence or split: the series, the run of its steps whose repeat or schedule
// it changed, and whether those still hold what the action wrote.
type unit struct {
	series uuid.UUID
	run    []int
	holds  bool
}

// item is an entity the outcome counts. A part (a subtask a unit reopened) counts only when it is kept: undone, it is
// its unit's series.
type item struct {
	kind         pb.EntityKind
	title        string
	part         bool
	undone, kept bool
}

func newPlan(a Action, current map[uuid.UUID]*pb.Change, holding map[uuid.UUID]bool, heights map[uuid.UUID]int) (*plan, error) {
	logs, created, restored := logsOf(a)
	p := &plan{a: a, current: current, logs: logs, created: created, restored: restored, series: map[uuid.UUID]*unit{},
		unitOf: map[uuid.UUID]*unit{}, trashing: map[uuid.UUID]bool{}, holding: holding, deferred: map[uuid.UUID][]uuid.UUID{},
		heights: heights, sim: map[uuid.UUID]protoreflect.Message{}, links: map[uuid.UUID]bool{}, items: map[uuid.UUID]*item{}}
	for id, c := range current {
		switch {
		case c.GetTaskTag() != nil:
			p.links[id] = true
		case rowOf(c) != nil:
			p.sim[id] = proto.Clone(rowOf(c).Interface()).ProtoReflect()
		}
	}
	p.lives = livesOf(a, current)
	p.findUnits()
	if p.err != nil {
		return nil, p.err
	}
	// A completed occurrence's copy that holds a row of the person's (a subtask added under it) keeps its unit whole:
	// the copy cannot go to Trash, so the series does not go back either.
	for id, un := range p.unitOf {
		if p.created[id] && p.holding[id] {
			un.holds = false
		}
	}
	p.findTrashing()
	p.registerItems()
	p.run()
	if p.err != nil {
		return nil, p.err
	}
	return p, nil
}

// --- units ---

// findUnits pairs each copy the action created with the series whose next UPDATE step follows it, and the series'
// subtasks the same run reopened, then decides whether each unit holds.
func (p *plan) findUnits() {
	for i, s := range p.a.Steps {
		if s.Op != pb.Op_OP_CREATE || s.Entity != pb.EntityKind_ENTITY_KIND_TASK || p.creationRoot(s.ID) != s.ID {
			continue
		}
		cp := s.After.GetTask()
		for j := i + 1; j < len(p.a.Steps); j++ {
			u := p.a.Steps[j]
			if u.Op != pb.Op_OP_UPDATE || u.Entity != pb.EntityKind_ENTITY_KIND_TASK || p.created[u.ID] {
				continue
			}
			b := u.Before.GetTask()
			if b.GetRrule() == "" || b.GetListId() != cp.GetListId() || b.GetParentTaskId() != cp.GetParentTaskId() || b.GetTitle() != cp.GetTitle() {
				continue
			}
			un := p.series[u.ID]
			if un == nil {
				run := p.runAt(u.ID, j)
				before, after := rowOf(p.a.Steps[run[0]].Before), rowOf(p.a.Steps[run[len(run)-1]].After)
				if before == nil || after == nil {
					break // a stored step without its row (bad data): no unit, the run is kept (revert)
				}
				if sameGroup(before, after, schedulePaths) && sameGroup(before, after, repeatPaths) {
					break // a series whose occurrence the action did not change: no unit
				}
				un = &unit{series: u.ID, run: run}
				p.series[u.ID] = un
			}
			p.unitOf[s.ID] = un
			break
		}
	}
	for _, un := range p.series {
		before, after := rowOf(p.a.Steps[un.run[0]].Before), rowOf(p.a.Steps[un.run[len(un.run)-1]].After)
		cur := p.sim[un.series]
		un.holds = live(cur) && sameGroup(cur, after, schedulePaths) && sameGroup(cur, after, repeatPaths)
		if !un.holds {
			continue
		}
		// The series' schedule and repeat must go back whole, the planner's normalization allowing (R37).
		write, _ := choose(pb.EntityKind_ENTITY_KIND_TASK, before, after, cur, un, nil)
		write, _, err := settle(pb.EntityKind_ENTITY_KIND_TASK, cur, before, write)
		if err != nil {
			p.fail(err)
			return
		}
		for _, g := range [][]string{schedulePaths, repeatPaths} {
			if !sameGroup(before, after, g) && !slices.ContainsFunc(write, func(w []string) bool { return w[0] == g[0] }) {
				un.holds = false
			}
		}
	}
	// The subtasks a series' advance reopened: a run of the status alone, closed to to-do, after the series' step, of a
	// task below it now (the nearest series above).
	for id, l := range p.logs {
		if l.kind != pb.EntityKind_ENTITY_KIND_TASK || p.created[id] || !p.reopens(l.steps) {
			continue
		}
		if un := p.seriesAbove(id, l.steps[0]); un != nil {
			p.unitOf[id] = un
		}
	}
	// A created row whose creation root is a copy belongs to the copy's unit.
	for id := range p.created {
		if un, ok := p.unitOf[p.creationRoot(id)]; ok {
			p.unitOf[id] = un
		}
	}
}

// runAt is the run of row id's UPDATE steps that holds step j (runOf).
func (p *plan) runAt(id uuid.UUID, j int) []int { return runOf(p.a, p.logs[id].steps, j) }

// runOf is the run of UPDATE steps of action a that holds step j among a row's steps: the UPDATE steps next to it in
// the row's own steps, until another op.
func runOf(a Action, steps []int, j int) []int {
	k := slices.Index(steps, j)
	lo, hi := k, k
	for lo > 0 && a.Steps[steps[lo-1]].Op == pb.Op_OP_UPDATE {
		lo--
	}
	for hi < len(steps)-1 && a.Steps[steps[hi+1]].Op == pb.Op_OP_UPDATE {
		hi++
	}
	return steps[lo : hi+1]
}

// reopens reports whether steps are UPDATEs that changed the status alone, from done or won't do to to-do.
func (p *plan) reopens(steps []int) bool {
	for _, i := range steps {
		if p.a.Steps[i].Op != pb.Op_OP_UPDATE {
			return false
		}
	}
	before, after := rowOf(p.a.Steps[steps[0]].Before), rowOf(p.a.Steps[steps[len(steps)-1]].After)
	if before == nil || after == nil {
		return false // a stored step without its row (bad data): kept by its revert
	}
	for _, g := range Groups[pb.EntityKind_ENTITY_KIND_TASK] {
		if g[0] != "status" && !sameGroup(before, after, g) {
			return false
		}
	}
	from, to := p.a.Steps[steps[0]].Before.GetTask().GetStatus(), p.a.Steps[steps[len(steps)-1]].After.GetTask().GetStatus()
	return (from == pb.TaskStatus_TASK_STATUS_DONE || from == pb.TaskStatus_TASK_STATUS_WONT_DO) && to == pb.TaskStatus_TASK_STATUS_TODO
}

// seriesAbove is the unit of the nearest series above task id now (by the current rows' parents) whose step came
// before step first; nil when none.
func (p *plan) seriesAbove(id uuid.UUID, first int) *unit {
	for range 64 {
		parent, err := uuid.Parse(p.current[id].GetTask().GetParentTaskId())
		if err != nil {
			return nil
		}
		if un := p.series[parent]; un != nil && un.run[0] < first {
			return un
		}
		id = parent
	}
	return nil
}

// creationRoot is the topmost row the action created that created row id was created in (by the rows as created: a
// subtask under a created task, a top-level task or a list in a created list); id itself when none.
func (p *plan) creationRoot(id uuid.UUID) uuid.UUID {
	seen := map[uuid.UUID]bool{id: true}
	for {
		parent, ok := p.createdParent(id)
		if !ok || seen[parent] {
			return id
		}
		seen[parent] = true
		id = parent
	}
}

// createdParent is the row created row id was created in, when the action created that one too.
func (p *plan) createdParent(id uuid.UUID) (uuid.UUID, bool) {
	l := p.logs[id]
	if l == nil || !p.created[id] {
		return uuid.Nil, false
	}
	parent, ok := containerOf(rowOf(p.a.Steps[l.steps[0]].After))
	return parent, ok && p.created[parent]
}

// containerOf is the row a task, a list or a tag row is in: a task's parent task, else its list; a list's parent.
func containerOf(r protoreflect.Message) (uuid.UUID, bool) {
	if r == nil {
		return uuid.Nil, false
	}
	var s string
	switch m := r.Interface().(type) {
	case *pb.Task:
		s = cmp.Or(m.GetParentTaskId(), m.GetListId())
	case *pb.List:
		s = m.GetParentId()
	}
	id, err := uuid.Parse(s)
	return id, err == nil
}

// findTrashing decides which created rows go to Trash: the live ones whose unit is undone (a plain create's always).
func (p *plan) findTrashing() {
	for id := range p.created {
		if un, ok := p.unitOf[id]; ok && !un.holds {
			continue
		}
		if live(p.sim[id]) {
			p.trashing[id] = true
		}
	}
}

// --- items ---

// registerItems lists the items in the action's order, each with its kind and its title (as it is now, else as the
// action left it).
func (p *plan) registerItems() {
	for _, s := range p.a.Steps {
		id, part := p.itemOf(s)
		if id == uuid.Nil {
			continue
		}
		it, ok := p.items[id]
		if !ok {
			kind := s.Entity
			switch {
			case kind == pb.EntityKind_ENTITY_KIND_TASK_TAG || p.unitOf[s.ID] != nil:
				kind = pb.EntityKind_ENTITY_KIND_TASK
			case kind == pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN:
				kind = pb.EntityKind_ENTITY_KIND_GOAL
			}
			it = &item{kind: kind, part: part}
			p.items[id] = it
			p.order = append(p.order, id)
		}
		if t := title(p.current[id]); t != "" {
			it.title = t
		} else if t := cmp.Or(title(s.After), title(s.Before)); t != "" && id == s.ID {
			it.title = t
		}
	}
}

// itemOf is the item step s counts for: its row's, a link's task's, a unit's copy's (and its subtasks') series; part
// for a subtask the unit reopened. uuid.Nil for a link on a row the action created (it goes to Trash with it) and for a
// life record nobody counts (lives.owner).
func (p *plan) itemOf(s Step) (uuid.UUID, bool) {
	if s.Entity == pb.EntityKind_ENTITY_KIND_TASK_TAG {
		t, _ := linkEnds(s)
		if p.created[t] {
			return uuid.Nil, false
		}
		return t, false
	}
	switch s.Entity {
	case pb.EntityKind_ENTITY_KIND_LIFE_RECORD:
		return p.lives.owner(s), false
	case pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN:
		if g := goalOf(s); !p.created[g] {
			return g, false
		}
		return uuid.Nil, false
	case pb.EntityKind_ENTITY_KIND_ATTACHMENT:
		return uuid.Nil, false
	}
	if un, ok := p.unitOf[s.ID]; ok {
		if p.created[s.ID] {
			return un.series, false
		}
		return s.ID, true
	}
	return s.ID, false
}

func (p *plan) undone(id uuid.UUID) {
	if it := p.items[id]; it != nil {
		it.undone = true
	}
}

func (p *plan) kept(id uuid.UUID) {
	if it := p.items[id]; it != nil {
		it.kept = true
	}
}

func (p *plan) outcome() Outcome {
	out := Outcome{KeptTitles: []string{}}
	kinds := map[pb.EntityKind]bool{}
	for _, id := range p.order {
		it := p.items[id]
		switch {
		case it.kept:
			out.Kept++
			kinds[it.kind] = true
			if it.title != "" {
				out.KeptTitles = append(out.KeptTitles, it.title)
			}
		case !it.part:
			out.Undone++
		}
	}
	if len(kinds) == 1 {
		for k := range kinds {
			out.KeptKind = k
		}
	}
	return out
}

// --- the inverse ---

// event is one step's (or one run's) inverse, at the position of the action it undoes.
type event struct {
	pos int
	do  func()
}

// run builds the inverse: every event, latest first.
func (p *plan) run() {
	var evs []event
	for _, l := range p.logs {
		switch {
		case l.kind == pb.EntityKind_ENTITY_KIND_TASK_TAG:
			evs = append(evs, event{pos: l.steps[len(l.steps)-1], do: func() { p.link(l) }})
		case l.kind == pb.EntityKind_ENTITY_KIND_LIFE_RECORD:
			evs = append(evs, event{pos: l.steps[len(l.steps)-1], do: func() { p.life(l) }})
		case l.kind == pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN:
			evs = append(evs, event{pos: l.steps[len(l.steps)-1], do: func() { p.checkin(l) }})
		case l.kind == pb.EntityKind_ENTITY_KIND_ATTACHMENT:
			// A file is where a description shows it (ADR 0022): that goes back with the task's own step, and the file,
			// shown nowhere, is collected after its 30 days, as when the person takes it out.
		case p.created[l.id]:
			evs = append(evs, event{pos: l.steps[0], do: func() { p.uncreate(l.id) }})
		default:
			for k := 0; k < len(l.steps); {
				i := l.steps[k]
				switch p.a.Steps[i].Op {
				case pb.Op_OP_UPDATE:
					run := p.runAt(l.id, i)
					evs = append(evs, event{pos: run[len(run)-1], do: func() { p.revert(l.kind, l.id, run) }})
					k += len(run)
					continue
				case pb.Op_OP_DELETE:
					evs = append(evs, event{pos: i, do: func() { p.untrash(p.a.Steps[i]) }})
				case pb.Op_OP_RESTORE:
					evs = append(evs, event{pos: i, do: func() { p.unrestore(p.a.Steps[i]) }})
				default: // a row's purge (no tool sends one): gone for good
					evs = append(evs, event{pos: i, do: func() { p.kept(l.id) }})
				}
				k++
			}
		}
	}
	slices.SortFunc(evs, func(x, y event) int { return cmp.Compare(y.pos, x.pos) })
	for _, e := range evs {
		if p.err != nil {
			return
		}
		e.do()
	}
}

func (p *plan) emit(m *pb.Mutation, owner uuid.UUID) {
	p.muts = append(p.muts, m)
	p.owner = append(p.owner, owner)
}

// revert puts back the groups of a run of a row's UPDATE steps (see Inverse), one UPDATE for them all: the groups
// choose picks, less those the planner's normalization would not keep or that would make it change what the person
// owns now (settle, ruling R37), and less a place the engine would not take the row back to (kept: the row stays
// where it is) — revertOf.
func (p *plan) revert(kind pb.EntityKind, id uuid.UUID, run []int) {
	before, after := rowOf(p.a.Steps[run[0]].Before), rowOf(p.a.Steps[run[len(run)-1]].After)
	if before == nil || after == nil {
		p.kept(id) // a stored step without its row (bad data): nothing to compare, nothing written
		return
	}
	series := p.series[id]
	if series != nil && series.run[0] != run[0] {
		series = nil
	}
	reopened := p.unitOf[id]
	cur := p.sim[id]
	r, err := revertOf(kind, id, before, after, cur, series, reopened, p.row, p.heights[id])
	if err != nil {
		p.fail(err)
		return
	}
	write := r.write
	// A subtask its unit's kept reopening leaves as it is counts with the series.
	if (r.kept || len(r.unsafe) > 0) && (reopened == nil || reopened.holds) {
		p.kept(id)
	}
	p.undone(id)
	if reopened != nil {
		p.undone(reopened.series)
	}
	if len(write) == 0 {
		return
	}
	var paths, compared []string
	for _, g := range write {
		paths, compared = append(paths, written(g)...), append(compared, g...)
	}
	m := &pb.Mutation{Entity: kind, Id: id.String(), Op: pb.Op_OP_UPDATE, Mask: &fieldmaskpb.FieldMask{Paths: paths}}
	switch r := patchOf(before, paths).(type) {
	case *pb.Task:
		m.Patch = &pb.Mutation_Task{Task: r}
	case *pb.List:
		m.Patch = &pb.Mutation_List{List: r}
	case *pb.Tag:
		m.Patch = &pb.Mutation_Tag{Tag: r}
	case *pb.Goal:
		m.Patch = &pb.Mutation_Goal{Goal: r}
	case *pb.UserSettings:
		m.Patch = &pb.Mutation_UserSettings{UserSettings: r}
	case *pb.ExternalCalendar:
		m.Patch = &pb.Mutation_ExternalCalendar{ExternalCalendar: r}
	}
	setFields(cur, before, compared)
	p.emit(m, id)
}

// row is a row as the inverse so far leaves it (nil: absent).
func (p *plan) row(id uuid.UUID) protoreflect.Message { return p.sim[id] }

// reversal is what reverting a run of a row's UPDATE steps does (revertOf): the groups it writes back (write), whether
// a group the run changed is kept as it is now (kept: changed since, the row not live, or a place the engine would not
// take the row back to) and the groups that cannot go back as the planner normalizes them (unsafe).
type reversal struct {
	write, unsafe [][]string
	kept          bool
}

// leaves reports whether the reversal takes the row (kind) back to its place before: the place group among its write.
func (r reversal) leaves(kind pb.EntityKind) bool { return writesPlace(kind, r.write) }

// writesPlace reports whether groups hold kind's place group.
func writesPlace(kind pb.EntityKind, groups [][]string) bool {
	place := placePaths[kind]
	return place != nil && slices.ContainsFunc(groups, func(g []string) bool { return g[0] == place[0] })
}

// revertOf is the revert of row id's run (its row before and after the run, cur the row now, series and reopened its
// repeat units): the groups choose picks, less the place when the engine would not take the row back there (returns,
// over rows — the other rows as they are now, or as the inverse so far leaves them — with height, its live subtree's:
// the place is kept, as a change since, review I-1), less those settle keeps (ruling R37). revert sends it and
// movedBack reads it: one decision, so the undo's query and its inverse never disagree on which rows leave their
// container.
func revertOf(kind pb.EntityKind, id uuid.UUID, before, after, cur protoreflect.Message, series, reopened *unit,
	rows func(uuid.UUID) protoreflect.Message, height int) (reversal, error) {
	write, kept := choose(kind, before, after, cur, series, reopened)
	if writesPlace(kind, write) && !returns(id, before, rows, height) {
		place := placePaths[kind]
		write = slices.DeleteFunc(write, func(g []string) bool { return g[0] == place[0] })
		kept = true
	}
	write, unsafe, err := settle(kind, cur, before, write)
	if err != nil {
		return reversal{}, err
	}
	return reversal{write: write, unsafe: unsafe, kept: kept}, nil
}

// returns reports whether the engine takes row id (a task or a list) to its place in before, over rows (the rows by
// id: as they are now, or as the inverse so far leaves them) with height, its live subtree's: the container of that
// place — a task's parent task, else its list; a list's parent; none at the top level — is there and live, and the
// planner's own rule allows the row under it (planner.CheckAncestry over the container's chain: the row not on it, no
// deeper than planner.MaxDepth). Else the engine refuses the move (CodeNotFound, CodeDeleted, CodeCycle,
// CodeDepthExceeded), as when the person moved the old container to Trash or into the row since. The chain goes as far
// as the rows read: Undo reads every ancestor of the containers a revert returns to.
func returns(id uuid.UUID, before protoreflect.Message, rows func(uuid.UUID) protoreflect.Message, height int) bool {
	var container string
	switch b := before.Interface().(type) {
	case *pb.Task:
		if b.GetParentTaskId() == "" {
			l, err := uuid.Parse(b.GetListId())
			return err == nil && live(rows(l))
		}
		container = b.GetParentTaskId()
	case *pb.List:
		if b.GetParentId() == "" {
			return true
		}
		container = b.GetParentId()
	default:
		return true
	}
	c, err := uuid.Parse(container)
	if err != nil || !live(rows(c)) {
		return false
	}
	chain := []uuid.UUID{c}
	for at := c; len(chain) < 64; {
		next, ok := parentOf(rows(at))
		if !ok {
			break
		}
		chain, at = append(chain, next), next
	}
	return planner.CheckAncestry(id, chain, height) == nil
}

// parentOf is a task's parent task or a list's parent list (not a task's list): the chain the planner's depth counts.
func parentOf(r protoreflect.Message) (uuid.UUID, bool) {
	if r == nil {
		return uuid.Nil, false
	}
	var s string
	switch m := r.Interface().(type) {
	case *pb.Task:
		s = m.GetParentTaskId()
	case *pb.List:
		s = m.GetParentId()
	}
	id, err := uuid.Parse(s)
	return id, err == nil
}

// choose is the groups of a run (its row before and after, the row now) that go back, in Groups' order, and whether
// one is kept: each group the run changed, while it still holds what the run wrote (one already back needs nothing);
// none of a row not live; a series' schedule and repeat with its unit; a reopened subtask's status only with its
// unit holding.
func choose(kind pb.EntityKind, before, after, cur protoreflect.Message, series, reopened *unit) (write [][]string, kept bool) {
	for _, g := range Groups[kind] {
		if sameGroup(before, after, g) {
			continue
		}
		switch {
		case !live(cur):
			kept = true
		case series != nil && (g[0] == schedulePaths[0] || g[0] == repeatPaths[0]):
			if series.holds {
				write = append(write, g)
			} else {
				kept = true
			}
		case reopened != nil && !reopened.holds:
		case sameGroup(cur, after, g):
			write = append(write, g)
		case !sameGroup(cur, before, g):
			kept = true
		}
	}
	return write, kept
}

// uncreate moves created row id to Trash when it goes (findTrashing) and the row it is in does not go with it. One that
// holds a row of the person's stays, kept (ruling R50), and the created rows that were to go with it go on their own.
// The rows created inside id were created after it, so they are decided before it (run goes latest first).
func (p *plan) uncreate(id uuid.UUID) {
	owner := p.ownerOf(id)
	if un, ok := p.unitOf[id]; ok && !un.holds {
		p.kept(owner)
		return
	}
	if p.trashing[id] && p.holds(id) {
		p.trashing[id] = false
		p.kept(owner)
		for _, d := range p.deferred[id] {
			p.trash(d)
		}
		return
	}
	p.undone(owner)
	if !p.trashing[id] {
		return
	}
	if parent, ok := containerOf(p.sim[id]); ok && p.trashing[parent] {
		p.deferred[parent] = append(p.deferred[parent], id) // goes to Trash with the row it is in
		return
	}
	p.trash(id)
}

// ownerOf is the item a created row's inverse counts for: its unit's series, else itself.
func (p *plan) ownerOf(id uuid.UUID) uuid.UUID {
	if un, ok := p.unitOf[id]; ok {
		return un.series
	}
	return id
}

// trash moves created row id to Trash (a DELETE with no batch: Undo mints one).
func (p *plan) trash(id uuid.UUID) {
	p.emit(&pb.Mutation{Entity: p.logs[id].kind, Id: id.String(), Op: pb.Op_OP_DELETE}, p.ownerOf(id))
	setTrashed(p.sim[id], "")
}

// holds reports whether container c, a row the action created or restored, holds a live row of the person's as the
// inverse so far leaves the rows: one Undo found (holding: a row the steps never touched, inside it now), or a row of
// the steps that stays inside it — a row of the person's whose move into it is kept, a row the action created or
// restored that is kept itself. A created row still going to Trash goes with c and holds nothing; nor does a row a
// restore brought back with its root (restored), even one the action changed too: it goes back to Trash with its
// batch (ledger M1; what the person added below one, Undo found).
func (p *plan) holds(c uuid.UUID) bool {
	if p.holding[c] {
		return true
	}
	for id, r := range p.sim {
		if id != c && live(r) && !p.restored[id] && (!p.created[id] || !p.trashing[id]) && p.inside(id, c) {
			return true
		}
	}
	return false
}

// inside reports whether row id is below c as the inverse leaves the rows: c on its chain of containers (a task's
// parent tasks, the top one's list, the list's parents) as far as the rows read go. A subtask is in its parent, never
// in its own list_id: that follows its parent's (the engine moves a task's subtasks with it), which the undo's view of
// the subtask does not when it moves the parent back out (ledger I1).
func (p *plan) inside(id, c uuid.UUID) bool {
	r := p.sim[id]
	for range 64 {
		parent, ok := containerOf(r)
		if !ok {
			return false
		}
		if parent == c {
			return true
		}
		r = p.sim[parent]
	}
	return false
}

// untrash restores the batch a DELETE step trashed its row into, while the row is still in it.
func (p *plan) untrash(s Step) {
	cur := p.sim[s.ID]
	if cur == nil || live(cur) || batch(cur) != s.TrashBatchID {
		p.kept(s.ID)
		return
	}
	p.undone(s.ID)
	p.emit(&pb.Mutation{Entity: s.Entity, Id: s.ID.String(), Op: pb.Op_OP_RESTORE, TrashBatchId: s.TrashBatchID}, s.ID)
	setLive(cur)
}

// unrestore moves the root a RESTORE step brought back to Trash again, into a new batch, while it is live and holds no
// row of the person's (holds: one it holds stays, kept, ruling R50).
func (p *plan) unrestore(s Step) {
	cur := p.sim[s.ID]
	if live(cur) && p.holds(s.ID) {
		p.kept(s.ID)
		return
	}
	p.undone(s.ID)
	if !live(cur) {
		return
	}
	p.emit(&pb.Mutation{Entity: s.Entity, Id: s.ID.String(), Op: pb.Op_OP_DELETE}, s.ID)
	setTrashed(cur, "")
}

// link undoes the action's net change of a link: made → unlinked while there; removed → made again while absent; both
// only while its task and tag are live. A link on a task the action created goes to Trash with it.
func (p *plan) link(l *rowLog) {
	first, last := p.a.Steps[l.steps[0]], p.a.Steps[l.steps[len(l.steps)-1]]
	made, existed := last.Op == pb.Op_OP_CREATE, first.Op != pb.Op_OP_CREATE
	taskID, tagID := linkEnds(first)
	if made == existed || p.created[taskID] {
		return
	}
	switch present := p.links[l.id]; {
	case made != present: // as it was before the action already
	case !live(p.sim[taskID]) || !live(p.sim[tagID]):
		p.kept(taskID)
		return
	case made:
		p.emit(&pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK_TAG, Id: l.id.String(), Op: pb.Op_OP_PURGE}, taskID)
		p.links[l.id] = false
	default:
		p.emit(&pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK_TAG, Id: l.id.String(), Op: pb.Op_OP_CREATE,
			Patch: &pb.Mutation_TaskTag{TaskTag: &pb.TaskTag{Id: l.id.String(), TaskId: taskID.String(), TagId: tagID.String()}},
			Mask:  &fieldmaskpb.FieldMask{Paths: []string{"task_id", "tag_id"}}}, taskID)
		p.links[l.id] = true
	}
	p.undone(taskID)
}

// checkin undoes the action's change of a number logged on a goal, which has no trash of its own: one it logged is taken
// away and one it changed goes back while it says what the action wrote; one it took away is logged again with its id while
// the goal is live. It counts for its goal; with a goal the action made it goes.
func (p *plan) checkin(l *rowLog) {
	first, last := p.a.Steps[l.steps[0]], p.a.Steps[l.steps[len(l.steps)-1]]
	goal := goalOf(first)
	before, after := first.Before.GetGoalCheckin(), last.After.GetGoalCheckin()
	now := p.current[l.id].GetGoalCheckin()
	if p.created[goal] {
		return
	}
	p.undone(goal)
	holds := func(want *pb.GoalCheckin) bool {
		return now != nil && want != nil && sameGroup(now.ProtoReflect(), want.ProtoReflect(), Groups[l.kind][0])
	}
	m := &pb.Mutation{Entity: l.kind, Id: l.id.String()}
	switch {
	case before == nil && (after == nil || now == nil), before != nil && holds(before): // as it was already
		return
	case !live(p.sim[goal]):
		p.kept(goal)
		return
	case before != nil && after == nil && now == nil:
		m.Op, m.Mask = pb.Op_OP_CREATE, &fieldmaskpb.FieldMask{Paths: []string{"goal_id", "date", "value", "source"}}
		m.Patch = &pb.Mutation_GoalCheckin{GoalCheckin: &pb.GoalCheckin{Id: before.GetId(), GoalId: before.GetGoalId(), Date: before.GetDate(), Value: before.GetValue(), Source: before.GetSource()}}
	case !holds(after):
		p.kept(goal)
		return
	case before == nil:
		m.Op = pb.Op_OP_PURGE
	default:
		m.Op, m.Mask = pb.Op_OP_UPDATE, &fieldmaskpb.FieldMask{Paths: []string{"date", "value"}}
		m.Patch = &pb.Mutation_GoalCheckin{GoalCheckin: &pb.GoalCheckin{Id: before.GetId(), Date: before.GetDate(), Value: before.GetValue()}}
	}
	p.emit(m, goal)
}

// goalOf is the goal a check-in's step is for (from its row after or before).
func goalOf(s Step) uuid.UUID {
	c := s.After.GetGoalCheckin()
	if c == nil {
		c = s.Before.GetGoalCheckin()
	}
	id, _ := uuid.Parse(c.GetGoalId())
	return id
}

// linkEnds are a link step's task and tag (from its row before or after).
func linkEnds(s Step) (task, tag uuid.UUID) {
	l := s.After.GetTaskTag()
	if l == nil {
		l = s.Before.GetTaskTag()
	}
	task, _ = uuid.Parse(l.GetTaskId())
	tag, _ = uuid.Parse(l.GetTagId())
	return task, tag
}

// --- rows' Trash fields ---

// live: a row of a kind without Trash (the settings, a connected calendar) is while it is there.
func live(r protoreflect.Message) bool {
	if r == nil {
		return false
	}
	deleted := r.Descriptor().Fields().ByName("deleted_at")
	return deleted == nil || !r.Has(deleted)
}

func batch(r protoreflect.Message) string {
	return r.Get(r.Descriptor().Fields().ByName("trash_batch_id")).String()
}

// setTrashed marks the undo's view of a row as in Trash (in batch b: "" for one Undo mints); the time is a placeholder,
// as only its presence is read.
func setTrashed(r protoreflect.Message, b string) {
	if r == nil {
		return
	}
	fields := r.Descriptor().Fields()
	r.Set(fields.ByName("deleted_at"), protoreflect.ValueOfMessage((&timestamppb.Timestamp{Seconds: 1}).ProtoReflect()))
	r.Set(fields.ByName("trash_batch_id"), protoreflect.ValueOfString(b))
}

func setLive(r protoreflect.Message) {
	fields := r.Descriptor().Fields()
	r.Clear(fields.ByName("deleted_at"))
	r.Clear(fields.ByName("trash_batch_id"))
}

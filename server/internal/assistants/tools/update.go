package tools

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/repeat"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/planner/tasktag"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// maxUpdate is the most tasks one update_tasks call changes (spec §2).
const maxUpdate = 50

// TaskPatch is one task's change: every field left out stays as it is.
type TaskPatch struct {
	ID            string        `json:"id" jsonschema:"The task's id (find_tasks, get_agenda and get_task give it)."`
	Title         *string       `json:"title,omitempty"`
	Description   *string       `json:"description,omitempty" jsonschema:"Its description, in markdown, replacing the one it has; an empty one removes it."`
	List          *string       `json:"list,omitempty" jsonschema:"Moves it to the end of this list (its id or name, get_lists), at the top level: a subtask leaves its parent."`
	Parent        *string       `json:"parent,omitempty" jsonschema:"Moves it under this task (its id), after its subtasks; an empty one moves a subtask out to its list's top level."`
	Schedule      *ScheduleIn   `json:"schedule,omitempty" jsonschema:"Its new schedule, as create_tasks takes one."`
	ClearSchedule bool          `json:"clear_schedule,omitempty" jsonschema:"Removes its date, and with it its repeat and reminders."`
	Repeat        *RepeatIn     `json:"repeat,omitempty" jsonschema:"Its new repeat rule; without a mode it keeps its own. A task without a date starts today."`
	ClearRepeat   bool          `json:"clear_repeat,omitempty" jsonschema:"Stops it repeating."`
	Reminders     *[]ReminderIn `json:"reminders,omitempty" jsonschema:"Its reminders, replacing the ones it has, of its schedule's kind; [] for none."`
	Priority      *string       `json:"priority,omitempty" jsonschema:"high, medium, low or none."`
	Status        *string       `json:"status,omitempty" jsonschema:"todo (reopens a done or won't-do task with its closed parents, takes a backlog task out, makes a note a task); done or wont_do (closes it with its open subtasks; a repeating task one occurrence); backlog (someday: its date, repeat and reminders go); note (no checkbox, no date, no priority)."`
	Before        string        `json:"before,omitempty" jsonschema:"Puts it right before this task (its id), in that task's list and under its parent."`
	After         string        `json:"after,omitempty" jsonschema:"Puts it right after this task (its id); give before or after, not both."`
	Pinned        *bool         `json:"pinned,omitempty" jsonschema:"For a note: whether it stands first on the Notes page."`
	Skip          bool          `json:"skip,omitempty" jsonschema:"For a repeating task: true skips the occurrence (scope this, the default), or ends the repeat before it (scope following); nothing is kept of what is skipped. Alone with occurrence and scope. For the whole task use move_to_trash."`
	Goal          *string       `json:"goal,omitempty" jsonschema:"Makes it a step of this goal (its id or title, get_goals); an empty one unlinks it."`
	AddTags       []string      `json:"add_tags,omitempty" jsonschema:"Tag names to add, as create_tasks takes them: a missing tag is created."`
	RemoveTags    []string      `json:"remove_tags,omitempty" jsonschema:"Tag names to remove, in any case."`
	Occurrence    string        `json:"occurrence,omitempty" jsonschema:"For a repeating task: the occurrence the change is about, its date (YYYY-MM-DD, as get_agenda's occurrence gives it); the current one when absent."`
	Scope         string        `json:"scope,omitempty" jsonschema:"For a repeating task: this (the occurrence alone becomes a task of its own and takes the change; the default with occurrence), following (the task ends before the occurrence, and from it on a new repeating task, with a copy of its subtasks as open ones without dates (a repeating subtask is copied without its date and repeat), takes the change; a schedule for it must start after the occurrences the task keeps), all (the whole task; the default without occurrence)."`
}

// UpdateIn is update_tasks' input.
type UpdateIn struct {
	Tasks   []TaskPatch `json:"tasks" jsonschema:"The changes, 1 to 50, applied in this order, each seeing the ones before it."`
	Zone    string      `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) the times are in, when the person says where they are; theirs when absent."`
	Summary string      `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia (Moved the gym to Friday); Changed N tasks when absent."`
}

func addUpdateTasks(s *mcp.Server, t *toolset) {
	add(s, t, writeTool("update_tasks", "Update tasks",
		"Changes up to 50 tasks in one change the person can undo: the title, description, list or parent (a move), place among its neighbours, "+
			"schedule, repeat rule, reminders, priority, the goal it is a step of, tags (added or removed by name) and status (to do, done, won't "+
			"do, backlog, note). A repeating task's change is about one occurrence (this, the default when one is "+
			"given), that occurrence and the later ones (following: a new repeating task from it on, with a copy of its "+
			"subtasks as open ones without dates, so a repeating subtask is copied without its date and repeat), or the "+
			"whole task (all, the default); done or won't do completes one occurrence, skip leaves one out. Times are local, in the person's time zone. The whole call is checked "+
			"first: a problem with any task changes nothing and names the task. Answers the tasks as they are now and "+
			"the change's id.", false), t.updateTasks)
}

func (t *toolset) updateTasks(ctx context.Context, c Caller, in UpdateIn) (WriteOut, error) {
	if len(in.Tasks) == 0 {
		return WriteOut{}, errNoTasks
	}
	if n := len(in.Tasks); n > maxUpdate {
		return WriteOut{}, &refusal{msg: fmt.Sprintf("At most %d tasks in one call; this one has %d: send them in parts.", maxUpdate, n)}
	}
	summary, err := readSummary(in.Summary)
	if err != nil {
		return WriteOut{}, err
	}
	u, err := t.newUpdate(ctx, c, in)
	if err != nil {
		return WriteOut{}, err
	}
	if err := u.plan(ctx); err != nil {
		return WriteOut{}, err
	}
	muts, parts := u.tags.mutations()
	changed := 0
	for _, it := range u.items {
		if it.changed {
			changed++
		}
	}
	for _, s := range u.steps {
		muts, parts = append(muts, s.m), append(parts, s.p)
	}
	if len(muts) > engine.MaxMutations {
		return WriteOut{}, &refusal{msg: fmt.Sprintf("These changes, with the subtasks and tags they take along, make %d changes; one call makes "+
			"at most %d: send fewer tasks at once.", len(muts), engine.MaxMutations)}
	}
	if summary == "" {
		summary = countSummary("Changed", changed, "task")
	}
	out := WriteOut{Summary: summary, Zone: u.zone.Name, ZoneNote: u.zone.Note, Failed: []Failure{}}
	names := make([]string, len(u.items))
	for i, it := range u.items {
		names[i] = it.name
	}
	done := make([]bool, len(u.items))
	actionID := uuid.Nil
	if len(muts) > 0 {
		var results []*pb.MutationResult
		if actionID, results, err = t.push(ctx, c, "update_tasks", summary, muts); err != nil {
			return WriteOut{}, err
		}
		done, out.Failed = failures(parts, results, names)
	} else {
		for i := range done {
			done[i] = true
		}
	}
	var ids []uuid.UUID
	for i, it := range u.items {
		for _, id := range it.shown {
			if done[i] && !slices.Contains(ids, id) {
				ids = append(ids, id)
			}
		}
	}
	return t.answer(ctx, c, "update_tasks", out, actionID, ids, u.zone.Loc), nil
}

// update is an update_tasks call being validated and built: what it read, the projection of its own changes (world)
// and the push so far, in order.
type update struct {
	t  *toolset
	c  Caller
	in UpdateIn
	writeContext

	listRows []q.AssistantListNamesRow
	lists    map[uuid.UUID]bool
	// goals is each list's default goal and liveGoals the workspace's live goals (ADR 0076: a task moved into a list
	// without a live goal takes the list's).
	goals     listGoals
	liveGoals map[uuid.UUID]bool
	// goalsBySteps are those of them that are measured by their steps (ADR 0100).
	goalsBySteps map[uuid.UUID]bool
	// goalBook is read when a patch names a goal.
	goalBook *goalBook
	tags     *tagBook
	w        *world
	items    []*updateItem
	steps    []updateStep
	// merge is the step a patch's field groups write their row's UPDATE into (R27: one masked UPDATE of the union of
	// their paths); -1 when none is open.
	merge int
}

// updateItem is one patch as it is applied.
type updateItem struct {
	name string
	id   uuid.UUID
	// own are the rows the item is about: its task and the copies it makes; a mutation of another row (a subtask, a
	// parent, a link) is a part of it.
	own map[uuid.UUID]bool
	// shown are the tasks its answer shows: the copies it made, then its task.
	shown []uuid.UUID
	// touched are the task rows it wrote, in order: validated after it.
	touched []uuid.UUID
	changed bool
}

type updateStep struct {
	m *pb.Mutation
	p part
	// row and paths are a field groups' merged UPDATE's (merged): the row as their edits leave it, their paths' union.
	row    task.Task
	paths  []string
	merged bool
}

// refuse is item i's input problem err as the call's refusal, naming the item; a broken read or a refusal of the
// whole call (errNoZone) passes as it is.
func (u *update) refuse(i int, err error) error {
	var br broken
	if errors.As(err, &br) {
		return fmt.Errorf("update_tasks: %w", br.err)
	}
	if r, ok := asRefusal(err); ok && r == errNoZone {
		return r
	}
	return &refusal{msg: u.items[i].name + ": " + strings.TrimSuffix(err.Error(), ".") + "."}
}

// newUpdate reads what the call's validation needs: the write context, the live lists and tags, every patched task
// with its ancestors and its whole subtree (Trash included) and its links, each new parent with its ancestors, and the
// last keys of every container a row of the call can land in.
func (t *toolset) newUpdate(ctx context.Context, c Caller, in UpdateIn) (*update, error) {
	u := &update{t: t, c: c, in: in, lists: map[uuid.UUID]bool{}, merge: -1}
	ws := pgUUID(c.WorkspaceID)
	var err error
	if u.writeContext, err = t.readWriteContext(ctx, c, "update_tasks", in.Zone); err != nil {
		return nil, err
	}
	if u.listRows, err = t.q.AssistantListNames(ctx, ws); err != nil {
		return nil, fmt.Errorf("update_tasks: lists: %w", err)
	}
	for _, l := range u.listRows {
		u.lists[l.ID.Bytes] = true
	}
	u.goals = newListGoals(u.listRows)
	goals, err := t.q.AssistantLiveGoals(ctx, ws)
	if err != nil {
		return nil, fmt.Errorf("update_tasks: goals: %w", err)
	}
	u.liveGoals, u.goalsBySteps = make(map[uuid.UUID]bool, len(goals)), map[uuid.UUID]bool{}
	for _, g := range goals {
		u.liveGoals[g.ID.Bytes] = true
		if g.BySteps {
			u.goalsBySteps[g.ID.Bytes] = true
		}
	}
	if slices.ContainsFunc(in.Tasks, func(p TaskPatch) bool { return p.Goal != nil }) {
		if u.goalBook, err = t.readGoals(ctx, c.WorkspaceID); err != nil {
			return nil, fmt.Errorf("update_tasks: %w", err)
		}
	}
	if u.tags, err = t.readTags(ctx, c.WorkspaceID); err != nil {
		return nil, fmt.Errorf("update_tasks: %w", err)
	}
	u.w = newWorld(c.WorkspaceID, u.tags)

	var patched, chained []pgtype.UUID
	for _, p := range in.Tasks {
		if id, err := uuid.Parse(strings.TrimSpace(p.ID)); err == nil {
			patched, chained = append(patched, pgUUID(id)), append(chained, pgUUID(id))
		}
		if p.Parent != nil {
			if id, err := uuid.Parse(strings.TrimSpace(*p.Parent)); err == nil {
				chained = append(chained, pgUUID(id))
			}
		}
		if id, err := uuid.Parse(strings.TrimSpace(p.Before + p.After)); err == nil {
			chained = append(chained, pgUUID(id))
		}
	}
	if len(chained) > 0 {
		rows, err := t.q.AssistantTaskChains(ctx, q.AssistantTaskChainsParams{WorkspaceID: ws, Ids: chained})
		if err != nil {
			return nil, fmt.Errorf("update_tasks: tasks: %w", err)
		}
		for _, r := range rows {
			if err := u.w.load(r.Task); err != nil {
				return nil, fmt.Errorf("update_tasks: tasks: %w", err)
			}
		}
	}
	var found []pgtype.UUID
	for _, id := range patched {
		if _, ok := u.w.rows[id.Bytes]; ok {
			found = append(found, id)
			u.w.known[id.Bytes], u.w.linked[id.Bytes] = true, true
		}
	}
	if len(found) > 0 {
		sub, err := t.q.TaskSubtrees(ctx, found)
		if err != nil {
			return nil, fmt.Errorf("update_tasks: subtasks: %w", err)
		}
		tagged := slices.Clone(found)
		for _, r := range sub {
			if r.WorkspaceID.Bytes != c.WorkspaceID {
				continue
			}
			if err := u.w.load(r); err != nil {
				return nil, fmt.Errorf("update_tasks: subtasks: %w", err)
			}
			u.w.known[r.ID.Bytes], u.w.linked[r.ID.Bytes] = true, true
			tagged = append(tagged, r.ID)
		}
		// The subtrees' links too: "following" copies a series' subtasks with their tags.
		links, err := t.q.TaskTagsByTasks(ctx, tagged)
		if err != nil {
			return nil, fmt.Errorf("update_tasks: tags: %w", err)
		}
		for _, l := range links {
			u.w.links[l.TaskID.Bytes] = append(u.w.links[l.TaskID.Bytes], l.TagID.Bytes)
		}
	}
	if err := u.loadEnds(ctx); err != nil {
		return nil, err
	}
	return u, nil
}

// loadEnds reads the last keys of every container a row of the call can land in: the lists and parents of the patched
// tasks (a copy goes beside its series), and the lists and parents the patches move tasks to.
func (u *update) loadEnds(ctx context.Context) error {
	var lists, parents []pgtype.UUID
	addList := func(id uuid.UUID) {
		if _, ok := u.w.ends[id]; !ok {
			u.w.ends[id] = &end{}
			lists = append(lists, pgUUID(id))
		}
	}
	addParent := func(id uuid.UUID) {
		if _, ok := u.w.ends[id]; !ok {
			u.w.ends[id] = &end{}
			parents = append(parents, pgUUID(id))
		}
	}
	for _, p := range u.in.Tasks {
		if id, err := uuid.Parse(strings.TrimSpace(p.ID)); err == nil {
			if r, ok := u.w.rows[id]; ok {
				addList(r.ListID)
				if r.ParentTaskID != nil {
					addParent(*r.ParentTaskID)
				}
			}
		}
		if id, err := uuid.Parse(strings.TrimSpace(p.Before + p.After)); err == nil {
			if r, ok := u.w.rows[id]; ok {
				addList(r.ListID)
				if r.ParentTaskID != nil {
					addParent(*r.ParentTaskID)
				}
			}
		}
		if p.List != nil {
			for _, l := range u.listRows {
				if named(strings.TrimSpace(*p.List), l.ID, l.Name) {
					addList(l.ID.Bytes)
				}
			}
		}
		if p.Parent != nil {
			if id, err := uuid.Parse(strings.TrimSpace(*p.Parent)); err == nil {
				if r, ok := u.w.rows[id]; ok {
					addParent(id)
					addList(r.ListID)
				}
			}
		}
	}
	if len(lists) == 0 && len(parents) == 0 {
		return nil
	}
	rows, err := u.t.q.AssistantContainerEnds(ctx, q.AssistantContainerEndsParams{WorkspaceID: pgUUID(u.c.WorkspaceID),
		ListIds: nonNil(lists), ParentIds: nonNil(parents)})
	if err != nil {
		return fmt.Errorf("update_tasks: sort keys: %w", err)
	}
	for _, r := range rows {
		if e, ok := u.w.ends[r.ID.Bytes]; ok {
			e.all, e.live = r.LastKey, r.LastLiveKey
		}
	}
	return nil
}

// plan resolves every patch's task — an unknown id refuses the call before anything is built — then applies the
// patches in order on the projection, each validated as the engine will (task.Normalize, task.Validate) once built:
// nothing is pushed until every one passed (spec §2: a problem with any task changes nothing).
func (u *update) plan(ctx context.Context) error {
	for i, p := range u.in.Tasks {
		it := &updateItem{name: itemName(i, ""), own: map[uuid.UUID]bool{}}
		u.items = append(u.items, it)
		raw := strings.TrimSpace(p.ID)
		id, err := uuid.Parse(raw)
		r, ok := u.w.rows[id]
		if err != nil || !ok {
			return &refusal{msg: fmt.Sprintf("%s: no task has the id “%s” (find_tasks and get_agenda give the ids).", it.name, clip(raw))}
		}
		it.name, it.id, it.own[id] = itemName(i, r.Title), id, true
		if r.DeletedAt != nil {
			return u.refuse(i, errors.New("it is in Trash: get_trash lists what can be restored"))
		}
	}
	for i := range u.items {
		if err := u.item(ctx, i); err != nil {
			return u.refuse(i, err)
		}
		if it := u.items[i]; !slices.Contains(it.shown, it.id) {
			it.shown = append(it.shown, it.id)
		}
		if err := u.w.err; err != nil {
			return u.refuse(i, broken{err})
		}
		if err := u.check(i); err != nil {
			return u.refuse(i, err)
		}
	}
	return nil
}

var (
	errNote       = errors.New("a note has no date, repeat, reminders or priority")
	errNoteGoal   = errors.New("a note is never a step of a goal: make it a task first (status todo)")
	errNoteDone   = errors.New("a note is never done: make it a task first (status todo)")
	errKeepsDate  = errors.New("an occurrence of a repeating task keeps a date: give it another one, or change the whole task (scope all)")
	errWholeTask  = errors.New("the backlog and notes take a repeating task whole: leave out occurrence and scope")
	errOneAtATime = errors.New("a repeating task is completed one occurrence at a time: give its occurrence, with scope this or none")
)

// readPatch checks a patch on its own: something to change, no contradiction, the status ("" when not given),
// priority and scope it names.
func readPatch(p TaskPatch) (st task.Status, scope string, err error) {
	if p.Title == nil && p.Description == nil && p.List == nil && p.Parent == nil && p.Schedule == nil && !p.ClearSchedule &&
		p.Repeat == nil && !p.ClearRepeat && p.Reminders == nil && p.Priority == nil && p.Status == nil && p.Goal == nil && len(p.AddTags) == 0 &&
		len(p.RemoveTags) == 0 && p.Before == "" && p.After == "" && p.Pinned == nil && !p.Skip {
		return "", "", errors.New("nothing to change: give a field to change besides the id")
	}
	if p.Skip {
		rest := p
		if rest.ID, rest.Occurrence, rest.Scope, rest.Skip = "", "", "", false; !reflect.DeepEqual(rest, TaskPatch{}) {
			return "", "", errors.New("skip goes alone, with occurrence and scope: what is skipped is gone")
		}
	}
	if p.Before != "" && p.After != "" {
		return "", "", errBeforeAndAfter
	}
	if p.Schedule != nil && p.ClearSchedule {
		return "", "", errors.New("give schedule or clear_schedule, not both")
	}
	if p.Repeat != nil && p.ClearRepeat {
		return "", "", errors.New("give repeat or clear_repeat, not both")
	}
	if p.Status != nil {
		switch s := task.Status(strings.ToLower(strings.TrimSpace(*p.Status))); s {
		case task.StatusTodo, task.StatusDone, task.StatusWontDo, task.StatusBacklog, task.StatusNote:
			st = s
		default:
			return "", "", errors.New("status must be todo, done, wont_do, backlog or note")
		}
	}
	prio := 0
	if p.Priority != nil {
		if prio, err = readPriority(*p.Priority); err != nil {
			return "", "", err
		}
	}
	reminded := p.Reminders != nil && len(*p.Reminders) > 0
	switch {
	case st == task.StatusNote && (p.Schedule != nil || p.Repeat != nil || reminded || prio != 0):
		return "", "", errNote
	case st == task.StatusBacklog && (p.Schedule != nil || p.Repeat != nil || reminded):
		return "", "", errors.New("a backlog task has no date, repeat or reminders")
	}
	switch scope = strings.ToLower(strings.TrimSpace(p.Scope)); scope {
	case "", "this", "following", "all":
	default:
		return "", "", errors.New("scope must be this, following or all")
	}
	return st, scope, nil
}

// consumed says what an occurrence's edit already applied of a patch.
type consumed struct{ schedule, status bool }

// item applies patch i: for a repeating task's occurrence (scope this or following) first the occurrence's edit
// (planner/repeat: closed, detached, or split from the series), whose task then takes the rest of the patch; else the
// patch on the task itself.
func (u *update) item(ctx context.Context, i int) error {
	p, it := u.in.Tasks[i], u.items[i]
	st, scope, err := readPatch(p)
	if err != nil {
		return err
	}
	t := u.w.rows[it.id]
	s, isSeries := series.Of(t)
	occ := strings.TrimSpace(p.Occurrence)
	if !isSeries && (occ != "" || scope == "this" || scope == "following") {
		return errors.New("occurrence and the scopes this and following are for a repeating task")
	}
	day := s.Anchor
	if occ != "" {
		d, err := recurrence.ParseDay(occ)
		if err != nil || !s.IsOccurrence(d) {
			return fmt.Errorf("%s is not an occurrence of this task (get_agenda lists them)", clip(occ))
		}
		day = d
	}
	if scope == "" {
		scope = "all"
		if occ != "" {
			scope = "this"
		}
	}
	if p.Skip {
		return u.skip(i, t, isSeries, day == s.Anchor, occ, p.Scope == "" && occ == "", scope)
	}
	closing := st.Closed()
	if scope == "following" && day == s.Anchor { // from the current occurrence on is the whole task
		if closing {
			return errOneAtATime
		}
		scope = "all"
	}
	holder, done := it.id, consumed{}
	if scope != "all" {
		switch {
		case scope == "following" && closing:
			return errOneAtATime
		case st == task.StatusBacklog || st == task.StatusNote:
			return errWholeTask
		case p.ClearSchedule:
			return errKeepsDate
		}
		sched, err := u.schedule(p.Schedule)
		if err != nil {
			return err
		}
		switch {
		case scope == "this" && closing:
			holder, err = u.closeOccurrence(i, t, occ, st)
			done.status = true
		case scope == "this":
			holder, err = u.detach(i, t, occ, sched)
			done.schedule = true
		default:
			holder, err = u.split(i, t, s, occ, day, sched, p.Repeat == nil && !p.ClearRepeat)
			done.schedule = true
		}
		if err != nil {
			return err
		}
	}
	return u.fields(ctx, i, holder, p, st, done, occ)
}

// schedule reads a patch's schedule (nil: none given) in the call's zone.
func (u *update) schedule(in *ScheduleIn) (*task.Task, error) {
	if in == nil {
		return nil, nil
	}
	s, err := readSchedule(in, u.zone.Name, u.loc(), u.defaultMin)
	if err != nil {
		return nil, err
	}
	return &s, nil
}

// fields applies the rest of patch p to the holder's task in the order the web's commands would run (R30): the move
// first (list, parent), then a status that opens the task (a note made a task, a closed task reopened, a backlog task
// taken out), so a reopen reopens the closed chain of its new parent, never the old one's, and the fields after it
// apply to an open task; then title, description, priority, tags, the schedule, the repeat, the reminders — the row's
// UPDATEs of the field groups, the move's included, merged into one (R27) unless a status change of the row comes
// between —; then a status that closes it or puts it in the backlog or a note, so it keeps what the patch gave it. occ
// is the occurrence a repeating task's completion closes ("" = its current one).
func (u *update) fields(ctx context.Context, i int, holder uuid.UUID, p TaskPatch, st task.Status, done consumed, occ string) error {
	h := func() task.Task { return u.w.rows[holder] }
	u.merge = -1
	defer func() { u.merge = -1 }()
	if p.List != nil || p.Parent != nil {
		if err := u.move(i, h(), p.List, p.Parent); err != nil {
			return err
		}
	}
	if p.Before != "" || p.After != "" {
		if err := u.placeBeside(ctx, i, h(), p); err != nil {
			return err
		}
	}
	opening := st == task.StatusTodo && !done.status
	if opening {
		if err := u.status(i, h(), st, occ); err != nil {
			return err
		}
	}
	if err := u.fieldGroups(ctx, i, holder, p, done); err != nil {
		return err
	}
	u.merge = -1
	if !done.status && st != "" && !opening {
		if err := u.status(i, h(), st, occ); err != nil {
			return err
		}
	}
	if p.Pinned != nil && *p.Pinned != h().Pinned {
		if h().Status != task.StatusNote {
			return errors.New("only a note is pinned")
		}
		return u.set(i, holder, func(x *task.Task) { x.Pinned = *p.Pinned }, "pinned")
	}
	return nil
}

// skip leaves out the occurrence occ of series t (the web's task.skipOccurrence), or ends t the day before it (task.deleteRepeat's
// “all future”). plain: the patch names neither an occurrence nor a scope, so the current one is meant.
func (u *update) skip(i int, t task.Task, isSeries, current bool, occ string, plain bool, scope string) error {
	last := errors.New("nothing would be left of it: use move_to_trash, where it can be restored")
	switch {
	case !isSeries:
		return errors.New("skip is for a repeating task: use move_to_trash")
	case scope == "all" && !plain:
		return errors.New("skip is about one occurrence, or it and the following ones; for the whole task use move_to_trash")
	case scope == "following":
		e, ok := repeat.EndBefore(t, occ)
		if !ok || current {
			return last
		}
		return u.emitAll(i, []repeat.Edit{e})
	}
	today, err := u.today(t)
	if err != nil {
		return err
	}
	edits, _, ok := repeat.SkipOccurrence(u.w, t, occ, today)
	if !ok {
		return last
	}
	return u.emitAll(i, edits)
}

// placeBeside puts h right before or after the task the patch names: into that one's list and under its parent first when it is
// elsewhere, then with a key between its neighbours there (the web's task-move).
func (u *update) placeBeside(ctx context.Context, i int, h task.Task, p TaskPatch) error {
	arg, isAfter, err := beside(p.Before, p.After)
	if err != nil {
		return err
	}
	id, err := uuid.Parse(arg)
	target, ok := u.w.rows[id]
	switch {
	case err != nil || !ok:
		return noTask(arg)
	case target.DeletedAt != nil:
		return errors.New("the task to put it beside is in Trash")
	case id == h.ID:
		return errors.New("it cannot stand beside itself")
	case u.w.above(h.ID, id):
		return errors.New("a task cannot go under itself or one of its subtasks")
	}
	if target.ListID != h.ListID || !sameParent(target.ParentTaskID, h.ParentTaskID) {
		if p.List != nil || p.Parent != nil {
			return errors.New("the task to put it beside is not there: leave out list and parent")
		}
		list, parent := target.ListID.String(), ""
		if target.ParentTaskID != nil {
			parent = target.ParentTaskID.String()
			err = u.move(i, h, nil, &parent)
		} else {
			err = u.move(i, h, &list, &parent)
		}
		if err != nil {
			return err
		}
		h = u.w.rows[h.ID]
	}
	q1 := q.AssistantSiblingsParams{WorkspaceID: pgUUID(u.c.WorkspaceID), ListIds: []pgtype.UUID{}, ParentIds: []pgtype.UUID{}}
	if target.ParentTaskID != nil {
		q1.ParentIds = append(q1.ParentIds, pgUUID(*target.ParentTaskID))
	} else {
		q1.ListIds = append(q1.ListIds, pgUUID(target.ListID))
	}
	rows, err := u.t.q.AssistantSiblings(ctx, q1)
	if err != nil {
		return broken{fmt.Errorf("neighbours: %w", err)}
	}
	// As stored, but for what the call has moved so far.
	var set []keyed
	for _, r := range rows {
		if _, ok := u.w.rows[r.ID.Bytes]; !ok {
			set = append(set, keyed{r.ID.Bytes, r.SortKey})
		}
	}
	for _, r := range u.w.rows {
		if r.DeletedAt == nil && sameParent(r.ParentTaskID, target.ParentTaskID) && (target.ParentTaskID != nil || r.ListID == target.ListID) {
			set = append(set, keyed{r.ID, r.SortKey})
		}
	}
	slices.SortFunc(set, func(a, b keyed) int { return cmp.Or(strings.Compare(a.key, b.key), bytes.Compare(a.id[:], b.id[:])) })
	keys := dropKeys(set, h.ID, id, isAfter)
	var others []pgtype.UUID
	for other := range keys {
		if _, ok := u.w.rows[other]; !ok {
			others = append(others, pgUUID(other))
		}
	}
	if len(others) > 0 {
		full, err := u.t.q.AssistantTasksByIDs(ctx, q.AssistantTasksByIDsParams{WorkspaceID: pgUUID(u.c.WorkspaceID), Ids: others})
		if err != nil {
			return broken{fmt.Errorf("neighbours: %w", err)}
		}
		for _, r := range full {
			if err := u.w.load(r.Task); err != nil {
				return broken{err}
			}
		}
	}
	for _, k := range set {
		if key, ok := keys[k.id]; ok && k.id != h.ID {
			if err := u.set(i, k.id, func(x *task.Task) { x.SortKey = key }, "sort_key"); err != nil {
				return err
			}
		}
	}
	if key, ok := keys[h.ID]; ok {
		return u.setField(i, h.ID, func(x *task.Task) { x.SortKey = key }, "sort_key")
	}
	return nil
}

// fieldGroups applies a patch's field groups but the move to the holder's task, their UPDATEs of its row merged (field).
func (u *update) fieldGroups(ctx context.Context, i int, holder uuid.UUID, p TaskPatch, done consumed) error {
	h := func() task.Task { return u.w.rows[holder] }
	if p.Title != nil {
		title := cleanText(*p.Title)
		if title == "" {
			return errors.New("a task needs a title")
		}
		if title != h().Title {
			if err := u.setField(i, holder, func(x *task.Task) { x.Title = title }, "title"); err != nil {
				return err
			}
		}
	}
	if p.Description != nil {
		if md := strings.ReplaceAll(*p.Description, "\x00", ""); md != h().DescriptionMD {
			if err := u.setField(i, holder, func(x *task.Task) { x.DescriptionMD = md }, "description_md"); err != nil {
				return err
			}
		}
	}
	if p.Priority != nil {
		prio, err := readPriority(*p.Priority)
		if err != nil {
			return err
		}
		if h().Status == task.StatusNote && prio != 0 {
			return errNote
		}
		if prio != h().Priority {
			if err := u.setField(i, holder, func(x *task.Task) { x.Priority = prio }, "priority"); err != nil {
				return err
			}
		}
	}
	if p.Goal != nil {
		var to *uuid.UUID
		if arg := strings.TrimSpace(*p.Goal); arg != "" {
			if h().Status == task.StatusNote {
				return errNoteGoal
			}
			g, err := u.goalBook.find(arg)
			if errors.Is(err, errInTrash) {
				return fmt.Errorf("the goal “%s” is in Trash", clip(g.Title))
			}
			if err != nil {
				return err
			}
			to = &g.ID
		}
		if goalIDOf(to) != goalIDOf(h().GoalID) {
			if err := u.setField(i, holder, func(x *task.Task) { x.GoalID = to }, "goal_id"); err != nil {
				return err
			}
		}
	}
	if err := u.retag(ctx, i, holder, p.AddTags, p.RemoveTags); err != nil {
		return err
	}
	if !done.schedule && (p.Schedule != nil || p.ClearSchedule) {
		if err := u.reschedule(i, h(), p.Schedule); err != nil {
			return err
		}
	}
	if p.Repeat != nil || p.ClearRepeat {
		if err := u.repeat(i, h(), p.Repeat); err != nil {
			return err
		}
	}
	if p.Reminders != nil {
		if err := u.remind(i, h(), *p.Reminders); err != nil {
			return err
		}
	}
	return nil
}

// set writes change to the row id under paths: one UPDATE, the web's single-field builders (renameTask,
// setDescription, setPriority, setDone, …).
func (u *update) set(i int, id uuid.UUID, change func(*task.Task), paths ...string) error {
	x := u.w.rows[id]
	change(&x)
	return u.emit(i, repeat.Edit{Op: planner.OpUpdate, Task: x, Paths: paths})
}

// setField is set for a field group: its UPDATE merged into the patch's one UPDATE of the row (field).
func (u *update) setField(i int, id uuid.UUID, change func(*task.Task), paths ...string) error {
	x := u.w.rows[id]
	change(&x)
	return u.field(i, repeat.Edit{Op: planner.OpUpdate, Task: x, Paths: paths})
}

// field emits a field group's UPDATE of the holder's row (R27): into the patch's open merged UPDATE of that row (its
// masked fields written over the row it carries, the paths added in order), else as a new one, which opens. Any other
// mutation of the row (a status change, a backlog move) closes it, so the push keeps the edits' order.
func (u *update) field(i int, e repeat.Edit) error {
	if u.merge < 0 || u.steps[u.merge].row.ID != e.Task.ID {
		if err := u.emit(i, e); err != nil {
			return err
		}
		st := &u.steps[len(u.steps)-1]
		st.row, st.paths, st.merged = e.Task, slices.Clone(e.Paths), true
		u.merge = len(u.steps) - 1
		return nil
	}
	if err := u.w.apply(e); err != nil {
		return broken{err}
	}
	st := &u.steps[u.merge]
	if err := writePaths(&st.row, e.Task, e.Paths); err != nil {
		return broken{err}
	}
	for _, p := range e.Paths {
		if !slices.Contains(st.paths, p) {
			st.paths = append(st.paths, p)
		}
	}
	m, err := editMutation(repeat.Edit{Op: planner.OpUpdate, Task: st.row, Paths: st.paths})
	if err != nil {
		return broken{err}
	}
	st.m = m
	return nil
}

// retag adds and removes h's tags by name (the web's addTag, removeTag): a link CREATE only for a link h does not
// have yet (R18), a missing tag created; a removal PURGEs every link of h to a live tag of that name.
func (u *update) retag(ctx context.Context, i int, holder uuid.UUID, add, remove []string) error {
	removing := map[string]bool{}
	for _, raw := range remove {
		name, err := readTagName(raw)
		if err != nil {
			return err
		}
		removing[strings.ToLower(name)] = true
	}
	seen := map[string]bool{}
	for _, raw := range add {
		name, err := readTagName(raw)
		if err != nil {
			return err
		}
		key := strings.ToLower(name)
		if removing[key] {
			return fmt.Errorf("the tag “%s” is both added and removed", clip(name))
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		tag, err := u.tags.id(ctx, key, name)
		if err != nil {
			return err
		}
		if slices.Contains(u.w.links[holder], tag) {
			continue
		}
		id := tasktag.LinkID(holder, tag)
		if err := u.emit(i, repeat.Edit{Op: planner.OpCreate, Paths: []string{"task_id", "tag_id"},
			Link: &tasktag.TaskTag{ID: id, WorkspaceID: u.c.WorkspaceID, TaskID: holder, TagID: tag}}); err != nil {
			return err
		}
	}
	for _, tag := range slices.Clone(u.w.links[holder]) {
		name, live := u.tags.names[tag]
		if !live || !removing[strings.ToLower(name)] {
			continue
		}
		id := tasktag.LinkID(holder, tag)
		u.steps = append(u.steps, updateStep{m: &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK_TAG, Id: id.String(), Op: pb.Op_OP_PURGE},
			p: part{item: i, what: "Its tag “" + clip(name) + "” was not removed"}})
		u.w.links[holder] = slices.DeleteFunc(u.w.links[holder], func(g uuid.UUID) bool { return g == tag })
		u.items[i].changed = true
	}
	return nil
}

// move is the web's placeTask at the end of the destination: the list's top level (list, or parent "" in its own
// list) or the parent's subtasks (parent), after the last live sibling there (keyForDrop); list_id goes with every
// list or parent change. A task that is not closed reopens the new parent's closed chain (reopenUnderTask), and goes
// into the backlog with its subtree under a backlog parent. Its subtasks follow it to another list on the server (the
// task codec's cascade), which the projection shows.
func (u *update) move(i int, h task.Task, listArg, parentArg *string) error {
	var listID uuid.UUID
	listGiven := listArg != nil
	if listGiven {
		name := strings.TrimSpace(*listArg)
		var found []uuid.UUID
		for _, l := range u.listRows {
			if name != "" && named(name, l.ID, l.Name) {
				found = append(found, l.ID.Bytes)
			}
		}
		switch len(found) {
		case 0:
			return fmt.Errorf("no list is called or has the id “%s” (get_lists shows them)", clip(name))
		case 1:
			listID = found[0]
		default:
			return fmt.Errorf("%d lists are called “%s”: give the list's id (get_lists shows them)", len(found), clip(name))
		}
	}
	var parent *uuid.UUID
	if parentArg != nil {
		raw := strings.TrimSpace(*parentArg)
		if raw == "" {
			if !listGiven {
				listID = h.ListID
			}
		} else {
			id, err := uuid.Parse(raw)
			pr, ok := u.w.rows[id]
			if err != nil || !ok {
				return fmt.Errorf("parent: no task has the id “%s”", clip(raw))
			}
			if pr.DeletedAt != nil {
				return errors.New("its new parent task is in Trash")
			}
			if id == h.ID || u.w.above(h.ID, id) {
				return errors.New("a task cannot go under itself or one of its subtasks")
			}
			if listGiven && listID != pr.ListID {
				return errors.New("a subtask is in its parent's list: leave out list")
			}
			listID, parent = pr.ListID, &id
		}
	}
	parentChanged := !sameParent(parent, h.ParentTaskID)
	if listID == h.ListID && !parentChanged {
		return nil
	}
	container := listID
	if parent != nil {
		container = *parent
	}
	e, ok := u.w.ends[container]
	if !ok {
		return broken{fmt.Errorf("the end of %s was not read", container)}
	}
	key := planner.KeyBetween(e.live, "")
	var paths []string
	if listID != h.ListID || parentChanged {
		paths = append(paths, "list_id")
	}
	if parentChanged {
		paths = append(paths, "parent_task_id")
	}
	if key != h.SortKey || (listID == h.ListID && !parentChanged) {
		paths = append(paths, "sort_key")
	}
	x := h
	x.ListID, x.ParentTaskID, x.SortKey = listID, parent, key
	// Moved into another list without a live goal: a step of that list's goal (ADR 0076), as the web's placeTask.
	goal := u.goals.of(listID)
	if listID != h.ListID && goal != nil && u.takesGoal(h) {
		x.GoalID = goal
		paths = append(paths, "goal_id")
	}
	if err := u.field(i, repeat.Edit{Op: planner.OpUpdate, Task: x, Paths: paths}); err != nil {
		return err
	}
	// Its live subtasks follow it on the server's cascade; those without a live goal take the list's too, as the web's
	// subtreeListMoves (their list_id is the cascade's, so only goal_id is written).
	if listID != h.ListID && goal != nil {
		var links []repeat.Edit
		u.w.walk(h.ID, func(c task.Task) {
			if u.takesGoal(c) {
				c.GoalID = goal
				links = append(links, repeat.Edit{Op: planner.OpUpdate, Task: c, Paths: []string{"goal_id"}})
			}
		})
		if err := u.emitAll(i, links); err != nil {
			return err
		}
	}
	if h.Status.Closed() {
		return nil
	}
	under, err := u.reopenUnder(i, h.Status, parent)
	if err != nil {
		return err
	}
	if under == task.StatusBacklog && h.Status != task.StatusBacklog {
		return u.toBacklog(i, h.ID)
	}
	return nil
}

func sameParent(a, b *uuid.UUID) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}

// reschedule is the web's task.setSchedule on h (sched nil: no date): repeat.SetSchedule with the person's default
// reminders, and a backlog task leaving the backlog by its date takes its backlog subtasks out too (leavingBacklog).
// A note takes no date; a backlog subtask of a backlog parent neither (the parent leaves first).
func (u *update) reschedule(i int, h task.Task, in *ScheduleIn) error {
	if h.Status == task.StatusNote {
		return errNote
	}
	next := task.Task{ScheduleKind: task.ScheduleNone}
	if in != nil {
		s, err := u.schedule(in)
		if err != nil {
			return err
		}
		next = *s
	}
	dated := next.ScheduleKind != task.ScheduleNone
	if dated && u.backlogBound(h) {
		return errBacklogParent
	}
	e, ok := repeat.SetSchedule(h, next, u.defaults)
	if !ok {
		return nil
	}
	if err := u.field(i, e); err != nil {
		return err
	}
	if h.Status == task.StatusBacklog && dated {
		return u.fromBacklog(i, h.ID, false)
	}
	return nil
}

var errBacklogParent = errors.New("its parent is in the backlog, so it takes no date: take the parent out of the backlog first")

// backlogBound is the web's dateRefused (C4): a backlog subtask of a backlog parent cannot leave the backlog alone.
func (u *update) backlogBound(h task.Task) bool {
	if h.Status != task.StatusBacklog || h.ParentTaskID == nil {
		return false
	}
	p, ok := u.w.rows[*h.ParentTaskID]
	return ok && p.Status == task.StatusBacklog
}

// repeat is the web's task.setRepeat on h (in nil: clear it): a mode left out keeps h's own; a rule dates an undated
// task today in the person's zone (so it needs one); a backlog task it dates leaves the backlog with its backlog
// subtasks. A closed task or a note does not repeat.
func (u *update) repeat(i int, h task.Task, in *RepeatIn) error {
	if h.Status == task.StatusNote {
		return errNote
	}
	if h.Status.Closed() {
		return errors.New("a done or won't-do task does not repeat: reopen it first (status todo)")
	}
	var rule string
	var mode task.RepeatMode
	if in != nil {
		var err error
		if rule, mode, err = readRepeat(in); err != nil {
			return err
		}
		if mode == "" {
			mode = modeOf(h)
		}
		if parsed, err := recurrence.Parse(rule); err == nil && mode == task.RepeatCompletion && !parsed.Simple() {
			return errors.New("repeat: completion mode takes only FREQ, INTERVAL, COUNT and UNTIL")
		}
	}
	today := ""
	if rule != "" && h.ScheduleKind != task.ScheduleAllDay && h.ScheduleKind != task.ScheduleTimed {
		if !u.zoneKnown {
			return errNoZone
		}
		today = dayOf(u.now.In(u.zone.Loc)).String()
		if u.backlogBound(h) {
			return errBacklogParent
		}
	}
	e, ok := repeat.SetRepeat(h, rule, mode, today, u.defaults)
	if !ok {
		if rule == "" || (h.RRule == rule && modeOf(h) == mode) {
			return nil
		}
		return errors.New("repeat: the rule has no date on or after the task's start")
	}
	if err := u.field(i, e); err != nil {
		return err
	}
	if h.Status == task.StatusBacklog {
		return u.fromBacklog(i, h.ID, false)
	}
	return nil
}

func modeOf(t task.Task) task.RepeatMode {
	if t.RepeatMode == task.RepeatCompletion {
		return task.RepeatCompletion
	}
	return task.RepeatDue
}

// remind is the web's task.setReminders on h: its reminders replaced, of its schedule's kind, in canonical order; a
// task without a date (a note) takes none.
func (u *update) remind(i int, h task.Task, in []ReminderIn) error {
	if h.Status == task.StatusNote {
		return errNote
	}
	list, err := readReminders(in, h.ScheduleKind)
	if err != nil {
		return err
	}
	if slices.Equal(list, h.Reminders) {
		return nil
	}
	return u.setField(i, h.ID, func(x *task.Task) { x.Reminders = list }, "reminders")
}

// status is the web's status commands on h: done or won't do closes it with its open subtasks (task.toggleDone,
// task.toggleWontDo: a repeating task's occurrence occ by repeat.CloseOccurrence, else repeat.CloseTree); todo reopens a
// closed task with its closed parents (reopenChain), takes a backlog task out with its backlog subtasks (fromBacklog)
// or makes a note a task (toTask); backlog puts it and its to-do subtasks in (toBacklog); note converts it (noteFields).
func (u *update) status(i int, h task.Task, st task.Status, occ string) error {
	switch st {
	case task.StatusDone, task.StatusWontDo:
		if h.Status == task.StatusNote {
			return errNoteDone
		}
		if _, ok := series.Of(h); ok {
			_, err := u.closeOccurrence(i, h, occ, st)
			return err
		}
		if h.Status == st {
			return nil
		}
		edits, _ := repeat.CloseTree(u.w, h, closedOf(st))
		return u.emitAll(i, edits)
	case task.StatusTodo:
		switch {
		case h.Status.Closed():
			return u.reopenChain(i, h)
		case h.Status == task.StatusBacklog:
			if u.backlogBound(h) {
				return errors.New("its parent is in the backlog: take the parent out first")
			}
			return u.fromBacklog(i, h.ID, true)
		case h.Status == task.StatusNote:
			under, edits, err := u.reopenUp(h.ParentTaskID)
			if err != nil {
				return err
			}
			if err := u.set(i, h.ID, func(x *task.Task) { x.Status = under }, "status"); err != nil {
				return err
			}
			return u.emitAll(i, edits)
		}
	case task.StatusBacklog:
		switch {
		case h.Status.Closed():
			return errors.New("a done or won't-do task does not go to the backlog: reopen it first (status todo)")
		case h.Status == task.StatusNote:
			return errors.New("a note does not go to the backlog")
		case h.Status == task.StatusTodo:
			return u.toBacklog(i, h.ID)
		}
	case task.StatusNote:
		if h.Status == task.StatusNote {
			return nil
		}
		wasBacklog := h.Status == task.StatusBacklog
		if err := u.emit(i, noteEdit(h)); err != nil {
			return err
		}
		if wasBacklog {
			return u.fromBacklog(i, h.ID, false)
		}
	}
	return nil
}

func closedOf(st task.Status) repeat.Closed {
	if st == task.StatusWontDo {
		return repeat.WontDo
	}
	return repeat.Done
}

// noteEdit is the web's noteFields: status note, and every field a note cannot have cleared — the schedule, the
// repeat, the reminders, the priority, the header key — each only when h has it.
func noteEdit(h task.Task) repeat.Edit {
	x := h
	x.Status = task.StatusNote
	paths := []string{"status"}
	if h.ScheduleKind == task.ScheduleAllDay || h.ScheduleKind == task.ScheduleTimed {
		x.ScheduleKind, x.StartDate, x.EndDate, x.StartAt, x.EndAt, x.TZ = task.ScheduleNone, nil, nil, nil, nil, ""
		paths = append(paths, schedulePaths...)
	}
	if h.RRule != "" || len(h.Exdates) > 0 {
		x.RRule, x.RepeatMode, x.Exdates = "", task.RepeatDue, []task.Date{}
		paths = append(paths, repeatPaths...)
	}
	if len(h.Reminders) > 0 {
		x.Reminders = []reminder.Reminder{}
		paths = append(paths, "reminders")
	}
	if h.Priority != 0 {
		x.Priority = 0
		paths = append(paths, "priority")
	}
	if h.HeaderSortKey != "" {
		x.HeaderSortKey = ""
		paths = append(paths, "header_sort_key")
	}
	return repeat.Edit{Op: planner.OpUpdate, Task: x, Paths: paths}
}

// repeatPaths are the web's REPEAT_PATHS: the rule, its mode and the exdates.
var repeatPaths = []string{"rrule", "repeat_mode", "exdates"}

// reopenEdit is the web's reopen: to do (the status alone), or into the backlog (intoBacklog: its date, repeat and
// reminders cleared with it, each only when it has them).
func reopenEdit(t task.Task, s task.Status) repeat.Edit {
	x := t
	x.Status = task.StatusTodo
	paths := []string{"status"}
	if s == task.StatusBacklog {
		x.Status = task.StatusBacklog
		if t.RRule != "" || (t.ScheduleKind != task.ScheduleNone && t.ScheduleKind != "") {
			x.ScheduleKind, x.StartDate, x.EndDate, x.StartAt, x.EndAt, x.TZ = task.ScheduleNone, nil, nil, nil, nil, ""
			paths = append(paths, schedulePaths...)
		}
		if t.RRule != "" {
			x.RRule, x.RepeatMode, x.Exdates = "", task.RepeatDue, []task.Date{}
			paths = append(paths, repeatPaths...)
		}
		if len(t.Reminders) > 0 {
			x.Reminders = []reminder.Reminder{}
			paths = append(paths, "reminders")
		}
	}
	return repeat.Edit{Op: planner.OpUpdate, Task: x, Paths: paths}
}

// reopenUp is reopenUpChain above parent, its chain read from the projection.
func (u *update) reopenUp(parent *uuid.UUID) (task.Status, []repeat.Edit, error) {
	var chain []task.Task // nearest first
	seen := map[uuid.UUID]bool{}
	for id := parent; id != nil && !seen[*id]; {
		cur, ok := u.w.rows[*id]
		if !ok {
			return "", nil, broken{fmt.Errorf("the parent task %s was not read", *id)}
		}
		seen[*id] = true
		chain = append(chain, cur)
		id = cur.ParentTaskID
	}
	under, edits := reopenUpChain(chain)
	return under, edits, nil
}

// reopenUpChain is the web's reopenUp (backlog false) over chain, a parent and its ancestors nearest first: the
// UPDATEs reopening every live closed task of it, nearest first, each as the open status under its own parent as it
// will be (backlog under a backlog one, else to do), and the status an open task takes under the parent once they
// apply (openStatusUnder; to do under no parent). update_tasks' moves and restore_from_trash share it.
func reopenUpChain(chain []task.Task) (task.Status, []repeat.Edit) {
	var edits []repeat.Edit
	above := task.Status("")
	for k := len(chain) - 1; k >= 0; k-- {
		cur := chain[k]
		if cur.DeletedAt != nil || !cur.Status.Closed() {
			above = cur.Status
			continue
		}
		next := openUnder(above)
		edits = append(edits, reopenEdit(cur, next))
		above = next
	}
	slices.Reverse(edits)
	return openUnder(above), edits
}

// openUnder is the web's openStatusUnder: backlog under a backlog parent, else to do.
func openUnder(parent task.Status) task.Status {
	if parent == task.StatusBacklog {
		return task.StatusBacklog
	}
	return task.StatusTodo
}

// reopenUnder is the web's reopenUnderTask for a task of status st landing under parent: a note reopens nothing and
// takes the open status under the parent as it is; any other task reopens the parent's closed chain (reopenUp).
func (u *update) reopenUnder(i int, st task.Status, parent *uuid.UUID) (task.Status, error) {
	if st == task.StatusNote {
		if parent == nil {
			return task.StatusTodo, nil
		}
		return openUnder(u.w.rows[*parent].Status), nil
	}
	under, edits, err := u.reopenUp(parent)
	if err != nil {
		return "", err
	}
	return under, u.emitAll(i, edits)
}

// reopenChain is the web's reopenChain (not in the backlog panel): h reopened as the open status under its parent as
// it will be, then its parent's closed chain, nearest first.
func (u *update) reopenChain(i int, h task.Task) error {
	under, edits, err := u.reopenUp(h.ParentTaskID)
	if err != nil {
		return err
	}
	return u.emitAll(i, append([]repeat.Edit{reopenEdit(h, under)}, edits...))
}

// toBacklog is the web's toBacklog: the task and its live to-do descendants into the backlog (intoBacklog), parents
// first; a closed descendant keeps its status, a note stays one (its to-do subtasks go in).
func (u *update) toBacklog(i int, id uuid.UUID) error {
	t := u.w.rows[id]
	if t.DeletedAt != nil || t.Status.Closed() {
		return nil
	}
	var edits []repeat.Edit
	put := func(c task.Task) {
		if c.Status == task.StatusTodo {
			edits = append(edits, reopenEdit(c, task.StatusBacklog))
		}
	}
	put(t)
	u.w.walk(id, put)
	return u.emitAll(i, edits)
}

// fromBacklog is the web's fromBacklog: the task (self) and its live backlog descendants to do, parents first.
func (u *update) fromBacklog(i int, id uuid.UUID, self bool) error {
	t := u.w.rows[id]
	if t.DeletedAt != nil {
		return nil
	}
	var edits []repeat.Edit
	take := func(c task.Task) {
		if c.Status == task.StatusBacklog {
			edits = append(edits, reopenEdit(c, task.StatusTodo))
		}
	}
	if self {
		take(t)
	}
	u.w.walk(id, take)
	return u.emitAll(i, edits)
}

// today is a series' "today" for its builders (the web's seriesToday): on its own clock for a timed one, else in the
// person's zone; without one, UTC unless the day decides (completion mode counts from it: errNoZone then).
func (u *update) today(t task.Task) (recurrence.Day, error) {
	if t.ScheduleKind == task.ScheduleTimed && t.TZ != "" {
		if loc, ok := planner.LoadZone(t.TZ); ok {
			return dayOf(u.now.In(loc)), nil
		}
	}
	if u.zoneKnown {
		return dayOf(u.now.In(u.zone.Loc)), nil
	}
	if t.RepeatMode == task.RepeatCompletion {
		return 0, errNoZone
	}
	return dayOf(u.now.UTC()), nil
}

// closeOccurrence closes the occurrence occ ("" = the current one) of series t as st (repeat.CloseOccurrence): a
// closed copy, which the rest of the patch changes, and the series' exdate or advance; at the last occurrence the task
// itself closes. The copy is no step of a goal measured by its steps (ADR 0100, the web's closeOccurrence). It answers the task holding the occurrence.
func (u *update) closeOccurrence(i int, t task.Task, occ string, st task.Status) (uuid.UUID, error) {
	today, err := u.today(t)
	if err != nil {
		return uuid.Nil, err
	}
	copyID, err := uuid.NewV7()
	if err != nil {
		return uuid.Nil, broken{fmt.Errorf("copy id: %w", err)}
	}
	edits, _, ok := repeat.CloseOccurrence(u.w, t, occ, copyID, today, closedOf(st))
	if !ok {
		return uuid.Nil, fmt.Errorf("%s is not an occurrence of this task (get_agenda lists them)", clip(occ))
	}
	if t.GoalID != nil && u.goalsBySteps[*t.GoalID] {
		for k := range edits {
			if edits[k].Op == planner.OpCreate && edits[k].Link == nil && edits[k].Task.ID == copyID {
				edits[k].Task.GoalID = nil
				edits[k].Paths = slices.DeleteFunc(slices.Clone(edits[k].Paths), func(p string) bool { return p == "goal_id" })
			}
		}
	}
	return u.withCopy(i, t.ID, copyID, edits)
}

// detach detaches the occurrence occ of series t into a task of its own at sched (nil: its own schedule;
// repeat.DetachOccurrence), which the rest of the patch changes; at the last occurrence the task itself takes the
// schedule and stops repeating. It answers the task holding the occurrence.
func (u *update) detach(i int, t task.Task, occ string, sched *task.Task) (uuid.UUID, error) {
	today, err := u.today(t)
	if err != nil {
		return uuid.Nil, err
	}
	copyID, err := uuid.NewV7()
	if err != nil {
		return uuid.Nil, broken{fmt.Errorf("copy id: %w", err)}
	}
	edits, ok := repeat.DetachOccurrence(u.w, t, occ, copyID, sched, today, u.defaults, "")
	if !ok {
		return uuid.Nil, fmt.Errorf("%s is not an occurrence of this task (get_agenda lists them)", clip(occ))
	}
	return u.withCopy(i, t.ID, copyID, edits)
}

// split is "this and following" at a later occurrence occ (day) of series t (s): the occurrence detached into a task
// of its own at sched (repeat.DetachOccurrence: the series' fields, tags and reminders), the series ended the day
// before it (repeat.EndBefore), with keepRule the rest of the rule given to the copy (the web's REPEAT_PATHS: the rule
// with COUNT counted on from the series' current occurrence, exdated dates included, its mode, the exdates after the
// occurrence), and the series' live subtree copied under it (copySubtree), so the copy is the new series the rest of
// the patch changes. Both builders read t as it was. A schedule that would start the new series on or before an
// occurrence the old one keeps is refused (R28: never two occurrences on one day).
func (u *update) split(i int, t task.Task, s series.Series, occ string, day recurrence.Day, sched *task.Task, keepRule bool) (uuid.UUID, error) {
	stop, ok := repeat.EndBefore(t, occ)
	if !ok {
		return uuid.Nil, fmt.Errorf("%s is not an occurrence of this task (get_agenda lists them)", clip(occ))
	}
	if sched != nil {
		kept := s.Anchor // the old series' last occurrence before day: the anchor is one, and day a later one
		for d, ok := s.After(s.Anchor); ok && d < day; d, ok = s.After(d) {
			kept = d
		}
		if start, ok := startDay(*sched); ok && start <= kept {
			return uuid.Nil, fmt.Errorf("the new schedule starts on or before %s, an occurrence the task keeps: give it a later day", kept)
		}
	}
	copyID, err := u.detach(i, t, occ, sched)
	if err != nil {
		return uuid.Nil, err
	}
	if err := u.emit(i, stop); err != nil {
		return uuid.Nil, err
	}
	if !keepRule {
		return copyID, u.copySubtree(i, t.ID, copyID)
	}
	rule := s.Rule
	if rule.Count != 0 {
		passed := 1 // the current occurrence
		for d, ok := rule.Next(s.Anchor, s.Anchor); ok && d < day; d, ok = rule.Next(s.Anchor, d) {
			passed++
		}
		rule.Count -= passed
	}
	exdates := []task.Date{}
	for _, x := range t.Exdates {
		if dayOfDate(x) > day {
			exdates = append(exdates, x)
		}
	}
	if err := u.set(i, copyID, func(x *task.Task) { x.RRule, x.RepeatMode, x.Exdates = rule.String(), s.Mode, exdates }, repeatPaths...); err != nil {
		return uuid.Nil, err
	}
	return copyID, u.copySubtree(i, t.ID, copyID)
}

// startDay is the day a schedule starts on its own wall clock (an all-day one's date, a timed one's in its zone).
func startDay(s task.Task) (recurrence.Day, bool) {
	switch {
	case s.ScheduleKind == task.ScheduleAllDay && s.StartDate != nil:
		return dayOfDate(*s.StartDate), true
	case s.ScheduleKind == task.ScheduleTimed && s.StartAt != nil:
		if loc, ok := planner.LoadZone(s.TZ); ok {
			return dayOf(s.StartAt.In(loc)), true
		}
	}
	return 0, false
}

// copySubtree gives the new series of a split (to) the old series' (from) checklist, as its copies do not carry
// subtasks (ADR 0017): every live descendant, parents first, copied under its copied parent with a new UUIDv7 id, its
// title, description, priority, order (its sort key) and live tags, as an open task — a note stays a note, any other
// is to do, undated (the next occurrences' checklist starts fresh); a trashed subtree is left out. The old series
// keeps its own.
func (u *update) copySubtree(i int, from, to uuid.UUID) error {
	list := u.w.rows[to].ListID
	seen := map[uuid.UUID]bool{from: true}
	var down func(src, dst uuid.UUID) error
	down = func(src, dst uuid.UUID) error {
		for _, c := range u.w.ChildrenOf(src) {
			if c.DeletedAt != nil || seen[c.ID] {
				continue
			}
			seen[c.ID] = true
			id, err := uuid.NewV7()
			if err != nil {
				return broken{fmt.Errorf("subtask id: %w", err)}
			}
			parent := dst
			n := task.Task{ID: id, WorkspaceID: c.WorkspaceID, ListID: list, ParentTaskID: &parent, Title: c.Title, DescriptionMD: c.DescriptionMD,
				Status: task.StatusTodo, Priority: c.Priority, SortKey: c.SortKey, ScheduleKind: task.ScheduleNone}
			if c.Status == task.StatusNote {
				n.Status, n.Priority = task.StatusNote, 0
			}
			paths := []string{"list_id", "parent_task_id", "title"}
			if n.DescriptionMD != "" {
				paths = append(paths, "description_md")
			}
			paths = append(paths, "status", "priority", "schedule_kind", "sort_key")
			what := "Its subtask “" + clip(c.Title) + "” was not copied to the new task"
			if err := u.emitAs(i, repeat.Edit{Op: planner.OpCreate, Task: n, Paths: paths}, what); err != nil {
				return err
			}
			for _, tag := range u.w.LiveTagsOf(c.ID) {
				if err := u.emitAs(i, repeat.Edit{Op: planner.OpCreate, Paths: []string{"task_id", "tag_id"},
					Link: &tasktag.TaskTag{ID: tasktag.LinkID(id, tag), WorkspaceID: c.WorkspaceID, TaskID: id, TagID: tag}}, what); err != nil {
					return err
				}
			}
			if err := down(c.ID, id); err != nil {
				return err
			}
		}
		return nil
	}
	return down(from, to)
}

// withCopy emits an occurrence's edits, the copy copyID (when they create it) the item's own and shown first; it
// answers the task holding the occurrence: the copy, else the series.
func (u *update) withCopy(i int, seriesID, copyID uuid.UUID, edits []repeat.Edit) (uuid.UUID, error) {
	holder := seriesID
	for _, e := range edits {
		if e.Link == nil && e.Op == planner.OpCreate && e.Task.ID == copyID {
			holder = copyID
		}
	}
	it := u.items[i]
	if holder == copyID {
		it.own[copyID] = true
		it.shown = append(it.shown, copyID)
	}
	return holder, u.emitAll(i, edits)
}

func (u *update) emitAll(i int, edits []repeat.Edit) error {
	for _, e := range edits {
		if err := u.emit(i, e); err != nil {
			return err
		}
	}
	return nil
}

// emit appends edit e of item i to the push and lays it over the projection. Its part is the item's own for its task
// and its copies; a link or another task's row is a part named by what it is.
func (u *update) emit(i int, e repeat.Edit) error {
	var what string
	switch {
	case e.Link != nil:
		what = "Its tag “" + clip(u.tags.names[e.Link.TagID]) + "” was not added"
	case !u.items[i].own[e.Task.ID]:
		what = "“" + clip(u.w.rows[e.Task.ID].Title) + "” was not changed with it"
	}
	return u.emitAs(i, e, what)
}

// emitAs is emit with the part's words given ("" = the item's own). A mutation of the merged UPDATE's row closes it.
func (u *update) emitAs(i int, e repeat.Edit, what string) error {
	it := u.items[i]
	if u.merge >= 0 && e.Link == nil && u.steps[u.merge].row.ID == e.Task.ID {
		u.merge = -1
	}
	m, err := editMutation(e)
	if err != nil {
		return broken{err}
	}
	if err := u.w.apply(e); err != nil {
		return broken{err}
	}
	if e.Link == nil && !slices.Contains(it.touched, e.Task.ID) {
		it.touched = append(it.touched, e.Task.ID)
	}
	u.steps = append(u.steps, updateStep{m: m, p: part{item: i, what: what}})
	it.changed = true
	return nil
}

// editMutation is the mutation of an edit: a task CREATE or UPDATE of its masked fields, or a link CREATE.
func editMutation(e repeat.Edit) (*pb.Mutation, error) {
	if e.Link != nil {
		return linkMutation(e.Link.ID, e.Link.TaskID, e.Link.TagID), nil
	}
	p, err := entity.ToPBTask(e.Task)
	if err != nil {
		return nil, err
	}
	p.WorkspaceId, p.CreatedAt, p.UpdatedAt = "", nil, nil
	op := pb.Op_OP_UPDATE
	if e.Op == planner.OpCreate {
		op = pb.Op_OP_CREATE
	}
	return &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: p.Id, Op: op, Patch: &pb.Mutation_Task{Task: p},
		Mask: &fieldmaskpb.FieldMask{Paths: slices.Clone(e.Paths)}}, nil
}

// check validates every task row item i wrote, as it now stands, as the engine will: task.Normalize, then
// task.Validate with the facts the projection holds (its list, its parent, the ancestors of its place and, moved, the
// height of its live subtree).
func (u *update) check(i int) error {
	for _, id := range u.items[i].touched {
		r := u.w.rows[id]
		op := planner.OpCreate
		var prev *task.Task
		if p, ok := u.w.prev[id]; ok {
			prev, op = &p, planner.OpUpdate
		}
		f := task.Facts{Prev: prev, ListFound: u.lists[r.ListID], ListLive: u.lists[r.ListID], ListSameWS: u.lists[r.ListID]}
		if r.ParentTaskID != nil {
			if p, ok := u.w.rows[*r.ParentTaskID]; ok {
				f.ParentFound, f.ParentLive, f.ParentSameWS, f.ParentListID = true, p.DeletedAt == nil, p.WorkspaceID == u.c.WorkspaceID, p.ListID
			}
			f.AncestorIDs = u.w.ancestors(*r.ParentTaskID)
			if prev == nil || !sameParent(prev.ParentTaskID, r.ParentTaskID) {
				f.SubtreeHeight = u.w.height(id)
			}
		}
		if task.GoalChanged(prev, &r) {
			// A repeat copy links its series' goal (planner/repeat copyOf, goals spec §4.3), a goal of this workspace (a
			// goal's purge clears its tasks' links; a create keeps even a trashed goal's link); a move links its new
			// list's live goal (ADR 0076).
			f.GoalChecked, f.GoalFound, f.GoalSameWS, f.GoalLive = true, true, true, u.liveGoals[*r.GoalID]
		}
		n := r
		task.Normalize(&n, prev, f, u.now)
		if e := task.Validate(n, op, f); e != nil {
			return errors.New(e.Message)
		}
	}
	return nil
}

// world is an update call's view of the tasks it read, with its own changes laid over them (the web's step
// projection): every row it loaded — the patched tasks, their ancestors and subtrees, the new parents and theirs —
// and every row it made, as the call's edits so far leave them. It is the Repo the repeat builders read. A read it
// cannot answer (a row it did not load) is recorded in err: the call fails as broken rather than build on it.
type world struct {
	ws   uuid.UUID
	rows map[uuid.UUID]task.Task
	// prev are the rows as stored, for task.Validate; a row the call made has none.
	prev map[uuid.UUID]task.Task
	// known are the rows whose subtasks are all among rows (ChildrenOf answers them).
	known map[uuid.UUID]bool
	// links are the tags of the tasks in linked, live or not, in link order.
	links  map[uuid.UUID][]uuid.UUID
	linked map[uuid.UUID]bool
	tags   *tagBook
	// ends are the last keys of the containers a row can land in, by list or parent id.
	ends map[uuid.UUID]*end
	err  error
}

// end is a container's last keys: of its whole index (a list's every task, a parent's every subtask, closed and
// trashed included) and of its live siblings (a list's live top-level tasks, a parent's live subtasks).
type end struct{ all, live string }

func newWorld(ws uuid.UUID, tags *tagBook) *world {
	return &world{ws: ws, rows: map[uuid.UUID]task.Task{}, prev: map[uuid.UUID]task.Task{}, known: map[uuid.UUID]bool{},
		links: map[uuid.UUID][]uuid.UUID{}, linked: map[uuid.UUID]bool{}, tags: tags, ends: map[uuid.UUID]*end{}}
}

// load adds a stored row (once).
func (w *world) load(r q.Task) error {
	if _, ok := w.rows[r.ID.Bytes]; ok {
		return nil
	}
	t, err := entity.TaskFromDB(r)
	if err != nil {
		return err
	}
	w.rows[t.ID], w.prev[t.ID] = t, t
	return nil
}

func (w *world) fail(err error) {
	if w.err == nil {
		w.err = err
	}
}

// ChildrenOf implements repeat.Repo: the row's subtasks, closed and trashed ones included, by sort key then id.
func (w *world) ChildrenOf(id uuid.UUID) []task.Task {
	if !w.known[id] {
		w.fail(fmt.Errorf("the subtasks of %s were not read", id))
		return nil
	}
	var out []task.Task
	for _, r := range w.rows {
		if r.ParentTaskID != nil && *r.ParentTaskID == id {
			out = append(out, r)
		}
	}
	slices.SortFunc(out, func(a, b task.Task) int {
		if c := strings.Compare(a.SortKey, b.SortKey); c != 0 {
			return c
		}
		return strings.Compare(a.ID.String(), b.ID.String())
	})
	return out
}

// LastKey implements repeat.Repo: the last key of the container's whole index.
func (w *world) LastKey(listID uuid.UUID, parent *uuid.UUID) string {
	id := listID
	if parent != nil {
		id = *parent
	}
	e, ok := w.ends[id]
	if !ok {
		w.fail(fmt.Errorf("the end of %s was not read", id))
		return ""
	}
	return e.all
}

// LiveTagsOf implements repeat.Repo: the task's live tags by name (case folded, then as written), then id.
func (w *world) LiveTagsOf(id uuid.UUID) []uuid.UUID {
	if !w.linked[id] {
		w.fail(fmt.Errorf("the tags of %s were not read", id))
		return nil
	}
	var out []uuid.UUID
	for _, g := range w.links[id] {
		if _, live := w.tags.names[g]; live {
			out = append(out, g)
		}
	}
	slices.SortFunc(out, func(a, b uuid.UUID) int {
		na, nb := w.tags.names[a], w.tags.names[b]
		if c := strings.Compare(strings.ToLower(na), strings.ToLower(nb)); c != 0 {
			return c
		}
		if c := strings.Compare(na, nb); c != 0 {
			return c
		}
		return strings.Compare(a.String(), b.String())
	})
	return out
}

// walk visits the live descendants of id depth first, parents before children, each once; a trashed task's subtree
// is not entered (the web's walks).
func (w *world) walk(id uuid.UUID, visit func(task.Task)) {
	seen := map[uuid.UUID]bool{id: true}
	var down func(uuid.UUID)
	down = func(p uuid.UUID) {
		for _, c := range w.ChildrenOf(p) {
			if c.DeletedAt != nil || seen[c.ID] {
				continue
			}
			seen[c.ID] = true
			visit(c)
			down(c.ID)
		}
	}
	down(id)
}

// ancestors are the ids from id upward (id first), as the projection places them.
func (w *world) ancestors(id uuid.UUID) []uuid.UUID {
	var out []uuid.UUID
	seen := map[uuid.UUID]bool{}
	for cur := &id; cur != nil && !seen[*cur] && len(out) < 64; {
		out = append(out, *cur)
		seen[*cur] = true
		r, ok := w.rows[*cur]
		if !ok {
			break
		}
		cur = r.ParentTaskID
	}
	return out
}

// above reports whether a is id or one of its ancestors.
func (w *world) above(a, id uuid.UUID) bool { return slices.Contains(w.ancestors(id), a) }

// height is the height of id's live subtree (1 = a leaf).
func (w *world) height(id uuid.UUID) int {
	h := 1
	var down func(uuid.UUID, int, map[uuid.UUID]bool)
	down = func(p uuid.UUID, depth int, seen map[uuid.UUID]bool) {
		h = max(h, depth)
		for _, c := range w.ChildrenOf(p) {
			if c.DeletedAt == nil && !seen[c.ID] {
				seen[c.ID] = true
				down(c.ID, depth+1, seen)
			}
		}
	}
	down(id, 1, map[uuid.UUID]bool{id: true})
	return h
}

// apply lays edit e over the rows: a CREATE adds its row (its subtasks and tags known: none), an UPDATE writes the
// masked fields, a list change taking the live subtree along (the task codec's cascade), a link adds its tag.
func (w *world) apply(e repeat.Edit) error {
	if e.Link != nil {
		w.links[e.Link.TaskID] = append(w.links[e.Link.TaskID], e.Link.TagID)
		return nil
	}
	if e.Op == planner.OpCreate {
		w.known[e.Task.ID], w.linked[e.Task.ID] = true, true
		w.put(e.Task)
		return nil
	}
	cur, ok := w.rows[e.Task.ID]
	if !ok {
		return fmt.Errorf("an update of %s, which was not read", e.Task.ID)
	}
	before := cur.ListID
	if err := writePaths(&cur, e.Task, e.Paths); err != nil {
		return err
	}
	w.put(cur)
	if cur.ListID != before {
		w.walk(cur.ID, func(c task.Task) {
			c.ListID = cur.ListID
			w.put(c)
		})
	}
	return nil
}

// put stores a row and grows the last keys of the containers it is in.
func (w *world) put(r task.Task) {
	w.rows[r.ID] = r
	live := r.DeletedAt == nil
	w.grow(r.ListID, r.SortKey, live && r.ParentTaskID == nil)
	if r.ParentTaskID != nil {
		w.grow(*r.ParentTaskID, r.SortKey, live)
	}
}

func (w *world) grow(id uuid.UUID, key string, live bool) {
	e, ok := w.ends[id]
	if !ok {
		return
	}
	if key > e.all {
		e.all = key
	}
	if live && key > e.live {
		e.live = key
	}
}

// takesGoal reports whether a task moved into a list with a goal takes it (ADR 0076): it has no live goal of its own
// and is no note (a note is never a step).
func (u *update) takesGoal(t task.Task) bool {
	return t.Status != task.StatusNote && (t.GoalID == nil || !u.liveGoals[*t.GoalID])
}

// writePaths writes src's fields at paths (a mutation's mask) into dst.
func writePaths(dst *task.Task, src task.Task, paths []string) error {
	for _, p := range paths {
		switch p {
		case "list_id":
			dst.ListID = src.ListID
		case "parent_task_id":
			dst.ParentTaskID = nil
			if src.ParentTaskID != nil {
				id := *src.ParentTaskID
				dst.ParentTaskID = &id
			}
		case "title":
			dst.Title = src.Title
		case "description_md":
			dst.DescriptionMD = src.DescriptionMD
		case "status":
			dst.Status = src.Status
		case "priority":
			dst.Priority = src.Priority
		case "sort_key":
			dst.SortKey = src.SortKey
		case "header_sort_key":
			dst.HeaderSortKey = src.HeaderSortKey
		case "schedule_kind":
			dst.ScheduleKind = src.ScheduleKind
		case "start_date":
			dst.StartDate = src.StartDate
		case "end_date":
			dst.EndDate = src.EndDate
		case "start_at":
			dst.StartAt = src.StartAt
		case "end_at":
			dst.EndAt = src.EndAt
		case "tz":
			dst.TZ = src.TZ
		case "rrule":
			dst.RRule = src.RRule
		case "repeat_mode":
			dst.RepeatMode = src.RepeatMode
		case "exdates":
			dst.Exdates = slices.Clone(src.Exdates)
		case "reminders":
			dst.Reminders = slices.Clone(src.Reminders)
		case "cover":
			dst.Cover = src.Cover
		case "goal_id":
			dst.GoalID = src.GoalID
		case "pinned":
			dst.Pinned = src.Pinned
		default:
			return fmt.Errorf("no projection of the path %q", p)
		}
	}
	return nil
}

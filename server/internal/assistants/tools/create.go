package tools

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/repeat"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/planner/tasktag"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

// maxCreate is the most tasks one create_tasks call takes (spec §2).
const maxCreate = 50

// NewTask is one task create_tasks creates.
type NewTask struct {
	Ref         string       `json:"ref,omitempty" jsonschema:"A name of your choosing for this task, unique in the call, so that a later task of the call can name it as its parent."`
	Title       string       `json:"title"`
	Description string       `json:"description,omitempty" jsonschema:"Its description, in markdown."`
	List        string       `json:"list,omitempty" jsonschema:"Its list's id or name (get_lists); the Inbox when absent. A subtask is in its parent's list: leave it out."`
	Parent      string       `json:"parent,omitempty" jsonschema:"Makes it a subtask: an existing task's id, or the ref of a task earlier in this call."`
	Goal        string       `json:"goal,omitempty" jsonschema:"Makes it a step of this goal: its id or title (get_goals, manage_goals). When absent, its list's goal, if the list has one. The subtasks of a step need none."`
	Schedule    *ScheduleIn  `json:"schedule,omitempty" jsonschema:"When it is; absent for a task without a date."`
	Repeat      *RepeatIn    `json:"repeat,omitempty" jsonschema:"How it repeats; a repeating task without a schedule starts today, all day."`
	Reminders   []ReminderIn `json:"reminders,omitempty" jsonschema:"Its reminders, of its schedule's kind. Absent: the person's default reminders for a task with a date; [] for none."`
	Priority    string       `json:"priority,omitempty" jsonschema:"high, medium, low or none (the default)."`
	Tags        []string     `json:"tags,omitempty" jsonschema:"Tag names, without # or spaces, in any case: a tag of that name is used, a missing one created."`
	Status      string       `json:"status,omitempty" jsonschema:"todo (the default); backlog (someday: no date); note (no checkbox, no date, no priority). A task under a backlog task is in the backlog too."`
}

// CreateIn is create_tasks' input.
type CreateIn struct {
	Tasks   []NewTask `json:"tasks" jsonschema:"The tasks, 1 to 50, a parent before its subtasks. New tasks go after a list's (or a parent's) tasks, in this order."`
	Zone    string    `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) the times are in, when the person says where they are; theirs when absent."`
	Summary string    `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia (Planned the week); Created N tasks when absent."`
}

func addCreateTasks(s *mcp.Server, t *toolset) {
	add(s, t, writeTool("create_tasks", "Create tasks",
		"Creates up to 50 tasks in one change the person can undo: each with a title and, as needed, a description, "+
			"a list (the Inbox when absent), a parent (an existing task or a task earlier in the call), a goal it is a step of, a schedule "+
			"(a day, days, or a start with an end or a length), a repeat rule, reminders (the person's defaults when "+
			"absent), a priority, tags by name (created when missing) and a status (to do, backlog or note). Times are "+
			"local, in the person's time zone. The whole call is checked first: a problem with any task changes nothing "+
			"and names the task. Answers the tasks as created and the change's id.", false), t.createTasks)
}

// errNoTasks answers a call without tasks.
var errNoTasks error = &refusal{msg: "Give at least one task."}

func (t *toolset) createTasks(ctx context.Context, c Caller, in CreateIn) (WriteOut, error) {
	if len(in.Tasks) == 0 {
		return WriteOut{}, errNoTasks
	}
	if n := len(in.Tasks); n > maxCreate {
		return WriteOut{}, &refusal{msg: fmt.Sprintf("At most %d tasks in one call; this one has %d: send them in parts.", maxCreate, n)}
	}
	summary, err := readSummary(in.Summary)
	if err != nil {
		return WriteOut{}, err
	}
	if summary == "" {
		summary = countSummary("Created", len(in.Tasks), "task")
	}
	b, err := t.newCreation(ctx, c, in)
	if err != nil {
		return WriteOut{}, err
	}
	if err := b.plan(ctx); err != nil {
		return WriteOut{}, err
	}
	muts, parts, err := b.mutations()
	if err != nil {
		return WriteOut{}, err
	}
	if len(muts) > engine.MaxMutations {
		return WriteOut{}, &refusal{msg: fmt.Sprintf("These tasks with their tags make %d changes; one call makes at most %d: "+
			"send fewer tasks at once.", len(muts), engine.MaxMutations)}
	}
	actionID, results, err := t.push(ctx, c, "create_tasks", summary, muts)
	if err != nil {
		return WriteOut{}, err
	}
	names := make([]string, len(b.items))
	for i, it := range b.items {
		names[i] = it.name
	}
	done, failed := failures(parts, results, names)
	var ids []uuid.UUID
	for i, it := range b.items {
		if done[i] {
			ids = append(ids, it.t.ID)
		}
	}
	out := WriteOut{Summary: summary, Zone: b.zone.Name, ZoneNote: b.zone.Note, Failed: failed}
	return t.answer(ctx, c, "create_tasks", out, actionID, ids, b.zone.Loc), nil
}

// creation is a create_tasks call being validated and built: everything it reads before the push, the projection of
// its own earlier items (keys, reopened parents, new tags), and the items.
type creation struct {
	t  *toolset
	c  Caller
	in CreateIn
	writeContext

	lists []q.AssistantListNamesRow
	inbox uuid.UUID
	// goals is each list's default goal (ADR 0076).
	goals listGoals
	// goalBook is read when a task names a goal.
	goalBook *goalBook
	// tags is read when a task has tags.
	tags      *tagBook
	chains    map[uuid.UUID][]task.Task
	refs      map[string]int
	reopened  map[uuid.UUID]task.Status
	lastList  map[uuid.UUID]string
	lastChild map[uuid.UUID]string

	items []*createItem
}

// createItem is one task of the call as it will be created.
type createItem struct {
	name string
	t    task.Task
	// parent is the existing task it goes under (nil: none, or a new one: parentItem).
	parent     *task.Task
	parentItem int
	// goal is the goal the call names for it (nil: its list's default).
	goal       *uuid.UUID
	ancestors  []uuid.UUID
	tags       []uuid.UUID
	tagNames   []string
	reopens    []repeat.Edit
	reopenWhat []string
}

// broken is a failure of todopia's own met while reading an item (a database read, an id): refuse passes it on, to be
// logged and answered errInternal, never quoted to the assistant.
type broken struct{ err error }

func (e broken) Error() string { return e.err.Error() }
func (e broken) Unwrap() error { return e.err }

// refuse is item i's input problem err as the call's refusal, naming the item; a broken read or a refusal of the
// whole call (errNoZone) passes as it is.
func (b *creation) refuse(i int, err error) error {
	var br broken
	if errors.As(err, &br) {
		return fmt.Errorf("create_tasks: %w", br.err)
	}
	if r, ok := asRefusal(err); ok && r == errNoZone {
		return r
	}
	return &refusal{msg: b.items[i].name + ": " + strings.TrimSuffix(err.Error(), ".") + "."}
}

// newCreation reads what the call's validation needs: the person's settings (zone, default length and reminders),
// the zone, the live lists, the live tags (when a task has tags) and the existing parents with their ancestors.
func (t *toolset) newCreation(ctx context.Context, c Caller, in CreateIn) (*creation, error) {
	b := &creation{t: t, c: c, in: in, chains: map[uuid.UUID][]task.Task{},
		refs: map[string]int{}, reopened: map[uuid.UUID]task.Status{}, lastList: map[uuid.UUID]string{}, lastChild: map[uuid.UUID]string{}}
	ws := pgUUID(c.WorkspaceID)

	var err error
	if b.writeContext, err = t.readWriteContext(ctx, c, "create_tasks", in.Zone); err != nil {
		return nil, err
	}
	if !b.zoneKnown && needsZone(in.Tasks) {
		return nil, errNoZone
	}

	if b.lists, err = t.q.AssistantListNames(ctx, ws); err != nil {
		return nil, fmt.Errorf("create_tasks: lists: %w", err)
	}
	for _, l := range b.lists {
		if l.Kind == "inbox" {
			b.inbox = l.ID.Bytes
		}
	}
	b.goals = newListGoals(b.lists)
	if b.inbox == uuid.Nil {
		return nil, errors.New("create_tasks: the workspace has no Inbox")
	}

	var tagged, stepped bool
	var parents []pgtype.UUID
	refs := map[string]bool{}
	for _, nt := range in.Tasks {
		tagged = tagged || len(nt.Tags) > 0
		stepped = stepped || strings.TrimSpace(nt.Goal) != ""
		if p := strings.TrimSpace(nt.Parent); p != "" && !refs[p] {
			if id, err := uuid.Parse(p); err == nil {
				parents = append(parents, pgUUID(id))
			}
		}
		if r := strings.TrimSpace(nt.Ref); r != "" {
			refs[r] = true
		}
	}
	if stepped {
		if b.goalBook, err = t.readGoals(ctx, c.WorkspaceID); err != nil {
			return nil, fmt.Errorf("create_tasks: %w", err)
		}
	}
	if tagged {
		if b.tags, err = t.readTags(ctx, c.WorkspaceID); err != nil {
			return nil, fmt.Errorf("create_tasks: %w", err)
		}
	}
	if len(parents) > 0 {
		rows, err := t.q.AssistantTaskChains(ctx, q.AssistantTaskChainsParams{WorkspaceID: ws, Ids: parents})
		if err != nil {
			return nil, fmt.Errorf("create_tasks: parents: %w", err)
		}
		for _, r := range rows {
			tk, err := entity.TaskFromDB(r.Task)
			if err != nil {
				return nil, fmt.Errorf("create_tasks: parents: %w", err)
			}
			b.chains[r.Root.Bytes] = append(b.chains[r.Root.Bytes], tk)
		}
	}
	return b, nil
}

// needsZone reports whether a call has a task the zone decides: one at a time, or a repeating one without a schedule
// (it starts today).
func needsZone(tasks []NewTask) bool {
	for _, nt := range tasks {
		s := nt.Schedule
		if (s != nil && (s.Start != "" || s.End != "" || s.DurationMin != 0)) || (s == nil && nt.Repeat != nil) {
			return true
		}
	}
	return false
}

// plan validates every item and builds it, in the call's order, then gives each its sort key: nothing is pushed until
// every item passed (spec §2: a problem with any task changes nothing).
func (b *creation) plan(ctx context.Context) error {
	for i, nt := range b.in.Tasks {
		it := &createItem{name: itemName(i, nt.Title), parentItem: -1}
		b.items = append(b.items, it)
		if err := b.read(ctx, i, nt); err != nil {
			return b.refuse(i, err)
		}
	}
	if err := b.loadEndKeys(ctx); err != nil {
		return err
	}
	for i, it := range b.items {
		b.place(it)
		f := task.Facts{ListFound: true, ListLive: true, ListSameWS: true, AncestorIDs: it.ancestors, SubtreeHeight: 1}
		// A task put in a list with a goal is a step of it (ADR 0076), as the web's task.create (a note takes none): a
		// live goal of this workspace, read with the lists.
		if it.t.Status != task.StatusNote { // a note is never a step
			it.t.GoalID = b.goals.of(it.t.ListID)
			if it.goal != nil {
				it.t.GoalID = it.goal
			}
		}
		if it.t.GoalID != nil {
			f.GoalChecked, f.GoalFound, f.GoalLive, f.GoalSameWS = true, true, true, true
		}
		if it.t.ParentTaskID != nil {
			f.ParentFound, f.ParentLive, f.ParentSameWS, f.ParentListID = true, true, true, it.t.ListID
		}
		task.Normalize(&it.t, nil, f, b.now)
		if e := task.Validate(it.t, planner.OpCreate, f); e != nil {
			return b.refuse(i, errors.New(e.Message))
		}
	}
	return nil
}

// read validates item i and fills it but for its sort key: title, status, priority, place (list, parent, the closed
// parents it reopens), schedule, reminders, repeat, tags.
func (b *creation) read(ctx context.Context, i int, nt NewTask) error {
	it := b.items[i]
	id, err := uuid.NewV7()
	if err != nil {
		return broken{fmt.Errorf("task id: %w", err)}
	}
	it.t = task.Task{ID: id, WorkspaceID: b.c.WorkspaceID, Title: cleanText(nt.Title), DescriptionMD: strings.ReplaceAll(nt.Description, "\x00", "")}
	if it.t.Title == "" {
		return errors.New("a task needs a title")
	}
	asked, err := readStatus(nt.Status)
	if err != nil {
		return err
	}
	it.t.Status = asked
	if it.t.Priority, err = readPriority(nt.Priority); err != nil {
		return err
	}
	ref := strings.TrimSpace(nt.Ref)
	if _, dup := b.refs[ref]; ref != "" && dup {
		return fmt.Errorf("the ref “%s” is taken by an earlier task of this call", clip(ref))
	}

	if err := b.readPlace(it, nt); err != nil {
		return err
	}
	if arg := strings.TrimSpace(nt.Goal); arg != "" {
		if it.t.Status == task.StatusNote {
			return errNoteGoal
		}
		g, err := b.goalBook.find(arg)
		if errors.Is(err, errInTrash) {
			return fmt.Errorf("the goal “%s” is in Trash", clip(g.Title))
		}
		if err != nil {
			return err
		}
		it.goal = &g.ID
	}
	switch {
	case it.t.Status == task.StatusNote && (nt.Schedule != nil || nt.Repeat != nil || len(nt.Reminders) > 0 || it.t.Priority != 0):
		return errors.New("a note has no date, repeat, reminders or priority")
	case it.t.Status == task.StatusBacklog && (nt.Schedule != nil || nt.Repeat != nil || len(nt.Reminders) > 0):
		if asked == task.StatusBacklog {
			return errors.New("a backlog task has no date, repeat or reminders")
		}
		return errors.New("its parent is in the backlog, so it is too, and a backlog task has no date, repeat or reminders")
	}

	today := ""
	if b.zoneKnown {
		today = dayOf(b.now.In(b.zone.Loc)).String()
	}
	sched := nt.Schedule
	if sched == nil && nt.Repeat != nil { // the web's setRepeat dates an undated task today
		sched = &ScheduleIn{Date: today}
	}
	var loc *time.Location
	if b.zoneKnown {
		loc = b.zone.Loc
	}
	s, err := readSchedule(sched, b.zone.Name, loc, b.defaultMin)
	if err != nil {
		return err
	}
	it.t.ScheduleKind, it.t.StartDate, it.t.EndDate, it.t.StartAt, it.t.EndAt, it.t.TZ = s.ScheduleKind, s.StartDate, s.EndDate, s.StartAt, s.EndAt, s.TZ

	// The web's createTask: the given reminders, else the default of the schedule's kind.
	if nt.Reminders != nil {
		if it.t.Reminders, err = readReminders(nt.Reminders, it.t.ScheduleKind); err != nil {
			return err
		}
	} else if k, ok := task.ReminderKind(it.t.ScheduleKind); ok {
		it.t.Reminders = slices.Clone(b.defaults.Timed)
		if k == reminder.AllDay {
			it.t.Reminders = slices.Clone(b.defaults.AllDay)
		}
	}

	if nt.Repeat != nil {
		rule, mode, err := readRepeat(nt.Repeat)
		if err != nil {
			return err
		}
		e, ok := repeat.SetRepeat(it.t, rule, mode, today, b.defaults)
		if !ok {
			return errors.New("repeat: the rule has no date on or after the task's start")
		}
		it.t = e.Task
	}

	seen := map[string]bool{}
	for _, raw := range nt.Tags {
		name, err := readTagName(raw)
		if err != nil {
			return err
		}
		key := strings.ToLower(name)
		if seen[key] {
			continue
		}
		seen[key] = true
		tag, err := b.tags.id(ctx, key, name)
		if err != nil {
			return err
		}
		it.tags, it.tagNames = append(it.tags, tag), append(it.tagNames, name)
	}
	if ref != "" {
		b.refs[ref] = i
	}
	return nil
}

// readPlace resolves item it's list and parent: under a parent, its list is the parent's and it reopens the parent's
// closed chain (the web's reopenUnder) unless it is a note; under a backlog parent a to-do task is backlog
// (openStatusUnder). Without a parent, the named list or the Inbox.
func (b *creation) readPlace(it *createItem, nt NewTask) error {
	var listID uuid.UUID
	if name := strings.TrimSpace(nt.List); name != "" {
		var found []uuid.UUID
		for _, l := range b.lists {
			if named(name, l.ID, l.Name) {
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
	p := strings.TrimSpace(nt.Parent)
	if p == "" {
		it.t.ListID = listID
		if listID == uuid.Nil {
			it.t.ListID = b.inbox
		}
		return nil
	}

	var parentList uuid.UUID
	var parentStatus task.Status
	if j, ok := b.refs[p]; ok {
		parent := b.items[j]
		it.parentItem, it.ancestors = j, append([]uuid.UUID{parent.t.ID}, parent.ancestors...)
		parentList, parentStatus = parent.t.ListID, parent.t.Status
	} else {
		id, err := uuid.Parse(p)
		chain := b.chains[id]
		if err != nil || len(chain) == 0 {
			return fmt.Errorf("parent: no task earlier in this call has the ref “%s”, and no task has that id", clip(p))
		}
		if chain[0].DeletedAt != nil {
			return errors.New("its parent task is in Trash")
		}
		it.parent = &chain[0]
		for _, a := range chain {
			it.ancestors = append(it.ancestors, a.ID)
		}
		parentList, parentStatus = chain[0].ListID, b.statusOf(chain[0])
		if it.t.Status != task.StatusNote {
			parentStatus = b.reopenChain(it, chain)
		}
	}
	if listID != uuid.Nil && listID != parentList {
		return errors.New("a subtask is in its parent's list: leave out list")
	}
	var parentID uuid.UUID
	if it.parent != nil {
		parentID = it.parent.ID
	} else {
		parentID = b.items[it.parentItem].t.ID
	}
	it.t.ListID, it.t.ParentTaskID = parentList, &parentID
	if it.t.Status == task.StatusTodo && parentStatus == task.StatusBacklog {
		it.t.Status = task.StatusBacklog
	}
	return nil
}

// statusOf is an existing task's status as the call's earlier reopens leave it.
func (b *creation) statusOf(t task.Task) task.Status {
	if s, ok := b.reopened[t.ID]; ok {
		return s
	}
	return t.Status
}

// reopenChain is the web's reopenUp: from the top of chain (the parent, then its ancestors) down, each live closed task
// reopens under its parent as that will be — backlog under a backlog one, else to do — written to it (nearest first)
// and to the call's projection, so a later item does not reopen it again. It returns the parent's status as it will be.
func (b *creation) reopenChain(it *createItem, chain []task.Task) task.Status {
	var above task.Status
	var edits []repeat.Edit
	var whats []string
	for i := len(chain) - 1; i >= 0; i-- {
		cur := chain[i]
		st := b.statusOf(cur)
		if cur.DeletedAt != nil || !st.Closed() {
			above = st
			continue
		}
		next := task.StatusTodo
		if above == task.StatusBacklog {
			next = task.StatusBacklog
		}
		edits = append(edits, reopenEdit(cur, next))
		whats = append(whats, "Its parent “"+clip(cur.Title)+"” was not reopened")
		b.reopened[cur.ID], above = next, next
	}
	slices.Reverse(edits)
	slices.Reverse(whats)
	it.reopens, it.reopenWhat = edits, whats
	return above
}

// schedulePaths are the web's SCHEDULE_PATHS: schedule_kind and the five fields it owns.
var schedulePaths = []string{"schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"}

// loadEndKeys reads the last sort key of every list a top-level item goes to and of every existing parent's subtasks.
func (b *creation) loadEndKeys(ctx context.Context) error {
	var lists, parents []pgtype.UUID
	for _, it := range b.items {
		switch {
		case it.parent != nil:
			parents = append(parents, pgUUID(it.parent.ID))
		case it.parentItem < 0:
			lists = append(lists, pgUUID(it.t.ListID))
		}
	}
	if len(lists) == 0 && len(parents) == 0 {
		return nil
	}
	rows, err := b.t.q.AssistantEndKeys(ctx, q.AssistantEndKeysParams{WorkspaceID: pgUUID(b.c.WorkspaceID), ListIds: nonNil(lists), ParentIds: nonNil(parents)})
	if err != nil {
		return fmt.Errorf("create_tasks: sort keys: %w", err)
	}
	for _, r := range rows {
		if r.Kind == "list" {
			b.lastList[r.ID.Bytes] = r.LastKey
		} else {
			b.lastChild[r.ID.Bytes] = r.LastKey
		}
	}
	return nil
}

func nonNil(ids []pgtype.UUID) []pgtype.UUID {
	if ids == nil {
		return []pgtype.UUID{}
	}
	return ids
}

// place gives item it the sort key after its siblings' (the web's endSortKey): a subtask after its parent's subtasks,
// a top-level task after every task of its list, the call's earlier items included (a subtask counts in its list's
// index too, as the web's tasksIn), so the call's tasks never share a key and keep its order.
func (b *creation) place(it *createItem) {
	if it.t.ParentTaskID != nil {
		parent := *it.t.ParentTaskID
		it.t.SortKey = planner.KeyBetween(b.lastChild[parent], "")
		b.lastChild[parent] = it.t.SortKey
	} else {
		it.t.SortKey = planner.KeyBetween(b.lastList[it.t.ListID], "")
	}
	if it.t.SortKey > b.lastList[it.t.ListID] {
		b.lastList[it.t.ListID] = it.t.SortKey
	}
}

// mutations is the call's push: the new tags, then each item's create (the web's createTask: its fields under their
// mask), its links (every one new: R18) and the reopens of its closed parents; parts says what each one is for.
func (b *creation) mutations() ([]*pb.Mutation, []part, error) {
	muts, parts := b.tags.mutations()
	for i, it := range b.items {
		m, err := createMutation(it.t)
		if err != nil {
			return nil, nil, fmt.Errorf("create_tasks: %w", err)
		}
		muts = append(muts, m)
		parts = append(parts, part{item: i})
		for k, tag := range it.tags {
			id := tasktag.LinkID(it.t.ID, tag)
			muts = append(muts, linkMutation(id, it.t.ID, tag))
			parts = append(parts, part{item: i, what: "Its tag “" + clip(it.tagNames[k]) + "” was not added"})
		}
		for k, e := range it.reopens {
			m, err := editMutation(e)
			if err != nil {
				return nil, nil, fmt.Errorf("create_tasks: %w", err)
			}
			muts = append(muts, m)
			parts = append(parts, part{item: i, what: it.reopenWhat[k]})
		}
	}
	return muts, parts, nil
}

// createMutation is the CREATE of t, its fields masked as the web's createTask masks them (with a repeat's rule and
// mode when it repeats).
func createMutation(t task.Task) (*pb.Mutation, error) {
	p, err := entity.ToPBTask(t)
	if err != nil { // a priority outside 0..3, which readPriority never gives
		return nil, err
	}
	p.WorkspaceId, p.CreatedAt, p.UpdatedAt = "", nil, nil
	paths := []string{"list_id"}
	if t.ParentTaskID != nil {
		paths = append(paths, "parent_task_id")
	}
	paths = append(paths, "title")
	if t.DescriptionMD != "" {
		paths = append(paths, "description_md")
	}
	paths = append(paths, "status", "priority")
	if t.ScheduleKind != task.ScheduleNone {
		paths = append(paths, schedulePaths...)
	} else {
		paths = append(paths, "schedule_kind")
	}
	if len(t.Reminders) > 0 {
		paths = append(paths, "reminders")
	}
	if t.RRule != "" {
		paths = append(paths, "rrule", "repeat_mode")
	}
	if t.GoalID != nil { // the one the call names, else its list's (ADR 0076)
		paths = append(paths, "goal_id")
	}
	paths = append(paths, "sort_key")
	return &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: p.Id, Op: pb.Op_OP_CREATE,
		Patch: &pb.Mutation_Task{Task: p}, Mask: &fieldmaskpb.FieldMask{Paths: paths}}, nil
}

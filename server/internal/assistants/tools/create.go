package tools

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/repeat"
	"todopia/server/internal/planner/settings"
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
	addWrite(s, t, writeTool("create_tasks", "Create tasks",
		"Creates up to 50 tasks in one change the person can undo: each with a title and, as needed, a description, "+
			"a list (the Inbox when absent), a parent (an existing task or a task earlier in the call), a schedule "+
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
	out := WriteOut{Summary: summary, Zone: b.zone.Name, ZoneNote: b.zone.Note, Failed: failed}
	if actionID != uuid.Nil {
		out.ActionID, out.Undo = actionID.String(), undoHint
	}
	var ids []uuid.UUID
	for i, it := range b.items {
		if done[i] {
			ids = append(ids, it.t.ID)
		}
	}
	if out.Done, err = t.tasksOut(ctx, c.WorkspaceID, ids, b.zone.Loc); err != nil {
		return WriteOut{}, fmt.Errorf("create_tasks: %w", err)
	}
	return out, nil
}

// creation is a create_tasks call being validated and built: everything it reads before the push, the projection of
// its own earlier items (keys, reopened parents, new tags), and the items.
type creation struct {
	t   *toolset
	c   Caller
	in  CreateIn
	now time.Time

	zone       readZone
	zoneKnown  bool
	defaultMin int
	defaults   repeat.Defaults

	lists []q.AssistantListNamesRow
	inbox uuid.UUID
	// tags are the live tags by lower-case name, the lowest id of a name (the web's findTagByName); newTags the
	// call's own, in the order of their first use.
	tags      map[string]uuid.UUID
	tagFacts  *q.AssistantTagFactsRow
	newTags   []*pb.Tag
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
	ancestors  []uuid.UUID
	tags       []uuid.UUID
	tagNames   []string
	reopens    []*pb.Mutation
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
	b := &creation{t: t, c: c, in: in, now: t.d.Now(), tags: map[string]uuid.UUID{}, chains: map[uuid.UUID][]task.Task{},
		refs: map[string]int{}, reopened: map[uuid.UUID]task.Status{}, lastList: map[uuid.UUID]string{}, lastChild: map[uuid.UUID]string{}}
	ws := pgUUID(c.WorkspaceID)

	if z := strings.TrimSpace(in.Zone); z != "" {
		if _, ok := planner.LoadZone(z); !ok {
			return nil, &refusal{msg: fmt.Sprintf("“%s” is not a time zone todopia knows: give an IANA name such as Europe/Berlin.", clip(z))}
		}
	}
	def := settings.Defaults(c.WorkspaceID, c.UserID, uuid.Nil)
	s := def
	row, err := t.q.AssistantSettings(ctx, q.AssistantSettingsParams{WorkspaceID: ws, UserID: pgUUID(c.UserID)})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
	case err != nil:
		return nil, fmt.Errorf("create_tasks: settings: %w", err)
	default:
		m, err := entity.UserSettingsToPB(row)
		if err != nil {
			return nil, fmt.Errorf("create_tasks: settings: %w", err)
		}
		if s, err = entity.FromPBUserSettings(m); err != nil {
			return nil, fmt.Errorf("create_tasks: settings: %w", err)
		}
	}
	b.defaultMin = int(s.DefaultDurationMin)
	if b.defaultMin <= 0 { // a row the planner would refuse: the default length
		b.defaultMin = int(def.DefaultDurationMin)
	}
	b.defaults = repeat.Defaults{Timed: defaultsOf(s.DefaultTimed, reminder.Timed), AllDay: defaultsOf(s.DefaultAllDay, reminder.AllDay)}

	name, ok := ResolveZone(strings.TrimSpace(in.Zone), s.Timezone, c.Zone, "")
	if !ok {
		latest, err := t.q.AssistantLatestTaskZone(ctx, ws)
		if err != nil {
			return nil, fmt.Errorf("create_tasks: zone: %w", err)
		}
		name, ok = ResolveZone("", "", "", latest)
	}
	b.zoneKnown = ok
	b.zone = readZone{Name: "UTC", Note: zoneUnknown, Loc: time.UTC}
	if ok {
		loc, _ := planner.LoadZone(name)
		b.zone = readZone{Name: name, Loc: loc}
	}
	if !ok && needsZone(in.Tasks) {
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
	if b.inbox == uuid.Nil {
		return nil, errors.New("create_tasks: the workspace has no Inbox")
	}

	var tagged bool
	var parents []pgtype.UUID
	refs := map[string]bool{}
	for _, nt := range in.Tasks {
		tagged = tagged || len(nt.Tags) > 0
		if p := strings.TrimSpace(nt.Parent); p != "" && !refs[p] {
			if id, err := uuid.Parse(p); err == nil {
				parents = append(parents, pgUUID(id))
			}
		}
		if r := strings.TrimSpace(nt.Ref); r != "" {
			refs[r] = true
		}
	}
	if tagged {
		rows, err := t.q.AssistantTags(ctx, ws)
		if err != nil {
			return nil, fmt.Errorf("create_tasks: tags: %w", err)
		}
		for _, g := range rows {
			key := strings.ToLower(g.Name)
			if id, ok := b.tags[key]; !ok || bytes.Compare(g.ID.Bytes[:], id[:]) < 0 {
				b.tags[key] = g.ID.Bytes
			}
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

// defaultsOf is a stored default list as reminders of kind k, else none: the web's listOf (a list the planner would
// refuse reads as "no reminder").
func defaultsOf(list []reminder.Reminder, k reminder.Kind) []reminder.Reminder {
	if len(list) == 0 || reminder.Validate(list) != nil || list[0].Kind != k {
		return nil
	}
	return list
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
		tag, err := b.tag(ctx, key, name)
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
	var muts []*pb.Mutation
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
		muts = append(muts, reopenMutation(cur, next))
		whats = append(whats, "Its parent “"+clip(cur.Title)+"” was not reopened")
		b.reopened[cur.ID], above = next, next
	}
	slices.Reverse(muts)
	slices.Reverse(whats)
	it.reopens, it.reopenWhat = muts, whats
	return above
}

// reopenMutation is the web's reopen: to do (the status alone), or into the backlog (intoBacklog: the date, the repeat
// and the reminders cleared with it).
func reopenMutation(t task.Task, s task.Status) *pb.Mutation {
	p := &pb.Task{Id: t.ID.String(), Status: pb.TaskStatus_TASK_STATUS_TODO}
	paths := []string{"status"}
	if s == task.StatusBacklog {
		p.Status = pb.TaskStatus_TASK_STATUS_BACKLOG
		if t.RRule != "" || (t.ScheduleKind != task.ScheduleNone && t.ScheduleKind != "") {
			p.ScheduleKind = pb.ScheduleKind_SCHEDULE_KIND_NONE
			paths = append(paths, schedulePaths...)
		}
		if t.RRule != "" {
			p.RepeatMode = pb.RepeatMode_REPEAT_MODE_DUE
			paths = append(paths, "rrule", "repeat_mode", "exdates")
		}
		if len(t.Reminders) > 0 {
			paths = append(paths, "reminders")
		}
	}
	return &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: t.ID.String(), Op: pb.Op_OP_UPDATE,
		Patch: &pb.Mutation_Task{Task: p}, Mask: &fieldmaskpb.FieldMask{Paths: paths}}
}

// schedulePaths are the web's SCHEDULE_PATHS: schedule_kind and the five fields it owns.
var schedulePaths = []string{"schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"}

// tag is the id of the tag called name (key in lower case): the live one of that name, else the call's new one,
// created once with the hue after the newest tag's and the key after every tag's (the web's tag create).
func (b *creation) tag(ctx context.Context, key, name string) (uuid.UUID, error) {
	if id, ok := b.tags[key]; ok {
		return id, nil
	}
	if b.tagFacts == nil {
		f, err := b.t.q.AssistantTagFacts(ctx, pgUUID(b.c.WorkspaceID))
		if err != nil {
			return uuid.Nil, broken{fmt.Errorf("tags: %w", err)}
		}
		b.tagFacts = &f
	}
	id, err := uuid.NewV7()
	if err != nil {
		return uuid.Nil, broken{fmt.Errorf("tag id: %w", err)}
	}
	color, last := list.NextHue(b.tagFacts.NewestColor), b.tagFacts.LastKey
	if n := len(b.newTags); n > 0 {
		color, last = list.NextHue(b.newTags[n-1].Color), b.newTags[n-1].SortKey
	}
	b.newTags = append(b.newTags, &pb.Tag{Id: id.String(), Name: name, Color: color, SortKey: planner.KeyBetween(last, "")})
	b.tags[key] = id
	return id, nil
}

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
	var muts []*pb.Mutation
	var parts []part
	for _, g := range b.newTags {
		muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TAG, Id: g.Id, Op: pb.Op_OP_CREATE,
			Patch: &pb.Mutation_Tag{Tag: g}, Mask: &fieldmaskpb.FieldMask{Paths: []string{"name", "color", "sort_key"}}})
		parts = append(parts, part{item: -1})
	}
	for i, it := range b.items {
		m, err := createMutation(it.t)
		if err != nil {
			return nil, nil, fmt.Errorf("create_tasks: %w", err)
		}
		muts = append(muts, m)
		parts = append(parts, part{item: i})
		for k, tag := range it.tags {
			id := tasktag.LinkID(it.t.ID, tag)
			muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK_TAG, Id: id.String(), Op: pb.Op_OP_CREATE,
				Patch: &pb.Mutation_TaskTag{TaskTag: &pb.TaskTag{Id: id.String(), TaskId: it.t.ID.String(), TagId: tag.String()}},
				Mask:  &fieldmaskpb.FieldMask{Paths: []string{"task_id", "tag_id"}}})
			parts = append(parts, part{item: i, what: "Its tag “" + clip(it.tagNames[k]) + "” was not added"})
		}
		for k, m := range it.reopens {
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
	paths = append(paths, "sort_key")
	return &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: p.Id, Op: pb.Op_OP_CREATE,
		Patch: &pb.Mutation_Task{Task: p}, Mask: &fieldmaskpb.FieldMask{Paths: paths}}, nil
}

// Package todoist reads Todoist's files (an account backup, a ZIP of one CSV
// per project, or the projects' own CSV exports) into the source-neutral
// snapshot of imports/model (spec docs/specs/2026-12-20-todoist-import-design.md).
// It is pure format conversion: the planner applies the domain's bounds. What
// it cannot read it never guesses: it stays on the task as text and is reported.
package todoist

import (
	"bytes"
	"cmp"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/task"
)

// Errors of Read.
var (
	// ErrNotTodoist is an upload without a single Todoist CSV.
	ErrNotTodoist = errors.New("todoist: not a Todoist backup or project export")
	// ErrTooLarge is an upload over the limits: the bytes unpacked, the files or the rows.
	ErrTooLarge = errors.New("todoist: too large")
)

// maxRows is the most task rows one upload may hold (a variable: tests lower it).
var maxRows = 50_000

// knownColumns are every column seen in Todoist's files, the old ones and the
// new. The reader finds them by name; AUTHOR of a task, ICON, IS_COLLAPSED and
// CALENDAR_* have no place here and are ignored.
var knownColumns = []string{"TYPE", "CONTENT", "DESCRIPTION", "ICON", "IS_COLLAPSED", "CALENDAR_LAYOUT", "CALENDAR_VISIBLE_DAY_COUNT",
	"CALENDAR_COLOR", "PRIORITY", "INDENT", "AUTHOR", "RESPONSIBLE", "DATE", "DATE_LANG", "TIMEZONE", "DURATION", "DURATION_UNIT", "DEADLINE",
	"DEADLINE_LANG", "REMINDER_TYPE", "REMINDER_OFFSET", "REMINDER_DATE", "REMINDER_DATE_LANG"}

// Read reads an upload: a backup ZIP, a project's CSV, or several of them. It
// never fails on one bad row or on one foreign file among several: those are
// skips. It fails when no file is Todoist's (ErrNotTodoist), over the limits
// (ErrTooLarge) or on a failing reader.
func Read(files []model.File) (model.Snapshot, error) {
	up, err := unpack(files)
	if err != nil {
		return model.Snapshot{}, err
	}
	b := &builder{snap: model.Snapshot{Source: model.SourceTodoistFile, Dropped: map[string]int{}}, projects: map[string]int{}, copies: map[string]int{}}
	for _, name := range up.unreadable {
		b.skip(name, 0, "", model.CodeUnreadableFile, "")
	}
	for _, name := range up.older {
		b.skip(name, 0, "", model.CodeOlderFile, "")
	}
	// By name, the Inbox first: the lists' order, and a stable one for projects of one name.
	slices.SortStableFunc(up.projects, func(x, y project) int {
		if (x.name == inboxName) != (y.name == inboxName) {
			if x.name == inboxName {
				return -1
			}
			return 1
		}
		return cmp.Or(cmp.Compare(x.name, y.name), cmp.Compare(x.id, y.id))
	})
	read := 0
	for _, p := range up.projects {
		ok, err := b.project(p)
		if err != nil {
			return model.Snapshot{}, err
		}
		if !ok {
			b.skip(p.file, 0, "", model.CodeUnreadableFile, "")
			continue
		}
		read++
	}
	if read == 0 {
		return model.Snapshot{}, ErrNotTodoist
	}
	b.drop(model.DroppedOtherFiles, up.others)
	return b.snap, nil
}

// row is a task being read: the facts kept as text and the comments follow it.
type row struct {
	task            model.Task
	facts, comments []string
}

// about is what a project or a section says of itself (its description and
// comments): a note in its list, since a list here has no description.
type about struct {
	line  int
	name  string
	parts []string
	files []string
}

// parent is a row a deeper one may hang on.
type parent struct {
	indent int
	key    string
}

type builder struct {
	snap     model.Snapshot
	projects map[string]int // how many projects of a name were read
	copies   map[string]int // how many tasks of a place and a title were read
	order    int64

	// The project being read.
	p         project
	loc       *time.Location // the zone last seen: the account's
	projKey   string
	inbox     bool
	sections  map[string]int
	container string // the list the rows go to
	section   string // the Inbox's section, which makes no list
	rows      []*row
	inList    int // the rows of the current list
	stack     []parent
	cur       *row   // what a note row belongs to: this task,
	lost      bool   // a row that could not be read,
	about     *about // or the project or section itself
}

func (b *builder) drop(key string, n int) {
	if n > 0 {
		b.snap.Dropped[key] += n
	}
}

// skip is a row (or a file) that is not imported.
func (b *builder) skip(file string, line int, title, code, detail string) {
	b.snap.Rows++
	b.snap.Skips = append(b.snap.Skips, model.Issue{File: file, Line: line, Title: title, Code: code, Detail: detail})
}

// project reads one CSV; false when it is not Todoist's.
func (b *builder) project(p project) (bool, error) {
	cr := csv.NewReader(bytes.NewReader(p.data))
	cr.Comma, cr.FieldsPerRecord = delimiter(p.data), -1
	head, err := cr.Read()
	if err != nil {
		return false, nil // empty, or no CSV at all
	}
	cols := map[string]int{}
	for i, name := range head {
		name = strings.ToUpper(strings.TrimSpace(name))
		if _, dup := cols[name]; !dup {
			cols[name] = i
		}
	}
	if !todoistHeader(cols) {
		return false, nil
	}
	for _, name := range head {
		if name = strings.TrimSpace(name); name != "" && !slices.Contains(knownColumns, strings.ToUpper(name)) && !slices.Contains(b.snap.UnknownColumns, name) {
			b.snap.UnknownColumns = append(b.snap.UnknownColumns, name)
		}
	}
	b.open(p)
	for {
		rec, err := cr.Read()
		if err != nil {
			var pe *csv.ParseError
			if !errors.As(err, &pe) {
				break // io.EOF: the bytes are in memory, nothing else fails
			}
			detail := pe.Err.Error()
			if pe.Line > pe.StartLine { // an open quote takes the lines after it along
				detail = fmt.Sprintf("lines %d to %d: %s", pe.StartLine, pe.Line, detail)
			}
			b.broken(pe.StartLine, "", detail)
		} else if line, _ := cr.FieldPos(0); blank(rec) {
			continue // a separator
		} else if len(rec) != len(head) {
			if i := cols["TYPE"]; i < len(rec) && strings.EqualFold(strings.TrimSpace(rec[i]), "section") {
				// What follows is not the section's before it: it goes to the project's own list.
				b.leaveSection()
				b.enter(b.projKey, "", &about{name: p.name, line: line})
			}
			b.broken(line, "", fmt.Sprintf("expected %d fields, got %d", len(head), len(rec)))
		} else {
			b.record(line, cells{rec, cols})
		}
		if b.snap.Rows+len(b.rows) > maxRows {
			return false, ErrTooLarge
		}
	}
	b.close()
	return true, nil
}

func blank(rec []string) bool {
	return !slices.ContainsFunc(rec, func(s string) bool { return strings.TrimSpace(s) != "" })
}

// delimiter is the header line's: a spreadsheet re-save may write ";".
func delimiter(data []byte) rune {
	line, _, _ := bytes.Cut(data, []byte("\n"))
	if bytes.Count(line, []byte(";")) > bytes.Count(line, []byte(",")) {
		return ';'
	}
	return ','
}

// todoistHeader says whether the columns are Todoist's: the two its own importer
// requires, and one more that a file of another app would hardly have beside them.
func todoistHeader(cols map[string]int) bool {
	has := func(name string) bool { _, ok := cols[name]; return ok }
	return has("TYPE") && has("CONTENT") && (has("PRIORITY") || has("INDENT") || has("DATE_LANG"))
}

// cells reads a record by column name; a column the file lacks is "".
type cells struct {
	rec  []string
	cols map[string]int
}

var lineEnds = strings.NewReplacer("\r\n", "\n", "\r", "\n")

func (c cells) text(name string) string {
	i, ok := c.cols[name]
	if !ok {
		return ""
	}
	return strings.TrimSpace(lineEnds.Replace(c.rec[i]))
}

// value is a cell whose "None" means empty.
func (c cells) value(name string) string {
	if s := c.text(name); !strings.EqualFold(s, "none") {
		return s
	}
	return ""
}

func (b *builder) open(p project) {
	b.p, b.loc = p, nil
	b.projects[p.name]++
	b.projKey = numbered("p:"+p.name, b.projects[p.name])
	b.inbox = p.name == inboxName
	b.sections, b.rows = map[string]int{}, nil
	b.snap.Containers = append(b.snap.Containers, model.Container{Key: b.projKey, Name: p.name, Inbox: b.inbox, File: p.name})
	b.enter(b.projKey, "", &about{name: p.name, line: 1})
}

// numbered is the n-th key of one name ("p:Home", then "p:Home" 0x1f "2").
func numbered(key string, n int) string {
	if n == 1 {
		return key
	}
	return key + "\x1f" + strconv.Itoa(n)
}

// enter makes container the list of the rows to come.
func (b *builder) enter(container, section string, a *about) {
	b.container, b.section, b.about = container, section, a
	b.cur, b.lost, b.stack, b.inList = nil, false, nil, 0
}

// leave ends the current project part or section: its "About" note.
func (b *builder) leave() {
	a := b.about
	if len(a.parts) == 0 {
		return
	}
	t := model.Task{File: b.p.name, Line: a.line, Container: b.container, Kind: model.KindNote, Title: "About " + a.name,
		Description: strings.Join(a.parts, "\n\n"), Schedule: model.Schedule{Kind: task.ScheduleNone}}
	t.Key = b.key("", t.Title) // Order 0: before the tasks
	for _, name := range a.files {
		t.Changes = append(t.Changes, model.Issue{File: t.File, Line: t.Line, Title: t.Title, Code: model.CodeAttachmentLeft, Detail: name})
	}
	b.rows = append(b.rows, &row{task: t})
	b.inList++
}

func (b *builder) close() {
	b.leaveSection()
	if len(b.rows) == 0 {
		b.drop(model.DroppedEmptyProjects, 1)
	}
	for _, r := range b.rows {
		r.task.Description = describe(r)
		b.snap.Rows++
		b.snap.Tasks = append(b.snap.Tasks, r.task)
	}
	b.rows = nil
}

// leaveSection ends the part of the file before a section row or the end.
func (b *builder) leaveSection() {
	b.leave()
	if b.inList == 0 && (b.container != b.projKey || b.section != "") {
		b.drop(model.DroppedEmptySections, 1)
	}
}

// broken is a row that could not be read: what follows it must not hang on the
// row before it by mistake.
func (b *builder) broken(line int, title, detail string) {
	b.skip(b.p.name, line, title, model.CodeMalformedRow, detail)
	b.lose()
}

func (b *builder) lose() { b.cur, b.lost, b.stack = nil, true, nil }

func (b *builder) record(line int, c cells) {
	if l, ok := planner.LoadZone(c.text("TIMEZONE")); ok {
		b.loc = l
	}
	switch kind := strings.ToLower(c.text("TYPE")); kind {
	case "meta":
		b.describe(line, c)
	case "section":
		b.leaveSection()
		name := c.text("CONTENT")
		if b.inbox {
			b.enter(b.projKey, name, &about{name: name, line: line})
		} else {
			b.sections[name]++
			key := numbered("s:"+b.projKey[len("p:"):]+"/"+name, b.sections[name])
			b.snap.Containers = append(b.snap.Containers, model.Container{Key: key, Name: name, Parent: b.projKey, File: b.p.name})
			b.enter(key, "", &about{name: name, line: line})
		}
		b.describe(line, c)
	case "task":
		b.task(line, c)
	case "note":
		b.note(line, c)
	default:
		b.skip(b.p.name, line, c.text("CONTENT"), model.CodeUnknownRow, "TYPE "+clip(kind))
		if c.text("INDENT") != "" { // it has a place in the tree, so what follows may be its own
			b.lose()
		}
	}
}

// describe takes the description of a project or a section.
func (b *builder) describe(line int, c cells) {
	if d := c.text("DESCRIPTION"); d != "" {
		b.about.line = line
		b.about.parts = append(b.about.parts, d)
	}
}

// note is a comment on what is above it.
func (b *builder) note(line int, c cells) {
	text, files := comment(c, b.zone())
	switch {
	case b.lost:
		b.skip(b.p.name, line, "", model.CodeMalformedRow, "a comment on a row that could not be read")
	case text == "":
	case b.cur != nil:
		r := b.cur
		if len(r.comments) == 0 {
			r.change(model.CodeCommentsKept, "")
		}
		r.comments = append(r.comments, text)
		for _, name := range files {
			r.change(model.CodeAttachmentLeft, name)
		}
	default:
		b.about.parts = append(b.about.parts, text)
		b.about.files = append(b.about.files, files...)
	}
}

// zone is the account's zone as far as the file said it, else UTC.
func (b *builder) zone() *time.Location {
	if b.loc == nil {
		return time.UTC
	}
	return b.loc
}

func (r *row) change(code, detail string) {
	t := &r.task
	t.Changes = append(t.Changes, model.Issue{File: t.File, Line: t.Line, Title: t.Title, Code: code, Detail: detail})
}

// keep leaves a fact that has no field here on the task as text.
func (r *row) keep(what, value, code string) {
	r.facts = append(r.facts, "Todoist "+what+": "+value)
	r.change(code, clip(value))
}

func (b *builder) task(line int, c cells) {
	title, tags := labels(c.text("CONTENT"))
	title, uncompletable := strings.CutPrefix(title, "* ")
	b.order++
	r := &row{task: model.Task{File: b.p.name, Line: line, Container: b.container, Title: strings.TrimSpace(title), Description: c.text("DESCRIPTION"),
		Tags: tags, Priority: priority(c.text("PRIORITY")), Order: b.order}}
	t := &r.task
	b.hang(r, c.text("INDENT"))
	t.Key = b.key(t.ParentKey, t.Title)
	b.stack[len(b.stack)-1].key = t.Key
	if b.section != "" {
		r.change(model.CodeSectionDropped, clip(b.section))
	}

	r.schedule(c, b.p, b.zone())
	if uncompletable {
		if t.Schedule.Kind == task.ScheduleNone {
			t.Kind = model.KindNote
		} else {
			r.change(model.CodeUncompletableTask, "")
		}
	}
	if v := c.value("DEADLINE"); v != "" {
		r.keep("deadline", v, model.CodeDeadlineKept)
	}
	if v := person(c.value("RESPONSIBLE")); v != "" {
		r.keep("assignee", v, model.CodeAssigneeKept)
	}
	var reminder []string
	for _, name := range []string{"REMINDER_TYPE", "REMINDER_OFFSET", "REMINDER_DATE"} {
		if v := c.value(name); v != "" {
			reminder = append(reminder, v)
		}
	}
	if len(reminder) > 0 { // the columns' units are documented nowhere (spec §4)
		r.change(model.CodeReminderLeft, clip(strings.Join(reminder, " ")))
	}
	b.rows = append(b.rows, r)
	b.inList++
	b.cur, b.lost = r, false
}

// hang finds the row's parent: the nearest row above with a smaller indent. It
// leaves the row on top of the stack, its key still to be set.
func (b *builder) hang(r *row, cell string) {
	indent := 1
	if cell != "" {
		n, err := strconv.Atoi(cell)
		if err != nil || n < 1 {
			r.change(model.CodeParentMissing, "INDENT "+clip(cell)+" is not a level")
		} else {
			indent = n
		}
	}
	for n := len(b.stack); n > 0 && b.stack[n-1].indent >= indent; n-- {
		b.stack = b.stack[:n-1]
	}
	if n := len(b.stack); n > 0 {
		r.task.ParentKey = b.stack[n-1].key
	} else if indent > 1 {
		r.change(model.CodeParentMissing, "no row above to hang on")
	}
	b.stack = append(b.stack, parent{indent: indent})
}

// key is a task's source key (spec §6): the file has no ids, so a task is the
// n-th of its title under its parent in its project.
func (b *builder) key(parentKey, title string) string {
	place := strings.Join([]string{b.projKey, parentKey, title}, "\x1f")
	b.copies[place]++
	sum := sha256.Sum256([]byte(place + "\x1f" + strconv.Itoa(b.copies[place])))
	return "t:" + hex.EncodeToString(sum[:])
}

// priority maps the CSV's 1 (p1, the highest) to 4 to high, medium, low and
// none. The API counts the other way round.
func priority(s string) int {
	switch s {
	case "1":
		return 3
	case "2":
		return 2
	case "3":
		return 1
	}
	return 0
}

// clip shortens a source value for a report note.
func clip(s string) string {
	if r := []rune(s); len(r) > 60 {
		return string(r[:60]) + "…"
	}
	return s
}

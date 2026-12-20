// Package mstodo reads a Microsoft To Do account, as imports/pull wrote it down from Microsoft Graph, into the
// source-neutral snapshot of imports/model (spec docs/specs/2026-12-20-microsoft-todo-import-design.md §3-§5). It is pure
// format conversion: the planner applies the domain's bounds. What has no faithful reading stays on the task as
// text and is reported, never guessed.
package mstodo

import (
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"regexp"
	"strings"
	"time"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/task"
)

// MaxTasks is the most tasks one import takes (ErrTooManyTasks).
const MaxTasks = 50_000

// ErrTooManyTasks is an account of more than MaxTasks tasks.
var ErrTooManyTasks = errors.New("mstodo: too many tasks")

// maxTasks is MaxTasks (a variable: tests lower it).
var maxTasks = MaxTasks

// Line is one line of the JSON lines an account is written down as: a list, then its tasks, a page or a broken
// task at a time, then the next list.
type Line struct {
	// List starts a list: Graph's todoTaskList.
	List json.RawMessage `json:"list,omitempty"`
	// Unreadable says that Microsoft would not show the list's tasks.
	Unreadable bool `json:"unreadable,omitempty"`
	// Tasks are Graph's todoTasks of the list above.
	Tasks []json.RawMessage `json:"tasks,omitempty"`
	// Partial is a task Graph broke off in the middle of: the fields that came.
	Partial json.RawMessage `json:"partial,omitempty"`
}

// List is the part of a todoTaskList that is read here and by imports/pull.
type List struct {
	ID        string `json:"id"`
	Name      string `json:"displayName"`
	WellKnown string `json:"wellknownListName"`
	Shared    bool   `json:"isShared"`
}

// Flagged reports whether the list holds flagged emails, whose tasks are not read (spec §3).
func (l List) Flagged() bool { return l.WellKnown == "flaggedEmails" }

type todoTask struct {
	ID         string   `json:"id"`
	Title      string   `json:"title"`
	Importance string   `json:"importance"`
	Status     string   `json:"status"`
	Categories []string `json:"categories"`
	Body       struct {
		Content string `json:"content"`
		Type    string `json:"contentType"`
	} `json:"body"`
	Created    time.Time   `json:"createdDateTime"`
	Modified   time.Time   `json:"lastModifiedDateTime"`
	Due        *moment     `json:"dueDateTime"`
	Start      *moment     `json:"startDateTime"`
	Completed  *moment     `json:"completedDateTime"`
	Reminder   *moment     `json:"reminderDateTime"`
	ReminderOn bool        `json:"isReminderOn"`
	Repeat     *recurrence `json:"recurrence"`
	Files      bool        `json:"hasAttachments"`
	Steps      []struct {
		Title   string `json:"displayName"`
		Checked bool   `json:"isChecked"`
	} `json:"checklistItems"`
	Links []struct {
		App  string `json:"applicationName"`
		Name string `json:"displayName"`
		URL  string `json:"webUrl"`
	} `json:"linkedResources"`
}

// Read reads the JSON lines of an account. A task that cannot be read is a skip; it fails for lines that are not
// imports/pull's, for too many tasks (ErrTooManyTasks) or a failing reader.
func Read(r io.Reader) (model.Snapshot, error) {
	b := &builder{snap: model.Snapshot{Source: model.SourceMicrosoftToDo, Keyed: true, Dropped: map[string]int{}}, seen: map[string]bool{}}
	dec := json.NewDecoder(r)
	for {
		var l Line
		err := dec.Decode(&l)
		switch {
		case err == io.EOF:
			b.close()
			return b.snap, nil
		case err != nil:
			return model.Snapshot{}, fmt.Errorf("mstodo: read: %w", err)
		case l.List != nil:
			if err := b.list(l.List); err != nil {
				return model.Snapshot{}, err
			}
		case !b.open:
			return model.Snapshot{}, errors.New("mstodo: tasks before a list")
		}
		if l.Unreadable {
			b.rows++
			b.skip(b.name, model.CodeUnreadableList, "")
		}
		for _, raw := range l.Tasks {
			b.task(raw, false)
		}
		if l.Partial != nil {
			b.task(l.Partial, true)
		}
		if b.snap.Rows > maxTasks {
			return model.Snapshot{}, ErrTooManyTasks
		}
	}
}

type builder struct {
	snap model.Snapshot
	seen map[string]bool // task ids: a page may repeat a task when the list changes while it is read

	open      bool // a list is being read:
	name, key string
	made      bool // it makes a list here, if it has a task
	rows      int
}

func (b *builder) list(raw json.RawMessage) error {
	b.close()
	var l List
	if err := json.Unmarshal(raw, &l); err != nil {
		return fmt.Errorf("mstodo: a list: %w", err)
	}
	inbox := l.WellKnown == "defaultList"
	b.open, b.name, b.key, b.rows, b.made = true, l.Name, "l:"+l.ID, 0, !inbox && !l.Flagged()
	b.snap.Containers = append(b.snap.Containers, model.Container{Key: b.key, Name: l.Name, Inbox: inbox, File: l.Name})
	if l.Flagged() {
		b.snap.Dropped[model.DroppedFlaggedEmails]++
	} else if l.Shared {
		b.snap.Dropped[model.DroppedSharedLists]++
	}
	return nil
}

func (b *builder) close() {
	if b.open && b.made && b.rows == 0 {
		b.snap.Dropped[model.DroppedEmptyLists]++
	}
}

func (b *builder) skip(title, code, detail string) {
	b.snap.Rows++
	b.snap.Skips = append(b.snap.Skips, model.Issue{File: b.name, Title: title, Code: code, Detail: detail})
}

// task reads one todoTask; partial says that Microsoft broke off in the middle of it.
func (b *builder) task(raw json.RawMessage, partial bool) {
	var src todoTask
	err := json.Unmarshal(raw, &src)
	if src.ID != "" && b.seen[src.ID] {
		return
	}
	b.rows++
	// Where Microsoft broke off it writes an error in place of a field's value: the other fields are good.
	var wrongType *json.UnmarshalTypeError
	if partial && errors.As(err, &wrongType) {
		err = nil
	}
	switch {
	case err != nil:
		b.skip(src.Title, model.CodeMalformedRow, "a field of an unknown form")
		return
	case src.ID == "" || src.Status == "":
		b.skip(src.Title, model.CodeMalformedRow, "Microsoft sent only a part of it")
		return
	}
	b.seen[src.ID] = true
	b.snap.Rows++
	r := &row{t: model.Task{File: b.name, Key: "t:" + src.ID, Container: b.key, Title: src.Title, Priority: priority(src.Importance),
		Created: src.Created.UTC(), Schedule: model.Schedule{Kind: task.ScheduleNone}}}
	for _, c := range src.Categories {
		if c = strings.TrimSpace(c); c != "" {
			r.t.Tags = append(r.t.Tags, c)
		}
	}
	for _, s := range src.Steps {
		r.t.Items = append(r.t.Items, model.Item{Title: s.Title, Done: s.Checked})
	}
	if partial {
		r.change(model.CodeDetailsLost, "")
	}
	r.status(&src)
	r.dates(&src)
	r.text(&src)
	b.snap.Tasks = append(b.snap.Tasks, r.t)
}

// priority is the star (high) and Outlook's low; normal is none.
func priority(importance string) int {
	switch importance {
	case "high":
		return 3
	case "low":
		return 1
	}
	return 0
}

// row is a task being read: the facts are lines its description ends with.
type row struct {
	t     model.Task
	facts []string
}

func (r *row) change(code, detail string) {
	r.t.Changes = append(r.t.Changes, model.Issue{File: r.t.File, Title: r.t.Title, Code: code, Detail: detail})
}

// keep leaves what has no field here on the task as text.
func (r *row) keep(what, value, code string) {
	r.facts = append(r.facts, what+" in Microsoft To Do: "+value)
	r.change(code, value)
}

// statuses are the open ones but for notStarted, as Outlook calls them.
var statuses = map[string]string{"inProgress": "in progress", "waitingOnOthers": "waiting on someone else", "deferred": "deferred"}

func (r *row) status(src *todoTask) {
	if src.Status != "completed" {
		if s := statuses[src.Status]; s != "" {
			r.keep("Status", s, model.CodeStatusKept)
		}
		return
	}
	r.t.Status = model.StatusDone
	if src.Completed != nil {
		if at, ok := src.Completed.instant(); ok {
			r.t.Closed = closedAt(at, src.Modified.UTC())
		}
	}
}

// closedAt is when a task was completed. Microsoft keeps only the day, as its midnight: the last change is the time
// when it falls on that day somewhere on Earth, else noon, which is that day almost everywhere.
func closedAt(at, modified time.Time) time.Time {
	if at.Hour() != 0 || at.Minute() != 0 || at.Second() != 0 {
		return at
	}
	if !modified.Before(at.Add(-14*time.Hour)) && modified.Before(at.Add(36*time.Hour)) {
		return modified
	}
	return at.Add(12 * time.Hour)
}

func (r *row) dates(src *todoTask) {
	due := r.day(src.Due, "Due date", model.CodeDateKept)
	if due != nil {
		r.t.Schedule = model.Schedule{Kind: task.ScheduleAllDay, StartDate: due, EndDate: due}
	}
	if start := r.day(src.Start, "Start date", model.CodeStartKept); start != nil && (due == nil || *start != *due) {
		r.keep("Start date", dateText(*start), model.CodeStartKept)
	}
	if r.t.Status != model.StatusOpen { // a completed one keeps the rule it was an occurrence of
		return
	}
	if src.ReminderOn && src.Reminder != nil {
		if at, ok := src.Reminder.instant(); ok {
			r.t.RemindAt = at
		} else {
			r.change(model.CodeReminderDropped, src.Reminder.text())
		}
	}
	if src.Repeat != nil {
		rule, short, ok := src.Repeat.rule(due)
		switch {
		case !ok:
			r.keep("Repeat", src.Repeat.text(), model.CodeRepeatAsText)
		default:
			r.t.Repeat = rule
			if short {
				r.change(model.CodeShortMonth, src.Repeat.text())
			}
		}
	}
}

// day is a date of the task (nil without one); one that cannot be read is kept as text.
func (r *row) day(m *moment, what, code string) *task.Date {
	if m == nil || m.DateTime == "" {
		return nil
	}
	d, ok := m.date()
	if !ok {
		r.keep(what, m.text(), code)
		return nil
	}
	return &d
}

func dateText(d task.Date) string { return fmt.Sprintf("%04d-%02d-%02d", d.Year, d.Month, d.Day) }

// text is the description: the note, the facts kept as text, the links and that files stayed behind.
func (r *row) text(src *todoTask) {
	var parts []string
	body := strings.ReplaceAll(src.Body.Content, "\r\n", "\n")
	if strings.EqualFold(src.Body.Type, "html") {
		body = plain(body)
	}
	if body = strings.TrimSpace(body); body != "" {
		parts = append(parts, body)
	}
	parts = append(parts, r.facts...)
	for _, l := range src.Links {
		name := strings.TrimSpace(l.Name)
		for _, alt := range []string{l.App, l.URL} {
			if name == "" {
				name = strings.TrimSpace(alt)
			}
		}
		if name != "" {
			parts = append(parts, model.Link(name, l.URL))
		}
	}
	if src.Files {
		parts = append(parts, "📎 Files — left in Microsoft To Do")
		r.change(model.CodeAttachmentLeft, "")
	}
	r.t.Description = strings.Join(parts, "\n\n")
}

var (
	htmlHidden = regexp.MustCompile(`(?is)<(?:script[^>]*>.*?</script|style[^>]*>.*?</style|head[^>]*>.*?</head|!--.*?--)>`)
	htmlLink   = regexp.MustCompile(`(?is)<a\s[^>]*?href\s*=\s*["']([^"']*)["'][^>]*>(.*?)</a>`)
	htmlBreak  = regexp.MustCompile(`(?i)<br\s*/?>|</(?:p|div|li|tr|h[1-6])>`)
	htmlTag    = regexp.MustCompile(`</?[a-zA-Z][^>]*>`)
	manyLines  = regexp.MustCompile(`\n{3,}`)
)

// plain is the text of an HTML note: lines for its breaks and paragraphs, links as markdown.
func plain(s string) string {
	s = strings.ReplaceAll(htmlHidden.ReplaceAllString(s, ""), "\n", " ")
	s = htmlLink.ReplaceAllStringFunc(s, func(a string) string {
		m := htmlLink.FindStringSubmatch(a)
		label := strings.TrimSpace(htmlTag.ReplaceAllString(m[2], ""))
		return html.EscapeString(model.Link(html.UnescapeString(label), html.UnescapeString(m[1])))
	})
	s = html.UnescapeString(htmlTag.ReplaceAllString(htmlBreak.ReplaceAllString(s, "\n"), ""))
	lines := strings.Split(strings.ReplaceAll(s, "\u00a0", " "), "\n")
	for i := range lines {
		lines[i] = strings.TrimSpace(lines[i])
	}
	return manyLines.ReplaceAllString(strings.Join(lines, "\n"), "\n\n")
}

// moment is Graph's dateTimeTimeZone: a wall clock without an offset, and its zone's name.
type moment struct {
	DateTime string `json:"dateTime"`
	Zone     string `json:"timeZone"`
}

func (m moment) text() string { return strings.TrimSpace(m.DateTime + " " + m.Zone) }

func (m moment) wall() (time.Time, bool) {
	t, err := time.Parse("2006-01-02T15:04:05", strings.TrimSuffix(m.DateTime, "Z"))
	return t, err == nil
}

func (m moment) utc() bool {
	return m.Zone == "" || strings.EqualFold(m.Zone, "UTC") || strings.EqualFold(m.Zone, "tzone://Microsoft/Utc")
}

// instant is the moment itself; false for a zone this server does not know.
func (m moment) instant() (time.Time, bool) {
	t, ok := m.wall()
	if !ok || m.utc() {
		return t, ok
	}
	loc, ok := planner.LoadZone(m.Zone)
	if !ok {
		return time.Time{}, false
	}
	return time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), t.Minute(), t.Second(), 0, loc).UTC(), true
}

// lastWest is the latest UTC time of day that is a midnight west of Greenwich (Hawaii's, UTC-10); a later one is a
// midnight east of it, of the next day (spec §4).
const lastWest = 10 * time.Hour

// date is the day a due or start date means: Microsoft sends it as midnight somewhere, in UTC.
func (m moment) date() (task.Date, bool) {
	t, ok := m.wall()
	if !ok {
		return task.Date{}, false
	}
	if m.utc() && t.Sub(t.Truncate(24*time.Hour)) > lastWest {
		t = t.AddDate(0, 0, 1)
	}
	return task.Date{Year: t.Year(), Month: t.Month(), Day: t.Day()}, true
}

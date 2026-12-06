// Package ticktick reads a TickTick backup (Settings → Backup → Generate
// backup, a CSV) into the source-neutral snapshot of imports/model. It is pure
// format conversion: the planner applies the domain's bounds.
package ticktick

import (
	"bytes"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/task"
)

// Limits.
const (
	maxRows   = 50_000   // data rows in one file
	prefixMax = 64 << 10 // how far into the file the header must start
)

// Errors of Read.
var (
	// ErrNotTickTick is a file that is not a TickTick backup: no header row.
	ErrNotTickTick = errors.New("ticktick: not a TickTick backup")
	// ErrUnsupportedVersion is a TickTick header without a required column.
	// Read returns an *UnsupportedVersionError that wraps it.
	ErrUnsupportedVersion = errors.New("ticktick: unsupported backup version")
	// ErrTooManyRows is a file of more than 50 000 data rows.
	ErrTooManyRows = errors.New("ticktick: too many rows")
)

// UnsupportedVersionError carries the "Version:" of the backup's preamble ("" when it has none).
type UnsupportedVersionError struct{ Version string }

func (e *UnsupportedVersionError) Error() string {
	return fmt.Sprintf("%s: version %q lacks a required column", ErrUnsupportedVersion.Error(), e.Version)
}

// Unwrap makes errors.Is(err, ErrUnsupportedVersion) true.
func (e *UnsupportedVersionError) Unwrap() error { return ErrUnsupportedVersion }

// knownColumns are the columns of the backup's header; a record that holds
// minKnown of them is the header. The reader needs only the required ones.
var (
	knownColumns = []string{"Folder Name", "List Name", "Title", "Kind", "Tags", "Content", "Is Check list", "Start Date", "Due Date",
		"Reminder", "Repeat", "Priority", "Status", "Created Time", "Completed Time", "Order", "Timezone", "Is All Day", "Is Floating",
		"Column Name", "Column Order", "View Mode", "taskId", "parentId", "projectKind"}
	requiredColumns = []string{"Title", "List Name", "Status", "Created Time"}
)

const minKnown = 3

// dateLayouts are the two spellings of an ISO 8601 offset: "+0000" and "+00:00" (and "Z" in both).
var dateLayouts = []string{"2006-01-02T15:04:05Z0700", "2006-01-02T15:04:05Z07:00"}

var utf8BOM = []byte("\xef\xbb\xbf")

// Read reads a backup. It accepts the columns in any order, a ";" delimiter
// (a file re-saved by a spreadsheet) and unknown columns, and it never fails on
// one bad row: that row becomes a skip. It fails for a file that is not a
// backup (ErrNotTickTick), one without a required column
// (*UnsupportedVersionError), one of too many rows (ErrTooManyRows), or a
// failing reader.
func Read(r io.Reader) (model.Snapshot, error) {
	head, err := io.ReadAll(io.LimitReader(r, prefixMax))
	if err != nil {
		return model.Snapshot{}, fmt.Errorf("ticktick: read: %w", err)
	}
	head = bytes.TrimPrefix(head, utf8BOM)
	comma, ok := delimiter(head)
	if !ok {
		return model.Snapshot{}, ErrNotTickTick
	}
	cr := csv.NewReader(io.MultiReader(bytes.NewReader(head), r))
	cr.Comma, cr.FieldsPerRecord = comma, -1
	cols, names, version, err := header(cr)
	if err != nil {
		return model.Snapshot{}, err
	}
	for _, name := range requiredColumns {
		if _, ok := cols[name]; !ok {
			return model.Snapshot{}, &UnsupportedVersionError{Version: version}
		}
	}
	b := &builder{cols: cols, width: len(names), seen: map[string]bool{}, snap: model.Snapshot{Source: model.SourceTickTickFile, Dropped: map[string]int{}}}
	for {
		rec, err := cr.Read()
		if err == io.EOF {
			break
		}
		var pe *csv.ParseError
		switch {
		case errors.As(err, &pe):
			b.snap.Rows++
			b.snap.Skips = append(b.snap.Skips, model.Issue{Line: pe.StartLine, Code: model.CodeMalformedRow, Detail: pe.Err.Error()})
		case err != nil:
			return model.Snapshot{}, fmt.Errorf("ticktick: read: %w", err)
		default:
			line, _ := cr.FieldPos(0)
			b.row(line, rec)
		}
		if b.snap.Rows > maxRows {
			return model.Snapshot{}, ErrTooManyRows
		}
	}
	for _, name := range names {
		if name != "" && !slices.Contains(knownColumns, name) {
			b.snap.UnknownColumns = append(b.snap.UnknownColumns, name)
		}
	}
	b.finish()
	return b.snap, nil
}

// delimiter finds the header's physical line in the start of the file and picks
// the delimiter that line uses.
func delimiter(head []byte) (rune, bool) {
	for _, line := range strings.Split(string(head), "\n") {
		n := 0
		for _, name := range knownColumns {
			if strings.Contains(line, name) {
				n++
			}
		}
		if n >= minKnown {
			if strings.Count(line, ";") > strings.Count(line, ",") {
				return ';', true
			}
			return ',', true
		}
	}
	return 0, false
}

// header reads records until the header: the column index, the column names in
// file order (so its length is the width) and the preamble's "Version:" value. Records before it (the preamble) may be anything.
func header(cr *csv.Reader) (cols map[string]int, names []string, version string, err error) {
	for {
		rec, err := cr.Read()
		var pe *csv.ParseError
		switch {
		case err == io.EOF:
			return nil, nil, "", ErrNotTickTick
		case errors.As(err, &pe):
			continue
		case err != nil:
			return nil, nil, "", fmt.Errorf("ticktick: read: %w", err)
		}
		cols, names = map[string]int{}, make([]string, len(rec))
		for i, f := range rec {
			f = strings.TrimSpace(f)
			names[i] = f
			if v, ok := strings.CutPrefix(f, "Version:"); ok {
				version = strings.TrimSpace(v)
			}
			if _, dup := cols[f]; !dup {
				cols[f] = i
			}
		}
		n := 0
		for _, name := range knownColumns {
			if _, ok := cols[name]; ok {
				n++
			}
		}
		if n >= minKnown {
			return cols, names, version, nil
		}
	}
}

// row is one parsed data row before its parent is resolved.
type row struct {
	task             model.Task
	id, parentID     string
	folder, list     string
	created, started string // the raw cells, for the source key
	completed        string
}

type builder struct {
	cols  map[string]int
	width int
	seen  map[string]bool // container keys already listed
	rows  []row
	snap  model.Snapshot
}

// row reads one record: a task, or a skip when the row cannot be read.
func (b *builder) row(line int, rec []string) {
	b.snap.Rows++
	r, err := b.parse(line, rec)
	if err != nil {
		b.snap.Skips = append(b.snap.Skips, model.Issue{Line: line, Title: r.task.Title, Code: model.CodeMalformedRow, Detail: err.Error()})
		return
	}
	r.task.Container = b.container(r.folder, r.list)
	b.rows = append(b.rows, r)
}

// container lists a folder and a list the first time a row names them and returns the list's key.
func (b *builder) container(folder, list string) string {
	key := "l:" + folder + "/" + list
	if b.seen[key] {
		return key
	}
	parent := ""
	if folder != "" {
		parent = "f:" + folder
		if !b.seen[parent] {
			b.seen[parent] = true
			b.snap.Containers = append(b.snap.Containers, model.Container{Key: parent, Name: folder})
		}
	}
	b.seen[key] = true
	b.snap.Containers = append(b.snap.Containers, model.Container{Key: key, Name: list, Parent: parent, Inbox: folder == "" && list == "Inbox"})
	return key
}

// cells reads a record's cells by column name; a column the file lacks is "",
// and the first unreadable value is kept as err.
type cells struct {
	rec  []string
	cols map[string]int
	err  error
}

func (c *cells) text(name string) string {
	i, ok := c.cols[name]
	if !ok {
		return ""
	}
	return c.rec[i]
}

func (c *cells) fail(format string, args ...any) {
	if c.err == nil {
		c.err = fmt.Errorf(format, args...)
	}
}

// when reads a date-time cell as UTC; empty gives the zero time (an error when required).
func (c *cells) when(name string, required bool) time.Time {
	s := strings.TrimSpace(c.text(name))
	if s == "" {
		if required {
			c.fail("%s is empty", name)
		}
		return time.Time{}
	}
	for _, layout := range dateLayouts {
		if t, err := time.Parse(layout, s); err == nil {
			return t.UTC()
		}
	}
	c.fail("%s %q is not a date", name, clip(s))
	return time.Time{}
}

func (c *cells) status() model.Status {
	switch s := strings.TrimSpace(c.text("Status")); s {
	case "0":
		return model.StatusOpen
	case "1", "2": // 1 is an older code for done
		return model.StatusDone
	case "-1":
		return model.StatusWontDo
	default:
		c.fail("Status %q is not 0, 1, 2 or -1", clip(s))
		return model.StatusOpen
	}
}

func (c *cells) order() int64 {
	s := strings.TrimSpace(c.text("Order"))
	if s == "" {
		return 0
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		c.fail("Order %q is not an integer", clip(s))
	}
	return n
}

// parse reads one record into a row. On an error the row carries only what was
// read before it (the title, for the report).
func (b *builder) parse(line int, rec []string) (r row, err error) {
	if len(rec) != b.width {
		return r, fmt.Errorf("expected %d fields, got %d", b.width, len(rec))
	}
	c := &cells{rec: rec, cols: b.cols}
	t := &r.task
	t.Line = line
	t.Title = c.text("Title")
	t.Created = c.when("Created Time", true)
	t.Status = c.status()
	start, due := c.when("Start Date", false), c.when("Due Date", false)
	if t.Status != model.StatusOpen { // an open task's Completed Time (a reopened task) is ignored
		t.Closed = c.when("Completed Time", false)
	}
	t.Order = c.order()
	if c.err != nil {
		return r, c.err
	}

	r.folder, r.list = c.text("Folder Name"), c.text("List Name")
	if r.list == "" {
		r.folder, r.list = "", "Inbox"
	}
	r.id, r.parentID = strings.TrimSpace(c.text("taskId")), strings.TrimSpace(c.text("parentId"))
	r.created, r.started, r.completed = c.text("Created Time"), c.text("Start Date"), c.text("Completed Time")
	if strings.TrimSpace(c.text("Column Name")) != "" {
		b.snap.Dropped[model.DroppedKanbanColumns]++
	}
	t.Priority = priority(c.text("Priority"))
	t.Tags = tags(c.text("Tags"))
	t.Schedule = schedule(start, due, isTrue(c.text("Is All Day")), isTrue(c.text("Is Floating")), strings.TrimSpace(c.text("Timezone")))

	kind := strings.ToUpper(strings.TrimSpace(c.text("Kind")))
	if kind == "NOTE" {
		t.Kind = model.KindNote
	}
	description := dropFoldMarks(newlines(c.text("Content")))
	if kind == "CHECKLIST" {
		description, t.Items = splitChecklist(description)
	}
	var files []string
	t.Description, files = leaveAttachments(description)
	note := func(code, detail string) {
		t.Changes = append(t.Changes, model.Issue{Line: line, Title: t.Title, Code: code, Detail: detail})
	}
	for _, name := range files {
		note(model.CodeAttachmentLeft, name)
	}

	var dropped []string
	t.Reminders, dropped = reminders(newlines(c.text("Reminder")), t.Schedule.Kind)
	for _, d := range dropped {
		note(model.CodeReminderDropped, d)
	}

	if raw := strings.TrimSpace(c.text("Repeat")); raw != "" {
		loc := time.UTC // an UNTIL in UTC is read in the row's zone, UTC without one
		if l, ok := planner.LoadZone(strings.TrimSpace(c.text("Timezone"))); ok {
			loc = l
		}
		raw = strings.TrimPrefix(raw, "RRULE:")
		rule, err := model.CanonicalRuleIn(raw, loc)
		switch {
		case strings.HasPrefix(raw, "ERULE:"): // TickTick's "selected dates"
			note(model.CodeCustomRepeat, clip(raw))
		case err != nil:
			note(model.CodeRepeatUnsupported, clip(raw))
		case rule != "": // not a rule that repeats once
			t.Repeat, t.RepeatRaw = rule, raw
		}
	}
	return r, nil
}

// finish resolves the parents (children may precede their parents) and gives
// every task its source key, parents first, since a key includes its parent's.
func (b *builder) finish() {
	byID := map[string]int{}
	for i, r := range b.rows {
		if _, dup := byID[r.id]; !dup && r.id != "" {
			byID[r.id] = i
		}
	}
	const visiting, done = 1, 2
	state := make([]uint8, len(b.rows))
	var resolve func(i int) string
	resolve = func(i int) string {
		r := &b.rows[i]
		if state[i] == done {
			return r.task.Key
		}
		state[i] = visiting
		parentKey := ""
		if r.parentID != "" {
			missing := func(detail string) {
				r.task.Changes = append(r.task.Changes, model.Issue{Line: r.task.Line, Title: r.task.Title, Code: model.CodeParentMissing, Detail: detail})
			}
			p, found := byID[r.parentID]
			switch {
			case !found:
				missing("parent " + clip(r.parentID) + " is not in the file")
			case state[p] == visiting: // itself, or an ancestor that is this task's descendant
				missing("parent " + clip(r.parentID) + " loops back")
			default:
				parentKey = resolve(p)
			}
		}
		r.task.ParentKey = parentKey
		r.task.Key = sourceKey([]string{r.folder, r.list, r.created, r.task.Title, r.started, r.completed, parentKey})
		state[i] = done
		return r.task.Key
	}
	for i := range b.rows {
		resolve(i)
		b.snap.Tasks = append(b.snap.Tasks, b.rows[i].task)
	}
}

// sourceKey is a task's key (spec §7): the SHA-256 of its identifying fields,
// the parent's key last, joined by 0x1f.
func sourceKey(fields []string) string {
	sum := sha256.Sum256([]byte(strings.Join(fields, "\x1f")))
	return "t:" + hex.EncodeToString(sum[:])
}

// priority maps TickTick's 0, 1, 3, 5 to none, low, medium, high.
func priority(s string) int {
	switch strings.TrimSpace(s) {
	case "1":
		return 1
	case "3":
		return 2
	case "5":
		return 3
	}
	return 0
}

func isTrue(s string) bool { return strings.EqualFold(strings.TrimSpace(s), "true") }

// tags splits a Tags cell: trimmed names, blanks and repeats dropped.
func tags(cell string) []string {
	var out []string
	for _, name := range strings.Split(cell, ",") {
		if name = strings.TrimSpace(name); name != "" && !slices.Contains(out, name) {
			out = append(out, name)
		}
	}
	return out
}

var lineEnds = strings.NewReplacer("\r\n", "\n", "\r", "\n")

func newlines(s string) string { return lineEnds.Replace(s) }

// foldMark is TickTick's mark of a folded heading, an HTML comment after the
// heading's text (`## Weekdays <!-- {"folded":true} -->`).
var foldMark = regexp.MustCompile(`[ \t]*<!--\s*\{\s*"folded"\s*:\s*(?:true|false)\s*\}\s*-->`)

// dropFoldMarks removes TickTick's folded-heading marks: they are its editor's
// state, which the description has no place for (owner 2026-11-24: shown as
// text on Android).
func dropFoldMarks(s string) string {
	if !strings.Contains(s, "<!--") {
		return s
	}
	return foldMark.ReplaceAllString(s, "")
}

// schedule builds a task's schedule from its start, due, all-day and floating
// flags and zone cell, by the zone rule of model.Schedule.
func schedule(start, due time.Time, allDay, floating bool, zone string) model.Schedule {
	if start.IsZero() {
		return model.Schedule{Kind: task.ScheduleNone}
	}
	end := due
	noDuration := !due.After(start)
	if noDuration {
		end = start
	}
	s := model.Schedule{Kind: task.ScheduleTimed, Start: start, End: end, Floating: floating, NoDuration: noDuration}
	loc, known := planner.LoadZone(zone)
	if allDay {
		s.Kind = task.ScheduleAllDay
		if known { // TickTick writes local midnights as instants: the dates are the local ones
			s.Zone, s.Start, s.End = zone, time.Time{}, time.Time{}
			s.StartDate, s.EndDate = dateIn(start, loc), dateIn(end, loc)
		}
		return s
	}
	switch {
	case floating: // keep the wall clock of the row's zone (UTC without one), written as UTC fields
		if !known {
			loc = time.UTC
		}
		s.Start, s.End = wall(start, loc), wall(end, loc)
	case known:
		s.Zone = zone
	}
	return s
}

func dateIn(t time.Time, loc *time.Location) *task.Date {
	y, m, d := t.In(loc).Date()
	return &task.Date{Year: y, Month: m, Day: d}
}

func wall(t time.Time, loc *time.Location) time.Time {
	y, m, d := t.In(loc).Date()
	h, mi, s := t.In(loc).Clock()
	return time.Date(y, m, d, h, mi, s, 0, time.UTC)
}

// splitChecklist takes the "▫" (open) and "▪" (done) lines of a CHECKLIST's
// content as items; the other lines are the description.
func splitChecklist(text string) (string, []model.Item) {
	var keep []string
	var items []model.Item
	for _, line := range strings.Split(text, "\n") {
		switch {
		case strings.HasPrefix(line, "▫"):
			items = append(items, model.Item{Title: strings.TrimSpace(strings.TrimPrefix(line, "▫"))})
		case strings.HasPrefix(line, "▪"):
			items = append(items, model.Item{Title: strings.TrimSpace(strings.TrimPrefix(line, "▪")), Done: true})
		default:
			keep = append(keep, line)
		}
	}
	return strings.TrimRight(strings.Join(keep, "\n"), "\n"), items
}

var (
	markdownLink = regexp.MustCompile(`(!?)\[([^\]\n]*)\]\(([^)\n]+)\)`)
	// relativeFile is how TickTick writes its own attachments: always an image
	// reference, a 24-digit hex id and the file name (an id is a folder, the name a path segment).
	relativeFile  = regexp.MustCompile(`^[0-9a-f]{24}/([^/]+)$`)
	ticktickHosts = []string{"ticktick.com", "dida365.com"}
)

// leaveAttachments replaces TickTick's attachments in a description (its
// relative "![alt](<id>/<file>)" references, and pictures and file links on its hosts) with a line saying the file stayed in TickTick, and returns the
// file names. The backup holds no files.
func leaveAttachments(text string) (string, []string) {
	var names []string
	out := markdownLink.ReplaceAllStringFunc(text, func(m string) string {
		g := markdownLink.FindStringSubmatch(m)
		name, ok := attachmentName(g[1] == "!", g[2], g[3])
		if !ok {
			return m
		}
		names = append(names, name)
		return "📎 " + name + " — left in TickTick"
	})
	return out, names
}

// attachmentName says whether a markdown image or link points at TickTick's
// file host (an image on it, or a link to an attachment), and its file name.
func attachmentName(image bool, alt, rawURL string) (string, bool) {
	if m := relativeFile.FindStringSubmatch(rawURL); m != nil && image {
		name, err := url.PathUnescape(m[1])
		if err != nil {
			name = m[1]
		}
		return name, true
	}
	u, err := url.Parse(rawURL)
	if err != nil || !slices.ContainsFunc(ticktickHosts, func(h string) bool {
		host := strings.ToLower(u.Hostname())
		return host == h || strings.HasSuffix(host, "."+h)
	}) {
		return "", false
	}
	if !image && !strings.Contains(rawURL, "/attachment") {
		return "", false
	}
	name := strings.TrimSpace(alt)
	if name == "" || name == "image" {
		name = path.Base(u.Path)
	}
	if name == "." || name == "/" {
		name = "attachment"
	}
	return name, true
}

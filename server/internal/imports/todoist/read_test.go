package todoist

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"
	"time"
	_ "time/tzdata"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/planner/task"
)

// Every fixture is synthetic: built from the columns Todoist documents, no person's data.

// asOf is the day the tests' files were made: Sunday 20 December 2026, noon in UTC.
var asOf = time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

const header = "TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE,DURATION,DURATION_UNIT,DEADLINE,DEADLINE_LANG,REMINDER_TYPE,REMINDER_OFFSET,REMINDER_DATE,REMINDER_DATE_LANG"

// line is a CSV row under header, by column name.
func line(cells map[string]string) string {
	var out []string
	for _, name := range strings.Split(header, ",") {
		v := cells[name]
		if strings.ContainsAny(v, ",\"\n") {
			v = `"` + strings.ReplaceAll(v, `"`, `""`) + `"`
		}
		out = append(out, v)
	}
	return strings.Join(out, ",")
}

// item is a task row: its content, then pairs of a column and its value.
func item(content string, pairs ...string) string {
	cells := map[string]string{"TYPE": "task", "CONTENT": content, "PRIORITY": "4", "INDENT": "1"}
	for i := 0; i < len(pairs); i += 2 {
		cells[pairs[i]] = pairs[i+1]
	}
	return line(cells)
}

func section(name string) string { return line(map[string]string{"TYPE": "section", "CONTENT": name}) }

func note(text string, pairs ...string) string {
	cells := map[string]string{"TYPE": "note", "CONTENT": text}
	for i := 0; i < len(pairs); i += 2 {
		cells[pairs[i]] = pairs[i+1]
	}
	return line(cells)
}

func sheet(rows ...string) string { return header + "\n" + strings.Join(rows, "\n") }

func file(name, text string) model.File {
	return model.File{Reader: strings.NewReader(text), Name: name, Modified: asOf}
}

func read(t testing.TB, files ...model.File) model.Snapshot {
	t.Helper()
	s, err := Read(files)
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if s.Rows != len(s.Tasks)+len(s.Skips) {
		t.Fatalf("%d rows, %d tasks and %d skips", s.Rows, len(s.Tasks), len(s.Skips))
	}
	return s
}

// one reads a Work.csv of these rows.
func one(t testing.TB, rows ...string) model.Snapshot {
	t.Helper()
	return read(t, file("Work.csv", sheet(rows...)))
}

func titled(t testing.TB, s model.Snapshot, title string) model.Task {
	t.Helper()
	for _, x := range s.Tasks {
		if x.Title == title {
			return x
		}
	}
	t.Fatalf("no task %q", title)
	return model.Task{}
}

func equal[T any](t testing.TB, what string, got, want T) {
	t.Helper()
	if g, w := fmt.Sprintf("%#v", got), fmt.Sprintf("%#v", want); g != w {
		t.Errorf("%s:\n got %s\nwant %s", what, g, w)
	}
}

// notes are issues as "code detail".
func notes(list []model.Issue) []string {
	out := []string{}
	for _, i := range list {
		out = append(out, strings.TrimSpace(i.Code+" "+i.Detail))
	}
	return out
}

func archive(t testing.TB, files map[string]string, order ...string) string {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, name := range order {
		f, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(f, files[name]); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.String()
}

// TestReadExport: a whole project export in the newest shape (20 columns, a BOM, CRLF).
func TestReadExport(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "export.csv"))
	if err != nil {
		t.Fatal(err)
	}
	s := read(t, file("Launch [6X7rM8997g3RQmvh].csv", "\xef\xbb\xbf"+strings.ReplaceAll(string(raw), "\n", "\r\n")))

	equal(t, "source", s.Source, model.SourceTodoistFile)
	equal(t, "containers", s.Containers, []model.Container{
		{Key: "p:Launch", Name: "Launch", File: "Launch"},
		{Key: "s:Launch/Website", Name: "Website", Parent: "p:Launch", File: "Launch"},
	})
	equal(t, "unknown columns", len(s.UnknownColumns), 0)
	equal(t, "skips", len(s.Skips), 0)
	var titles []string
	for _, x := range s.Tasks {
		titles = append(titles, x.Title)
		if !x.Created.IsZero() || !x.Closed.IsZero() || x.Status != model.StatusOpen {
			t.Errorf("%q: the file knows no times and no done tasks: %+v", x.Title, x)
		}
	}
	equal(t, "titles", titles, []string{"Write the announcement", "Collect quotes", "About Launch", "Pay the invoice"})

	write := titled(t, s, "Write the announcement")
	equal(t, "labels", write.Tags, []string{"writing", "/team"})
	equal(t, "priority", write.Priority, 3)
	equal(t, "repeat", write.Repeat, "FREQ=WEEKLY;BYDAY=FR")
	equal(t, "start", write.Schedule.Start, time.Date(2026, 12, 25, 23, 0, 0, 0, time.UTC)) // 16:00 in Denver
	equal(t, "zone", write.Schedule.Zone, "America/Denver")
	equal(t, "description", write.Description, "Two drafts.\n\n**Comments**\n\n*Sam, 2026-11-25*\n\nAsk Evan first")
	equal(t, "changes", notes(write.Changes), []string{"repeat_start_assumed every friday at 4pm → 2026-12-25", "comments_kept"})

	equal(t, "subtask", titled(t, s, "Collect quotes").ParentKey, write.Key)
	about := titled(t, s, "About Launch")
	equal(t, "about", []any{about.Kind, about.Description, about.Container, about.Order}, []any{model.KindNote, "Everything for the launch", "p:Launch", int64(0)})
	equal(t, "the section's task", titled(t, s, "Pay the invoice").Container, "s:Launch/Website")
}

// TestReadOldHeader: the nine columns of 2016, with a separator after each task.
func TestReadOldHeader(t *testing.T) {
	s := read(t, file("Old.csv", "TYPE,CONTENT,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE\n"+
		"task,Call @phone,1,1,,,2026-12-24,en,Europe/Berlin\n,,,,,,,,\ntask,Below,4,2,,,,,\n,,,,,,,,\n"))
	equal(t, "rows", s.Rows, 2)
	call := titled(t, s, "Call")
	equal(t, "tags", call.Tags, []string{"phone"})
	equal(t, "date", *call.Schedule.StartDate, task.Date{Year: 2026, Month: 12, Day: 24})
	equal(t, "a separator keeps the parent", titled(t, s, "Below").ParentKey, call.Key)
}

func TestPriority(t *testing.T) {
	for cell, want := range map[string]int{"1": 3, "2": 2, "3": 1, "4": 0, "": 0, "x": 0} { // 1 is p1, the highest
		equal(t, "PRIORITY "+cell, one(t, item("a", "PRIORITY", cell)).Tasks[0].Priority, want)
	}
}

func TestLabels(t *testing.T) {
	cases := []struct {
		content, title string
		tags           []string
	}{
		{"Read", "Read", nil},
		{"Read @home @30min", "Read", []string{"home", "30min"}},
		{"Read @home @home", "Read", []string{"home"}},
		{"Ask @sam about it", "Ask @sam about it", nil}, // not at the end: text, as far as the file says
		{"Write to bob@example.com", "Write to bob@example.com", nil},
		{"Meet @", "Meet @", nil},
		{"Odd @a@b", "Odd @a@b", nil},
		{"@home", "@home", []string{"home"}}, // never an empty title
		{"Чай\u00a0@дом", "Чай", []string{"дом"}},
		{"Plan @deep work", "Plan @deep work", nil},
	}
	for _, c := range cases {
		got := one(t, item(c.content)).Tasks[0]
		equal(t, c.content, []any{got.Title, got.Tags}, []any{c.title, c.tags})
	}
}

func TestHierarchy(t *testing.T) {
	s := one(t, item("a"), item("b", "INDENT", "2"), item("c", "INDENT", "3"), item("d", "INDENT", "2"), item("e", "INDENT", ""),
		item("jump", "INDENT", "4"), section("S"), item("lone", "INDENT", "2"), item("bad", "INDENT", "x"))
	key := func(title string) string { return titled(t, s, title).Key }
	for title, want := range map[string]string{"a": "", "b": key("a"), "c": key("b"), "d": key("a"), "e": "", "jump": key("e"), "lone": "", "bad": ""} {
		equal(t, title, titled(t, s, title).ParentKey, want)
	}
	equal(t, "a section ends the tree", notes(titled(t, s, "lone").Changes), []string{"parent_missing no row above to hang on"})
	equal(t, "an unreadable level", notes(titled(t, s, "bad").Changes), []string{"parent_missing INDENT x is not a level"})
}

func TestSections(t *testing.T) {
	s := one(t, item("top"), section("Same"), item("first"), section("Same"), item("second"), section("Empty"))
	equal(t, "containers", s.Containers, []model.Container{
		{Key: "p:Work", Name: "Work", File: "Work"},
		{Key: "s:Work/Same", Name: "Same", Parent: "p:Work", File: "Work"},
		{Key: "s:Work/Same\x1f2", Name: "Same", Parent: "p:Work", File: "Work"},
		{Key: "s:Work/Empty", Name: "Empty", Parent: "p:Work", File: "Work"},
	})
	equal(t, "second", titled(t, s, "second").Container, "s:Work/Same\x1f2")
	equal(t, "dropped", s.Dropped, map[string]int{model.DroppedEmptySections: 1})
}

func TestInbox(t *testing.T) {
	described := line(map[string]string{"TYPE": "section", "CONTENT": "Soon", "DESCRIPTION": "this week"})
	s := read(t, file("Archive.csv", sheet(item("z"))), file("Inbox [220325187].csv", sheet(item("x"), described, item("y"), section("Never"))))
	equal(t, "the Inbox first", s.Containers, []model.Container{{Key: "p:Inbox", Name: "Inbox", Inbox: true, File: "Inbox"}, {Key: "p:Archive", Name: "Archive", File: "Archive"}})
	y := titled(t, s, "y")
	equal(t, "a section of the Inbox", []any{y.Container, notes(y.Changes)}, []any{"p:Inbox", []string{"section_dropped Soon"}})
	equal(t, "outside it", len(titled(t, s, "x").Changes), 0)
	equal(t, "its description", titled(t, s, "About Soon").Description, "this week")
	equal(t, "dropped", s.Dropped, map[string]int{model.DroppedEmptySections: 1})
}

func TestUncompletable(t *testing.T) {
	s := one(t, item("* Errands @out"), item("* Standup", "DATE", "2026-12-21"), item("**Bold**"))
	errands := titled(t, s, "Errands")
	equal(t, "without a date: a note", []any{errands.Kind, errands.Tags, len(errands.Changes)}, []any{model.KindNote, []string{"out"}, 0})
	standup := titled(t, s, "Standup")
	equal(t, "with one: a task", []any{standup.Kind, notes(standup.Changes)}, []any{model.KindTask, []string{"uncompletable_task"}})
	equal(t, "markdown stays", titled(t, s, "**Bold**").Kind, model.KindTask)
}

func TestKeptAsText(t *testing.T) {
	s := one(t, item("a", "DESCRIPTION", "Mine\r\nand more", "DEADLINE", "2027-03-31", "RESPONSIBLE", "Evan (14781400)", "REMINDER_TYPE", "relative",
		"REMINDER_OFFSET", "30", "DATE", "every 2 weeks"), item("b", "RESPONSIBLE", "None", "DURATION", "None"))
	a := titled(t, s, "a")
	equal(t, "description", a.Description, "Mine\nand more\n\nTodoist repeat: every 2 weeks\n\nTodoist deadline: 2027-03-31\n\nTodoist assignee: Evan")
	equal(t, "changes", notes(a.Changes), []string{"repeat_kept every 2 weeks", "deadline_kept 2027-03-31", "assignee_kept Evan", "reminder_left relative 30"})
	equal(t, "file and line", []any{a.Changes[0].File, a.Changes[0].Line, a.Changes[0].Title}, []any{"Work", 2, "a"})
	b := titled(t, s, "b")
	equal(t, "None is nothing", []any{b.Description, len(b.Changes)}, []any{"", 0})
}

func TestComments(t *testing.T) {
	attached := `See this [[file {"file_name":"plan [1].pdf","file_url":"https:\/\/files.example.com\/a (1).pdf","file_size":28}]]`
	s := one(t,
		note("About it all", "AUTHOR", "Sam (1)"), note(`[[file {"file_name":"logo.png"}]]`),
		item("a", "TIMEZONE", "Asia/Tokyo"), note(attached, "AUTHOR", "Sam (1000001)", "DATE", "2026-11-25T20:10:31.530000Z"), note(" "),
		note("Second"), item("b"))
	a := titled(t, s, "a")
	equal(t, "comments", a.Description, "**Comments**\n\n*Sam, 2026-11-26*\n\nSee this 📎 [plan \\[1\\].pdf](https://files.example.com/a%20%281%29.pdf) — left in Todoist\n\nSecond")
	equal(t, "changes", notes(a.Changes), []string{"comments_kept", "attachment_left plan [1].pdf"})
	equal(t, "b has none", titled(t, s, "b").Description, "")
	about := titled(t, s, "About Work")
	equal(t, "the project's", about.Description, "*Sam*\n\nAbout it all\n\n📎 logo.png — left in Todoist")
	equal(t, "its file", notes(about.Changes), []string{"attachment_left logo.png"})
}

func TestAttachments(t *testing.T) {
	cases := []struct {
		in, out string
		names   []string
	}{
		{"plain", "plain", nil},
		{`[[file {"title":"A page","url":"https://example.com/x","site_name":"Example"}]] end`, "[A page](https://example.com/x) end", nil},
		{`[[file {"url":"https://example.com/x"}]]`, "[https://example.com/x](https://example.com/x)", nil},
		{`[[file {"file_url":"https://example.com/x"}]]`, "📎 [file](https://example.com/x) — left in Todoist", []string{"file"}},
		{`[[file {"file_name":"a","file_url":"javascript:alert(1)"}]]`, "📎 a — left in Todoist", []string{"a"}},
		{`[[file {"file_name":"a"}]][[file {"file_name":"}]]"}]]`, "📎 a — left in Todoist📎 }]] — left in Todoist", []string{"a", "}]]"}},
		{"[[file nonsense]]", "[[file nonsense]]", nil},
		{`[[file {"file_name":"a"}`, `[[file {"file_name":"a"}`, nil},
		{`[[file {}]]`, `[[file {}]]`, nil},
	}
	for _, c := range cases {
		out, names := attachments(c.in)
		equal(t, c.in, []any{out, names}, []any{c.out, c.names})
	}
}

// TestBrokenRows: what cannot be read is a skip, and nothing after it lands in a wrong place.
func TestBrokenRows(t *testing.T) {
	s := one(t, item("a"), "task,too,short", note("on the short one"), item("child", "INDENT", "2"), item("b"), `task,"bare "quote`+strings.Repeat(",", 16), item("after"),
		line(map[string]string{"TYPE": "reminder", "CONTENT": "a"}))
	equal(t, "skips", notes(s.Skips[:2]), []string{"malformed_row expected 18 fields, got 3", "malformed_row a comment on a row that could not be read"})
	equal(t, "an unknown type", notes(s.Skips[len(s.Skips)-1:]), []string{"unknown_row TYPE reminder"})
	equal(t, "codes", s.Skips[2].Code, model.CodeMalformedRow)
	child := titled(t, s, "child")
	equal(t, "not under a", []any{child.ParentKey, notes(child.Changes)}, []any{"", []string{"parent_missing no row above to hang on"}})
	titled(t, s, "after")
}

// TestAfterAnUnknownRow: a row of an unknown kind with a place in the tree may own what follows it.
func TestAfterAnUnknownRow(t *testing.T) {
	event := line(map[string]string{"TYPE": "event", "CONTENT": "e", "INDENT": "1"})
	plain := line(map[string]string{"TYPE": "reminder", "CONTENT": "r"})
	s := one(t, item("a"), plain, note("on a"), event, note("on e"), item("child", "INDENT", "2"))
	equal(t, "a", titled(t, s, "a").Description, "**Comments**\n\non a")
	equal(t, "child", []any{titled(t, s, "child").ParentKey, notes(titled(t, s, "child").Changes)}, []any{"", []string{"parent_missing no row above to hang on"}})
	equal(t, "skips", notes(s.Skips), []string{"unknown_row TYPE reminder", "unknown_row TYPE event", "malformed_row a comment on a row that could not be read"})
}

// TestBrokenSection: the tasks of a section row that cannot be read do not join the section before it.
func TestBrokenSection(t *testing.T) {
	s := one(t, section("Before"), item("a"), "section,Lost", item("b"))
	equal(t, "containers", []string{titled(t, s, "a").Container, titled(t, s, "b").Container}, []string{"s:Work/Before", "p:Work"})
	equal(t, "skips", notes(s.Skips), []string{"malformed_row expected 18 fields, got 2"})
}

// TestOpenQuote: a quote that never closes takes the rest of the file along, and the report says which lines.
func TestOpenQuote(t *testing.T) {
	s := one(t, item("a"), `task,"open`, item("b"), item("c"))
	equal(t, "tasks", len(s.Tasks), 1)
	if len(s.Skips) != 1 || !strings.HasPrefix(s.Skips[0].Detail, "lines 3 to ") {
		t.Errorf("skips %+v", s.Skips)
	}
}

func TestKeys(t *testing.T) {
	rows := []string{item("Buy milk"), item("Buy milk"), item("Trip"), item("Pack", "INDENT", "2"), section("S"), item("Buy milk")}
	first := one(t, rows...)
	seen := map[string]bool{}
	for _, x := range first.Tasks {
		if seen[x.Key] {
			t.Errorf("%q shares its key", x.Title)
		}
		seen[x.Key] = true
	}
	// Another date, priority, label, description or section, and the id in the file's name, change no key.
	again := read(t, file("Work [6X7rM8997g3RQmvh].csv", sheet(section("T"), item("Trip @x", "DATE", "2027-01-01", "PRIORITY", "1", "DESCRIPTION", "d"), item("Pack", "INDENT", "2"))))
	for _, title := range []string{"Trip", "Pack"} {
		equal(t, title, titled(t, again, title).Key, titled(t, first, title).Key)
	}
	other := read(t, file("Home.csv", sheet(item("Trip"))))
	if other.Tasks[0].Key == titled(t, first, "Trip").Key {
		t.Error("a task of another project has the same key")
	}
	twins := read(t, file("Work [6X7rM8997g3RQmvh].csv", sheet(item("x"))), file("Work [6X7rM8997g3RQmvg].csv", sheet(item("y"))))
	equal(t, "two projects of one name", []string{twins.Containers[0].Key, twins.Containers[1].Key, twins.Tasks[0].Title}, []string{"p:Work", "p:Work\x1f2", "y"})
}

func TestZip(t *testing.T) {
	bad := "not,a,project\n1,2,3\n"
	files := map[string]string{
		"Inbox [6X7rM8997g3RQmvh].csv": sheet(item("x", "DATE", "tomorrow")), "backup/Work [2203306141].CSV": sheet(item("y", "DATE", "Nov 26")), "backup/": "",
		"__MACOSX/backup/._Work.csv": "junk", ".DS_Store": "junk", "attachments/a.pdf": "pdf", "other.csv": bad, "Empty.csv": sheet(),
	}
	order := []string{"Inbox [6X7rM8997g3RQmvh].csv", "backup/", "backup/Work [2203306141].CSV", "__MACOSX/backup/._Work.csv", ".DS_Store", "attachments/a.pdf", "other.csv", "Empty.csv"}
	s := read(t, model.File{Reader: strings.NewReader(archive(t, files, order...)), Name: "Todoist_backup_2026-12-19_2210_UTC.zip"})
	equal(t, "dropped", s.Dropped, map[string]int{model.DroppedOtherFiles: 1, model.DroppedEmptyProjects: 1})
	equal(t, "skips", []any{len(s.Skips), s.Skips[0].File, s.Skips[0].Code}, []any{1, "other.csv", model.CodeUnreadableFile})
	equal(t, "projects", []string{s.Containers[0].Name, s.Containers[1].Name, s.Containers[2].Name}, []string{"Inbox", "Empty", "Work"})
	// A backup's dates are absolute: a relative word in it is an old one, not the day after the backup.
	equal(t, "tomorrow", notes(titled(t, s, "x").Changes), []string{"date_kept tomorrow"})
	equal(t, "Nov 26", notes(titled(t, s, "y").Changes), []string{"date_assumed Nov 26 → 2026-11-26"})
}

func TestSeveralFiles(t *testing.T) {
	work := sheet(item("w"))
	s := read(t, file("Work.csv", work), file("Work.csv", work), file("Home.csv", sheet(item("h"))), file("broken.zip", "PK\x03\x04 not a zip"))
	equal(t, "the same file twice counts once", len(s.Tasks), 2)
	equal(t, "skips", []string{s.Skips[0].File, s.Skips[0].Code}, []string{"broken.zip", model.CodeUnreadableFile})
}

// TestOlderFile: a project chosen in two versions is read once, the newer one.
func TestOlderFile(t *testing.T) {
	at := func(name, title string, day int) model.File {
		return model.File{Reader: strings.NewReader(sheet(item(title))), Name: name, Modified: asOf.AddDate(0, 0, day)}
	}
	const first, second = "Work [6X7rM8997g3RQmvh].csv", "Work [6X7rM8997g3RQmvh] (1).csv"
	for _, files := range [][]model.File{{at(first, "old", 0), at(second, "new", 1)}, {at(second, "new", 1), at(first, "old", 0)}} {
		s := read(t, files...)
		equal(t, "tasks", []any{len(s.Tasks), s.Tasks[0].Title, len(s.Containers)}, []any{1, "new", 1})
		equal(t, "skips", []string{s.Skips[0].File, s.Skips[0].Code}, []string{first, model.CodeOlderFile})
	}
}

// TestEncoding: a file that is not UTF-8 is refused, never garbled; a name is made storable.
func TestEncoding(t *testing.T) {
	s := read(t, file("Work\xff\x00.csv", sheet(item("a\x00b"))), file("Other.csv", sheet(item("\xd7\xe0\xe9"))))
	equal(t, "read", []string{s.Containers[0].Key, s.Tasks[0].Title}, []string{"p:Work\uFFFD", "ab"})
	equal(t, "refused", []string{s.Skips[0].File, s.Skips[0].Code}, []string{"Other.csv", model.CodeUnreadableFile})
}

func TestZipEntryUnreadable(t *testing.T) {
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	f, err := w.CreateRaw(&zip.FileHeader{Name: "Odd.csv", Method: 99})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.WriteString(f, "x"); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	s := read(t, file("b.zip", buf.String()), file("Work.csv", sheet(item("w"))))
	equal(t, "skip", s.Skips[0].File, "Odd.csv")
}

func TestNotTodoist(t *testing.T) {
	for name, text := range map[string]string{
		"empty": "", "words": "hello", "ticktick": "Folder Name,List Name,Title\na,b,c", "two columns": "TYPE,CONTENT\ntask,a", "a broken quote": "\"TYPE", "zip of nothing": archive(t, nil),
	} {
		if _, err := Read([]model.File{file(name, text)}); !errors.Is(err, ErrNotTodoist) {
			t.Errorf("%s: %v, want ErrNotTodoist", name, err)
		}
	}
	if _, err := Read(nil); !errors.Is(err, ErrNotTodoist) {
		t.Errorf("no file: %v", err)
	}
}

func TestSemicolonsAndUnknownColumns(t *testing.T) {
	s := read(t, file("A.csv", "TYPE;CONTENT;PRIORITY;DATE_TYPE;\ntask;a, b;1;x;"), file("B.csv", "type,content,indent,DATE_TYPE\ntask,c,1,y"))
	equal(t, "title", s.Tasks[0].Title, "a, b")
	equal(t, "unknown", s.UnknownColumns, []string{"DATE_TYPE"})
	equal(t, "names in lower case", s.Tasks[1].Title, "c")
}

func TestLimits(t *testing.T) {
	restore := func(b int64, f, r int) func() { return func() { maxBytes, maxFiles, maxRows = b, f, r } }(maxBytes, maxFiles, maxRows)
	defer restore()
	tooLarge := func(what string, files ...model.File) {
		t.Helper()
		if _, err := Read(files); !errors.Is(err, ErrTooLarge) {
			t.Errorf("%s: %v, want ErrTooLarge", what, err)
		}
	}
	big := sheet(item(strings.Repeat("a", 5000)))
	maxBytes = 4000
	tooLarge("a file", file("A.csv", big))
	tooLarge("what a ZIP unpacks to", file("a.zip", archive(t, map[string]string{"A.csv": big}, "A.csv")))
	restore()
	maxFiles = 1
	tooLarge("files", file("A.csv", big), file("B.csv", big))
	tooLarge("files in a ZIP", file("a.zip", archive(t, map[string]string{"A.csv": "", "B.csv": ""}, "A.csv", "B.csv")))
	restore()
	maxRows = 2
	tooLarge("rows", file("A.csv", sheet(item("a"), item("b"), item("c"))))
}

func TestFailingReader(t *testing.T) {
	boom := errors.New("boom")
	if _, err := Read([]model.File{{Reader: iotest.ErrReader(boom), Name: "A.csv"}}); !errors.Is(err, boom) {
		t.Errorf("got %v", err)
	}
}

func TestProjectName(t *testing.T) {
	for file, want := range map[string][2]string{
		"Work [6X7rM8997g3RQmvh].csv":     {"Work", "6X7rM8997g3RQmvh"},
		"Work [2203306141] (1).csv":       {"Work", "2203306141"},
		"🏠 Home [a] [2203306141].csv":     {"🏠 Home [a]", "2203306141"},
		"Plans [2027].csv":                {"Plans [2027]", ""},
		"Work (1).csv":                    {"Work (1)", ""},
		"Work [responsibilities].csv":     {"Work [responsibilities]", ""},
		"v1.5":                            {"v1.5", ""},
		"Todoist backup [notes here].CSV": {"Todoist backup [notes here]", ""},
	} {
		name, id := projectName(file)
		equal(t, file, [2]string{name, id}, want)
	}
}

func TestBackupTime(t *testing.T) {
	entry := func(y int) *zip.File {
		return &zip.File{FileHeader: zip.FileHeader{Modified: time.Date(y, 5, 1, 0, 0, 0, 0, time.UTC)}}
	}
	may := func(y int) time.Time { return time.Date(y, 5, 1, 0, 0, 0, 0, time.UTC) }
	cases := []struct {
		name    string
		entries []*zip.File
		want    time.Time
	}{
		{"Todoist_backup_2026-09-19_2210_UTC.zip", []*zip.File{entry(2025)}, time.Date(2026, 9, 19, 22, 10, 0, 0, time.UTC)},
		{"Todoist_backup_2026-99-19_2210_UTC.zip", []*zip.File{entry(2025), entry(2026), entry(1980)}, may(2026)},
		{"b.zip", []*zip.File{entry(1980)}, asOf},
	}
	for _, c := range cases {
		equal(t, c.name, backupTime(model.File{Name: c.name, Modified: asOf}, c.entries), c.want)
	}
}

func TestClip(t *testing.T) {
	equal(t, "short", clip("abc"), "abc")
	equal(t, "long", clip(strings.Repeat("я", 61)), strings.Repeat("я", 60)+"…")
}

// FuzzRead: no input panics, and every row read is one task or one skip.
func FuzzRead(f *testing.F) {
	raw, err := os.ReadFile(filepath.Join("testdata", "export.csv"))
	if err != nil {
		f.Fatal(err)
	}
	f.Add(string(raw))
	f.Add(sheet(item("a", "DATE", "every 3rd tuesday"), "task,x", note(`[[file {"a":1}]]`)))
	f.Add(archive(f, map[string]string{"A.csv": sheet(item("a"))}, "A.csv"))
	f.Fuzz(func(t *testing.T, text string) {
		s, err := Read([]model.File{file("A.csv", text)})
		if err != nil {
			return
		}
		if s.Rows != len(s.Tasks)+len(s.Skips) {
			t.Fatalf("%d rows, %d tasks and %d skips", s.Rows, len(s.Tasks), len(s.Skips))
		}
	})
}

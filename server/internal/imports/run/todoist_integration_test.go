//go:build integration

package run

import (
	"errors"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/imports/todoist"
)

// Todoist's files through the real engine (spec docs/specs/2026-12-20-todoist-import-design.md): no
// creation times and no ids, so a second import goes by the tasks' keys.

const todoistHeader = "TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE\n"

// project is a project's CSV of these rows, made on 20 December 2026.
func project(name string, rows ...string) model.File {
	return model.File{Reader: strings.NewReader(todoistHeader + strings.Join(rows, "\n")), Name: name + ".csv", Modified: time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)}
}

func (e *env) importProjects(files ...model.File) Run {
	e.t.Helper()
	run, err := e.r.ImportFiles(e.ctx, e.ws, e.user, model.SourceTodoistFile, files)
	if err != nil {
		e.t.Fatal(err)
	}
	return run
}

func TestTodoistImport(t *testing.T) {
	e := newEnv(t)
	e.exec("UPDATE user_settings SET timezone = 'Europe/Berlin', default_duration_min = 45 WHERE workspace_id = $1", e.ws)
	inbox := project("Inbox [6X7rM8997g3RQmvh]", "task,Call the bank @phone,,1,1,,,2027-01-05T09:00:00,en,")
	work := project("Work", "task,Report,,4,1,,,every friday,en,Europe/Berlin", "task,Numbers,,4,2,,,,,", "section,Later,,,,,,,,", "task,* Ideas,,4,1,,,,,", "note,One more,,,,,,,,")
	run := e.importProjects(inbox, work)
	if run.Source != model.SourceTodoistFile || run.Summary.Rows != 4 || run.Summary.Tasks.Open != 3 || run.Summary.Tasks.Notes != 1 || !run.Summary.Watermark.IsZero() {
		t.Fatalf("run %+v", run)
	}
	ts, ls := e.tasks(), e.lists()
	call := ts["Call the bank"]
	if call.ListID != pgu(e.inbox) || call.Priority != 3 || !call.StartAt.Time.Equal(time.Date(2027, 1, 5, 8, 0, 0, 0, time.UTC)) || call.EndAt.Time.Sub(call.StartAt.Time) != 45*time.Minute {
		t.Fatalf("a floating time is the user's: %+v", call)
	}
	if got := e.tagsOf(call.ID); len(got) != 1 || got[0] != "phone" {
		t.Fatalf("tags %v", got)
	}
	if r := ts["Report"]; r.Rrule != "FREQ=WEEKLY;BYDAY=FR" || r.ListID != ls["Work"].ID || ts["Numbers"].ParentTaskID != r.ID {
		t.Fatalf("Report: %+v", r)
	}
	if i := ts["Ideas"]; i.Status != "note" || i.ListID != ls["Later"].ID || ls["Later"].ParentID != ls["Work"].ID || i.DescriptionMd != "**Comments**\n\nOne more" {
		t.Fatalf("Ideas: %+v", i)
	}
	if !call.CreatedAt.Time.Equal(now) {
		t.Fatalf("created at %v: the file does not say, so at the import", call.CreatedAt.Time)
	}
}

func TestTodoistReimport(t *testing.T) {
	e := newEnv(t)
	first := func() []model.File {
		return []model.File{project("Work", "task,A,,4,1,,,,,", "task,B,,4,1,,,,,", "task,C,,4,1,,,,,")}
	}
	e.importProjects(first()...)
	if sum, err := e.r.PreviewFiles(e.ctx, e.ws, e.user, model.SourceTodoistFile, first()); !errors.Is(err, ErrNothingNew) || sum.AlreadyImported != 3 {
		t.Fatalf("the same file again: %+v, %v", sum, err)
	}

	// The person deletes B here and renames the list; in Todoist A moves on and gets a sub-task.
	e.exec("UPDATE list SET name = 'Job' WHERE id = $1", e.lists()["Work"].ID)
	e.exec("UPDATE task SET deleted_at = now(), trash_batch_id = gen_random_uuid() WHERE title = 'B'")
	before := e.tasks()
	newer := func() []model.File {
		return []model.File{project("Work [6X7rM8997g3RQmvh]", "task,A,changed,1,1,,,2027-02-01,en,", "task,A1,,4,2,,,,,", "task,B,,4,1,,,,,", "task,D,,4,1,,,,,")}
	}
	run := e.importProjects(newer()...)
	if run.Summary.AlreadyImported != 2 || run.Summary.Tasks.Open != 2 {
		t.Fatalf("summary %+v", run.Summary)
	}
	ts := e.tasks()
	if len(ts) != 5 || ts["A"].ID != before["A"].ID || ts["A"].DescriptionMd != "" || !ts["B"].DeletedAt.Valid {
		t.Fatalf("what was imported before is left alone: %+v", ts)
	}
	if ts["A1"].ParentTaskID != ts["A"].ID || ts["D"].ListID != e.lists()["Job"].ID || ts["D"].SortKey <= ts["C"].SortKey {
		t.Fatalf("A1 %+v, D %+v", ts["A1"], ts["D"])
	}
	if _, err := e.r.ImportFiles(e.ctx, e.ws, e.user, model.SourceTodoistFile, newer()); !errors.Is(err, ErrNothingNew) {
		t.Fatalf("the newer file again: %v", err)
	}

	// An undone run does not count: its tasks are new again.
	if _, err := e.r.Undo(e.ctx, e.ws, e.user, run.ID); err != nil {
		t.Fatal(err)
	}
	if sum, err := e.r.PreviewFiles(e.ctx, e.ws, e.user, model.SourceTodoistFile, newer()); err != nil || sum.Tasks.Open != 2 {
		t.Fatalf("after the undo: %+v, %v", sum, err)
	}
}

// TestSourcesApart: a TickTick import does not make Todoist's tasks old, nor the other way round.
func TestSourcesApart(t *testing.T) {
	e := newEnv(t)
	e.importProjects(project("Work", "task,A,,4,1,,,,,"))
	if _, err := e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, backup(line{list: "Work", title: "T", day: 1, id: "1"})); err != nil {
		t.Fatal(err)
	}
	run := e.importProjects(project("Work", "task,A,,4,1,,,,,", "task,B,,4,1,,,,,"))
	if run.Summary.Tasks.Open != 1 || run.Summary.AlreadyImported != 1 || len(e.lists()) != 2 {
		t.Fatalf("%+v", run.Summary)
	}
	var sources []string
	for _, r := range e.runs() {
		sources = append(sources, string(r.Source))
	}
	if len(sources) != 3 {
		t.Fatalf("runs %v", sources)
	}
}

func TestTodoistErrorsPassThrough(t *testing.T) {
	e := newEnv(t)
	bad := []model.File{{Reader: strings.NewReader("a,b\n1,2\n"), Name: "a.csv"}}
	if _, err := e.r.PreviewFiles(e.ctx, e.ws, e.user, model.SourceTodoistFile, bad); !errors.Is(err, todoist.ErrNotTodoist) {
		t.Fatalf("got %v", err)
	}
}

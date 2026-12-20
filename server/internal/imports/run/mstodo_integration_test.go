//go:build integration

package run

import (
	"errors"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/imports/model"
)

// A Microsoft To Do account through the real engine (spec docs/specs/2026-12-20-microsoft-todo-import-design.md): its tasks
// have ids, so a second import goes by them.

func account(lines ...string) []model.File {
	return []model.File{{Reader: strings.NewReader(strings.Join(lines, "\n"))}}
}

const (
	msInbox  = `{"list":{"id":"d","displayName":"Tasks","wellknownListName":"defaultList"}}`
	msHome   = `{"list":{"id":"h","displayName":"Home","wellknownListName":"none"}}`
	msMilk   = `{"id":"1","title":"Milk","status":"notStarted","importance":"high","createdDateTime":"2026-02-01T10:00:00Z","isReminderOn":true,"reminderDateTime":{"dateTime":"2026-03-09T15:00:00.0000000","timeZone":"UTC"},"dueDateTime":{"dateTime":"2026-03-09T23:00:00.0000000","timeZone":"UTC"},"recurrence":{"pattern":{"type":"weekly","interval":1,"daysOfWeek":["tuesday"],"firstDayOfWeek":"sunday"},"range":{"type":"noEnd"}},"checklistItems":[{"displayName":"Oat","isChecked":false}],"categories":["Blue category"]}`
	msDone   = `{"id":"2","title":"Bills","status":"completed","createdDateTime":"2026-02-01T10:00:00Z","lastModifiedDateTime":"2026-02-03T18:00:00Z","completedDateTime":{"dateTime":"2026-02-03T00:00:00.0000000","timeZone":"UTC"}}`
	msWindow = `{"id":"3","title":"Windows","status":"notStarted","createdDateTime":"2026-01-01T10:00:00Z"}`
)

func (e *env) importAccount(lines ...string) Run {
	e.t.Helper()
	run, err := e.r.ImportFiles(e.ctx, e.ws, e.user, model.SourceMicrosoftToDo, account(lines...))
	if err != nil {
		e.t.Fatal(err)
	}
	return run
}

func TestMicrosoftToDoImport(t *testing.T) {
	e := newEnv(t)
	e.exec("UPDATE user_settings SET timezone = 'Europe/Berlin' WHERE workspace_id = $1", e.ws)
	run := e.importAccount(msInbox, `{"tasks":[`+msMilk+`]}`, msHome, `{"tasks":[`+msDone+`]}`)
	if run.Source != model.SourceMicrosoftToDo || run.Summary.Rows != 2 || run.Summary.Tasks.Open != 1 || run.Summary.Tasks.Done != 1 || run.Summary.Tasks.ChecklistItems != 1 {
		t.Fatalf("run %+v", run)
	}
	ts, ls := e.tasks(), e.lists()
	milk := ts["Milk"]
	if milk.ListID != pgu(e.inbox) || milk.Priority != 3 || milk.Rrule != "FREQ=WEEKLY;BYDAY=TU" || milk.StartDate.Time.Format(time.DateOnly) != "2026-03-10" {
		t.Fatalf("Milk: %+v", milk)
	}
	if got := e.tagsOf(milk.ID); len(got) != 1 || got[0] != "Blue-category" {
		t.Errorf("tags %v", got)
	}
	if ts["Oat"].ParentTaskID != milk.ID {
		t.Errorf("Oat: %+v", ts["Oat"])
	}
	if bills := ts["Bills"]; bills.ListID != ls["Home"].ID || bills.Status != "done" || !bills.CompletedAt.Time.Equal(time.Date(2026, 2, 3, 18, 0, 0, 0, time.UTC)) {
		t.Errorf("Bills: %+v", bills)
	}

	// Again: nothing new. Then an old task Microsoft left out the first time, with one deleted here since.
	if sum, err := e.r.PreviewFiles(e.ctx, e.ws, e.user, model.SourceMicrosoftToDo, account(msInbox, `{"tasks":[`+msMilk+`]}`, msHome, `{"tasks":[`+msDone+`]}`)); !errors.Is(err, ErrNothingNew) || sum.AlreadyImported != 2 {
		t.Fatalf("again: %+v, %v", sum, err)
	}
	e.exec("UPDATE task SET deleted_at = now(), trash_batch_id = gen_random_uuid() WHERE title = 'Bills'")
	second := e.importAccount(msInbox, `{"tasks":[`+msMilk+`]}`, msHome, `{"tasks":[`+msDone+`,`+msWindow+`]}`)
	if second.Summary.AlreadyImported != 2 || second.Summary.Tasks.Open != 1 || e.tasks()["Windows"].ListID != ls["Home"].ID {
		t.Fatalf("second %+v", second.Summary)
	}
	for _, r := range []Run{second, run} {
		if _, err := e.r.Undo(e.ctx, e.ws, e.user, r.ID); err != nil {
			t.Fatal(err)
		}
	}
	if left := e.tasks(); len(left) != 0 {
		t.Errorf("left after the undos: %+v", left)
	}
}

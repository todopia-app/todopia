//go:build integration

package run

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"testing"
	"time"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/platform/db/dbtest"
)

// syntheticBackup is a TickTick backup of n tasks in memory: 25 lists in 3 folders, 30 tags, a
// subtask under every eighth row, a schedule with a reminder on every fifth, all-day ones, repeats,
// checklists and done rows.
func syntheticBackup(n int) []byte {
	var b bytes.Buffer
	b.WriteString("\xef\xbb\xbf\"Date: 2026-11-22+0000\"\n\"Version: 7.2\"\n\"Status: 0 Normal, 2 Completed, -1 Won't do\"\n")
	w := csv.NewWriter(&b)
	_ = w.Write([]string{"Folder Name", "List Name", "Title", "Kind", "Tags", "Content", "Is Check list", "Start Date", "Due Date", "Reminder", "Repeat",
		"Priority", "Status", "Created Time", "Completed Time", "Order", "Timezone", "Is All Day", "Is Floating", "Column Name", "Column Order", "View Mode", "taskId", "parentId", "projectKind"})
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	const layout = "2006-01-02T15:04:05-0700"
	for i := range n {
		var folder, tags, content, check, start, due, reminder, repeat, status, completed, parent string
		kind, allDay := "TEXT", "false"
		if l := i % 25; l < 15 {
			folder = fmt.Sprintf("Folder %d", l%3)
		}
		if i%3 == 0 {
			tags = fmt.Sprintf("tag%d,tag%d", i%30, (i+7)%30)
		}
		content = fmt.Sprintf("Notes of task %d", i)
		if i%11 == 0 {
			kind, check, content = "CHECKLIST", "true", "Steps\n▫ one\n▪ two\n▫ three"
		}
		created := base.Add(time.Duration(i) * time.Minute)
		if i%5 == 0 {
			s := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC).Add(time.Duration(i) * time.Minute)
			start, due, reminder = s.Format(layout), s.Add(time.Hour).Format(layout), "-PT15M"
		}
		if i%10 == 3 {
			s := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC).Add(time.Duration(i%300) * 24 * time.Hour)
			start, due, allDay, reminder = s.Format(layout), s.Format(layout), "true", "P0DT9H0M0S"
		}
		if i%50 == 0 {
			repeat = "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO"
		}
		status = "0"
		if i%9 == 4 {
			status, completed = "2", created.Add(time.Hour).Format(layout)
		}
		if i%8 == 7 {
			parent = fmt.Sprint(i)
		}
		_ = w.Write([]string{folder, fmt.Sprintf("List %d", i%25), fmt.Sprintf("Task %d", i), kind, tags, content, check, start, due, reminder, repeat,
			fmt.Sprint([]int{0, 1, 3, 5}[i%4]), status, created.Format(layout), completed, fmt.Sprint(i * 1024), "Europe/Berlin", allDay, "false", "", "", "", fmt.Sprint(i + 1), parent, "TASK"})
	}
	w.Flush()
	return b.Bytes()
}

// TestImportWork: what a backup's row costs to import and to undo (spec §5.4: 5 000 tasks in 10 s). The rows an undo reads
// grow faster than the backup (2.5 million for 1 000 rows, 8.3 million for 2 000), so only its statements are held.
func TestImportWork(t *testing.T) {
	t.Parallel()
	cost := func(rows int) (imported, undone dbtest.Work) {
		e := newEnv(t)
		file := syntheticBackup(rows)
		tasks := func() (n int) {
			if err := e.pool.QueryRow(e.ctx, "SELECT count(*) FROM task WHERE workspace_id = $1", e.ws).Scan(&n); err != nil {
				t.Fatal(err)
			}
			return n
		}
		var ran Run
		imported = dbtest.Measure(t, e.pool, func() {
			var err error
			if ran, err = e.r.Import(e.ctx, e.ws, e.user, model.SourceTickTickFile, bytes.NewReader(file)); err != nil {
				t.Fatal(err)
			}
		})
		if ran.Summary.Rows != rows || tasks() < rows || len(ran.Summary.Skips) != 0 {
			t.Fatalf("%d rows, %d tasks, %d skips", ran.Summary.Rows, tasks(), len(ran.Summary.Skips))
		}
		undone = dbtest.Measure(t, e.pool, func() {
			res, err := e.r.Undo(e.ctx, e.ws, e.user, ran.ID)
			if err != nil || res.Tasks != rows+ran.Summary.Tasks.ChecklistItems {
				t.Fatalf("undo %+v, %v", res, err)
			}
		})
		if n := tasks(); n != 0 {
			t.Fatalf("%d tasks left after the undo", n)
		}
		return imported, undone
	}
	i1, u1 := cost(1000)
	i2, u2 := cost(2000)
	t.Logf("1000 rows: import %+v, undo %+v; 2000 rows: import %+v, undo %+v", i1, u1, i2, u2)
	if perRow := float64(i2.Statements-i1.Statements) / 1000; perRow > 9.5 || i2.Rows-i1.Rows > 12500 {
		t.Errorf("a row's import takes %.1f statements, at most 9.5, and 1000 rows read %d, at most 12500", perRow, i2.Rows-i1.Rows)
	}
	if perRow := float64(u2.Statements-u1.Statements) / 1000; perRow > 1.5 {
		t.Errorf("a row's undo takes %.1f statements, at most 1.5", perRow)
	}
}

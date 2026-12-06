// Package queue keeps reminder_queue in line with the tasks: its Hook runs as
// sync's OnApply hook inside the apply transaction, under the workspace lock,
// and recomputes the next fire of every reminder of the tasks a push changed
// (and of every all-day task of a workspace whose settings changed) as a diff
// against the stored rows (spec M5c §5.5, ADR 0018). The queue is a pure
// function of the task, the owner's zone and now (series.Desired).
package queue

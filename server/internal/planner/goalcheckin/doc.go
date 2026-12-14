// Package goalcheckin holds a goal's logged value, the check-in, and its validation rules (goals spec 2026-12-13
// §4.2): a number on a date, typed by hand. A check-in is a child of its goal: trashed and restored only with it, and
// a single delete is a hard PURGE (as a task_tag link, ADR 0007).
package goalcheckin

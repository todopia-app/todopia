// Package reminder is the shape of a task's reminders (M5c, ADR 0018): a
// timed reminder is minutes before the start, an all-day one a day offset and
// a minute of that day. It holds the bounds, the canonical order, the code
// that keys the reminder queue and the filter by schedule kind. It is pure and
// must not import planner/task (task imports it).
package reminder

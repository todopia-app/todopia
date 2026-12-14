// Package repeat is the server's port of the web's model/repeat occurrence edits (ADR 0017, ADR
// 0068; Won't do, ADR 0035): close (done or won't do), skip and detach an occurrence of a repeating
// task, end the series before one, and set or clear its rule; with the two builders they rest on,
// the schedule write (schedule.ts setSchedule) and the subtree close (subtasks.ts closeTree). Each
// builder returns the mutations the web would send, as Edits (a task CREATE or UPDATE with its mask
// paths, or a task_tag CREATE), so a server-side writer (the AI assistants' tools) changes a task
// exactly as the app does. Store reads go through Repo (the web's childrenOf, the last key of
// tasksIn or childrenOf, and liveTagsOf); ids and days are passed in. Both sides are bound by the
// shared corpus proto/testdata/repeat/cases.json. It is pure: it imports planner, planner/task,
// planner/recurrence, planner/series, planner/reminder and planner/tasktag.
//
// The assistants' undo depends on the shape of a copy (copyOf): it recognises an occurrence's copy,
// to undo it with its series as one unit, as the task created with the series' list, parent and
// title right before the series' own edit (assistants/actions' Inverse; ADR 0070). A builder that
// writes copies otherwise changes that pairing too (TestInverseCompletedOccurrenceIsOneUnit).
package repeat

// Package series is a repeating task's occurrences on the server (M5c spec
// §4.2, ADR 0018), the twin of the web's model/repeat Series: the current
// occurrence is the task's own schedule, later ones (due mode) are the rule's
// dates after it minus exdates up to COUNT / UNTIL, each starting at the
// current occurrence's wall start minute in its zone (AtWall, Temporal's
// "compatible") and lasting its duration. Completion mode has the current
// occurrence only. Both sides are bound by proto/testdata/recurrence's
// expand.json and occurrences.json. It is pure and imports planner/task and
// planner/recurrence (planner/reminder only for the fires).
package series

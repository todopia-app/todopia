# ADR 0068 — Repeating subtasks: a subtask repeats exactly as a task does

- **Status:** proposed 2026-12-11 (the owner: "у subtasks нету repeat, должен быть абсолютно тот же функционал" —
  subtasks have no repeat, they must have exactly the same functionality; the agent's decisions below await the
  owner's review). Supersedes decision A6 of the [M5b repeat spec](../specs/2026-11-17-m5b-repeat-design.md) and the
  "none on a subtask" half of [ADR 0017](0017-repeating-tasks-and-occurrences.md) decision 3; amends ADR 0017
  decision 5 (where a copy goes).
- **Context:** [ADR 0017](0017-repeating-tasks-and-occurrences.md) (the series, its occurrences, copies, the advance
  reopening the series' closed subtasks), [ADR 0018](0018-reminders-server-expansion-and-push.md) (the server
  expands series for reminders), [ADR 0037](0037-imports.md) (the TickTick import), the M2c subtask rules (completing
  a task completes its open subtasks); root `AGENTS.md` invariants 3, 7, 9.

## Context

M5b made repeat a top-level feature (A6): the server refused a rule on a task with a parent, the table's
`task_repeat_invariants` backed it, the client offered no Repeat for a subtask and refused nesting a repeating task
(`canNest`). The reason given was that a repeating subtask's copies would land under a parent whose own completion
resets its subtasks. The owner wants subtasks to repeat like any task. Nothing in the series model needs a top-level
task: a series is a task's rule, schedule and exdates, and every repeat step is ordinary mutations of the series and
its copies.

## Decision

1. **A subtask repeats as a top-level task does.** Every rule of ADR 0017 applies unchanged to a subtask: the rule
   subset, the modes, occurrences on the calendar, complete / skip / detach / the three delete scopes, the palette
   presets, the date panel's Repeat section, reminders on every occurrence.
   - Server: `planner/task.validateRepeat` no longer refuses a rule on a task with a parent; migration
     `00044_task_repeat_subtasks.sql` drops `AND parent_task_id IS NULL` from `task_repeat_invariants` (still "no rule
     without a schedule, no exdates without a rule"; its Down stops the repeat of every subtask first);
     `planner/series.Of` reads a subtask's series, so the reminder queue fires on its occurrences; the TickTick import
     keeps a subtask's rule. A rule meeting a parent in a merge (one device nests a task, another sets its rule) is
     no longer the one tolerated `INVALID`: both are accepted.
   - Web: `model/repeat` `seriesOf` and `setRepeat`, `task.setRepeat`, `RepeatSection`, `calendarSeries` take a
     subtask; `model/task.canNest` nests a repeating task as any task (its `copy` flag, which only let a repeating
     task's copy past the A6 check, is gone).
2. **A copy of a repeating subtask's occurrence is its sibling.** The done copy (A16) and the detached copy (A14) keep
   ADR 0017's fields (no subtasks, no rule, no link) and take the series' parent: `parent_task_id` = the series'
   parent, the sort key after the parent's last subtask. A top-level series' copy stays top-level at the end of its
   list. The parent's subtask list thus keeps the record of the occurrences done, as a list does for a top-level
   series.
3. **The parent completing completes a repeating subtask as a plain one.** M2c's `closeTree` closes every open
   subtask with its parent; a repeating subtask is open, so it closes too: its status becomes done (or won't do), its
   rule and schedule stay, no copy is made, and its series ends (`seriesOf` is undefined for a closed task, ADR 0035).
   Reopening it ("Mark as not done") resumes the series at its current occurrence, as for any closed series. Why: a
   parent marked done means the whole is done; advancing the subtask instead would leave an open subtask under a done
   parent, which M2c never does.
4. **A repeating parent's advance leaves a repeating subtask its own rule.** The advance (complete, skip or detach
   of the parent's current occurrence) reopens the parent's closed subtasks (A16); an open repeating subtask is not
   closed, so it keeps its rule, schedule and exdates — its dates do not move with the parent (A36). A closed one (its
   series ended, decision 3) is reopened like any closed subtask and resumes its series.

- **Why:** the owner's "exactly the same"; the series model was never tied to the top level, so lifting A6 is
  removals plus one placement rule (the copy's parent); a sibling copy keeps a repeating subtask's history next to it.
- **Rejected:**
  - copies of a subtask's occurrences at the top level of the list (the record leaves the parent the user put the
    subtask under);
  - completing the parent advancing its repeating subtasks instead of closing them (an open subtask under a done
    parent; the parent's completion would not mean "done");
  - a protocol `MinVersion` bump (decision 6 of ADR 0017's precedent for a new rule part): an older client misreads a
    repeating subtask only as a plain task (below), which loses nothing; a bump would stop every Android and iOS
    install from syncing until it updates.

## Consequences

- **A client that does not know this ADR treats a repeating subtask as a plain task** (ADR 0017: `seriesOf` is
  undefined): one card, no virtual occurrences, no repeat mark; `x` completes the whole task (its series ends, the
  rule kept, so reopening it on a current client resumes it); `⌫` trashes it without the scope question; it cannot
  be given a rule there, and its own `canNest` refuses moving it under another parent. Android and iOS builds from
  before 2026-12-11 are such clients (their `Series.of`, `setRepeat`, `canNest` and Repeat section carried the A6
  checks); neither crashes on such a row. Both clients port this ADR from then on, test for test with the web.
- **Known cost: a repeating parent's advance also reopens the closed copies of its repeating subtasks' occurrences**
  (decision 4): they are closed subtasks of the parent, and no field tells a copy from a checklist item (ADR 0017
  rejected a `repeat_of` link). A daily subtask under a weekly parent: the parent's weekly completion reopens that
  week's done copies as to-dos on their past dates. One undo takes it back. The fix, if it matters, is a link from a
  copy to its series (a proto field, additive) or the advance skipping closed subtasks that carry a series' title and
  no rule; neither is built.
- A backlog subtask of a backlog parent cannot be dated alone (M5a C4), and a rule dates an undated task (A8), so it
  takes no rule either: `task.setRepeat` is unavailable for it and the date panel, whose picks C4 disables, draws no
  Repeat section; its parent leaves the backlog first.
- Duplicating a parent copies its repeating subtasks without their rules (duplicate tasks D16: a copy never repeats),
  as for a top-level series.
- The parent's subtask list grows by one done copy per completed occurrence; the editor's "hide completed subtasks"
  and the sidebar's completed toggle keep it short.

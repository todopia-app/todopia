# ADR 0017 — Repeating tasks: the series, its occurrences, and what an edit of one changes

- **Status:** proposed 2026-11-17 (M5b, written under the owner's standing authorization; the agent's decisions
  await the owner's review). Amends §2.1, §2.3, §5.1, §5.2, §6.8, §7.1, §9.4 and §10.4 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) and [ADR 0015](0015-selection-and-key-bindings.md)
  (the selection and the UI ports).
- **Context:** [M5b spec](../specs/2026-11-17-m5b-repeat-design.md) §3–§7;
  [M5 brainstorm decisions](../specs/2026-11-16-m5-remaining-features-decisions.md) §5 (the owner: TickTick's
  repeat, every occurrence on the calendar with a repeat icon, the three delete scopes);
  [ADR 0004](0004-command-results.md) (runner-computed inverses), [ADR 0008](0008-undo-coalescing.md)
  (coalescing), [ADR 0012](0012-calendar-gestures.md) (one gesture = one store change),
  [ADR 0015](0015-selection-and-key-bindings.md) (the selection), [ADR 0016](0016-trash-in-the-store-and-batch-purge.md)
  (trash batches); root `AGENTS.md` invariants 2–7, 9, 10, 12.

## Context

The foundation gives repeating tasks three fields (`rrule`, `repeat_mode`, `exdates`), says the client expands
future occurrences for display, that completing an occurrence creates a completed copy and advances the
original, and that editing one occurrence detaches it. It leaves open what an occurrence *is* to the rest of
the client, and five facts of the code make that a foundation question:

1. **Every calendar item, the selection, the editor and every task command name a task by its id**
   (`GridItem.id`, `Selection.id`, `openEditor({id})`, `{id}` arguments). A weekly series shows the same id
   on seven days of a month view; `mergeHeader` would even collapse its all-day bars into one.
2. **A gesture writes one `task.setSchedule` of the task under the pointer** (ADR 0012). For an occurrence
   that is not the task's own schedule, "the task under the pointer" is the series, whose start is a
   different date.
3. **The task's schedule is the only start the series has.** If the task holds the current occurrence (the
   foundation's "the original advances"), an RFC 5545 `COUNT` counted from the first start, or a rule part
   left implicit (a weekly rule taking its weekday from the start), changes meaning each time the series
   advances or the user moves it.
4. **RFC 5545 is large** and the `rrule` packages are 15–20 KB gz with a time-zone model of their own, while
   the shell has 1 KB of headroom; the server (M5c) must expand exactly the same occurrences.
5. **Field edits and schedule edits differ:** the editor shows one task; a "this occurrence or all?" question
   per field edit would be heavy, but a dragged occurrence that moves the whole series would surprise.

## Decision

1. **The series is the task; its schedule is the current occurrence.** Future occurrences are computed,
   never stored. The task's start is the rule's anchor (its phase for intervals). Completing or skipping the
   current occurrence moves the task's schedule to the next one (`due` mode: the next rule date after the
   current one; `completion` mode: the completion day plus the interval) and drops `exdates` on or before it.
2. **A small RRULE subset with one canonical string**, validated by the server
   (`planner/recurrence`, `INVALID` otherwise) and expanded by the client's own expander (`model/recurrence`,
   `model/repeat`, integer civil arithmetic in `core/time`; no `rrule` package):
   `FREQ` daily / weekly / monthly / yearly; `INTERVAL` 1–99; weekly `BYDAY` (weekdays); monthly `BYMONTHDAY`
   (1–31, −1) or one ordinal `BYDAY` (1–4, −1); yearly `BYMONTH` + `BYMONTHDAY`; `WKST` only where it changes
   dates (never `MO`, the default); `COUNT` (1–999) or `UNTIL` (a date). The client writes every BY part of a
   due-mode rule, so moving its start never changes its days; a rule without BY parts (completion mode's only
   kind, and any rule another client writes) takes them from the anchor, as RFC 5545 takes them from `DTSTART`. **`COUNT` is relative to the current occurrence** (it plus `COUNT − 1` rule dates after it; the
   advance decrements it by the rule dates it passes, exdated ones included). **`UNTIL` is a date on the
   series' wall clock**, inclusive. **`exdates` are occurrence dates on the series' wall clock**, sorted,
   unique, replaced as a whole (field-level LWW). The series' wall clock is the floating date for an all-day
   series and `tz` for a timed one (invariant 10): a timed occurrence starts at the anchor's wall time in `tz`
   on its date (DST `compatible`) and lasts the anchor's duration. Completion mode takes only `FREQ` +
   `INTERVAL` (+ `COUNT` / `UNTIL`) and shows no future occurrences. A shared corpus
   (`proto/testdata/recurrence/`) binds the parser on both sides and the expansion for M5c.
3. **No repeat without a schedule, and none on a subtask.** `planner/task.Normalize` clears the repeat of a
   task a merge leaves unscheduled (as it turns a dated backlog task `todo`); a rule on a task with a parent is
   rejected after the merge (a structural rule, invariant 7). The client writes the cleared fields explicitly
   wherever it clears a date (the date panel, the backlog), so `⌘Z` restores the repeat. *(The subtask half is
   superseded by [ADR 0068](0068-repeating-subtasks.md): a subtask repeats as a task does, and its occurrences'
   copies are its siblings under the same parent.)*
4. **An occurrence is `{id, occurrence}`**: the series' task id and the occurrence's date (`YYYY-MM-DD`, the
   series' wall clock). It is not an entity, has no id of its own and is never a mutation target: every
   mutation still names the series or a copy. Calendar items are keyed by the task id for a real task and by
   `<id>/<date>` for a virtual occurrence, and carry `task` (the id) and `occ` (the date; also on the current
   occurrence of a `due`-mode series); `Selection` and the editor port (`openEditor`, `editor()`) carry
   `occurrence?`; the task commands that can act on one occurrence (`task.toggleDone`, `task.delete`,
   `task.setSchedule`, `task.shift`, `task.schedulePreset`, `task.open`, and the new `task.skipOccurrence`,
   `task.detachOccurrence`) take `occurrence?`, and a stale one (no longer an occurrence) makes them
   unavailable. Two UI ports join ADR 0015's: `select({id, occurrence?})` (a command that consumed the selected
   occurrence moves the selection to its replacement) and `ask({title, body, choices})` (a question with more
   than two answers).
5. **A calendar card is an occurrence; a sidebar row and the editor are the series.** With an occurrence a
   command acts on that occurrence; without one it acts on the series (completing, skipping or deleting relative
   to the current occurrence; a schedule change moves the series' start, the rule kept).
   - **A schedule change of an occurrence detaches it** (a gesture, a keyboard move, a date preset): one step
     creates a todo copy at the new schedule and adds the occurrence's date to `exdates` (a virtual occurrence)
     or advances the series (the current one); at the last occurrence the task itself takes the change and drops
     its rule. `task.detachOccurrence` ("Edit this occurrence separately") detaches without moving and opens the
     copy. **Field edits (title, description, priority, tags, list) are series edits**, wherever the editor was
     opened from.
   - **A copy** (completed or detached) is a new top-level task with the series' list, title, description,
     priority and live tags and the occurrence's schedule; no subtasks, no rule, no link back to the series. On
     completion the series' done subtasks reopen as it advances (they are the occurrence's checklist). At the
     last occurrence completing is ordinary completion.
6. **Deleting a repeating task asks** "Only this recurrence" (skip: an exdate, or advance the current one; the
   last one is trashed), "All future recurrences" (a virtual occurrence: the rule ends the day before it; the
   current one: the task is trashed) or "All unfinished recurrences" (the task is trashed; copies stay). Each is
   one undoable step.
7. **Protocol version 2 is required** (`MinVersion` 2): a client that knows no repeat would complete a series
   by marking it done.

- **Why:** occurrences stay a pure function of synced fields, so every device and the server agree, and no row
  is written for an occurrence nobody touched; the relative `COUNT` and the client's explicit BY parts make "the task holds
  the current occurrence" safe; the subset is what the presets and TickTick's custom rules need, small enough
  to expand in the shell; `{id, occurrence}` adds one optional field where an occurrence matters and changes
  nothing for the rest (the sidebar, the store, undo); "card = occurrence, row / editor = series" is one rule
  for gestures, keys and menus.
- **Rejected:**
  - materializing future occurrences as rows (sync churn, edits fan out, a horizon to maintain);
  - a synthetic id per occurrence (it would leak into commands, the store, undo and the server);
  - an absolute `COUNT` with a separate stored original start (a fourth field, and the advance would still need
    to count);
  - the `rrule` npm package in the shell (size; RFC features the server refuses);
  - asking "this / all future / all" after every drag of a repeating card (a dialog per gesture), or detaching
    on every field edit (a copy per editing session);
  - copying the subtree with each completion (rows grow with every occurrence);
  - a `repeat_of` link from copies to their series (a weak reference needing its own trash, purge and sync
    rules for one use).

## Consequences

- The calendar's items, layouts and reading order key by item, not by task; `features/calendar` reads
  `item.task` where it needs the task. The editor host anchors at the clicked occurrence
  (`[data-task-id][data-occurrence]`).
- `model/repeat` builds every repeat step (complete, skip, detach, end, set) as ordinary mutations of the series
  and its copies; the runner inverts them as usual (CREATE ↔ PURGE, UPDATE ↔ UPDATE). A completion is one undo
  step even though it creates a row, links and up to many subtask reopens.
- Two offline devices completing the same occurrence create two done copies (the series converges by LWW).
- The one tolerated INVALID (a rule meeting a parent set on another device) can refuse an offline `setRepeat`,
  advance or "All future" while the step's done copy is accepted (spec §7.3).
  Two devices detaching different occurrences at once can lose one exdate (LWW on the list): that occurrence
  then shows beside its copy until skipped.
- M5c's reminder queue expands on the server with the same semantics, checked by the shared corpus: `rrule-go`
  with the mapping of the M5b spec §7.4, or a Go port of the expander. *(Settled by
  [ADR 0018](0018-reminders-server-expansion-and-push.md): a Go port (`planner/recurrence`, `planner/series`),
  bound by `expand.json` and the new `occurrences.json`; no `rrule-go`.)*
- Moving a repeating task into the backlog drops its rule with its schedule (undoable).
- A timed series advanced onto a spring-forward gap keeps the shifted wall time for later occurrences (only the
  current occurrence is stored; spec §4.2).
- A tab left open across the upgrade gets `UpgradeRequired` and stops syncing until it reloads.
- Only the WebSocket `Hello` carries the protocol version; the HTTP fallback (`/sync/push`, pull, bootstrap) is
  not gated. A pre-M5b tab that never reaches the WebSocket keeps pushing and could complete a series as a plain
  task. No such client exists (nothing is deployed); gate the HTTP endpoints by a version header before the first
  production deploy (HANDOFF follow-up).
- A client that cannot read a task's rule treats the task as a plain one: `seriesOf` is undefined, so `x`
  completes the whole task and `⌫` trashes it without the scope question. Extending the RRULE subset (a new part,
  frequency or value) therefore needs a protocol `MinVersion` bump, so that older clients stop syncing instead of
  misreading the new rules. Likewise a timed series in a zone the runtime does not know reads as a plain task,
  consistently with how it is drawn (one card, no occurrences, no repeat mark).
- The repeat fields travel together where LWW could split them: a rule written without the other two (an advance
  that decrements COUNT, an "All future" end) also masks `repeat_mode` with the series' own mode, so a merge never
  pairs a rule with the other mode's (a completion series with BY parts is INVALID); an exdates-only UPDATE (a
  skip) merged after another device stopped the repeat is dropped by the server's `Normalize` (no rule ⇒ no
  exdates) instead of refused.

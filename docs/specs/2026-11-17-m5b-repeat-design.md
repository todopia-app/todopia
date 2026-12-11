# M5b — Repeat Design

- **Status:** written by the agent on 2026-11-17 under the owner's standing authorization ("from here on
  decide yourself, do not ask"); **every [agent] decision awaits the owner's review** (§3.2 lists each with
  its reason and its cost if wrong). **Built** 2026-11-17: [plan + as-built deviations](../plans/2026-11-17-m5b-repeat.md#as-built-deviations)
  (the controller's rulings C1–C9 amend this spec where marked **[agent, as built]**).
- **Parents:** [foundation design](2026-11-11-foundation-design.md) §2.1 (recurring tasks on the calendar),
  §2.3 (Repeat: Daily / Weekly (weekday) / Monthly (day) / Yearly / Every weekday / Custom, mode By due date /
  By completion), §5.1 (task `rrule`, `repeat_mode`, `exdates`), §5.2 (Recurrence), §6 (sync), §8.3, §9
  (calendar engine, virtualization), §10.4 (reminders expand recurrence on the server — M5c), §12.1 (budgets).
  **Primary input:** the [M5 brainstorm decisions](2026-11-16-m5-remaining-features-decisions.md) §1 (the
  split; M5c needs the server to expand recurrence) and **§5** (repeat). Builds on
  [M2c](2026-11-14-m2c-task-details-design.md) (the editor, subtasks, tags), [M3a](2026-11-14-m3a-calendar-grid-design.md)
  (calendar items, the date panel, `core/time`), [M3b](2026-11-15-m3b-calendar-gestures-design.md) (gestures,
  ADR 0012), [M4c](2026-11-16-m4c-selection-design.md) (the selection, key bindings, ADR 0015) and
  [M5a](2026-11-16-m5a-backlog-trash-design.md) (backlog rules A9 / A14 / C4, ADR 0016). Adds
  [ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md) (§10).
- **Milestone split (owner, brainstorm §1):** M5a backlog & trash → **M5b repeat** (this) → M5c reminders →
  M5d attachments.
- **Development is local-only.**

Legend: **[owner]** decided by the owner (binding); **[foundation]** fixed by the foundation spec; **[agent]**
decided by the agent (reason and cost in §3.2); **[finding]** a fact checked in the code on `m5b/repeat`
(`195c6d8`, = `main` with M5a merged).

---

## 1. Intent

Tasks that come back. A task gets a repeat rule from the date panel (a quick preset list, or a custom rule
with an end and a mode) or from `⌘K`; every occurrence shows on the calendar, the upcoming ones faded with a
repeat icon; checking an occurrence completes it (a completed copy stays where it was done, the series moves
on); dragging one occurrence moves only that one; deleting asks how much to delete. The server stores and
validates the rule so that M5c can fire reminders for occurrences.

**Goals**

- **TickTick's repeat, a little more convenient** [owner: brainstorm §5]: the foundation's presets (Daily,
  Weekly on the start's weekday, Monthly on its day, Yearly, Every weekday) plus Monthly on the n-th weekday
  and on the last day, Custom (every N days / weeks / months / years, weekday picker, monthly by day or by
  weekday), **Ends** (never / on a date / after N times), **mode** (by due date / by completion), and a
  **preview of the next three dates** (A24); the presets also from `⌘K` (A23).
- **Every occurrence shows on the calendar; future ones with a repeat icon** [owner: brainstorm §5], faded
  [foundation §2.1] (A11).
- **Completing an occurrence** creates a completed copy and advances the series [foundation §5.2], one undo
  step (invariant 4) (A16).
- **Editing one occurrence detaches it** and adds its date to `exdates` [foundation §5.2]; on the calendar a
  card is one occurrence (A13, A14).
- **Deleting asks** "Only this recurrence" / "All future recurrences" / "All unfinished recurrences"
  [owner: brainstorm §5] (A18).
- **The server validates the rule** (an exact RFC 5545 subset, canonical form) and stores what M5c needs
  (A1, A30).
- Interaction → paint ≤ 16 ms p95 for `x` on a series and for a calendar with repeating series (foundation
  §12.1); the shell stays under 150 KB gz with a target of **≤ 149.5 KB** after M5b, hard stop **149.8 KB**
  (§12).

**Non-goals (later; seams noted)**

- **Repeating subtasks** (A6): only top-level tasks repeat. *(Note 2026-12-11: superseded by
  [ADR 0068](../adr/0068-repeating-subtasks.md), a subtask repeats as a task does.)*
- **Reminders** of occurrences (M5c), **attachments** of copies (M5d: a copy carries none).
- A link from a copy back to its series (A31), a per-series history view, "skip all overdue occurrences".
- Rules outside the subset (A1): hourly / minutely, several months or month days, `BYSETPOS`, `BYYEARDAY`,
  `BYWEEKNO`, RDATE, natural-language entry.
- A "this and all following" split of a series (a new series from an occurrence on) — "All future
  recurrences" ends the series there instead (A18).
- Repeat marks in search results and palette rows (A33).

**Anti-goals** (a failure even if it works)

- An occurrence that shows twice (a virtual one beside its detached or completed copy), or a completed
  occurrence whose series did not move.
- Two devices that show a series' occurrences on different days (the expansion must be a pure function of
  the synced fields: rule, schedule, `tz`, `exdates`, mode).
- A `⌘Z` after completing, skipping, detaching or deleting an occurrence that leaves anything behind.
- A calendar that slows down because a few tasks repeat (the expansion is per rendered day, never a scan of
  the store per frame).
- A shell over 150 KB gz, or M5b eating the room M5c–M5d need.

## 2. Findings [finding]

- **F1 — Nothing of repeat exists.** No proto fields, no columns (`server/migrations/00004_list_task.sql`),
  no planner rule, no client code. The task CHECK constraint `task_schedule_invariants` already guards the
  schedule fields; `planner/task.Normalize` turns a dated backlog task `todo`.
- **F2 — The calendar's items are keyed by task id.** `model/calendar` `GridItem` / `HeaderItem` carry `id`
  (the task id); `layoutDay` and `layoutHeader` map by it; `mergeHeader` dedupes by it (a weekly all-day
  series would collapse into one bar); `Card` / `HeaderLanes` put it on `data-task-id`, run `task.open` /
  `task.toggleDone` with it, compare it with `selectedId`, `sourceId`, `liftedId`; `readingOrder` and the
  roving tab stop are lists of it; `gestures.svelte.ts` `pressAt` reads `data-task-id`; `propose(press, task,
  point, c)` starts from the task's own schedule.
- **F3 — One day's items read three UTC day buckets** (`engine.tasksInDays(d − 1, d + 1)`) and are memoized
  per epoch day in `features/calendar/calendar-state.svelte.ts` (`CalendarDay`, `keepUnchanged`), so a task
  change re-derives three days. A series' occurrences are in no day bucket but its own schedule's.
- **F4 — The store's indexes** (`sync/store.svelte.ts` `taskStore`: `list`, `parent`, `day`, `batch`) are
  per-key buckets with their own version signal; adding an index is one indexer.
- **F5 — Selection and editor know a task id only:** `Selection {id, surface, key?}` (ADR 0015),
  `openEditor({id, mode, focus?})` / `editor(): {id, mode}`; task commands' subject is `{id}`
  (`defs/task.ts` `subject`, `forSubject`, `onSubject`). There is no port to set the selection (it follows
  focus and presses). The editor host anchors the compact popover at `[data-task-id="<id>"]`.
- **F6 — `confirm` has two buttons** (`app/ConfirmHost.svelte`, `ConfirmOptions`); there is no three-way
  question.
- **F7 — `core/time` has integer civil arithmetic** (`daysFromCivil` / `civilFromDays`, private) beside the
  Temporal helpers; `epochDayOfIso`, `dateOfEpochDay`, `atWallTime` (DST `compatible`), `wallClock` are
  public. The schedule transitions write the device zone as `tz`.
- **F8 — Copies need the tags:** `model/task-tag` `addTag(taskId, tagId)` builds a link CREATE with the
  UUIDv5 id; `engine.tagsOf(taskId)` lists a task's links (trashed tags included; callers filter).
- **F9 — Shell 148,994 B gz** (measured on `m5b/repeat`; the editor chunk 144.41 of 145 KB, palette 5.89 of
  8). By the sourcemaps of this build (generated bytes weighted by the chunk's gzip ratio, an estimate):
  `TaskEditor` ≈ 1.69 KB, `TagField` ≈ 1.04, `MonthGrid` ≈ 0.98 (also used by the lazy palette's
  `DatePicker`), `SchedulePanel` ≈ 0.87, `TimeField` ≈ 0.85 (only `SchedulePanel`), `ListPicker` ≈ 0.58,
  `SubtaskList` ≈ 0.55, `CodeStep` ≈ 0.45 (only the lazy settings / auth screens, in the shell through the
  `widgets` barrel); `model/schedule.ts` ≈ 1.46 for scale. `TaskEditor` is imported only by
  `app/TaskEditorHost`; `TagField`, `SubtaskList`, `SchedulePanel` only by `TaskEditor`; `ListPicker` only by
  `app/ListPickerHost`.
- **F10 — The protocol version** is 1 on both sides (`sync/protocol.Version`, `MinVersion`; web
  `transport.ts` `PROTOCOL_VERSION`); a client below `MinVersion` gets `UpgradeRequired` and stops syncing.
- **F11 — Inverses are generic** (`commands/invert.ts`, from the pre-image over the schema's field names),
  but `TASK_CREATE_FIELDS` lists the client-settable fields of a CREATE explicitly.
- **F12 — Undo coalescing** (ADR 0008) merges a step into the top entry only when it UPDATEs fields that the
  entry's first inverse restores.

## 3. Approaches and decisions

### 3.1 Approaches (decided)

| Question | Decision | Rejected |
|---|---|---|
| What a series is [foundation §5.2] | **The task is the series; its schedule is the current occurrence** (the rule's start); future occurrences are computed, never stored | Materialized future rows (a task per occurrence: thousands of rows, sync churn, edits fan out) |
| Expansion on the client [foundation §5.2, §7.1] | **A small own expander in `model/recurrence.ts`** over `core/time`'s integer civil arithmetic, for the exact subset the server accepts (A1); the calendar's expansion is in the shell | The `rrule` npm package (≈ 15–20 KB gz, rules we do not accept, a timezone model of its own); a lazy expander (the calendar renders occurrences at start) |
| Occurrence identity (ADR 0017) | **`{id, occurrence}`**: the series' task id plus the occurrence's date (`YYYY-MM-DD`) on the series' wall clock; calendar items keyed `id` (a real task) or `id/date` (a virtual occurrence); the selection, the editor and the task commands carry the occurrence | A virtual task id per occurrence (fake ids leak into commands, the store and undo); identity by index (shifts when the series advances) |
| What an edit of an occurrence changes (A13–A15) | **A calendar card is one occurrence; a sidebar row and the editor are the series.** A gesture, a keyboard move or a date preset on an occurrence detaches it (a standalone copy + an exdate, or the series advancing for the current one); field edits in the editor change the series; an explicit "Edit this occurrence separately" detaches without moving | A "this / all future / all" question after every drag (a dialog per gesture); detaching on every field edit (a copy per keystroke session) |
| Completion copy (A16) | **A done copy of the task alone** (title, description, priority, list, tags, the occurrence's schedule); the series advances and its done subtasks reopen | Copying the subtree (a daily task with five subtasks = 2 000 rows a year); completing the series and creating the next one (the series' id, links and history would move every day) |
| The three delete scopes [owner] (A18) | **This** = skip (exdate, or advance the current); **All future** = end the series before this date (UNTIL), or trash it at the current one; **All unfinished** = trash the series (copies stay) | A series link on copies to trash detached ones too (A31: a weak reference with its own sync and trash rules) |
| Where the repeat picker lives (A24, A25) | **Inside the date panel, and the whole task editor moves into a lazy `task-editor` chunk** (with the date panel, the tag field, the subtask list, the month grid and the time field) | A separate repeat chunk under a shell date panel (the date panel alone is ≈ 2.7 KB of shell the repeat UI would sit beside; too little room for M5b's shell code, F9) |
| Calendar derivation (A29) | **Per day two derived lists:** the day's own tasks (as today) and the virtual occurrences of the repeating series (a new `repeat` index); a series change re-derives every rendered day's occurrence list only | One derived per day over both (a series change would re-derive every rendered day's whole item list, ~0.5 ms × 21) |
| Server expansion for M5c (A30) | **M5b validates and stores; a shared expansion corpus binds the semantics**; M5c expands (rrule-go or a Go port of the expander, its choice) and must pass the corpus | Expanding on the server in M5b (no consumer yet) |

### 3.2 Agent decisions [agent]

Each is referenced from the section that uses it.

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| A1 | **The RRULE subset** (server-validated, canonical form, §4.1): `FREQ` daily / weekly / monthly / yearly; `INTERVAL` 1–99; weekly `BYDAY` = a set of weekdays; monthly either `BYMONTHDAY` (1–31 or −1) or `BYDAY` with one ordinal weekday (1–4 or −1, e.g. `3MO`, `-1FR`); yearly `BYMONTH` + `BYMONTHDAY` (one each); `WKST` only for weekly with `INTERVAL` > 1 and two or more days; at most one of `COUNT` (1–999) and `UNTIL` (a date `YYYYMMDD`); no other part. The client always writes every BY part explicitly, so a moved start never changes the rule's meaning | Covers the foundation's presets, TickTick's custom rules and "last day / last Friday"; maps one-to-one onto RFC 5545 and `rrule-go`'s `ROption`; canonical strings let both sides compare rules as strings | A rule a user wants (e.g. "1st and 15th") needs a later subset extension (additive: the parser grows) |
| A2 | **`COUNT` is relative to the current occurrence**: the current one plus `COUNT − 1` rule dates after it; the advance decrements it by the rule dates it passes (exdated ones count, as in RFC 5545) | The task holds the current occurrence (foundation), so an absolute count would need the series' original start | The panel's "After N times" shows the remaining count, not the original (labelled "counting from <current date>") |
| A3 | **`UNTIL` is a date on the series' wall clock, inclusive** (`UNTIL=20261231`: no occurrence starts after 31 Dec in the series' zone) for all-day and timed series alike | One meaning for both kinds and no UTC conversion in the client; M5c converts it (to the end of that local day) | A strict RFC reader would read a date UNTIL on a timed DTSTART differently; only our two sides read it (§10.4 mapping) |
| A4 | **`exdates`: occurrence dates on the series' wall clock**, sorted and unique, at most 1 000; replaced as a whole (field-level LWW, invariant 7); dates on or before the current occurrence are dropped at each advance; cleared when the rule changes; empty without a rule | The foundation's field; pruning keeps it small; a new rule's dates are different dates | Two devices detaching different occurrences of one series at once: the later write loses the other's exdate, and that occurrence shows beside its copy until skipped (rare, visible, fixable) |
| A5 | **No schedule ⇒ no repeat**: `planner/task.Normalize` clears `rrule`, `exdates` and resets `repeat_mode` when a merge leaves a task unscheduled; the client's builders write the same fields explicitly (clearing a date, moving into the backlog) so `⌘Z` restores the repeat | A rule needs a start; the backlog's "no schedule" (M5a) and concurrent merges stay consistent | Clearing a repeating task's date silently drops its repeat (the panel says so; undoable) |
| A6 | **Only top-level tasks repeat**: the server rejects a rule on a task with a parent (`INVALID`) after the merge; the client offers no repeat for a subtask and refuses nesting a repeating task (`canNest`). *Note 2026-12-11: superseded by [ADR 0068](../adr/0068-repeating-subtasks.md) — a subtask repeats exactly as a task does; its occurrences' copies are its siblings under the same parent.* | A repeating subtask's copies would land under a parent whose own completion resets its subtasks; one clear rule | A user who wants a repeating subtask must make it top-level |
| A7 | **Setting a rule snaps the start** to the first rule date on or after it, keeping the time of day and the duration (a Tuesday task set to "Weekly on Mon, Wed" moves to Wednesday); a later date change of the series is not snapped | The current occurrence then is an occurrence of its rule; TickTick does the same | A user who sets a rule on purpose off its days sees the date move (undoable) |
| A8 | **A repeat on an undated task dates it today** (all-day, the device's date) in the same step; on a backlog task that takes it out of the backlog with its subtree (M5a A15) | A rule needs a start; one step instead of "set a date first" | `⌘K` "Repeat: Daily" on an undated task also schedules it today |
| A9 | **Completion mode** accepts only `FREQ` + `INTERVAL` (+ `COUNT` / `UNTIL`); the next start is the completion day (series' wall clock) plus the interval (months and years clamp to the month's last day); **no virtual occurrences** are shown for it; Skip moves the start to today plus the interval | "N days after I last did it" has no weekday lists; future dates depend on when it is done, so drawing them would mislead | A user expecting projected dates in completion mode sees only the current one |
| A10 | **Due mode advances one occurrence at a time** [foundation: "next after the current date"]; the calendar draws the **current occurrence on its own date** and **virtual occurrences only on days ≥ today** (`seriesToday`), never on the past days between an overdue current occurrence and today — *controller ruling C1 (M5b), replacing the planner's "every rule date after the current one, past days included"* | The foundation's rule; "every occurrence shows" [owner] for what is ahead; TickTick shows an overdue repeating task once, not a card on every missed day | Completing an overdue occurrence may land the next one in the past too; it then shows as the (overdue) current one; Skip walks through missed occurrences |
| A11 | **Look:** a virtual occurrence's card or bar is faded (opacity 0.7, its checkbox active) with a 12 px repeat icon before the title; the current occurrence is drawn normally with the icon; completed copies are ordinary done cards without the icon; the sidebar row of a series gets the icon after its title; the editor's date chip gets the icon and a short label ("Weekly") | Owner: "future ones with a repeat icon"; foundation §2.1 "faded" | None noted |
| A12 | **Occurrence identity** (ADR 0017): `occurrence` = the occurrence's date `YYYY-MM-DD` on the series' wall clock (`tz` for timed, the floating date for all-day); item key `id` for a real task and `id/date` for a virtual occurrence; the card / bar of a due-mode series' current occurrence carries `occurrence` = its date too; `Selection` gains `occurrence?`, `openEditor` / `editor()` gain `occurrence?` | The date is stable while the series does not change and names the same occurrence on every device; an occurrence that stops existing (advanced, exdated, rule changed) is detected by `isOccurrence` and refused | A rule change makes an open editor's or a selection's occurrence stale: it is cleared (A21) |
| A13 | **Card = occurrence, row / editor = series:** `task.toggleDone`, `task.delete`, `task.setSchedule`, `task.shift`, `task.schedulePreset`, `task.open` take `occurrence?`; with it they act on that occurrence; without it on the series (complete / skip / delete relative to the current occurrence; a schedule change moves the series' start). The calendar passes `occurrence` for every due-mode series item; the sidebar never does; the date panel never does | One rule users can learn; dragging today's stand-up moves only today's; the date panel is where the series' time changes | Moving a series' time needs the editor (or a drag of the series row from the sidebar) |
| A14 | **Detach** (a schedule change of an occurrence, or "Edit this occurrence separately"): a todo copy (title, description, priority, list, tags; no subtasks, no repeat) at the new schedule (or the occurrence's own for the explicit command), plus an exdate for a virtual occurrence or the series' advance for the current one; at the last occurrence (no next) the task itself takes the change and drops its repeat. One undo step | Foundation §5.2; a moved current occurrence must not drag the series' time with it | A detached copy carries no subtasks (the series keeps them) |
| A15 | **Field edits from an occurrence context edit the series** (title, description, priority, tags, list, backlog); "Edit this occurrence separately" (`task.detachOccurrence`) is the way to change one occurrence's fields: it detaches and opens the copy in the editor | The editor shows one task; asking "this or all" for each field edit is heavy | A user editing a virtual occurrence's title changes every occurrence (the editor's occurrence line says the task repeats) |
| A16 | **Completing an occurrence:** a done copy (as A14 but status done, the occurrence's schedule) — for the current one plus the series' advance (due: next rule date after it; completion: A9) and the reopening of the series' done subtasks; for a virtual one plus its exdate. No next occurrence: the task itself completes as any task (with its open subtasks, M2c). One undo step | Foundation §5.2; the subtasks act as the occurrence's checklist (TickTick's reset) | Which subtasks were done on a past occurrence is not kept |
| A17 | **A copy's sort key** is the end of its list (`endSortKey`) | No rebalance, one CREATE | A detached todo copy appears at the end of the list, not beside its series |
| A18 | **Delete scopes** [owner's three choices]: **Only this recurrence** — the current: advance (no copy; the last one: trash the task); a virtual one: exdate. **All future recurrences** — the current: trash the task; a virtual one at D: the rule ends the day before D (`UNTIL`, `COUNT` dropped). **All unfinished recurrences** — trash the task (the current and every future occurrence; completed and detached copies stay). The question shows for every repeating task, also from the sidebar (relative to its current occurrence) | The owner's TickTick dialog; with the current occurrence being the earliest unfinished one, the scopes differ only for virtual occurrences, as in TickTick | "All future" and "All unfinished" do the same at the current occurrence |
| A19 | **Skip** (`task.skipOccurrence`, "Skip this occurrence"): the same step as "Only this recurrence" without the trash; unavailable at the last occurrence | A one-click way through overdue occurrences (A10) | None noted |
| A20 | **A three-way question port** `UiPorts.ask({title, body, choices: [{value, label, danger?}]}) → Promise<string \| undefined>`, rendered by `ConfirmHost` (Cancel, `Esc`, × answer undefined; focus on the first choice) | The delete scopes need three answers; one dialog host | None noted |
| A21 | **The selection follows the occurrence's replacement:** a command that consumes the selected occurrence (complete, detach by keys or presets) moves the selection to the copy through a new port `UiPorts.select({id, occurrence?})`; `app` clears a selection or an open editor's occurrence that is no longer an occurrence (`isOccurrence`) | Held `shift+arrows` keep moving the detached copy; `x` leaves the selection on the done copy where the card was | A new port on ADR 0015 (amended by ADR 0017) |
| A22 | **Completion notice** "Completed · next Mon 23 Nov" (or "Completed · the series ended") with "Undo"; skip "Skipped · next …"; detach none | The series' row does not change visibly; the user learns where it went | None |
| A23 | **`task.setRepeat`** (data) with palette variants on the subject: "Repeat: Daily", "Repeat: Weekly", "Repeat: Every weekday", "Repeat: Monthly", "Repeat: Yearly", "Don't repeat" (rules built from the task's start, A7 / A8); unavailable for a subtask, a done or trashed task | Repeat without opening the editor [owner's "more convenient"] | Five more palette rows for a task subject |
| A24 | **The repeat section of the date panel:** a "Repeat" menu button (None, the presets with their concrete days, Custom…); once set: Custom fields (every N unit, weekday toggles, monthly "on day 16" / "on the 3rd Monday" / "on the last day"), Ends (Never / On date — a native date input — / After N times), "Repeat from" (Due date / Completion) and "Next: Mon 23 Nov · Mon 30 Nov · Mon 7 Dec" (completion mode: "1 week after you complete it"); a line "Removing the date stops the repeat." under Clear when it repeats | All of TickTick's choices in the place the date already is; the preview answers "did I get it right?" | A native date input looks like the platform's, not Loam's |
| A25 | **Shell room:** Task 1 moves the task editor (with the date panel, the tag field, the subtask list, `MonthGrid`, `TimeField`) into a lazy `task-editor` chunk and the list picker into a lazy `list-picker` chunk, both preloaded at idle, and takes `CodeStep` out of the `widgets` barrel and `MonthGrid` / `TimeField` out of the `ui` barrel; the repeat UI lives in `task-editor` (§12) | F9: ≈ 7.0 KB out (sourcemap estimate; ≈ 6–8 measured) against ≈ 5.7 KB (up to ≈ 8.3) of M5b shell code, with ≈ 2.6 KB of reserve levers behind it (§12); M5c / M5d add editor UI that is then lazy too | A click on a task before the idle preload finishes waits for one chunk (a frame or two) |
| A26 | **Backlog:** moving a repeating task into the backlog clears its repeat with its schedule (A5; undoable); a repeat on a backlog task dates it and takes it out (A8) | Backlog ⇒ no schedule (M5a) ⇒ no repeat | A task parked in the backlog loses its rule; `⌘Z` or setting it again |
| A27 | **Coalescing:** repeat changes in one date panel session coalesce among themselves (`repeat:<id>:<session>`); date changes keep `sched:<id>:<session>`; a date change and a repeat change in one session are two undo steps | ADR 0008 merges only within the first inverse's fields; a union mask on every date change would rewrite the repeat on each | Two `⌘Z` to undo a session that changed both |
| A28 | **Protocol version 2, minimum 2:** a client that does not know repeat cannot connect (`UpgradeRequired`) | A stale tab completing a repeating task would mark the series done (it knows no copies) | A tab left open across the upgrade stops syncing until reloaded |
| A29 | **Calendar derivation:** each `CalendarDay` keeps its own-task list (unchanged, `dayItems`) and gains a virtual-occurrence list (`occurrenceItems`) over the `repeat` index; the two are merged for layout; a series change re-derives every rendered day's occurrence list only | The cost of a series edit stays near one series' expansion per day | A change to one series touches 21 small deriveds |
| A30 | **M5c readiness:** M5b stores the canonical rule, mode, exdates, the schedule and `tz`, and validates them; a shared corpus (`proto/testdata/recurrence/`: `parse.json` and `expand.json`) binds both sides; M5c chooses `rrule-go` (with the §10.4 mapping) or a Go port of `model/recurrence`, and must pass the corpus | No server consumer in M5b; the corpus is the contract | M5c may need to extend the corpus for its time-zone cases |
| A31 | **No series link on copies** (`repeat_of` not added): completed and detached copies are independent tasks | A weak reference needs trash, purge and sync rules of its own for one use ("All unfinished" reaching detached copies) | "All unfinished" leaves a detached, unfinished occurrence in place |
| A32 | **Concurrent completion** of one occurrence on two offline devices makes two done copies (both advance to the same date) | LWW on the series converges; a duplicate done copy is harmless and deletable | A duplicate copy in the list's "Completed" |
| A33 | **No repeat mark in search results and palette rows** in M5b | Lazy chunks unchanged; the editor shows it | A user cannot tell a repeating task in a search hit |
| A34 | **Week start of a rule** (`WKST`): written from the user's week start preference only where it changes the dates (A1); otherwise Monday (RFC default) | Fewer parts in common rules; correct where it matters | A rule made before a week-start change keeps its old week start |
| A35 | **Monthly on day 29–31 skips shorter months; yearly on 29 Feb only in leap years** (RFC 5545, `rrule-go`); the panel offers "on the last day" when the start is on day 29 or later | The standard both sides already agree on | A user expecting "the 31st or the last day" must pick "on the last day" |
| A36 | **Subtasks of a repeating task** may have dates of their own; completing an occurrence does not complete them (they stay with the series and reopen on its advance) | They belong to the series (A16) | A dated subtask of a repeating task does not move with the series |
| A37 | **Moving a series from the sidebar** (a drop on the calendar, `task.setSchedule` without occurrence) moves the series' start (the rule kept, A7 not applied) | The sidebar row is the series (A13) | None noted |
| A38 | **The editor opened from a virtual occurrence** shows a line "Occurrence on Mon 30 Nov" under the chips; its checkbox completes that occurrence; its ⋯ menu adds "Skip this occurrence", "Edit this occurrence separately" and acts on the occurrence for Delete | The user sees which occurrence the checkbox completes | None noted |
| A39 | **Item keys and DOM:** a card / bar carries `data-task-id` (the series id) and, for a due-mode series item, `data-occurrence`; the editor host anchors at the item with both | The host must sit at the clicked occurrence (F5) | None |

## 4. The model

### 4.1 The rule (`model/recurrence.ts`, new; A1–A3, A34, A35)

Pure functions over strings and epoch days (integers); no Temporal object on the hot path.

```ts
export type Freq = "daily" | "weekly" | "monthly" | "yearly";
/** ISO weekday 1 Monday … 7 Sunday. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export interface Rule {
  freq: Freq;
  /** 1–99. */
  interval: number;
  /** weekly: the weekdays, ascending, unique (at least one). */
  byDay?: readonly Weekday[];
  /** monthly: the n-th weekday of the month (n 1–4, or −1 = the last). */
  nth?: { n: 1 | 2 | 3 | 4 | -1; weekday: Weekday };
  /** monthly or yearly: the day of the month (1–31, or −1 = the last day; yearly 1–31 only). */
  monthDay?: number;
  /** yearly: the month (1–12). */
  month?: number;
  /** weekly, interval > 1, two or more days: the week start (A34). */
  wkst?: Weekday;
  /** 1–999 (A2). */
  count?: number;
  /** `YYYY-MM-DD`, inclusive (A3). */
  until?: string;
}
/** The canonical string's rule, or null when it is not in the subset or not canonical. */
export function parseRule(s: string): Rule | null;
/** The canonical string (§4.1 grammar). */
export function formatRule(r: Rule): string;
/** Whether completion mode accepts it: no `byDay` / `nth` / `monthDay` / `month` (A9). */
export function isSimple(r: Rule): boolean;
/** Whether epoch day `day` is a date of the rule whose phase is anchored at `anchor` (COUNT / UNTIL / exdates ignored). */
export function matches(r: Rule, anchor: number, day: number): boolean;
/** The first rule date strictly after `after` (phase anchored at `anchor`, UNTIL applied, COUNT and exdates ignored); undefined when none. */
export function nextDate(r: Rule, anchor: number, after: number): number | undefined;
/** The completion-mode next start: `day` plus the interval, months / years clamped to the month's end (A9). */
export function addInterval(r: Rule, day: number): number;
/** A short label for chips and palette titles: "Daily", "Weekly", "Every weekday", "Monthly", "Yearly", "Every 2 weeks". */
export function repeatLabel(r: Rule): string;
```

- **Canonical grammar** (both sides; the server refuses anything else): parts joined by `;`, in this order,
  each present only when it applies — `FREQ=DAILY|WEEKLY|MONTHLY|YEARLY`, `INTERVAL=n` (only when n > 1),
  `BYDAY=MO,TU,…` (weekly, weekdays in MO…SU order) or `BYDAY=3MO` / `BYDAY=-1FR` (monthly), `BYMONTHDAY=n`,
  `BYMONTH=n`, `WKST=xx`, `COUNT=n` or `UNTIL=YYYYMMDD`. No `RRULE:` prefix, upper case, no spaces, no leading
  zeros in numbers, no `WKST=MO` (the default, A34). **[agent, as built]** BY parts are optional: weekly takes
  `BYDAY` or none, monthly one of `BYMONTHDAY` / ordinal `BYDAY` or none, yearly `BYMONTH` with `BYMONTHDAY` or
  neither; daily takes none of them. A rule without them (a simple rule: completion mode's only kind, A9, which
  the parser cannot tell from due mode) takes them from the anchor as RFC 5545 takes them from `DTSTART`; the
  client still writes every BY part of a due-mode rule (A1). A yearly day the month never has (30 Feb, 31 Apr)
  is refused. Cost if wrong: a due-mode simple rule written by another client follows its start when moved.
- **Phase:** daily — `(day − anchor) mod interval = 0`; weekly — the day's weekday is in `byDay` and the week
  index (weeks starting at `wkst ?? 1`) differs from the anchor's by a multiple of `interval`; monthly — the
  month index differs by a multiple of `interval` and the day is `monthDay` (−1: the month's last day; a month
  without that day has no date, A35) or the `nth` weekday (−1: the last); yearly — the year differs by a
  multiple of `interval`, the month is `month` and the day `monthDay` (29 Feb only in leap years).
- **`nextDate`** steps by periods (days for daily, weeks for weekly, months / years for monthly / yearly by
  `interval`), checking the period's candidate days, never day by day across more than one period; it gives up
  after 1 000 periods (undefined) — only `29 Feb` with a large interval or a far `UNTIL` gets near it.
- `core/time` exports the integer helpers it needs (F7): `civilOfEpochDay(n): {year, month, day}`,
  `epochDayOfCivil(year, month, day): number`, `weekdayOfEpochDay(n): 1–7`, `isoOfEpochDay(n): string`
  (no Temporal).

### 4.2 The series (`model/repeat.ts`, new; A2–A10, A12–A19, A26)

```ts
export type RepeatMode = "due" | "completion";
/** The proto paths of the three repeat fields. */
export const REPEAT_PATHS = ["rrule", "repeat_mode", "exdates"];
export interface Series {
  task: Task;
  rule: Rule;
  mode: RepeatMode;
  /** The current occurrence's date (epoch day on the series' wall clock: the floating start date, or the local start date in `tz`). */
  anchor: number;
  /** Whole days the occurrence spans after its first (all-day `end − start`; timed: its last wall day − its first in `tz`). */
  spanDays: number;
  /** Timed only: the wall start minute in `tz`, the duration (ms) and the zone. */
  timed?: { startMinute: number; durationMs: number; tz: string };
  exdates: ReadonlySet<number>;
  /** The last allowed occurrence date from COUNT (A2) or UNTIL (A3); undefined = no end. */
  last: number | undefined;
}
/** A live, not done, scheduled top-level task with a valid rule as a series; undefined otherwise. Memoized per task object and its repeat-relevant fields (A29). */
export function seriesOf(t: Task): Series | undefined;
/** The current occurrence's date, `YYYY-MM-DD`; undefined for a non-series. */
export function currentOccurrence(t: Task): string | undefined;
/** Whether `date` names an occurrence of `t` now: its current one, or (due mode) a rule date after it, not an exdate, within `last`. */
export function isOccurrence(t: Task, date: string): boolean;
/** Due mode: the occurrence dates (epoch days) in `from..to` after the anchor, minus exdates, up to `last`; completion mode: none (A9). */
export function futureOccurrences(s: Series, from: number, to: number): number[];
/** The schedule of the occurrence on `day`: the anchor's shifted by whole days (all-day), or the wall start minute in `tz` on that day plus the duration (timed; DST `compatible`). */
export function occurrenceSchedule(s: Series, day: number): Schedule;
/** The task as it would look at that occurrence (a plain copy with the occurrence's schedule), for gestures' `propose` and the copies. */
export function occurrenceTask(t: Task, day: number): Task;
/** The series' next start after completing / skipping the current occurrence on `today` (completion mode) — undefined when the series ends. */
export function nextStart(s: Series, today: number): number | undefined;
/** "Today" for a series' completion day (A9): the device's date for an all-day series, the date in `tz` for a timed one (epoch day). */
export function seriesToday(t: Task, nowMs: number, deviceZone: string): number;

type Repo = Pick<SyncEngine, "tasks" | "tasksIn" | "childrenOf" | "tagsOf" | "tags">;
/** A16: complete the occurrence `date` (the current one when omitted); `copyId` is the client-made id of the done copy; `today` the completion day (A9). Null when `date` is not an occurrence. */
export function completeOccurrence(e: Repo, t: Task, o: { date?: string; copyId: string; today: number }): { mutations: Mutation[]; next: number | undefined } | null;
/** A19 / A18 "Only this": skip the occurrence (exdate, or advance the current); null at the last occurrence or when `date` is not one. */
export function skipOccurrence(e: Repo, t: Task, o: { date?: string; today: number }): { mutations: Mutation[]; next: number | undefined } | null;
/** A14: detach the occurrence `date` into a todo copy `copyId` with `schedule` (default: the occurrence's own); the last occurrence takes the change itself and drops its repeat. */
export function detachOccurrence(e: Repo, t: Task, o: { date?: string; copyId: string; schedule?: Schedule; today: number }): Mutation[] | null;
/** A18 "All future" at a virtual occurrence: the rule ends the day before `date` (UNTIL, COUNT dropped). */
export function endBefore(t: Task, date: string): Mutation | null;
/** A7 / A8 / A27: set (or with `rrule` "" clear) the repeat; dates an undated task `today`, snaps the start, clears `exdates`. Null when unchanged or invalid (completion mode with a non-simple rule; a subtask). */
export function setRepeat(t: Task, o: { rrule: string; mode: RepeatMode; today: string }): Mutation | null;
/** The palette presets for a task (A23): `{preset, rrule}` from its start (today when undated). */
export function repeatPresets(t: Task, today: string): { preset: RepeatPreset; rrule: string }[];
export type RepeatPreset = "daily" | "weekly" | "weekdays" | "monthly" | "yearly" | "none";
```

- **The advance** (complete or skip the current occurrence) is one UPDATE of the series masking
  `SCHEDULE_PATHS` (the next occurrence's schedule) plus `rrule` when it has a `COUNT` (decremented by the rule
  dates passed) plus `exdates` when any are dropped (A4); then one `setDone(child, false)` per done live
  descendant (A16; parents before children, trashed skipped). No next occurrence: `completeTree` (complete) /
  `null` (skip).
- **A copy** (complete, detach) is `createTask` with a client-made id, the series' list, title, priority,
  `endSortKey` of the list (A17), the occurrence's (or the given) schedule, status done (complete) or todo
  (detach), no parent, no repeat, plus `description_md` in its mask when not empty, plus one `addTag` per live
  tag of the series (F8). `model/task` `createTask` gains `descriptionMd?: string` and `status?:
  TaskStatus.BACKLOG | TaskStatus.DONE`.
- **Exdate** (complete / skip / detach a virtual occurrence) is one UPDATE masking `exdates` with the date
  inserted in order.
- `model/schedule` `setSchedule(t, s)`: when `s` is `none` and `t` repeats, the mask gains `REPEAT_PATHS` with
  the fields cleared (A5). `model/backlog` `intoBacklog(t)`: the same for a repeating task (A26).
  `model/task` `canNest(e, id, parentId, listId)`: false for a repeating task with a non-null parent (A6).
- `seriesOf` memo: a `WeakMap<Task, {sig, series}>` where `sig` joins `rrule`, `repeat_mode`, `exdates`, the
  six schedule fields, `status`, `deletedAt` and `parentTaskId` — read on every call, so a reader tracks them
  and a stale memo is never served.

**[agent, as built] DST drift:** a timed series advanced onto a spring-forward gap day stores the shifted start (02:30 → 03:30, "compatible"), and every later occurrence takes that wall time, because the series stores only its current occurrence. Cost if wrong: a series between 02:00 and 03:00 moves an hour later once a year until edited; a fix would store the wall start minute beside the schedule (a proto field).

### 4.3 Calendar items (`model/calendar.ts`; A11, A12, A29, A39)

```ts
export interface GridItem {
  /** The item key: the task id, or `<task id>/<YYYY-MM-DD>` for a virtual occurrence. */
  id: string;
  /** The task (the series for an occurrence). */
  task: string;
  /** Due-mode series items (the current occurrence and virtual ones): the occurrence's date. */
  occ?: string;
  /** A virtual occurrence (drawn faded). */
  virtual?: true;
  startMin: number;
  endMin: number;
  done: boolean;
}
export interface HeaderItem { id: string; task: string; occ?: string; virtual?: true; from: number; to: number; startMin?: number; done: boolean }
/** Unchanged contract for the day's own tasks; items now carry `task` (= `id`) and, for a due-mode series, `occ`. */
export function dayItems(engine: SyncEngine, day: number, zone: string): { grid: GridItem[]; header: HeaderItem[] };
/** The virtual occurrences touching local day `day` of `zone`: for every series of `engine.repeatingTasks()`, `futureOccurrences` over the dates that can reach the day (all-day `day − spanDays … day`; timed `day − spanDays − 1 … day + 1` in `tz`, then filtered by instants), split like `dayItems`. */
export function occurrenceItems(engine: SyncEngine, day: number, zone: string): { grid: GridItem[]; header: HeaderItem[] };
// C1 (M5b): no virtual occurrence on a day before the series' today (`seriesToday`); a multi-day occurrence
// that started before today but still covers `day ≥ today` renders.
/** The key of an item for a task and an occurrence date (`virtual` items only get the date suffix). */
export function itemKey(task: string, occ?: string, virtual?: boolean): string;
```

`layoutDay`, `layoutHeader`, `mergeHeader`, `keepUnchanged` keep working on `id` (now the key). The engine
gains (F4):

```ts
/** Reactive index read: every task with a repeat rule, INCLUDING trashed and done rows (the caller filters), ordered by sort key then id. Fresh array per call. */
repeatingTasks(): readonly Task[];
```

over a `repeat` index on `taskStore` (key `"1"` when `rrule !== ""`).

## 5. Commands and keys

### 5.1 Command table

| Id | Title | Keys | Arguments / result |
|---|---|---|---|
| `task.toggleDone` | Complete / Mark as not done (unchanged) | `x` (unchanged, args gain the subject's `occurrence`) | `{id, occurrence?}`; a not-done series: `completeOccurrence` (A16) with a fresh copy id, notice A22, `ui.select({id: copy})` when the selection was that occurrence (A21); unavailable when `occurrence` is given and is not an occurrence |
| `task.skipOccurrence` | Skip this occurrence | — | `{id, occurrence?}`; data `skipOccurrence`; notice A22; variants `forSubject` (a series only); unavailable at the last occurrence (A19) |
| `task.detachOccurrence` | Edit this occurrence separately | — | `{id, occurrence?}`; data `detachOccurrence` without a schedule; then `ui.openEditor({id: copy, mode})` and `ui.select` (A15) |
| `task.delete` | Delete task (unchanged) | `Backspace` / `Delete` (unchanged) | `{id, occurrence?}`; a non-repeating task: unchanged; a series: effect — `ui.ask` (A18, A20) then `ctx.run("task.deleteRepeat", {id, occurrence, scope})`; cancelled → `{ok: false, error: "cancelled"}` |
| `task.deleteRepeat` | Delete task | — | **internal**; `{id, occurrence?, scope: "this" \| "future" \| "unfinished"}`; data (A18): `skipOccurrence` (or `trashTask` at the last), `endBefore` / `trashTask`, `trashTask`; notices "Occurrence deleted" / "Repeat ends before Mon 30 Nov" / "Task deleted" with "Undo" |
| `task.setRepeat` | `Repeat: Daily` … / `Don't repeat` (from the rule, `repeatLabel`) | — | `{id, rrule, mode?, session?}`; data `setRepeat` (A7, A8, plus `fromBacklog(e, t, {includeSelf: false})` when it dates a backlog task, M5a A15); `coalesce: repeat:<id>:<session>` with a session (A27); variants `repeatPresets` of the subject (A23); unavailable for a subtask, a done or trashed task, an unchanged rule, completion mode with a non-simple rule |
| `task.setSchedule` | Set schedule (unchanged) | — | `{id, schedule, session, occurrence?}`; with an occurrence: `detachOccurrence` with the schedule (A14), no coalescing (each gesture its own step), `ui.select` when the selection was that occurrence; with an occurrence and a `none` schedule: unavailable; without: unchanged (the series' start, A37); a schedule `none` on a series clears the repeat (A5) |
| `task.shift` | Move … (unchanged) | `shift+arrows` (args gain `occurrence`) | `{id, minutes?, days?, occurrence?}`; with an occurrence: detach to the shifted schedule (its own undo step), then the selection names the copy (A21), so the next presses shift the copy and coalesce into a second step (`shift:<copy id>`, ADR 0008) |
| `task.schedulePreset` | Date: Today … (unchanged) | — | `{id, preset, occurrence?}`; with an occurrence: detach to the preset's schedule; "Remove date" on an occurrence is unavailable (Delete covers it) |
| `task.open` | Open (unchanged) | `Enter` / `Space` (args gain `occurrence`) | `{id, mode?, occurrence?}` → `ui.openEditor({id, mode, occurrence})` |
| `task.indent`, `task.move` | unchanged | — | unavailable when the moved task repeats and would get a parent (`canNest`, A6) |

- `subject(ctx)` becomes `{id, occurrence?}`: the selection's id and occurrence while its task is live, else
  the open editor's; `forSubject` / `onSubject` pass the occurrence on to every command that takes one.
- `CommandArgs` gains `task.skipOccurrence`, `task.detachOccurrence`, `task.deleteRepeat`, `task.setRepeat`
  and the `occurrence?` fields; `UiPorts` gains `ask` (A20) and `select` (A21); `openEditor` / `editor()` gain
  `occurrence?`; `Selection` gains `occurrence?` (ADR 0017).
- Registration order: `task.setRepeat`, `task.skipOccurrence`, `task.detachOccurrence` after
  `task.schedulePreset`; `task.deleteRepeat` after `task.delete`.
- **No new keys.** The cheat sheet is unchanged.

### 5.2 Menus

- `widgets/TaskRow` `taskMenuEntries(task, occurrence?)`: for a series adds `task.skipOccurrence` and (with an
  occurrence) `task.detachOccurrence` after `task.toggleDone`; every entry passes the occurrence where its
  command takes one. The calendar cards have no ⋯; the editor's ⋯ passes the editor's occurrence (A38).
- The palette offers `task.setRepeat` (variants), `task.skipOccurrence` and `task.detachOccurrence` for the
  subject.

## 6. UI

### 6.1 The calendar (`features/calendar`; A11–A13, A29, A39)

- `CalendarDay` (`calendar-state.svelte.ts`) gains a second derived, `occ = occurrenceItems(engine, day,
  zone())`, kept by `keepUnchanged` like the own lists; `grid` / `header` are the own lists merged with the
  occurrence lists (own first, then occurrences; `keepUnchanged` over the merge); `cards` and `layout` as
  today. A series change re-derives every rendered day's `occ` and the three days of its own schedule.
- `Card` / `HeaderLanes`: `lookOf(engine, item.task)` (gains `repeats: boolean`); `data-task-id={item.task}`,
  `data-occurrence={item.occ}`; `.virtual` → `opacity: 0.7`; a 12 px `repeat` icon (`aria-hidden`) before the
  title when `repeats`; click / double-click → `task.open {id: item.task, occurrence: item.occ}`; the checkbox
  → `task.toggleDone {id: item.task, occurrence: item.occ}`; `aria-label` gains ", repeats" (current) or ",
  upcoming occurrence" (virtual). Compared keys (the selected key, `sourceId`, `liftedId`, `roving`) are item
  keys.
- `Calendar` prop `selectedId` becomes `selected?: {id: string; occurrence?: string}` (the app passes the
  selection); the calendar maps it to its item key (`itemKey(id, occurrence, occurrence !==
  currentOccurrence(task))`); `readingOrder`, the roving stop and focus survival work on keys; the item a key names is
  `[data-task-open][data-task-id][data-occurrence]` (`data-occurrence` only when present).
- **Gestures:** `pressAt` reads `data-occurrence`; `Press` gains `occ?: string`; at the start the session
  holds the occurrence's task (`occurrenceTask(series, occ)` for a virtual one, the task itself for the current
  one) and `propose` starts from it; the commit runs `task.setSchedule {id, schedule, session, occurrence}`
  (A13). A completion-mode series' items carry no `occ` and move the series. The sidebar drop is unchanged
  (the series, A37).

### 6.2 The date panel and the editor (`widgets`, lazy `task-editor` chunk; A11, A24, A38)

- **`widgets/schedule/RepeatSection.svelte`** (new; inside `SchedulePanel`, below the time fields): props
  `{engine, commands, task, session, weekStart}`; every control runs `task.setRepeat {id, rrule, mode,
  session}` (the panel's session, A27).
  - "Repeat" — a `ui/Menu` button showing `repeatLabel` or "None": None, Daily, Weekly on <Mon>, Every weekday
    (Mon–Fri), Monthly on day <16>, Monthly on the <3rd Mon> (and "on the last <Mon>" when the start is in the
    month's last 7 days; only "last" for a fifth weekday), Monthly on the last day (start on day 29 or later),
    Yearly on <16 Nov>, Custom…; the item matching the current rule is checked.
  - Custom (shown after "Custom…" or when the rule is no preset): "Every [n] [day|week|month|year]" (a number
    field 1–99 and a `ui/Segmented`); weekly: seven weekday toggles (`aria-pressed`, at least one stays on,
    in the week-start order); monthly: radios "On day 16" / "On the 3rd Monday" / "On the last day".
  - Ends: `ui/Segmented` Never / On date / After; On date → a native `<input type="date">` (min = the start);
    After → a number field 1–999 with the hint "counting from Mon 16 Nov" (A2).
  - "Repeat from": `ui/Segmented` Due date / Completion; Completion turns a rule with BY parts into its simple
    form (weekly on days → every week) after saying so in the hint, and hides the weekday / monthly choices
    (A9).
  - Preview: "Next: Mon 23 Nov · Mon 30 Nov · Mon 7 Dec" (three `futureOccurrences` after the start, `formatDay
    "chip"`); "No more occurrences" when none; completion mode: "<n unit> after you complete it".
  - Under "Clear" (the quick buttons) when it repeats: the muted note "Removing the date stops the repeat."
- **`SchedulePanel`** hosts the section; unchanged otherwise.
- **`TaskEditor`:** the date chip shows the repeat icon and `repeatLabel` after the schedule label
  ("Mon 16 Nov · 10:00–11:00 · Weekly"; `aria-label` "Schedule: …, repeats weekly"); prop `occurrence?:
  string` (from the host): for a virtual occurrence a muted line "Occurrence on Mon 30 Nov" under the chips, the
  checkbox runs `task.toggleDone {id, occurrence}`, the ⋯ menu is `taskMenuEntries(task, occurrence)` (A38).
- `widgets/TaskRow`: the repeat icon after the title for a series (`aria-hidden`; the row's accessible name
  gains ", repeats").
- `ui/icons.ts`: Feather `repeat`.

### 6.3 App (`app`; A20, A21, A25)

- `ConfirmHost` implements `ask` (the same `Dialog`, the choices as buttons in order, the first focused,
  `danger` ones in the danger style, Cancel last; one question at a time as today).
- The editor port carries `occurrence` (a re-target to another occurrence of the same task keeps the session);
  `TaskEditorHost` anchors at `[data-task-id][data-occurrence]` when there is an occurrence and passes it to the
  editor; it renders the lazy `TaskEditor` (A25: `app/task-editor-chunk.ts`, "Loading…" in the popover while it
  loads, preloaded at idle) and `ListPickerHost` the lazy `ListPicker` (`app/list-picker-chunk.ts`).
- The selection holds `occurrence` (from the item's `data-occurrence` on focus / press, and from `select`);
  `select({id, occurrence?})` sets it on the calendar surface; a guard clears a selection, and drops an open
  editor's occurrence, whose occurrence is no longer one (`isOccurrence`, A21).
- The delete question (A18): title "Delete “<title>”?", body "This task repeats.", choices "Only this
  recurrence" (`this`), "All future recurrences" (`future`), "All unfinished recurrences" (`unfinished`,
  danger).

## 7. Server

### 7.1 Proto (additive, invariant 9)

```proto
// RepeatMode is how a repeating task's next occurrence is found (ADR 0017).
enum RepeatMode {
  REPEAT_MODE_UNSPECIFIED = 0;
  REPEAT_MODE_DUE = 1;        // the next rule date after the current occurrence
  REPEAT_MODE_COMPLETION = 2; // the completion day plus the interval
}
message Task {
  // … fields 1–20 unchanged …
  // The canonical RRULE subset of ADR 0017 (no "RRULE:" prefix); empty = does not repeat.
  string rrule = 21;
  RepeatMode repeat_mode = 22;
  // Skipped or detached occurrence dates (YYYY-MM-DD, the series' wall clock), sorted, unique.
  repeated string exdates = 23;
}
```

Mask paths `rrule`, `repeat_mode`, `exdates` (a mask on `exdates` replaces the list). `buf breaking` passes.
`sync/protocol.Version` and `MinVersion` become 2, web `PROTOCOL_VERSION` 2 (A28).

### 7.2 Migration `00011_task_repeat.sql` (expand only)

```sql
ALTER TABLE task
  ADD COLUMN rrule text NOT NULL DEFAULT '',
  ADD COLUMN repeat_mode text NOT NULL DEFAULT 'due' CHECK (repeat_mode IN ('due', 'completion')),
  ADD COLUMN exdates date[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT task_repeat_invariants CHECK (
    (rrule = '' AND cardinality(exdates) = 0)
    OR (rrule <> '' AND schedule_kind <> 'none' AND parent_task_id IS NULL));
```

No index (M5c adds what its queue needs).

### 7.3 Planner

- **`planner/recurrence`** (new, pure): `Freq`, `Rule` (the §4.1 fields), `Parse(s string) (Rule, error)`
  (the subset, limits and canonical form: `Parse(s).String() == s`, else an error), `(Rule) String()`,
  `(Rule) Simple() bool`. No expansion in M5b (A30).
- **`planner/task`:** `Task` gains `RRule string`, `RepeatMode` (`RepeatDue` / `RepeatCompletion`),
  `Exdates []Date`. `Normalize`, after the backlog rule: no schedule → `RRule = ""`, `Exdates = nil`,
  `RepeatMode = RepeatDue` (A5); then no rule → `Exdates = nil` — **[agent, whole-branch review]** a skip (an
  exdates-only UPDATE) merged after another device's "Don't repeat" would otherwise be refused and roll back;
  cost if wrong: none, exdates mean nothing without a rule. The client writes a rule without the other two
  fields (the advance's COUNT, "All future") with `repeat_mode` masked to the series' own mode, so LWW keeps a
  rule with its mode. `validateFields`: a non-empty rule parses (`INVALID` "rrule: …"); a rule on a
  task with a parent → `INVALID` (A6); completion mode with a non-simple rule → `INVALID`; `RepeatMode` known;
  `Exdates` only with a rule, strictly increasing, at most 1 000 (A4).
- **`sync/entity` (task codec):** `taskMask.allowed` gains the three paths; `Merge` parses them
  (`repeat_mode` UNSPECIFIED reads as due, also when masked — **[agent, as built]** a row made on a device before the echo, or cached before M5b, carries none, and an undo masking it must not be refused; cost if wrong: none, due is the default; each exdate `ParseDate`); `taskFromDB` / insert / update /
  the pb conversion carry them (`exdates` ↔ `[]pgtype.Date`); queries in `platform/db/queries/task.sql` (the
  insert and update gain the columns; `SELECT *` picks them up) + `make gen`.
- **Convergence** (`server/internal/sync`): the generator sets and clears a repeat (a few canonical rules,
  both modes, exdates) on top-level scheduled tasks in its local view; the effect oracle's server
  normalizations gain "no schedule ⇒ no repeat"; a floor requires an acked repeat UPDATE and a normalization
  that cleared one. **[agent, whole-branch review]** It also writes the client's partial repeat UPDATEs
  (exdates only; rule + mode, optionally with the schedule) and races them against another device's
  `setRepeat` ("Don't repeat" or a simple completion rule) in either order; floors require both acked and
  exdates dropped with no rule. Accepted outcomes: the A6 parent race can also refuse an offline advance or "All
  future" (rule + mode meeting a parent set elsewhere) while its done copy is accepted; an offline completion of
  a COUNT series that arrives after another device's "Don't repeat" brings the rule back (with the stop's empty
  exdates), while one without COUNT leaves the stop in place.

### 7.4 M5c readiness (A30; foundation §10.4)

M5b stores everything a reminder queue needs and nothing more: the canonical rule, the mode, `exdates`, the
schedule and `tz`. M5c's expansion must give the same occurrences as `model/recurrence` + `model/repeat`;
the shared corpus `proto/testdata/recurrence/` holds `parse.json` cases (string → canonical or rejected; both
sides test them in M5b) and `expand.json` cases (rule, anchor date, exdates, mode → the first future dates, the
`nextDate` and `addInterval` answers; the web tests them in M5b, the server from M5c). Mapping to `rrule-go`
if M5c uses it: `Dtstart` = the current occurrence's start in `tz` (all-day: midnight UTC of the floating
date); the future occurrences are `rrule.After`-style dates strictly after it; `COUNT` → an `Until` at the
`last` date computed as in §4.2 (rrule-go's own count would not match A2 when the start is off-rule);
`UNTIL` → the end of that local day; `exdates` → skipped dates; completion mode → no future occurrences (only
the current one gets reminders).
*(Withdrawn by [ADR 0018](../adr/0018-reminders-server-expansion-and-push.md): M5c ported the expander to Go
(`planner/recurrence`, `planner/series`) and added `occurrences.json` for timed instants; the `rrule-go` mapping
above is not used.)*

## 8. Client sync (`lib/sync`)

- `taskStore` gains the `repeat` index; `SyncEngine.repeatingTasks()` (§4.3).
- No snapshot-shape change: rows persisted before M5b decode with the defaults (no repeat), which is what the
  server holds for them.
- `commands/invert.ts` `TASK_CREATE_FIELDS` gains `rrule`, `repeat_mode`, `exdates` (F11).

## 9. Accessibility

- Cards and bars: the accessible names of A11 / §6.1; the faded look is not the only signal (the name says
  "upcoming occurrence"); the repeat icon is `aria-hidden`.
- The delete question is a modal `Dialog` with three named buttons and Cancel; focus starts on "Only this
  recurrence" (the least destructive); `Esc` cancels.
- The repeat section: the menu button has `aria-haspopup="menu"` and its value in its name ("Repeat:
  Weekly on Monday"); weekday toggles are buttons with `aria-pressed` and full day names; the radios and
  segmented controls are labelled; the preview is a `role="status"` line (announced politely on change).
- Notices (A22) are the existing polite toasts with an "Undo" action.

## 10. ADR 0017 and foundation amendments

[ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md) records: the series is the task and its schedule
the current occurrence; the RRULE subset, its canonical form and the relative `COUNT`; occurrences as `{id,
occurrence}` (calendar item keys, the selection, the editor, the commands; the new `ask` and `select` ports,
amending ADR 0015); which edits detach and what a copy is; the three delete scopes; no repeat without a
schedule and none on subtasks; protocol version 2. Foundation notes: §2.1 (recurring tasks), §2.3 (Repeat),
§5.1 (the fields as built), §5.2 (Recurrence), §6.8 (version 2 required), §7.1 (no `rrule` package), §9.4
(occurrences per rendered day), §10.4 (the corpus and the mapping); ADR 0015's status line. Root `AGENTS.md`'s
status and invariant list are updated by the docs task (no invariant changes; invariant 10 is applied as §4.2
says: all-day series on floating dates, timed series on the wall clock of their `tz`).

## 11. Testing and budgets

### 11.1 Tests

- **Go unit:** `planner/recurrence` — every `parse` case of the corpus (accepted → the same canonical string;
  rejected), limits (INTERVAL 0 / 100, COUNT 0 / 1 000, UNTIL `20260231`), order and case, WKST only where
  allowed, `Simple`; `planner/task` — `Normalize` clears the repeat of an unscheduled task (also after the
  backlog rule), `Validate` refuses a rule with a parent, a bad rule, completion mode with BY parts, unsorted /
  duplicate / 1 001 exdates, exdates without a rule.
- **Go integration:** the task codec round-trips the three fields through `Apply` and `Bootstrap` (create,
  update of each path alone, a mask on `exdates` replacing the list); a schedule cleared by an UPDATE clears the
  repeat in the emitted change; a rule plus a parent in one merge → `INVALID`; the protocol handshake refuses
  version 1 (`UpgradeRequired`); the convergence property with repeat ops (§7.3).
- **Web unit (Vitest, Node):**
  - `model/recurrence` — the corpus (`parse` both ways, `expand`), plus: phase for each frequency with
    intervals, weekly with WKST Sunday vs Monday, monthly day 31 skipping, `-1` month day, `3MO` / `-1FR`, 29 Feb
    yearly, UNTIL inclusive, `nextDate` across years, `addInterval` clamping (31 Jan + 1 month = 28/29 Feb),
    `repeatLabel`;
  - `core/time` — the new civil helpers against `Temporal` for ±10 000 days;
  - `model/repeat` — `seriesOf` (not a series: done, trashed, subtask, unscheduled, bad rule; memo refreshed
    after each field change), `currentOccurrence`, `isOccurrence`, `futureOccurrences` (exdates, COUNT relative,
    UNTIL, completion mode none), `occurrenceSchedule` (all-day multi-day, timed in another zone, across the
    Berlin spring-forward gap and fall-back overlap), `completeOccurrence` (current: copy fields and tags,
    advance, COUNT decrement, exdates pruned, done subtasks reopened; virtual: copy + exdate; last: plain
    completion with subtasks), `skipOccurrence`, `detachOccurrence` (virtual, current, last), `endBefore`,
    `setRepeat` (undated → today, snap, exdates cleared, completion refused for BY rules, clear), presets;
  - `model/schedule` / `model/backlog` / `model/task` — the repeat paths when clearing a date / going into the
    backlog; `canNest` refuses a repeating child;
  - `model/calendar` — `occurrenceItems` (all-day, multi-day bars across the window, timed in the device zone
    vs `tz`, keys `id/date`, no duplicates with the own list, completion mode none), `dayItems` items carry
    `task` / `occ`, `mergeHeader` keeps two occurrences of one series;
  - commands (`defs.test.ts`, real registry over the fake engine): every row of §5.1 — `x` on a selected virtual
    occurrence (copy, exdate, selection on the copy, notice, one `undo()` removes the copy and the exdate),
    `x` on a series row (advance), `task.setSchedule` with an occurrence (detach), `shift+→` on an occurrence
    three times (the detach is one undo entry, the two moves of the copy a second), presets with an occurrence, `task.delete`
    on a series → `ask` → each scope (and cancel), `task.deleteRepeat` undo, `task.setRepeat` (variants and
    titles, unavailable cases, the session coalescing, a backlog task taken out), `task.detachOccurrence` opens
    the copy, stale occurrence args unavailable, `taskMenuEntries` with an occurrence;
  - `lib/sync` — the `repeat` index and `repeatingTasks()` reactivity (a rule set / cleared re-runs a reader;
    a title change does not).
- **Browser (Vitest browser mode, Chromium and WebKit):** `Calendar` (a weekly series shows faded cards with the
  icon in a week; a click on a virtual card opens the editor with its occurrence; its checkbox completes it;
  `j` / `k` walk occurrences; the selected key's outline); `Gestures` (a drag of a virtual card detaches it: one
  `task.setSchedule` with the occurrence; a drag of the current occurrence does the same); `SchedulePanel` with
  `RepeatSection` (each preset writes its rule; Custom weekly toggles; Ends after N; Completion hides weekdays;
  the preview; the Clear note); `TaskEditor` (the chip label and icon, the occurrence line, the ⋯ entries);
  `TaskRow` (the icon); `ConfirmHost` `ask` (three choices, focus, Esc); `TaskEditorHost` (the lazy editor's
  loading state, the anchor at the occurrence's card).
- **e2e (Playwright `auth`; `auth-webkit` for `repeat.spec.ts`):** `repeat.spec.ts` — Weekly from the date
  panel shows the series in the week view (current + faded future, icons), the sidebar shows it once with the
  icon; checking the current card leaves a done copy on its day and moves the series (notice with the next
  date), `⌘Z` restores both; checking a future card leaves a copy there; dragging a future card moves only it;
  `⌫` on a future card → "All future recurrences" ends the series there, `⌘Z`; "Only this recurrence" and "All
  unfinished recurrences"; Skip from the editor's ⋯; Custom every 2 weeks on Mon and Thu with After 4 times
  shows exactly 3 future occurrences; Completion mode shows no future cards and completing late moves the start
  to today plus the interval; `⌘K` "Repeat: Daily" on an undated task dates it today; `b` on a series clears
  its repeat (and `⌘Z` brings it back); a series in `Europe/Berlin` across the end of October keeps 09:00
  (context `timezoneId`); a second browser context sees the same occurrences (sync); a reload keeps them
  (IndexedDB).
- **Existing tests updated:** every `UiPorts` fake (`ask`, `select`), the calendar's item fixtures (`task`),
  `Selection` fixtures, the convergence generator, the protocol version tests, `check-entry` cases, the editor
  host tests (the lazy editor), `editor.spec.ts` / `schedule.spec.ts` / `subtasks.spec.ts` / `tags.spec.ts`
  only for timing (the editor waits for its chunk at most once).

### 11.2 Budgets (foundation §12.1; client budgets on the production runtime, ADR 0009)

| Budget | Target | Where |
|---|---|---|
| `x` on a selected series card, 10 000 tasks (50 series) → next paint | ≤ 16 ms p95 | `repeat-budget.spec.ts` (Chromium, production build; the `x` method of `selection-budget.spec.ts`) |
| Week view with 500 tasks and 50 series (10 daily, 20 weekly, 20 monthly / yearly) → the existing calendar budgets (drag frames, zoom, `t`, commit) | unchanged targets | `calendar-budget.spec.ts` (a series seed added) |
| `occurrenceItems` for one day, 200 series | ≤ 0.5 ms p95 | `model/calendar.budget.test.ts` |
| One series changed → every rendered day's occurrence list re-derived (21 days, 200 series) | ≤ 4 ms p95 | same |
| `futureOccurrences` for 200 series over a 21-day window | ≤ 2 ms p95 | `model/repeat.budget.test.ts` |
| `nextDate` worst case (yearly 29 Feb, interval 4, 1 000 calls) | ≤ 1 ms p95 per 100 calls | `model/recurrence.budget.test.ts` |
| Warm start | unchanged (≤ 500 ms) | existing |
| App shell | ≤ 150 KB gz; **M5b target ≤ 149.5**, stop at 149.8 (148.994 before) | size-limit, §12 |
| `task-editor` chunk | ≤ 12 KB gz (new) | size-limit |
| `list-picker` chunk | ≤ 3 KB gz (new) | size-limit |
| Editor (TipTap), palette, sidebar search, trash, settings, auth, worker chunks | unchanged limits | size-limit |

## 12. Shell budget

- **Before:** 148,994 B gz (F9). **Budget:** 150 KB. **M5b target:** ≤ 149.5 KB; any task whose build crosses
  **149.5 KB** applies the reserve levers below before it commits; above **149.8 KB** it stops and reports.
- **What leaves the shell first (Task 1, A25):** `TaskEditor` 1.69, `TagField` 1.04, `MonthGrid` 0.98 (then
  shared only by the lazy palette and the lazy editor), `SchedulePanel` 0.87, `TimeField` 0.85, `SubtaskList`
  0.55 → `task-editor`; `ListPicker` 0.58 → `list-picker`; `CodeStep` 0.45 out of the barrel. Every one of them must also leave its
  barrel (`widgets/index.ts`: `TaskEditor`, `ListPicker`, `CodeStep`; `ui/index.ts`: `MonthGrid`, `TimeField`),
  or it stays in the shell (§13). **≈ −7.0 KB by the sourcemap estimate.** M5a's Task 1 measured more than its
  estimate (−4.64 KB against ≈ 3.9), but separately compressed code can also lose shared context: expect
  **−6 to −8 KB**, so Task 1 ends near **141–143 KB**.
- **Estimate of what M5b adds to the shell** (gz; M5a's estimates of new code ran ≈ 45 % low, so read these as a
  floor): proto fields and the enum ≈ 0.15; the `repeat` index ≈ 0.1; `core/time` helpers ≈ 0.05;
  `model/recurrence` ≈ 1.2; `model/repeat` ≈ 1.3; the schedule / backlog / task changes ≈ 0.1; `occurrenceItems`
  and the item fields ≈ 0.4; the calendar feature (keys, occurrence plumbing, the faded look, the icon, gestures)
  ≈ 0.6; commands ≈ 1.1; `app` (the `ask` and `select` ports, the editor port's occurrence, two chunk hosts, the
  selection guard) ≈ 0.5; `TaskRow` icon and menu entries ≈ 0.1; the icon path ≈ 0.08. **Gross ≈ 5.7 KB
  (≈ 8.3 KB if it runs 45 % over).**
- **Net ≈ −2.3 to +2.3 KB (central ≈ 0) → ≈ 146.7–151.3 KB before any reserve lever; expected ≈ 148–149.5 KB.**
  The upper end is why the reserve levers below are part of the plan, not a hope: Task 1's figure is recorded,
  every later task records its own, and the first one above 149.5 KB takes levers in order until it is under.
  Lazy: the repeat section, the editor's chip label and occurrence line, the date panel (`repeatLabel` itself is
  shell: the palette titles use it).
- **Reserve levers** (in this order; ≈ 2.6 KB together): (1) the sidebar tree keys behind the first arrow key
  (≈ 0.3–0.5 KB; `nextTaskRow` stays for `j` / `k`); (2) `TagGroupRow` behind the Tag grouping (≈ 0.7 KB;
  sourcemap estimate); (3) the calendar's `Draft` behind the first empty-slot click or hold, preloaded at idle
  (≈ 0.5 KB); (4) the account actions only the settings screen uses (change password, link, unlink, delete)
  out of `model/account.svelte.ts` into a module the `account.*` effects import dynamically (≈ 1.0 KB, the
  largest and most invasive: last); (5) the delete question's texts built in `ConfirmHost` from a scope code
  (≈ 0.1). Each is one small task of the Task 1 pattern; the controller dispatches it (Sonnet) when a figure
  crosses 149.5 KB.

## 13. Layering and files

- **Web:** new files `model/recurrence.ts`, `model/repeat.ts` (+ tests, budget tests),
  `widgets/schedule/RepeatSection.svelte` (+ browser test), `widgets/task-editor.ts` (the lazy facade: exports
  `TaskEditor`), `widgets/list-picker.ts` (exports `ListPicker`), `app/task-editor-chunk.ts`,
  `app/list-picker-chunk.ts`; `widgets/index.ts` drops `TaskEditor`, `ListPicker` and `CodeStep` (the auth and
  account screens import `widgets/CodeStep.svelte` directly), and `ui/index.ts` drops `MonthGrid` and
  `TimeField` (`SchedulePanel` and the palette's `DatePicker` import them by path): a Svelte component
  module has top-level side effects (event delegation), so a barrel re-export keeps it in the shell even
  when nothing there uses it (the `CodeStep` lesson of M5a). No `scripts/layers.mjs` change
  (`widgets/schedule/` is inside `widgets`). `vite.config.ts` names `task-editor` and `list-picker`;
  `.size-limit.json` gains both; `scripts/check-entry.mjs` fails when `TaskEditor`, `SchedulePanel`,
  `RepeatSection`, `TagField`, `SubtaskList`, `TimeField`, `MonthGrid` or `ListPicker` are in the entry chunks.
  `proto/testdata/recurrence/{parse,expand}.json` (the shared corpus).
- **Server:** a new package `internal/planner/recurrence` → `layering.Blocks["planner"]` and the generated
  depguard region; migration `00011_task_repeat.sql`; `planner/task`, `sync/entity/task.go`,
  `platform/db/queries/task.sql`, `sync/protocol`.
- Every touched `AGENTS.md` in the same commit as its change: `proto`, `server/internal/{planner,sync}`,
  `server/internal/platform/db`, `lib/core`, `lib/sync`, `lib/model`, `lib/commands`, `lib/widgets`, `lib/ui`,
  `features/calendar`, `features/auth`, `features/account`, `app`, `web/AGENTS.md` (the chunk list).

## 14. Carried items and where they land

| Item | Where |
|---|---|
| Foundation §2.3 presets and modes, §5.1 fields, §5.2 rules, §9.4 "expanded only for the rendered range" | here |
| M5a §12's lever "the editor's `SchedulePanel` behind its date chip (a larger refactor, M5b)" | here, widened to the whole task editor (A25) |
| HANDOFF reserve levers (`CodeStep` out of the barrel; lazy tree keys) | `CodeStep` here; tree keys stay a reserve lever (§12) |
| Reminders for occurrences, the server's expansion (foundation §10.4) | M5c, with the corpus and the mapping of §7.4 |
| Repeating subtasks; "this and all following" series split; a series link on copies; repeat marks in search | later (A6, A18, A31, A33) |
| M4c brainstorm candidates (`#tag` quick add, resize by keys, list reorder by keys, multi-selection, a roving tree) | not M5b: they stay in HANDOFF |

## 15. Definition of done

- Everything in §4–§9 is implemented; the tests and budgets of §11 are green; `make check` is green.
- The shell is ≤ 149.5 KB gz (hard stop 149.8); `task-editor` ≤ 12 KB and `list-picker` ≤ 3 KB, and
  `check-entry` keeps them out of the entry chunks.
- ADR 0017 is accepted by the owner or stays "proposed"; foundation §2.1, §2.3, §5.1, §5.2, §6.8, §7.1, §9.4,
  §10.4 and ADR 0015 point to it; root `AGENTS.md`'s status line is updated.
- Every touched `AGENTS.md`, this spec's status, the plan's as-built section and `docs/HANDOFF.md` are updated.
- The owner has tried, in Chrome and Safari: a weekly and a custom series in the date panel and from `⌘K`,
  completing the current and a future occurrence, dragging a future occurrence, the three delete scopes, Skip,
  completion mode, and a series across a DST change (may be deferred to the owner's morning check, as M4b's,
  M4c's and M5a's were).

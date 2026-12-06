# Won't do — closing a task without doing it

Brainstormed with the owner in chat on 2026-11-22. This is the full design (a project: proto, server, client).
**Status:** done, on `main` (merge `6adbf63`, 2026-11-22; [plan + as-built](../plans/2026-11-22-wont-do.md#as-built-deviations), ADR 0035; the shell budget 176 KB gz, ADR 0036).
Decisions marked **(owner)** are the owner's. **(proposed, owner kept)** marks the agent's proposals that the owner
saw in the chat and did not correct. **[agent]** marks calls made while writing, for the owner to check.

## 1. Intent

todopia can close a task one way only: done. Some tasks are not done and never will be — the plan changed, the
idea died, the moment passed. Today they either stay open forever (inflating the lists, the day ring and Inbox) or
get ticked as done, which lies: the owner reviews a week by the colours of its done tasks on the calendar
([done tasks keep their colour](../HANDOFF.md)). TickTick has **Won't Do** for this; the owner uses it (208 of the
4 577 tasks in the owner's own TickTick backup are "Abandoned").

Won't do is wanted for itself **(owner)** and is the first step of the TickTick import (brainstormed the same day,
paused for this): an imported "Abandoned" task becomes a won't-do task instead of being skipped or faked as done.

## 2. Goals, non-goals, anti-goals

**Goals**

- A task can be marked **won't do**: it leaves the open tasks, is not counted as done, and stays in the history on
  its day **(owner)**.
- It is a new task status `wont_do` **(owner: approach 1 of §3)**.
- On the calendar a won't-do task stays on its day, **pale and grey, with ✕ in its checkbox (owner)** — visibly not a
  done task, whose list colour the week review reads.
- Marked from the task's ⋯ menu, `⌘K` and the key `shift+x` **(proposed, owner kept)**; the ✕ checkbox reopens it on
  click **(proposed, owner kept)**.
- Won't do on a parent closes its open subtasks too **(proposed, owner kept)**.
- The day progress ring leaves won't-do tasks out of its count, so a day can still close **(proposed, owner kept)**.
- On a repeating task it acts on one occurrence: a closed copy, and the series moves on — the mirror of completing an
  occurrence (M5b) **(proposed, owner kept)**.
- It is not an achievement: no sparks, no sound, no flash, no day-closed fanfare **(proposed, owner kept)**.

**Non-goals**

- No reason or comment field ("why won't do"); the description is there for that.
- No "Won't do" view, filter or section of its own; search finds the tasks (`⌘F`, `⌘K`).
- No new button in the selection bar or anywhere on the main screen **[agent]** (the owner's "no noise").
- No change to how done works.

**Anti-goals**

- A won't-do task must never read as done: not on the calendar (colour), not in the day ring or subtask progress
  rings, not in the completion moment. (The sidebar's "Completed (N)" block holds closed tasks of both kinds, the ✕
  telling them apart, as TickTick's does — §5.4.)
- A won't-do task must never read as open: no reminders fire, it is not in "to do" counts, "Hide completed" hides it.
- No second state field: whether a task is closed and how is one field, one last-writer-wins decision (§3).

## 3. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | **A new status `wont_do`** beside `backlog / todo / done / note`; `completed_at` holds the closing time of both closed statuses | Every reader of "done" (≈ 45 web files, a handful on the server) is audited and moves to one shared "closed" predicate where it means closed; invalid states impossible by construction; the notes precedent (ADR 0030) | **chosen (owner)** |
| B | `done` plus a `resolution` field (done / won't do) | Readers of "done" keep working untouched; but the state lives in two fields: every writer of `done` must also write the resolution, and a concurrent edit or one forgetful command leaves a done task showing as won't do. ADR 0030 rejected the same shape (a `kind` beside `status`) for notes | rejected |
| C | A tag, or the trash | Not a status: history, counts and search would not know it; a trashed task is gone in 30 days | rejected |

## 4. Data and protocol

- **proto:** `TASK_STATUS_WONT_DO = 5` in `TaskStatus` (additive; `buf breaking` passes). **Protocol version 6**
  (`Version` and `MinVersion` on the server, `PROTOCOL_VERSION` on the client, together): an older client does not
  know the value and is refused with `UpgradeRequired`, as for versions 2–5.
- **Migration** (next number, `00027` when written; `00028` at the merge, main's cursor size took 00027): the `task.status` CHECK gains `'wont_do'`; the archive's partial index
  `task_archive_idx` (migration 00010, `WHERE status = 'done' AND deleted_at IS NULL`) is recreated with
  `status IN ('done', 'wont_do')`. Down: `wont_do` rows become `done` (their `completed_at` kept), then the old CHECK
  and index **[agent]** — the notes migration's precedent of keeping rows valid on the way down.
- **planner (`planner/task`):** `StatusWontDo Status = "wont_do"` and one predicate `Status.Closed()` (done or
  won't do). **`Normalize`** after the field merge: a closed task carries `completed_at`; a change from one closed
  status to the other **keeps** the existing `completed_at` **[agent]** (the moment it was closed does not move when
  "done" is corrected to "won't do"); any open status clears it, as today. A won't-do task keeps its schedule,
  reminders, repeat rule and priority, as a done task does.
- **Merges** are field-level last-writer-wins on `status`, unchanged: device A's won't do and device B's complete,
  concurrently, end as whichever arrived last; `completed_at` follows `Normalize`.
- **Server readers** move from `= 'done'` to closed:
  - the bootstrap window (`task.sql`, "live, or done within 90 days") → "live and open, or closed within 90 days";
  - the archive (`ArchivedDoneTasks`, `GET /sync/archive?kind=done`) serves closed tasks. The wire value
    `kind=done` keeps its name **[agent]** (renaming it is not additive; it now means "closed");
  - `planner/series`: a closed series has no occurrences (it skips `StatusDone` today);
  - the reminder queue already takes `status = 'todo'` only — no change, won't-do tasks never fire;
  - the dev tool `DevAgeDoneTasks` ages closed tasks.
- **Client:** `TaskStatus.WONT_DO` from the generated code; one predicate `isClosed(t)` in `model/task.ts`.

## 5. Behaviour

### 5.1 Marking and reopening

- **Command `task.toggleWontDo`** **[agent: name and titles]**: on an open task (todo or backlog) or a done task →
  `wont_do`, titled "Won't do"; on a won't-do task → reopened, titled "Reopen". Key `shift+x`
  **(proposed, owner kept)**. Not available on a note (a note has no lifecycle, ADR 0030).
- Where it appears: `⌘K` (on the selected task or the open editor's task, as other task commands) and the task's ⋯
  menu (`taskMenuEntries`: the editor's ⋯ and the sidebar row's context menu). A calendar card had no menu of its
  own; from a card it was the compact editor's ⋯ (a click on the card opens it) **[agent, builder check]**. The owner
  then asked for a right-click menu on cards and bars (2026-11-22, ADR 0023's amendment): the same entries, so Won't
  do is there too.
- **Set form** for a multi-selection (ADR 0023, one undo step per bulk action): if any live member that can be won't
  do is not won't do, all of them become won't do; else all reopen — the rule `task.toggleDone`'s set form uses.
  Notes in a mixed selection are skipped.
- **The checkbox and `x` on a won't-do task reopen it** **(proposed, owner kept)** — the checkbox's action on any
  closed task. `x` (`task.toggleDone`) on a won't-do task is titled "Reopen" **[agent]**; marking it done from
  won't do takes two steps (reopen, complete) or `shift+x` then `x` — rare enough not to need a third title.
- **Reopen** returns the task to the status it would get today when un-done: `todo`, or `backlog` under a backlog
  parent (`openStatusUnder`, M5a A9). Its date stays.
- One undo step per action; the runner computes the inverse as for every command (ADR 0004).
- Wherever completing a task makes it leave the surface the user is on (for example a sidebar list with "Hide
  completed" on) and shows a notice, won't do does the same with its own text ("Marked won't do", Undo) **[agent]**.

### 5.2 Subtasks

- **Won't do on a parent** closes its open live subtasks too (`todo` and `backlog` → `wont_do`), parents before
  children — the mirror of `completeTree` **(proposed, owner kept)**. A done subtask stays done (it was done); a
  note subtask stays a note (notes spec §5.4).
- **Reopening a won't-do parent** changes only the parent, as reopening a done parent does today.
- **Reopening a subtask under closed ancestors** reopens the closed chain above it (`reopenUp`), treating won't do
  like done **[agent]**: an open task under a closed parent is the state reopenUp exists to prevent.
- **Subtask progress rings** (sidebar rows, cards, the editor) leave won't-do subtasks out of both numbers, as they
  leave notes out **[agent]**: "3 of 4 done" with a fourth won't do reads 3 of 3.

### 5.3 Repeating tasks

Won't do on a repeating task acts on **one occurrence**, with no "Only this / All future" question — the mirror of
completing an occurrence (M5b A16) **(proposed, owner kept)**:

- the **current** occurrence: a won't-do copy of it (the occurrence's schedule) and the series' advance; at the last
  occurrence, the task itself (with its subtree, §5.2) becomes won't do;
- a **virtual** (future) occurrence on the calendar: a won't-do copy at its date and its exdate.

The copy is made exactly as the done copy is (`copyOf`, its tags), with status `wont_do`.

### 5.4 Where a won't-do task shows

| Surface | Behaviour |
|---|---|
| Calendar cards and header bars | Stay on their day, **pale and grey, with ✕** in the checkbox **(owner)**: the surface gives way to a neutral grey while the colour edge keeps the list's hue (owner 2026-11-22: which list it came from), and the card is fainter than a done card (done is opacity 0.55 in its list colour). No strike-through **[agent]** (done cards lost theirs in UX polish 3). Gestures (move, resize, stretch, ⌥-drag copy, drag to the sidebar) work as on a done card |
| Day progress ring and "day closed" | A won't-do task counts in neither the done nor the total **(proposed, owner kept)**; the fanfare plays only after a completion (it already requires one, `app/completion-cue.ts`), so a won't do that closes the day closes the ring silently **[agent]** |
| Sidebar rows (every grouping, search results, backlog panel as a subtask) | Where a done row would be: in List mode inside the "Completed (N)" block and **counted in its N**, in the search results' "Completed" section — **as TickTick does (owner)**. It looks like a done row (muted title) with ✕ in the box **[agent]**; "Hide completed" hides it |
| List and group counts | Not counted (counts are of open tasks) |
| Task editor, compact and full | ✕ in the checkbox of the top bar; schedule, priority, reminders, repeat, tags, list stay editable as on a done task |
| Editor subtask rows | ✕ in the box; left out of the ring (§5.2) |
| `⌘K` task results, sidebar search | ✕ in place of the checkbox |
| Trash panel | ✕; restore and delete forever as today |
| Duplicate (`⌘D`, ⌥-drag) | The copy is a to-do, as a done task's copy is today (`copyStatus` in `model/duplicate.ts`) **[agent, builder check]** |
| Reminders | None fire (the server queue takes open tasks only); the editor's reminders section behaves as on a done task |

The ✕ is drawn inside the checkbox's box and inherits every shape token a theme sets on the checkbox
(`--radius-check`, `--radius-control`, Halloween's `--ring-*`, …) **[agent]**, so no theme shows a default leftover.

### 5.5 Search and the archive

Won't-do tasks are searchable like done ones. The search index's "done" flag (used for display and ranking) becomes
"closed" with the kind kept for the ✕ mark **[agent]**. Old won't-do tasks (closed > 90 days ago) live in the device
archive with old done tasks (ADR 0014), so the warm start does not grow with them.

## 6. Constraints

1. Root `AGENTS.md` invariants hold: `task.toggleWontDo` is a command returning mutations (one per task; the
   occurrence form as `completeOccurrence`), no store write outside the engine, one undo step per action.
2. **Shell budget.** The shell is at about 173.95 of 175 KB gz. Won't do adds a command, a mark and branches. The
   builder measures it and keeps what it can out of the shell (the toggle step in a lazy chunk preloaded at idle, as
   convert and duplicate are); a budget raise is the owner's decision, raised only if it still crosses.
3. Performance budgets (spec §12.1) unchanged; nothing here runs per frame.
4. `proto/` additive; `buf breaking` passes; protocol 6 on both sides in the same change.
5. Every touched block / feature `AGENTS.md` updated in the same commit. **ADR 0035** records the status, the
   closed predicate, `completed_at` as the closing time, the protocol bump and `kind=done` meaning closed (amends
   foundation §5.1 and §6.2, ADR 0014 and ADR 0030's status list). Root `AGENTS.md` product line gains `wont_do`.

## 7. Testing

- **Server:** `Normalize` cases (closed ⇒ `completed_at`; done ↔ won't do keeps it; reopen clears) — unit; the
  CHECK accepts `wont_do`; the bootstrap includes a won't-do task closed within 90 days and leaves an older one to the
  archive; the archive serves it; the series expander skips a closed series; the reminder queue ignores a won't-do
  task (integration); a convergence case for concurrent won't do vs complete and won't do vs reopen.
- **Client, unit:** `task.toggleWontDo` and its inverse from todo, backlog (and under a backlog parent), done and
  won't do; the set form with a mixed selection including notes; the subtree rule (§5.2) and reopenUp; the
  occurrence forms (current, virtual, last); `x` and the checkbox on a won't-do task; counts, subtask rings and the
  day ring leave won't-do out; not available on a note.
- **e2e:** mark a sidebar task won't do with `shift+x` → ✕, the count drops, undo restores; mark a calendar card
  won't do from its compact editor's ⋯ → it stays on its day with the won't-do look (asserted through its state attribute and
  tokens, never a colour literal — root `AGENTS.md` "Tests that survive design changes"), the day ring's total drops;
  click its ✕ → reopened; a won't-do task round-trips through a reload and a second device.

## 8. Left to the builder

- The audit of every status reader (≈ 45 web files read `TaskStatus.DONE` or a `done` flag; the server ones are
  listed in §4): each becomes `isClosed`, stays `done`-only (the completion moment, "done" counts), or gains a
  won't-do branch (the ✕). None may treat won't do as open or as done by accident.
- The exact grey, opacity and ✕ glyph of the won't-do look, as theme tokens (the owner tunes them on localhost);
  where the command sits in each ⋯ menu.
- The wording of the notice and the command titles beyond §5.1.
- Whether the toggle step needs a lazy chunk (§6.2).
- The shape of `isClosed` / `Status.Closed()` and the search document's field.

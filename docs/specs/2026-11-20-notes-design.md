# Notes — a task without a checkbox

Extended by [one kind of note](2027-01-01-one-note-design.md) (ADR 0102): a way to make notes, a pin, a page of cards.

Brainstormed with the owner in chat on 2026-11-20. This is the full design (a project: proto, server, client).
Decisions marked **(owner)** are the owner's; **[agent]** marks calls made while writing, for the owner to check.

## 1. Intent

todopia has only tasks. Some of what the owner keeps as tasks is not something to do: a phrase worth
keeping ("так толсто, что даже тонко"), a reference list ("Список для чтения", "Бизнес идеи"), thoughts for a
video. As tasks they carry a checkbox that is never meant to be ticked, inflate the counts and make Inbox
impossible to empty. A **note** is the same row without a lifecycle: kept in a list as long as it is useful,
never "done".

## 2. Goals, non-goals, anti-goals

**Goals**

- A note is a task with status `note` **(owner: the cheap path — the same entity, not a new one)**. It lives in
  the same lists, nests the same way, has a title, a markdown description, attachments, tags, a cover, goes to
  the trash, shows in search, duplicates.
- It shows a note mark (the checkbox's rounded box with two lines and a folded corner, after TickTick's — the owner's pick 2026-11-21; first Feather `file-text`) where a task shows its checkbox, in every place a task row appears
  outside the calendar.
- A task becomes a note and back by **Convert to note** / **Convert to task** — the only way to make a note
  **(owner)**.

**Non-goals (v1 of notes)**

- **No date** **(owner: "never moved a note to a date"; reversible later)**: a note has no schedule, so no
  reminders, no repeat, and it never shows on the calendar.
- **No creation path of its own (owner)**: no "Add note" in the sidebar, no `n`, no "New note" in `⌘K`. A note
  starts life as a task and is converted.
- **No drag to the calendar (owner)**: a note dragged from the sidebar over the calendar finds no drop zone.
- No priority (the flag is hidden; see §5.3).
- No archive for notes: they are never done, so every live note is in the bootstrap (§6.4).
- No pinning, folders, nested pages, backlinks — none of a notes app.

**Anti-goals**

- Notes must not add chrome: no new rows, buttons or sections on the main screen **(owner: "I don't want
  noise")**. The only visible change on screen is the mark replacing the checkbox on note rows.
- The calendar's code must not learn about notes beyond refusing them as a drop.
- A note must never be counted as an open task (list counts, subtask progress, day progress, "hide completed").

## 3. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | **A task with status `note`** | One enum value; "a note is never done or in the backlog" holds by construction; filters on `status === todo` already leave notes out | **chosen [agent]** |
| B | A task with a separate `kind` field (`task` / `note`) | Allows invalid pairs (note + done, note + backlog) that need a rule; every `todo` filter must also check `kind` | rejected |
| C | A new `note` entity | Its own sync kind, store map, commands, search documents, trash and attachment ownership — the most work, and conversion would be a delete + create | rejected **(owner: the cheap path)** |

Within A, notes with dates (as TickTick has them) were weighed and left out for now **(owner)**: they would put a
second kind of card into the calendar (no checkbox, excluded from the day ring and "day closed", no repeat),
which is the most expensive part of the app. Lifting "note ⇒ no schedule" later needs no migration.

## 4. Data and protocol

- `proto`: `TASK_STATUS_NOTE = 4` in `TaskStatus` (additive; `buf breaking` passes). **Protocol version 5**:
  older clients do not know the value and are refused with `UpgradeRequired`, as for versions 2–4.
- Migration `000NN`: the `task.status` CHECK gains `'note'`.
- **Invariant, enforced by `planner.Normalize` after the field-level merge** (beside the backlog rule of
  foundation §6.4): `status = note ⇒ schedule_kind = none, rrule = '', exdates = [], reminders = [],
  completed_at = null, priority = 0, header_sort_key = ''`.
  - A merge that produces a note **with a schedule** (device A converts, device B sets a date concurrently)
    becomes `todo` and keeps the schedule — the backlog rule's precedent: a date is never silently lost
    **[agent]**.
  - A merge that produces a note with a priority, `completed_at` or a stray field of the list above clears that
    field **[agent]**.
  - Normalization results are part of the emitted change, as today.
- A subtask may be a note and a note may have subtasks of either status; no structural rule is added (a note
  under a done or backlog parent is a valid state, not one to prevent). How subtree actions treat a note
  subtask is §5.4.
- Server consumers of status keep working: the bootstrap's "live, or done within 90 days" includes every live
  note; the archive (`status = 'done'`) never sees one; the reminder queue and the series expander see no
  schedule.

## 5. Behaviour

### 5.1 Convert

- Commands `task.toNote` ("Convert to note") and `task.toTask` ("Convert to task"), each with a set form for a
  multi-selection (ADR 0023: one undo step per bulk action). No shortcut **[agent]**: rare actions, and the owner
  wants no new noise.
- Where they appear: `⌘K` (on the selected task, or the open editor's task, as other task commands), the task's
  ⋯ menu (editor and sidebar row context menu). Each menu shows the one that applies.
- **To note** from any status: status `note` and every field of the §4 invariant cleared in the same mutation.
  So a scheduled task loses its date, reminders and repeat; a done task stops being done; a backlog task leaves
  the backlog panel for its list. One undo step restores all of it.
  - A repeating task: the whole series becomes one note **[agent]** (no "Only this / All future" question —
    the note has no occurrences). Its exdates are cleared with the rule.
  - Its subtasks are untouched.
  - A backlog task's backlog subtree leaves the backlog with it (as `fromBacklog` does today), so no backlog
    task is left under a note **[agent]**.
  - When the converted task disappears from the surface the user is on, a notice says "Converted to a note"
    with Undo **[agent]**: from the calendar (a card's menu, `⌘K` on a calendar selection, or the **compact
    editor opened on a card** — that editor closes, since the card it hangs from is gone) and from the backlog
    panel. Converting in the sidebar or in the full editor shows no notice: the mark changes in place and the
    full editor stays open on the note.
- **To task**: status `todo`, nothing else changes (no date; the row stays where it is). Under a backlog parent
  it becomes `backlog` instead, by the existing rule for a task opened under a backlog parent (`openStatusUnder`,
  M5a A9) **[agent]**.

### 5.2 Where a note shows

| Surface | Behaviour |
|---|---|
| Sidebar rows (List / Tag / Priority grouping, search results; in the backlog panel only as a subtask, §5.4) | The note mark in the checkbox's place, not clickable; ordering, drag between lists, nesting, multi-select, ⌥-drag copy as today |
| List and group counts | Count tasks only |
| "Hide completed" | Unaffected (a note is never done) |
| Task editor, compact and full | The top bar shows the note mark in the checkbox's place; no schedule chip, no priority flag, no reminders, no repeat; the title, description, attachments, tags, list, cover, subtasks and ⋯ stay |
| Editor subtask rows | A subtask that is a note shows the mark; subtask progress rings count tasks only |
| `⌘K` task results, sidebar search | The mark in place of the checkbox; Enter opens the editor |
| Trash panel | The mark; restore and delete forever as today |
| Calendar | Never shows a note; a note dragged over it finds no drop zone (as a repeating task over the sidebar today) |
| Duplicate (`⌘D`, ⌥-drag) | The copy is a note |

### 5.3 Commands that do not apply to a note

`task.toggleDone` (`x`, `Enter`/`Space` on the checkbox), `task.toggleBacklog` (`b`), `task.setPriority`
(`1 2 3 0`), `task.setSchedule` / `schedulePreset`, `task.setReminders`, `task.setRepeat`, the occurrence
commands, `task.shift` (`shift+arrows` on the calendar) and `task.headerMove`: **not available** on a note — the
palette hides them, their keys do nothing, and their set forms skip notes in a mixed selection **[agent]**. Under
Priority grouping a note sits in "No priority".

### 5.4 A note inside a subtree **[agent]**

One rule: **a note subtask follows its parent and keeps being a note.** Subtree actions never change a note's
status, and a note shows wherever its parent's subtree shows.

| Action / view | A note subtask |
|---|---|
| Completing the parent (`completeTree`) | Skipped: it stays a note. It shows where the done parent's subtree shows (hidden with it under "hide completed"; in the editor and search always) |
| Reopening the parent | Untouched |
| `b` on the parent (`toBacklog`) / back (`fromBacklog`) | Skipped (status stays `note`), but it travels with the subtree: in the backlog panel it shows as a child row of its backlog parent. A note is never a backlog **root** |
| Converting a backlog subtask to a note | It stays under its backlog parent and shows there in the backlog panel |
| "Hide scheduled" (`hiddenInSidebar`) | A note child does **not** keep a scheduled parent visible (only an open task child does); the note stays reachable from the parent's card and editor, and from search |
| Moving / trashing / restoring / duplicating the parent | Carried along, as any subtask |

### 5.5 Hide notes (owner, added 2026-11-21)

- `sidebar.toggleNotes` "Hide notes" / "Show notes": in the sidebar's ⋯ menu (View) and `⌘K` — the palette is
  the settings the owner meant, not the settings screen **(owner)**.
- Synced across devices **(owner)**: `user_settings.hide_notes` (proto field 20, migration 00025; no protocol
  bump), a display preference, not undoable (ADR 0011). Off by default.
- A hidden note hides its whole subtree, in the lists and the backlog panel, in every grouping; counts, `j`/`k`
  and the move commands' indexes follow what is listed. Search (`⌘F`, `⌘K`) still finds notes **(owner)**.
- Convert to note while notes are hidden: the row leaves, so the notice shows (and a compact editor on it
  closes) from the sidebar too; a full editor stays on the note **[agent]**.

## 6. Constraints

1. Invariants of root `AGENTS.md` hold: Convert is a command returning one mutation per task (invariants 2–4);
   no store write outside the engine.
2. **Shell budget.** The shell is at 168.16 of 169 KB gz. Notes add a mark, two commands and a few branches;
   the builder measures it, keeps the convert step out of the shell if needed (a lazy chunk, as `duplicate`),
   and raises it with the owner only if it still crosses — no silent budget change.
3. Performance budgets (spec §12.1) unchanged; nothing here runs per frame.
4. **Bootstrap growth.** Notes are never archived, so the store grows with them. Hundreds of notes are
   negligible; an "archive a note" action is the seam if that ever stops being true — not built now.
5. `proto/` additive; `buf breaking` passes; protocol bump to 5 on server and client together.
6. Every touched block / feature `AGENTS.md` updated in the same commit; an ADR records the new status, its
   invariant and the protocol bump (amends foundation §5.1 and §6.4).

## 7. Testing

- Server: `planner.Normalize` cases of §4 (unit); the merge "convert vs set date" and "convert vs set priority"
  (integration); bootstrap includes notes; the archive never returns one; the CHECK accepts `note`.
- Client: the convert commands and their inverses from every status, single and set forms, including a
  repeating task (unit); counts, progress rings and "hide completed" exclude notes (unit on the selectors);
  the commands of §5.3 unavailable on a note (unit).
- Client, §5.4: completing and backlogging a parent skip a note child; the backlog panel shows a note child
  under its parent; "hide scheduled" is not held open by a note child (unit on the model helpers).
- e2e: convert a task to a note in the sidebar → the mark replaces the checkbox, the count drops, undo restores;
  convert a scheduled task from its card's compact editor → the editor closes, the card leaves with the notice,
  undo puts it back; a
  note dragged onto the calendar is refused; a note round-trips through a reload and a second device.

## 8. Left to the builder

- The exact Feather icon and its colour (the mark should read as quieter than a checkbox; it takes the row's
  list colour as the checkbox does).
- Where the two commands live in the ⋯ menus' order.
- Whether the convert step needs a lazy chunk (§6.2).
- The audit of every `status` reader on the client and server (≈ 37 web files read `.status`), so none treats a
  note as an open task by accident.

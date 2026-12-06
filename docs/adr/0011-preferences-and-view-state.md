# ADR 0011 — Preferences and view state

- **Status:** accepted 2026-11-14 (M3a brainstorming, approved by the owner); amends decision 1
  of [ADR 0004](0004-command-results.md) ("one command = one undo step") and §5.1 / §2.1 of the
  foundation design.
- **Context:** [M3a spec](../specs/2026-11-14-m3a-calendar-grid-design.md) §5.3, §6.6, §6.7 and
  §8; [ADR 0008](0008-undo-coalescing.md); root `AGENTS.md` invariant 4.

## Context

M3a adds settings that belong to the user, not to a task: the week start, the time format and the
default task duration, plus the calendar's own view state (Day / Week / N days, N, zoom, header
height and expansion). Two questions follow. Which of them syncs? And is changing one an undo
step? The foundation spec lists every calendar setting in `user_settings` ("persisted per user")
and treats every command as one undo step; taken literally, a phone and a laptop would fight over
the zoom, and `⌘Z` would undo a preference instead of the user's last task change (an anti-goal
of M3a).

## Decision

1. **Synced preferences, per-device view state.** `user_settings` holds synced preferences only:
   `week_start`, `time_format`, `default_duration_min`. The view state (view, N, zoom, header
   expansion) lives per device in `localStorage` (`tp.calendar`) and never syncs. This amends the
   field list of foundation §5.1 and the "persisted per user" of §2.1 for zoom.
2. **Settings are not undoable.** A `data` command result may carry `undo: false`:
   `{kind: "data", mutations, undo: false}`. The runner then sends its mutations as usual (fresh
   `clientMutId`s, `engine.mutate`) but leaves the history untouched: it pushes no undo entry,
   does not clear redo, and does not end a coalescing run (ADR 0008), so a description editor
   session continues across a preference change. A reject of such a mutation rolls it back (the
   engine does it) and shows the usual notice; the runner has no entry to match it to, so it
   drops nothing from either stack. `onHistoryChange` still fires before the run like for every
   command that passed `when`.
3. **The step is still a command.** Invariant 2 stands: `settings.weekStart`,
   `settings.timeFormat` and `settings.defaultDuration` are registered commands (palette,
   settings screen), unavailable while the user's `user_settings` row has not arrived and for an
   invalid value. Only the undo bookkeeping differs.

- **Why:** the preference is a user-owned, last-writer-wins value with no useful "undo" (the
  settings screen shows the current value and any other value is one click away), and routing
  it through the runner keeps every data change a mutation through the sync engine (invariant 3)
  instead of a second write path.
- **Cost:** a data result has two behaviours (undoable by default, `undo: false` opt-out), and
  the inverse of a settings UPDATE is computed by nobody; `invert.ts` knows the kind (its
  `PreImage` reads `userSettings`) only so a future caller that wants an inverse gets a correct
  one.

## Consequences

- Invariant 4 in root `AGENTS.md` reads "one command = one undo step, except consecutive runs
  with the same coalesce key, which share one (ADR 0008); a preference change is no undo step
  (ADR 0011)". Foundation §6.7 and §8.2 point here (updated with the M3a documentation pass).
- `Commands.canUndo` / `canRedo` and the stacks never change for a preference: the earlier step
  stays undoable with `⌘Z`. An open "Undo" notice of that step is dismissed, as it is by any
  command (`onHistoryChange` fires before the run).
- Any later per-user synced preference reuses `undo: false`; per-device view state stays out of
  the sync engine and out of the command history, behind the `CalendarView` port that `app`
  implements.
- *(M5c takes the `timezone` seam: `user_settings.timezone` is a synced preference, `undo: false`, written by
  `settings.timeZone` — by the settings screen and automatically by a browser with notifications on — and read by
  the server for all-day reminders; the default reminders are two more such preferences —
  [ADR 0018](0018-reminders-server-expansion-and-push.md).)*
- **Addendum (Title case, owner polish round 1):** `user_settings` gains `title_case` (bool, default false,
  proto field 12, migration `00013`) and the command `settings.titleCase {on}` (`undo: false`, like the
  others). It is a display preference: the client mirrors it into `data-title-case` on `<html>` and one CSS
  rule capitalizes every `[data-task-title]`; no title is ever rewritten, so there is nothing to convert or
  conflict on across devices.
- **Addendum (Hide completed, owner polish round 2):** `user_settings` gains `hide_completed` (bool, default
  false, proto field 13, migration `00015`; 00014 belongs to the unmerged task-cover branch) and the void command
  `sidebar.toggleCompleted` (`undo: false`, titled by what it will do, in the sidebar's ⋯ menu and `⌘K`). It is a
  display preference read by the sidebar's rows: no list shows its "Completed" block; search, the calendar and the
  data are unchanged. Synced, not per-device view state, by the owner's choice: an aesthetic preference follows
  the user like Title case (the neighbouring "hide scheduled" filter stays per device, `tp.sidebar`).
- **Addendum (Completion sound, owner polish round 2):** `user_settings` gains `completion_sound` (enum
  `CompletionSound`: `UNSPECIFIED` = 0, read as Bubble by clients, `BUBBLE` = 1, the default, `GLASS` = 2, `OFF` = 3; the server refuses
  `UNSPECIFIED` and values above 3 on update; proto field 14, migration `00016`; 00012 and 00014
  still belong to unmerged branches) and the command `settings.completionSound {sound}` (`undo: false`, titled
  "Completion sound: Bubble / Glass / Off", one `⌘K` variant each, a `Segmented` in the settings screen). Unlike
  the other preferences it has a side effect besides the row: choosing Bubble or Glass previews the sound
  (`UiPorts.previewSound`), the current one too, so `⌘K` can replay it; Off is silent. It is synced like Title case
  (the choice follows the user), but what it controls is local: a completion on another device plays nothing
  here, the sound belongs to the device where the user pressed the key. `task.toggleDone` plays it through
  `UiPorts.completed`, which also marks the task celebrating for the checkbox's flash. The synth is a lazy chunk.

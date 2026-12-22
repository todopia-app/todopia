# ADR 0025 — Duplicate tasks; ⌥ copies, ⌘ fine-snaps

- **Status:** proposed 2026-11-19 (the owner chose "⌥ + drag = a copy" and approved the spec with "all ok, do it";
  the agent's decisions, marked D1–D18 in the spec, await the owner's review). Amends decision 7 of
  [ADR 0012](0012-calendar-gestures.md).
- **Context:** [duplicate tasks spec](../specs/2026-11-19-duplicate-design.md) §1–§8 and its
  [plan](../plans/2026-11-19-duplicate.md); [ADR 0012](0012-calendar-gestures.md) (calendar gestures),
  [ADR 0021](0021-header-order.md) (header keys), [ADR 0022](0022-attachments.md) (attachment references),
  [ADR 0023](0023-multi-selection.md) (set forms, group drags), [ADR 0024](0024-shell-budget-165-kb.md) (the shell);
  root `AGENTS.md` invariants 2–6 and 12.

## Context

The owner wants to duplicate tasks, and chose the macOS convention for it (Finder, Figma, Keynote): dragging a
calendar card, a header bar or a sidebar row with ⌥ held leaves the original in place and drops a copy where it is
released; with a selected set, the whole set is copied.

Until now neither drag layer gave ⌥ any meaning except one: in the calendar `Alt` turned the 15-minute snap off for
one-minute steps (ADR 0012 decision 7, `snap: !altKey`). One key cannot mean both. A copy builder existed for one case
only — `model/repeat` `copyOf`, a repeat occurrence's copy without subtasks — and nothing copied a subtree.

## Decision

1. **One command, two forms.** `task.duplicate` has a plain form (`Subject` / `{items}`: the key `mod+d`, `⌘K`, the
   task and set menus) and a drop form (`{items, to}`: every ⌥-drop). **A copy drop is the move's result applied to a
   fresh copy** — the target decides the copy's list, parent, position, priority, tags and schedule as it would for a
   move; the original stays as it was. One run = one `data` result = one undo step, never coalesced.
2. **What a copy carries** (spec §4.2–§4.3; `model/duplicate` `copyTree`): fresh UUIDv7 ids for the copy and every
   live subtask (depth and sibling order kept, parents first), `task_tag` links by UUIDv5 of the new pairs; the
   title, description, priority, cover, live tags, schedule, header key and reminders of the original (a schedule of
   another kind converts the reminders as `setSchedule` would). **Never a repeat rule**: a series' occurrence copies as
   a one-off at its schedule, and the series is not touched. **Statuses:** done copies to-do; backlog stays backlog
   (a backlog subtask under a to-do parent too); under a backlog parent every copy is backlog, undated, with no
   reminders; a copy that gets a date leaves the backlog with its subtree; a done parent chain above an open copy
   reopens in the same step. The original is never written — except a sort-key rebalance of the copy's new siblings
   (ADR 0006) and that reopened chain.
3. **A copy shares the original's attachment files.** The description is copied verbatim, so every `att:` reference
   (with its `?w=` size) points at the same attachment; no attachment row is created and no bytes are copied. The
   server records the copy's references from its CREATE (ADR 0022 A3), which already counts quota once and re-homes a
   file when the original is deleted forever (A8).
4. **⌥ with a mouse makes a drag a copy**, in every task drag (calendar cards and bars, a group of a set, sidebar
   rows, search results, the editor's subtask list, sidebar → calendar, calendar → sidebar). Pressing or releasing ⌥
   mid-drag switches copy ↔ move at once, without moving the pointer; the pointer is the theme's arrow with a plus (`--cursor-copy`; until 2026-12-22 the ghost
   showed a "+" badge, "+N" for a set);
   the sources stay in place, undimmed. A copy may drop wherever the move may, plus its own place and a repeating task
   off the calendar; never inside its original's subtree (`canNest`), and a done card stays refused off the calendar
   (as its move is: spec D16). Touch and pen never copy (the command covers
   them); resize, stretch and draw ignore ⌥.
5. **Amends ADR 0012 decision 7:** the snap step stays 15 minutes; the one-minute step is **⌘ (Ctrl off Apple) held
   during a calendar drag**, no longer `Alt`. A ⌘-press still toggles the selection (ADR 0023) and starts no
   gesture, so ⌘ is pressed after the drag started.

- **Rejected** (spec §3.1): ⌥ copying in moves only while keeping the one-minute step in resizes and draws — one key
  with two meanings depending on where the press landed, and a copy dragged with ⌥ would lose its snap; a copy that
  also snaps by one minute — copies landing at odd minutes. (Spec §3.2:) a copy flag on the move commands
  (`task.move {copy}`, `task.setSchedule {copy}` …) — five commands each grow a second meaning, and their inverses,
  titles and `when` split in two; new commands per surface (`task.copyTo`, `task.copyToCalendar` …) — the same builder
  behind three ids that the palette and the cheat sheet would have to hide.

## Consequences

- **ADR 0012 decision 7 is amended** (its status line points here): muscle memory for ⌥ one-minute steps is lost;
  the calendar session tracks ⌘ / Ctrl instead of `Alt`.
- **A copy shares files, it does not own copies of them.** When attachments become editable (a rename or alt text,
  ADR 0022's seam), an edit through one task shows in both; an independent copy would need a server-side object
  copy. When uploaded covers land, an `UPLOAD` cover's `ref` is a reference too, shared the same way.
- **No server, proto, migration or protocol-version change.** A duplicate is task CREATEs (parents before children,
  the server finds a parent created earlier in the same push), `task_tag` CREATEs and at most a rebalance's and a
  reopen's UPDATEs; undo is the runner's inverse (a hard delete of each created row, invariant 11).
- Commands read the store only: a done subtask that lives only in this device's archive (ADR 0014) is not copied.
- The copy's data step lives in a lazy chunk preloaded at idle (owner O1 = B; the plan's Task 2b), so the shell stays
  within [ADR 0026](0026-shell-budget-166-kb.md)'s 166 KB (ADR 0024's 165 KB, raised by the owner after Task 6); the
  command's `when`, titles, key and the ⌥ tracking stay synchronous.

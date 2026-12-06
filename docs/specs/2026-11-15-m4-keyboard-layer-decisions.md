# M4 Keyboard layer — brainstorm decisions (input to the M4a/M4b/M4c specs)

Status: brainstorm record, 2026-11-15. **Not a spec.** It records what the owner decided and
what the agent proposed, so the next agent can write the M4a spec without redoing the
brainstorm. Foundation: §2.4, §6.2, §7.4, §8 (commands, shortcuts, palette), §12.1, §13.

Legend: **[owner]** = decided by the owner; **[proposed]** = the agent's proposal, presented to
the owner without objection but not yet explicitly approved (confirm in one message before the
spec); **[finding]** = a fact checked in the code on `main` (`f337a0a`).

## 1. Scope split [owner]

M4 is split like M2 and M3:

| Step | Contents | When |
|---|---|---|
| **M4a** Command palette | Layout-independent keymap, two-key sequences, `⌘K` palette, `?` cheat sheet, the search index (worker) | now — touches neither the sidebar nor the calendar |
| **M4b** Sidebar search & archive | `/sync/archive` + device archive, `⌘F` search in the sidebar, `#tag` filter, "+ Add task" rows replacing the top input | after M3b is merged (M3b edits `Sidebar.svelte` and `widgets/drag`) |
| **M4c** Selection | Selection model and everything on it, in the sidebar and the calendar | after M4b (and M3b) |

**`g b` / `g t` (Backlog, Trash) move to M5 [owner]**, together with those views; foundation
§8.3 is amended in the M4a spec. M4 builds no Backlog or Trash view.

## 2. Findings that shape M4a [finding]

1. **Shortcuts do not work in a non-Latin layout.** `commands/keymap.ts` `canonical()` matches
   `e.key`: in the Russian layout the `C` key gives `"с"`, so `c`, `d`, `w`, `m`, `t` never fire
   (the owner types Russian). Fix in M4a: when `e.key` is a single non-ASCII character, derive
   the key from `e.code` (`KeyC` → `c`, `Digit1` → `1`). Symbol shortcuts (`?`) match the
   produced character and ignore Shift (`?` is `⇧/` on US, `⇧7` on Russian).
2. **The engine has no change feed.** `SyncEngine` exposes maps and index reads only; the search
   index needs incremental updates → add `onChange(cb)` (kind + ids of entities whose visible
   state changed, batched per apply: local mutate, delta, rebase, bootstrap). Additive API in
   `lib/sync`, documented in `sync/AGENTS.md`.
3. **Commands with arguments cannot be listed in a palette.** The registry maps ids to commands;
   `settings.weekStart {day}`, `calendar.setDays {n}`, `task.setPriority`, `sidebar.groupBy`, …
   need their argument sets enumerated → optional `variants(ctx): Args[]` on `Command`, each row
   titled by `title(ctx, args)`. This amends foundation §8.1 → **ADR 0012**.
4. The device holds done tasks completed within 90 days only (bootstrap window, M1a); search
   must cover all time [owner] → M4b archive (§4).
5. No editor shortcut collides: TipTap in `widgets/editor` binds neither `Mod-k` nor `Mod-f`.
   The keymap already passes `mod+` shortcuts inside text fields and dialogs.
6. Shell size at M3a: 126.06 KB of 150 KB gz. MiniSearch (~7 KB gz) goes into the worker chunk.

## 3. M4a design [proposed — confirm, then write the spec]

**Keymap (`lib/commands`).**
- Layout-independent matching (finding 1).
- Two-key sequences with a 1 s timeout (`g i`, `g c`; M4c adds more). Single-key rules apply:
  ignored in text fields, dialogs and menus.
- `g i` — reveal the Inbox in the sidebar (narrow: show the lists pane; from settings: go home
  first). Reconcile with the existing `nav.home` ("Go to Inbox"). `g c` — go to the calendar
  (narrow: the calendar pane; wide: focus the calendar).

**Palette `⌘K` (`app.palette`, "Command palette").**
- A centred overlay (`[role=dialog]`); full-screen below 768 px. A visible top-bar button
  ("Search or run a command", hint `⌘K`) is the entry point on touch devices.
- Fixed section order **Commands → Lists → Tasks** (tasks come from the worker a frame later and
  are appended, never reorder what is shown). Empty query: recent items first (per-device
  history, `localStorage`, wrapped in try/catch).
- Commands and lists: fuzzy match on the main thread, same frame. Internal and unavailable
  commands are hidden (as `CommandMenu` does). Each row shows the shortcut (`formatShortcut`).
- Choosing: a command runs; a list is revealed in the sidebar (expand ancestors, scroll, make it
  the target list; needs a reveal command over the `SidebarView` port); a task opens the editor
  (`task.open`).
- Commands with variants (ADR 0012) appear as their own rows ("Week starts on Monday", "3 days
  view", "Priority: High", "Group by tag"…), so a word finds the row directly.
- Task context without a selection (M4c): while the task editor is open, the palette also offers
  that task's commands (priority, move to list, complete, delete, date). The editor must survive
  the palette opening over it.
- Tags are not in the palette: in M4b a tag becomes a `#tag` filter in the sidebar search.

**Cheat sheet `?` (`app.shortcuts`).** A dialog of every command with a shortcut, grouped
(General, Navigation, Calendar, Tasks — by id prefix), built from the registry; also reachable
from the palette.

**Search index (`lib/search`, new module; add it to the layering table — rank 3 beside `model`
is the proposal).**
- MiniSearch in a Web Worker (foundation §7.4). Fields: title, description (markdown reduced to
  plain text), tag names. Prefix search plus fuzzy for longer terms. Normalization: lower case,
  NFD with combining marks stripped (ё = е; й = и accepted).
- Fed by `engine.onChange` (finding 2); a tag rename re-indexes its tasks. The first load is posted
  in chunks during idle time (no long task). Trashed tasks are not indexed.
- The worker answers ids, scores and matched terms; the UI reads the entities from the engine.
- Budgets (§12.1): query < 10 ms on 10 000 tasks (in the worker, a budget test); palette open →
  paint ≤ 16 ms p95; typing → command rows in the same frame.

**Other M4a items:** amend foundation §8.3 (`g b`/`g t` → M5); every new command has a title;
e2e for `⌘K`, `?`, `g i`, a Russian-layout shortcut (dispatch a key event with `key: "с"`,
`code: "KeyC"`).

## 4. M4b — sidebar search, archive, task creation

**Search UI [owner: option 2].** The top sidebar field ("Add a task to Inbox" today — the owner
found it looks like a search field) **becomes the search field**; results **replace the lists**
in the sidebar. [proposed:] `⌘F` focuses it (overrides browser find; not while the full-screen
editor is open; narrow: shows the lists pane first). One flat list by relevance; open tasks
first, done tasks in a collapsed "Completed (N)" group; rows are ordinary `TaskRow`s (checkbox,
context menu, drag to the calendar — no reorder inside results); match highlighted; list dot and
date; a description snippet when only the description matched; a subtask shows its parent as
context. `Esc` clears and returns to the lists; `↑`/`↓` from the field walk the results, `Enter`
opens the editor. `#tag` in the query filters by tag (also how a tag is "found").

**Search covers all time [owner].** **Archive on the device [owner: option A]** — foundation
§6.2's `GET /sync/archive?ws=&kind=&cursor=` (paged), not built yet:
- After start the client pulls every done task older than the bootstrap window, with its
  `task_tag` links, in the background, into IndexedDB (a new object store → DB version bump).
- Archived rows stay **out of the reactive store** (warm start ≤ 500 ms must not grow with
  history); the worker indexes them; an archived task enters the store when it is opened.
- Deltas keep it current (a changed old task arrives as a normal change). It also fixes the
  ADR 0007 known limit (an old task reopened elsewhere arriving without links).
- M5's Trash view reuses the same endpoint (`kind=trash`).
- Rejected alternatives: a server full-text search (offline gap, breaks invariant 1, two
  rankers), dropping the 90-day window (memory and warm start grow without bound; contradicts
  §6.2).

**Task creation moves [owner: option A].** The top input is gone; each group in the sidebar ends
with a "+ Add task" row that opens an inline field there. The task goes to that list; in
Priority / Tag mode it gets that group's priority / tag (today's target semantics). `c` opens
the row of the target list (default Inbox), expanding and scrolling to it (narrow: lists pane).
Open detail for the M4b spec: keep the row quiet (e.g. visible on hover/focus and always on
touch / for an empty list) so long sidebars are not cluttered. `NewTaskInput`'s `data-app-undo`
behaviour moves to the inline field.

## 5. M4c — selection (collected from earlier milestones)

- Selection model shared by the sidebar and the calendar; `j`/`k`, `x`, `1 2 3 0`,
  `Enter`/`Space` (popover / full editor), `Backspace`/`Delete` (foundation §8.3).
- Palette task context extends from "the open editor" to "the selection".
- "Move up/down" keyboard reorder in a list (M2b follow-up); tree keyboard navigation in the
  sidebar (M2b/M2c).
- Calendar: card-to-card keyboard focus, Tab order by day then the header (M3a ruling P18 seam),
  keyboard equivalents of gestures (move by keys, "go to slot", M3b spec non-goal), "go to date".
- `#tag` typed in a task title (M2c; reconsider zero-width characters in tag names).
- Argful shortcuts could fold `calendar.dayView/weekView/daysView` back (M3a ruling P17) — only
  if the keymap gains arguments.
- An e2e "a backlog task given a date shows in the sidebar" waits for M5's Backlog view (M3a P13).

## 6. Process notes for the next agent

- The main checkout is on `m3b/calendar-gestures` with another agent's
  uncommitted work: **do not switch branches or edit files there.** M4a works in the worktree
  `../todopia-m4a` (branch `m4a/command-palette`, from `main` at `f337a0a`).
- Next steps: confirm §3 with the owner (one message) → write
  `docs/specs/2026-11-15-m4a-command-palette-design.md` (shape: the M2c/M3a specs) and ADR 0012 →
  owner review → plan `docs/plans/2026-11-15-m4a-command-palette.md` → subagent-driven execution
  (HANDOFF §2 model policy) → update `AGENTS.md` status and `docs/HANDOFF.md` at the end (expect a
  merge conflict with M3b's HANDOFF update; resolve it, do not overwrite theirs).

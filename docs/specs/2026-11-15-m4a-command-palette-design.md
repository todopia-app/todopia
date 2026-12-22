# M4a — Command Palette Design

- **Status:** done (as built), 2026-11-16, merged into `main` (`af5266b`).
  Approved design 2026-11-15 (owner: "Да, пиши спек" on §3 of the brainstorm record). What changed
  while building it: the [plan's as-built deviations](../plans/2026-11-15-m4a-command-palette.md#as-built-deviations)
  (rulings E1–E10, O1); the owner checked Chrome and Safari on 2026-11-16.
- **Parent:** [foundation design](2026-11-11-foundation-design.md) §2.4, §4.2, §7.4, §8 (commands,
  shortcuts, palette), §12.1 (budgets), §13 (M4). Input:
  [M4 brainstorm decisions](2026-11-15-m4-keyboard-layer-decisions.md) §1–§3. Builds on
  [M1c](2026-11-13-m1c-commands-ui-design.md) (registry, keymap, runner, `CommandMenu`),
  [M2b](2026-11-13-m2b-lists-sidebar-design.md) (the sidebar, its view state, the responsive
  shell), [M2c](2026-11-14-m2c-task-details-design.md) (the task editor and its port) and
  [M3a](2026-11-14-m3a-calendar-grid-design.md) (calendar and settings commands, ADR 0011). Adds
  [ADR 0013](../adr/0013-command-variants.md) (§9).
- **Milestone split (owner, 2026-11-15):** **M4a command palette** (this) → M4b sidebar search &
  archive → M4c selection.
- **Development is local-only.**

---

## 1. Intent

Every action is already a command; M4a makes them all reachable from the keyboard and from one
box. `⌘K` opens a palette that finds a command, a list or a task by a few typed letters, `?` shows
every shortcut, two-key sequences (`g i`, `g c`) arrive, and shortcuts work in any keyboard
layout. Task search runs in a worker so the box never waits.

**Goals**

- **Shortcuts in any layout.** `c`, `d`, `w`, `m`, `t` fire with the Russian layout on (the owner
  types Russian); `?` works on US and Russian keyboards alike.
- **Two-key sequences** with a 1 s timeout: `g i` (go to Inbox), `g c` (go to the calendar).
- **The palette `⌘K`:**
  - three fixed sections, **Commands → Lists → Tasks**; an empty query shows recent items;
  - commands and lists ranked on the main thread in the same frame as the keystroke;
  - tasks from the search worker, appended a frame later without reordering what is shown;
  - commands with arguments listed as their own rows ("Week starts on Monday", "3 days view",
    "Priority: High") through the new `variants` field (ADR 0013);
  - while the task editor is open, that task's commands too (complete, priority, move, date,
    delete); the editor stays open underneath;
  - a top-bar button opens it on touch devices.
- **The cheat sheet `?`:** every command with a shortcut, grouped, built from the registry.
- **The search index** (`lib/search`): MiniSearch in a Web Worker over title, description and tag
  names, fed incrementally by a new engine change feed; < 10 ms per query on 10 000 tasks.

**Non-goals (M4b)**

- `⌘F` and the sidebar search field, `#tag` filters, results replacing the lists.
- The device archive (`/sync/archive`): until M4b the index covers what the device holds (live
  tasks and tasks completed within the 90-day bootstrap window).
- "+ Add task" rows replacing the sidebar's top input.

**Non-goals (M4c)**

- The selection model and its keys (`j`/`k`, `x`, `1 2 3 0`, `Enter`/`Space`,
  `Backspace`/`Delete`); the palette's task context grows from "the open editor" to "the
  selection" there.
- Keyboard reorder ("Move up / down"), tree keyboard navigation in the sidebar, card-to-card focus
  and Tab order in the calendar, a keyboard way to resolve a calendar draft after Tab, "go to
  date".

**Non-goals (later)**

- `g b` / `g t` (Backlog, Trash) → M5 with their views (owner; foundation §8.3 amended, §10).
- Tags as palette rows (a tag becomes a `#tag` filter in M4b).
- Rebinding shortcuts; a query typed in the wrong layout ("ыуеештпы") converted to the other one
  (a seam in the matcher's normalization).

**Anti-goals** (a failure even if it works)

- A shortcut that fires while the user types in a field, or `⌘K` that steals a key the browser or
  the editor needs (TipTap binds neither `Mod-k` nor `Mod-f`: brainstorm finding 5).
- The palette waiting on the worker before it shows command rows, or task rows that jump the rows
  above them when they arrive.
- A full re-index (or a full scan of all tasks) on every change; a long task on the main thread
  while the first index is built.
- Opening the palette closing or resetting the open task editor.
- A second list of commands outside the registry (a palette table, a cheat-sheet table).

## 2. Approaches (decided)

| Question | Decision | Rejected |
|---|---|---|
| Split | M4a palette → M4b search & archive → M4c selection (owner) | One milestone (touches sidebar and calendar while M3b was open) |
| Commands with arguments in the palette | `variants(ctx)` on `Command` (ADR 0013) | One void command per value (`settings.weekStart.monday` …: the registry explodes, ids duplicate a choice); a palette-side table of argument sets (a second source of truth) |
| Task context without a selection | The same `variants`: task commands answer `{id}` of the open editor's task | A palette-only "subject" mechanism (M4c would replace it) |
| Where task search runs | MiniSearch in a Web Worker (foundation §7.4) | Main thread (blocks typing at 10 000 tasks); a server search (offline gap, invariant 1) |
| Index feed | A new engine change feed `onChange` (finding 2) | `$effect`s over the reactive maps (a full scan per change); polling |
| Layout independence | `e.code` when `e.key` is one non-ASCII character | Always `e.code` (breaks AZERTY/QWERTZ users whose `z`/`y` sit elsewhere); a layout table |

Calls made while writing this spec (each marked "call" where it applies):

- `g i` is a new `nav.inbox`; `nav.calendar` gains `g c` and works everywhere; `nav.home` stays for
  the settings screen's Back and `Esc` and is retitled "Back to planner" (§4.3).
- Revealing a list switches the sidebar to List grouping, the only mode with list rows (§4.3).
- The command matcher is our own small scorer, not a library (§5.3).
- The palette and the cheat sheet are one feature, `features/palette`, mounted by `app` (§6).
- A date preset from the palette is a new command `task.schedulePreset` (§4.4).

## 3. Keymap (`lib/commands/keymap.ts`)

### 3.1 Layout-independent keys

`canonical(e)` reads the key as today, with two changes:

- **Letters and digits from `e.code`** when `e.key` is a single character outside ASCII (any
  non-Latin layout: Russian, Greek, Hebrew…): `KeyA`…`KeyZ` → `a`…`z`, `Digit0`…`Digit9` →
  `0`…`9`; any other code gives no key (no match). An ASCII `e.key` is used as is, so a Latin
  layout keeps its own letters (AZERTY's `a` is still `a`). Brainstorm finding 1.
- **Symbol keys ignore Shift.** A registry shortcut whose key is a printable ASCII symbol (not a
  letter or digit, e.g. `?`) matches the produced character and never takes `shift+`: `?` is `⇧/`
  on a US keyboard and `⇧7` on a Russian one, and both produce `"?"`. `normalizeShortcut` rejects
  `shift+` with a symbol key (it could never match).
- `KeyEventLike` gains `code: string` (tests pass it; a missing `code` reads as `""`).

### 3.2 Sequences

- **Grammar:** a shortcut may be two keys separated by one space (`"g i"`); each key follows the
  single-key grammar without modifiers (a sequence never contains `mod`, `alt` or `shift`).
  `normalizeShortcut` keeps the space; `createRegistry` throws when a sequence's first key is also
  a single-key shortcut (`g` would be ambiguous) or when two commands share a sequence.
- **State** lives in the keymap: `match(e, now)` answers `{id}` (a full shortcut), `"pending"` (the
  first key of a sequence: nothing runs, the event's default is prevented) or `undefined`. The
  pending prefix ends on the next key, after 1 000 ms (`now` = `e.timeStamp`), on `Escape` (which
  is then consumed) or on a `blur` of the window (`reset()`).
- **Second key:** completes a sequence → that command; anything else drops the prefix and the key
  is matched on its own (`g` then `d` runs Day view). Modifier-only keydowns (`Shift`, `Meta`…)
  neither complete nor drop a prefix.
- **Where they work:** the single-key rules apply to both keys: a sequence never starts in a text
  field or inside `[role=dialog]` / `[role=menu]`, and a prefix pending when focus moves into one
  is dropped at the next key.
- **Runner:** `handleKey(e)` prevents the default for `"pending"` and returns `true`; for a full
  match as today (only when the command is available and ran). A sequence whose command is
  unavailable does nothing.

### 3.3 Display

`formatShortcut` (`widgets/shortcut.ts`) shows a sequence as its keys separated by a thin space
(`G I`), a symbol as itself (`?`), and is used by menus, the palette and the cheat sheet alike.

## 4. Commands

### 4.1 Types (`commands/types.ts`)

- **`variants?(ctx: CommandContext): readonly CommandArgs[K][]`** on `Command<K>` (ADR 0013). The
  argument sets this command offers as rows right now; each row is titled by `title(ctx, args)` and
  shown only when `when(ctx, args)` holds. Must be cheap (no scan of all tasks: it runs at every
  palette open). Commands without `variants` are offered once when their arguments are `void` and
  never otherwise.
- `UiPorts` gains **`overlay(): Overlay | null`** and **`showOverlay(o: Overlay | null)`**,
  `type Overlay = "palette" | "shortcuts"`. `app` implements them (one overlay at a time; showing
  one closes the other).
- `FocusTarget` gains **`{kind: "listRow"; id}`** (focus the list's row, not its name input) and
  **`{kind: "calendar"}`** (focus the calendar's scroller).
- `SidebarView` gains **`setTarget(listId, priority?)`**, moved up from the sidebar's
  `SidebarViewState` so a command can make a list the target (it is view memory, not a setting).
- `Commands` (runner) gains **`ids(): readonly CommandId[]`** (every registered id, registry order:
  the palette's and the cheat sheet's order) and **`variants(id): readonly unknown[] | undefined`**
  (the command's `variants(ctx)` with the runner's context; `undefined` when it has none).
  `meta(id)` also returns `keywords`.

### 4.2 New commands

| Id | Title | Shortcut | Behaviour |
|---|---|---|---|
| `app.palette` | Command palette | `mod+k` | `showOverlay("palette")`; unavailable while it is open (the palette closes itself on `⌘K`, §5.6) |
| `app.shortcuts` | Keyboard shortcuts | `?` | `showOverlay("shortcuts")`; unavailable while it is open |
| `nav.inbox` | Go to Inbox | `g i` | reveals the Inbox (§4.3) |
| `list.reveal {id}` | Go to list | — | reveals a live list (§4.3); no `variants` (lists have their own palette section); unavailable for a missing or trashed list |
| `task.schedulePreset {id, preset}` | "Date: Today" / "Date: Tomorrow" / "Date: Next week" / "Remove date" | — | one UPDATE through `model/schedule`'s `preset` (the date panel's quick buttons), a normal undo step (no coalescing); unavailable when it changes nothing |

All are effects except `task.schedulePreset` (data). Each has a title (DoD).

### 4.3 Navigation (calls)

- **`nav.inbox` (`g i`)** and **`list.reveal {id}`** share one helper: navigate home if on
  settings; `showPane("lists")` when narrow; when the sidebar is not in List grouping,
  `view.setGroupBy("list")` (call: the only mode where a list is a row); `view.expand` every
  ancestor of the list; `view.setTarget(id)`; `focus({kind: "listRow", id})`. The focus port
  scrolls the row into view through the sidebar's existing `withRow` (windowed rows) and focuses
  the row's main button, which the sidebar's `focusin` already turns into the target. Available
  always (Inbox known); `list.reveal` for any live list.
- **`nav.calendar` (`g c`)** is retitled "Go to calendar" and becomes available everywhere: navigate
  home if needed; narrow → `showPane("calendar")`; then `focus({kind: "calendar"})`, which focuses
  the calendar's scroller (it gains `tabindex="-1"`, no visible ring on programmatic focus), so
  `←` / `→` and the arrow keys act on it. The narrow pane switch keeps running it.
- **`nav.home`** keeps its id and `when` (not home), retitled **"Back to planner"** (Back button,
  `Esc` on settings), so it no longer reads like `g i`.
- When the route changes (settings → home) the focus lands after the home screen has mounted
  (the focus port flushes the route change first).

### 4.4 Variants (ADR 0013)

| Command | Variants | Row titles |
|---|---|---|
| `settings.weekStart` | `day` 0–7 | "Week starts on Monday" … / "Week start: locale default" (existing) |
| `settings.timeFormat` | locale, 24h, 12h | existing titles |
| `settings.defaultDuration` | 15, 30, 45, 60, 90, 120 min | "Default duration: 1 h" (existing) |
| `calendar.setDays` | 2–14 | "N days view" |
| `sidebar.groupBy` | list, priority, tag | "Group by list" … (existing) |
| `task.setPriority` | the editor's task × 4 priorities | "Priority: High" / "Medium" / "Low" / "None" |
| `task.schedulePreset` | the editor's task × 4 presets | §4.2 |
| `task.toggleDone`, `task.delete`, `task.pickList`, `task.indent`, `task.outdent`, `task.startRename` | the editor's task (`{id}`) | existing titles ("Complete" / "Mark as not done", "Move to list…" …) |

`task.expandEditor` / `task.closeEditor` are `void` and appear by availability alone.

"The editor's task" is `ctx.ui.editor()?.id` while the task is live, else no variants. M4c
replaces that source with the selection; nothing else changes. A current-value row (e.g. "Week
starts on Monday" when it already does) stays, as in menus; choosing it changes nothing (`run`
returns `null`).

## 5. The palette (`features/palette/Palette.svelte`)

### 5.1 Shape

- A centred dialog (`ui/Dialog`, `aria-modal`, focus trap), 640 px wide, top third of the screen;
  full-screen below 768 px. A text field ("Search or run a command") on top, the result list
  below (`role=listbox`, rows `role=option`, `aria-activedescendant` from the field).
- Rows: an icon or the list's colour dot, the title with the matched letters in bold, a quiet
  secondary text (a task's list and, for a subtask, its parent; a command's group), and on the
  right the shortcut (`formatShortcut`). Section headers "Recent", "Commands", "Lists", "Tasks".
- **Entry points:** `⌘K` anywhere, including over the task editor (§5.5); the top-bar button
  "Search or run a command" with the `⌘K` hint (an icon button with the Feather `search` icon when
  narrow; the only entry on touch devices); the cheat sheet's footer.

### 5.2 Sources and order

- **Commands:** every registered command that is not `internal`: its variant rows (§4.4), or one
  row when its arguments are `void`; only available rows (`commands.available(id, args)`), as
  `CommandMenu` does. Built once per open (a snapshot: the list does not change under the cursor
  while open), filtered per keystroke.
- **Lists:** live lists (the Inbox first, then tree order), matched by name; choosing runs
  `list.reveal`.
- **Tasks:** from the worker (§7), at most 20; choosing runs `task.open {id}` (`full` when
  narrow, as the command decides). Open tasks before done ones; within each, the worker's order.
- **Fixed section order Commands → Lists → Tasks;** at most 8 commands and 5 lists with a query.
  Task rows arrive later and are appended under the Lists section; rows above never move when they
  arrive. A new keystroke replaces command and list rows at once and keeps the previous task rows
  until the worker answers that query (a stale answer, older than the last query, is dropped).
- **Empty query:** "Recent" (up to 5 still-valid items, most recent first), then every command row
  in registry order; no lists or tasks.

### 5.3 Matching (main thread, `lib/search/fuzzy.ts`)

- Text is normalized once per row: lower case, NFD with combining marks removed (`ё` = `е`,
  `й` = `и`), shared with the worker (§7.2).
- The query is split into words; every word must match, as a subsequence, the row's title or one
  of its `keywords`. Score: word-start and contiguous runs score higher, an exact prefix of a
  title word highest, a keyword match lower than a title match; the recent-use boost (§5.4) is
  added. Ties keep registry (or tree) order.
- Must find: "3 da" → "3 days view", "week mon" → "Week starts on Monday", "prio hi" → "Priority:
  High", "grp tag" → "Group by tag", "inb" → the Inbox list row.
- Budget: one keystroke over every command row and 500 lists ≤ 2 ms p95 (§11.2).

### 5.4 Recent items

- Per device in `localStorage` key `tp.palette.recent`: up to 20 entries
  `{type: "command", id, args?} | {type: "list", id} | {type: "task", id}`, most recent first, a
  repeat moves to the top. Every read and write in `try/catch` (a private window or a quota error
  leaves the palette working without history). Unknown or malformed entries are skipped.
- An entry shows only while valid: a command still registered and available with those args, a
  live list, a live task. Boost: a recent item scores as if it matched one word-start better.

### 5.5 Over the task editor

- `⌘K` works while the compact or the full editor is open. `Shell`'s window `keydown` ignores keys
  while a modal is open; it gains one exception: `app.palette` passes when every open modal is the
  task editor's dialog (marked `data-task-editor`). The compact popover is not modal: the palette
  dialog is a modal layer, so presses inside it do not close the popover (existing `Popover`
  rule), and its own `Esc` does not reach the popover (dialogs stop their `Esc`).
- Closing the palette returns focus to where it was (the editor's field, the row). A task command
  run from it acts on the editor's task (§4.4); the editor stays open unless the command closes it
  (`task.delete` trashes it and the editor closes as today).

### 5.6 Keys and closing

- `↑` / `↓` move the active row across sections (wrapping), `Home` / `End`, `Enter` chooses, `Esc`
  or `⌘K` closes; the field starts empty at each open. Mouse hover moves the active row; a click chooses.
- Choosing records the item in recent, closes the palette, then runs the command (after the
  dialog has given focus back, so a command that moves focus wins).
- An unavailable command at run time (state changed since the snapshot) does nothing; no notice.

## 6. The cheat sheet (`features/palette/ShortcutSheet.svelte`)

- A dialog (`ui/Dialog`, medium) titled "Keyboard shortcuts": every registered command with a
  `shortcut`, available or not, grouped by id prefix: **General** (`app.*`, `account.*`, other
  prefixes), **Navigation** (`nav.*`), **Calendar** (`calendar.*`), **Tasks** (`task.*`, `list.*`,
  `tag.*`); registry order within a group; title on the left, `formatShortcut` on the right. A
  command whose title depends on state shows its title for the current context.
- `?` opens it (not in text fields, as every single key); `Esc` closes; a footer link "Open the
  command palette" (`⌘K`) switches to the palette.
- `features/palette` (new feature directory with its `AGENTS.md`) holds both components; `app`
  mounts them in an `OverlayHost` driven by `ui.overlay()` and renders nothing while it is `null`.

## 7. Search index (`lib/search`, new module)

### 7.1 Placement

`lib/search` is a new layer entry at **rank 3** (beside `model`): it may import `core` and `sync`
(and the `minisearch` package in its worker file); it must not import `model`, `commands`, `ui`,
`widgets`, `features` or `app`. Added to `LAYERS` in `scripts/layers.mjs` with its `AGENTS.md`.
Its consumers are `features/palette` now and the M4b sidebar search later.

### 7.2 Worker (`lib/search/worker.ts`)

- MiniSearch over documents `{id, title, description, tags}`; fields boosted title 3, tags 2,
  description 1. Prefix search for every term; fuzzy (edit distance 1) for terms of 4+ characters.
  The tokenizer splits on whitespace and punctuation; the term processor is the shared
  normalization (§5.3: lower case, marks stripped).
- The description arrives as markdown and is reduced to plain text in the worker (markup,
  link targets, list and heading markers removed; a small own function, no markdown library).
- Messages in: `upsert(docs[])`, `remove(ids[])`, `query({seq, q, limit})`; out: `result({seq,
  hits: {id, score, terms}[]})`. The worker never sees the engine.
- Its own chunk (`search-*.js`) with a size-limit entry (≤ 12 KB gz, MiniSearch ≈ 7 KB); the shell
  only grows by the client side.

### 7.3 Client (`lib/search/index.ts`)

- `createSearch(engine, {spawn?, idle?})` → `{query(q, limit): Promise<SearchHit[]>, dispose()}`;
  `app` creates one per engine after the engine has started and disposes it with the engine.
- **Change feed:** subscribes to `engine.onChange` (§8). A change of a task posts that task's
  document (or a removal when it is gone or trashed); a change of a tag re-posts the live tasks
  carrying it (`taggedWith`); a change of a link re-posts its task. Changes are coalesced per
  animation frame into one `upsert` + one `remove` message.
- **First load:** after the first change batch of `start()` (hydrate), every live task is posted in
  chunks of 500 documents, one chunk per idle callback (`requestIdleCallback`, else a 0 ms
  timeout: Safari), so no main-thread task exceeds 50 ms. A query asked before the load finishes
  posts the next chunk at once and the rest one per frame, and is answered over all of them (changed 2026-12-22: an
  answer over what was indexed so far said "No tasks match" on a busy start, and nothing corrected it).
- **What is indexed:** tasks without `deletedAt` (trashed tasks never: removed when trashed, back on
  restore); tag names of live tags only.
- The worker answers ids; the palette reads titles, lists and parents from the engine and skips
  ids the engine no longer has live (a race with a delete).

### 7.4 Budget

A query on 10 000 tasks (titles of 3–8 words, short descriptions, a few tags) < 10 ms p95 in the
worker's code path, measured by a budget test that runs the index module directly (Vitest
`budget` project, production runtime, ADR 0009).

## 8. Engine change feed (`lib/sync`)

- **`onChange(cb: (batch: ChangeBatch) => void): () => void`**, `ChangeBatch = {task: ids[],
  list: ids[], tag: ids[], task_tag: ids[], user_settings: ids[]}` (only kinds with ids present
  are non-empty): the entities whose **visible** state changed — created, removed or any field
  changed — in one apply. One batch per apply: a local `mutate`, a delta, an ack or reject that
  recomputes, a bootstrap replace, the hydrate of `start()`.
- `EntityStore.recompute` reports whether the visible row changed; the engine collects the ids of
  one apply and calls the callbacks once at its end, after the store and indexes are updated
  (each callback in its own `try/catch`, like `onReject`). A recompute that leaves the row as it
  was is not reported.
- Additive API: nothing existing changes; documented in `sync/AGENTS.md`. Callbacks must not call
  `mutate` (they run inside the apply; the search client only posts messages).

## 9. ADR 0013 — command variants

[ADR 0013](../adr/0013-command-variants.md) amends foundation §8.1: `Command` gains an optional
`variants(ctx)` listing the argument sets it offers as palette rows (settings values, calendar day
counts, groupings, a task's priorities); the subject of a task command (the open editor's task
now, the selection in M4c) is supplied the same way. The palette lists the registry and nothing
else.

## 10. Foundation amendments

- §8.3: the `g i · g b · g c · g t` row becomes `g i` · `g c` (Go to Inbox · Calendar); `g b` /
  `g t` (Backlog · Trash) move to M5 with those views (owner, brainstorm §1).
- §8.1: a pointer to ADR 0013.

## 11. Testing and budgets

### 11.1 Tests

- **Unit (Vitest, Node):**
  - keymap: Russian layout (`key: "с"`, `code: "KeyC"` → `c`; `"С"` with Shift → `shift+c`),
    digits from `code`, a Latin non-US key kept (`key: "z"` on `KeyY`), `?` with Shift on US and
    Russian codes, sequences (complete, timeout at 1 000 ms, `Esc`, a second key matched alone,
    modifier keydowns ignored, not in fields or dialogs), registry errors (ambiguous prefix,
    `shift+?`);
  - `formatShortcut` for sequences and symbols;
  - commands: `nav.inbox` / `list.reveal` (route, pane, grouping, expand, target, focus),
    `nav.calendar` everywhere, `app.palette` / `app.shortcuts` availability,
    `task.schedulePreset`, every `variants` (and the editor-task source);
  - `lib/search/fuzzy` (the §5.3 cases, normalization, ordering), the markdown reduction, the
    worker's message handling (run in-process), the client's batching, tag fan-out, trash removal
    and idle chunking (fake idle);
  - the engine's `onChange` for each apply kind (local, delta, ack, reject, bootstrap, hydrate),
    and no report for a no-op recompute;
  - recent history (cap, move-to-top, malformed storage, a throwing `localStorage`).
- **Browser (Vitest browser mode):** `Palette` (sections in order, task rows appended without moving
  the rows above, stale answers dropped, keys, recent, `aria-activedescendant`), `ShortcutSheet`
  (groups from a stub registry).
- **e2e (Playwright, `auth` project):** `⌘K` → type → `Enter` runs a command ("Week view"); a list
  row reveals the list; a task row opens the editor; `⌘K` over the open editor runs "Priority:
  High" on it and the editor stays open; `?` opens the cheat sheet; `g i` focuses the Inbox from
  settings; `c` in the Russian layout (`key: "с"`, `code: "KeyC"`) starts a new task; the top-bar
  button opens the palette on a narrow viewport.

### 11.2 Budgets (foundation §12.1, production runtime per ADR 0009)

| Budget | Target | Where |
|---|---|---|
| Task query, 10 000 tasks | < 10 ms p95 | `lib/search` budget test (§7.4) |
| Command + list matching per keystroke (all command rows, 500 lists) | ≤ 2 ms p95 | `lib/search/fuzzy` budget test |
| `⌘K` → palette painted | ≤ 16 ms p95 | Playwright budget spec (Chromium, 10 000 tasks seeded) |
| Keystroke → command rows painted | ≤ 16 ms p95 (same frame) | same spec |
| First index load, 10 000 tasks | no main-thread task > 50 ms | same spec (long-task observer) |
| App shell | ≤ 150 KB gz (134.2 KB before M4a) | size-limit |
| Search worker chunk | ≤ 12 KB gz | size-limit (new entry) |

## 12. Layering

- **New:** `lib/search` (rank 3, §7.1) with `AGENTS.md`; `features/palette` with `AGENTS.md`.
- **Changed:** `lib/sync` (`onChange`), `lib/commands` (keymap, types, runner, defs), `widgets`
  (`formatShortcut`), `features/sidebar` (`listRow` focus, `setTarget` on the port),
  `features/calendar` (focusable scroller), `app` (overlay port and host, the search client, the
  modal-guard exception, the top-bar button), `ui` (the `search` icon).
- Every touched `AGENTS.md` is updated in the same commit as its change; root `AGENTS.md` status;
  the layering table in `scripts/layers.mjs`.

## 13. Carried items and where they land

| Item | Where |
|---|---|
| Russian-layout shortcuts (finding 1) | here (§3.1) |
| Engine change feed (finding 2) | here (§8) |
| Commands with arguments in the palette (finding 3) | here (ADR 0013) |
| Search over all time (finding 4) | M4b (archive) |
| `⌘F`, `#tag`, "+ Add task" rows | M4b |
| Selection, `j`/`k`, `x`, `1 2 3 0`, Move up/down, Tab order, calendar draft by keyboard | M4c |
| `g b` / `g t` | M5 |

## 14. Definition of done

- Everything in §3–§8 is implemented, the tests and budgets of §11 are green, and `make check` is
  green.
- ADR 0013 is written; foundation §8.1 points to it and §8.3 is amended (§10).
- `lib/search` and `features/palette` are in the layering table; every touched `AGENTS.md`, root
  `AGENTS.md` status and `docs/HANDOFF.md` are updated (M4a done, next: M4b spec).
- The owner has tried `⌘K`, `?`, `g i` / `g c` and a Russian-layout shortcut in Chrome and Safari.

# M4c — Selection Design

- **Status:** written by the agent overnight on 2026-11-16 under the owner's standing authorization
  ("decide open questions yourself, mark them [agent]"); **every [agent] decision awaits the owner's
  review** (§3.2 lists each with its reason and its cost if wrong). **Built** on `m4c/selection` the same day;
  deviations and the controller's rulings C1–C5: the [plan's as-built](../plans/2026-11-16-m4c-selection.md#as-built-deviations).
- **Parent:** [foundation design](2026-11-11-foundation-design.md) §2.4, §8 (commands, the §8.3 shortcut
  table: `j` / `k`, `x`, `1 2 3 0`, `Enter` / `Space`, `Backspace` / `Delete`, `Esc`), §9 (calendar
  engine), §12.1 (budgets). Input: [M4 brainstorm decisions](2026-11-15-m4-keyboard-layer-decisions.md)
  §5 (and §1, §3 for the palette's task context). Builds on [M2b](2026-11-13-m2b-lists-sidebar-design.md)
  (sidebar rows, drag reorder), [M2c](2026-11-14-m2c-task-details-design.md) (subtask tree, the editor),
  [M3a](2026-11-14-m3a-calendar-grid-design.md) (cards, header bars, Tab order P18, view commands P17),
  [M3b](2026-11-15-m3b-calendar-gestures-design.md) (the draft, gestures, ADR 0012),
  [M4a](2026-11-15-m4a-command-palette-design.md) (keymap, palette, ADR 0013) and
  [M4b](2026-11-16-m4b-sidebar-search-design.md) (search results, add rows). Adds
  [ADR 0015](../adr/0015-selection-and-key-bindings.md) (§10).
- **Milestone split (owner, 2026-11-15):** M4a command palette (done) → M4b sidebar search & archive
  (done) → **M4c selection** (this; the last part of M4).
- **Development is local-only.**

Legend: **[owner]** decided by the owner (binding); **[agent]** decided by the agent overnight (reason
and cost in §3.2); **[finding]** a fact checked in the code on `m4c/selection` (`d7bce10`).

---

## 1. Intent

The keyboard reaches tasks, not only commands. One **selection** — the task the keyboard acts on — is
shared by the sidebar (tree rows and search results) and the calendar (cards and header bars). `j` /
`k` move it, `x` completes it, `1 2 3 0` set its priority, `Enter` / `Space` open it, `Backspace` /
`Delete` trash it, and the `⌘K` palette offers its commands. The sidebar gains tree navigation with
the arrow keys and "Move up / down"; the calendar becomes one Tab stop walked card by card, gains
keyboard moves in time and across days, "Go to date" and a keyboard way to create a task at a slot;
a calendar draft left by Tab resolves.

**Goals**

- **One selection model** [owner: brainstorm §5] for the sidebar and the calendar, behind a UI port,
  with the foundation's keys (§8.3) as registered commands acting on it.
- **The palette's task context** extends from "the open editor" to "the selection" [owner: brainstorm
  §3, §5; M4a R4].
- **Move up / down** in a list by keyboard (M2b follow-up) and **tree navigation** in the sidebar
  (M2b/M2c).
- **Calendar:** card-to-card keyboard focus, the M3a P18 order (by day, then the header, then the start
  time), keyboard moves (the M3b non-goal "move by keys, go to slot"), "Go to date", and a draft that
  resolves when Tab leaves it (M3b carried item).
- Interaction → paint ≤ 16 ms p95 for every new key, `j` / `k` with 10 000 tasks (foundation §12.1).
- **The shell stays under its budget:** M4c's net cost ≤ +1.5 KB gz (≤ 149.0 of 150 KB, §12).

**Non-goals (later; seams noted)**

- **Multi-selection** (shift/⌘-click, `shift+j`): single selection now, the seam is in §4.6 (A2).
- **Resize and stretch by keys** (a card's end, a bar's days): the editor's date panel is the keyboard
  path (A18).
- **Reordering lists by keys** (`list.moveUp/Down`): the list picker ("Move list to…") covers moving;
  sibling order by keys is a seam (A15).
- **`#tag` typed in a task title** (M2c follow-up) → a later "quick add" step, a candidate for the M5
  brainstorm (A26).
- **Argful shortcuts beyond the ones listed** and rebinding shortcuts.
- A **roving tree** in the sidebar (one Tab stop for the whole list): the sidebar keeps its Tab order
  (A12).
- The e2e "a backlog task given a date shows in the sidebar" (M3a P13) waits for M5's Backlog view.

**Anti-goals** (a failure even if it works)

- A key that acts on a task the user cannot know is selected: a selection that survives on a task
  that left the store, or on a hidden pane.
- A selection key that fires while the user types (a text field, the draft, the search field, a
  rename), or that steals `Enter` / `Space` from a button that is not a task.
- A second way to change data outside the registry: every new key is a registered command (or a
  key binding of one) with a title and a cheat-sheet row (invariant 2).
- A held key that grows the undo stack by one step per repeat (invariant 4: one key run = one step).
- `j` / `k` that re-render the sidebar or the calendar beyond the two items whose state changed.
- A shell over 150 KB gz, or M4c spending the headroom M5 needs.

## 2. Findings [finding]

- **F1 — shortcuts carry no arguments.** `Command.shortcut` is one string; `handleKey` runs the matched
  command with `undefined` arguments (`runner.svelte.ts`); ADR 0013 names "a shortcut with arguments
  (`1` → priority High on the selection)" as a seam for M4c. M3a P17 split `calendar.view {view}` into
  three void commands for the same reason.
- **F2 — the palette's task subject is `editorTask(ctx)`** (`commands/defs/task.ts`): the open editor's
  task while it is live; M4a R4 says M4c replaces its body with the selection.
- **F3 — WebKit on macOS neither focuses a button on click nor tabs to buttons and checkboxes by
  default** (Safari's default; `Calendar.browser.test.ts` drives its Tab walk in Chromium only for this
  reason). DOM focus alone cannot be the selection there.
- **F4 — the calendar's Tab order** is "+N", then the header bars, then day by day the cards by start
  time; every card and bar is two Tab stops (its button and its checkbox); buffer days carry
  `tabindex="-1"` (M3a P18, P21).
- **F5 — the sidebar:** every control of every row is a Tab stop; arrow keys walk only the search results
  (M4b A19, local UI); focus survival (`focus.ts` `focusTarget`) moves focus to the next row of its kind
  when its row leaves; the windowing pins the focused row. In Priority and Tag modes a group lists its
  tasks list by list in tree order (`model/sidebar` `assembleRows`), so the rows of one list are
  contiguous inside a group.
- **F6 — the calendar draft** resolves on `Enter`, `Esc` and a press outside (`Calendar.svelte`); a Tab
  out of its field leaves it open (M3b deferred item). `clearDraft` blurs the field programmatically
  before removing it.
- **F7 — `createTask` mints the id itself** (`model/task.ts`); `task.create` gives the caller no id, so
  the calendar cannot find "the task its draft just created".
- **F8 — `formatShortcut` shows named keys raw** ("ArrowLeft" in the cheat sheet for `calendar.prev`).
- **F9 — `ui/MonthGrid`** (an ARIA grid with roving focus, arrows, `Enter`) and `ui/Dialog` are in the
  shell already (the date panel uses them).
- **F10 — `model/schedule`** has the wall-time primitives (`wallOf`, `atWallTime`, `pickDay`,
  private `timedAt` / `addDays`) a keyboard move needs; `model/calendar-gesture` `snapMinute` snaps to
  the 15-minute grid.
- **F11 — the shell is 147.47 KB gz** (`app` 43.98 + `ui` 103.49, built on `d7bce10`). By the
  sourcemaps (generated bytes weighted to the chunk's gzip size, an estimate), the palette feature
  (`Palette.svelte` 1.13, `palette-rows.ts` 0.78, `recent.ts` 0.25, `ShortcutSheet.svelte` 0.20,
  `groups.ts` 0.17, `keys.ts` 0.06) and `lib/search/fuzzy.ts` (0.89, imported only by the palette) are
  ≈ 3.5 KB of it, and they are needed only once `⌘K` or `?` is pressed.

## 3. Approaches and decisions

### 3.1 Approaches (decided)

| Question | Decision | Rejected |
|---|---|---|
| What the selection is | Explicit UI state owned by `app`, read by commands through `UiPorts.selection()`, set by focus or a press on a task item (A1) | DOM focus alone (F3: Safari focuses nothing on click; the palette and the editor take focus away, yet must keep the subject); a selection per feature (two models, the palette would need both) |
| How keys act on the selection | **Key bindings with arguments** on the existing commands (`keys`, ADR 0015): `x` runs `task.toggleDone {id: subject}`, `1` runs `task.setPriority {id, priority: 3}` (A7) | One void wrapper command per key (`selection.complete`, `selection.priority1` …: two commands per action, the registry grows by every value — the reason ADR 0013 exists); an optional `id` on every task command (every `when` and `run` gains a fallback, and `1 2 3 0` still need four argument sets) |
| The calendar's keyboard order | **One Tab stop with roving focus**, walked by `j` / `k` in P18's order (A13) | A `Tab` key handler re-ordering native Tab (fights the browser, and Safari never tabs to buttons anyway, F3); keeping today's order (a keyboard trap of two stops per card) |
| Sidebar tree navigation | Local arrow keys over the rows, collapse / expand through the existing commands (A12) | `role="tree"` with one Tab stop (rows hold several controls; M4b A19's reason) |
| Shell budget | Move the palette and the cheat sheet into a lazy chunk preloaded at idle (A23), then spend the room on M4c | Cutting M4c scope to fit 2.5 KB; raising the 150 KB budget (foundation §12.1) |

### 3.2 Agent decisions [agent]

Each is referenced from the section that uses it.

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| A1 | The selection is **app-owned UI state** (`app/selection.svelte.ts`) behind `UiPorts.selection()` / `stepSelection()`; not persisted, not synced, never a mutation | Commands read it like the editor port; it survives focus moving into the palette or the editor (F3) | Two sources (focus and selection) to keep consistent; the rules of §4.3 do it |
| A2 | **Single selection**; multi-selection is a seam (§4.6) | Every §8.3 key is defined for one task; bulk actions need their own menus and undo copy | No bulk complete / move until a later step |
| A3 | **Set** by a focus or a press on a task item inside a **surface** (the sidebar `aside`; the calendar's ribbon box, not its toolbar); **cleared** by a focus or press on anything else inside a surface; **kept** while focus or presses are outside every surface (palette, editor, top bar, toasts, the calendar toolbar) | A click or Tab elsewhere in the list means "not this task"; opening the palette or the editor must not lose it | A press on the calendar toolbar ("Today") keeps a selection that may scroll out of view (`j` then restarts from the first visible item, A10) |
| A4 | **Opening the editor selects its task** (`ui.openEditor` wrapper; the surface is kept when the same task is already selected, else `null`) | The palette over an editor opened from `⌘K` acts on that task, not on an older selection | None noted |
| A5 | **Subject of task commands** (variants and key bindings) = the selection when its task is live, else the open editor's task (replaces `editorTask`, M4a R4) | Keys act on what the keyboard selected; with nothing selected the M4a behaviour holds | None noted |
| A6 | **Lifetime:** cleared on a route change, an engine change, and when the task is trashed or purged (here or by a delta); on a narrow screen `selection()` answers `null` while its surface's pane is hidden; a task merely hidden (collapsed, filtered by the search, another grouping) stays selected | Never a key on a task that is gone or on an invisible pane; hiding a row by the keyboard or mouse moves focus inside the surface, which clears or moves it anyway (A3) | A selected task hidden by another device (a remote move into a collapsed list) can still be completed by `x` from the palette; rare and undoable |
| A7 | **Key bindings with arguments** (`Command.keys`, ADR 0015), each a shortcut, a static title and `args(ctx)` evaluated when the key is pressed (`undefined` = the key is not handled); **P17 folds back**: `calendar.view {view}` with variants and the keys `d` / `w` / `m` replaces `calendar.dayView` / `weekView` / `daysView` | The registry stays the one source; F1's seam; P17's stated reason disappears | `Command` has two key fields (`shortcut` for void commands, `keys` for argful ones) |
| A8 | **Activation keys:** a shortcut on `Enter` or `Space` never fires while focus is on a control (button, link, checkbox, radio, tab, option, menu item…) unless that control is a task item's open control (`data-task-open`) | `Enter` on "Today" must stay "Today"; on a task row it opens that task in the mode the foundation gives `Space` (full) | A future selectable item must carry the marker |
| A9 | **Keys:** `j` / `k` (`nav.next` / `nav.prev`), `x`, `1 2 3 0`, `Enter` / `Space`, `Backspace` / `Delete` (§8.3); `alt+↑` / `alt+↓` Move up / down; `shift+↑` / `shift+↓` 15 minutes earlier / later; `shift+←` / `shift+→` a day earlier / later; `g d` Go to date; `shift+c` New task in calendar | §8.3 for the first group; arrows with a modifier for moves (no browser meaning on a button or the ribbon), sequences for navigation like `g i` / `g c` | A later rebinding is a registry edit; `g` then `d` no longer means "Day view" (it is `g d`; M4a §3.2's example) |
| A10 | `j` / `k` step over **task items only** (sidebar task rows, done rows of an open "Completed" included; search result rows; calendar cards and bars); at either end nothing happens; with no selection they start at the focused row (sidebar), else the first item in view (`j`) / the last (`k`); the surface is the selection's, else the one holding focus, else the sidebar (narrow: the shown pane) | The foundation's "next / previous item in a list"; arrows already walk every row (A12) | A user expecting `j` to stop on list rows uses `↓` |
| A11 | `j` / `k` with the **compact editor open re-target it** to the new selection; focus stays on the stepped item (an open of the shown task, `Enter` or a click, then takes it into the title) | Keeps "the editor's task" and "the selection" one task (A5); a peek that follows the cursor; the next `j` keeps walking instead of typing into the title | One `task.open` per step (the editor flushes its description first, as on a click) |
| A12 | **Sidebar tree keys are local UI** (as M4b A19/A20): `↑` / `↓` previous / next row, `←` collapse or go to the parent row, `→` expand or go to the first child, `Home` / `End`; collapse / expand run `sidebar.toggleCollapsed` / `sidebar.toggleDone`; no tree roles; the Tab order is unchanged | Moving focus is presentation; collapsing is already a command | A screen reader hears rows of buttons, not a tree |
| A13 | **The calendar is one Tab stop** (roving `tabindex`): the selected item if it is in view, else the first item in reading order; reading order = day by day over the visible days, each day's header bars (a bar at its first visible day, by lane) then its cards by start time (longer first); checkboxes leave the Tab order (`x` completes) | Two stops per card made the calendar a trap; P18's spec order becomes the order of `j` / `k`; Safari never tabs to buttons (F3) | Tab no longer walks the cards; if the owner wants it, a Tab handler over the same order is a small addition |
| A14 | In the calendar `j` / `k` stay within the visible days (no scroll); `←` / `→` keep their period jumps; `↑` / `↓` keep the scroller's native scroll | No new meaning for keys users already have; scrolling by `j` would fight the snap | Moving to tomorrow's first card off screen is `→` then `j` |
| A15 | **Move up / down** (`task.moveUp` / `task.moveDown`) reorder an open task among its **open siblings in its list** (same parent), in every grouping; in Priority / Tag mode it is unavailable at a list boundary (F5); coalesced (`order:<id>`): a run of presses is one undo step; tasks only (lists later) | One rule everywhere; never moves a task into another list by a key | In a flat mode the task cannot pass a neighbour from another list |
| A16 | **Shift by keys** (`task.shift {id, minutes?, days?}`): `±15` minutes snaps the start to the 15-minute grid on the first press (10:07 ↓ → 10:15), duration kept; a timed task within one local day stays inside it (unavailable past 00:00 / 24:00, as ADR 0012's grid clamp); `±1` day moves timed (same wall times) and all-day tasks; minutes on an all-day task or any move of an unscheduled task are unavailable; coalesced (`shift:<id>`) | The gesture's rules by keyboard; a held key is one undo step | A held key sends one mutation per auto-repeat (~30 a second) |
| A17 | A **keyboard move of the selected card** (this tab's command) that takes it out of view scrolls it back into view (a day jump for the days, `block: nearest` vertically) | Otherwise the moved card vanishes under the user's hands; M3a's "never scrolls by itself" was about remote changes and the editor's own moves, which still never scroll | One documented exception to M3a §6.3 |
| A18 | **Resize / stretch by keys → later** | The date panel's time and date fields already change the end by keyboard | Two more key pairs if the owner wants them |
| A19 | **Go to date:** `calendar.goToDate` (`g d`, "Go to date…"), an effect that goes home and shows the calendar pane when needed, awaits a new port `ui.pickDate` (`app/DatePickerHost`: `ui/Dialog` + `ui/MonthGrid`, F9), then `calendar.scrollTo({day})` and focuses the calendar; Week aligns to the week start | Reuses the shell's month grid; the port pattern of `pickList` (ADR 0005) | None noted |
| A20 | **Go to slot:** `calendar.newTask` (`shift+c`, "New task in calendar") opens a draft at the keyboard slot — today's next quarter hour (kept inside the day) when today is visible, else 09:00 of the left visible day, for the default duration — scrolled into view; `Enter` creates it, then focuses the new card (`task.create` takes a client-made `id`, F7), so `shift+arrows` place it | The draw gesture by keyboard, built from pieces that exist (the draft, A16) | The slot is not chosen before typing; it is adjusted after |
| A21 | **A draft left by Tab resolves**: a `focusout` of its field to an element outside the draft creates it when titled, discards it when empty; a `focusout` with no related target (window blur, the programmatic blur of `clearDraft`) keeps it | Closes the M3b carried item without a second path: the same `resolveDraft` as a press outside | Tabbing to the browser's chrome keeps the draft |
| A22 | **Visual selection:** a tint on the selected sidebar row (`--sidebar-accent`), a 2 px `--ring` outline on the selected card or bar; **no `aria-selected` / `aria-current`**: real focus moves with `j` / `k`, so assistive technology announces the item | No listbox / grid roles (rows nest controls); the tint shows the subject while focus is in the palette or the editor | A screen reader does not hear which task is selected once focus leaves it (one attribute later) |

> **A22 amended (owner, 2026-11-18):** the card / bar outline shows only while the keyboard drives (`html[data-input="keyboard"]`, `ui/input-modality.ts`); after a click, a drag or an `Esc` that follows a click the item stays selected (the sidebar's tint stays) but nothing is outlined. A ring left after a pointer action meant nothing.
| A23 | **The palette and the cheat sheet move into a lazy chunk** `assets/palette-[hash].js`, preloaded at idle like the search results | F11: ≈ 3.5 KB of the shell that only `⌘K` / `?` need; it pays for M4c (§12) | A `⌘K` before the preload lands opens the palette when the chunk arrives (a few ms on a warm cache) |
| A24 | The palette shows a key binding's key on the variant row it would run ("Priority: High · 1"); the cheat sheet lists every binding (title by the command when its arguments resolve now, else the binding's static title) | One registry, every key discoverable | None noted |
| A25 | `formatShortcut` shows named keys as glyphs: `↑ ↓ ← →`, `↵` / `Enter`, `⌫` / `Backspace`, `⌦` / `Del`, `Space` (Apple / other) | F8, and the new arrow bindings | None |
| A26 | **`#tag` in a task title → later** (an M5-brainstorm candidate, with date words: "quick add") | A creation syntax, unrelated to the selection; it needs its own zero-width and rename rules (HANDOFF M2c) | The owner waits one milestone longer |
| A27 | Selection keys act whenever a selection exists and the keymap's text-field / dialog / menu guard passes — also with focus on a top-bar button | No new focus-scope mechanism; Safari does not tab there (F3); `Delete` shows "Task deleted · Undo" | A `Backspace` on a focused top-bar button trashes the selected task (undoable) |
| A28 | The **selected sidebar row stays mounted** while selected (the windowing's pinned row = the focused row, else the selected one) | `j` from a selection scrolled out of the window, and the tint, need its row | None |
| A29 | **Shell target: ≤ 149.0 KB gz after M4c** (net ≤ +1.5 KB), the palette move included; a task whose build crosses it stops and reports (§12) | The brief's binding budget; M5 keeps ≥ 1 KB | Scope trims if the estimate is off (levers in §12) |
| A30 | **Narrow screens:** `j` / `k` step in the shown pane; a selection in the hidden pane is no subject (A6) | One pane at a time | None |
| A31 | The selection's highlight goes to the surface it was made in; a selection with surface `null` (A4) highlights the task in both | The sidebar row and the card of one task are the same subject | Two tints for one task after a palette open |

## 4. The selection model

### 4.1 State and port (A1, ADR 0015)

```ts
// commands/types.ts
export type SelectionSurface = "sidebar" | "calendar";
/** The task the keyboard acts on (ADR 0015). `surface` null: selected by opening the editor from elsewhere (A4). */
export interface Selection { id: string; surface: SelectionSurface | null; key?: string }

interface UiPorts {
  /** The selected task, `null` when none or while its surface's pane is hidden (narrow, A30). */
  selection(): Selection | null;
  /** Moves the selection to the next (1) / previous (-1) task item and focuses it (A10); the new task id, or undefined when nothing moved. */
  stepSelection(by: 1 | -1): string | undefined;
  /** The go-to-date picker (A19): the chosen epoch day, `undefined` when cancelled. */
  pickDate(o: { title: string }): Promise<number | undefined>;
}
```

`key` is the sidebar row key of the selected row (`t:<id>`, or `t:<tagId>:<id>` in Tag mode, where a
task has a row per tag); the calendar leaves it out (one card or bar per task).

`app/selection.svelte.ts` holds `current: Selection | null` (`$state.raw`) with `set`, `adopt(id)` and
`track(target)` (§4.3). `Shell` implements the port: `selection()` = `current` unless (narrow and its
surface's pane is not shown), and passes the selected id (and key) to the sidebar and the calendar as
props (A31: to the surface it was made in, or to both when the surface is `null`).

### 4.2 The DOM contract

- A **surface** carries `data-surface="sidebar"` (the sidebar's `aside`) or `data-surface="calendar"`
  (the calendar's ribbon box, `.ribbon-box`; the toolbar is outside it, A3).
- A **task item** is an element carrying `data-task-id` inside a surface (a sidebar row slot, a search
  result slot, a card's or a bar's open button), or anything inside a calendar `[data-task-item]` (a
  card's checkbox sits beside its button): its task is that item's `data-task-id`. The sidebar row key
  is the closest `[data-key]`.
- A task item's **open control** — `TaskRow`'s title button, a card's and a bar's button — carries
  `data-task-open` (A8).

### 4.3 How it changes

| Event | Effect |
|---|---|
| `focusin` or a primary `pointerdown` (window, capture) on a task item | select `{id, surface, key}` |
| …on anything else inside a surface (a list row, a group, a toggle, an add row, a draft, the search field, an empty slot, the scroller itself, but not its scrollbar) | clear |
| a touch or pen press [agent] | counts on its `pointerup` (the target of its `pointerdown`), never when a `pointercancel` came first: the browser cancels the pointer when a pan starts, so scrolling the lists or the calendar with a finger tints, outlines or clears nothing (cost: a tap selects on lift, after the press; a long press that ends without a pan selects on lift too) |
| …outside every surface (palette, editor, top bar, toasts, calendar toolbar, dialogs) | keep |
| `stepSelection(by)` (`j` / `k`) | the feature moves focus; the port sets the returned item at once (not waiting for `focusin`) |
| the editor opens on a task (`ui.openEditor`) | `adopt(id)`: keep `current` when it is that task, else `{id, surface: null}` (A4) |
| the route or the engine changes | clear |
| the selected task is trashed or leaves the store (here or by a delta) | clear (an `$effect` in `Shell` over `engine.tasks.get(id)`) |
| its item only moves or hides (completed, moved, collapsed away, filtered) | keep; focus survival (sidebar `focusTarget`, calendar §7.5) moves focus, and with it the selection, when the item held focus |

The selection never changes the store, the outbox or the undo stack, and is not a command step: it is
presentation state like the sidebar's target list.

### 4.4 The subject (A5)

```ts
/** The task a key or a palette row acts on: the selection, else the open editor's task (each only while live). */
function subject(ctx: CommandContext): string | undefined;
```

It replaces `editorTask(ctx)` in `commands/defs/task.ts`: every task command's `variants` and every key
binding call it. With nothing selected and an editor open, behaviour is M4a's.

### 4.5 Where `j` / `k` go (A10, A11, A30)

`nav.next` / `nav.prev` call `ui.stepSelection(±1)`. The port picks the surface — the selection's (when
not null), else the surface containing `document.activeElement`, else the sidebar (narrow: the shown
pane) — and calls that feature's `stepSelection(by)` (§6.2, §7.3), which returns the new item or nothing.
When an item came back and the compact editor is open, the command re-targets it
(`ui.openEditor({id, mode: "compact", focus: false})`, A11): focus stays on the stepped item, so the
next `j` keeps walking; an open of the shown task (`Enter`, a click on its row, the palette's "Open")
then takes focus into the title.

### 4.6 Seam: multi-selection (A2)

A later step would widen `Selection` to `{ids, anchor}`, let key bindings and variants answer a set, and
give the task commands an `{ids}` form whose mutations form one step. Nothing in M4c assumes more than
one task, and nothing blocks the widening: the port is the only reader.

## 5. Keys and commands

### 5.1 Key bindings (A7, ADR 0015)

```ts
// commands/types.ts
export interface KeyBinding<K extends CommandId> {
  /** One key of the single-key grammar (`x`, `1`, `alt+ArrowUp`, `Space`); no sequences. */
  shortcut: string;
  /** The cheat sheet's label when the arguments do not resolve now ("Priority: High"). */
  title: string;
  /** The arguments the key runs the command with now; `undefined`: the key is not handled (its default stays). */
  args(ctx: CommandContext): CommandArgs[K] | undefined;
}
interface Command<K> { /* … */ keys?: readonly KeyBinding<K>[] }
```

- `createRegistry` checks uniqueness over every `shortcut` and every `keys[].shortcut` together.
- The keymap answers `{id, binding?: number}`; `handleKey` resolves `args = binding.args(ctx)`: `undefined`
  → returns `false` (nothing prevented); else `available(id, args)` → run, `preventDefault`. A plain
  `shortcut` runs with no arguments as before.
- The grammar gains the named key **`Space`** (`e.key === " "` reads as `Space`; a space inside a
  shortcut string still separates a sequence).
- `Commands` gains `keyFor(id, args): string | undefined` (the binding whose `args(ctx)` shallow-equals
  `args`, else the plain shortcut when `args` is undefined; the palette's hint, A24) and
  `bindings(id): readonly {shortcut, title, args()}[]` (the raw bindings; the cheat sheet titles its rows:
  the command's title for the binding's current arguments when they resolve, else the binding's `title`;
  as built, whole-branch review: first `keys(id)` titled in the runner, moved to the palette chunk).

### 5.2 Activation keys (A8)

In `keymap.match`, a combo of exactly `Enter` or `Space` returns no match when the target is a control —
`button`, `a[href]`, `summary`, `input` (any type; text fields are already guarded), `select`,
`textarea`, or `[role=button|checkbox|radio|switch|tab|option|menuitem|menuitemradio|menuitemcheckbox|gridcell|treeitem]`
— unless the target carries `data-task-open`. The body, the ribbon scroller and other non-controls let
them through. So `Enter` on "Today" clicks "Today", `Space` on a checkbox toggles it, and on a task's
open control both run `task.open` on the selection (which focusing that control made it).

### 5.3 Command table

| Id | Title | Keys | Arguments / result |
|---|---|---|---|
| `nav.next` | Next task | `j` | void; effect: `ui.stepSelection(1)`, re-target a compact editor without moving focus (A11; an open of the shown task then takes it); available on the home route |
| `nav.prev` | Previous task | `k` | same, `-1` |
| `task.toggleDone` | Complete / Mark as not done | **`x`** → `{id: subject}` (binding title "Complete or reopen") | unchanged command |
| `task.setPriority` | Priority: High… | **`1`** High (3), **`2`** Medium (2), **`3`** Low (1), **`0`** None (0) → `{id: subject, priority}` | unchanged |
| `task.open` | Open | **`Enter`** → `{id: subject, mode: "compact"}` ("Open"); **`Space`** → `{id: subject, mode: "full"}` ("Open full screen") | unchanged (narrow still forces full) |
| `task.delete` | Delete task | **`Backspace`**, **`Delete`** → `{id: subject}` | unchanged ("Task deleted · Undo") |
| `task.moveUp` | Move up | **`alt+ArrowUp`** → `{id: subject}` | **new**, data: the task one open sibling earlier (A15), the ADR 0006 rebalance when needed, `coalesce: "order:<id>"` (a press that rebalances touches other tasks, so it is its own step: ADR 0008's footprint); variants `[{id: subject}]` |
| `task.moveDown` | Move down | **`alt+ArrowDown`** | **new**, one open sibling later |
| `task.shift` | Move 15 minutes earlier / later · Move to the previous / next day | **`shift+ArrowUp`** `{minutes: -15}`, **`shift+ArrowDown`** `{minutes: 15}`, **`shift+ArrowLeft`** `{days: -1}`, **`shift+ArrowRight`** `{days: 1}` (with `id: subject`) | **new**, data: one `setSchedule` UPDATE from `model/schedule` `shiftSchedule` (A16), `coalesce: "shift:<id>"`; no variants (`when` refuses no arguments, M4a's palette guard) |
| `task.create` | Create task | — | gains `id?: string`: a client-made UUIDv7 (invariant 5); unavailable when that id exists already (A20) |
| `calendar.view` | Day view / Week view / N days view | **`d`** day, **`w`** week, **`m`** days | **replaces** `calendar.dayView` / `weekView` / `daysView` (A7); `{view}`; variants `day`, `week`, `days`; same `when` (R6 of M3a) |
| `calendar.goToDate` | Go to date… | `g d` | **new**, effect (A19): home when off it, `showPane("calendar")` when narrow, `await ui.pickDate({title: "Go to date"})`, then `calendar.scrollTo({day})` and `focus({kind: "calendar"})`; cancelled → `{ok: false, error: "cancelled"}`; available everywhere |
| `calendar.newTask` | New task in calendar | `shift+c` | **new**, effect (A20): `showPane("calendar")` when narrow, `focus({kind: "calendarDraft"})`; same `when` as `task.new` |

- `FocusTarget` gains `{kind: "calendarDraft"}`; `CalendarScrollTarget` gains `{day: number}` (epoch day:
  the calendar scrolls there, Week aligned to the week start, smooth within 4 periods as `scrollToDay`
  decides).
- `calendar.setDays` keeps its variants without the current N (that row is now `calendar.view {view:
  "days"}`, titled "N days view").
- Every new user action is a registered command with a title; the cheat sheet shows every key (A24).

### 5.4 Variants (ADR 0013, A5)

The task commands with variants (`task.toggleDone`, `delete`, `pickList`, `indent`, `outdent`,
`startRename`, `setPriority`, `schedulePreset`, and the new `moveUp` / `moveDown`) answer for the
subject of §4.4. `nav.next` / `nav.prev`, `calendar.goToDate` and `calendar.newTask` are void and appear
by availability.

### 5.5 `shiftSchedule` (`model/schedule`, A16)

```ts
/** The schedule moved by whole quarter hours or days in `zone`'s wall time; null when the move is not allowed. */
export function shiftSchedule(s: Schedule, by: { minutes?: number; days?: number }, zone: string): Schedule | null;
/** A timed schedule on `day` at `minute` for `durationMin` (the draft's slot, A20). */
export function slotSchedule(day: PlainDate, minute: number, durationMin: number, zone: string): Schedule;
```

- `none` → null. `allDay`: `days` shifts both dates; `minutes` → null.
- `timed`, `days`: both ends move by `days` on the wall clock (same wall times; DST-safe through
  `atWallTime`).
- `timed`, `minutes = ±15`: the new start is the next grid line in that direction (`snapMinute`, so an
  on-grid start moves by exactly 15); the duration is kept. A schedule inside one local day (end ≤ 24:00
  of the start's day) that would leave it → null; a schedule already crossing midnight moves freely.
- The command checks `validSchedule` and `!sameSchedule` like `task.setSchedule`.

## 6. Sidebar (`features/sidebar`)

### 6.1 Rendering the selection

- `aside` gets `data-surface="sidebar"`. New optional props `selectedId?: string` and `selectedKey?:
  string` (from `Shell`, A31). A task slot is selected when its key equals `selectedKey`, else (no key)
  when it is the first row of `selectedId`; it gets `.selected` (background `--sidebar-accent`, the row's
  radius) (A22).
- `pinnedIndex` = the focused row, else the selected row (A28).
- `TaskRow`'s title button carries `data-task-open` (the search results use the same widget).

### 6.2 `j` / `k` (A10)

`export function stepSelection(by: 1 | -1): Selection | undefined`:

- searching → the results' `step(by)` (the lazy chunk; over its task rows in display order);
- else, over `rows`: from the selected row's index, else the focused row's (`focusedKey`), else the first
  row at the viewport's top (`j`) / the last at its bottom (`k`); the next `kind: "task"` row in that
  direction (`tree-keys.ts` `nextTaskRow`); none → `undefined`;
- focus it (`focusRow`: scrolled into the window first, `withRow`), return `{id, surface: "sidebar", key}`.

### 6.3 Tree keys (A12)

A `keydown` on the list scroller, ignored with any modifier and when the target is inside an `input`,
`textarea`, `[contenteditable]` or `[role=menu]`; handled keys are `preventDefault`ed, so the window's
shortcuts (`←` / `→` periods) never see them:

| Key | Effect (from the row holding focus) |
|---|---|
| `↓` / `↑` | focus the next / previous row that has a main control (every kind but the drafts) |
| `→` | a collapsed list, group, task with children or closed "Completed" → expand it (`sidebar.toggleCollapsed {key}` / `sidebar.toggleDone {listId}`); an expanded one → focus its first child row; a leaf → nothing |
| `←` | an expanded one → collapse it (same commands); else → focus its parent row: the nearest row above with a smaller indent level (a subtask → its parent task; a task → its list or group; a list → its parent list; a toggle or an add row → its list or group) |
| `Home` / `End` | the first / last row |

The pure part is `tree-keys.ts` `treeKey(rows, index, key) → {focus: rowKey} | {toggle: CollapseKey} | undefined`
over a row's indent level (list → `depth`; task, toggle, add row → `depth + 1`, as rendered; group,
"New list" → 0). Focus goes through the existing `focusRow(key)`; a row's main control is its title
button, name button, group button, toggle or add button.

### 6.4 Move up / down

The commands (§5.3) build their step from the task's live open siblings (same list, same parent:
`siblingsOf`), through the same code as `task.move` (the index one earlier or later, `keyForDrop`, the
ADR 0006 rebalance). The focused row moves with its task (the keyed slot), and focus survival puts focus
back on it if the DOM move blurred it (`focusTarget`'s "itself if it only moved").

## 7. Calendar (`features/calendar`)

### 7.1 The surface and the selected item

- `.ribbon-box` gets `data-surface="calendar"` (A3). New optional prop `selectedId?: string`. The
  selected card or bar gets `.selected` (a 2 px `--ring` outline on its button; the focus ring wins while
  it is focused).
- Card and bar buttons carry `data-task-open` (A8).

### 7.2 One Tab stop, reading order (A13)

- `keyboard.ts` `readingOrder(from, to, header, gridOf) → string[]` (pure): for each day `d` in `[from,
  to]`, the header items whose first visible day `max(item.from, from)` is `d`, by lane; then
  `gridOf(d)` by start minute, longer first (`DayColumn`'s order). `Calendar` derives `order` over the
  visible days `[left, left + days − 1]` from `cal.header` and `cal.day(d).grid`.
- `roving` = `selectedId` when it is in `order`, else `order[0]`. Each card and bar button gets
  `tabindex={item.id === roving ? 0 : -1}`; their checkboxes always `-1`. This replaces the `away`
  tabindex of cards and bars (P21's buffer-day rule is subsumed: only one in-view item is a stop); "+N"
  and the corner toggle keep theirs.
- `Enter` / `Space` on the focused button run `task.open` through the key bindings (§5.2); a click and a
  double-click are unchanged.

### 7.3 `j` / `k` (A10, A14)

`export function stepSelection(by: 1 | -1): Selection | undefined`: from `selectedId`'s index in `order`
(missing → `order[0]` for `j`, the last for `k`); the next item, or `undefined` at an end; focus its
button with `focus({preventScroll: true})` and reveal it vertically (`block: nearest` inside the grid's
visible area, below the sticky rows; a bar needs no vertical reveal); return `{id, surface: "calendar"}`.

### 7.4 Keyboard moves (A16, A17)

`shift+arrows` are `task.shift` (§5.3); the card moves through the normal store change (one per press,
coalesced into one undo step). Invariant 12 is about pointer gestures (a ghost, one commit at the drop);
a key press is a discrete command whose one commit is the press itself, so nothing here bends it. After a run of **this tab's** command (`commands.onHistoryChange` raises an
`afterRun` flag until the next macrotask, as the sidebar does) that changed the selected task's schedule
while focus is in the calendar, the calendar reveals the selected item: its day outside `[left, left +
days − 1]` → `ribbon.scrollToDay` so it is visible (the nearest edge; Week: its week start), then the
vertical reveal of §7.3. A remote change and the editor's own date changes never scroll (M3a §6.3, P19).

### 7.5 Focus survival

An `$effect.pre` notes the task id of the calendar item holding focus and the current `order`; after the
update, when focus fell to the page (`document.body`): the same task's item if it is rendered (it moved
day or lane: a keyed `{#each}` in another column remounts it), else `keyboard.ts`
`survivor(prevOrder, order, gone)` (the next item that is still there, else the previous), focused as in
§7.3. Focus elsewhere is never touched.

### 7.6 The draft by keyboard (A20, A21)

- `export function openDraftAtSlot(): void` (the focus port `calendarDraft`): the slot is today at the next
  quarter hour after now (at most `1440 − duration`) when today is in `[left, left + days − 1]`, else 09:00
  on `left`; the duration is `prefs.defaultDurationMin`; the schedule is `slotSchedule`. It opens the
  draft through the same path as `gestures.ondraft` (an open draft is resolved first, its field focused at once) and scrolls
  the grid so the slot's minute is in view (at a third of the height when it is not; on a narrow pane
  shown in this same turn, once its ribbon has re-measured, plan R20).
- `Enter` (titled): `resolveDraft` passes `id = uuidv7()` to `task.create`; when it ran, after a tick the
  new item's button is focused (§7.3), which selects it; a press outside and a Tab out never move focus.
- `Draft.svelte` gains `onleave`: a `focusout` whose `relatedTarget` is an element outside `[data-draft]`
  calls it, and `Calendar` resolves the draft (titled → `task.create`, empty → discarded). A `focusout`
  with `relatedTarget === null` (window blur, `clearDraft`'s programmatic blur, F6) does nothing.

### 7.7 Go to date

`CalendarScrollTarget {day}`: `scrollTo` computes `target = v.view === "week" ? weekStartDay(day,
weekStart) : day`, clears `pending` and calls `ribbon.scrollToDay(target, true)` (a far jump is instant,
`scrollToDay`'s rule); a lifted card is lowered as for any period jump.

## 8. Palette and cheat sheet (`features/palette`)

- **Lazy chunk (A23):** `app/palette-chunk.ts` `loadPalette()` (`createChunkLoader(() =>
  import("../lib/features/palette"))`, `app/editor-chunk.ts`'s loader) and `loadedPalette()` (the module
  once it resolved, synchronously). `OverlayHost` renders `Palette` / `ShortcutSheet` from the loaded
  module; while the chunk is loading it renders nothing and asks for it (the overlay state stays, so the
  dialog appears when it lands). `Shell` calls `preloadWhenIdle(loadPalette)`. `vite.config.ts` names the
  chunk of facade `src/lib/features/palette/index.ts` `assets/palette-[hash].js`; `.size-limit.json` gains
  `{name: "palette", path: "dist/assets/palette-*.js", gzip: true, limit: "8 KB"}`;
  `scripts/check-entry.mjs` fails when a `features/palette/` module or `lib/search/fuzzy.ts` is in the
  entry chunks.
- **Subject:** unchanged code; the variants it lists now follow §4.4, so "Complete", "Priority: High",
  "Move up"… act on the selection.
- **Hints (A24):** a row's shortcut is `commands.keyFor(id, args)` (`x` on "Complete", `1` on "Priority:
  High", `D` on "Day view").
- **Cheat sheet (A24):** a command with `keys` contributes one row per binding (`commands.bindings(id)`, titled by the sheet), in
  its id-prefix group (`nav.*` → Navigation, `calendar.*` → Calendar, `task.*` → Tasks); bindings with
  the same title merge into one row with both keys ("Delete task · ⌫ ⌦").

## 9. Accessibility

- **Focus vs selection.** Moving the selection by keyboard (`j` / `k`, tree keys, Tab into the calendar)
  moves real focus to the item's open control, so assistive technology announces its accessible name
  (a row's title button; a card's "title, day, range"). The selection outlives focus only to keep the
  subject while focus is in the palette or the editor; the tint shows it then (A22).
- **Roles.** No `listbox`, `grid`, `tree`, `aria-selected` or `aria-current`: rows and cards hold several
  controls (M4b A19). The calendar's items use roving `tabindex` without a composite role; the sidebar
  keeps its Tab order and adds arrow keys.
- **Keys are discoverable** in the cheat sheet (`?`) and as palette hints; every key is a command.
- **Safari** (F3): `g c` then `j`, or `g i` then `↓` / `j`, reach every item without Tab.
- `Enter` / `Space` never take over a button that is not a task's open control (A8).

## 10. ADR 0015 and foundation amendments

[ADR 0015](../adr/0015-selection-and-key-bindings.md) records: key bindings with arguments on commands
(`keys`), the activation-key rule, the selection as app-owned UI state behind `UiPorts`, its set / keep /
clear rules, the subject of task commands (selection, else the open editor's task), and multi-selection
as a seam. It amends ADR 0013 decision 2 (the subject's source) and closes its shortcut seam; it folds M3a
P17. Foundation notes: §8.1 (a command may bind keys with arguments; the subject is the selection),
§8.3 (the selection keys act on ADR 0015's selection; M4c's added keys).

## 11. Testing and budgets

### 11.1 Tests

- **Unit (Vitest, Node):**
  - registry: duplicate keys across `shortcut` and `keys`, `Space`, a binding with a sequence refused;
  - keymap: bindings answer `{id, binding}`; `Enter` / `Space` on a button, link, checkbox, `[role=tab]`
    → no match, on `[data-task-open]` and on the body → match; `j`, `x`, `1`, `g d` in the Russian layout
    (`key: "о"`, `code: "KeyJ"` …);
  - runner: `handleKey` with a binding whose `args` is `undefined` returns false and does not prevent;
    with args runs `available` then `run`; `keyFor`, `keys` titles (resolved and static);
  - `formatShortcut` glyphs (A25);
  - defs: `subject` (selection first, editor fallback, trashed → none); each binding; `nav.next` /
    `nav.prev` (step, compact editor re-target, full editor untouched); `task.moveUp` / `moveDown` (top,
    bottom, subtasks, a done sibling skipped, a flat-mode list boundary, rebalance, three presses = one
    undo step); `task.shift` (snapping, a midnight clamp, a cross-midnight task, all-day days, none,
    coalescing); `task.create {id}` (used id refused, undo hard-deletes); `calendar.view` (variants,
    keys, titles); `calendar.goToDate` (route, pane, pick, cancel, `scrollTo({day})`, focus);
    `calendar.newTask` (pane, focus kind); the palette guard (`VOID`) still holds;
  - `model/schedule` `shiftSchedule` (a DST day in `Europe/Berlin` and `America/New_York`), `slotSchedule`;
  - `features/sidebar/tree-keys.ts` (`nextTaskRow`, `treeKey` over List, Priority and Tag rows);
  - `features/calendar/keyboard.ts` (`readingOrder`: a bar running in from the left, lanes, start ties;
    `survivor`);
  - `app/selection.svelte.ts` (`track` over stand-in elements: a row slot, a card's checkbox, a list row,
    the toolbar, the palette; `adopt`; the narrow rule in `Shell`'s port is covered in the browser test).
- **Browser (Vitest browser mode, Chromium and WebKit):**
  - `Sidebar`: `stepSelection` focuses and reveals a windowed row, the tint, the selected row pinned
    while scrolled away, tree keys (collapse / expand through commands, parent, first child, Home / End,
    ignored in a rename input), results `step`;
  - `Calendar`: one tabbable item (the selected one in view, else the first in reading order), checkboxes
    `-1`, `stepSelection` order across days with header bars, focus survival after `task.shift` to the
    next day, the reveal after a keyboard move only (a remote move scrolls nothing), `openDraftAtSlot`
    (today and not), the draft's Tab out (titled creates, empty discards, a programmatic blur keeps),
    `Enter` focuses the created card; `Space` on a focused card opens the full editor once (no compact
    open first) and `Enter` the compact one (the native click is prevented);
  - `DatePickerHost` (arrow keys, `Enter` picks, `Esc` cancels, a second request answers the first with
    `undefined`); `Palette` (binding hints), `ShortcutSheet` (binding rows, merged titles).
- **e2e (Playwright `auth` and `auth-webkit` for both specs; WebKit is where a click focuses nothing, F3):**
  - `selection.spec.ts`: click a row then `x` completes it (and in WebKit, where the click focuses
    nothing); `j` / `k` walk rows across lists and into an open "Completed"; `1 2 3 0`; `Enter` compact,
    `Space` full; `Delete` trashes with "Undo"; `alt+↓` ×3 then one `⌘Z` restores the order; tree keys
    collapse a list and walk to a subtask's parent; `⌘K` with a selected row offers its "Priority: High"
    with the hint `1`; `x` in the Russian layout; typing `j` in the search field and a draft runs nothing;
    `j` in the search results; the selection clears when its task is deleted from a second context;
  - `calendar-keys.spec.ts`: Tab from the toolbar lands on one card, a second Tab leaves the calendar;
    `j` walks a day's header bar before its cards and on to the next day; `shift+↓` ×4 then one `⌘Z`;
    `shift+→` keeps the card focused on its new day; `g d` picks a date 40 days away and the calendar shows
    it; `shift+c` opens a draft at the next quarter hour, typing + `Enter` creates and focuses it,
    `shift+↓` moves it; a draft left by Tab is created (titled) or gone (empty).
- **Existing tests updated:** `Calendar.browser.test.ts` "the buffer days are out of the Tab order…"
  becomes the roving test; tests and e2e naming `calendar.dayView` / `weekView` / `daysView` move to
  `calendar.view`.

### 11.2 Budgets (foundation §12.1; client budgets on the production runtime, ADR 0009)

| Budget | Target | Where |
|---|---|---|
| `j` / `k` in the sidebar, 10 000 tasks → next paint | ≤ 16 ms p95 | `selection-budget.spec.ts` (Chromium, production build) |
| `x` on the selected row, 10 000 tasks → next paint | ≤ 16 ms p95 | same |
| `j` / `k` in the calendar, 500 tasks in the visible week → next paint | ≤ 16 ms p95 | same (`seedWeek`) |
| `shift+↓` on a selected card (500-task week) → card laid out + next frame's paint | ≤ 16 ms p95 | same (the method of `calendar-budget.spec.ts` (6)) |
| `nextTaskRow` / `treeKey` over 10 000 rows; `readingOrder` of a 500-item week | ≤ 1 ms p95 each | Vitest budget project |
| `⌘K` → palette painted (chunk preloaded) | ≤ 16 ms p95 (unchanged) | `palette-budget.spec.ts` |
| App shell | ≤ 150 KB gz; **M4c target ≤ 149.0** (147.5 before) | size-limit (`pnpm size`), §12 |
| Palette chunk | ≤ 8 KB gz (new) | size-limit |
| Sidebar search, search worker, editor chunks | unchanged limits | size-limit |

## 12. Shell budget

- **Before:** 147.47 KB gz (F11). **Budget:** 150 KB (foundation §12.1). **M4c target:** ≤ 149.0 KB
  after M4c, net ≤ +1.5 KB (A29).
- **Estimate of what M4c adds to the shell** (gz, from the sourcemap density of similar code: commands
  ≈ 5–6 B per line, components more): key bindings in registry / keymap / runner ≈ 0.25; the new commands,
  bindings and `subject` ≈ 1.2; `shiftSchedule` / `slotSchedule` ≈ 0.2; `app` selection state, listeners,
  ports and `DatePickerHost` ≈ 0.6; sidebar step, tree keys, tint ≈ 0.5; calendar roving, order, step,
  survival, reveal, draft slot and Tab out ≈ 0.7; `formatShortcut` glyphs ≈ 0.1. **Gross ≈ 3.5 KB.**
- **What leaves the shell:** the palette and the cheat sheet with `fuzzy.ts` (A23, F11) ≈ 3–3.5 KB (less
  than the proportional estimate once gzip loses the shared dictionary). **Net ≈ 0 to +1 KB.** The
  binding-display code (`keyFor` / `keys` consumers) lives in the palette chunk.
- **Order:** the palette move is the plan's first task, so every later task's `pnpm size` reads against
  the reclaimed shell. A task whose build crosses 149.0 KB stops and reports.
- **Levers if it does not fit** (in this order): `DatePickerHost` into the palette chunk (it is reached
  only through `g d`, an awaited effect); the search results' `step` stays in its chunk (it is); the
  sidebar tree keys behind the first arrow keydown (a tiny lazy module); the editor's `SchedulePanel`
  behind the date chip (a larger refactor, M5).

## 13. Layering and files

- **No new layer or directory**, so `scripts/layers.mjs` is unchanged (check it). New files:
  `app/selection.svelte.ts` (+ test), `app/palette-chunk.ts`, `app/DatePickerHost.svelte` (+ browser
  test), `features/sidebar/tree-keys.ts` (+ test), `features/calendar/keyboard.ts` (+ test).
- **Changed:** `lib/commands` (`types.ts`, `registry.ts`, `keymap.ts`, `runner.svelte.ts`,
  `defs/{app,task,calendar,index}.ts`), `lib/model` (`schedule.ts`, `task.ts` `createTask {id?}`),
  `lib/widgets` (`shortcut.ts`, `TaskRow.svelte` `data-task-open`), `features/sidebar` (`Sidebar.svelte`,
  `SearchResults.svelte`, `results.ts`), `features/calendar` (`Calendar.svelte`, `Card.svelte`,
  `HeaderLanes.svelte`, `DayColumn.svelte`, `Draft.svelte`), `features/palette` (`palette-rows.ts`,
  `ShortcutSheet.svelte`, `groups.ts`), `app` (`Shell.svelte`, `OverlayHost.svelte`), `web/vite.config.ts`,
  `web/.size-limit.json`, `web/scripts/check-entry.mjs`, `web/test/commands-fixtures.ts` (`fakeUi`:
  `selection`, `stepSelection`, `pickDate`).
- Every touched `AGENTS.md` in the same commit as its change: `lib/commands`, `lib/model`, `lib/widgets`,
  `features/sidebar`, `features/calendar`, `features/palette`, `app`, `lib/search` (fuzzy now reaches the
  shell only through the palette chunk).

## 14. Carried items and where they land

| Item | Where |
|---|---|
| Selection model and the §8.3 keys (brainstorm §5) | here (§4, §5) |
| Palette task context → the selection (M4a R4, ADR 0013 decision 2) | here (§4.4, §8) |
| Keyboard reorder in a list (M2b follow-up) | here: tasks (§6.4); lists → seam (A15) |
| Tree keyboard navigation in the sidebar (M2b/M2c) | here (§6.3) |
| Calendar Tab order "by day, then the header" (M3a P18 seam) | here as the reading order of a one-stop calendar (§7.2, A13) |
| Argful shortcuts and `calendar.view` (M3a P17) | here: folded (A7) |
| Keyboard equivalents of the gestures (M3b non-goal): move by keys / go to slot | here (§7.4, §7.6); resize and stretch → later (A18) |
| A keyboard way to resolve a calendar draft after Tab (M3b deferred) | here (§7.6, A21) |
| Selection keys in the search results (M4b non-goal) | here (§6.2) |
| Named keys shown raw in menus and the cheat sheet | here (A25) |
| `#tag` typed in a task title (M2c; brainstorm §5) | later — M5 brainstorm candidate (A26) |
| e2e "a backlog task given a date shows in the sidebar" (M3a P13) | M5 |
| Multi-selection | seam (§4.6) |
| M3b: keyboard scrolling does not lower a lifted card | stays in HANDOFF (a touch-only state; not touched here) |

## 15. Definition of done

- Everything in §4–§9 is implemented; the tests and budgets of §11 are green; `make check` is green.
- The shell is ≤ 149.0 KB gz and the palette chunk ≤ 8 KB gz; `check-entry` guards the palette's
  absence from the entry chunks.
- ADR 0015 is accepted by the owner or stays "proposed"; foundation §8.1 / §8.3 and ADR 0013 point to it.
- Every touched `AGENTS.md`, root `AGENTS.md` status (M4c done → M4 complete; next: M5 brainstorm) and
  `docs/HANDOFF.md` are updated; the M3a spec's Tab-order bullet and P17 note point here.
- The owner has tried `j` / `k`, `x`, `1 2 3 0`, `Enter` / `Space`, `Delete`, `alt+↑/↓`, the tree keys, the
  calendar's Tab stop, `shift+arrows`, `g d` and `shift+c` in Chrome and Safari (may be deferred to the
  owner's morning check, as M4b's was).

# Multi-selection — Design

- **Status:** approved by the owner 2026-11-18 and **implemented on `polish/multi-select`** (2026-11-19, not merged; awaiting the owner's Chrome / Safari check); see the plan's [as-built deviations](../plans/2026-11-18-multi-select.md#as-built-deviations) for every place the code differs from this text. Decisions
  marked **[owner]** are binding; **[agent]** marks the agent's calls with their reason and cost if wrong
  (§9), for the owner to check while reading.
- **Parent:** [M4c selection](2026-11-16-m4c-selection-design.md) (§4.6 names this step as a seam: A2),
  [ADR 0015](../adr/0015-selection-and-key-bindings.md) (decision 5), [M3b gestures](2026-11-15-m3b-calendar-gestures-design.md)
  and [ADR 0012](../adr/0012-calendar-gestures.md), [M2b](2026-11-13-m2b-lists-sidebar-design.md) (sidebar drag),
  [M5b repeat](2026-11-17-m5b-repeat-design.md) (occurrences), foundation §12.1 (budgets).
- **Adds:** ADR 0023 "Multi-selection" (§8), amending ADR 0015 decisions 3–5.
- **Branch:** `polish/multi-select` (worktree `../todopia-multiselect`).

---

## 1. Intent

Today one task at a time can be selected (M4c). The owner wants to select **several tasks at once, in the
calendar and in the sidebar, with the mouse and with Shift / ⌘**, and act on all of them in one go. The
motivating cases (owner): **"move everything to the next day"** and **"delete all of these"**; also
completing, reprioritising and moving to another list. It is "a very important feature" (owner).

The hard UX constraint (owner): **dragging on an empty calendar slot creates a task**, and that must keep
working. The selection gestures must be intuitive without breaking it.

**Goals**

- One selection model holding a **set of tasks**, shared by the sidebar and the calendar (M4c's model,
  widened as ADR 0015 decision 5 foresaw).
- Four ways to select [owner: "take all four"]:
  1. **Modifier clicks:** `⌘`-click (Ctrl on other platforms) toggles a task in the set, in both surfaces;
     `Shift`-click selects a range in the sidebar; in the calendar `Shift`-click works as `⌘`-click.
  2. **Rubber band:** `Shift` + drag on empty calendar space draws a selection rectangle (`⌥` too: ADR 0023's
     amendment of 2026-11-19); a plain drag still draws a new task; holding `Shift` or `⌥` over empty space shows
     a crosshair cursor.
  3. **Day select:** a click on a day's date label (`Mon 23`) selects every task item of that day;
     `Shift`-click on another date extends to the days between; `⌘`-click adds or removes a day.
  4. **Selection bar:** while two or more tasks are selected, a floating bar shows the count and the bulk
     actions; `Esc` or its ✕ clears the selection.
- Acting on the set: **dragging any selected item moves them all** by the same offset (calendar) or to the
  same place (sidebar); the existing keys (`shift+←/→`, `shift+↑/↓`, `⌫`, `x`, `1 2 3 0`, `b`) and the
  palette's task commands act on the whole set. **Every bulk action is one undo step** (invariant 4).

**Non-goals (later; seams noted)**

- **Touch multi-selection** (long-press to enter a selection mode) — its own step [agent, owner agreed to
  defer]. Touch keeps today's single selection; the bar still works when a set exists.
- `⌘A` (select all in a surface) and rubber band in the sidebar (a plain drag there reorders).
- Bulk tag editing, bulk repeat / reminders, bulk rename, bulk indent / outdent, bulk Move up / down.
- Resizing or stretching several items at once.

**Anti-goals** (a failure even if it works)

- Breaking drag-to-create, the click that opens the compact editor, or any single-task behaviour of M4c.
- A bulk action that becomes N undo steps, or that half-applies without telling the user.
- A key or bar action acting on tasks the user cannot see are selected (a hidden pane, a task gone).
- Re-rendering every card or row when one item joins or leaves the set.

## 2. What exists today [finding]

- `app/selection.svelte.ts` holds `current: Selection | null` = `{id, surface, key?, occurrence?}`; it is set
  by a focus or primary press on a task item inside a `[data-surface]`, kept outside every surface, cleared
  by anything else inside one; `guardSelection` clears it on route / engine change, a trashed task and a stale
  occurrence. `UiPorts.selection()` is the only reader for commands.
- The subject of task commands (`commands/defs/task.ts` `subject(ctx)`) is the selection, else the open
  editor's task; key bindings (`keys`, ADR 0015) resolve their `args` from it. **One key maps to one command**
  (the registry throws on duplicates) and **commands cannot run commands inside a step** (ADR 0005).
- Calendar gestures (`features/calendar/gestures.svelte.ts`) commit one `task.setSchedule` or `task.headerMove`
  per gesture; the sidebar's drop (`Sidebar.svelte` `runDrop`) runs one `task.move` / `task.setPriority` /
  `task.retag`; sidebar → calendar drops go through `widgets/drag` zones. All carry one task (`DragItem`).
- Only `task.delete` asks a question (for a repeating task: Only this / All future / All unfinished); moves of
  an occurrence detach it into a copy silently (M5b A14).
- The calendar's date labels (`Ribbon.svelte` `.date`) are not interactive today.

## 3. Approaches

### 3.1 Resolving the drag conflict (decided with the owner)

| Option | Verdict |
|---|---|
| **Modifier-gated rubber band (`Shift` + drag) + modifier clicks + day select + selection bar** | **Chosen** [owner]. Plain drag keeps creating; each way covers a case: a few tasks (⌘-click), a whole day (date label), a block of a week (band), discoverability (bar). |
| Plain drag on empty space = rubber band, create by double-click (Finder / Figma) | Rejected: breaks the calendar's primary gesture the owner relies on. |
| A selection-mode toggle button | Rejected: an extra click and a mode users forget to leave. |
| Long-press then drag = band | Rejected: slow and undiscoverable with a mouse. |
| Band started from the time gutter or the date row | Rejected: awkward, no prior art. |

### 3.2 Making commands act on a set (agent's call; the owner handed over the how)

| Option | Verdict |
|---|---|
| **A set form on the existing task commands** — their args accept `{items: Subject[]}` beside `{id, occurrence?}`; one command computes all mutations, one step | **Chosen** [agent]. It is ADR 0015's stated seam; one key still maps to one command; keys, palette variants, context menus and undo stay derived from the registry (invariant 2). |
| New bulk commands (`tasks.complete` …) | Rejected: a key maps to one command, so `x` could not serve both; doubles the registry. |
| A runner "batch" that runs a command per id inside one step | Rejected: ADR 0005 forbids nested steps for a reason (each run reads the store its predecessor has not changed yet); it would need a projected store. |

## 4. The selection model (ADR 0023)

### 4.1 State

`Selection` widens; the existing fields stay and name the **primary** item (the last one clicked, focused or
stepped to), so every single-task reader keeps working unchanged:

```ts
export interface SelectionItem { id: string; surface: SelectionSurface | null; key?: string; occurrence?: string }
export interface Selection extends SelectionItem {
  /** Every selected item, the primary included; length ≥ 1. A task appears at most once per occurrence. */
  readonly items: readonly SelectionItem[];
  /** The sidebar row key a Shift-click range starts from (the last plain or ⌘-clicked sidebar row). */
  readonly anchor?: string;
}
```

Identity of an item = `id` + `occurrence` (a sidebar row and a calendar card of the same non-repeating task
are the same item; in Tag mode the sidebar's per-tag rows of one task are one item). `AppSelection` gains
`toggle(item)`, `extendTo(key)` (sidebar range), `selectMany(items, {add})` (day select, band) and
`remove(predicate)`; it keeps `set`, `adopt`, `select`, `track`, `press`, `release`.

### 4.2 How it changes

| Event | Effect |
|---|---|
| Plain press / focus on a task item | Single selection (today's behaviour) — **except** a press on an item already in a multi-set: the set is kept until `pointerup`; no drag → collapse to that item (and today's click behaviour runs: the compact editor opens); a drag → the whole set drags. |
| `⌘`/Ctrl + press on a task item (either surface) | Toggle the item; it becomes the primary when added; the editor does not open. Removing the last item clears. |
| `Shift` + press on a sidebar task row | Range: every **task row** between the anchor row and this row in the sidebar's current row order (visible rows only, list and group rows skipped), replacing the set; the anchor stays. No sidebar anchor → acts as `⌘`. |
| `Shift` + press on a calendar item | As `⌘` (no meaningful range on a calendar) [owner]. |
| Press on a date label (no modifier) | The set = that day's items (§6.3); the primary = its first item in reading order. |
| `Shift` / `⌘` + press on a date label | Shift: the days between the last clicked date and this one (inclusive); `⌘`: toggle that day's items. |
| `Shift` or `⌥` + drag on empty calendar space | Rubber band (§6.2); adds to the current set. |
| `shift+j` / `shift+k` | Extend the set by the next / previous task item (M4c's `j`/`k` order) and step the primary there; plain `j`/`k` collapse to a single selection and step. |
| `Esc` with a multi-set or a marked lone item (ADR 0023: a ⌘ / Shift press, a day select or the band picked it; no overlay open) | Clear the selection (the marked item: owner bug 2026-11-22). |
| Anything that clears today (a press elsewhere in a surface, route / engine change) | Clear. |
| A task trashed or gone, or an occurrence stale (`guardSelection`) | Remove **that item**; the set is cleared only when empty; a removed primary passes to the last remaining item. |

A modifier press on the checkbox of a card or row only toggles completion, as today (no selection change).

**What is seen is what is selected** [owner bugs, 2026-11-19; ADR 0023]: a ⌘ / Shift press, a ⌘ date label and the
band build on the current selection only when the person can see it — a set, a sidebar row (its tint), any lone item
in keyboard mode (its ring), or a lone item picked by one of these gestures (outlined, §4.4). A lone calendar item (or an
editor's task) picked by a plain press, a focus or an editor open has no outline (A22), so the gesture starts from what
was clicked. `shift+j` / `shift+k` always build on it (the ring follows the keyboard).

### 4.3 The subject

`subject(ctx)` keeps answering the primary (single-task commands such as Open, Rename, Indent, Move up/down
read it). A new `subjects(ctx): Subject[]` answers every live item when the set has ≥ 2, else `[subject]`.
Commands with a set form (§5) build `{items: subjects(ctx)}` in their key bindings and variants when there
are ≥ 2; single-only commands are **unavailable** with a multi-set (their variants answer `[]`, their keys
are not handled), so `Enter` / `Space` do nothing and Rename is absent from the palette [agent].

### 4.4 Visuals

- Every selected sidebar row carries the selection tint. **A selected card / bar in a multi-set (≥ 2 items)
  gets a 2 px inset outline in green, a new token `--selection-ring` (the former brand-green ring values: light `oklch(0.5 0.11 152)`, dark `oklch(0.863 0.077 152)`), in every input mode** [owner, 2026-11-18; the green re-confirmed after `--ring` became neutral grey in `d406744`] — inset
  so packed neighbours are not covered; the list colour, done and faded-occurrence looks stay as they are. A
  single selection keeps the A22 amendment (no outline after a click) — **except a lone item picked by a ⌘ / Shift
  press, a day select or the band, which carries the set's outline** (a set of one; owner bugs 2026-11-19, ADR 0023:
  a ⌘-click that showed nothing looked broken). The outline is drawn by an overlay
  (`::after`), so in a multi-set the primary's keyboard ring (`--ring`, today inset) moves outside the card;
  a single selection looks exactly as today. Rejected: a fill in the list
  colour (loses which list a card belongs to, per-hue contrast work, odd on done cards, a second selection
  language beside the sidebar's neutral tint).
- **Both surfaces** [agent, D13]: with a multi-set every selected task is highlighted wherever it has an item
  (its sidebar row and its card), whichever surface it was picked in — the set is of tasks (D11). A single
  selection keeps A31 as today. One `Set` reaches both surfaces.
- The `selected` state reaches items as a **`Set` of item ids** (and keys) with a per-item boolean derived
  inside each card / row, so a toggle re-renders only the items whose state changed.

## 5. Bulk commands

### 5.1 Which commands take a set

| Command | Key | Set rule |
|---|---|---|
| `task.toggleDone` | `x` | If any item is open → complete every open one (each by today's rules: subtree, repeating occurrence); else reopen all. One completion moment for the set (one sound, sparks on each visible checkbox). |
| `task.delete` | `⌫` / `Delete` | Trash every item; a repeating one asks the Only this / All future / All unfinished question **once**, for all repeating items (title "Delete 5 tasks?", body "2 of them repeat."); without repeating items no question (undoable); notice "5 tasks deleted · Undo". |
| `task.setPriority` | `1 2 3 0` | Every item. |
| `task.shift` | `shift+arrows` | Every item that can take the move; the rest stay (§5.2). Coalesced per set (`shift:<sorted ids>`) so a held key is one step. |
| `task.schedulePreset` | — (palette, bar) | Today / Tomorrow / Next week / No date for every item. |
| `task.pickList` | — (palette, bar) | One list pick; every item moves top-level to the end of that list in reading order. |
| `task.toggleBacklog` | `b` | Into the backlog if any item can go in, else out. |
| `task.setSchedule` / `task.headerMove` / `task.move` / `task.retag` | gestures | Group forms used by the drags of §6–§7 (`items` with a per-item target). |

### 5.2 Rules every set form follows

- **One step:** one `data` result with every mutation; one undo entry; one notice for the set.
- **Topmost only for subtree actions:** for complete, delete, backlog and move-to-list, an item whose ancestor
  is also selected is dropped (it travels with its parent); shift, priority and presets apply to each item.
- **Skip, don't fail:** an item the change does not apply to (an unscheduled task under `shift+→`, a minute
  shift on an all-day task, a timed task that would cross midnight) is left as is; the command is available
  when **at least one** item changes. Exception: the calendar group drag (§6.1), which is rigid.
- **Occurrences:** a calendar item of a repeating task acts on its occurrence exactly as a single command
  would (a move detaches it into a copy, a completion completes that occurrence) — in the same step. The
  selection follows each detached occurrence to its copy (A21 per item).
- **Several occurrences of one series** in the set (a week of a daily task picked by date labels) [agent,
  D14]: `x` completes each selected occurrence; `⌫` asks once and "Only this recurrence" skips each selected
  occurrence, "All future" ends the rule before the **earliest** selected one, "All unfinished" trashes the
  series; a move detaches each into its own copy. The builder groups items by series and computes the step
  against the series' projected state (the mechanism is the builder's).
- **Held `shift+arrows` over a set with an occurrence:** as for one task today, the first press detaches
  (its own step, the selection moving to the copies), and the following presses coalesce under the key of the
  ids after the detach — at most two undo steps per hold [agent, D15].
- **Narrow screens** [agent, D16]: the bar is shown over either pane, so the whole set counts as the subject
  while the bar is visible (the user sees the count); a single selection keeps A30.
- **Titles:** the palette and the bar show the count — "Complete 5 tasks", "Delete 5 tasks", "Priority: High
  (5)", "Move 5 tasks to list…".

## 6. Calendar

### 6.1 Group drag

- A press on a selected card or bar followed by a move drags **the whole set**; every selected item visible in
  the ribbon shows its own ghost moving with the pointer's offset (transform only, invariant 12), drawn as a lone
  drag draws its card or bar: the title, the colour, the photo and the time it would land on (owner 2026-12-22).
- The offset is **rigid**: days for all, minutes for timed items; all-day items move by days only. The offset is
  clamped so that no timed item leaves its day (ADR 0012's grid clamp, applied to the set's earliest start and
  latest end); nothing moves partially.
- **No grid ↔ header conversion in a group drag** [agent]: each item keeps its kind; the pointer over the header
  while dragging a timed set changes only the day offset.
- Items outside the visible days move too (by the same offset) and get no ghost.
- **Unscheduled or backlog items** in the set (picked in the sidebar) do not block the drag and stay as they
  are; the notice says "4 of 5 moved" [agent, D17]. The rigid clamp applies to the scheduled items only.
- One commit = one `task.setSchedule {items}` step (header order keys for bars as `task.headerMove` writes
  them today).
- A plain press on a selected item without a drag collapses the set to it and opens the compact editor (today).
- **Resize and stretch act on the grabbed item only**, set kept [agent].

### 6.2 Rubber band

- `Shift` (or `⌥`, ADR 0023's amendment of 2026-11-19) + press on empty grid or empty header space, then a move
  past the existing drag threshold, draws a rectangle (a `--ring`-tinted translucent box). A `Shift` press with no
  move does nothing (no draft).
- Items whose box intersects the rectangle are highlighted live and **added** to the set on release; `Esc`
  during the band cancels it.
- The band auto-scrolls the ribbon near its edges (the drag's `autoScrollSpeed`).
- While `Shift` or `⌥` is held and the pointer is over empty grid or header space, the cursor is `crosshair`
  (not during a drag: a `⌥`-drag's cursor is `copy`); over a card it stays as it is.
- Mouse and pen only; a touch press keeps its M3b meaning.

### 6.3 Day select

- Date labels become buttons (pointer cursor, a hover tint, `aria-label` "Select tasks on Mon 23
  Nov", the calendar's chip format: the final shell trims dropped a long format of its own). They stay out of the calendar's single Tab stop (keyboard users have `shift+j`) [agent].
- A day's items = the cards starting that day and the header bars whose first day is that day, done ones and
  faded future occurrences included (exactly what the user sees in that column) [agent].
- A click on an empty day clears the selection.

## 7. Sidebar

- Modifier clicks per §4.2 on task rows (search results included; a Shift range there runs over the result
  rows).
- **Group drag:** dragging a selected row drags the set; the drag ghost shows the grabbed row with a count
  badge ("5"). The dropped rows land in their **reading order**:
  - before / after / inside a task or onto a list → `task.move {items}` with consecutive positions (inside: all
    become subtasks; the drop is unavailable if any item would break depth ≤ 10 or a cycle);
  - onto a priority group → `task.setPriority {items}`;
  - onto a tag group (Tag mode) → `task.retag {items}`, each item from the tag of its own row.
- **Sidebar → calendar** with a set: every item is scheduled at the drop slot (timed: the same start, each with
  its default duration, packed side by side; header: the same day) in one step [agent].
- **Items without a row** (a scheduled task the sidebar hides, a calendar-picked task) move with the drop;
  reading order = the selected rows in row order, then the rowless items in the calendar's reading order. A
  calendar occurrence in a sidebar drop stands for its **series** (lists, priority and tags are series fields)
  [agent, D18]. In Tag mode a rowless item has no "from" tag: it **gains** the target tag and loses none.
- Done rows and lingering rows stay non-draggable (today); they can still be selected and acted on by keys and
  the bar.

## 8. The selection bar and the context menu

- Shown while the set has **≥ 2** items; floating at the bottom centre of the window above the content, Loam's
  flat pill style, shadow, enter / leave with the existing motion tokens; on a narrow screen it spans the
  width minus the gutter.

```
┌──────────────────────────────────────────────────────────────────┐
│  5 selected   ✓ Complete   📅 Date ▾   ☰ List…   ⚑ Priority ▾   🗑   ✕ │
└──────────────────────────────────────────────────────────────────┘
```

- Actions are the set forms of §5 run through the registry (the bar is a view of commands, like `⌘K`):
  Complete / Reopen (`task.toggleDone`), **Date ▾** = Next day, Previous day (`task.shift ±1 day`), Today,
  Tomorrow, Next week, No date (`task.schedulePreset`), List… (`task.pickList`), Priority ▾
  (`task.setPriority`), Delete (`task.delete`), ✕ clears (`selection.clear`, a new effect command bound to
  `Esc` in the multi case). Each button shows its key in its tooltip.
- An unavailable action is disabled with the reason in its tooltip.
- The bar lives in a lazy chunk preloaded at idle if the shell budget needs it (ADR 0019: 160 KB gz; 165 KB since ADR 0024).
- **Context menu** (sidebar rows and search results; calendar cards and bars too since 2026-11-22, the owner's
  request, ADR 0023's amendment — "a card menu is a follow-up" here before): right-click (or the menu key) on a selected item opens the task context menu with the set
  forms ("Complete 5 tasks" …); on an unselected item it first collapses the selection to it (new).

## 9. Agent decisions [agent]

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| D1 | Set form on existing commands (§3.2), not new commands | ADR 0015's seam; one key = one command | Every set-capable command grows a branch |
| D2 | Single-only commands are unavailable with a multi-set | No guessing which task `Enter` opens | The user collapses first to open one |
| D3 | Bulk actions skip items they don't apply to; available if ≥ 1 changes; group drag is rigid instead | Matches Finder / Linear; "move all to tomorrow" with one unscheduled task still works | A user may miss that one item stayed; the notice says "4 of 5 moved" when some were skipped |
| D4 | Topmost only for subtree actions | A parent's action already covers its subtree; avoids double mutations | None noted |
| D5 | Delete asks the repeat question once for the set | One decision per action, as one undo step | A user wanting different scopes per series deletes them separately |
| D6 | No grid ↔ header conversion in a group drag | A mixed set has no single meaning for "into the header" | The user converts one at a time |
| D7 | Resize / stretch act on one item | Resizing many durations at once is rarely wanted and ambiguous | A later group resize |
| D8 | Sidebar → calendar group drop puts all at the same slot | Simple and predictable; packing shows them side by side | The owner may want them stacked one after another |
| D9 | Date labels are not Tab stops | M4c made the calendar one Tab stop; `shift+j` covers keyboard | Keyboard-only day select needs a later key |
| D10 | Day select includes done tasks and faded occurrences | "What I see in that column"; delete-all includes done | A user may not want done tasks moved; they can ⌘-click them out |
| D11 | A modifier click in the other surface adds to the same set | The set is of tasks, not rows | Mixed sets may surprise; highlight shows them in both |
| D12 | Touch multi-selection deferred | The owner agreed; it needs its own gesture design (M3b's two-touch rules) | Phone users wait |
| D13 | A multi-set is highlighted in both surfaces | The set is of tasks; the user must see every item that an action will touch | Two highlights per task |
| D14 | Several occurrences of one series: each selected one acts; "All future" from the earliest | The literal reading of "these selected cards" | A user expecting one series-level action gets several copies on a move |
| D15 | Held shift over a set with an occurrence: ≤ 2 undo steps (detach, then coalesced moves) | Same as one task today (M5b A21) | One extra `⌘Z` |
| D16 | Narrow: a visible bar makes the whole set the subject | The count is on screen, so nothing acts unseen | None noted |
| D17 | Unscheduled items in a calendar group drag stay, the notice counts | The drag never fails because of a row the user cannot see | The user may expect them to land on the day (they can drop them from the sidebar) |
| D18 | Sidebar drops: rowless items move too; an occurrence stands for its series | The drop acts on the selection the bar shows | A user who did not mean to move a hidden task undoes once |

## 10. Performance (foundation §12.1)

- Toggle / range / day select → paint ≤ 16 ms p95 with 10 000 tasks (only changed items re-render).
- Group drag frames ≤ 16.8 ms with 50 selected cards in view.
- A bulk step over 200 tasks: command + apply ≤ 50 ms p95 [agent]; one outbox batch.
- The shell stays ≤ 160 KB gz (ADR 0019; 165 KB since ADR 0024, which the as-built needed); the bar moves to a lazy chunk if needed.

## 11. Testing

- Unit: the selection model (toggle, range by row order, day select, band hit-testing, removal by
  `guardSelection`, primary handover); every set form (one step, topmost-only, skip rule, occurrences,
  repeat question once, undo restores all).
- Browser tests (Chromium + WebKit): modifier clicks in both surfaces, date label, band cursor and rectangle,
  group drag ghosts and clamp, the bar's actions and disabled states.
- E2E: select a day → `shift+→` → everything is on the next day → `⌘Z` restores it; ⌘-click three tasks →
  bar Delete → trash holds three → Undo.
- Budgets of §10 in the existing budget suites.

## 12. Definition of done

Root `AGENTS.md` invariants hold; ADR 0023 written; `AGENTS.md` of `app`, `commands`, `features/calendar`,
`features/sidebar`, `widgets` (and `widgets/drag`) updated; new commands in the registry with titles; the
cheat sheet lists `shift+j` / `shift+k` and the multi-set `Esc`; `make check` green; the owner checks Chrome
and Safari.

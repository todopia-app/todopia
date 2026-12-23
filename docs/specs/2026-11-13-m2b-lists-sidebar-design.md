# M2b — Lists & Sidebar Design

- **Status:** implemented 2026-11-13 (as-built deviations in the plan); approved by the owner 2026-11-13; plan: [docs/plans/2026-11-13-m2b-lists-sidebar.md](../plans/2026-11-13-m2b-lists-sidebar.md).
- **Parent:** [foundation design](2026-11-11-foundation-design.md) §2.2 (lists), §4.2 (web
  layers), §5.1–5.2 (list entity, ordering), §8 (commands), §9.2 (gesture state machine), §13
  (M2). Builds on [M1c](2026-11-13-m1c-commands-ui-design.md) (commands, runner, sidebar) and
  [M2a](2026-11-13-m2a-design-system-design.md) (Loam tokens, `--pop-<hue>-*` palette). Closes the
  sort-key item of [ADR 0002](../adr/0002-open-sync-risks.md) with a new ADR 0006 and amends ADR 0004 with ADR 0005 (§6).
- **Milestone split:** M2a design system (done) → **M2b lists & sidebar** (this) → M2c task
  details (TaskEditor popover + modal, subtasks, tags + grouping by tag, markdown description).
- **Development is local-only.**

---

## 1. Intent

The right sidebar grows from "the Inbox" into the planner's list panel, in the spirit of
TickTick's *Arrange tasks* panel next to its calendar: **one tree** in which nested, coloured
lists show their tasks inline, regrouped by priority with one switch, and rearranged by dragging.
It is the panel tasks will be dragged from onto the calendar in M3, so its drag-and-drop is built
as the app's own gesture machinery, which the calendar reuses.

**Goals**

- Custom lists: create, rename, colour (Loam's 8 pastel hues), nest (depth ≤ 10), reorder,
  delete (the whole subtree to the trash in one undoable step). The Inbox stays first and keeps
  its name; only its colour can change.
- The sidebar shows every list as a collapsible header with its open tasks under it and a
  "Completed (N)" section per list.
- Grouping modes **List** and **Priority** (High / Medium / Low / None).
- Drag-and-drop: reorder tasks within a list, move tasks between lists, reorder and re-parent
  lists; in Priority mode, dropping a task into another group sets its priority.
- Every drag has a keyboard equivalent (command + `ListPicker`); priority is set from the row menu.
- The shell is usable on a phone (one pane at a time).
- Sort keys stay short: a rebalance rule (ADR 0006).

**Non-goals (later)**

- Tags, `task_tag`, grouping by tag, the TaskEditor, subtasks in the sidebar → **M2c**.
- Dragging onto the calendar → **M3** (this milestone only builds the shared gesture layer).
- The `1 2 3 0` / `j k x` shortcuts on a selected task, a tree keyboard navigation, `⌘K` → **M4**.
- Emoji on lists (the field exists; no picker yet), a Trash view (undo is the only restore in
  M2b) → **M5**. Syncing the sidebar's view state across devices (needs `user_settings`).

**Anti-goals** (a failure even if it works)

- A drag that writes the store more than once, or that drops frames with 500 tasks in the tree.
- A tree that makes the app slow with a large workspace (10 000 tasks): the sidebar must stay
  within the §12.1 budgets.
- Drag-and-drop that only works with a mouse: touch works, and the keyboard can do everything a
  drag can.
- A list colour that is unreadable in one of the themes.

## 2. Approaches (decided)

| | Drag-and-drop | Trade-off |
|---|---|---|
| **A (chosen)** | Own pointer-event gesture layer: a pure TypeScript state machine plus pure drop-target functions; only a ghost moves (`transform`) during a drag; one command on release | Matches foundation §9.2 and invariant 12; touch and auto-scroll under our control; M3's calendar and the sidebar → calendar drop use the same layer. Costs ~300–400 lines with tests now. |
| B | Pragmatic drag-and-drop (Atlassian, ~5 KB) over native HTML5 DnD | Little code, but touch needs a separate path, the browser draws the drag image, and the calendar still needs its own machine (foundation D6): two DnD systems. |
| C | Native HTML5 DnD | B's problems without B's help. |

The owner chose **A**. Two further calls (mine, accepted with it):

- **The tree is rendered from a flat row array** built by a pure model selector (§4.1): drop-index
  maths, windowed rendering (§5.5) and M4's `j`/`k` all work on one array. Recursive components
  would make all three harder.
- **A list's colour is stored as a hue name** (`blue`, `green`, …), not `#RRGGBB` (§3.1): each
  theme (and later each native app) renders its own contrast-checked variant of the hue.

Decided with the owner in brainstorming: one tree (not a list navigator + one list); tags move to
M2c; in Priority mode a drop into another group changes the task's priority.

## 3. Server

### 3.1 List colour

`planner/list.validColor` accepts `""` (no colour) or exactly one of
`blue green red orange purple pink amber neutral` (Loam's `--pop-<hue>` names); anything else is
`CodeInvalid`. No migration (the column is `text NOT NULL DEFAULT ''`; no client ever sent a hex
value — M1c had no colour UI). The proto field stays `string color` (no `proto/` change). Adding a
hue later is a server change first (a new name the server rejects would make old servers reject
new clients' lists). Tests: `list_test.go` table updated (names ok, hex / unknown name / upper case
rejected). The convergence generators set colours from the same set.

### 3.2 Nothing else

Lists already support everything M2b needs: `parent_id` (depth ≤ 10, no cycles, checked after
merge), `sort_key`, trash cascades (a list DELETE trashes its descendant lists and all their tasks
in one batch; RESTORE of the root restores the batch), a task UPDATE of `list_id` moves its live
subtasks. Priority is `0..3` (`CHECK` + planner). No new endpoints, no proto change, no migration.

## 4. Model (`lib/model`, layer 3)

### 4.1 Sidebar rows (`model/sidebar.ts`, pure)

```ts
type GroupBy = "list" | "priority";
type Row =
  | { kind: "list"; id: string; depth: number; collapsed: boolean; openCount: number; color: Hue | "" }
  | { kind: "group"; priority: 0 | 1 | 2 | 3; collapsed: boolean; openCount: number }
  | { kind: "task"; id: string; depth: number; parent: string /* list id or "p<n>" */ }
  | { kind: "done-toggle"; parent: string; count: number; open: boolean }
  | { kind: "new-list" };
function sidebarRows(engine, o: { groupBy: GroupBy; collapsed: ReadonlySet<string>; doneOpen: ReadonlySet<string>; lingering: ReadonlySet<string> }): Row[];
```

- **List mode:** depth-first over `listsIn(null)` (Inbox first, then the others by `sort_key`),
  each live list as a `list` row, then — unless collapsed — its open top-level tasks
  (`openTasks`, plus lingering ones, §5.4), its `done-toggle` (only when it has done tasks) and,
  when that is open, its done tasks, then its child lists. A collapsed list hides its tasks and its
  whole subtree. Trashed lists are skipped with their subtrees.
- **Priority mode:** four `group` rows High → None, each followed (unless collapsed) by the open
  top-level tasks of that priority across all live lists, ordered by list (the List-mode tree
  order) then `sort_key`. No done tasks, no list rows, no `new-list` row.
- `openCount` of a list counts its own open top-level tasks (not its sublists').
- Cost: O(lists + shown tasks) per call; it runs inside one `$derived` and is budget-tested
  (§8.2). Subtasks (`parentTaskId` set) are not shown in M2b.

`collapsed` (list ids and `p0`–`p3`) and `doneOpen` are view state of this device (§5.6).

### 4.2 List builders and rules (`model/list.ts`)

Builders mirror `server/internal/sync/entity/list.go` like `model/task.ts` does (empty
`clientMutId` / `trashBatchId`, filled by the runner): `createList({name, parentId, color,
sortKey})` (masks `name, parent_id, color, emoji, sort_key, kind`; `kind = CUSTOM`, `emoji = ""`),
`renameList`, `setListColor`, `moveList(list, parentId, sortKey)` (masks `parent_id, sort_key`),
`trashList`. `cleanName` (trim, strip NUL; 1–200 runes, the server's limit).

Pure rule mirrors, used to grey out invalid drop targets and picker rows before the server would
reject: `canMoveList(engine, id, newParentId)` — not the Inbox, the new parent is not the list
itself or a descendant (cycle), and `depth(newParent) + subtreeHeight(list) ≤ 10`;
`listDepth`, `subtreeHeight` over the live tree. The server stays the authority.

Hues: `HUES = ["blue","green","red","orange","purple","pink","amber","neutral"] as const`; a new
list gets the hue after the most recently created custom list's (round robin, starting at `blue`),
so a fresh tree is varied without asking. An unknown stored value renders as `neutral`.

### 4.3 Task builders added to `model/task.ts`

`moveTask(task, listId, sortKey)` (masks `list_id, sort_key`; when `listId` is unchanged only
`sort_key`) and `setPriority(task, p)` (masks `priority`). `createTask` gains a `listId` argument
it already has; the caller picks the list (§5.3).

### 4.4 Sort keys and rebalancing (`model/order.ts` over `core/order.ts`)

**The sibling set** is the **live** rows that share an order: the live top-level tasks of one
list (`tasksIn(list)` without `deletedAt` and without `parentTaskId`; open and done together,
since both keep their keys) or the live lists of one parent (`listsIn(parent)`). Trashed rows are
never written (the server rejects an UPDATE of a trashed row with `DELETED`, which would drop the
whole undo entry); they keep their old keys, and a later restore puts them wherever their key
falls, ties broken by id (`compareOrder`) — accepted, as the order of restored rows is not
specified anywhere.

`keyForDrop(siblings, index)` returns a key strictly between the live neighbours at `index`. It
produces a **rebalance** instead when that key would be longer than **24** characters, or when
the neighbours are equal or out of order (concurrent appends from two devices produce equal keys;
`keyBetween` throws on them): fresh evenly spaced keys for the whole live set (a new
`core/order.evenKeys(n)`: n valid keys spread evenly over the key space, deterministic for a given
n, each as short as n allows) with the moved item at its new index, i.e. one UPDATE of `sort_key`
per sibling whose key changes, in the same command (one undo step; the runner's generic inverse
restores every old key). Two devices rebalancing the same set in the same order compute the same
keys, so per-field LWW converges. Appends (`endSortKey`) are unchanged. This changes invariant 6 ("a reorder is a one-field update, never a
renumbering") into "…except a rebalance, when a key would exceed 24 characters" → **ADR 0006**;
ADR 0002's sort-key entry is marked done.

A rebalance of more than 100 siblings exceeds one push (`MaxMutations` = 100): the outbox already
sends in batches of ≤ 100 in order, so a rebalance spans several pushes; it is not atomic on the
server, which is harmless (each intermediate state is a valid order). Accepted.

## 5. Web UI

### 5.1 Commands (`commands/defs/list.ts`, additions to `task.ts`, `sidebar.ts`)

| Id | Args | Kind | Title / notes |
|---|---|---|---|
| `list.new` | `{ parentId?: string }` | effect | "New list" / "New sublist": shows the inline name input (focus port `{kind:"newList", parentId}`). |
| `list.create` | `{ name; parentId?: string }` | data | Appends at the end of the parent's lists, hue round robin (§4.2). Unavailable for an empty name or when `canMoveList` would fail (depth). |
| `list.startRename` / `list.rename` | `{id}` / `{id; name}` | effect / data | Like the task pair. Unavailable for the Inbox. |
| `list.setColor` | `{ id; color: Hue }` | data | Allowed on the Inbox. |
| `list.move` | `{ id; parentId: string \| null; index: number }` | data | Re-parent and/or reorder; `index` among the new parent's live lists. Rebalance per §4.4. Unavailable when `canMoveList` fails. |
| `list.pickParent` | `{ id }` | effect | "Move list to…": opens the `ListPicker` (with a "Top level" row, invalid targets disabled), then `ctx.run("list.move", …)` to the end of the chosen parent. |
| `list.delete` | `{ id }` | effect | "Delete list": confirm ("Delete "Work"? Its N sublists and M tasks go to the trash."; counts of live rows; no confirm for an empty list), then `ctx.run("list.trash", {id})`. Unavailable for the Inbox. |
| `list.trash` | `{ id }` | data, internal | One DELETE (the server cascades); notice "List deleted · Undo". |
| `task.create` | `{ title; listId?: string }` | data | Changed: appends to `listId` (default: the target list, §5.3). |
| `task.move` | `{ id; listId: string; index: number }` | data | Reorder within / move between lists (index among the target list's open top-level tasks, mapped to the whole index for the key). |
| `task.pickList` | `{ id }` | effect | "Move to list…": `ListPicker`, then `ctx.run("task.move", …)` to the end of the chosen list. |
| `task.setPriority` | `{ id; priority: 0\|1\|2\|3 }` | data | Titles "Priority: High / Medium / Low / None"; unavailable when already that priority. |
| `sidebar.groupBy` | `{ by: GroupBy }` | effect | "Group by list" / "Group by priority" — the setting (invariant 2); persisted per device. |
| `sidebar.toggleCollapsed` | `{ key: string }` | effect | Collapse / expand a list or priority group. |

**Effects that end in data (ADR 0005, approved by the owner).** `CommandContext` gains
`run(id, args): RunOutcome` — the runner's own `run`. An effect may call it after its await (a
confirm, a picker) to start a data command, which goes through the runner exactly like any other
run: `when` is re-checked at that moment (the list may have been trashed meanwhile →
`'unavailable'`, nothing happens), the step goes on the undo stack, `onHistoryChange` fires. It is
never called synchronously inside another command's `run` (no nested steps; the runner throws if
it is). `Command` gains `internal?: boolean`: internal commands (`list.trash`) are not offered in
menus or, later, `⌘K` — the user reaches them only through the effect that asks first. The
effect's `done` resolves after the data command ran (or was cancelled: `{ok:false, error:"cancelled"}`).

`CommandContext` also gains `view: SidebarView` (the per-device view state, §5.6), implemented in
`app` like `UiPorts`; `FocusTarget` gains `{kind:"newList", parentId?}` and `{kind:"listName", id}`;
`UiPorts` gains `pickList(o: { title: string; disabled?(id: string): boolean; allowTop?: boolean }): Promise<string | null | undefined>`
(`undefined` = cancelled, `null` = "Top level").

A drag ends in exactly one of `task.move`, `task.setPriority`, `list.move` (§5.4) — the command
decides, the gesture only reports where it was dropped.

### 5.2 Rows and menus (`widgets/`, `features/sidebar`)

- **`ListRow` (widget):** chevron (toggle), colour dot (`--pop-<hue>-ink` on a
  `--pop-<hue>-surface` ring), name (inline rename like `TaskRow`), open count. Indented by
  `depth × 12 px`. Context menu / `⋯` button: New sublist, Rename, Colour (a row of 8 swatches,
  radio-group semantics), Move list to…, Delete (danger). The Inbox's menu has Colour only.
- **`TaskRow` (widget, extended):** shows priority as the checkbox's border colour (High red,
  Medium amber, Low blue — `--pop-<hue>-ink`; None unchanged) and adds Priority ▸ items and "Move
  to list…" to its menu. On `(pointer: coarse)` both rows show a `⋯` `IconButton` that opens the
  same menu (long-press is the drag on touch, §5.4).
- **Group header (priority mode):** label, open count, chevron. Not draggable, no menu.
- **Header bar of the sidebar:** title "Lists", a grouping switch (two-option segmented control
  that runs `sidebar.groupBy`), and the new-task field below it (§5.3).
- **Menus:** `ui/Menu` gets real positioning on `@floating-ui/dom` (foundation §7.1; ~6 KB gz):
  `flip`, `shift`, `autoUpdate` instead of "closes on resize"; the same positioning serves the
  `ListPicker` and M2c's popover. Header rows become `role="group"` with `aria-label` (the M1c
  known limit). Submenus are not needed: "Priority" is a header row with four items.
- **`ListPicker` (widget):** a small dialog with a filter field and the live lists as an indented,
  filterable list (substring on the name, the path shown for matches), arrows + Enter, invalid
  targets disabled (`disabled(id)`); optional "Top level" row. Opened through `ui.pickList`.

### 5.3 Creating tasks and lists

- The new-task field creates in the **target list**: the list of the row that last had focus or
  was clicked in this sidebar (a list header, or a task row → its list); the Inbox at start and
  whenever the target is trashed. Its placeholder names it ("Add a task to Work"). In Priority mode
  the target is the Inbox and the new task gets the priority of the last-focused group (None by
  default) — one command: `task.create` returns a create with that priority.
- `c` (`task.new`) focuses the field as today.
- "+ New list" (the last row in List mode) and "New sublist" open an inline name input in the tree
  at the position the list will take; Enter creates, `Esc` / blur with an empty name cancels.

### 5.4 Drag-and-drop

**Where it lives (so M3 reuses it).** Pure parts in `model/` (`gesture.ts`, `drop.ts`); the DOM
part — pointer capture, the ghost, auto-scroll, the current drag's payload — in
`widgets/drag/` (`createDrag(...)`: a Svelte action for sources plus a drag session object), which
both `features/sidebar` and M3's `features/calendar` use. A sidebar → calendar drop in M3 works
through that one session (the payload says what is dragged; the calendar registers its own drop
resolution), so features never import each other. M2b only builds what the sidebar needs; the
calendar's targets are M3's.

**Gesture layer (`lib/model/gesture.ts`, pure, no DOM).** The press/drag/click core shared with
M3. Foundation §9.2's creating / moving / resizing-x / resizing-y are not extra states: they are
what the *caller* makes of `dragging` depending on where the press started (empty slot, card body,
edge), which M3 passes in as the press's `origin`; the double-click rule is M3's. The core:

```
idle ─down(item)─► pressing ─move>4px (mouse/pen) | hold 300 ms (touch)─► dragging ─up─► drop
pressing ─up─► click (ignored here)   pressing ─touch moves >8px before the hold─► idle (a scroll)
dragging ─Esc / pointercancel / lost capture─► cancel
```

Inputs are pointer samples `{x, y, t, type}` and keys; outputs are `{state, delta}`. It knows
nothing about rows. **Drop targets (`model/drop.ts`, pure):** given the rows, their (fixed,
§5.5) height, the dragged item and the pointer's y within the list, return the target or `none`:

- **Task in List mode:** a gap between two task rows of one list (before/after by the row's
  half), a list header (→ end of that list's open tasks; also for a collapsed list), or `none`
  over a `done-toggle` / done task / the source position. Index = the position among the target
  list's open top-level tasks.
- **Task in Priority mode:** the group under the pointer (a group header or any row of the group)
  → `task.setPriority`; its own group → `none`. No reorder.
- **List:** over a list row's top quarter → before it (same parent), bottom quarter → after it,
  middle half → inside it (end of its children; also when collapsed); task rows count as their
  list's middle. The Inbox can never be the dragged item, nor can anything go before the Inbox or
  into another level's first slot above it (the Inbox stays first at top level). Targets failing
  `canMoveList` are `none` (shown as not-allowed).

**Rendering (`widgets/drag/`, used by the sidebar).** On `dragging`: pointer capture on the
**scroll container** (not the source row: windowed rendering, §5.5, may unmount the source row
while auto-scrolling, and removing a captured element ends the capture), the source row dimmed in
place while it is rendered, a ghost (a copy of the row, `position: fixed`) moved
by `transform` inside `requestAnimationFrame`, an insertion line or an "inside" highlight at the
current target, no other DOM change. Auto-scroll when the pointer is within 40 px of the list's
top/bottom edge (speed ∝ depth into the zone). Dragging a list collapses nothing; the dragged
list's subtree moves with it. On `drop` with a target: exactly one `commands.run(...)` (§5.1),
then the ghost is removed; with `none` or `cancel`: ghost removed, nothing written.
`touch-action: pan-y` on rows, so a touch scroll is never blocked before the hold fires.

Done tasks and lingering rows are not draggable.

### 5.5 Rendering, focus, scroll

- **Windowed rendering:** the list area renders only the rows in view plus one viewport of
  buffer on each side (foundation §9.4). Every row kind has one fixed height per pointer type
  (32 px fine, 44 px coarse — the `ui` density), so positions are `index × height` with no
  measuring. An inline input keeps the row height.
- The M1c sidebar behaviours carry over, per list: completion linger (§ M2a 3.6), scroll a row
  created/restored by this tab into view (now by scrolling the window to its index), keyboard
  focus survives its row leaving (`focus.ts` over the flat row ids). A focused row that leaves the
  window is kept mounted while it holds focus.
- "Syncing…" until the first bootstrap, as in M1c.

### 5.6 View state (`SidebarView`, per device)

`groupBy`, `collapsed` (set of list ids and `p0`–`p3`), `doneOpen` (set of list ids; empty at
every page load, as in M1c) and the target list. `groupBy` and `collapsed` persist in
`localStorage` (`tp.sidebar` = `{groupBy, collapsed: string[]}`), read once at start, written
when changed; blocked storage means defaults (List, nothing collapsed). Ids of lists that no longer
exist are dropped when read. Owned by `app` (layer 7), passed to commands as `ctx.view` and to the
sidebar as props.

### 5.7 Responsive shell

- **≥ 768 px:** as today — the main area (calendar placeholder) and the 320 px sidebar side by side.
- *Superseded by [ADR 0094](../adr/0094-phone-lists-under-the-calendar.md) (2026-12-23): the lists are a sheet under the calendar, no switch.*
- **< 768 px:** one pane at a time, the sidebar full width by default; the top bar shows a
  two-option switch "Lists / Calendar" (commands `nav.lists`, `nav.calendar`, effect, shown only
  under 768 px), which keeps both panes mounted and hides one. The settings screen is unaffected.

## 6. ADRs

**ADR 0005 — effects that end in data commands** (amends ADR 0004 decision 2): records §5.1's
`ctx.run`, the "never synchronously nested" rule and `internal` commands. Foundation §8.2 points
to it.

**ADR 0006 — sort-key rebalancing.** Records §4.4: the live sibling set (trashed rows are never rewritten), the triggers (a key
longer than 24 characters, equal or out-of-order neighbours), deterministic evenly spaced keys in
one command, convergence under LWW when two devices rebalance the same order, non-atomic across
pushes for > 100 siblings. Amends invariant 6 in root `AGENTS.md` and foundation §5.2 with a
pointer to the ADR.

## 7. Layering

New files stay inside existing layers (`model/sidebar.ts`, `model/list.ts`, `model/drop.ts`,
`model/gesture.ts`, `model/order.ts`; `widgets/ListRow.svelte`, `widgets/ListPicker.svelte`,
`widgets/drag/`; `features/sidebar/*`; `commands/defs/{list,sidebar}.ts`). No new layer (the
`widgets/drag/` subdirectory belongs to the widgets layer; the builder confirms the layering
config classifies it so, and adds it if not). `@floating-ui/dom` is imported only by `ui`. Every touched
`AGENTS.md` (ui, widgets, model, commands, features/sidebar, app, server planner) is updated in
the same commit as its change.

## 8. Testing and budgets

### 8.1 Tests

- **Go unit:** list colour names (§3.1). Convergence test generators use hue names.
- **Vitest:** `sidebarRows` (List and Priority modes, collapse hides subtrees, trashed subtrees
  skipped, done toggle, lingering, ordering ties); `canMoveList` (self, descendant, depth 10
  boundary, Inbox); `keyForDrop` + rebalance (trigger at 25 chars, determinism, moved item at the
  right index, only changed keys emitted); gesture FSM (mouse threshold, touch hold vs scroll,
  Esc / cancel, click); drop targets (every rule of §5.4 incl. Inbox-first and not-allowed);
  command definitions (`list.*`, `task.move`, `task.setPriority`, `sidebar.*`; undo of
  `list.delete` → `list.trash` restores the batch, undo of a rebalancing move restores every key).
- **Playwright (real server):** create a list, a sublist, rename, colour, delete with confirm and
  undo; drag a task within a list and into another list (mouse) and undo; drag a list before /
  after / inside another and undo; an invalid target (into its own child) does nothing; Priority
  mode drag sets priority; keyboard path: "Move to list…" via the picker; touch drag on a mobile
  viewport (hold, then move); the phone layout switch; group mode and collapse survive a reload.
- **DOM component tests:** not introduced; the widgets stay covered by Playwright (HANDOFF §4
  item decided: the pure parts are unit-tested, the components by e2e).

### 8.2 Budgets (foundation §12.1)

- `sidebarRows` over 10 000 tasks in 200 lists (re-scoped while building, plan ruling R11): a cold
  build ≤ 25 ms p95 (start-up, inside the 500 ms warm start); re-deriving after one task change
  ≤ 4 ms p95 through `createSidebarRows` (Vitest budget pass, `pnpm test:budget`).
- Drag with 500 tasks in the tree: no frame > 20 ms (Playwright trace, like the M3 calendar budget
  will be).
- Shell JS ≤ 150 KB gz (today ~72 KB; `@floating-ui/dom` adds ~6 KB).

## 9. Carried items (HANDOFF §4) and where they land

| Item | M2b |
|---|---|
| Sort-key rebalancing (ADR 0002) | done here (ADR 0006) |
| `ui/Menu` positioning, header rows as ARIA groups | done here (§5.2) |
| Responsive shell | done here (§5.7) |
| DOM component tests | decided: not introduced (§8.1) |
| Verify Temporal + TipTap | M2c (the editor needs them) |
| `tag` / `task_tag`, account-deletion FK walk | M2c |

## 10. Definition of done

- Everything in §3–§7 implemented, tests and budgets of §8 green, `make check` green.
- ADRs 0005 and 0006 written; ADR 0002 sort-key entry marked done; root `AGENTS.md` invariant 6 and status
  updated; foundation §5.2 points to ADR 0006, §8.2 to ADR 0005.
- Every touched `AGENTS.md` updated; HANDOFF updated for M2c.

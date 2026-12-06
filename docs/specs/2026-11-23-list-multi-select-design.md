# List multi-selection — select several lists, drag them or delete them at once

Brainstormed with the owner in chat on 2026-11-23. This is the full design (client only: no proto, no server).
**Status:** done, on `main` (the owner's check 2026-11-23) (approved 2026-11-23; ADR 0039; shell 176.83 of 177 KB gz, ADR 0038); plan: [docs/plans/2026-11-23-list-multi-select.md](../plans/2026-11-23-list-multi-select.md).
Decisions marked **(owner)** are the owner's. **(proposed, owner kept)** marks the agent's proposals that the owner
saw in the chat and did not correct. **[agent]** marks calls made while writing, for the owner to check.

## 1. Intent

The sidebar's lists can be moved and deleted one at a time only. Reorganising the tree — putting four lists under a
new parent, clearing out old projects — is one drag or one confirm per list. Tasks already have multi-selection
([multi-selection spec](2026-11-18-multi-select-design.md), ADR 0023); the owner wants the same for lists, to
**move them at once, mostly by drag and drop, and delete them at once (owner)**.

## 2. Goals, non-goals, anti-goals

**Goals**

- Several lists can be selected in the sidebar with ⌘ (Ctrl off Apple) and Shift clicks **(proposed, owner kept)**.
- A mouse drag of a selected list drags every selected list; the drop places them together **(owner)**.
- One action deletes every selected list, with one question when something would go to the trash **(owner)**.
- One undo step per bulk action (invariant 4).
- The selection is the app's one selection (approach 1, §3): a set holds tasks **or** lists, never both
  **(owner: approach 1)**.
- A plain click on a list's name collapses / expands the list, as the Inbox's name and the priority / tag group
  headers do today; rename moves to the list's menu **(owner's idea; the agent's analysis, owner asked "think what
  is best")**.

**Non-goals** (seams noted, not built)

- Bulk colour change (`list.setColor` set form): the same seam, added later if wanted **[agent]**.
- A rubber band in the sidebar, `shift+j` / `shift+k` over lists, keyboard-only list selection.
- Selecting lists on touch (no ⌘ / Shift there; a touch drag of a list moves it alone, as tasks).
- Lists and tasks in one set.

**Anti-goals**

- A second, parallel selection mechanism for lists (approach 2, rejected): its own press / `Esc` / clear rules
  would drift from the tasks'.
- Any change to how a single list behaves beyond the name click (its menu, drag, rename, delete question).
- A rename hidden behind a double-click: the first click would already collapse the list (see §4.1).

## 3. Approaches considered

1. **Widen the app's selection to lists (chosen, owner).** `app/selection.svelte.ts` owns a set of tasks or a set
   of lists, mutually exclusive; every clear rule (a plain press elsewhere, `Esc`, a route / panel / mode change, a
   trashed item) is shared; the selection bar, the context menu, `⌘K` and the keys read it through `UiPorts`.
   Cost: the central model and its ports grow a second kind; every task reader must keep seeing only tasks.
2. **A separate list selection inside the sidebar feature.** Smaller and local, but commands cannot see it (the keys
   and `⌘K` would need a port anyway, invariant 2), two selections could coexist, and the press / `Esc` / touch
   rules would be written twice. Rejected.
3. **A "Select" mode with checkboxes on list rows.** Not keyboard-first and unlike the tasks' selection. Rejected.

## 4. Behaviour

### 4.1 The name click (owner)

- A plain click (or `Enter` / `Space` on the focused name) on any list's name **toggles collapse**
  (`sidebar.toggleCollapsed`), the Inbox's as today, every other list's too. The chevron keeps doing the same.
- **Rename** is the list's menu item "Rename" (right-click, `⋯`, `Shift+F10`, the menu key) and `⌘K` where it is
  today (`list.startRename`); the inline field, `Enter` / blur / `Esc` stay as they are.
- A drag from the name stays the list's drag (a drag swallows the click, so it toggles nothing).
- Rejected: double-click to rename (the first click collapses, the second expands, the list's children flash);
  a plain click that selects (Finder-like) — a selected lone list has no use without a modifier, and every
  collapse click would leave a tint behind.

### 4.2 Selecting lists

| Event | Effect |
|---|---|
| ⌘ (Ctrl off Apple) + click on a custom list row | Toggles the list in the list set; a task set is dropped first (one kind at a time). The list becomes the Shift anchor. Removing the last list clears |
| Shift + click on a custom list row | The list set becomes the list rows from the anchor to this one in the sidebar's row order (shown list rows only: a collapsed list's sublists are not in it; the Inbox never), replacing the set; no anchor (or the anchor not shown) → as ⌘. The anchor stays |
| ⌘ / Shift + click on the Inbox | Nothing in the selection (the Inbox cannot be moved or deleted) |
| ⌘ / Shift + click (or a plain press, a focus) on a task item, either surface | The task rules of ADR 0023 apply; a list set is dropped first |
| A plain press on a list row that is not in the set | The list set clears (the click then toggles collapse, §4.1) |
| A plain mouse press on a member of the list set | The set is kept until the `click`: a drag drags the set (§4.3); no drag → the click toggles that list's collapse and the set clears **[agent]** |
| A focus moving onto a list row (Tab, tree keys) | The list set is kept (a focus does not select lists); a task set clears as today |
| Any modifier + press on a list row's own controls (the chevron, `⋯`, `+`, the rename field) | Nothing in the selection (the control acts) |
| A plain press on a **member's** controls (chevron, `+`, `⋯`) | The set is kept; the control acts (`⋯` opens the set's menu, §4.5) **[agent: builder check]** |
| A plain press on a **non-member's** controls | As a plain press on that row: the list set clears, then the control acts (`⋯` opens the list's own menu, as a right-click outside the set) **[agent: builder check]** |
| Right-click / menu key on a member | The set is kept; the menu shows the set's actions (§4.5) |
| Right-click / menu key on a list outside the set | The list set clears; the list's own menu opens **[agent]** |
| `Esc` (no overlay open) with a list set | Clears (`selection.clear`) |
| A plain press elsewhere in a surface; a route change; a panel switch (backlog, trash); a grouping other than List; a non-empty search query; an engine change | Clears the list set |
| A selected list trashed or gone (another device, undo) | It leaves the set; the last one gone clears |
| A touch or pen press on a list row | As a plain press (no list set is built on touch) **[agent]** |

- **Visuals:** every selected list row carries the sidebar's selection tint, the one a selected task row has. The
  state reaches rows as a `Set` of list ids with a per-row boolean, so a toggle re-renders only the rows that
  changed (as ADR 0023 §4.4).
- A single selected list (one ⌘-click) is a full subject: `⌫` deletes it, its menu shows the set form of one (the
  single list's menu, §4.5).

### 4.3 Dragging the set

- A **mouse** drag of a member drags every selected list (`liftGroup` grows a list branch): the ghost shows the
  grabbed row with the count badge, the other members' sections dim. A touch or pen drag, or a drag of a list
  outside the set, moves that list alone (and a plain press on it cleared the set, §4.2).
- **Topmost only:** a selected list inside another selected list is not moved itself; it travels inside its
  ancestor (the parent's move moves its subtree) **(proposed, owner kept)**.
- **Order:** the moved lists land **consecutively at the drop place, in the sidebar's row order** (the tree order)
  **(proposed, owner kept)**; each becomes a child of the target parent (before / after a list: its parent;
  inside a list: that list), whatever its old parent was.
- **The other members stay in place, dimmed**, as in a task group drag: only the grabbed list's section is lifted
  (today's single make-room range) **[agent: builder check, as the task group drag R10]**.
- **Rules** (as `dropTask` treats a task group): a drop **before / after a member** is valid and resolves against
  its neighbours, with no member counted in the index; a drop **inside a member**, or inside any member's
  descendant, is refused ("not allowed", the existing `blocked` indicator: a member would go inside itself); so is
  any drop that breaks depth ≤ 10 for a topmost member (`canMoveList` per topmost member).
- Where the set already sits (same parent, already consecutive at that index): nothing to write, nothing to undo.
- One `list.move {ids, parentId, index}` (the set form, §5) per drop: one undo step, no notice (as a single move).
- After the drop the set stays selected (the lists keep their ids), as a task set does.

### 4.4 Deleting the set

- From `⌫` / `Delete` (§5.3), the selection bar's Delete, the menu of a member ("Delete 3 lists") and `⌘K`.
- **Topmost only** again: a selected descendant goes with its ancestor.
- **One question** when anything besides the selected lists themselves goes to the trash (as the single form
  asks when a list has sublists or tasks) **[agent: wording]**:
  - title `Delete 3 lists?` — the number of selected lists (live custom ones);
  - body `Their 2 sublists and 14 tasks go to the trash.` — the live descendant lists that are not themselves
    selected, and the live tasks of every selected list and its descendants (each counted once);
  - `Delete` (danger) / `Cancel`.
  With nothing else to lose (empty lists only) there is no question.
- The step trashes each topmost list (one DELETE each; the runner gives each its own trash batch, as a task set's
  delete does), so the Trash panel shows one entry per topmost list and restores each on its own; **undo restores
  all of them in one step**. Notice: `3 lists deleted` with Undo (the single form keeps `List deleted`).

### 4.5 The selection bar, the context menu, `⌘K`

- **Selection bar** (shown while the list set has ≥ 2 lists, as for tasks): `3 lists   Move to…   Delete   ✕`.
  Move to… is `list.pickParent {ids}`, Delete is `list.delete {ids}`, ✕ is `selection.clear`. The task actions are
  not shown for a list set.
- **Menu of a member** (right-click, `⋯`, `Shift+F10`): with ≥ 2 selected, `Move 3 lists to…` and `Delete 3
  lists` only (New sublist, Rename, the colours and "Add task" act on one list and are left out) **[agent]**; with
  one selected, the single list's menu as today.
- **`⌘K`** with a list set: `Move 3 lists to…`, `Delete 3 lists` (variants answering only while a list set exists;
  lists keep their own palette section otherwise, ADR 0013).
- **Move to…** opens the list picker titled `Move 3 lists to…`: a target is disabled when any topmost member
  cannot move there (`canMoveList`), "Top level" allowed; the pick runs `list.move {ids, parentId, index: END}`.

## 5. Commands and seams

### 5.1 The selection (ADR 0039)

- `app/selection.svelte.ts` holds a second kind of set: **the list set** — the selected list ids and the list
  anchor. A task set and a list set never coexist: building one clears the other. The list set is app UI state:
  never persisted, synced, a mutation or an undo step (as the task set).
- `UiPorts.selection()` keeps answering **tasks only** (`null` while a list set is selected), so no task reader
  changes. A new port `UiPorts.listSelection(): readonly string[] | null` answers the selected list ids
  (`null` when none). `clearSelection()` clears either.
- Hit testing: a list row carries `data-list-id` (the custom lists; not the Inbox) beside its `data-key`; the
  row's controls (chevron, `⋯`, `+`, the rename input) count as controls. The press / click / menu / track rules of
  §4.2 live with the task rules in the same model.
- Range: `Shell` asks the sidebar for the shown list rows from the anchor to the target (as `range` for tasks).
- `guardSelection` drops lists that are trashed or gone; the clear triggers of §4.2 that tasks already have
  (route, panel, engine) cover lists; the grouping switch and a non-empty search query clear a list set (the list
  rows are gone).

### 5.2 Set forms (as ADR 0023 decision 4)

- `list.move`: `{id, parentId, index} | {ids, parentId, index}`. The set form takes the topmost of `ids` in tree
  order, checks `canMoveList` for each, gives them consecutive sort keys at `index` among the target parent's live
  lists without any member (a rebalance when the gap runs out, ADR 0006), and returns one `data` result.
- `list.pickParent`: `{id} | {ids}`; its question (lazy `questions` chunk) titles and disables per §4.5.
- `list.delete` / `list.trash`: `{id} | {ids}`; the counts of §4.4; one `data` result of the topmost lists'
  DELETEs; the notice of §4.4.
- Single-only list commands (`list.startRename`, `list.new` of a sublist, `list.setColor`, `list.reveal`) stay
  single; with ≥ 2 lists selected their menu entries are left out (§4.5).
- Titles count: `Move 3 lists`, `Move 3 lists to…`, `Delete 3 lists`.

### 5.3 A key shared by two commands (ADR 0039)

`Backspace` / `Delete` are `task.delete`'s key bindings; the registry throws on a duplicate shortcut, so
`list.delete` cannot bind them today. The registry allows a **key binding** (`keys`, not a command's plain
`shortcut`) to be shared by several commands; the keymap runs the first binding, in registry order, whose `args`
answer (not `undefined`). The two kinds of set are exclusive, so at most one of `task.delete` / `list.delete`
answers. A plain `shortcut` stays unique, and a sequence still may not start with a shared key. The cheat sheet
lists both bindings ("Delete task", "Delete lists").

### 5.4 Drag

- `DragItem`'s list kind gains `group?: readonly string[]` (list ids, tree order) — set by `liftGroup` for a mouse
  drag of a member.
- `model/drop.ts` resolves a list group as one list does (§4.3's rules): no member counted in the sibling index,
  inside a member or a member's descendant blocked, `canMoveList` for each topmost member; `liftedRows` keeps
  lifting the grabbed list's section only (one contiguous range, as today), the other members dim.
- `Sidebar.runDrop` runs `list.move {ids, …}` for a group.

## 6. Constraints

- **Performance (spec §12.1):** a toggle re-renders only the changed rows (a `Set` of ids, per-row booleans); a set
  drop is one command and one store change on commit (invariant 12). The shell budget is 176 KB gz with 175.83
  used: the set builders and the question's set wording go in the existing lazy chunks (`questions`) or a new lazy
  step preloaded at idle, as `convert-step` / `duplicate-step` do **[agent: builder's call which]**; what must stay
  in the shell (the selection model's list rules, the row tint, the drop branch, the shared bindings) may raise
  the shell budget to **177 KB gz** with its own ADR (0038) if it does not fit **(owner, 2026-11-23)**.
- Layering: nothing new crosses a layer (`commands` reads `UiPorts`, `app` implements it, `features/sidebar`
  and `widgets/ListRow` render; features never import each other).
- English only in the repo; the owner reviews in Russian in chat.

## 7. Testing

- **Unit:** the selection model (list toggle / range / anchor, exclusivity with tasks both ways, a member press
  held until click, clears, a trashed list leaving the set); `list.move` set form (topmost, tree order,
  consecutive keys, rebalance, refusals, already-there → null); `list.delete` set form (topmost, counts, no
  question for empty lists, one undo step restoring every batch); the registry's shared key binding (both
  registered, the first answering runs, a plain shortcut still unique); `model/drop` list-group resolution.
- **Browser** (`ListRow` / `Sidebar`): a plain click on a name toggles collapse (Inbox and custom); ⌘-click tints;
  rename from the menu.
- **E2E** (`web/e2e-auth/lists.spec.ts`): ⌘ / Shift select three lists, drag them into another list (one undo
  puts them back), select and `⌫` with the question, undo. Existing specs that rename by clicking a list's name
  move to the menu (grep `web/e2e-auth`, `web/e2e`).
- Per the owner's battery rule: run the touched tests while working; one `make check` before the merge.

## 8. Left to the builder

- Where the list set lives inside `app/selection.svelte.ts` (a second field beside `current`, or a kind on the
  state) as long as `selection()` stays tasks-only and the two kinds are exclusive.
- The exact notice / question wording within §4.4's shape; the selection bar's icons.
- Which lazy chunk carries the set forms (§6).
- Docs: ADR 0039; the `AGENTS.md` of `app`, `commands`, `features/sidebar`, `widgets`, `model`; root `AGENTS.md`
  status; HANDOFF.

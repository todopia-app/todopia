# ADR 0039 — List multi-selection: a set of lists in the app's selection, and key bindings shared by commands

- **Status:** accepted 2026-11-23, done, on `main` (the owner approved the spec; chose approach 1 of the
  [spec](../specs/2026-11-23-list-multi-select-design.md) §3 and the name click of §4.1). Amends [ADR 0023](0023-multi-selection.md) decisions 1, 3 and 7 (the selection holds tasks or lists) and
  [ADR 0015](0015-selection-and-key-bindings.md)'s key bindings (one key, one command).
- **Context:** [list multi-selection spec](../specs/2026-11-23-list-multi-select-design.md) §4–§5;
  [multi-selection spec](../specs/2026-11-18-multi-select-design.md); ADR 0004 (runner-computed inverses), ADR 0005
  (no nested steps), ADR 0006 (rebalance), ADR 0016 (trash batches); root `AGENTS.md` invariants 2–4.

## Context

The owner wants to select several sidebar lists and move them (mostly by drag and drop) or delete them at once.
Tasks already have a set (ADR 0023): one model in `app/selection.svelte.ts` with shared clear rules, set forms of
the commands, a group drag and the selection bar. Two facts shape the answer. Every task reader (keys, palette
variants, the editor's adopt, the calendar's outline, `j` / `k`) reads `UiPorts.selection()` and assumes a task.
And `⌫` / `Delete` are `task.delete`'s key bindings, while the registry throws on a duplicate shortcut.

## Decision

1. **One selection, two exclusive kinds.** The app's selection holds a task set (ADR 0023, unchanged) **or** a list
   set (list ids and a list anchor, custom lists only), never both: building one clears the other. Every clear
   rule is shared (a plain press elsewhere, `Esc`, a route, panel or engine change); a grouping other than List and
   a non-empty search query clear a list set (no list rows).
2. **Ports.** `UiPorts.selection()` keeps answering tasks only (`null` while lists are selected), so no task reader
   changes; `UiPorts.listSelection(): readonly string[] | null` answers the list set; `clearSelection()` clears
   either.
3. **Gestures.** ⌘ (Ctrl off Apple) + click toggles a list, Shift + click ranges over the shown list rows from the
   anchor; a plain mouse press on a member holds the set until its click (a drag drags the set); a focus does not
   select lists; touch builds no list set (spec §4.2).
4. **The name click toggles collapse** for every list (the Inbox's already did); rename is the menu's.
5. **Set forms** on `list.move`, `list.pickParent`, `list.delete` and `list.trash` (`{ids}` beside `{id}`): the
   topmost members in tree order, one `data` result, one undo step (as ADR 0023 decision 4).
6. **Shared key bindings.** A key binding (`keys`) may be shared by several commands; the keymap runs the first, in
   registry order, whose `args` answer. A plain `shortcut` stays unique and a sequence may not start with a shared
   key. `list.delete` binds `Backspace` / `Delete` beside `task.delete`; the exclusive kinds (decision 1) make at
   most one of them answer.

- **Why:** the list set reuses every rule the task set already has (press, click, `Esc`, touch, clears, the bar,
  the menu) instead of a second mechanism; keeping `selection()` tasks-only makes the widening additive. Sharing
  a binding keeps `⌫` the delete key whatever is selected without a new generic "delete selection" command.
- **Rejected** (spec §3): a separate list selection in the sidebar (commands could not see it; two selections
  could coexist; the rules written twice); a "Select" mode with checkboxes (not keyboard-first); a union-typed
  `Selection` (every task reader would change); `mod+Backspace` for lists (a second delete key to learn).
- **Cost:** the selection model carries two kinds and their exclusivity; the registry's duplicate check gets an
  exception for key bindings, so a careless second binding of a key no longer throws — the keymap test pins that
  the shared keys' commands answer exclusively.

## Consequences

- `commands/types.ts`: `UiPorts.listSelection`; the set argument types of the four list commands; test fakes
  implement the port.
- `commands/registry.ts` / `keymap.ts`: shared key bindings; the cheat sheet lists each binding.
- `app/selection.svelte.ts`: the list set, its gestures, its clears; `guardSelection` drops trashed lists.
- `model/drop.ts`: `DragItem`'s list kind carries `group`; a list group resolves with its members out of the rows.
- `features/sidebar/Sidebar.svelte`: a list's slot carries `data-list-item` (not the Inbox's, nor any in the backlog panel) and `.slot.selected` (the selection tint).
- `widgets/ListRow.svelte`: `data-list-name`; the name toggles collapse; the `set` menu.
- `app/SelectionBar.svelte`: a list set's actions.

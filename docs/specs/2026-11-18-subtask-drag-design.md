# Dragging subtasks out of the task editor — design

Status: approved by the owner on 2026-11-18 ("do it"; the open choices below are the agent's, marked
**[agent]**). Small change on top of the drag layer of M2b (spec §5.4) and the drop zones of M3b (spec §6,
ADR 0012).

## 1. Intent

The owner wants the planner to be flexible: "you can do anything with it". The subtask rows in the task
editor are a dead end today: a subtask can be completed, opened or indented, but to put it on the calendar
or move it elsewhere the user has to open it and use the date panel or find it in the sidebar (where its
parent may be collapsed, or the subtask hidden because it is scheduled). The goal: grab a subtask row in the
editor and drop it

- **on the calendar** (grid or all-day header): it gets that schedule, exactly like a task dragged from the
  sidebar (`task.setSchedule`); it stays a subtask of its parent;
- **in the sidebar**: it lands where a sidebar row dropped at that point would land (`model/drop`): at a
  list's top level (it becomes a standalone task), before / after / inside another task (a sibling or a
  subtask of it), onto a Priority group (`task.setPriority`) or a Tag group (`task.retag`);
- **inside the subtask list itself**: it reorders among its open siblings (`task.move`, same parent).

Non-goals: dragging between two editors, dragging done subtasks (done rows are no drag sources anywhere),
nesting a subtask under a sibling by drag inside the editor (`Tab` does that), new keyboard commands (every
drop runs an existing command; the keyboard already has `Tab` / `⇧Tab`, Move up / down and the date panel).

Anti-goal: a drag that changes anything before the drop, or a second code path for "where a drop lands".

## 2. Behaviour

- The source is an open subtask row; the drag starts on its title (the title stays a click target: a click
  opens the subtask; a press that moves past the threshold, or a 300 ms touch hold, is a drag). The checkbox
  never starts one. Same gesture rules and `Esc` as the sidebar (`widgets/drag`).
- While the pointer is over the subtask list, an insertion line shows where the row would go.
- **[agent] The editor stays open and fades** (opacity) while the pointer is over a drop zone (the calendar or
  the sidebar), so the calendar under the popover is visible and can take the drop; it comes back when the
  pointer leaves the zones or the drag ends. Why: planning several subtasks one after another is the main use; closing the
  editor would make every next subtask a reopen. Cost if wrong: one CSS rule and a prop.
- Over the calendar the calendar draws its own ghost (ADR 0012, ruling R8); over the sidebar the source's
  ghost (a copy of the row) keeps following the pointer and the sidebar draws its drop indicator, the same
  line / highlight as for its own drags; the sidebar list auto-scrolls near its edges.
- **The full-screen editor** (and every editor below 768 px, which is always full) reorders inside the list
  only: it covers the calendar and the sidebar, so it offers no drop zones.
- The sidebar takes outside drops only in the lists view (not while searching, not in the backlog).
- One drop = one command = one undo step (invariants 3, 4, 12).

## 3. Approaches

1. **[chosen] Reuse the drop-zone seam both ways.** `SubtaskList` gets a `createDrag` source whose own area is
   the subtask list; `app`'s existing `DropZones<DragItem>` registry goes to the editor in compact mode (the
   calendar's zone takes the drop as it does for the sidebar). The sidebar registers a zone of its own that
   resolves with the same `model/drop.resolveDrop` against its rows. Features keep not importing each other.
2. A global "drag manager" (one drag for the whole app that every pane reads). Rejected: a new foundation
   piece for one feature; the zones already are the cross-feature seam.
3. HTML5 drag-and-drop (`draggable`). Rejected: no touch, no control over the ghost, a second drag model next
   to `widgets/drag`.

## 4. Changes

- `model/drop`: `DropRules.source?(id)` — the task's place (`listId`, `parentTaskId`, `priority`) when the
  dragged task has no row (an outside drag: its parent collapsed, the subtask hidden as scheduled, another
  grouping). Without a row: a list or "+ Add task" row counts the moved task out only when it already is a
  top-level task of that list; the "where it already is" check needs a row and is skipped; Priority mode
  compares the task's priority; Tag mode's `from` is `null` (**[agent]**: `task.retag` from "No tags" adds the
  target tag, and "No tags" clears them — an outside drop never silently removes a tag it cannot see).
- `model/subtask-drop` (new, pure; its own module so it ships in the task editor chunk, not the shell): where a
  subtask lands in its parent's subtask list — an insertion line among the open rows, a `task-move` with the
  same parent and the index without the moved one, `none` where it already is.
- `widgets/drag`: `DropZone.ghost?: "zone" | "source"` (default `"zone"`, today's behaviour) and
  `Drag.zoneGhost` (over a zone that draws its own ghost). The sidebar and the search results hide their ghost
  on `zoneGhost` instead of `overZone`.
- `widgets/SubtaskList`: the drag source, the line, the ghost (an inert `TaskRow`), `ondragout(out)`.
- `widgets/TaskEditor`: props `zones?` (passed only in compact mode) and `ondragout`.
- `ui/Popover`: prop `faded` (opacity, no pointer change: zones hit-test rects, not event targets).
- `app/TaskEditorHost`: takes `zones` from `Shell`, fades the popover on `ondragout(true)`.
- `features/sidebar`: the outside-drop zone (`ghost: "source"`), its indicator and auto-scroll.

## 5. Tests

Unit: `model/subtask-drop`, `model/drop` with `source` (list, add row, task rows, priority, tag). Browser
(`TaskEditor.browser.test.ts`): reorder by mouse, done rows do not drag, a compact editor's zone takes the
drop and its ghost rule, the full editor offers no zones; `Sidebar.browser.test.ts`: its zone draws the
indicator and drops one `task.move`, also for a subtask without a row, and refuses done tasks and the
backlog. E2E (`calendar-drop.spec.ts`, Chromium and WebKit): a subtask from the open editor onto the grid
(scheduled, still a subtask, the popover faded meanwhile), onto the Inbox row (top level), one ⌘Z each.

## 6. The shell budget

The shell was already 8 B over the 150 KB gz budget on `main` (150.01 KB, after the all-day header fixes); this
change adds ≈ 590 B (the sidebar's zone, the outside path of `resolveDrop`, `Popover.faded`, the ghost on
`document.body`, `zoneGhost`): 150.6 KB. The owner chose to raise the limit (2026-11-18): the shell budget is the
160 KB gz the owner accepted for M5c in [ADR 0019](../adr/0019-shell-budget-160-kb.md) (brought here unchanged
from `m5c/reminders`, which is not merged yet).

## 7. Amendment 2026-11-24: one order with the sidebar

Owner 2026-11-24: since the sidebar shows closed subtasks in place and lets them reorder, the task editor's
subtask list shows the same order — every live child (open, done, won't do) by `sort_key` (`model/subtask-list`
`subtaskRows`), no longer open first — and any row, closed ones included, drags within the list. Because the
editor's rows are not the rows `task.move`'s `index` counts (the sidebar may hide scheduled subtasks, notes or
closed subtasks), the editor's drop names the sibling it lands `before` (`null`: the end), an optional field of
`task.move` and of the `task-move` drop target that `task.duplicate` (⌥) reads as well; the sidebar keeps its
`index`. A closed subtask dragged out of the editor onto the sidebar is refused there as before (it has no
sidebar place without a row). Android does the same in its editor (`feature/editor` `SubtaskSection`, with
`TaskMove.Anchor` for `before`); its Tasks screen does not show closed subtasks yet.

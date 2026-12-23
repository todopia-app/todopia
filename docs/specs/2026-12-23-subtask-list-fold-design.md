# Folding the editor's subtask list — design

- **Status:** approved by the owner in chat, 2026-12-23. What the agent decided is marked **[agent]**.
- **Context:** the subtask section ([task details](2026-11-14-m2c-task-details-design.md) §6.3), its
  [drag](2026-11-18-subtask-drag-design.md), [Tab navigation](2026-12-23-tab-navigation-design.md).

## 1. Why

A task with many subtasks fills the editor: fourteen rows push the list, the goal, the tags and the priority out of
sight. The list opens by default, and folds to one line.

## 2. Behaviour

- The heading "Subtasks 0/14" is a button with a chevron: a click, `Enter` or `Space` folds and unfolds the list. `⌘K`
  has "Collapse subtasks" / "Expand subtasks" for the open editor's task (`task.toggleSubtasks`); no shortcut.
- **Folded, one line stays:** the chevron, the word and the count. The rows, "Collapse all" and "Add subtask" are not
  rendered, so `Tab` passes them. "Add subtask" goes too, or what it creates would vanish at `Enter`.
- **Remembered per task, on this device**, over a reload; one state for the compact and the full editor. Never synced,
  no undo step. The sidebar's branch of the same task is a fold of its own.
- **Adding:** `task.newSubtask` on a calendar item or the editor's task unfolds the list and focuses its field. A subtask
  that arrives another way (the sidebar's draft, another device, an assistant) changes the count only.
- **Focus and selection:** focus inside the list goes to the heading as it folds, the text typed in "Add subtask" is
  kept, and the selected subtasks are dropped from the selection.
- A task without subtasks has no heading and nothing to fold: its field shows whatever is stored, and entering it clears
  a fold left from before **[agent]**.

**Non-goals:** the phones, a shortcut, folding by default above some length, the folds inside the tree (they stay the
tab's).

## 3. Approaches

1. **The sidebar's collapsed set, `tp.sidebar`, with a key of its own `s:<taskId>` (chosen).** Commands already read and
   write it, it is capped (500) and pruned with the task, and the shell hardly grows.
2. **The heading folds' store, `tp.headingFolds`.** The description's field rewrites a task's whole entry, so a key of
   ours there would be lost.
3. **"Add subtask" left visible when folded.** One click less to add, but a second line, and every add would have to
   unfold the list.

## 4. Tests

`model/sidebar-view.test.ts` (the key and the prune), `commands/defs/defs.test.ts` (the command, `task.newSubtask`),
`widgets/TaskEditorSubtasks.browser.test.ts` (mouse, keyboard, focus, selection, both sizes), `app/TaskEditorHost.browser.test.ts`
(adding to a folded list), `e2e-auth/subtasks.spec.ts` (the real app: ⌘K, a reload).

# Add subtask from the sidebar — design

Date: 2026-11-20 · UX polish 4 · approved by the owner in conversation

## Intent

The owner adds tasks with the hover-only "+ Add task" row and wants to add subtasks just as easily, from
the sidebar, without opening the task editor. The sidebar at rest must stay as clean as it is now
("более чисто и минималистично").

## Approaches

1. **A hover-only "+ Add subtask" row under every expanded block of subtasks** (the "+ Add task" pattern).
   The sidebar's rows are one fixed height (windowing, drop maths), so the transparent row keeps 32 px:
   a gap under every block, stacked for nested subtasks; a task without subtasks has no row at all.
2. **A "+" among the task row's hover actions** that opens a draft at the end of the task's subtasks.
   **Picked.** No rows or gaps at rest; works for a task without subtasks (its first subtask). It is a
   different gesture from "+ Add task".
3. A row that appears under the hovered or selected task only: rows would shift under the pointer. Dropped.

The owner: "давай, если мне не понравится — сделаем с промежутками" — approach 1 is the fallback.

## Design

- **Command** `task.newSubtask { id } | void` — "Add subtask", no shortcut. Without an argument it acts
  on the selected task. Available on a live, not done task in the tree, on the home route, below the depth
  limit (a subtask at depth 10 cannot have children). It expands the task in the sidebar (and the lists
  pane on a narrow layout) and asks the sidebar's focus port `{ kind: "newSubtask", parentId }`. It
  returns an effect (no undo step), as `task.new` does. Listed in `⌘K` and in the task row's ⋯ menu.
- **Row action**: the sidebar's task row shows a "+" `IconButton` ("Add subtask to <name>", icon `plus`)
  before ⋯, with the other hover actions (always on a coarse pointer). Not on done rows, search results
  or rows where the command is unavailable.
- **Draft**: the sidebar's draft state gains `{ subtask: parentId }`. The row model emits a
  `subtask-draft` row (key `s:<parentId>`, depth = the parent's depth + 1) right after the parent's last
  shown descendant in List mode (the lists and the backlog). Priority and Tag mode show subtasks flat, and a
  scheduled task the sidebar hides has no row: there the command opens the task's editor instead, its
  "Add subtask" field focused (also the shell budget: 168.99 of 169 KB gz).
  The draft reuses `TaskDraft` with a `parentId`: `Enter` runs `task.create { title, parentId }` (plus
  `backlog: true` in the backlog) and keeps the field open; `Esc`, an empty blur or a blur after creating
  close it, as the group draft does. Placeholder: "Add a subtask to <parent title>". Opening one draft
  closes any other (one draft at a time).
- **From the calendar** (owner, 2026-12-20): on a task selected in the calendar (a card's or bar's menu, `⌘K`) the
  command opens the task's editor beside it with "Add subtask" focused and leaves the sidebar as it is. `Enter` adds
  and keeps the field; `Esc` clears typed text, then leaves the field, then closes the editor. On an occurrence of a
  repeating task the subtask belongs to the series.
- The draft row takes its height only while open; at rest nothing changes in the tree.

## Non-goals

- No change to "+ Add task" or the calendar.
- No shortcut until the owner asks for one.

## Left to the builder

The exact placement code in `model/sidebar.ts`, the focus port wiring through `app`, and the tests
(model rows, the command, the sidebar browser test, one e2e flow) — after the owner's approval on 5187.

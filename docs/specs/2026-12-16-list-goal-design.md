# A list's goal: the default goal of its tasks

- **Status:** approved by the owner 2026-12-16 (approach A, "a default goal").
- **Builds on:** the [goals spec](2026-12-13-goals-design.md) (§4.3 the task's link, §6.2 Steps, §6.8 commands),
  [ADR 0069](../adr/0069-goals.md), [ADR 0076](../adr/0076-list-goal-default.md).

## 1. Intent

The owner keeps a list per area of work (Launch) whose tasks all serve one goal (todopia: $0 → $1k). Today each task
is linked to the goal by hand through the editor's Goal chip, and a new task in Launch is not a step until it is
linked. A list should carry a goal so that its tasks become the goal's steps by default: they count in "This week: N
steps done" and show on the goal page's Steps without a click per task.

## 2. Goals, non-goals, anti-goals

- **Goals.** G1: a list can have one goal, set and cleared from the list's menu and from ⌘K. G2: a task created in the
  list, or moved into it, takes the list's goal when it has none of its own. G3: setting the goal offers to link the
  list's open tasks that have no goal, in the same undo step. G4: a sublist without a goal of its own uses its nearest
  ancestor's.
- **Non-goals.** The phones' stamping (they have no goal UI yet; they carry the field and stamp with their goal port).
  The AI assistants setting a list's goal (`manage_lists` stays as it is). A goal mark on the sidebar's list row.
- **Anti-goals.** A task's goal is never changed behind the user's back: a task that has a goal keeps it when it is
  moved into a list with another goal, and changing or clearing a list's goal touches a task only when the person
  answers its question so (§6; owner 2026-12-16). Removing a task from
  the goal (the chip's None) is never undone by the list later, except when the task is moved into a list again.

## 3. Approaches

- **A. A default goal (chosen).** The list stores a goal; clients write it into `Task.goal_id` when a task is created
  in the list or moved into it without a goal. Every reader of a task's goal (Steps, the calendar card, the server,
  the assistants, the phones later) keeps reading `Task.goal_id` alone. A task can leave the goal by its chip.
- **B. A live link.** A task's goal is computed: its own `goal_id`, else its list's. Moving a task out of Launch drops it
  from the steps silently; changing the list's goal moves the whole history of steps to another goal; leaving the goal
  needs a third state ("explicitly none"); every reader on three clients, the server and the assistants' tools must
  compute the effective goal the same way. Rejected: surprising, and five implementations of one rule.
- **C. Stamping on the server.** The server fills an empty `goal_id` on a task's CREATE from its list. Rejected: the
  server would rewrite what a client sent (a CREATE cannot say "no goal" apart from "unset"), and moves would still
  need the client.

## 4. Data

`List.goal_id` (proto `entities.proto` field 14, additive; `""` = none), a column `list.goal_id uuid` with no foreign
key, as `task.goal_id` (ADR 0069 §4 applies as written):

- The server checks it only on CREATE and when the value changes. A CREATE linking a trashed goal of the workspace
  keeps it, a goal that does not exist is normalized to `""`, a goal of another workspace is refused; an UPDATE
  linking a missing, trashed or foreign goal is refused.
- While the goal is trashed the list keeps `goal_id` and every client reads it as "no goal" (nothing is stamped).
- A goal's PURGE clears `goal_id` on every list linked to it (an UPDATE change row per list), as it does for tasks.
- The Inbox may have a goal (it is allowed a colour and a cover).
- No protocol bump: an older client's list update is masked and leaves the field alone; the phones' mask tables learn
  `goal_id` for lists.

## 5. The rule (web, and the assistants' tools)

`listGoal(engine, listId)`: the list's `goal_id` when it names a live goal; else its parent list's, up the tree; else
`""`. A trashed list's or a dangling link reads as none.

- **Create.** `task.create` without an explicit `goalId` links `listGoal(target list)`. This covers the sidebar,
  `c`, the calendar's drag-to-create and its header cell, ⌘K, a subtask (its list is its parent's), a duplicate and
  an ⌥-drag copy whose original has no goal. A copy keeps its original's goal. "+ Add a step" passes its goal and is
  unchanged.
- **Move.** Every command that changes a task's `list_id` links `listGoal(new list)` to each moved task that has no
  live goal, as an UPDATE of its own in the same step (one undo step): a link the server refuses — the goal trashed on
  another device while this one was offline — never takes the move with it. Subtasks that move with their parent are
  moved tasks. A task whose list does not change (a reorder within the list) is untouched.
- **Notes.** A note is never a step (it has no checkbox): it takes no goal on create, move or copy.
- **A step dragged from the goal page onto a list** (`task.unlinkGoalTo`, owner 2026-12-14) leaves its goal and then
  takes the target list's goal; onto a list without a goal it leaves the goal as today.
- **The assistants' tools** (`create_tasks`, `update_tasks` moving a task, its live subtasks too) apply the same rule on
  the server, so a task the owner asks Claude to add to Launch is a step too. Their push follows their read at once, so
  the moved task's link rides in its move's UPDATE.

## 6. Commands and UI

- **`list.setGoal`** `{ id, goalId }` (`goalId: ""` clears), with ⌘K variants per goal ("Set list goal: todopia",
  "Clear list goal"). When the new goal is live and the list (and its sublists that inherit, §5) holds open tasks
  (todo or backlog) without a live goal, it asks:
  "Link 7 open tasks of “Launch” to “todopia”?" with **Link tasks**, **Only new tasks** and Cancel. The list's update
  and the tasks' links are one data result: one undo step. Clearing it (None) while the list's open tasks (and its
  inheriting sublists') are steps of its goal asks "Unlink 7 open tasks of “Launch” from “todopia”?" (body "Done
  tasks stay its steps.") with **Unlink tasks**, **Keep links** and Cancel; changing it to another live goal asks
  "Move 7 open tasks of “Launch” from “todopia” to “Run”?" (body "Done tasks stay steps of “todopia”.") with **Move
  tasks**, **Only new tasks** and Cancel (owner 2026-12-16). Done and won't-do tasks keep their goal (they are its
  history); a step linked by hand counts as one of the list's (there is no telling them apart). With nothing to act
  on, it asks nothing. Each answer is one undo step.
- **The list's menu** gets a **Goal** group (a header; after the Colour line since the context menus of 2026-12-20): one item per live goal, in the
  goals' order, checked when it is the list's own goal, then **None**. With no goals the group is not shown. A set of
  lists (ADR 0039) shows no Goal group.
- No change to the sidebar row, the goal page or the editor: the chip shows the task's own goal, as now.

## 7. Tests

- Server: the list codec's goal rules (create/update/foreign/trashed/missing), the goal purge clearing lists
  (integration); the assistants' create and move stamping.
- Web: `listGoal` (inheritance, trashed, dangling) unit; `task.create` and each move command stamping and not
  overwriting; `list.setGoal` with and without linking, its undo as one step, the ⌘K titles; the list menu's Goal
  group (browser test); one e2e flow: set Launch's goal, create a task in it, see it on the goal page's Steps.
- Phones: their mask tests learn the list's `goal_id`.

## 8. Left to the builder

The exact Menu shape for the group (it reuses the Colour group's checked items), the ⌘K keywords, and the order of
the ask's buttons.

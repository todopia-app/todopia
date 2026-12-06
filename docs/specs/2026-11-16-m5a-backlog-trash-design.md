# M5a — Backlog & Trash Design

- **Status:** written by the agent overnight on 2026-11-16 under the owner's standing authorization
  ("from here on decide yourself, do not ask"); **every [agent] decision awaits the owner's review**
  (§3.2 lists each with its reason and its cost if wrong). **Built** 2026-11-17 on `m5a/backlog-trash`:
  [plan + as-built deviations](../plans/2026-11-16-m5a-backlog-trash.md#as-built-deviations) (controller
  rulings C1–C5 amend A9 / A14 / the Restore budget).
- **Parents:** [foundation design](2026-11-11-foundation-design.md) §2.3 (backlog, trash), §5 (data model:
  backlog normalization, trash batches, purge), §6 (sync: RESTORE / PURGE, bootstrap, deltas), §8.3
  (`g b` / `g t`, moved to M5 by the [M4a spec](2026-11-15-m4a-command-palette-design.md) §10), §10–§11
  (server, worker, timers), §12.1 (budgets). **Primary input:** the
  [M5 brainstorm decisions](2026-11-16-m5-remaining-features-decisions.md) §2 (backlog), §3 (trash), §4
  (the approach), §6 (findings). Builds on [M2b](2026-11-13-m2b-lists-sidebar-design.md) (sidebar rows,
  drag), [M2c](2026-11-14-m2c-task-details-design.md) (subtasks, the editor, ADR 0007),
  [M3b](2026-11-15-m3b-calendar-gestures-design.md) (sidebar → calendar drop),
  [M4b](2026-11-16-m4b-sidebar-search-design.md) (search results, add rows, drafts, ADR 0014) and
  [M4c](2026-11-16-m4c-selection-design.md) (the selection, key bindings, ADR 0015). Adds
  [ADR 0016](../adr/0016-trash-in-the-store-and-batch-purge.md) (§10).
- **Milestone split (owner, brainstorm §1):** **M5a backlog & trash** (this) → M5b repeat → M5c reminders →
  M5d attachments.
- **Development is local-only.** The deploy units of §8.4 are files in `deploy/`, not a provisioning step.

Legend: **[owner]** decided by the owner (binding); **[owner ok]** the agent's proposal approved by the owner
in the brainstorm; **[agent]** decided by the agent overnight (reason and cost in §3.2); **[finding]** a fact
checked in the code on `m5a/backlog-trash` (`d40642d`, = `main` `a2108b0` + the brainstorm record).

---

## 1. Intent

Two places for what the user does not want to see. The **backlog** keeps tasks that are captured but not
committed, out of the lists and the calendar ("the sidebar must stay clean"), and shows them on demand in
the right panel, grouped like the lists, ready to be dragged onto a day. The **trash** shows what was deleted
— one entry per delete action — for 30 days, with Restore, Delete forever and Empty trash, and the server
purges it by itself after that.

**Goals**

- **One panel state in `app`** [owner: brainstorm §4]: the right panel shows the lists, the backlog or the
  trash; `Esc` / × bring the lists back [owner].
- **Backlog = a sidebar mode** [owner]: the same task tree with another filter, so it has everything of the
  sidebar — List / Tag / Priority grouping, selection, `j` / `k`, `x`, `Enter`, the editor, drag onto the
  calendar, "+ Add task" rows that create backlog tasks [owner ok].
- **Move to / out of the backlog** with `b`, from the task's menu, the editor and `⌘K`; with its subtasks;
  the schedule cleared; one undo step [owner ok]. Any date also takes a task out [owner ok].
- **`⌘F` finds backlog tasks**, marked "Backlog" [owner ok].
- **Trash = its own feature `features/trash`** in a lazy chunk [owner], one entry per trash batch, days
  left, Restore, Delete forever (confirm), Empty trash (confirm) [owner ok]; the daily `worker trash-purge`
  [owner ok].
- Every new action is a registered command with a title (invariant 2); every data change a mutation
  through the engine (invariant 3); one command = one undo step (invariant 4), except the two "forever"
  commands (ADR 0016).
- Interaction → paint ≤ 16 ms p95 for `b`, Restore and opening the trash (foundation §12.1); the shell stays
  under 150 KB gz with a target of **≤ 149.0 KB** after M5a (§12).

**Non-goals (later; seams noted)**

- **Reordering, nesting or moving between lists by drag inside the backlog panel**; Move up / down and
  Indent / Outdent of backlog tasks (A13). "Move to list…" works on a backlog task.
- **Expanding a trash entry** to see or restore part of it; searching the trash; a trash count badge (A19).
- **Restoring a nested trash entry together with its container** in one action (A20).
- A "Backlog" badge in the task editor (A34); bulk moves to the backlog (multi-selection is a seam, ADR 0015).
- A dev tool that ages trashed rows (the Go integration test drives the purge with its own clock, A26).
- Undo of Delete forever / Empty trash — never (ADR 0016).

**Anti-goals** (a failure even if it works)

- A backlog task, or an open subtask of one, showing in the lists or the calendar; a backlog view that loses a
  task (an orphan subtask nobody can reach).
- A Trash view that waits on the network, or that differs between two synced devices.
- A restore that shows a list without its tasks until the server answers; a purge that half-happens.
- "Delete forever" that `⌘Z` brings back as a live task.
- A shell over 150 KB gz, or M5a eating the room M5b–M5d need.

## 2. Findings [finding]

- **F1 — The sidebar already hides backlog tasks.** `model/sidebar` `listFacts` keeps only `todo` and `done`
  tasks; a section emits subtasks only under a shown parent, so a backlog task's whole subtree is hidden, in
  every grouping; list counts count `todo` top-level tasks. `isOpenTask` = `todo` (the drop and move indexes,
  Move up / down, the indent target, `SubtaskList`'s open children). The calendar hides backlog tasks
  (`model/calendar` `isOnCalendar`). `completeTree` and the reopen guard use "not done", which covers
  backlog.
- **F2 — Nothing puts a task into the backlog.** `createTask` always writes `todo`; no command sets
  `backlog`. `model/schedule` `setSchedule` and the server's `planner.Normalize` turn a dated backlog task
  into `todo` (so the M3b calendar drop of a backlog task already takes it out). The search worker indexes
  backlog tasks as open (`done: status === DONE`), with no mark.
- **F3 — The bootstrap leaves trashed rows out** (`LiveListsByWorkspace`, `TasksForBootstrap`,
  `LiveTagsByWorkspace`), but the store keeps a row this device saw trashed until a PURGE (`EntityStore`:
  "Trashed rows stay until PURGE"), and IndexedDB persists it. Every store reader already filters `deletedAt`
  for that reason (sidebar, calendar, search, pickers, `view.prune`).
- **F4 — Server trash.** DELETE trashes the root and cascades its live descendants into one batch
  (`Cascade`); `RESTORE` takes the batch's single root and returns every row of the batch plus the links of its
  tasks / tag (`Entity.Restore`; `CodeDeleted` when the root's list or parent is trashed, `CodeDepthExceeded`
  when the subtree no longer fits); per-row `PURGE` cascades links first and is refused while the row has
  children, live or trashed (`CountTaskChildren`, `CountListChildren`); the Inbox cannot be purged. A batch
  nested inside another is always older (a task deleted before its list: a live row can never be under a
  trashed one).
- **F5 — Client trash.** `rebase` applies DELETE / RESTORE / PURGE to the entity a mutation names; RESTORE only
  when the row's batch matches, and it does not check the id. The runner gives every DELETE a fresh batch on
  apply, undo and redo, and inverts DELETE ↔ RESTORE and CREATE ↔ PURGE (`invert.ts`). Restoring a list whose
  tasks are already trashed in `confirmed` shows the list empty until the server's delta (the undo of a list
  delete after its cascade delta has the same gap).
- **F6 — `cmd/worker`** has `migrate`, `dev-session`, `dev-age-done`, `prune` (and a `noopPub`); `deploy/` has
  `todopia-prune.{service,timer}` (daily 03:30) installed by `bootstrap.sh`. Foundation §11 put the
  trash purge in the prune timer; the repo split prune off as its own job.
- **F7 — "⋯" menus** exist on task rows (`TaskRow` → `taskMenuEntries`, also the editor's ⋯), list rows, tag
  group rows and the account menu, all `widgets/CommandMenu` over commands. The sidebar header holds only
  the "Lists" title and the "Group by" switch.
- **F8 — Panels and panes.** `nav.lists` is the narrow shell's "Show lists" pane command (the pane switch runs
  it); the app has two routes; the M4b search results replace the tree inside `features/sidebar`
  (`search-chunk.ts`); the selection's surfaces are the sidebar `aside` and the calendar's ribbon (ADR 0015).
- **F9 — Shell 148,996 B gz** (M4c final). By the sourcemaps of a recent build (generated bytes weighted to
  the chunk's gzip size, an estimate): `features/account` ≈ 2.4 KB (of which `AccountMenu` ≈ 0.3 KB and the
  settings screen with its sections the rest), `features/auth` (the signed-out screens) ≈ 1.5 KB; both are
  imported statically (`Shell`, `App`) and needed only on the settings route or while signed out.
- **F10 — No `planner` trash package** exists; the server's layering table (`internal/platform/arch/layering`
  `Blocks`) lists every package by name.

## 3. Approaches and decisions

### 3.1 Approaches (decided)

| Question | Decision | Rejected |
|---|---|---|
| Where the backlog and the trash show [owner] | One panel state in `app` ("lists \| backlog \| trash"); the backlog is a mode of `features/sidebar`; the trash is `features/trash` in a lazy chunk | Both as sidebar modes (trash is a different thing, `Sidebar.svelte` would bloat); two features (the tree keys, drafts, add rows and scrolling would first move to widgets) |
| Where the Trash view reads from | **The store holds the whole trash** (the bootstrap sends trashed rows; ADR 0016) | A `kind=trash` archive pull (asynchronous IndexedDB reads, admission before every restore, two copies) |
| How "Delete forever" reaches the server | **One batch PURGE** (`PURGE` + `trash_batch_id`; the server orders leaf first and takes nested older batches; ADR 0016) | Per-row PURGEs leaf first from the client (thousands of mutations, half-done batches on a reject); a new proto op |
| How restore and purge look before the server answers | **The engine overlays a pending batch op on every row of the batch** (ADR 0016) | Waiting for the delta (invariant 1); per-row RESTOREs (the server refuses a non-root) |
| Undo of Delete forever | **Not undoable**, confirmed instead (`undo: false`; ADR 0016) | CREATE + DELETE as the inverse (new `created_at`, a restarted 30-day clock, "forever" that is not) |
| Shell room | **Move the settings screen and the signed-out auth screens into lazy chunks first** (≈ 3.5 KB, F9), then spend it on M5a (A29) | The lazy tree keys alone (≈ 0.3–0.5 KB: too little for M5a, and a chunk on the first arrow key); cutting scope |

### 3.2 Agent decisions [agent]

Each is referenced from the section that uses it.

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| A1 | **Panel state** `SidePanel = "lists" \| "backlog" \| "trash"`, app UI state behind `UiPorts.panel()` / `showPanel(p)`; not persisted (every start shows the lists); reset to `lists` when the route leaves home (so the settings screen always returns to the lists) and on an engine change; on a narrow screen it lives in the lists pane | "The sidebar must stay clean" [owner]; the overlay's and the selection's lifetime rules | A user who wants the backlog open across reloads presses `g b` again |
| A2 | **`nav.backlog` (`g b`) / `nav.trash` (`g t`) toggle**: open the panel (home route first, the lists pane when narrow), or close it when it is the panel already in view; titles follow ("Go to backlog" / "Close backlog", "Go to trash" / "Close trash") | One command per panel serves the palette, the keys, the ⋯ menu and the × button; `nav.lists` stays the narrow pane command (F8: the pane switch must not close a panel) | `g b` pressed twice closes the backlog (a toggle, like the editor's `⤢`) |
| A3 | **Closing:** the panel header's × runs that command; **`Esc` that nothing else takes** (a text field, a dialog, a menu, the editor, a calendar gesture) closes the open panel through its command (the shell's fallback, like settings' `Esc` → `nav.home`) | "`Esc` / × brings the lists back" [owner]; `Esc` stays out of the registry (M1c §2.5) | `Esc` on the calendar with the backlog open closes the backlog |
| A4 | **Focus on a panel switch by command:** the new panel's header control — its × when opening, the lists' ⋯ "More" when closing (the control that opened it) | Focus never falls to `<body>` from a replaced row; keyboard users land where the next step is | `g b` from the calendar moves focus to the sidebar (as `g i` does) |
| A5 | **The "⋯" entry point:** an `IconButton` "More" in the panel header (all three panels) with a `CommandMenu` of `nav.backlog`, `nav.trash` | F7: the header is the one place that is not a row; no permanent sidebar row [owner ok] | One more header control at 320 px (fits: title, switch, two icon buttons) |
| A6 | **Selection and panels:** a panel change clears a selection made in the sidebar; the trash panel is not a selection surface; `j` / `k` with the trash shown do nothing | The rows the selection named are gone; trash entries are not tasks | `x` with focus on a trash button still acts on a calendar selection (as M4c A27) |
| A7 | **Search and panels:** the search field stays in the lists and backlog headers; results are global (lists and backlog tasks) in both; a panel change clears the query; `⌘F` (`app.search`) with the trash shown switches to the lists | "`⌘F` also finds backlog tasks" [owner ok]: one search, wherever it is typed | Searching in the backlog is not restricted to the backlog (the "Backlog" mark tells them apart) |
| A8 | **Focus ports and panels:** a port aimed at list or tag rows or the new-list draft (`listRow`, `listName`, `tagName`, `newList`) switches a backlog or trash panel to the lists first; `newTask` and `search` switch only from the trash; `taskTitle` acts in the panel shown | `g i`, "Go to list", `list.new` need list rows; `c` and `⌘F` make sense in the backlog | `c` with the backlog open creates a backlog task (intended) |
| A9 | **Backlog membership (a client rule):** an open subtask of a backlog task is in the backlog. Kept by `task.toggleBacklog` (the subtree), `task.create` (under a backlog parent), reopening (under a backlog parent → backlog) and leaving the backlog (the subtree); the server does not enforce it | One rule that makes every view consistent; the server's `Normalize` stays as it is | Two concurrent devices can leave a `todo` subtask under a backlog parent: the backlog view shows it under its parent (A10), `b` on the parent fixes it |
| A10 | **The backlog tree:** per list, the roots are backlog tasks whose parent is not in the backlog view; under a shown task, its not-done subtasks (`todo` too, A9's tolerated state); done tasks only while they linger (the completion moment); no "Completed" section | The same tree as the lists with another filter [owner]; a subtask moved alone is still reachable | A subtask moved alone shows as a root of its list without its parent's name |
| A11 | **Groups in backlog mode:** only groups (lists with their ancestors, priority groups, tag groups, "No tags") that hold backlog rows, plus the group holding the open draft; no "New list" row or list drafts; an empty backlog shows "The backlog is empty" and a hint | A clean view; `c` still opens a draft in the target list (the draft makes its group visible) | A list without backlog tasks has no "+ Add task" row there (`c` or a drag onto the calendar reach it) |
| A12 | **Collapse state is shared** between the lists and the backlog (one `collapsed` set) | No second view state to persist and prune | Collapsing "Work" in the lists collapses it in the backlog too |
| A13 | **Drag in the backlog: onto the calendar only.** A drop on the panel itself resolves to nothing; Move up / down and Indent / Outdent are unavailable for a backlog task | Reordering inside "an archive" can wait; the drop maths and the order commands assume open = `todo` (F1); keeps M5a one night | No reordering in the backlog until a later step (the seam: an "open status" parameter of `model/drop` and the order commands) |
| A14 | **`task.toggleBacklog` (`b`), titled "Move to backlog" / "Move out of backlog"** (not the owner's "Move to list", which is `task.pickList`'s title "Move to list…": two menu rows with one name would be ambiguous). *Into* — a not-done task and its live not-done descendants that are not backlog become backlog, each scheduled one with its schedule cleared, one undo step; a done task: unavailable. *Out* — a backlog task whose parent is not backlog, and its backlog descendants, become `todo`; a backlog subtask whose parent is backlog: unavailable (its parent moves out first). Notice "Moved to backlog" / "Moved out of backlog" with "Undo" | The owner's "with its subtasks, date cleared, one undo step"; the row vanishes, so a notice like "Task deleted" | Moving one subtask of a backlog task out needs two steps |
| A15 | **Leaving by a date** (`task.setSchedule`, `task.schedulePreset`, the calendar drop) of a backlog task also turns its backlog descendants `todo`, in the same step | "Or any date" [owner ok]; no orphan subtasks left behind in the backlog (A9) | One UPDATE per descendant inside the date panel's first change |
| A16 | **Creating in the backlog:** `task.create` gains `backlog?: true` (the backlog's add rows and drafts pass it); a subtask of a backlog parent is created in the backlog; `backlog` with a schedule is unavailable | Explicit arguments, no hidden mode in commands; A9 | None noted |
| A17 | **Search mark:** a backlog task's row in the sidebar results and in the palette's task section shows "Backlog" before its meta; no separate group | "Marked Backlog" [owner ok]; both rows live in lazy chunks | None |
| A18 | **The store holds the trash** (ADR 0016): no `kind=trash` pull | Synchronous, identical on every device | Bootstrap and warm start carry ≤ 30 days of trash |
| A19 | **One entry per batch:** its root is the batch row whose container is not in the batch (list → parent list; task → parent task, else list; a tag is always a root). Title: `List “Work”`, `List “Work” and 12 tasks`, `List “Work”, 2 lists and 12 tasks`; `“Buy milk”`, `“Buy milk” and 3 subtasks`; `Tag “urgent”` (an empty name reads "Untitled task" / "Untitled list"). Meta: "Deleted today / yesterday / N days ago · N days left" (1 day left; "Deleted for good today" at 0). Newest deletion first. Not expandable | The owner's example; counts from the batch alone | None noted |
| A20 | **Nested entries** (a batch inside another trashed batch: a task deleted before its list) are listed; their Restore is unavailable with the meta "In “Work”, which is in the trash"; an entry whose container is missing from the store (being purged) is hidden | Honest and findable; the server refuses the restore anyway (`CodeDeleted`, F4) | To get the inner task back the user restores the list first |
| A21 | **Restore:** one `RESTORE` of the root (`trash.restore`); the engine shows the whole batch at once (ADR 0016); undoable (its undo is a DELETE with a fresh batch: the 30-day clock restarts); an open restored task under a done parent reopens the parent chain in the same step (the M2c rule of `task.create` / moves); notice "List restored" / "Task restored" / "Tag restored" with "Undo" | An ordinary data step like every other | None noted |
| A22 | **Delete forever:** one batch `PURGE` (`trash.purge` → confirm → internal `trash.purgeNow`, `undo: false`); it removes the nested older batches too; the confirm says so when there are any | ADR 0016 | None noted |
| A23 | **Empty trash:** one batch `PURGE` per entry that is not nested (the nested ones go with their container), in one step, `undo: false`, after a confirm naming the number of entries | One action, one confirm | Hundreds of entries = hundreds of mutations in one push series (fine: 100 a push) |
| A24 | **Undo after a purge:** a step whose rows were purged is rejected `NOT_FOUND`; the runner drops it and shows the existing notice "That item no longer exists." — no new code | ADR 0016 point 3 | One confusing notice in a rare sequence |
| A25 | **Trash keys (local UI):** `↑` / `↓` move focus to the same button of the previous / next entry; `Backspace` / `Delete` on an entry run Delete forever (its confirm); `Enter` / `Space` stay the focused button's; no `j` / `k` | Like the search results' keys (M4b A19); `Delete` must not reach the window's `task.delete` | None noted |
| A26 | **The purge job:** `worker trash-purge` purges every batch deleted more than 30 days ago through the engine's batch purge, per workspace one transaction, oldest first, a fresh `client_mut_id` per batch, no publish (clients catch up at their next delta or reconnect); locally run by hand; `deploy/` gains its own daily timer (04:00 + 15 min random) | ADR 0016 point 4; prune stays retention only (F6) | An open tab shows a purged entry until its next delta |
| A27 | **Batch purge on the server:** the pure order and checks in a new `planner/trash` package (leaf first: tasks deepest first, then lists deepest first, then tags; the root the only root of its batch; a live row nested under the set → `HAS_CHILDREN`); the loading in `sync/entity`; the engine writes link purges before each task or tag | Pure rules in `planner` (foundation §4.1); one routine for the op and the worker | One more server package in the layering table |
| A28 | **One re-bootstrap after the upgrade:** the engine's snapshot-shape marker (meta `kinds:<ws>`) becomes `list,tag,task,task_tag,user_settings+trash` | The existing "different kind set → re-bootstrap" rule, no new mechanism | Each device re-bootstraps once and re-pulls its archive |
| A29 | **Shell:** Task 1 moves the settings screen (`features/account` minus `AccountMenu`) and the signed-out auth screens (`features/auth`) into lazy chunks (`settings`, `auth`), preloaded at idle on their side of the sign-in; target ≤ 149.0 KB gz after M5a; a task whose build crosses 149.5 KB stops and reports (§12) | F9; the binding budget; M5b–M5d need room | A cold settings open or signed-out start waits for one small chunk |
| A30 | **The trash chunk** (`assets/trash-[hash].js`, ≤ 6 KB gz) is preloaded at idle; while loading the panel shows "Loading…", a failed load "Trash could not load." and the next open retries | The palette's pattern | None |
| A31 | **The trash list is not windowed** | Bounded by 30 days of deletes; measured with 200 entries (§11.2) | Thousands of deletes a month would need windowing |
| A32 | **Backlog drafts' placeholders:** "Add a backlog task to <list>" / "… with <High\|Medium\|Low> priority" / "… without priority" / "… tagged #<tag>" / "… without tags"; the add row is named "Add backlog task to <group>" | The user sees where the task lands | None |
| A33 | **Opening the backlog rebuilds the rows** like a grouping switch: model first build ≤ 25 ms p95, `g b` → painted ≤ 50 ms p95 with 10 000 tasks (2 000 in the backlog) | Every list's section is re-derived once for the new filter | One visible frame on open with a very large account |
| A34 | **No backlog badge in the editor**; its ⋯ menu shows "Move to backlog" / "Move out of backlog" | Shell bytes; the toggle's title tells the state | A task opened from search does not say it is in the backlog (its result row does) |
| A35 | **Trash times use the client clock**, computed when the panel renders (no timer) | Days, not seconds | A panel left open over midnight shows yesterday's days until something changes |
| A36 | **Restore conflicts** (a container trashed on another device meanwhile, the depth limit): the server rejects, the engine rolls back, the usual notice shows | The client checks the container (A20), not the depth | A rare generic notice |
| A37 | **The backlog is not a lazy chunk** (the brainstorm's "both panels load as lazy chunks" [owner ok] predates approach 3 [owner]): its rows are the sidebar's with another filter, so its code is a few branches of `model/sidebar` and `Sidebar.svelte`; the shell does not grow **net** because Task 1 reclaims more than M5a spends (§12) | Splitting a mode of one component into a chunk would duplicate the sidebar's wiring | ≈ 1 KB of backlog code in the shell |

## 4. The model

### 4.1 Backlog rows (`model/sidebar`, A9–A12)

`SidebarRowsOptions` gains `mode: "lists" | "backlog"` (default `"lists"`; `createSidebarRows` reads it from
`input` like `groupBy`, so a mode switch re-derives each list's section once, A33).

- `listFacts(e, listId, mode)`: `"lists"` unchanged (F1). `"backlog"`: over the list's live tasks, a task is
  **in view** when it is `backlog`, or `todo` with its parent in view (A9's tolerated state); a fact is emitted
  for every in-view task with `status: TODO` (the facts' "open") and `parent` = its parent id when the parent
  is in view, else `null` (a root); done tasks are emitted with `parent` = their parent when it is in view,
  else `null`, so a backlog task completed in this tab can linger in place. One pass over the list's index
  plus a memo for "in view" (a subtask's list is its parent's, M2c, so the walk stays inside the list's index).
- `listSection`, `priorityBuckets`, `tagBuckets` are unchanged: they work on facts.
- `assembleRows` with `mode: "backlog"` (A11): a group is emitted only when it has rows or holds the open task
  draft (List mode: a list is visited when it, a descendant list, or the draft's list has backlog rows; its
  ancestors are emitted as rows to keep the tree; the Inbox likewise); no "Completed" toggle; no list draft
  and no "New list" row; the add row of each emitted group as today.
- `Row` is unchanged; the add row and the draft carry the group as today (the sidebar knows the mode).

### 4.2 Backlog mutations (`model/backlog.ts`, new; A9, A14, A15)

```ts
/** The UPDATEs that put `t` and its live not-done, not-backlog descendants into the backlog, schedules cleared; [] for a done or trashed task. */
export function toBacklog(e: Pick<SyncEngine, "childrenOf">, t: Task): Mutation[];
/** The UPDATEs that turn `t` (when backlog) and its backlog descendants `todo`; `t` itself omitted with `includeSelf: false` (a date already changes its status). */
export function fromBacklog(e: Pick<SyncEngine, "childrenOf">, t: Task, o?: { includeSelf?: boolean }): Mutation[];
/** A9: the status an open task gets under `parent` (backlog under a backlog parent, else todo). */
export function openStatusUnder(parent: Task | undefined): TaskStatus.TODO | TaskStatus.BACKLOG;
```

- Each UPDATE is built with `updateTask`: `status` alone, or `status` plus `SCHEDULE_PATHS` (the schedule
  fields cleared, `schedule_kind = none`) for a scheduled task. Parents before children; trashed rows and their
  subtrees skipped; a `seen` set against cycles.
- `model/task` `createTask` gains `status?: TaskStatus.BACKLOG` (default `todo`).
- `model/subtasks`: `openChildren(e, id)` answers not-done children when the parent is backlog (A9/A10), else
  `todo` children as today (`SubtaskList` then shows a backlog task's subtasks); `reopenChain` /
  `reopenAncestors` reopen a task under a backlog parent as backlog (`openStatusUnder`).

### 4.3 Trash roots (`model/trash.ts`, new; A19–A23)

Only what the commands need (the shell); titles, counts and day labels live in `features/trash` (the lazy chunk).

```ts
export type TrashKind = "list" | "task" | "tag";
/** A batch's root: what `trash.restore` / `trash.purge` act on. */
export interface TrashRoot { kind: TrashKind; id: string; batch: string }
export interface BatchInfo {
  /** The single root; undefined when the batch has none or several (a corrupt or partial batch). */
  root: TrashRoot | undefined;
  /** The root's container: live (restorable), trashed (nested, A20), missing (being purged: hidden). */
  container: "live" | "trashed" | "missing";
  /** The trashed container's id when `container === "trashed"`. */
  containerId?: string;
  /** `deleted_at` of the root, ms. */
  deletedAt: number;
  rows: { lists: List[]; tasks: Task[]; tags: Tag[] };
}
type TrashTree = Pick<SyncEngine, "lists" | "tasks" | "tags" | "trashBatches" | "inBatch">;
export function batchInfo(e: TrashTree, batch: string): BatchInfo;
/** The roots of every batch whose container is live, newest first (Empty trash, A23). */
export function topRoots(e: TrashTree): TrashRoot[];
/** Whether some batch's container is a row of `batch` (the purge confirm's "and what was deleted from it before", A22). */
export function hasNested(e: TrashTree, batch: string): boolean;
/** The batch RESTORE of a root, plus the reopening of a done parent chain for an open task (A21); null when not restorable. */
export function restoreStep(e: TrashTree & Pick<SyncEngine, "childrenOf">, r: TrashRoot): Mutation[] | null;
/** The batch PURGE of a root (ADR 0016). */
export function purgeBatch(r: TrashRoot): Mutation;
```

### 4.4 The panel (`app`, A1–A8)

`commands/types.ts`: `export type SidePanel = "lists" | "backlog" | "trash"`; `UiPorts` gains `panel():
SidePanel` and `showPanel(p: SidePanel): void`; `FocusTarget` gains `{ kind: "panel" }` (the shown panel's
header control, A4).

| Event | Panel |
|---|---|
| start, engine change, the route leaving home | `lists` |
| `nav.backlog` / `nav.trash` | toggles that panel (A2) |
| the panel's × / `Esc` not taken elsewhere | its command closes it (A3) |
| focus port `listRow`, `listName`, `tagName`, `newList` | `lists` first (A8) |
| focus port `newTask`, `search` while `trash` | `lists` first (A8) |
| narrow pane switch | unchanged (the panel lives in the lists pane) |

A panel change clears a selection whose surface is `sidebar` (A6) and the sidebar's search query (its exported
`leaveSearch()`, A7). `Shell` renders the
sidebar with `mode = panel === "backlog" ? "backlog" : "lists"` and `hidden` when narrow on the calendar pane
or when the trash shows; the trash component (lazy) in the same slot while `panel === "trash"`.

## 5. Commands and keys

### 5.1 Command table

| Id | Title | Keys | Arguments / result |
|---|---|---|---|
| `nav.backlog` | Go to backlog / Close backlog | `g b` | void; effect (A2): home when off it, the lists pane when narrow, `showPanel` toggle, `focus({kind: "panel"})`; available when the Inbox exists |
| `nav.trash` | Go to trash / Close trash | `g t` | void; same over `trash` |
| `task.toggleBacklog` | Move to backlog / Move out of backlog | **`b`** → `{id: subject}` (binding title "Move to or out of backlog") | `{id}`; data: `toBacklog` or `fromBacklog` (A14), one step; notice with "Undo"; variants `forSubject`; unavailable for a done task, an "out" of a subtask under a backlog parent |
| `task.create` | Create task | — | gains `backlog?: true` (A16); the status is `backlog` when `backlog` is set or the parent is backlog; unavailable with `backlog` and a `schedule` |
| `task.setSchedule`, `task.schedulePreset` | unchanged | — | a backlog task given a date: plus `fromBacklog(e, t, {includeSelf: false})` in the same step (A15) |
| `task.indent`, `task.outdent` | unchanged | — | unavailable for a backlog task (A13) |
| `trash.restore` | Restore | — | `TrashRoot`; data: `restoreStep` (A21); unavailable unless the batch's root is that row, trashed with that batch, and its container is live; notice "<Kind> restored" with "Undo"; no variants |
| `trash.purge` | Delete forever | — | `TrashRoot`; `danger`; effect: `ui.confirm({title: "Delete “<name>” forever?", body: "<It holds …>. <Items deleted from it before go too.> This cannot be undone.", confirmLabel: "Delete forever", danger: true})`, then `ctx.run("trash.purgeNow", root)`; cancelled → `{ok: false, error: "cancelled"}` |
| `trash.purgeNow` | Delete forever | — | **internal**; `TrashRoot`; data `[purgeBatch(root)]`, **`undo: false`** (ADR 0016) |
| `trash.empty` | Empty trash | — | void; `danger`; available while `topRoots` is not empty; effect: confirm ("Empty the trash?", "<N> items are deleted forever. This cannot be undone.", "Empty trash"), then `ctx.run("trash.emptyNow")` |
| `trash.emptyNow` | Empty trash | — | **internal**; void; data: one `purgeBatch` per `topRoots` root, **`undo: false`** |

- `TrashRoot` is `model/trash`'s; `CommandArgs` gains the six new ids and the `task.create` field.
- Registration order: `nav.backlog`, `nav.trash` after `nav.calendar`; `task.toggleBacklog` after
  `task.pickList`; the `trash.*` commands after the `list.*` ones.
- The cheat sheet groups `nav.*` under Navigation and `task.*` under Tasks; `trash.*` (no keys) are not in it.

### 5.2 Menus

- `widgets/TaskRow` `taskMenuEntries` gains `{ id: "task.toggleBacklog", args: { id } }` after `task.pickList`
  (the row's ⋯ and the editor's ⋯ both use it).
- The panel header's ⋯ "More" lists `nav.backlog`, `nav.trash` (A5).
- The palette offers `nav.backlog`, `nav.trash`, `trash.empty` (void) and `task.toggleBacklog` for the subject
  (variants); `trash.restore` / `trash.purge` only from the trash panel (they name a batch).

### 5.3 The keymap

`b` is free [finding]; `g b`, `g t` extend the `g` sequences. No other key changes. The trash panel's keys are
local UI (A25).

## 6. Backlog UI (`features/sidebar`)

### 6.1 The mode

`Sidebar` gains the prop `mode: "lists" | "backlog"` (from `app`), passed into `createSidebarRows`' input
(§4.1). Everything else of the sidebar — windowing, focus survival, the selection (`data-surface="sidebar"`,
`j` / `k`, the tint), tree keys, the linger, the add rows and drafts, the editor anchor, the search — works
unchanged on the backlog rows.

- **Header:** `<h2>` "Lists" / "Backlog", the "Group by" switch, the ⋯ "More" button (A5) and, in backlog
  mode, an `IconButton` × titled by `nav.backlog` ("Close backlog"). The `aside`'s `aria-label` follows the
  title. Export `focusHeader()` (the × in backlog mode, else ⋯; the `panel` focus kind, A4).
- **Empty state** (A11): no row, not searching, mode backlog → `<p role="status">` "The backlog is empty" and
  the muted hint "Press B on a task to move it here." (`formatShortcut("b")`).
- **Add rows and drafts** pass `backlog: true` to `task.create` in backlog mode (`TaskDraft` gains the prop
  `backlog`); names and placeholders per A32.
- **Drag:** the drag source is unchanged (the calendar zone accepts a live task, so a drop on a day runs
  `task.setSchedule`, which takes it out, A15); `resolve` answers `none` for every target inside the panel in
  backlog mode (A13); list rows are not drag sources there.
- `leaveSearch()` is exported (`app` calls it on every panel change, A7); after a panel change `app` moves focus
  to the new panel's header (A4), so focus survival has nothing to rescue.
- `openTaskDraft(group?)` in backlog mode opens the draft in the target group, which becomes visible through
  the draft (A11); a group with no backlog rows still gets its draft.

### 6.2 Search results and the palette (A17)

- `features/sidebar/results.ts` `resultMeta` (and the result row) puts "Backlog" (`--muted-foreground`, a small
  caps label) before the snippet or the "List · date · in Parent" meta when the hit's task is backlog.
- `features/palette` task rows show the same label in their meta.
- Both are in lazy chunks (`sidebar-search`, `palette`).

### 6.3 Widgets

- `SubtaskList` uses `openChildren` (§4.2): a backlog task's editor lists its backlog subtasks as open, and its
  "Add subtask" creates them in the backlog (`task.create` under a backlog parent, A16).
- `taskMenuEntries` (§5.2).

## 7. Trash UI (`features/trash`, lazy chunk)

### 7.1 Files and API

- `features/trash/Trash.svelte`: props `{ engine, commands, hidden?: boolean }`; export `focusHeader()`.
- `features/trash/entries.ts` (pure): `trashEntries(e, nowMs): TrashEntry[]` over `model/trash` `batchInfo` for
  every `engine.trashBatches()` id; skips `container === "missing"` and root-less batches.
  ```ts
  export interface TrashEntry {
    root: TrashRoot;
    /** `List “Work”, 2 lists and 12 tasks` (A19). */
    title: string;
    /** "Deleted 3 days ago · 27 days left" (A19, A35). */
    meta: string;
    /** The trashed container's display name when nested (A20): Restore is unavailable. */
    blockedBy?: string;
    deletedAt: number;
  }
  export function daysLeft(deletedAtMs: number, nowMs: number): number; // max(0, ceil((deletedAt + 30 d − now) / 1 d))
  ```
- `features/trash/index.ts` exports `Trash` (the chunk's facade); `features/trash/AGENTS.md` (§13).

### 7.2 Layout

The sidebar's slot (320 px; full width under 768 px), `aside aria-label="Trash"`:

- **Header:** `<h2>` "Trash", the ⋯ "More" button (A5), × (titled by `nav.trash`: "Close trash"); below it
  "Empty trash" (a quiet danger button, `trash.empty`, disabled while unavailable) and the note "Items are
  deleted forever after 30 days."
- **Entries:** `role="list"`; each `role="listitem"`: a Feather icon (`list` / `check-square` / `tag`), the
  title (one line, ellipsis), the meta (muted; the nested note of A20 in place of "N days left"), and two
  buttons: "Restore" (`trash.restore`, disabled while unavailable, `aria-label="Restore <title>"`) and
  "Delete forever" (`trash.purge`, `aria-label="Delete <title> forever"`).
- **Empty:** `<p role="status">` "Trash is empty".
- **Keys** (A25) on the list; focus survival like the search results: when the focused entry leaves (restored,
  purged), focus goes to the same button of the next entry, else the previous, else "Empty trash", else ×.

### 7.3 Lifetime

`app` loads the chunk (`app/trash-chunk.ts`, the `createChunkLoader` pattern; preloaded at idle) and renders
`Trash` while `panel === "trash"` (A30). Entries are a `$derived` of `trashEntries(engine, now)` (`now` read at
derive time, A35): a pending RESTORE or PURGE removes the rows from the batch index at once (ADR 0016), so the
entry leaves in the same frame.

## 8. Server

### 8.1 Bootstrap (ADR 0016 point 1)

- Queries (`platform/db/queries`): `ListsForBootstrap` (every list of the workspace, live and trashed),
  `TagsForBootstrap` (every tag), `TasksForBootstrap` gains the trashed tasks in its base case — `(deleted_at IS
  NOT NULL) OR (deleted_at IS NULL AND (status <> 'done' OR completed_at >= @done_since))` — and keeps adding
  every live ancestor; the links of every snapshot task (unchanged query). The `trash_batch_idx` partial indexes
  serve the trashed rows (no migration).
- `Engine.Bootstrap`'s doc and `server/internal/sync/AGENTS.md` say "live and trashed".

### 8.2 Batch purge (ADR 0016 point 2, A27)

- **`planner/trash`** (new, pure):
  ```go
  type Kind uint8 // KindList, KindTask, KindTag
  type Node struct {
      Kind    Kind
      ID      uuid.UUID
      Parent  *uuid.UUID // a list's parent list, a task's parent task
      ListID  *uuid.UUID // a task's list
      Batch   *uuid.UUID // nil when live
  }
  // PurgeOrder returns the rows to hard-delete, leaf first (tasks deepest first, then lists deepest
  // first, then tags), given the candidate rows: the batch's rows and every row nested under its lists
  // and tasks. Rejects: no row of `batch` (NotFound), `root` not the only root of `batch` or not of
  // `kind` (Invalid), a live row among the nested ones (HasChildren).
  func PurgeOrder(kind Kind, root, batch uuid.UUID, nodes []Node) ([]Node, *planner.Error)
  ```
- **`sync/entity/trash.go`:** `PurgeSet(ctx, tx, ws, kind pb.EntityKind, id, batch uuid.UUID) ([]Row,
  *planner.Error, error)` — loads the batch (`loadBatch`), the nested lists (`ListDescendants` of the batch's
  lists), the tasks of every list in the set (`TasksInLists`) and the descendants of the batch's tasks
  (`TaskDescendants`), runs `PurgeOrder`, and returns the rows in write order with each task's and tag's
  links (`TaskTagsByTasks`, `TaskTagsByTag`; each link once) just before it; rows of another workspace are a
  corrupt-data error (as the restore's).
- **`sync/engine/apply.go`:** in `execute`, `op == PURGE && batch != nil` → `entity.PurgeSet`; each row is
  emitted with `planner.OpPurge` (a `PURGE` change, the mutation's `client_mut_id`), so the client sees one
  change per row; a `list` / `task` / `tag` entity only (else `INVALID`). A PURGE without a batch is unchanged.
- **Proto:** a comment on `Mutation.trash_batch_id` — "DELETE and RESTORE: the batch; PURGE: when set, purge
  the whole batch rooted at `id` (ADR 0016)". No field change (invariant 9); `buf breaking` passes.

### 8.3 The purge job (A26)

- `sync/engine/trash.go`: `func (e *Engine) PurgeExpiredTrash(ctx context.Context, cutoff time.Time)
  (PurgeStats, error)` with `type PurgeStats struct{ Workspaces, Batches, Rows int }`: `ExpiredTrashBatches`
  (workspace, batch, `min(deleted_at)` over lists, tasks and tags with `deleted_at < cutoff`, ordered by
  workspace then age); per workspace one transaction: `LockWorkspace`, then for each batch still present its
  single root (from `loadBatch`) and `PurgeSet`, emitting changes as `execute` does with a fresh UUIDv7
  `client_mut_id` per batch, `SetWorkspaceSyncID`, the `OnApply` hooks, commit, `e.pub.Publish` (the worker's
  `noopPub`). A batch already gone (purged with its container earlier in the run) is skipped; a batch whose root
  is ambiguous is logged and skipped.
- `cmd/worker`: `trash-purge` (no flags; cutoff = now − 30 days) prints `purged workspaces=… batches=… rows=…`;
  usage line.
- `deploy/todopia-trash-purge.service` / `.timer` (daily 04:00, `RandomizedDelaySec=15m`,
  `Persistent=true`, as prune), installed and enabled by `bootstrap.sh`; `deploy/AGENTS.md`. Foundation §11's
  "trash-purge also prunes" is amended: prune stays its own job (F6).
- Locally the job runs by hand: `cd server && go run ./cmd/worker trash-purge` (`server/AGENTS.md`).

### 8.4 Server tests

- `planner/trash` unit: orders (a list with sublists and subtasks, a task batch with subtasks, a tag), nested
  older batches included, the single-root and kind checks, a live nested row → `HasChildren`, an empty batch.
- `sync/entity` / `sync/engine` integration: the bootstrap holds trashed lists, tasks, tags, their links and the
  live ancestor of a trashed subtask; a batch PURGE of a list with sublists, tasks, subtasks, links and an older
  nested task batch emits one PURGE change per row, links before their task, and leaves no row; a PURGE with a
  batch of a non-root row → `INVALID`; of an empty batch → `NOT_FOUND`; the per-row PURGE unchanged;
  `PurgeExpiredTrash` with an engine clock 31 days ahead purges the old batch and keeps a fresh one, skips a batch
  already purged with its container, bumps `last_sync_id`, and a client `Pull` sees the changes.
- Convergence (`server/internal/sync`): batch RESTORE and batch PURGE join the random operation mix.
- Worker: `trash-purge` usage and output (`main_test.go`, `main_integration_test.go`).
- Bench (integration, printed): a batch purge of a list with 1 000 tasks and 1 000 links, p50 recorded (no
  binding target; a mutation apply budget of 5 ms p50 is for ordinary mutations).

## 9. Client sync (`lib/sync`, ADR 0016)

- **Snapshot shape** (A28): `KNOWN_KINDS` + `"+trash"` is what meta `kinds:<ws>` stores and compares.
- **Batch overlay:** a pending mutation with op `RESTORE` or `PURGE` and a non-empty `trashBatchId` (a "batch
  op") overlays every confirmed row of the trashable kinds whose `trashBatchId` equals it, in the order it has
  among that row's other pending mutations; `#overlay(id)` and `#overlays()` include it; enqueueing, acking,
  rejecting or dropping a batch op recomputes the batch's confirmed rows (a scan of the three trashable stores'
  `confirmed` at those moments, not on every recompute). `rebase` is unchanged (a RESTORE checks the batch; a
  PURGE removes the row).
- **Batch index (visible):** the list, task and tag stores index trashed rows by `trashBatchId`; the engine
  exposes
  ```ts
  /** Reactive: the trash batch ids of every trashed list, task and tag the store holds (visible state). */
  trashBatches(): readonly string[];
  /** Reactive index read: the visible trashed rows of one batch. */
  inBatch(batch: string): { lists: readonly List[]; tasks: readonly Task[]; tags: readonly Tag[] };
  ```
- `mutate` accepts a PURGE with a batch id (it does already; the doc says what it means).
- **Audit:** every store reader keeps filtering `deletedAt` (F3); the snapshot now brings trashed rows on a fresh
  device too, so the sidebar, the calendar, the search index, the pickers and `view.prune` are checked against a
  bootstrap that holds them (§11.1).

## 10. ADR 0016 and foundation amendments

[ADR 0016](../adr/0016-trash-in-the-store-and-batch-purge.md) records: the store holds the trash (the bootstrap
sends trashed rows; no `kind=trash` pull; a one-time re-bootstrap), batch RESTORE / PURGE (the server purges a
batch and what is nested in it, leaf first; the client overlays a pending batch op on the whole batch), Delete
forever and Empty trash as no undo step, and the worker's purge through the same routine. Foundation notes:
§5.2 (trash), §6.2 (bootstrap), §6.3 (PURGE with a batch), §6.7 (no undo for a purge), §8.3 (`g b`, `g t`, `b`
built in M5a), §11 (the timer); ADR 0014's status line. Root `AGENTS.md` invariants 4 and 11 change with the
docs task (as built).

## 11. Testing and budgets

### 11.1 Tests

- **Unit (Vitest, Node):**
  - `model/sidebar`: backlog facts and rows in List, Priority and Tag modes — roots, a subtask moved alone as a
    root, a backlog task's subtasks under it, a `todo` child of a backlog parent shown under it, a done one
    hidden unless lingering, groups without backlog rows hidden, the draft's group shown, ancestors of a list
    with backlog rows shown, no "Completed" / "New list"; the lists mode unchanged (existing tests);
  - `model/backlog`: `toBacklog` (schedules cleared only where set, done and already-backlog descendants
    untouched, trashed subtree skipped), `fromBacklog` (with and without self), `openStatusUnder`;
    `model/subtasks` reopen under a backlog parent; `createTask {status}`;
  - `model/trash`: `batchInfo` (roots of each kind, a subtask root's container is its parent, nested →
    `trashed` with its id, missing container, two roots → undefined), `topRoots` order, `hasNested`,
    `restoreStep` (the reopened done parent chain), `purgeBatch`;
  - `features/trash/entries.ts`: titles and counts (A19), day labels and `daysLeft` at 0, 1, 29, 30, 31 days,
    the nested note, the missing container skipped, order;
  - commands (`defs.test.ts`, real registry over the fake engine): `nav.backlog` / `nav.trash` (route, pane,
    toggle, titles, focus kind), `task.toggleBacklog` (into, out, unavailable cases of A14, the subtree, one
    undo step restores statuses and schedules, the notice, `b` through `handleKey` on the subject),
    `task.create {backlog}` and under a backlog parent, `task.setSchedule` / `schedulePreset` of a backlog
    parent (descendants out, one step; a coalesced second change), `task.indent` / `outdent` of a backlog task
    unavailable, `trash.restore` (available cases, the step, the notice, undo), `trash.purge` (confirm →
    `purgeNow`; cancel), `trash.purgeNow` / `trash.emptyNow` (`undo: false`: no undo entry, redo kept),
    `trash.empty` availability; the palette guard (`VOID`, argful commands without variants refuse no args);
  - `lib/sync`: the snapshot shape re-bootstrap; a batch RESTORE restores every confirmed row of the batch in one
    change batch and a reject rolls them back; a batch PURGE hides them until the server's PURGE changes arrive;
    the overlay after a reload (outbox restored); `trashBatches` / `inBatch` reactivity (a delete, a restore, a
    purge); rows of another batch untouched;
  - `app`: the panel state's resets (route, engine) and the selection / query clears (a small `panel.svelte.ts`
    like `selection.svelte.ts`), the chunk loaders (`settings`, `auth`, `trash`).
- **Browser (Vitest browser mode, Chromium and WebKit):** `Sidebar` in backlog mode (header, empty state, add
  rows named per A32, a draft creating through `task.create {backlog: true}`, no drop indicator inside the panel,
  `focusHeader`); `Trash` (entries, disabled Restore of a nested entry, keys of A25, focus survival after a
  restore, empty state, loading and failure states through `app`); `SubtaskList` under a backlog parent; the
  "Backlog" mark in `SearchResults` and the palette.
- **e2e (Playwright `auth`; `auth-webkit` for `backlog.spec.ts`):**
  - `backlog.spec.ts`: `b` on a scheduled task with subtasks hides it from the lists and the calendar, `g b`
    shows it with its subtasks, one `⌘Z` brings everything back with the date; "+ Add task" in the backlog creates
    a backlog task that never shows in the lists; `c` in the backlog; Priority and Tag grouping in the backlog;
    `j` / `x` / `Enter` in the backlog; dragging a backlog task onto a day schedules it, takes its subtasks out and
    shows it in the lists (the M3a P13 carried e2e); `⌘F` finds a backlog task marked "Backlog"; `Esc` and ×
    close the backlog; the ⋯ menu opens it; a narrow screen;
  - `trash.spec.ts`: deleting a list with tasks and a task inside it earlier gives two entries, the nested one's
    Restore disabled; Restore of the list brings its tasks back at once (also offline: the restore shows before
    the server answers), `⌘Z` sends it back; Delete forever asks, removes the entry and a second context sees it
    gone; Empty trash; `g t` and the ⋯ menu; a fresh profile (bootstrap) sees the same trash; the days-left text;
    `Delete` on an entry asks for Delete forever.
- **Existing tests updated:** the convergence tests (batch ops), the sync e2e (`web/test/sync-e2e`: a batch
  restore and purge against the real server), every `UiPorts` fake (`panel`, `showPanel`), the settings and auth
  e2e (they now wait for a lazy chunk; no change expected beyond timing).

### 11.2 Budgets (foundation §12.1; client budgets on the production runtime, ADR 0009)

| Budget | Target | Where |
|---|---|---|
| `b` on the selected row, 10 000 tasks → next paint | ≤ 16 ms p95 | `backlog-budget.spec.ts` (Chromium, production build; the `x` method of `selection-budget.spec.ts`) |
| `g b` → backlog painted, 10 000 tasks (2 000 backlog) | ≤ 50 ms p95 (A33) | same |
| Backlog rows: cold `sidebarRows` and first reactive build, 10 000 tasks (2 000 backlog) | ≤ 25 ms p95 | `model/sidebar.budget.test.ts` (backlog cases) |
| Backlog rows: one change (a `b`, a completion) | ≤ 4 ms p95 | same |
| `g t` → trash painted, 200 entries (chunk preloaded) | ≤ 16 ms p95 | `trash-budget.spec.ts` |
| Restore of a 100-task list batch → the list and its tasks painted in the sidebar | ≤ 16 ms p95 | same |
| Engine: a batch op over a 1 000-row batch, mutate → recompute done | ≤ 10 ms p95 | `engine.budget.test.ts` |
| `trashEntries` over 200 batches | ≤ 1 ms p95 | Vitest budget project |
| Warm start | unchanged (≤ 500 ms; the trash is part of the store now) | existing |
| App shell | ≤ 150 KB gz; **M5a target ≤ 149.0** (148.996 before) | size-limit, §12 |
| `trash` chunk | ≤ 6 KB gz (new) | size-limit |
| `settings` chunk, `auth` chunk | ≤ 6 KB gz each (new) | size-limit |
| Palette, sidebar search, editor, worker chunks | unchanged limits | size-limit |

## 12. Shell budget

- **Before:** 148,996 B gz (F9). **Budget:** 150 KB. **M5a target:** ≤ 149.0 KB after M5a; any task whose
  build crosses **149.5 KB** stops and reports (A29).
- **What leaves the shell first (Task 1):** the settings screen with its sections (≈ 2.0 KB) and the signed-out
  auth screens (≈ 1.3–1.5 KB): **≈ −3.3 to −3.5 KB**, so every later task reads its size against ≈ 145.5 KB.
- **Estimate of what M5a adds to the shell** (gz, by the M4c per-task deltas of similar code): the engine's
  batch overlay and index ≈ 0.45; `model` (backlog facts and assembly, `model/backlog`, `model/trash`) ≈ 0.6;
  commands (two nav, the toggle, the trash commands, the `create` / schedule / indent changes) ≈ 1.0; sidebar
  backlog mode (header, ⋯, ×, empty state, flags) ≈ 0.5; `app` (panel state, the trash chunk's host, ports,
  `Esc`) ≈ 0.5; widgets ≈ 0.1. **Gross ≈ 3.2 KB.**
- **Net ≈ −0.3 to +0.1 KB → ≈ 148.7–149.1 KB.** What is lazy: the Trash view and its entry formatting
  (`trash`), the "Backlog" search marks (`sidebar-search`, `palette`), the settings screen (`settings`), the
  auth screens (`auth`).
- **Levers if it does not fit** (in this order): the sidebar tree keys behind the first arrow key (≈ 0.3–0.5 KB;
  `nextTaskRow` stays for `j` / `k`); the trash commands' confirm texts built in the trash chunk and passed as
  arguments (≈ 0.15); the editor's `SchedulePanel` behind its date chip (a larger refactor, M5b).

## 13. Layering and files

- **Web:** a new feature directory `src/lib/features/trash/` — no `scripts/layers.mjs` change (features match
  `features/[^/]+/`); its `AGENTS.md` (what / layer 6 / may import core, sync, model, commands, widgets, ui /
  must not import app or another feature / invariants: every action a command, the entries a pure function of
  the store, no network); `features/AGENTS.md` lists `trash` (and drops the never-built `backlog` directory: the
  backlog is a sidebar mode). New files: `model/backlog.ts`, `model/trash.ts` (+ tests),
  `features/trash/{Trash.svelte, entries.ts, index.ts, AGENTS.md}` (+ tests), `app/trash-chunk.ts`,
  `app/settings-chunk.ts`, `app/auth-chunk.ts`, `app/panel.svelte.ts` (+ tests),
  `features/account/settings-screen.ts` (the lazy facade; `index.ts` keeps `AccountMenu` only).
- **Build:** `vite.config.ts` names the chunks of `features/trash/index.ts` (`trash`), `features/account/settings-screen.ts`
  (`settings`) and `features/auth/index.ts` (`auth`); `.size-limit.json` gains the three; `scripts/check-entry.mjs`
  fails when `features/trash/`, the settings screen's modules or `features/auth/` are in the entry chunks.
- **Server:** a new package `internal/planner/trash` → `layering.Blocks["planner"]` and the generated depguard
  region; `sync/entity/trash.go`, `sync/engine/trash.go`; queries in `platform/db/queries/{list,tag,task}.sql`.
- Every touched `AGENTS.md` in the same commit as its change: `lib/sync`, `lib/model`, `lib/commands`,
  `lib/widgets`, `features/sidebar`, `features/palette`, `features/trash` (new), `features/account`,
  `features/auth`, `app`, `server/internal/{planner,sync}`, `server/internal/platform/db`, `server/AGENTS.md`
  (the worker), `deploy/AGENTS.md`.

## 14. Carried items and where they land

| Item | Where |
|---|---|
| `g b` / `g t` (foundation §8.3, M4a §10) | here (§5.1) |
| e2e "a backlog task given a date shows in the sidebar" (M3a P13, M4c non-goal) | here (`backlog.spec.ts`) |
| `kind=trash` on `/sync/archive` (ADR 0014, M4b §4.6) | withdrawn by ADR 0016 (A18) |
| The empty list after undoing a list delete once its cascade delta arrived (F5) | fixed by the batch overlay (§9) |
| The shell headroom (HANDOFF M4c: 1.0 KB) | here (§12, A29) |
| Reordering and nesting inside the backlog; backlog Move up / down, Indent / Outdent | later (A13) |
| Expanding a trash entry, restoring part of a batch, a nested entry with its container | later (A19, A20) |
| A backlog badge in the editor | later (A34) |
| M4c brainstorm candidates (`#tag` quick add, resize by keys, list reorder by keys, multi-selection, a roving tree) | not M5a: they stay in HANDOFF for a later brainstorm |
| The lazy tree keys (HANDOFF's next lever) | reserve lever (§12) |

## 15. Definition of done

- Everything in §4–§9 is implemented; the tests and budgets of §11 are green; `make check` is green.
- The shell is ≤ 149.0 KB gz (hard stop 149.5); the `trash`, `settings` and `auth` chunks are within their
  limits and `check-entry` keeps them out of the entry chunks.
- ADR 0016 is accepted by the owner or stays "proposed"; foundation §5.2, §6.2, §6.3, §6.7, §8.3, §11 and ADR
  0014 point to it; root `AGENTS.md` invariants 4 and 11 and its status line are updated.
- Every touched `AGENTS.md`, this spec's status, the plan's as-built section and `docs/HANDOFF.md` are updated.
- The owner has tried `b`, `g b`, the backlog's grouping, add rows and drag onto the calendar, `⌘F` with a
  backlog task, `g t`, Restore (also offline), Delete forever and Empty trash in Chrome and Safari (may be
  deferred to the owner's morning check, as M4b's and M4c's were).

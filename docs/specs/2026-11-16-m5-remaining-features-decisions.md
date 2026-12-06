# M5 Remaining features — brainstorm decisions (input to the M5a–M5d specs)

Status: brainstorm record, 2026-11-16. **Not a spec.** It records what the owner decided in the
brainstorm, so the agents writing the M5 specs do not redo it. Foundation: §2.3, §5, §8.3, §10.3,
§10.4, §12.1, §13.

Legend: **[owner]** = decided by the owner; **[owner ok]** = the agent's proposal, played back to
the owner and approved ("все ок"); **[finding]** = a fact checked in the code on `main` (`a2108b0`).

After the M5a approach was chosen the owner said: from here on decide yourself, do not ask
**[owner]**. Every later open question is decided by the agent and marked **[agent]** in the spec
with the reason and the cost if wrong.

## 1. Scope split [owner]

| Step | Contents | Order |
|---|---|---|
| **M5a** Backlog & trash | Backlog view, move to / out of the backlog, Trash view, restore, delete forever, empty trash, the 30-day purge | first: smallest, mostly client |
| **M5b** Repeat | `rrule`, repeat modes, occurrences on the calendar, completing / editing / deleting one occurrence | second |
| **M5c** Reminders | Reminders on a task, `reminder_queue`, Web Push (VAPID), notification click opens the task | after M5b: the server expands recurrence to know when to fire |
| **M5d** Attachments | Screenshots, voice, files; a local S3-compatible MinIO in docker compose; presign; offline blob queue | last; R2 presign/CORS verification stays a follow-up (production) |

Shell headroom is 1.0 KB (148,996 of 150 KB gz after M4c): every M5 view goes into a lazy chunk.

## 2. Backlog [owner]

- **What it is.** The backlog is "like an archive": it keeps the tasks the user, for whatever
  reason, does not want to see in the sidebar. **The sidebar must stay clean.** (The owner emulates
  it today with a "Someday" list in TickTick.)
- **One global view**, not a per-list section. Tasks are grouped by their list.
- **Where it shows: in the right panel in place of the lists** (option B), like the M4b search
  results. The calendar stays visible next to it, so dragging a task from the backlog onto a day
  takes it out of the backlog (the date makes it `todo`, foundation §5.2). `Esc` / × brings the
  lists back.

Approved proposals [owner ok]:
- Opened with `g b`, a `⌘K` command and an item in a "⋯" menu; no permanent row in the sidebar.
- The panel works like the sidebar: selection, `j` / `k`, `x`, `Enter`, the editor, drag onto the
  calendar; "+ Add task" at the bottom of each group creates a task straight into the backlog.
- "Move to backlog" command, key `b` (free today), from the task's menu, the editor and `⌘K`. The task
  goes with its subtasks; its date is cleared (backlog ⇒ no schedule, foundation §5.2); one undo step.
- "Move to list" (back out of the backlog): the same `b` as a toggle, or any date.
- `⌘F` search also finds backlog tasks, marked "Backlog", so nothing deferred is lost.

## 3. Trash [owner ok]

- Opened with `g t`, `⌘K`, the "⋯" menu; the same right panel in place of the lists.
- One entry per delete action (trash batch): e.g. "List “Work” and 12 tasks — deleted 3 days ago,
  27 days left"; a batch restores as a whole.
- Actions: "Restore", "Delete forever" (confirm), "Empty trash" (confirm).
- After 30 days the server purges by itself (a daily `worker` job).
- Both panels load as lazy chunks at first open; the shell does not grow.

## 4. M5a approach [owner]

Option 3 of three:
1. Both as sidebar modes (like search) — rejected: trash is a different thing (batches, restore /
   delete forever, no drafts or drag) and would bloat `Sidebar.svelte` (944 lines).
2. Two separate features `backlog` and `trash` — rejected: features never import each other, so the
   tree keys, drafts, "+ Add task" and scrolling would first have to move from `sidebar` to widgets,
   a large refactor for one view, risking the sidebar right after M4c.
3. **Chosen:** one panel state in `app` ("lists | backlog | trash"); the **backlog is a sidebar mode**
   (it is the same task tree by list with another filter, so it gets everything of the sidebar,
   incl. List / Tag / Priority grouping); the **trash is its own small feature `features/trash`** in
   its own lazy chunk.

## 5. Repeat (input to M5b) [owner]

- The owner is happy with TickTick's repeat and welcomes ideas that make it more convenient.
- From the owner's TickTick screenshot: every occurrence of a repeating task shows on the calendar
  (future ones with a repeat icon); deleting a repeating task asks for the range — "Only this
  recurrence" / "All future recurrences" / "All unfinished recurrences".

## 6. Findings [finding]

- **Trash on the server is mostly built.** Deletes are soft with `trash_batch_id`; `OpRestore` restores
  a batch (`sync/engine/apply.go`); the client's undo of a delete already sends RESTORE
  (`commands/invert.ts`). `OpPurge` exists per row and is rejected while the row still has children
  (`planner/task`, `planner/list`: `CodeHasChildren`), so a purge goes leaf first; the Inbox cannot be
  purged. There is **no Trash view, no restore command, and no `trash-purge` worker command**
  (`cmd/worker` has `migrate`, `dev-session`, `dev-age-done`, `prune`).
- **Backlog exists only as a status.** `status = backlog` is in the schema (the DB default!),
  `planner.Normalize` and `model/schedule.ts` make a dated backlog task `todo`, the calendar hides
  backlog tasks (`model/calendar.ts`), `SubtaskList` hides backlog children. No backlog view, no way
  to put a task into the backlog.
- **Repeat, reminders and attachments do not exist**: no columns, no proto fields; the `notify` block is
  empty.
- The app has two routes (`home`, `settings`); the M4b search results replace the lists inside
  `features/sidebar` (`SearchResults.svelte`, lazy `search-chunk.ts`); `TaskRow` and `drag` are widgets;
  the sidebar view state is `app/sidebar-view.svelte.ts`.

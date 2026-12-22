# Duplicate tasks — Design

- **Status:** implemented on `polish/duplicate` (2026-11-19; stacked on `polish/multi-select`, not merged; the
  [plan's as-built deviations](../plans/2026-11-19-duplicate.md#as-built-deviations) record what changed). Decisions
  marked **[owner]** are binding; **[agent]** marks the agent's calls with their reason and cost if wrong (§9), which
  await the owner's review. O1 (§10) answered: **B**, the copy step in a lazy chunk; the shell budget then raised to
  166 KB ([ADR 0026](../adr/0026-shell-budget-166-kb.md)).
- **Parent:** [multi-selection](2026-11-18-multi-select-design.md) (the set forms, the group drags) and
  [ADR 0023](../adr/0023-multi-selection.md); [M3b gestures](2026-11-15-m3b-calendar-gestures-design.md) and
  [ADR 0012](../adr/0012-calendar-gestures.md) (decision 7 changes, §3.1); [ADR 0015](../adr/0015-selection-and-key-bindings.md)
  (key bindings with arguments); [ADR 0021](../adr/0021-header-order.md) (header keys); [ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md)
  (occurrences, the repeat copy `copyOf`); [ADR 0022](../adr/0022-attachments.md) (attachment references);
  [calendar → sidebar drag](2026-11-18-calendar-to-sidebar-drag-design.md); [ADR 0024](../adr/0024-shell-budget-165-kb.md).
- **Adds:** ADR 0025 "Duplicate tasks; ⌥ copies, ⌘ fine-snaps" (§8), amending ADR 0012 decision 7.
- **Branch:** `polish/duplicate` (worktree `../todopia-duplicate`), from `polish/multi-select`.

---

## 1. Intent

The owner wants to **duplicate tasks**. On 2026-11-19 the owner chose **"⌥ + drag = a copy"** [owner], the macOS
convention of Finder, Figma and Keynote: dragging a calendar card, a header bar or a sidebar row with ⌥ held leaves the
original in place and drops a copy where it is released; with a selected set the whole set is copied [owner]. The owner
then said "all ok, do it" and left every other decision to the agent.

**Goals**

- One user action, **Duplicate**, as a registered command (invariant 2): `⌘K`, the task context menu, the editor's `⋯`
  and the key `mod+d`, on one task or on the selected set (ADR 0023's set form). One run = one undo step.
- **⌥-drag** in the calendar (card, bar, a group of a set), in the sidebar (rows, a group), from the sidebar to the
  calendar and from the calendar to the sidebar: the drop makes copies; the originals do not change. One drop = one
  command = one undo step.
- A copy is a **real, independent task**: its own id, its whole subtree, everything the user typed into the original.

**Non-goals (seams noted)**

- Duplicating a list (⌥ on a list row drags a plain move), a tag, a whole day.
- Copying an attachment's file (the copy refers to the same files, §4.4).
- Touch and pen copies by drag (no ⌥; the command covers them).
- A "copy" suffix or a counter in the copy's title.

**Anti-goals** (a failure even if it works)

- A copy that silently lacks what the user just typed (a pending title or description edit).
- A copy that changes its original (a series losing an occurrence, a moved row, a changed tag).
- ⌥ breaking an existing gesture: a plain drag, the draw-to-create, the 15-minute snap, the selection's modifier clicks.
- A drop that becomes several undo steps, or a half-made copy (a parent without some of its subtasks).

## 2. What exists today [finding]

- **A copy builder exists for one case:** `model/repeat` `copyOf` makes a repeat occurrence's copy (title,
  description, priority, cover, live tags, schedule, reminders; no subtasks, no rule) with `createTask` and
  `task-tag` `addTag`. `createTask` already writes every field a copy needs (parent, status, schedule, reminders,
  header key, cover).
- **Set forms and the projection:** set-capable task commands take `{items: Subject[]}`, build one step on
  `model/projection` (`project`), keep the topmost items for subtree actions (`topmostOf`), read occurrences by R4
  (`occurrenceItems`) and move the selection with `follow` (`UiPorts.follow`, ADR 0023). `headerPlacer` in
  `commands/defs/task.ts` gives bars that change start day an end-of-group key and already accepts a copy's id.
  `model/header-order` `headerDropKeys` accepts a moved id that is not yet in the group ("a copy to be created").
- **Drags:** the sidebar, the search results and the editor's subtask list use `widgets/drag` (`createDrag`; its
  `lift` adds the selected set); cross-feature drops go through `DropZone`s. The calendar has its own controller
  (`features/calendar/gestures.svelte.ts`): single moves, the group drag of a set, the sidebar zone, the hand-over to
  the sidebar's zone (`task.unscheduleTo`). **Neither drag layer tracks ⌥ for any meaning except one: in the calendar
  `Alt` turns the 15-minute snap off (ADR 0012 decision 7, `snap: !altKey`).** That collides with the owner's ⌥ (§3.1).
- **Keys:** `mod+d` is free in the registry. A key binding whose `args` answer `undefined` is not handled, so the
  browser keeps the key; a handled key is `preventDefault`ed, which stops Chrome's and Safari's ⌘D bookmark. `mod`
  keys reach commands from text fields. The full task editor (modal) passes only `⌘K` through `Shell`, but its own
  `onKeydown` routes the history keys through `commands.handleKey(e, HISTORY)`.
- **The editor saves lazily:** the description saves 1 s after the last keystroke, on blur and on the editor port's
  re-target or close; the title commits on blur. A key pressed inside those fields runs before either.
- **Server:** a push applies its mutations in order in one transaction (a parent's CREATE before its child's works);
  the client splits the outbox into pushes of ≤ 100 mutations, in order. Task CREATE takes every field a copy carries;
  `task_tag` CREATE takes the UUIDv5 link; the task codec's `Cascade` records `attachment_ref` rows for every
  `att:<uuid>` in a created description (ADR 0022 A3). Uploaded covers are still refused (`cover uploads are not
  supported yet`). **No server, proto or migration change is needed** (§7).

## 3. Approaches

### 3.1 ⌥ already means "one-minute steps" in the calendar

| Option | Verdict |
|---|---|
| **⌥ = copy everywhere; the fine snap moves to ⌘ (Ctrl off Apple), held during the drag** | **Chosen** [agent, D3]. The owner picked ⌥ for copying; ⌘-drag is the macOS way to drop snapping (Keynote and Pages: hold ⌘ to turn the alignment guides off). One meaning per modifier in every drag. |
| ⌥ copies in moves only; ⌥ keeps the one-minute step in resizes and draws | Rejected: one key, two meanings depending on where the press landed; a copy dragged with ⌥ would also lose its snap. |
| A copy snaps by one minute (⌥ means both) | Rejected: a copy would land at odd minutes. |

A ⌘-press still toggles the selection (ADR 0023) and starts no gesture; ⌘ pressed **after** the drag started gives the
one-minute step. ADR 0025 amends ADR 0012 decision 7.

### 3.2 The command's shape

| Option | Verdict |
|---|---|
| **One command `task.duplicate`: the plain form (`Subject` / `{items}`) for the key, the palette and the menus, and a drop form `{items, to}` for every ⌥-drop** | **Chosen** [agent, D1]. One copy builder, one notice, one undo step per drop; the drop form says where the copies go in the same words the move's target does. |
| A copy flag on the move commands (`task.move {copy}`, `task.setSchedule {copy}` …) | Rejected: five commands each grow a second meaning, and the inverse, titles and `when` of each split in two. |
| New commands per surface (`task.copyTo`, `task.copyToCalendar` …) | Rejected: the same builder behind three ids; the palette and the cheat sheet would have to hide them. |

## 4. What a copy is

### 4.1 The rule for drops

**A copy drop does exactly what the move would have done, to a fresh copy; the original stays as it was** [agent, D2].
So the target decides the copy's list, parent, position, priority, tags and schedule as it would for a move; the
original keeps its list, place, tags, date, occurrences and selection-independent state.

### 4.2 Fields

| Field | Copy |
|---|---|
| Id | A fresh UUIDv7 for the copy and for each subtask copy (invariant 5); `task_tag` links by UUIDv5 of the new pair |
| Title, description, priority, cover | The original's, unchanged (no "copy" suffix [agent, D4]); a priority-group drop sets that priority |
| Tags | The original's live tags; a Tag-mode drop applies the move's retag to the copy: the source row's tag (`from`) is replaced by the target tag, "No tags" removes them all; a rowless item gains the target tag and loses none |
| List, parent, position | The command: the original's list and parent, **right after the original** (after any copies of it this step already placed); a drop: the target's |
| Schedule | The original's (a series: the occurrence's, §4.3); a calendar drop: the move's proposal; a calendar → sidebar drop: none |
| Reminders | The original's when the copy's schedule is of the same kind; otherwise as `setSchedule` would convert them on the original (`remindersFor`: a first date gets the user's defaults, a kind change converts, no date has none) |
| Header key | The original's (equal keys order by id, and a copy's UUIDv7 is newer: it sits right after its original in the all-day row); a header drop at a place: the place's key (ADR 0021); a group copy onto another start day: the end of that day's group (multi-selection pre-flight F3) |
| Status | §4.3 |
| Repeat (`rrule`, mode, `exdates`) | None: a copy never repeats |
| Subtree | Every live subtask (done ones included), each copied with its own fields, sort key, tags, cover, schedule and reminders, depth kept (≤ 10 holds: a copy stands at its original's depth unless a drop nests it, which `canNest` checks against the original's height) |
| Server-owned fields | Never sent (`completed_at`, timestamps, `trash_batch_id`) |

### 4.3 Status, repeat and the original

- **Done copies as to-do** [agent, D5]: a copy is for doing again. Each subtask copy is to-do too.
- **Backlog stays backlog** [agent, D5]: a backlog original copies as backlog (and a subtask that is backlog alone
  under a to-do parent stays backlog). A copy under a backlog parent is backlog and undated (M5a A9). A copy that gets a
  date (a calendar drop of a backlog task from the backlog panel) is to-do and takes its subtree out of the backlog, as a
  move does (`leavingBacklog`, A15). A backlog copy carries no schedule and no reminders.
- **A done parent chain reopens** when an open copy lands under it (as `task.create` of a subtask does; reopening the
  chain is part of the same step): duplicating a done subtask under a done parent reopens the parent.
- **A repeating task's copy does not repeat** [agent, D6]: a calendar occurrence (virtual or current) copies as a
  one-off at that occurrence's schedule; a sidebar series row copies at the series' schedule, which is its current
  occurrence's. The series is not touched: no exdate, no advance, no detach. Two selected occurrences of one series make
  two copies; a series row and its current card make one (R4's identity).
- **The original never changes** — except the two rows a placement may touch: a sort-key rebalance of the copy's new
  siblings (ADR 0006) and the reopened parent chain above.

### 4.4 Attachments and the cover

The description is copied **verbatim**, so every attachment reference in it — `![name](att:<id>)` images (with their
`?w=` size), `[name](att:<id>)` voice notes and files, inline ones — still points at the **same attachment**:
the copy shows the same pictures, plays the same voice notes and opens the same files [agent, D7]. Nothing else
happens on the client: no attachment row is created and no bytes are copied. The server records the copy's references
from its CREATE (`attachment_ref`, ADR 0022 A3), so:

- the quota counts each file once (it sums attachments, not references; A6);
- deleting the original forever **re-homes** a file the copy still references to the copy instead of purging it (A8,
  the mechanism that keeps a series' done copies' pictures; M5d K10 "a copy of a repeating task refers to the same
  files");
- removing a picture from the copy's text removes only the copy's reference; the file lives while the original (or
  any other task) still references it, and 30 days after the last reference goes (A7).

**Seam:** a copy shares files rather than owning copies of them. When attachments become editable (a rename or alt text,
M5d A1's seam), an edit through one task would show in both; a later "independent copy" would need a server-side object
copy. Covers: an Unsplash cover is copied as a value. Uploaded covers do not exist yet (the server refuses them); when
they land, an `UPLOAD` cover's `ref` counts as a reference (M5d A30), so a copy shares its cover's file the same way.

### 4.5 What the store does not hold

Commands read the store only. A done subtask completed more than 90 days ago may live only in this device's archive
(ADR 0014) and is then **not copied** [agent, D8]. Seam: an effect could load the archived subtree before the step.

## 5. The command

### 5.1 Ways in

| Where | What |
|---|---|
| Key | `mod+d` (`⌘D` / `Ctrl+D`), a key binding of `task.duplicate` with `onSubjects()`; with no subject it is not handled, so the browser's bookmark shortcut stays [agent, D9] |
| `⌘K` | "Duplicate" (one task, the subject of ADR 0015) / "Duplicate 3 tasks" (a multi-set) |
| Task context menu (`TaskRow`'s right-click and `⋯`, the editor's `⋯`: `taskMenuEntries`) | "Duplicate" right after "Rename"; the set menu (`setMenuEntries`) "Duplicate 3 tasks" right after "Complete 3 tasks" |
| Selection bar | Not added [agent, D10] |
| The task editor (compact and full) | `mod+d` there **first commits the title being typed and saves the description**, then duplicates (§5.4) |

Unavailable for a trashed or unknown task and for a stale occurrence. A set form follows multi-selection §5.2: one step,
topmost items only (a subtask under a selected parent is copied with it), skip what cannot be copied (nothing can fail for
a live task), titles with the count.

### 5.2 Placement

Each copy goes **right after its original among its siblings** (a key between the original — or the copy of it this
step placed last — and the next live sibling; a rebalance when the keys run out, ADR 0006), with the same schedule, so
in the calendar it stands side by side with its original (the layout packs equal times) [agent, D11]. A set's copies
follow the same rule each, on the projection: `A, B` selected → `A, A′, B, B′`.

### 5.3 Selection, editor and notice

- **The selection moves to the copies** [agent, D12]: every selected item naming an original follows to its copy
  (`follow`, ADR 0023 decision 7; a single selection by `select`), a selected subtask under a copied parent to that
  subtask's copy; so `shift+→` next moves the copies.
- **An editor open on the original moves to the copy** (the plain single form only; `ui.openEditor({id: copy, mode,
  focus: false})`, applied by the editor port after its own flush) — the editor and the selection stay one task (M4c
  A11) [agent, D12].
- **Notice** (the plain forms only): "Task duplicated · Undo" / "3 tasks duplicated · Undo" (the number of copied
  roots): a copy looks exactly like its original and stands next to it, so the notice confirms it happened [agent, D13].

### 5.4 Saving the editor first

The task editor's own `onKeydown` (compact and full) checks the event against `task.duplicate`'s bindings
(`commands.bindings`, `matchesShortcut`): on a match it commits the title being typed and flushes the description (two
ordinary commands, before the duplicate: the description save coalesces with its typing session, ADR 0008), then runs
`commands.handleKey(e, {task.duplicate})` and stops the event. So `⌘D` works in the full editor too, and the copy holds
what the user sees. Elsewhere a click on `⋯`, the palette or a row blurs the fields first, which saves them already.

## 6. ⌥-drag

### 6.1 The modifier

- **Copy mode = the pointer is a mouse and ⌥ (Alt) is held**, read from every pointer event of the drag and from
  `keydown` / `keyup` of `Alt` on the window (capture) while it lasts. **Pressing or releasing ⌥ mid-drag switches copy
  ↔ move at once** [agent, D15] (Finder): the drop target, the ghost and the sources update in the same frame, with no
  pointer movement needed. Touch and pen never copy (D14).
- **The ⌥ press itself** is a plain press for the selection (⌥ is not a selecting modifier), so it selects the item or
  keeps the set it is a member of, as any plain press.
- `keydown` / `keyup` of `Alt` during a drag are `preventDefault`ed (Windows: a lone Alt release focuses the browser's
  menu). Known limit: a Linux window manager that takes Alt+drag for moving windows gets the gesture first; the command
  remains.
- **Visuals while copying** [agent, D15]: the cursor on the drag's capturing scroller is `--cursor-copy`, the theme's own arrow with
  a small plus (the sidebar list already shows `grabbing` there); the sources are **not** dimmed and stay in place (no
  make-room lift). The ghost has no badge of its own (owner 2026-12-22: it had a "+", with a set "+3", and the cursor was
  the system's `copy`); a set dragged from the sidebar keeps its count.
- **What can be copied where** [agent, D16]: wherever the move may drop, plus the item's **own place** (a copy may land
  where its original is: next to it, the same day and time, the same group) and plus a **repeating task off the calendar**
  (the move is refused because unscheduling would delete the rule; a copy has none). The tree rules still check the
  original: a copy never goes inside its original or the original's subtree (`canNest`), depth ≤ 10. A done task's card
  stays refused off the calendar (no sidebar place), as for the move.

### 6.2 Calendar

- **A card or bar body** dragged with ⌥: the ghost is the move's ghost (the same `propose`, kinds change between grid
  and header as for a move); the original stays drawn; on release one `task.duplicate {items: [{id,
  occurrence?, schedule}], to: {kind: "calendar", header?}}`. A proposal equal to the original's schedule is allowed (a
  copy at the same time) — for a move it is "nothing to do".
- **Header places:** a copy dropped on the all-day row lands **at the place shown** (ADR 0021): the source bar counts as
  a row (a copy can go right below its original), the group makes room for one more lane without lifting the source, and
  the drop writes the copy's key with `headerDropKeys` (the materialization of ADR 0021 for the bars above it).
- **Resize and stretch** ignore ⌥ (they are not copies); draw-to-create ignores it too.
- **A group of a set** (mouse, a member's body, ≥ 2 items): the rigid offset of the group move (multi-selection §6.1,
  D6: no grid ↔ header conversion), each scheduled member copied at its offset schedule in one step; an offset of 0 is
  allowed (copies in place); unscheduled and backlog members are left out and the drop says "4 of 5 duplicated · Undo"
  (as D17's "4 of 5 moved") [agent, D17]. Copies of bars that change start day go to the end of their new group (F3);
  copies on their original's start day keep its key (right after it).
- **Fine snap** is ⌘ / Ctrl held during the drag (§3.1).

### 6.3 Sidebar

- **Rows** (lists view, Priority and Tag modes, search results to the calendar, the editor's subtask list within its
  list): ⌥ makes the drop a copy with the move's target (§4.1):
  - before / after / inside a task or onto a list → the copies land there, consecutively in reading order (as the group
    move's `task.move {items}`), with their subtrees; the drop index counts the originals (they stay);
  - onto a priority group → copies after their originals, with that priority;
  - onto a tag group (Tag mode) → copies after their originals, with the move's retag applied (§4.2).
- **Make-room:** while copying the dragged row is not lifted out and not dimmed; a gap of one row opens at the drop line
  for the copy (copies start collapsed: expansion is per-device state of known ids [agent, D18]).
- **A set** (mouse, a member's row): the whole set is copied (rowless members too, as multi-selection's D18 has it), one step.

### 6.4 Across the two

- **Sidebar → calendar** with ⌥: the copy is scheduled at the slot (the move's proposal; a header place as above); a
  backlog task's copy is to-do (§4.3); a set: every member copied at the slot, as the set drop proposes each (same start,
  packed side by side; header: that day).
- **Calendar → sidebar** with ⌥ (the hand-over to the sidebar's zone, calendar-to-sidebar spec): a copy **without a
  date** lands where a row would (`task-move`, a priority or tag group); the original keeps its date. A repeating task's
  copy is allowed (§6.1). A member of a set dragged off the calendar goes alone, as for the move (one drop = one
  command).
- The ⌥ state crosses with the pointer: the zone's `over` and `drop` receive it on every frame.

## 7. Server and protocol [finding]

A duplicate is ordinary mutations: task CREATEs (parents before children, then each task's `task_tag` CREATEs), at
most a rebalance's `sort_key` / `header_sort_key` UPDATEs and a parent chain's status UPDATEs. Verified against the
server:

- `planner/task` `Validate` / `Normalize` accept a CREATE with `parent_task_id` (facts read in the push's transaction,
  so a parent created earlier in the same push is found; depth and cycle checks hold as the copy keeps its original's
  depth), `status` to-do or backlog (a dated backlog task would be turned to-do: the client never sends one), the
  schedule fields, canonical `reminders` of the schedule's kind, an Unsplash `cover`, a valid `header_sort_key`;
- `task_tag` CREATE with the UUIDv5 id (`model/task-tag` `addTag`);
- the attachment references and re-homing of §4.4 are the task codec's existing `Cascade` and purge;
- the outbox's 100-mutation pushes keep the order, so a large subtree spans pushes safely.

**No server, proto, migration or protocol-version change.** Undo of a duplicate is the runner's inverse: a hard delete
of each created row (invariant 11, "undo of a create"), the rebalance and reopen UPDATEs restored.

## 8. ADR 0025 — Duplicate tasks; ⌥ copies, ⌘ fine-snaps

(1) `task.duplicate` is one command with a plain form and a drop form; a copy drop is the move's result applied to a
fresh copy (§4.1); (2) what a copy carries and its status rules (§4.2–§4.3); (3) a copy shares the original's attachment
files through its references (§4.4); (4) ⌥ held with a mouse makes a drag a copy, switchable mid-drag, in every task drag
(§6.1); (5) **amends ADR 0012 decision 7**: the one-minute step is ⌘ (Ctrl off Apple) held during a calendar drag, no
longer `Alt`. Rejected alternatives: §3.

## 9. Agent decisions [agent]

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| D1 | One command `task.duplicate` with a plain and a drop form (§3.2) | One builder, one undo step per run, the drop speaks the move's target | One command with three argument shapes |
| D2 | A copy drop = the move's result on a fresh copy; the original untouched (§4.1). Tag mode: the copy loses the source row's tag and gains the target (the controller proposed "gains the target tag" only) | One rule for every drop; ⌥ changes only "move" into "copy" | A user who wanted the copy in both tag groups adds the tag |
| D3 | ⌥ = copy; the one-minute snap moves to ⌘ / Ctrl held during the drag (ADR 0025) | The owner's ⌥; ⌘ is Apple's "no snapping"; one meaning per modifier | Muscle memory for ⌥ one-minute steps; ⌘ must be pressed after the drag starts (a ⌘-press toggles the selection) |
| D4 | The title is copied unchanged | A copy is usually renamed or used as is; "(copy)" is noise to delete | A user cannot tell copy from original at a glance (they stand next to each other; the notice says it) |
| D5 | Done → to-do; backlog stays backlog unless dated; under a backlog parent backlog; a done parent chain reopens | A copy is for doing again; a backlog idea copies as a backlog idea; the existing A9 / A15 rules | A user copying a done task as a record gets an open one |
| D6 | A repeating task's copy is a one-off at the occurrence (or the series' current schedule); the series untouched | A copy of "this" card; a second series is rarely wanted and easy to make with the repeat panel | A user wanting a second series sets its repeat |
| D7 | Attachments: references shared, no rows or bytes copied (§4.4) | ADR 0022's references and re-homing already make sharing safe, as for series copies; no quota doubling | An edit to a shared file (a later feature) shows in both |
| D8 | Archived done subtasks (> 90 days, ADR 0014) are not copied | Commands read the store; an old done step is rarely part of a redo | A long-lived template's old done steps are missing in its copy |
| D9 | `mod+d`, not handled without a subject (the browser's ⌘D stays); in text fields as other `mod` keys | Never swallow a browser key for nothing; one rule for `mod` keys | The bookmark dialog opens where the user expected nothing |
| D10 | No Duplicate button in the selection bar | The bar holds the owner's bulk actions; `⌘D` and the set menu cover it | One more place later (a lazy chunk, no shell cost) |
| D11 | The command puts each copy right after its original, same schedule | Finder / Linear: a duplicate appears next to its source | A user wanting copies at the end of the list moves them |
| D12 | The selection follows to the copies; an editor open on the original moves to the copy (plain single form) | The next key acts on the copy (`shift+→`); the editor and the selection stay one task (M4c A11) | A user who wanted to keep editing the original clicks it |
| D13 | A notice for the command only; drops none (except "4 of 5 duplicated") | A drop's copy appears under the pointer; the command's copy is indistinguishable from its original | A user missing the notice on a drop sees the copy anyway |
| D14 | ⌥-drag is mouse only | Touch has no ⌥; a pen's group drag is already mouse-only (ADR 0023) | A pen user with a keyboard uses `⌘D` |
| D15 | `--cursor-copy` cursor, sources not dimmed, no badge (owner 2026-12-22), live ⌥ switch | Finder's signals; nothing moves, so nothing dims | None noted |
| D16 | A copy may drop where the move may, plus its own place and a repeating task off the calendar; never inside its original's subtree; done cards still refused off the calendar | Same rules as the move, so ⌥ switches live without new checks; copying a task into itself is refused by Finder too | Copy-then-indent to nest a copy under its original |
| D17 | Calendar group copy: rigid, no conversion, offset 0 allowed, unscheduled members left out with "4 of 5 duplicated" | The group move's rules (D6, D17 of multi-selection) | As for the group move |
| D18 | Copies start collapsed in the sidebar | Expansion is per-device state keyed by id | One click to expand |

## 10. Shell budget — open owner decision O1

The shell is **163.32 KB gz** of 165 (ADR 0024; HANDOFF after `6e7e38c`): **1.68 KB** of headroom.

What must run synchronously (a key or a pointer event, invariant 1, ADR 0024): the command's `when`, titles, variants and
key; its builder (`run` returns mutations synchronously); the ⌥ tracking in both drag layers and their copy branches;
the ghosts' badge. What can be lazy at no cost: the editor's save-before-⌘D (the editor chunk), the group ghosts'
badge (the band chunk), the subtask list's copy drop (the editor chunk).

**Estimate** (gz, from comparable code: `copyOf`, the set forms' builders, the group drag): the copy builder
`model/duplicate.ts` ≈ 0.5 KB; `task.duplicate` (three forms, placement per target, follow, notice) ≈ 0.8 KB; drag ⌥
tracking and copy branches (`widgets/drag`, `model/drop`, `Sidebar`, `gestures`, `calendar-gesture`, `Calendar`)
≈ 1.0–1.3 KB; badges, the menu entry, `matchesShortcut` ≈ 0.15 KB. **Total ≈ 1.8–2.8 KB: it most likely does not fit.**

| Option | Effect |
|---|---|
| **A. Raise the budget to 168 KB** (a new ADR, as ADR 0024) | Everything stays synchronous and simple; ≈ 0.5–1.5 KB left for later work |
| B. The copy builder as a lazy chunk preloaded at idle | `task.duplicate` becomes an effect that awaits the chunk and runs an internal data command `task.copy` with the same arguments (the `task.pickList` → `task.move` pattern, ADR 0005); saves ≈ 1 KB; callers unchanged; a copy made before the idle preload waits for a local chunk, a drop's copy lands one microtask after the release; may still not fit |
| C. Both | B's indirection and A's room |

The agent recommends **A**: the remaining growth is drag plumbing that must stay synchronous, and B adds an asynchronous
hop to every drop for about 1 KB. The plan proceeds without raising anything: it records the shell after each task and
stops at 165 KB for the owner's answer (plan, Global Constraints).

**Owner's answer:** B (2026-11-19): the copy step is a lazy chunk preloaded at idle. After Task 6 the shell measured
165.08 KB; the owner then raised the budget to **166 KB gz** ([ADR 0026](../adr/0026-shell-budget-166-kb.md)) rather than
simplify the set forms' titles.

## 11. Performance (foundation §12.1)

- A duplicate step over 200 tasks (a set of 200; one task with a 200-node subtree): command + apply ≤ 50 ms p95, one
  outbox write (multi-selection's bulk budget).
- Drag frames unchanged: ≤ 16.8 ms with ⌥ held (the group drag budget with 50 selected cards runs once in copy mode);
  a ⌥ press or release mid-drag re-resolves once, the work of one pointer move.
- The shell: §10.

## 12. Testing

- **Unit:** `model/duplicate` (fields, statuses, subtree order and depth, reminders by kind, backlog and dated copies,
  tags with a retag, no repeat, keys after the original and after earlier copies, rebalance); `task.duplicate` (plain
  single and set, topmost, occurrences and series rows, one undo step that removes every copy, the notice, the follows,
  the editor move, unavailable cases; drop forms for each target, header place keys, F3 group keys, "4 of 5
  duplicated"); `model/drop` and `model/subtask-drop` copy rules (index with the originals, own place, `canNest` on the
  original); `model/calendar-gesture` copy (same schedule allowed, the source counted in header places, group offset 0);
  `matchesShortcut`.
- **Browser (Chromium + WebKit):** ⌥-drag of a card, a bar into a header place, a group; the live ⌥ switch without
  moving; the copy cursor and undimmed sources; ⌘ held gives a one-minute step and ⌥ no longer does; sidebar ⌥-drop
  before / inside / onto a list / a priority group / a tag group; the editor's ⌘D with a title being typed.
- **E2E (`auth`, `auth-webkit`):** select a task with subtasks, tags, a cover and a picture in its description → `⌘D` →
  the copy is next to it → reload (bootstrap from the server) → the copy and its subtree are there with the same picture
  → `⌘Z` before reload in a second run removes it all; ⌥-drag a card to another day → two cards; ⌥-drag two selected
  rows into another list → copies there, originals in place, one `⌘Z` removes both.
- **Budgets** of §11 in the existing suites.

## 13. Definition of done

Root `AGENTS.md` invariants hold; ADR 0025 written (and ADR 0012's status line points to it); `AGENTS.md` of `commands`,
`model`, `widgets` (and `widgets/drag`), `features/calendar`, `features/sidebar`, `app` (if touched) updated; the cheat
sheet lists "Duplicate ⌘D" (from the registry); `make check` green; O1 answered; the owner checks Chrome and Safari
(⌥-drag, ⌘D, the bookmark shortcut not firing on a handled ⌘D).

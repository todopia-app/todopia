# Header order — design

Date: 2026-11-18 · Status: draft for owner review · Branch: `feat/header-order`

## 1. Intent

The owner wants to change the order of the bars in the calendar header (the all-day lanes): drag a
bar up or down inside a day and have that order stay — across reloads, devices and undo. Today the
order is computed, never chosen: start day, then longer bars first, then id (in practice creation
order, ids being UUIDv7), and a bar keeps its lane only in memory while the window scrolls
(`layoutHeader`, `web/src/lib/model/calendar.ts`).

Owner decisions (2026-11-18): the problem as described; approach A (§4); bars that start earlier
always stay above, the chosen order applies among bars that start on the same day (§5.2).

## 2. Goals, non-goals, anti-goals

Goals
- A user-chosen vertical order of header bars that start on the same day, stored on the task,
  synced like any field.
- Reorder by dragging a bar vertically inside the header; a drag that also changes the day sets the
  day and the position in one gesture.
- The same action from the keyboard: `⌥↑` / `⌥↓` on a task selected in the calendar header.
- One reorder = one command = one undo step.

Non-goals
- Putting a bar above a bar that started on an earlier day (owner's choice, §5.2).
- Ordering timed cards in the grid (their order is time).
- Changing the sidebar's order or grouping.

Anti-goals (a failure even if it technically works)
- A reorder in the header that moves the task in the sidebar list, or the reverse.
- A reorder in one day that changes what another day shows, other than the moved bar itself and
  the days a multi-day bar of the same start group covers.
- New empty lanes between a day's bars (owner 2026-11-18, commit d9f24ea).
- A reorder that waits on the network, or that rewrites the keys of tasks outside one start group.
- Bars that jump while the user scrolls the ribbon (spec M3a §6.4 lane stability stays).

## 3. Constraints

- Foundation invariants: every action is a command (2), every change a mutation (3), order is a
  fractional key and a reorder is a one-field update (6, with the ADR 0006 exception), `proto/`
  additive only (9), gestures change the store once, on commit (12).
- One key binding resolves to exactly one command (`createRegistry` throws on a duplicate).
- Performance budgets of spec §12.1: `layoutHeader` runs on every window change; the comparator
  stays O(1) per comparison.
- Layering: order logic is pure model code (`model/`), the gesture lives in `features/calendar`,
  commands in `commands/defs`; commands cannot see rendered lanes.

## 4. Approaches

- **A — a separate header order field on the task (picked by the owner).** A new fractional key
  `header_sort_key`, independent of the list's `sort_key`. A reorder is one field update; sync,
  conflict resolution (field-level LWW) and undo come with the existing machinery. Costs a proto
  field, a migration and server validation.
- B — reuse the list `sort_key`. No server change, but a reorder in the header moves the task in its
  list, and tasks of different lists interleave by keys that mean nothing to each other. Rejected
  (an anti-goal).
- C — a per-day order entity (day → ordered task ids). A whole new synced entity for one feature.
  Rejected as overengineering.

Within A, the scope of the key: (1) **among bars of the same start day, start day first (picked)** —
no new gaps, other days never change, cannot lift a bar above one that started earlier; (2) a global
free order — any bar anywhere, but keying a multi-day bar reorders and opens gaps in days the user
did not touch. A changes the foundation's Task entity, so it gets **ADR 0021 "Header order"**.

## 5. Design

### 5.1 Data

- `proto`: `Task.header_sort_key = 26` (24 and 25 are reserved by the in-flight reminders and task-cover branches) (`string`; empty = never ordered by the user). Additive;
  `buf breaking` passes.
- Migration `00017_task_header_sort_key.sql` (00014–00016 are taken by in-flight branches):
  `ALTER TABLE task ADD COLUMN header_sort_key text NOT NULL DEFAULT ''`. Expand only; no backfill.
- Server: the task codec (`sync/entity/task.go`) gains the `header_sort_key` mask path, row ⇄ pb
  mapping and the sqlc queries; `planner/task` validates it: empty, or `planner.IsValidSortKey`,
  no NUL. No other rule. The key is kept when the task leaves the header or changes day; it only
  ever compares against bars of the same start day, so a stale key is harmless.
- Protocol version: no bump. The field travels under a mask; an older client never writes it and
  ignores it on read.

### 5.2 Order in the header

`mergeHeader` and `layoutHeader` order bars by:

1. start day (`from`), as now;
2. within a start day: bars with a header key, by key (byte order, as `sort_key`), then bars without
   one, longer first, then id (today's tie-break).

then pack greedily in the lowest free lane, as now. `HeaderItem` gains `key?: string` (the task's
header key; a virtual occurrence carries its series' key). The `prev` lane memory during scrolling
stays as it is: a rest or a change of the bars repacks afresh, so a reorder shows at once.

Effect: an untouched calendar looks exactly as it does today; bars that started earlier stay on
top; inside a start group the bars stand in the chosen order; a new, unordered all-day task appears
at the bottom of its start group.

### 5.3 The start group and multi-day bars

A **start group** is the set of header bars (all-day and midnight-crossing timed) whose `from` is the
same day. Reordering happens only inside one group. A multi-day bar is ordered within the group of
its start day, and that order holds on all its days. Packing of groups is unchanged, so no reorder
creates a gap that the default order would not; inside a group the user may place a short bar above
a long one, and the long one then sits one lane lower over its whole span — that is the user's own
choice, not a side effect.

### 5.4 Keys for a drop

Input: the moved bar, the target start day and `after` — the id of the group bar the moved bar should
stand directly below (`null` = top of the group). Output: the header keys to write.

- The group is rebuilt from the model (`dayItems` / `occurrenceItems` of the start day, filtered to
  `from === day`, ordered by §5.2) — never from rendered lanes. The moved bar is removed and inserted
  after `after`.
- If every bar the new key must sit between has a key: one write, the moved bar's key, from
  `keyForDrop` (`model/order.ts`; its ADR 0006 rebalance may rewrite the group's keys — only that
  group's).
- If the bars above the drop include unkeyed ones (a reorder in a never-ordered group): the same
  command also keys those, in their current order, so the group reads exactly as dropped. Unkeyed
  bars below the drop stay unkeyed: they already sort after every keyed bar (final review: keying an
  untouched series bar there would reorder its other days). Keyed bars keep their keys unless a
  rebalance fires. This materializes a computed order — a second exception to invariant 6 beside the
  rebalance, bounded by one group; ADR 0021 records it. A series bar ABOVE the drop does get a key,
  which orders all its occurrences (unavoidable for "reads as dropped").
- No change (the bar is already there): nothing written, no undo step.

A pure function in `model/` (name the builder's call) computes it; unit tests cover keyed, unkeyed,
mixed, top / bottom, rebalance and the no-op.

### 5.5 Commands

- `task.headerMove` — args `{ id, day, after, schedule?, occurrence? }`: the keys of §5.4 for the start
  group of `day`, plus, when `schedule` is given, the schedule change the gesture proposed (a drag to
  another day). One command, one undo step; the runner computes the inverse. Title "Move in all-day
  row". Not offered in the palette (it needs a position); the gesture calls it.
- Repeating series. A same-day reorder of an occurrence's bar writes the key on the series task (it
  orders all its occurrences; order is not a schedule, so no "Only this / All future" question). A
  drag of a due-mode occurrence to another day already detaches it into a new task (A14, `copyOf` in
  `model/repeat.ts`); `task.headerMove` with `occurrence` composes that detach and keys the copy at the
  drop position, in the same command.
- Keyboard: `task.moveUp` / `task.moveDown` (`⌥↑` / `⌥↓`) stay single commands and branch: when the
  selection's surface is the calendar and the selected task is a header bar, they move it one place
  inside its start group (the §5.4 step with `after` = the neighbour two up / one down); otherwise
  they behave as today. `when` is false at either end of the group. Coalescing per task stays
  (ADR 0008). Titles unchanged.

### 5.6 Gesture

Today a bar drag moves the bar's days (horizontal), resizes it (edges), or drops it into the grid
(becomes timed); vertical movement inside the header does nothing. The change:

- A bar body drag that stays in the header proposes the day change (as now) plus `after`: the feature
  takes the target start group's bars as the column under the pointer shows them, and picks the gap
  between two group bars nearest the pointer's y (above all of them → `null`; below → the last one).
  Bars of earlier groups are not drop targets; a pointer over them snaps to the top of the group.
- The ghost takes the lane the bar will stand in, and the group's other bars in that column slide
  aside to make room (owner 2026-11-18: "the bars below go down smoothly"): the group's lanes in the
  column are reused in the new order, plus one lane below them when the bar joins the group; an empty
  group's place is the first lane below the earlier groups' bars. Bars and ghost glide (`translate` /
  `transform` transitions, compositor only; reduced motion gets the end state); nothing reaches the store
  until the release (invariant 12), when the new layout shows at once with no slide back. On release:
  `task.headerMove`.
- A press without a drag is still a click; a drag back to the same day and the same place writes
  nothing.
- A card's body moved into the header and a sidebar task dropped on it take a place the same way
  (owner 2026-11-18: "drop it exactly where I want, from the calendar and from the sidebar"). A drop into
  the grid and edge resizes behave as before.
- Touch: the same hold-and-lift (ADR 0012).

### 5.7 Tests (Definition of Done)

- Unit: §5.2 ordering in `mergeHeader` / `layoutHeader` (keyed, unkeyed, mixed, multi-day, earlier
  group stays on top, an untouched calendar unchanged); the drop-keys function (§5.4); `headerMove`
  mutations and inverses, the occurrence cases; `moveUp` / `moveDown` header branch and its `when`.
- Server: planner validation; codec mask path; an integration test that a header key round-trips and
  LWW-merges; the convergence property gains a header-key family.
- Browser / e2e (chromium + webkit): drag a bar between two others in a day, reload, order kept; drag
  to another day at a position; a bar cannot go above an earlier group; undo restores the order;
  `⌥↑` / `⌥↓` in the header; the sidebar order unchanged by any of it.
- Budgets: the existing header layout budget tests still pass.

### 5.8 Docs

ADR 0021; `AGENTS.md` of `proto`, `planner`, `sync`, `platform/db`, `model`, `commands`,
`features/calendar`; HANDOFF and the status line in the root `AGENTS.md`.

## 6. Left to the builder

- Names of the drop-keys function and of the new gesture/proposal fields.
- How the feature finds the gap from y (hit-testing rendered bars vs. lane arithmetic).
- How `moveUp` / `moveDown` learn which bar is the selected header item (selection state from M4c).

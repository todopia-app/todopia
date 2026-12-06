# ADR 0021 — Header order: a per-task key ordering bars within a start day

- **Status:** accepted 2026-11-18 (the owner approved the spec and chose its two options in the
  conversation). Amends the Task entity of the [foundation design](../specs/2026-11-11-foundation-design.md)
  §5 (a new field) and qualifies root `AGENTS.md` invariant 6 (a second bounded exception beside
  [ADR 0006](0006-sort-key-rebalancing.md)).
- **Context:** [header order spec](../specs/2026-11-18-header-order-design.md);
  [ADR 0006](0006-sort-key-rebalancing.md) (fractional keys, rebalance), [ADR 0012](0012-calendar-gestures.md)
  (calendar gestures), [ADR 0015](0015-selection-and-key-bindings.md) (one key binding, one command),
  [ADR 0017](0017-repeating-tasks-and-occurrences.md) (occurrences, detach).

## Context

The calendar header (the all-day lanes) ordered its bars by a computed rule — start day, then longer
first, then id — and kept a bar's lane only in memory while the ribbon scrolled. The owner wants to
choose the order by dragging a bar up or down in its day, and to have it stay across reloads, devices
and undo. The task's only order field, `sort_key`, is its place in its list.

## Decision

1. **A separate key.** `Task.header_sort_key` (proto field 26 — 24 and 25 are reserved by the in-flight reminders and task-cover branches —, column `header_sort_key text NOT NULL
   DEFAULT ''`): a fractional key like `sort_key` and independent of it; empty = never ordered. A
   plain field-level LWW field under a mask; the planner checks only that it is empty or a valid key.
   No protocol version bump (an older client never writes it).
2. **Start day first.** Header bars are ordered by start day; within a start day by key (keyed bars
   first, by key), then unkeyed ones longer first, then id (`model/calendar.ts` `headerOrder`). A
   **start group** is the bars that start on one day; a reorder happens only inside one group. A bar
   that started earlier always stays above, so a reorder never changes another day's bars beyond the
   moved bar's own span and never opens a gap the computed order would not (the owner's no-gaps rule).
3. **Materialization.** A reorder gives keys to the unkeyed bars ABOVE the drop too, after the last
   keyed one in their current order, so the group reads exactly as dropped (`model/header-order.ts`
   `headerDropKeys`); unkeyed bars below the drop stay unkeyed, since they already sort after every
   keyed bar (so a move to the top is one write, and an untouched series bar below keeps its other
   days as they were). This is a second exception to invariant 6 ("a reorder is a one-field update")
   beside the ADR 0006 rebalance, bounded by one start group (a handful of bars). A series bar above
   the drop is keyed too, which orders all its occurrences: the one way another day can change
   without being touched, and only for a repeating series.
4. **One command, one undo step.** `task.headerMove {id, day, after, session, schedule?, occurrence?}`
   writes the keys, and with a drag to another day the schedule in the same step (the moved task's key
   rides its schedule UPDATE; a detached occurrence's copy is created with its key). `⌥↑` / `⌥↓` stay
   the single commands `task.moveUp` / `moveDown` (ADR 0015: one binding, one command) and branch on a
   calendar-selected header bar.
5. **Repeating series.** The key is on the series task, so it orders all its occurrences; reordering
   one occurrence's bar in place orders the series (order is not a schedule: no "Only this / All
   future" question).

## Consequences

- An untouched calendar looks exactly as before; a new all-day task appears at the bottom of its group.
- A key is kept when its task leaves the header or changes day. It only ever compares within a start
  group, so a stale key is harmless; it simply orders the task in whatever group it joins.
- A bar cannot be put above a bar that started on an earlier day (the owner's choice over a global free
  order, which would reorder and open gaps in days the user did not touch).
- Inside a group, a short bar placed above a long one pushes the long one one lane lower over its whole
  span: the user's own choice.
- A bar, a card or a sidebar task dropped on the header lands at the place shown; meanwhile the group's
  other bars slide aside to make room (a preview by `translate`, never a store change). The same
  make-room preview (`model/make-room`) drives the sidebar's drag of tasks and lists (owner 2026-11-18).

## Alternatives

- **Reuse `sort_key`:** no server change, but a reorder in the header would move the task in its list,
  and tasks of different lists would interleave by keys that mean nothing to each other. Rejected.
- **A per-day order entity (day → ordered ids):** exact for multi-day bars, but a whole new synced
  entity for one feature. Rejected.
- **A global free order (key across days):** any bar anywhere, but keying a multi-day bar reorders and
  opens gaps in neighbouring days. The owner chose start day first (2026-11-18).

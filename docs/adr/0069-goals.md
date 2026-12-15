# ADR 0069 — Goals: two entity kinds, check-ins read latest per day

- **Status:** accepted 2026-12-13 (the owner approved the [goals spec](../specs/2026-12-13-goals-design.md), approach A).
- **Context:** root `AGENTS.md` invariants 5, 7, 9, 11; [ADR 0007](0007-link-rows-hard-deleted.md) (link rows, UUIDv5, idempotent
  CREATE); [ADR 0016](0016-trash-in-the-store-and-batch-purge.md) (trash batches and purge).

## Context

A goal is a number moving from a start to a target, logged by hand from time to time (a check-in). The owner's quality
bar says no logged number is ever lost, also when two devices log offline. Sync is field-level last-writer-wins by
server arrival; a repeated field is replaced as a whole.

## Decision

1. **Two entity kinds.** `Goal` (`ENTITY_KIND_GOAL = 11`): trashable, ordered by `sort_key`, its milestones a repeated
   field (edited only in its dialog). `GoalCheckin` (`ENTITY_KIND_GOAL_CHECKIN = 12`): one row per log, a child of its
   goal. `Task.goal_id` links a task to one goal; `UserSettings.pinned_goal_id` is a preference. Protocol 10.
2. **Check-ins are UUIDv7 rows, read "latest per day by arrival".** A client logging on a day it already has a row for
   updates that row; otherwise it creates one. Two devices that log the same day offline create two rows and both are
   kept; readers take, per date, the row with the latest server-stamped `created_at`. A deterministic UUIDv5 id per
   goal and day was rejected: the engine refuses a CREATE of an existing id (except `task_tag`'s idempotent ack, which
   keeps the old value), so an offline device's number would be lost; an upsert would be a new engine rule on three
   clients.
3. **A single check-in's delete is a hard delete** (PURGE, as a link row); undo re-creates it with the same id. A goal's
   DELETE trashes its check-ins in its batch; RESTORE brings them back.
4. **A goal's purge hard-deletes its check-ins and clears `goal_id` on its tasks** (UPDATE change rows) in the same
   transaction. While a goal is trashed its tasks keep `goal_id` and every client reads it as "no goal"; the server
   checks `goal_id` only on a task's CREATE and when the value changes, so a dangling link never blocks an update. A
   CREATE is never lost over its goal (Ruling R7): a trashed goal of the workspace is linked as asked, a goal that does
   not exist is normalized to "", and only a goal of another workspace is refused; an UPDATE linking a missing, trashed
   or foreign goal is refused (only the link is lost).
5. **The steps have an order of their own** (owner 2026-12-14): `Task.goal_sort_key` (proto 28, additive), a fractional
   key as `sort_key` and independent of it, since a step keeps its place in its list. "" = never ordered: such steps
   follow the ordered ones by date; the first reorder keys the steps above the drop (ADR 0021's materialization), so a
   step linked later lands last without a write. The key belongs to the goal: the server clears it with `goal_id` and
   when an update moves the task to another goal without a key of its own; the web's builders clear it in the same
   mutation, so the overlay agrees. The phones carry the field and its mask path until their goal ports.

## Consequences

- One re-bootstrap per device on the new build (its kind set changes, so the stored snapshot's shape does). The
  protocol is 10 but the server's minimum stays 7, so an old tab is not made to reload: it keeps syncing, skips the
  unknown kinds and leaves the unknown fields alone (its updates are masked), and sees goals once it reloads.
- Android and iOS skip the unknown kinds until their ports; their mask tables learn `goal_id` and `pinned_goal_id` now.
- The trash readers, the daily `trash-purge` and account deletion include goals.

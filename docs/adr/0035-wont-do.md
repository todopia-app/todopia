# ADR 0035 — Won't do: a task closed without being done

- **Status:** accepted 2026-11-22 (the owner approved the [spec](../specs/2026-11-22-wont-do-design.md) in the
  conversation). Amends the Task entity of the [foundation design](../specs/2026-11-11-foundation-design.md) §5.1
  (a fifth status and `completed_at` as the closing time) and the done-window of the bootstrap in §6.2;
  [ADR 0014](0014-device-archive.md) (the archive serves every closed task) and [ADR 0030](0030-notes.md)'s status
  list (`note` is no longer the last one).
- **Context:** [won't do spec](../specs/2026-11-22-wont-do-design.md) (§4 is this ADR's source);
  [ADR 0017](0017-repeating-tasks-and-occurrences.md) and [ADR 0018](0018-reminders-server-expansion-and-push.md)
  (a closed series has no occurrences and no reminders), [ADR 0030](0030-notes.md) (the precedent: a status of the
  task entity, the protocol bump that follows).

## Context

Some tasks end without being done: a thing that stopped mattering, a plan that changed. Deleting them loses the
record; completing them lies in the day's count. The owner wants a second way to close a task, kept as history but
never counted as done.

## Decision

1. **A fifth status.** `TaskStatus.TASK_STATUS_WONT_DO = 5` (additive; `buf breaking` passes), Go
   `task.StatusWontDo = "wont_do"`, the `task.status` CHECK accepts `'wont_do'` (migration
   `00028_task_status_wont_do.sql`; built as 00027 and renumbered at the merge, where main's cursor size had taken 00027).
2. **One predicate, `Status.Closed()`**: done or won't do. Every server reader that meant "done" in the sense of
   "finished with" now asks `Closed()`; a reader that means exactly "done" does not exist on the server.
3. **`completed_at` is the closing time of a closed task.** `planner.Normalize` after the field merge: a closed
   task carries `completed_at`; a change from one closed status to the other keeps the existing value (the moment
   the task was closed does not move when "done" is corrected to "won't do", and undo of won't do on a done task
   restores the original time); any open status clears it. A won't-do task keeps its schedule, reminders, repeat
   rule and priority, as a done task does.
4. **Merges are unchanged:** field-level last-writer-wins on `status`; `completed_at` follows `Normalize`.
5. **Server readers.**
   - The bootstrap window is "live and open, or closed within 90 days" (`TasksForBootstrap`, both the ancestors'
     subquery and the main one: a won't-do parent closed long ago still comes in as the ancestor of an open child).
   - The archive (`ArchivedDoneTasks`) serves closed tasks in `completed_at` order; its partial index
     `task_archive_idx` is recreated `WHERE status IN ('done', 'wont_do') AND deleted_at IS NULL`.
     **The wire value `kind=done` keeps its name and now means "closed"** (renaming it is not additive).
   - `planner/series`: a closed series has no occurrences.
   - The reminder queue takes `status = 'todo'` only: a won't-do task never fires and needs no change.
   - The dev tool `DevAgeDoneTasks` ages closed tasks.
6. **Protocol 6.** An older client reads the value as `UNSPECIFIED` and could write `todo` over a won't-do task,
   so `protocol.Version` and `MinVersion` are 6 and the web `PROTOCOL_VERSION` is 6; a version-5 client is refused
   with `UpgradeRequired` (426 on the HTTP fallback), as for versions 2-5.

## Consequences

- `completed_at` now means "closed at" for both statuses; a reader that wants "done at" must also check the status.
- The down migration turns won't-do rows into done rows (their `completed_at` kept), so the old CHECK holds.
- The client's model, commands and look follow in the same project; this ADR covers the wire format and the
  server.

## Alternatives

- **A separate `closed_reason` field beside `done`:** keeps `status` two-valued but adds a field and a second axis
  to every closed-task rule. Rejected: the status already is the task's mode.
- **Clearing `completed_at` on won't do:** the archive and the 90-day window would need another ordering key.
  Rejected: one closing time serves both.
- **Renaming `kind=done` to `closed`:** not additive. Rejected; the name is a wire constant.

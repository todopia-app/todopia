# ADR 0030 — Notes: a task status with no lifecycle

- **Status:** accepted 2026-11-20 (the owner approved the spec and chose the cheap path, a status of the task
  entity, in the conversation). Amends the Task entity of the [foundation design](../specs/2026-11-11-foundation-design.md)
  §5.1 (a fourth status) and its backlog-normalization rule (§6.4's merge rules, widened to notes).
- **Context:** [notes spec](../specs/2026-11-20-notes-design.md) (§4 is this ADR's source);
  [ADR 0016](0016-trash-in-the-store-and-batch-purge.md) (a note goes to the trash like a task),
  [ADR 0017](0017-repeating-tasks-and-occurrences.md) and [ADR 0018](0018-reminders-server-expansion-and-push.md)
  (the schedule-dependent normalization a note joins), [ADR 0022](0022-attachments.md) (the last protocol bump).

## Context

Some of what the owner keeps as tasks is not something to do: a phrase worth keeping, a reading list, thoughts
for a video. As tasks they carry a checkbox that is never meant to be ticked, inflate the counts and make Inbox
impossible to empty. The owner chose the cheap path: the same row, with a status that has no lifecycle, rather
than a new entity.

## Decision

1. **A fourth status.** `TaskStatus.TASK_STATUS_NOTE = 4` (additive; `buf breaking` passes), Go
   `task.StatusNote = "note"`, the `task.status` CHECK accepts `'note'` (migration `00024_task_status_note.sql`).
   A note is a task that is never done and never scheduled; it lives in the same lists, nests the same way,
   goes to the trash and is purged like any task.
2. **The invariant, enforced by `planner.Normalize` after the field-level merge** (beside the backlog rule of
   foundation §6.4): `status = note ⇒ schedule_kind = none, rrule = '', exdates = [], reminders = [],
   completed_at = null, priority = 0, header_sort_key = ''`. Normalization results are part of the emitted
   change, as today. The schedule-dependent fields were already cleared by the no-schedule rules; the new
   branches are the priority and the header key.
3. **A merge that yields a note WITH a schedule becomes `todo` and keeps the schedule** (device A converts,
   device B sets a date concurrently, B arriving second): the backlog rule's precedent, a date is never
   silently lost. A merge that yields a note with a priority, `completed_at` or another stray field of the list
   above clears that field.
4. **No structural rule.** A subtask may be a note and a note may have subtasks of either status; a note under a
   done or backlog parent is a valid state, not one to prevent.
5. **Protocol 5.** An older client does not know the value (an unknown enum value decodes to `UNSPECIFIED`, and
   a client that wrote it back would corrupt the row), so `protocol.Version` and `MinVersion` are 5 and the web
   `PROTOCOL_VERSION` is 5; a version-4 client is refused with `UpgradeRequired` (426 on the HTTP fallback), as
   for versions 2-4.
6. **Server consumers keep working.** The bootstrap's "live, or done within 90 days" includes every live note;
   the done archive (`status = 'done'`) never sees one; the reminder queue (`status = 'todo'` with reminders)
   and the series expander see no schedule on a note.

## Consequences

- Notes are never archived, so the store grows with them; hundreds are negligible, and "archive a note" is the
  seam if that ever stops being true (not built).
- A convert is a plain status UPDATE that also clears the schedule, priority and reminders; the client sends
  those fields in the same mutation, and the server's Normalize is the backstop for a device that does not.
- The client's model, commands and UI follow in the same project; this ADR covers the wire format and the
  server.

## Alternatives

- **A separate `note` entity:** a clean model, but the lists, nesting, attachments, tags, cover, trash, search
  and duplication would all be built twice. Rejected by the owner for the cheap path.
- **A `kind` field beside `status`:** keeps `status` honest (a note has no status) but adds a field to every
  task and a second axis to every rule. Rejected: the status already is the task's mode (backlog is one too).
- **Refusing a date on a note (a reject, not a normalization):** loses a concurrent edit; the backlog rule's
  precedent (convert to `todo`, keep the date) is kinder. Rejected.

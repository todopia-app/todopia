# ADR 0007 — Link rows are hard-deleted

- **Status:** accepted 2026-11-14 (M2c brainstorming)
- **Context:** [M2c spec](../specs/2026-11-14-m2c-task-details-design.md) §3.2–§3.4; root
  `AGENTS.md` invariant 11 ("deletes are soft"); [foundation design](../specs/2026-11-11-foundation-design.md)
  §5.2; [ADR 0001](0001-sync-delta-carries-full-row.md) (a change carries the full row).

## Decision

`task_tag` is the first **link row**: it joins a task and a tag and carries nothing else. Its id
is `LinkID(task_id, tag_id)` (UUIDv5, `planner/tasktag.Namespace`), so every device that links
the same pair names the same row.

- **No trash fields.** `task_tag` has no `deleted_at` / `trash_batch_id`. A link is immutable:
  UPDATE and DELETE are `INVALID`, and so is a RESTORE naming a link. Removing a tag from a task
  is a **PURGE** of the link (hard delete, a `PURGE` change with a NULL row); its undo is a
  CREATE.
- **Rule 1 — idempotent link create.** A `task_tag` CREATE whose id already exists **in the same
  workspace** is acked: the usual create rules still apply (task and tag exist, same workspace,
  live), the codec's `Write` upserts (`ON CONFLICT (id) DO UPDATE SET updated_at`), the stored
  `created_at` is kept, and the change carries op CREATE with the full stored row, which client
  rebase already treats as the base. Two devices adding the same tag converge with no reject. An
  id in another workspace stays `INVALID`, and every other kind keeps "a CREATE of an existing
  id is `INVALID`". Codec-only; the engine is unchanged by it.
- **Rule 2 — cascade on PURGE.** The engine calls `Entity.Cascade` for PURGE too and writes the
  returned rows with the mutation's op: each is hard-deleted with its own `PURGE` change (NULL
  row, its own sync_id, the mutation's `client_mut_id`), written **before** the purged row, so
  the database's `ON DELETE CASCADE` (a safety net) never removes a link without a change. A task
  PURGE and a tag PURGE return their links. Task PURGE still rejects a task with subtasks
  (`HAS_CHILDREN`). Every other op keeps writing cascade rows as updates, after the row.
- **Rule 3 — restore re-emits links.** Trashing a task, a list (and its tasks) or a tag leaves
  links untouched; clients hide links whose task or tag is not live. `Restore` of a task batch,
  a list batch (its tasks) or a tag batch also returns the links of the restored tasks / tag,
  unchanged except `updated_at = now`, after the restored rows, so a client that bootstrapped
  while they were trashed (bootstrap leaves trashed tasks out, and with them their links) learns
  them. Tag batches join the batch checks of lists and tasks: a DELETE needs a batch id no list,
  task or tag uses yet, and the restored id must be the only root of its batch (a tag is always
  a root, so a tag batch holds exactly one tag).
- **Bootstrap** sends live tags and the links of the snapshot's tasks, whatever their tag's
  state, so a restored tag shows on its tasks.

## Consequences

- Invariant 11 in root `AGENTS.md` and foundation §5.2 gain: "…; link rows such as `task_tag`
  are hard-deleted when unlinked, ADR 0007" (updated with the M2c documentation pass).
- A future link table follows the same pattern: deterministic id, no trash fields, a codec with
  an upserting `Write`, and a cascade from every row it references.
- A purge emits more than one change; the convergence oracle and clients must accept PURGE
  changes of rows the mutation did not name.
- Known limit, as for subtasks: a done task older than the 90-day bootstrap window that another
  device reopens arrives without its links until the next bootstrap.

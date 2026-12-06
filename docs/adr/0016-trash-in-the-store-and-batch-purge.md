# ADR 0016 — The trash lives in the store; batch restore and batch purge

- **Status:** proposed 2026-11-16 (M5a, written overnight under the owner's standing authorization; the
  agent's decisions await the owner's review). Amends §5.2, §6.2, §6.3, §6.7 and §11 of the
  [foundation design](../specs/2026-11-11-foundation-design.md), root `AGENTS.md` invariant 4, and the
  `kind=trash` consequence of [ADR 0014](0014-device-archive.md).
- **Context:** [M5a spec](../specs/2026-11-16-m5a-backlog-trash-design.md) §4, §7, §8;
  [M5 brainstorm decisions](../specs/2026-11-16-m5-remaining-features-decisions.md) §3, §6;
  [ADR 0004](0004-command-results.md) (runner-computed inverses), [ADR 0007](0007-link-rows-hard-deleted.md)
  (links, the purge cascade), [ADR 0011](0011-preferences-and-view-state.md) (`undo: false`),
  [ADR 0014](0014-device-archive.md) (the device archive); root `AGENTS.md` invariants 1, 3, 4, 9, 11.

## Context

M5a adds a Trash view: one entry per trash batch, Restore, Delete forever, Empty trash, and a daily
server purge after 30 days. Four facts of the code shape it:

1. **The bootstrap leaves trashed rows out** (foundation §6.2: "live entities"), but the store keeps a
   row this device saw trashed (a local delete, a delta) until a PURGE removes it. So a device that
   watched a delete holds the batch, and a device that bootstrapped after it does not: the store's
   trash depends on the device's history. Foundation §6.2 and ADR 0014 planned a paged
   `GET /sync/archive?kind=trash` for it.
2. **A RESTORE names the batch's root; the server restores the whole batch** (`Entity.Restore`), but the
   client's optimistic view applies a mutation only to the entity it names (`rebase` per id). Restoring a
   list whose tasks the device already holds as trashed shows the list empty until the server's delta
   (today also for the undo of a list delete once its cascade delta arrived). Offline it stays empty.
3. **A PURGE is per row and refuses a row with children, live or trashed** (`CodeHasChildren`), so a
   purge goes leaf first, and a list batch holding older batches (a task deleted before its list) can
   only go after them. A 5 000-task list would be 5 000 mutations, and the client would have to hold
   every nested row to order them.
4. **The undo of a PURGE is a CREATE of the pre-image** (§6.7, ADR 0004): undoing "Delete forever"
   would bring the rows back live, not into the trash, with a new `created_at` — and a step that
   undoes "forever" contradicts the word the user confirmed.

## Decision

1. **The trash lives in the store.** The bootstrap sends every trashed list, task and tag of the
   workspace (whatever their age; the purge bounds them to about 30 days), the live ancestors of the
   trashed tasks (no orphans, as for old done tasks), and the links of every task it sends. A device's
   store therefore always holds the whole trash, and the Trash view is a synchronous read of it
   (invariant 1). `kind=trash` on `/sync/archive` is not built (ADR 0014's consequence is withdrawn;
   the endpoint keeps answering 400 for it). A device whose stored snapshot predates this re-bootstraps
   once: the engine's snapshot-shape marker (meta `kinds:<ws>`) gains a `+trash` suffix.
2. **Batch operations.** A mutation with op `RESTORE` or `PURGE` that carries a `trash_batch_id` acts on
   the whole batch rooted at its entity:
   - `RESTORE` is unchanged on the server.
   - `PURGE` with a `trash_batch_id` (new meaning of the existing field; no proto change, the field's
     comment says so) hard-deletes the batch's rows **and every trashed row nested under them** (older
     batches inside its lists or tasks, which cannot be restored without it), leaf first, links first
     (ADR 0007 rule 2), each with its own `PURGE` change and the mutation's `client_mut_id`. The root
     must be the only root of its batch (as for RESTORE); a live row nested under the set is
     `HAS_CHILDREN` (a corrupt state); an empty batch is `NOT_FOUND`. A `PURGE` without a batch id
     keeps today's per-row meaning (the undo of a create, a link removal).
   - **The client mirrors both optimistically:** while a batch `RESTORE` / `PURGE` is pending (outbox or
     acked-awaiting-delta), the engine applies it to every confirmed row whose `trash_batch_id` is that
     batch, not only to the named entity (`rebase` already checks the batch per row). Nested older
     batches leave the view when the server's changes arrive; until then the Trash view hides an entry
     whose container is gone.
3. **Delete forever and Empty trash are not undoable.** They ask first (the confirm host) and return a
   data result with `undo: false` (ADR 0011's mechanism): no undo entry, redo and an open coalescing
   run untouched. An older undo step that restores a purged row is rejected `NOT_FOUND` by the server;
   the runner already drops a rejected step and shows the usual notice ("That item no longer exists.").
   Restore stays an ordinary undoable step (its undo is a DELETE with a fresh batch).
4. **The 30-day purge runs the same routine.** `worker trash-purge` (its own daily systemd timer)
   purges, per workspace in one serialized transaction (`FOR UPDATE` on the workspace row), every batch
   whose `deleted_at` is older than 30 days, oldest first, through the engine's batch purge, with a
   fresh `client_mut_id` per batch. The worker has no hub: connected clients learn of the purge at
   their next delta (whose `from_sync_id` reveals the gap, so they catch up from the cursor) or
   reconnect.

- **Why:** one source of truth for the trash on every device, read without the network; one server
  routine for "delete forever" and the 30-day purge, so leaf-first ordering and nested batches are the
  server's problem, not every client's; a restore that shows the whole batch at once, also offline;
  and no undo that pretends "forever" was not.
- **Rejected:**
  - a `kind=trash` archive pull (the Trash view would read IndexedDB asynchronously and admit rows
    before every restore; a second copy of trash rows with its own guards; and the store would still
    hold trashed rows from deltas, so two sources);
  - per-row PURGEs sent by the client, leaf first (thousands of mutations for a large list, the client
    must hold and order every nested row, and a reject in the middle leaves half a batch);
  - a new proto op `PURGE_BATCH` (the existing `trash_batch_id` already says "this batch" for DELETE and
    RESTORE; a new enum value buys nothing and old servers would reject it the same);
  - making Delete forever undoable as CREATE + DELETE (new `created_at`, a restarted 30-day clock, the
    data kept in the undo stack after the user confirmed "forever");
  - running the purge inside `cmd/server` to publish through the hub (the foundation's worker and timer
    split; a purged batch is 30 days old, so a few minutes of a stale entry in an open tab cost nothing).
- **Cost:** the bootstrap and the warm start carry the trash (bounded by 30 days, but a deleted
  10 000-task list rides along for that month); every store reader must keep filtering `deletedAt` (it
  already must: the store held trashed rows from deltas before); one re-bootstrap per device after the
  upgrade (which also clears and re-pulls the device archive, ADR 0014); the engine's overlay knows one
  generic trash fact (rows share a batch id); a large purge is one long transaction holding the
  workspace lock and may push other devices past the 10 000-change pull gap (they re-bootstrap); an
  open tab shows a worker-purged entry until its next delta.

## Consequences

- Foundation §5.2 (trash), §6.2 (bootstrap), §6.3 (PURGE with a batch), §6.7 (purge not undoable) and
  §11 (the timer) carry notes pointing here; root `AGENTS.md` invariant 4 gains "Delete forever and
  Empty trash are no undo step (ADR 0016)" and invariant 11 "a batch PURGE hard-deletes a batch and
  what is nested in it".
- ADR 0014's status line points here (its `kind=trash` consequence is withdrawn).
- The convergence tests (Go and the TS sync e2e) add batch RESTORE and batch PURGE to their operation
  mix.
- A future trashable kind joins `trash_batch_id`, the bootstrap's trash and the batch purge's set.

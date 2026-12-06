# ADR 0037 — Server imports

- **Status:** Accepted (the owner's approval of the TickTick import spec, 2026-11-22).
- **Context:** the [TickTick import](../specs/2026-11-22-ticktick-import-design.md) (§5.4 to §5.7). Extends
  invariants 3, 4, 5 and 11 of the root `AGENTS.md` and builds on [ADR 0022](0022-attachments.md)'s seam for the
  server's own writes (`Engine.ApplySystem`).

## Context

Every write so far starts on a client: ids are client-generated, `created_at` and `completed_at` are server-owned
fields no actor may set, a delete is a trash batch with one root, and devices follow the change log. An import of a
whole account (thousands of tasks, with the source's history) does not fit those rules as they stand, and none of
the exceptions below is a special case of the sync engine: each is one narrow, named seam.

## Decision

1. **Server-minted ids (invariant 5's one exception).** The lists, tags, tasks and task–tag links an import creates
   get ids minted on the server: UUIDv7 for entities, `task_tag`'s UUIDv5 of the pair as before. Sort keys come from
   `planner.KeysAfter` (the Go port of the web's `after` and `evenKeys`) and a new list's colour from `list.NextHue`
   (the web's `nextHue`), so an imported list looks and sorts like one made by hand.
2. **History on a system create.** A create by the system actor (`entity.WithSystem`) may carry `created_at` and, for
   a closed status, `completed_at` (`task.Facts.ClosedAt`, which `task.Normalize` uses instead of now for a closed
   create). Both are create-only mask paths: a client's create that names either, and any update that does, is
   `CodeInvalid` as before. Without them the import's done tasks would all be "completed today", the 90-day
   bootstrap would carry every one of them to every device, and the device archive would never get them.
3. **A reset floor and a reset signal.** The workspace gains `reset_floor` (a `sync_id`, migration 00029): a `Pull`
   from a cursor below it answers `ResetRequired`. After an import (and an undo) the runner commits through
   `Engine.ApplySystemReset` without publishing the changes and sets the floor to the last one; live subscribers
   get `ResetRequired` through an internal hub reset signal. Devices re-bootstrap (their outbox is kept) instead of
   receiving thousands of deltas.
   `Engine.ApplySystemResetFn(ws, build)` is the same transaction with the mutations computed by `build` inside it,
   after the workspace mutex and row lock, with the transaction's queries: the undo plans against exactly the rows
   it deletes, so a push committing meanwhile (a subtask under an imported task, a task in an imported list) is
   seen and kept, never purged with the run. `ApplySystemReset` is `ApplySystemResetFn` with fixed mutations.
   The protocol does not change.
4. **The run record.** `import_run` and `import_entity` (migration 00029) are server-owned tables, not sync
   entities: a run, and what it created by the source's own key, written in the import's own transaction (the data
   and its run commit together). A second import finds the first run's lists, tags and tasks by it; "Undo import"
   reads it. They cascade with the workspace.
5. **"Undo import" deletes for good (invariant 11's added case).** After a confirm with the numbers, the run's tasks,
   lists and tags are hard-deleted (each root trashed in a batch of its own and purged in the same transaction, so
   the change log carries the deletions); nothing goes to the Trash, nothing can be restored. What the person added
   since is kept. The run's rows the person trashed go too: every trash batch rooted at a run row is purged, whatever
   else it holds, and so is what is nested under a row the undo deletes (what is already in the Trash is not
   protected; the undo reports the person's rows it takes). The Trash is not used because an import has hundreds of roots and a batch has exactly one
   (ADR 0016).
6. **Endpoints for imports (invariants 3 and 4).** The import runs through HTTP endpoints, not through a client
   mutation: the precedent is ADR 0022's attachment completion, an endpoint whose effect is written by the server
   through `ApplySystem` as ordinary mutations with change-log rows. Like `notifications.enable`, the import's two
   client commands are effect commands: they call the endpoint and reflect the result; they return no mutation and
   are no undo step.

## Consequences

- Invariant 5 reads "client-generated, except entities an import creates on the server" and invariant 11 gains
  "Undo import" (ADR 0037); `entity/task`'s mask has `created_at` and `completed_at` as create-only paths and its
  `Validate` refuses them to any actor but the system.
- The one transaction an import runs in holds the workspace lock; the person's other devices' pushes wait while it
  does (the UI never waits on them).
- Reading the floor is one more column read on `Pull`; the cost is nil next to the change query.
- The import's planner, runner and the `api/importapi` handlers are later tasks of the same feature; each adds its
  package to the layering table when it creates it.

# ADR 0001 — Sync deltas carry full rows; cascades run on the server

- **Status:** accepted 2026-11-12
- **Context:** [foundation design](../specs/2026-11-11-foundation-design.md) §6.3–§6.6;
  [M1a spec](../specs/2026-11-12-m1a-sync-engine-design.md) §2–§4.

## Decision 1 — a change carries the full post-image of the entity

The foundation spec's `changes` table stored the merged **patch + mask**. Instead, each change
stores and transmits the **full post-image** of the entity (`row`, pb-encoded; null for
`PURGE`). Incoming mutations are still merged field by field (last writer wins per field, in
server arrival order) — only what is sent *out* changes.

**Why.** With patches, a client that receives a change for an entity it does not hold (restored
from trash, an old completed task un-completed on another device, anything outside the
bootstrap window) cannot materialize it. Full rows make every change self-sufficient, and the
client rebase becomes "replace the confirmed copy, re-apply my pending patches". The cost is
larger deltas: a task row is a few hundred bytes plus its description.

## Decision 2 — the server runs cascades; one mutation may emit many changes

Deleting a list trashes its subtree, restoring a batch restores it, and moving a parent task
moves its subtasks — performed by the server inside the apply transaction, each affected row
emitting its own change. A client-side cascade alone would be wrong when another device,
offline, adds a task to a list being deleted.

Because one mutation can now emit several changes, idempotency moves from a unique
`client_mut_id` on `changes` to a separate `applied_mutation` table, which also remembers
rejects so a retried request gets the same answer.

## Consequences

- Clients still mirror cascades optimistically (M1c/M2 `model` layer) for instant UI; the
  server's rows are authoritative.
- `PURGE` is rejected when the entity has children, so an undo of a create can never destroy
  what another device added under it.

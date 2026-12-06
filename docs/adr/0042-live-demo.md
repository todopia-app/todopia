# ADR 0042 — The live demo: a local-only engine at /app/demo

- **Status:** Accepted (owner 2026-11-24: "instead of the picture in the hero, a real calendar you can poke right
  there"; approach A, the real app in a frame; "local, without them" for the server's own work).
- **Context:** `docs/specs/2026-11-24-landing-demo-design.md`, `docs/plans/2026-11-24-landing-demo.md`.

## Decision

1. **A local-only engine.** `createSyncEngine({ …, local: { snapshot } })` keeps its state in memory
   (`openPersistence(null)`), creates no transport (no WebSocket, no fetch, no bootstrap, no archive pull) and stays
   `offline`. At `start()` the snapshot is applied as a bootstrap: it is the confirmed state. Mutations are applied
   and stay pending (never acked). Invariant 3 holds: the seed is a snapshot, not a user change, and every change the
   visitor makes is a mutation through the engine.
2. **The demo route.** `/app/demo` mounts the normal shell on that engine, with a demo account (no auth, no
   attachments) and no device storage (`localStorage`, IndexedDB untouched), from a lazy `demo` chunk.
3. **What needs the server is off in the demo.** The client sends the top row and the server cascades (`sync/engine`
   `apply.go`), writes `completedAt`, and batch RESTORE / PURGE reach only confirmed rows. Commands that rely on that
   (list delete, restore, delete forever, empty trash) and those that need the account
   or the server (settings, sign-out, import, Web Push, covers, attachments) say `when: !ctx.demo`. A done demo task
   has no `completedAt`; a parent moved to another list leaves its subtasks' list as it was.
   **Amended 2026-11-24** (owner: deleting a task with subtasks did nothing in the demo): a task delete in the demo
   appends one DELETE per live subtask (`model/subtasks` `subtreeTrash`), so the subtree goes with its task and one
   undo brings it back; each subtask gets its own trash batch there (the server puts the subtree in the parent's
   batch), which only the demo's trash panel shows.
4. **The landing frames it.** `/app/demo` is served with `frame-ancestors 'self'`; every other path keeps `'none'`.
   The landing stays script-free: theme swatches are links into the frame's hash (`#theme=<id>`).

## Consequences

- The demo is the product itself: a change to the calendar shows in the demo with no extra work.
- A guest workspace on the server (everything real, a later "keep your demo") stays possible; it would replace the
  local engine, not the route.

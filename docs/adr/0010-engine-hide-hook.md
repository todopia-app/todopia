# ADR 0010 — The sync engine runs hide hooks before its flush

- **Status:** accepted 2026-11-14 (owner, during M2c Task 12)
- **Context:** [M2c spec](../specs/2026-11-14-m2c-task-details-design.md) §6.5 (saving the
  description); `web/src/lib/sync/AGENTS.md` (the engine flushes persistence on `pagehide` and on
  `visibilitychange` to hidden).

## Context

The task editor saves its description on `pagehide` / `visibilitychange` to hidden, and the
write must reach IndexedDB in the engine's flush for that event: the page may be frozen or
killed right after. The M2c spec assumed that a `window` listener with `capture: true` runs
before the engine's non-capture `pagehide` listener.

M2c Task 12 measured that this is false (headless Chromium 158, synthetic and real navigation):

- At a `window` target, listeners run in **registration order** whatever their phase. Chromium
  applies "capture listeners first at the target" to Nodes only.
- The engine registers first (it starts before any editor mounts), so its flush snapshots the
  pending writes before the editor's `task.setDescription` is queued.
- Deferring the engine's flush by a microtask does not help: for a browser-dispatched event a
  microtask checkpoint runs after each listener callback, so the deferred flush still runs
  before the editor's listener (only a synthetic `dispatchEvent` in a test makes it look fixed).
- Today the text lands only because Chromium also fires `visibilitychange` on navigation and the
  engine flushes a second time — browser-dependent and not what the spec promises.

Listener order cannot be made reliable from the outside, so the engine must own it.

## Decision

- `SyncEngine` gains `onHide(cb: () => void): () => void`. It registers a callback and returns
  the function that removes it.
- When the engine handles `pagehide`, or `visibilitychange` with `visibilityState === "hidden"`,
  it calls every registered callback **synchronously, before** `persist.flush()`. Each callback
  runs in its own `try/catch`: an error in one does not stop the others or the flush.
- A callback may mutate (through `commands.run` → `engine.mutate`); `mutate` queues the outbox
  and row writes synchronously, so they are in the same flush. Callbacks run from an event
  handler, never inside a running command, so ADR 0005's no-nesting rule holds.
- Registering before `start()` or after `stop()` is allowed; callbacks only run while the engine
  listens for hide events.
- The task editor registers its `flush()` with `engine.onHide` for the lifetime of its mount and
  has no `pagehide` / `visibilitychange` listeners of its own.

## Consequences

- Hide-time saves no longer depend on listener registration order or on the browser firing a
  second event; an engine unit test asserts that a hook's mutation is in the first flush's batch.
- Any later widget with buffered user input (the M3 calendar's in-flight gesture is not one: it
  commits once on pointerup) uses the same hook instead of its own listeners.
- The hook is a client-side lifecycle seam only; it adds nothing to the wire format or the server.

## Amendment (Task 13b, 2026-11-14): hide-time persistence survives an immediate reload

### Context

Offline, the mutations written by the hide flush were lost when the page was reloaded at once
(Chromium): both a description saved by a hide hook and a task just created; waiting ~500 ms
before the reload kept them. Online they survived only because the push had already reached the
server. The regression e2e (`e2e-auth/editor.spec.ts`, `e2e-auth/planner.spec.ts`, "offline: …")
lost the description 3/3 and the new task 2/3 before the fix. Cause: `flush()` created its
transaction a microtask late (inside `#chain`, after any commit still running), and the guarded
commit (`#write`) awaited its rev/cursor reads before issuing any write and then relied on
auto-commit, which needs the page to receive every request's result. On a reload the batch was
never committed. (Review round 1 measured that, with nothing else running, the reads do come back
in time: either the synchronous hide transaction alone or an explicit `tx.commit()` in `#write`
alone kept both e2e cases 10/10. Both are kept: the hide transaction does not depend on a read
round trip finishing before teardown, and the explicit commit covers every guarded batch past its
reads. With the BASE code the two cases failed 5/5 each once the create test froze frames and
timers.)

Measured in headless Chromium 158 (a transaction created in a `pagehide` listener that runs just
before the engine's, then an immediate reload; 4/4 each): a hide transaction with nothing ahead of
it survives; one queued behind a small transaction already committed explicitly survives; one
queued behind a transaction still waiting for its reads is lost with it; one queued behind such a
transaction that was aborted first survives. A second live tab holding an outbox transaction for
~300 ms also makes it lost.

### Decision

- `Persistence.flushOnHide()` replaces `flush()` in the engine's hide path, after the hooks ran.
  Synchronously, inside the event handler, it creates ONE `readwrite` transaction on the
  `outbox` store and issues blind puts of the newest `putOutbox` of every outbox entry that is not
  stored yet: those in the pending buffer and in batches handed to the guarded path whose commit
  is still running or waiting. No read precedes them; it ends with `tx.commit()` (where
  available). Then it calls the normal `flush()`, so everything (the outbox puts again) also goes
  through the guarded path.
- Blind is safe for those puts only: an outbox entry is keyed by its `clientMutId` and put once,
  before its delete, so no older write can overtake a newer one; an entry whose newest write is a
  delete (acked or rejected) is left out. Outbox deletes are not written blindly: an acked entry
  must not leave IndexedDB before the guarded batch with the rows that cover it (an entry that
  comes back after a reload is resent and the server dedupes).
- Everything else stays on the guarded path (`#write`, rev and monotonic guards): entity rows,
  tombstones, prunes and meta (the cursor; the kind set, which must land after the bootstrap's
  replace; `client_id`). They are server-derived and re-fetched as long as the cursor has not
  advanced without them, which the guarded batch guarantees. Local optimistic state lives only
  in the outbox (`mutate` writes no entity row) and is rebuilt from it at hydrate
  (`#outbox.restore` + recompute of every overlaid entity).
- A guarded commit still in its read phase when the hide transaction is created is aborted
  first and starts over behind it (it is not a failure: no durability loss). A guarded commit
  past its reads calls `tx.commit()` as soon as its writes are issued, so it no longer needs the
  page alive to finish.
- After durability was lost (memory-only session) nothing is written to IndexedDB. A failure of
  the hide transaction is swallowed: every put is also in a guarded batch, which reports and
  degrades as before. `MemoryPersistence` has no hide transaction; its `flushOnHide` is `flush`.

### Consequences

- An immediate reload offline keeps the outbox, so the description and the new task survive; the
  regression e2e passes 15/15 (5 runs each, with the online ADR 0010 test).
- Residual (not fixable from this tab): another tab of the profile with a transaction on the
  outbox store still running at the moment of the unload makes the hide transaction wait and it
  is lost (measured with a ~300 ms transaction; a normal commit lasts milliseconds). A `load()`
  (start-up only) still reading the outbox at that moment may do the same (not measured).
- After an immediate reload, an entry acked shortly before may be back in the outbox (its delete
  was still on the guarded path): it is resent and the server dedupes.

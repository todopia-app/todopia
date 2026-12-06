# TPSync

**What:** The sync engine (Android spec §5, the port of `apps/android/sync`, itself the port of `web/src/lib/sync`):
confirmed / visible state per entity kind, the outbox, acked-awaiting-delta, rebase, batch RESTORE / PURGE overlays,
deltas, bootstrap replace, the transport (WebSocket + HTTP fallback, background pause, connectivity), URLSession
networking and SQLite persistence on the system SQLite3 C API. Foundation only.

**Layer:** 2 (apps/ios/AGENTS.md).
**May import:** TPCore, TPProto (SwiftProtobuf), Foundation, SQLite3, Network (`NWPathMonitor`).
**Must not import:** TPAuth, TPModel and above, UIKit, SwiftUI, any other library.

## Public API

- `Engine(config:persistence:network:scheduler:connectivity:random:)` (`@MainActor`): `StoreReader` (`lists`, `tasks`,
  `tags`, `taskTags`, `attachments`, `settings`, `revision(_:)`, `addListener`), `mutate(_:) throws(MutationError)`,
  `status: SyncStatus`, `pending: Int`, `addSyncListener` (status or pending changed), `addRejectListener`,
  `isConfirmed(_:_:)`, `isHydrated`, `hydrate() async throws`, `start()`, `stop()`, `setForeground(_:)`,
  `onConnectivity(_:)`, `onNetworkChanged()`, `flush() async`, `wipe() async throws`, `close() async`,
  `awaitIdle(timeout:) async throws -> Bool`.
- `EngineConfig(baseURL:workspaceID:userID:token:)` (the token closure is read before every request);
  `SyncNetwork(webSockets:http:)`; `URLSessionNetwork(configuration:)` → `.network`, `invalidate()`;
  `SqlitePersistence(fileURL:coalesceMs:timer:onError:)`; `PathMonitorConnectivity()`; `MainScheduler.shared`.
- `Rebase.rebase(_:_:)`, `Row`, `Kind`, `StoreChange`, `Rejection`, `SyncStatus`, `MutationError`, `protocolVersion`.
- `isStoreCorruption(_ error: any Error) -> Bool`: true only for `SQLITE_CORRUPT` / `SQLITE_NOTADB` (any extended code)
  and a schema this build cannot read; false for `SQLITE_FULL`, `IOERR`, `BUSY` / `LOCKED`, `CANTOPEN` (before the first
  unlock), `PERM` / `READONLY`, a closed persistence and every non-SQLite error. **The shell deletes a database only when
  this is true** — anything else is retried later (a deleted store loses the unsent outbox).
- Seams for tests and other platforms: `SyncScheduler` / `ScheduledAction`, `WebSocketFactory` / `SyncSocket` /
  `SocketListener`, `SyncHttp` / `HttpCall`, `Persistence` (`queue(_:)`, `queue(contentsOf:)`, `load`, `flush`, `wipe`,
  `close`) / `PersistOp` / `Loaded`, `PersistenceClosedError`, `WriteTimer`, `Connectivity`.

## Ports

| Swift | Kotlin (apps/android/sync) | Web / server |
|---|---|---|
| `Kind`, `Rows`, `Masks`, `Rebase` | `Kind.kt`, `Rows.kt`, `Masks.kt`, `Rebase.kt` | `rebase.ts` (`rebase`, `KINDS`, `applyMask`) |
| `Outbox` | `Outbox.kt` | `outbox.ts` |
| `SyncState` | `SyncState.kt` | the state machine of `engine.ts` |
| `Engine` | `Engine.kt` | the wiring of `engine.ts` |
| `Transport`, `Network`, `URLSessionNetwork` | `Transport.kt`, `Network.kt`, `OkHttpNetwork.kt` | `transport.ts`; `server/internal/api/syncapi` |
| `Persistence`, `SqlitePersistence`, `SQLite` | `Persistence.kt`, `SqlitePersistence.kt` | the seam of `persistence.ts` |
| `Scheduler`, `Connectivity` | coroutine dispatchers / delays; the app's `ConnectivityManager` callback | — |
| tests `FakeServer`, `SimNet`, `ConvergenceTests` | `FakeServer.kt`, `SimNet.kt`, `ConvergenceTest.kt` | `simclient_test.go`, `sync-harness.ts`, `convergence.test.ts` |

## Invariants

- **Main-actor confined.** `Engine`, `Transport` and the store are `@MainActor`; listeners fire there. Hydrate reads
  and decodes SQLite on the writer's queue and rebases into a fresh `SyncState` in a `@concurrent` function, then swaps
  it in on the main actor; socket frames and HTTP bodies are decoded on URLSession's queue and posted
  (`SyncScheduler.post`, FIFO); SQLite runs on one serial queue. Nothing waits on the disk or the network on main.
- **`mutate` is synchronous**: validate (throws `MutationError` before anything applies), outbox, recompute, emit,
  pump; the push frame is sent inside the call when a link is open.
- **One apply, one write group.** `SyncState` hands each apply's writes over in one `Persistence.queue(contentsOf:)`
  call (a `mutate` call's outbox entries, a delta's rows and its cursor, a push result's deletes, a bootstrap replace and
  its kind set); `SqlitePersistence` appends a group under one lock, so a transaction holds all of it or none. The
  protocol's default `queue(contentsOf:)` queues op by op: **a persistence that wraps another must forward it** (the
  shell's `PreparedStore` / `DeferredPersistence`), or groups can be split again.
- **Rebase semantics are the web's** (CREATE replaces, UPDATE copies masked top-level fields — an unset patch value
  clears; unknown paths are ignored; skipped on a trashed row and on the immutable kinds — DELETE stamps `deleted_at`
  from the UUIDv7 time of `client_mut_id`, RESTORE needs the row's batch, PURGE removes).
- **Every timer and every hop to the main actor goes through the injected `SyncScheduler`.** Production:
  `MainScheduler` (the main queue, the continuous clock — it keeps counting while the device sleeps). Tests:
  `VirtualScheduler` (`runCurrent` / `advance(by:)`, Kotlin's `StandardTestDispatcher`). No wall clock is read except
  by `Ids.uuidv7()`.
- **The visible maps change in place.** The engine never holds a second reference to a visible dictionary across an
  apply, so a `mutate` costs one rebase, not a copy of the map. A reader that keeps `engine.tasks` keeps a snapshot
  and pays the copy at the next change: read, don't hold.
- **A load survives bad rows.** An entity row that does not decode is skipped and reported to `onError`
  (`UnreadableRows`), and the stored cursor is left out of the loaded meta so the engine bootstraps (the replace
  overwrites the row); an outbox row that does not decode is reported and deleted (it can never be sent). Only an
  unreadable database fails the load. SQLite runs with extended result codes.
- **Closed is final.** After `SqlitePersistence.close()` `queue` is ignored and `load` / `wipe` throw
  `PersistenceClosedError` (never corruption): nothing reopens a released database. A closed engine's `hydrate` returns
  without reading, and a load the close overtook ends without an error.
- **The database holds one account.** `replaceWorkspace` replaces every entity row; sign-out is `wipe()`. A
  `user_version` other than `SqlitePersistence.schemaVersion` (a downgrade) drops the tables; the engine bootstraps.
- **Protocol version 7** (Android's): the server's minimum; version 8's external-calendar kinds are skipped as unknown
  kinds (changes, snapshot rows and mutation arms of them are ignored).

## Non-obvious facts

- **The Kotlin coroutine loop is a continuation chain.** Each suspension point of `Transport.kt` (`prepare`, a session's
  end, `sleep`) is a callback that checks `live(g)` where the coroutine would have been cancelled; a halt cancels the
  interruptible sleep and ends the HTTP session (its calls are aborted, Kotlin's `finally`). Session ends and push
  failures are dispatched (`schedule(afterMs: 0)`), as a coroutine resumes on its dispatcher.
- **Files live where the app says.** The app passes `SqlitePersistence(fileURL:)` a file in Application Support and
  sets `FileProtectionType.completeUntilFirstUserAuthentication` on its directory: background pushes, widgets and
  notification actions open the store while the device is locked (after the first unlock); `.complete` would make
  them fail. Tests use a temporary directory (or `":memory:"`).
- **Flush when going to the background.** Writes are coalesced for 16 ms; the app awaits `engine.flush()` from its
  scene's background transition (inside a background task assertion) so a suspended process loses nothing queued.
- A failed SQLite write never leaves the stored cursor ahead of the stored rows: the batch goes back to the front of
  the queue and is retried with backoff (250 ms doubling, `maxAttempts` = 5); then its row and meta writes are dropped,
  the stored `cursor:` / `kinds:` meta is deleted (the next start bootstraps; if that delete fails too, the next write
  that commits deletes it first) and no cursor is written until a bootstrap replace. **Outbox writes are never given
  up on**: they are the user's unsent edits, so they stay queued in order and are retried as long as the instance lives
  (the wait capped at 30 s, `maxRetryMs`). `close()` gives up on the rows the same way when its last flush fails and
  tries the outbox writes once more on their own. `onError` sees every failed write (the app reports
  `sync.persistence` through `Faults`); a disk that stays full reports once per capped wait.
- A bootstrap replace recomputes every row that was visible, not only the confirmed ones, and the entities whose acked
  mutations it prunes (Kotlin's fix of the web, found by its convergence test; guarded by
  `EngineTests.aBootstrapReplaceDropsARowShownOnlyByAnAckedCreateTheServerNoLongerHas`).
- URLSession sees the status of a refused upgrade, so 401 / 403 / 404 (and 426) halt on the WebSocket path too. Close
  4401 is `.sessionLost`, 1008 "forbidden" is `.forbidden(403)`. `URLSessionWebSocketTask.maximumMessageSize` is raised
  to 16 MiB (a catch-up page is larger than the 1 MiB default). URLSession offers `permessage-deflate` and gzip on its
  own; it sends no `Origin`.
- **Nothing of the sync link is cached.** `URLSessionNetwork` copies the configuration it is given and sets
  `urlCache = nil` and `.reloadIgnoringLocalCacheData` on the copy, whatever it said (`.default` would store bootstrap
  and pull pages in `URLCache.shared`, in Library/Caches, which a sign-out does not wipe); the server marks every
  `/sync/*` answer `Cache-Control: no-store` as well.
- The HTTP timeout (30 s) covers the response headers only (`SyncRequest.headersTimeoutMs`, disarmed in
  `didReceive response`); the body is bounded by the configuration's per-read timeout.
- **Mobile**: `setForeground(false)` arms a 30 s timer, after which the link closes as soon as nothing is pending; a
  `mutate` while paused reconnects to deliver; `setForeground(true)` reconnects. `Connectivity` events reach the
  transport through the scheduler: `.available(false)` drops the link at once (`.offline`), `.available(true)` retries
  without backoff, `.networkChanged` (another interface while online) restarts the link at once.
  `PathMonitorConnectivity` debounces `NWPathMonitor` (`PathDebouncer`, 1 s): a path is acted on once it has held still,
  and only when it differs from what was last reported — usable ↔ unusable, or another type of first interface (Wi-Fi,
  cellular, a VPN's `.other`); a burst (Wi-Fi Assist, a VPN toggle, a flapping radio) is one event or none.
- **When the app needs the link now** — `setForeground(false)` with work pending, `setForeground(true)`, `awaitIdle`
  with work left — the engine calls `Transport.nudge()`: the backoff starts over, a loop sleeping in it (up to 30 s)
  wakes at once, and the WebSocket is probed by the clock: silent for `deadAfter` (60 s), or not acknowledged within
  the connect timeout, it is replaced at once; a live one is pinged. The scheduler's clock is continuous but the main
  queue's timers stop while the process is suspended, so without the probe a socket that died during a suspension
  would be noticed only at the next heartbeat. Paused in the background, a nudge reconnects only with work pending.
  Tests model a suspension with `VirtualScheduler.suspend(for:)` (the clock moves, every timer is pushed back).
- A delta gap (`fromSyncID` past the cursor) re-syncs through `Transport.resync()`: the link drops and reconnects after
  the backoff, counted as an attempt, so a server that keeps sending gaps cannot cause a reconnect loop; a stable link
  (caught up for 10 s) has reset the backoff, so a rare gap reconnects within a second.
- An engine dropped without `close()` stops its transport in its isolated `deinit` (its database is not flushed: that
  is `close()`'s). A WebSocket session holds its transport weakly: the socket's listener keeps the session alive, and
  an event that arrives after the transport is gone finishes the session and is ignored.
- Store listeners and reject listeners cannot throw (Swift closures); Kotlin's "a throwing listener does not stop the
  others" has no counterpart. A non-weather failure of a link attempt (anything but a network, HTTP-status or decoding
  error) is reported as `sync.link`; a hydrate that fails in `start()` as `sync.hydrate` (the engine stays offline).
- `ConvergenceTests` runs 250 seeded simulations (3–4 engines, 600 steps) in about 21 s (debug build).
  `TP_SEED=<n> swift test --filter ConvergenceTests` replays one, `TP_SEEDS=<n>` runs seeds 1…n. Its ids are
  deterministic (`TestIds`), the server walks rows in id order and each writer runs on the simulation's time
  (`ManualWriteTimer.advance(by:settle:)`, one write at a time), so a seed replays exactly. Beyond the network's weather
  it kills processes with writes still queued (the engine dropped without `close()`, the persistence abandoned; every
  unsent mutation must be on disk or in the dead writer's queue), injects write failures that recover
  (`SqlitePersistence.setWriteFault`), and at the end reboots every engine from its database alone: offline, a stored
  cursor must be the server's with the server's rows and no delivered mutation left in the stored outbox; then online
  it must converge again.
- `make test-ios-sync` (`scripts/ios-sync-it.sh`) runs `RealServerTests` against the real Go server and the dev Postgres
  (database `todopia_ios`, created when missing); the suite is skipped when `TP_SYNC_SERVER` is unset.
- **Known limits, shared with the web and Android** (kept on purpose; a change belongs to all three): a mutation the
  server keeps refusing without a verdict blocks the outbox behind it (each attempt backs off, nothing is skipped); the
  undo of a create is a PURGE (a hard delete, not a trip through the trash); an outbox entry whose disk write failed
  and whose process then died is lost with the in-memory outbox (the server never saw it).
- Left out (Android spec §5.1, as Kotlin): the device archive (ADR 0014), hide hooks, the durability signal, cross-tab
  guards. Secondary indexes (tasks by list, children, tags of a task) are the model's (`TPModel`'s store reader, built
  from `StoreChange`), as on Android.

# :sync

**What:** The sync engine (spec §5): confirmed / visible state per entity kind, the outbox, acked-awaiting-delta,
rebase, batch RESTORE / PURGE overlays, deltas, bootstrap replace, the transport (WebSocket + HTTP fallback) and
SQLite persistence over androidx.sqlite's `SQLiteDriver`. Pure Kotlin/JVM.

**Layer:** 2 (apps/android/layering.gradle.kts).
**May import:** :core, :proto, androidx.sqlite (interfaces; the bundled driver in tests only), OkHttp, coroutines.
**Must not import:** :auth, :ui, :model and above, any `android.*` class.

## Public API

- `Engine(config: EngineConfig, persistence: Persistence, network: SyncNetwork, main, io, timeSource, random, clock)`:
  `StoreReader` (`lists`, `tasks`, `tags`, `taskTags`, `attachments`, `settings`, `entitlement()`, `revision(kind)`,
  `addListener`), `mutate(mutations)`, `status: StateFlow<SyncStatus>`, `pending: StateFlow<Int>`,
  `held: StateFlow<Int>`, `addRejectListener`,
  `isConfirmed(kind, id)`, `isHydrated`, `suspend hydrate()`, `start()`, `stop()`, `setForeground(Boolean)`,
  `onConnectivity(Boolean)`, `onNetworkChanged()`, `suspend flush()`, `suspend wipe()`, `suspend close()`,
  `suspend awaitIdle(timeout: Duration): Boolean`.
- `EngineConfig(baseUrl, workspaceId, userId, token: TokenProvider)`; `SyncNetwork(webSockets, http)`;
  `OkHttpNetwork.create(client)`; `SqlitePersistence(driver, fileName, io, coalesceMs = 16, onError = {})`; `SyncRequest(method, url, headers, body, headersTimeoutMs = 0)`.
- `Rebase.rebase(confirmed, pending)`, `Kind`, `Row`, `StoreChange`, `Rejection`, `SyncStatus`, `PROTOCOL_VERSION` (9).
- `Access(plan, accessUntil, renews, paymentFailed, canEdit, trialDaysLeft, billing)` and
  `accessOf(row: Entitlement?, now: Instant)` (billing spec §5.4, ADR 0064).

## Ports

| Kotlin | Web / server |
|---|---|
| `Rebase.kt`, `Masks.kt`, `Rows.kt`, `Kind.kt` | `web/src/lib/sync/rebase.ts` (`rebase`, `KINDS`; the mask tables the web derives from the schema) |
| `Access.kt` | `web/src/lib/sync/access.ts` |
| `Outbox.kt` | `web/src/lib/sync/outbox.ts` |
| `SyncState.kt` | the state machine of `web/src/lib/sync/engine.ts` (`mutate`, `#overlay`, `#onDelta`, `#onPushResult`, `#applySnapshot`, `#hydrate`) |
| `Engine.kt` | the wiring of `engine.ts` (`#pump`, `#nextBatch`, `#refreshStatus`, the transport handlers) |
| `Transport.kt`, `Network.kt`, `OkHttpNetwork.kt` | `web/src/lib/sync/transport.ts`; `server/internal/api/syncapi/{ws.go,http.go}` for the wire |
| `Persistence.kt`, `SqlitePersistence.kt` | the seam of `web/src/lib/sync/persistence.ts`, schema of spec §5.3 |
| tests `AccessTest.kt`, `EngineBillingTest.kt` | `web/src/lib/sync/access.test.ts`, `engine.billing.svelte.test.ts` |
| tests `FakeServer.kt`, `SimNet.kt`, `ConvergenceTest.kt` | `server/internal/sync/simclient_test.go`, `web/test/sync-harness.ts`, `web/test/sync-e2e/convergence.test.ts` |

## Invariants

- **Main-thread confined.** Every public member of `Engine` runs on its `main` dispatcher (pass
  `Dispatchers.Main.immediate`); listeners fire there. Hydrate loads and rebases on `io` into a fresh `SyncState`
  and swaps it in on main; socket frames are decoded on OkHttp's thread and posted; snapshots and pulls decode on
  `io`; SQLite runs on `io` under one mutex. Nothing blocks main on the disk or the network.
- **`mutate` is synchronous**: validate (throws before anything applies), outbox, recompute, emit, pump. A push is
  launched `UNDISPATCHED`, so the frame is sent in the same call, as on the web.
- **Rebase semantics are the web's**: CREATE replaces, UPDATE copies masked top-level fields (an unset patch value
  clears; unknown paths are ignored; skipped on a trashed row and on the immutable kinds `task_tag`, `attachment`),
  DELETE stamps `deleted_at` from the UUIDv7 time of `client_mut_id`, RESTORE needs the row's batch, PURGE removes.
- **Timers are coroutine delays** on the engine's scope: tests drive them with `kotlinx-coroutines-test` virtual time
  (`StandardTestDispatcher` for both dispatchers, `testScheduler.timeSource`). No wall clock is read except by
  `Ids.uuidv7()` and the access check's `clock` (the `Engine` parameter, `Instant::now` by default; tests pass a
  fixed one).
- **Held mutations (ADR 0064).** A PAYMENT_REQUIRED result keeps its mutation in the outbox (persisted, in order)
  and in the overlay, marked held (`SyncState.held`): no rollback, no `Rejection`, counted in `pending` and in
  `held`. While anything is held only settings mutations that are not held themselves are sent (the web's
  `settingsOnly`): every data mutation waits behind the held ones, in order, so an UPDATE of a held CREATE or a
  subtask of a held parent never reaches the server first. The "no verdict → back off" rule ignores held entries.
  Held is cleared, and the outbox pumped, when a snapshot that carries the entitlement row, or a delta that carries
  it (not a PURGE), leaves a row for which `accessOf(row, clock())` can edit; no row (billing off) releases nothing.
  It is also cleared on a new link (one resend per link: a stale row may be wrong; the server decides). Held is not
  persisted: after a restart the first push learns it again.
- **The database holds one account.** `ReplaceWorkspace` replaces every entity row; sign-out is `wipe()`. A
  `user_version` other than `SqlitePersistence.SCHEMA_VERSION` (a downgrade) drops the tables; the engine
  re-bootstraps.

## Non-obvious facts

- Wire messages are immutable: rebase never clones, and an entry of the confirmed map is returned as the visible row
  when nothing is pending (no allocation per recompute).
- `Masks.kt` must list every field of `List`, `Task`, `Tag`, `UserSettings`; `MasksTest` parses
  `proto/todopia/sync/v1/entities.proto` and fails when a field is missing, and checks each path copies its own
  field. A proto field addition changes this file in the same change.
- A bootstrap replace recomputes every row that was visible, not only the confirmed ones, and the entities whose acked
  mutations it prunes. The web recomputes only the previously confirmed ids, so a row shown only by an acked CREATE
  that the server purged before the delta came stays on screen there (found by `ConvergenceTest`, seed 2;
  `EngineTest.aBootstrapReplaceDropsARowShownOnlyByAnAckedCreateTheServerNoLongerHas`).
- OkHttp sees the status of a refused upgrade, so 401 / 403 / 404 (and 426) halt on the WebSocket path too; a browser
  only learns them from an HTTP request. Close 4401 is `SessionLost`, 1008 "forbidden" is `Forbidden(403)`.
- Android additions to the transport: `setForeground(false)` arms a 30 s timer, after which the link closes as soon as
  nothing is pending (outbox, acked-awaiting, push in flight); a `mutate` while paused reconnects to deliver and the
  link closes again after its change came back; `setForeground(true)` reconnects: after a pause, and also when the
  link died in the background and is waiting out a backoff or polling in the HTTP fallback — it resets the failure
  count and the backoff and opens a WebSocket at once (a live link or a WebSocket attempt under way is kept). Android
  15+ (the background firewall chain) and OEM freezers cut a background app's network and destroy its sockets ~5 s
  later, so every retry there fails; without this a web edit reached a phone back on screen only when that backoff
  ended (~10 s, seen on a Xiaomi with Android 16, 2026-12-10; `TransportTest.foreground*`). `onConnectivity(false)` drops the
  link at once (status `Offline`); `onConnectivity(true)` retries without backoff.
- `SyncStatus.CatchingUp` is the web's `syncing`: connected and either catching up or delivering pending changes.
  Only sendable work is pending there: while anything is held, that is the non-held settings mutations plus the acked
  and in-flight work. With only held entries and the data mutations parked behind them left, the status is `Synced`,
  the background pause closes the link, and `awaitIdle` returns false at once.
- The HTTP fallback calls `TransportHandlers.open()` before every poll of one session; only an `open()` after the
  link was closed counts as a new link (clears held), so a poll never resends them.
- A PAYMENT_REQUIRED result that arrives after the delta that unlocked the account stays held until the next link
  or entitlement change (the web does the same).
- Protocol 8 (the external calendar kinds) was skipped: this client does not port them; their changes are skipped
  as unknown kinds. A new kind changes `Kind.SNAPSHOT_SHAPE`, so the first start of a new build re-bootstraps.
- `RealServerTest.expiredAccountHoldsThenSyncs` sets the second account's access with the server's dev-only
  `worker dev-billing-set --email <e> --access-until <RFC3339|none>` (`TP_SYNC_IT_WORKER`, exported by
  scripts/android-sync-it.sh).
- `ConvergenceTest` runs 250 seeded simulations (3–4 engines, 600 steps) in about 10 s and prints what it exercised.
  `TP_SEED=<seed> ./gradlew --no-daemon :sync:test --tests "*ConvergenceTest*"` replays one (the test JVM inherits
  the daemon's environment). Its ids are deterministic (`TestIds`), so a seed replays exactly.
- `wipe()` and `close()` release the `SqlitePersistence` (the connection is closed, the writer's scope cancelled) and
  close the engine; `wipe()` deletes every workspace's rows, outbox and meta. Both are idempotent after each other.
- `awaitIdle(timeout)` (for a background job that started the engine to push what a widget, a notification action or
  the capture queue changed) hydrates, then suspends until `pending` is 0 (every outbox entry acknowledged or
  rejected), flushes the persistence and returns true; false on the timeout, at a halt (`SessionLost`, `Forbidden`,
  `UpgradeRequired`: nothing can be delivered until the next `start()`) or when closed with work left.
- `onNetworkChanged()` (Wi-Fi to cellular: `onAvailable` may come without `onLost`, and the old socket is dead without
  a close) restarts an open link at once, no backoff, not counted as a failure; a no-op while stopped, paused in the
  background or offline.
- A failed SQLite write never leaves the stored cursor ahead of the stored rows: the batch is put back in front of the
  queue and retried with backoff (250 ms doubling, `MAX_ATTEMPTS` = 5); then it is dropped, the stored `cursor:` /
  `kinds:` meta is deleted (the next start bootstraps) and no cursor is written until a bootstrap
  (`ReplaceWorkspace`) replaces every row. `close()` gives up the same way when its last flush fails.
- The HTTP timeout (30 s) covers the response headers only, as the web's timer cleared when `fetch` resolves:
  `SyncRequest.headersTimeoutMs`, enforced by the `SyncHttp` implementation (`OkHttpSyncHttp` disarms it in
  `onResponse`); the body read is bounded by the client's per-read timeout.
- **Failures it already survived are now reported** (`:core` `Faults`, reliability spec §B): a store or reject
  listener that throws (`sync.listener`, `sync.rejectListener`; the engine goes on), a hydrate that fails in `start()`
  (`sync.hydrate`; offline), a link session that ends on anything but an `IOException` (`sync.link`: a frame that cannot
  be applied is a bug that backoff only hides). The app passes `SqlitePersistence(onError)` → `sync.persistence`.
- Left out (spec §5.1): the device archive (ADR 0014), hide hooks, durability signal, cross-tab guards (tombstone rev
  guards, `archiveGen`).

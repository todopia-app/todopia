// Port of web/src/lib/sync/engine.ts (with SyncState.kt): the wiring of the state machine to persistence, the
// transport and the listeners. The archive (ADR 0014), the hide hooks and the cross-tab guards are left out.
package com.todopia.sync

import com.todopia.core.Faults
import com.todopia.core.Ids
import java.time.Instant
import kotlin.random.Random
import kotlin.time.Duration
import kotlin.time.TimeSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import todopia.sync.v1.Attachment
import todopia.sync.v1.Delta
import todopia.sync.v1.Entitlement
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Hello
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Mutation
import todopia.sync.v1.Push
import todopia.sync.v1.Subscription
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

/** Who and where: the signed-in user's workspace on a server. */
class EngineConfig(
    val baseUrl: String,
    val workspaceId: String,
    /** The signed-in user: [Engine.settings] is this user's row. */
    val userId: String,
    val token: TokenProvider
)

// Batch limits (the web's MAX_PUSH_MUTATIONS / MAX_PUSH_BYTES); per-mutation framing overhead is a tag plus a varint.
internal const val MAX_PUSH_MUTATIONS = 100
internal const val MAX_PUSH_BYTES = 1 shl 20
private const val FRAME_OVERHEAD = 64
private const val MUTATION_OVERHEAD = 6

/**
 * The local-first store and its sync (spec §5.1). Every public member is main-thread confined: [main] is the thread
 * that reads and writes the store (pass `Dispatchers.Main.immediate`); [io] runs the disk and decoding. Nothing here
 * blocks [main] on the disk or the network. Listeners fire on [main]. One engine per signed-in session: after [wipe]
 * it is closed (mutations are ignored); make a new one for the next account. [clock] is the wall clock of the access
 * check (the entitlement's `access_until`, ADR 0064): the only one the engine reads.
 */
class Engine(
    private val config: EngineConfig,
    private val persistence: Persistence,
    network: SyncNetwork,
    private val main: CoroutineDispatcher,
    private val io: CoroutineDispatcher,
    timeSource: TimeSource = TimeSource.Monotonic,
    random: Random = Random.Default,
    private val clock: () -> Instant = Instant::now
) : StoreReader {
    private val ws = config.workspaceId
    private val scope = CoroutineScope(SupervisorJob() + main)
    private var state = SyncState(ws, persistence::queue)
    private var hydrating: Deferred<Unit>? = null
    private var hydrated = false

    /** Tests: the state machine. */
    internal val syncState: SyncState get() = state

    /** True once [hydrate] swapped the stored state in. */
    val isHydrated: Boolean get() = hydrated

    @Volatile
    private var closed = false
    private var wantRunning = false
    private var clientId = ""
    private var link = LinkStatus.OFFLINE
    private var halted: SyncStatus? = null
    private var linkOpen = false
    private var inflight = 0
    private var pushSeq = 0
    private var linkEpoch = 0
    private val revisions = LongArray(Kind.entries.size)
    private val listeners = ArrayList<(StoreChange) -> Unit>()
    private val rejectListeners = ArrayList<(Rejection) -> Unit>()
    private val _status = MutableStateFlow<SyncStatus>(SyncStatus.Offline)
    private val _pending = MutableStateFlow(0)
    private val _held = MutableStateFlow(0)

    /** What [nextBatch] would still send (see [sendableCount]); read by [awaitIdle]. */
    private val sendableFlow = MutableStateFlow(0)
    private val origin = timeSource.markNow()

    private val transport =
        Transport(
            TransportConfig(config.baseUrl, ws, config.token),
            network,
            Handlers(),
            scope,
            io,
            { origin.elapsedNow().inWholeMilliseconds },
            random
        )

    /** The sync status (refined by the pending work: [SyncStatus.Synced] only when nothing is pending). */
    val status: StateFlow<SyncStatus> = _status.asStateFlow()

    /**
     * Mutations made on this device that the server has not acknowledged (the outbox, a push in flight included):
     * what signing out would lose.
     */
    val pending: StateFlow<Int> = _pending.asStateFlow()

    /**
     * The part of [pending] the server refused with PAYMENT_REQUIRED (ADR 0064): kept in the outbox and on screen, not
     * sent until the account's entitlement says it can edit again or a new link asks the server once more. Not
     * persisted: after a restart the first push learns it again. For the "N changes are waiting" notice.
     */
    val held: StateFlow<Int> = _held.asStateFlow()

    // ---- StoreReader ----

    @Suppress("UNCHECKED_CAST")
    private fun <T> visible(kind: Kind): Map<String, T> = state.store(kind).visible as Map<String, T>

    override val lists: Map<String, PbList> get() = visible(Kind.LIST)
    override val tasks: Map<String, Task> get() = visible(Kind.TASK)
    override val tags: Map<String, Tag> get() = visible(Kind.TAG)
    override val taskTags: Map<String, TaskTag> get() = visible(Kind.TASK_TAG)
    override val attachments: Map<String, Attachment> get() = visible(Kind.ATTACHMENT)

    override val settings: UserSettings?
        get() = visible<UserSettings>(Kind.USER_SETTINGS).values.firstOrNull { it.user_id == config.userId }

    override fun entitlement(): Entitlement? =
        visible<Entitlement>(Kind.ENTITLEMENT).values.firstOrNull { it.user_id == config.userId }

    override fun revision(kind: Kind): Long = revisions[kind.ordinal]

    override fun addListener(listener: (StoreChange) -> Unit): AutoCloseable {
        listeners.add(listener)
        return AutoCloseable { listeners.remove(listener) }
    }

    /** Called once per rejected mutation, after its rollback and before the change it caused is reported. */
    fun addRejectListener(listener: (Rejection) -> Unit): AutoCloseable {
        rejectListeners.add(listener)
        return AutoCloseable { rejectListeners.remove(listener) }
    }

    /**
     * True when the server has the row: it is confirmed, or this device's CREATE of it was acknowledged and its
     * change is still to come. False for a local CREATE only (sent or not) and for an unknown id.
     */
    fun isConfirmed(kind: Kind, id: String): Boolean = state.isConfirmed(kind, id)

    // ---- lifecycle ----

    /**
     * Load SQLite (decoded off main) and swap it in on main. Idempotent: later calls wait for the first. The store
     * is empty until it returns; [mutate] requires it.
     */
    suspend fun hydrate() {
        val d = withContext(main) { hydrating ?: scope.async { load() }.also { hydrating = it } }
        d.await()
    }

    private suspend fun load() {
        val loaded = persistence.load(ws)
        val fresh = withContext(io) { SyncState(ws, persistence::queue).also { it.hydrate(loaded) } }
        if (closed) return
        state = fresh
        clientId = loaded.meta[Meta.CLIENT_ID]?.takeIf { it.isNotEmpty() }
            ?: Ids.uuidv7().also { persistence.queue(PersistOp.PutMeta(Meta.CLIENT_ID, it)) }
        hydrated = true
        refreshStatus()
        emitChanges()
    }

    /** Hydrate if needed, then connect. After a halt ([SyncStatus.SessionLost] and the others) it resumes. */
    fun start() {
        if (closed) return
        wantRunning = true
        halted = null
        refreshStatus()
        scope.launch {
            try {
                hydrate()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Faults.report("sync.hydrate", e)
                return@launch // an unreadable database: stay offline
            }
            if (wantRunning && !closed) transport.start()
        }
    }

    /** Disconnect. The store keeps working offline; [start] connects again. */
    fun stop() {
        wantRunning = false
        transport.stop()
        linkOpen = false
        link = LinkStatus.OFFLINE
        refreshStatus()
    }

    /** Spec §5.2: after 30 s in the background with nothing pending the link closes; foreground reconnects. */
    fun setForeground(foreground: Boolean) = transport.setForeground(foreground)

    /** The device's connectivity changed: regained retries at once, lost drops the link. */
    fun onConnectivity(available: Boolean) = transport.onConnectivity(available)

    /**
     * The default network changed (Wi-Fi to cellular): the open link may be dead without any signal, so it is dropped
     * and reopened at once (no backoff). A no-op while stopped, paused in the background or offline.
     */
    fun onNetworkChanged() = transport.onNetworkChanged()

    /** Persist everything queued (`onStop`, `onTrimMemory`). */
    suspend fun flush() = persistence.flush()

    /**
     * Sign-out: disconnect, drop every row and the outbox of every workspace, in memory and on disk, then release
     * the database. The engine is closed after it.
     */
    suspend fun wipe() {
        withContext(main) {
            shutDown()
            state.wipe()
            refreshStatus()
            emitChanges()
        }
        try {
            persistence.wipe()
        } finally {
            release()
        }
    }

    /**
     * Disconnect, persist what is queued and release the database (an account switch, the end of a session). The
     * engine is closed after it: mutations are ignored. Safe to call twice and after [wipe].
     */
    suspend fun close() {
        withContext(main) {
            if (closed) return@withContext
            shutDown()
            refreshStatus()
        }
        release()
    }

    private fun shutDown() {
        closed = true
        wantRunning = false
        transport.stop()
        linkOpen = false
    }

    private suspend fun release() {
        try {
            persistence.close()
        } finally {
            scope.cancel()
        }
    }

    /**
     * Suspend until every local mutation is delivered (the outbox is empty: each was acknowledged or rejected) and
     * on disk, or [timeout] passes. Hydrates first (an unhydrated engine knows nothing of the stored outbox). For a
     * background job that [start]ed the engine to push what a widget, a notification action or the capture queue
     * changed. Returns true when everything is delivered; false on a timeout, or at once when a halt
     * ([SyncStatus.SessionLost], [SyncStatus.Forbidden], [SyncStatus.UpgradeRequired]) makes delivery impossible
     * until the next [start], when nothing left is sendable (everything left is [held] or waits behind a held one), or
     * when the engine is closed with work left.
     */
    suspend fun awaitIdle(timeout: Duration): Boolean {
        hydrate()
        val delivered =
            withTimeoutOrNull(timeout) {
                combine(_pending, sendableFlow, _status) { n, k, s -> n == 0 || k == 0 || s.isHalt || closed }
                    .first { it }
                _pending.value == 0
            } ?: false
        if (delivered) persistence.flush()
        return delivered
    }

    /**
     * Apply at once, persist, and queue for the server. Synchronous; never waits on the network. Throws (before
     * anything applies) on a programmer error: called before [hydrate], a missing `client_mut_id` or `id`, a
     * duplicate `client_mut_id`, no op, or a patch whose kind contradicts `entity`. Ignored after [wipe]. A RESTORE or
     * PURGE with a `trash_batch_id` acts on the whole batch rooted at its entity (ADR 0016).
     */
    fun mutate(mutations: List<Mutation>) {
        if (closed) return
        check(hydrated) { "mutate() requires a hydrated engine (await hydrate())" }
        state.mutate(mutations)
        refreshStatus()
        emitChanges()
        pump()
        transport.wakeForPending()
    }

    // ---- helpers ----

    /**
     * How many outbox entries [nextBatch] would send (its size limits aside): all of them, or while anything is held
     * only the settings mutations that are not held themselves. O(outbox) only while something is held.
     */
    private fun sendableCount(): Int {
        if (state.held.isEmpty()) return state.outbox.size
        return state.outbox.all().count { sendableWhileHeld(it) }
    }

    private fun sendableWhileHeld(m: Mutation): Boolean =
        m.entity == EntityKind.ENTITY_KIND_USER_SETTINGS && m.client_mut_id !in state.held

    // Held entries, and the data mutations waiting behind them, are not pending work: nothing will send them on this
    // link, so they neither keep the status at CatchingUp nor the link open in the background.
    private fun hasPending(): Boolean = hasPending(sendableCount())

    private fun hasPending(sendable: Int): Boolean = sendable > 0 || state.ackedCount > 0 || inflight != 0

    /**
     * Synced = connected AND caught up AND nothing left to deliver (outbox, acked-awaiting-delta and the push in
     * flight all empty); otherwise CatchingUp while connected. A halt shows until [start].
     */
    private fun refreshStatus() {
        _pending.value = state.outbox.size
        _held.value = state.held.size
        val sendable = sendableCount()
        sendableFlow.value = sendable
        val busy = hasPending(sendable)
        val s =
            when {
                closed -> SyncStatus.Offline

                halted != null -> halted

                else ->
                    when (link) {
                        LinkStatus.OFFLINE -> SyncStatus.Offline
                        LinkStatus.CONNECTING -> SyncStatus.Connecting
                        LinkStatus.SYNCING -> SyncStatus.CatchingUp
                        LinkStatus.SYNCED -> if (busy) SyncStatus.CatchingUp else SyncStatus.Synced
                    }
            }
        if (s != null && _status.value != s) _status.value = s
        if (!closed && !busy) transport.maybePause()
    }

    private fun emitChanges() {
        val c = state.drainChanges() ?: return
        for (k in c.ids.keys) revisions[k.ordinal]++
        for (l in listeners.toList()) {
            try {
                l(c)
            } catch (e: Exception) {
                // a faulty listener must not break the engine; it is recorded (spec 2026-11-23 reliability §B)
                Faults.isolate("sync.listener", e)
            }
        }
    }

    private fun nextBatch(): List<Mutation> {
        val batch = ArrayList<Mutation>()
        var bytes = FRAME_OVERHEAD
        // While anything is held (PAYMENT_REQUIRED, ADR 0064) only settings mutations go: the server applies them
        // without access, none depends on a data mutation, and every data mutation waits behind the held ones, in
        // order (an UPDATE of a held CREATE sent first would be rejected and rolled back).
        val settingsOnly = state.held.isNotEmpty()
        for (m in state.outbox.all()) {
            if (settingsOnly && !sendableWhileHeld(m)) continue
            if (batch.size >= MAX_PUSH_MUTATIONS) break
            val size = Mutation.ADAPTER.encodedSize(m) + MUTATION_OVERHEAD
            // A single oversized mutation still goes out alone; the server accepts frames up to 16 MiB.
            if (batch.isNotEmpty() && bytes + size > MAX_PUSH_BYTES) break
            batch.add(m)
            bytes += size
        }
        return batch
    }

    /** At most one push in flight; the next one is sent when its result arrives. */
    private fun pump() {
        if (!linkOpen || inflight != 0 || closed) return
        val batch = nextBatch()
        if (batch.isEmpty()) return
        val token = ++pushSeq
        val epoch = linkEpoch
        inflight = token
        refreshStatus()
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            val r =
                try {
                    transport.push(Push(workspace_id = ws, mutations = batch))
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    null
                }
            if (closed) return@launch
            inflight = 0
            if (r != null) {
                val rejects = state.onPushResult(r)
                _pending.value = state.outbox.size // before a reject listener reads `pending`
                for (info in rejects) {
                    for (l in rejectListeners.toList()) {
                        try {
                            l(info)
                        } catch (e: Exception) {
                            // a faulty listener must not break the engine
                            Faults.isolate("sync.rejectListener", e)
                        }
                    }
                }
                // An answer that leaves a mutation without a verdict is a failure: back off, no tight resend loop. A
                // held one (PAYMENT_REQUIRED) had its verdict.
                val unanswered = batch.any { state.outbox.has(it.client_mut_id) && it.client_mut_id !in state.held }
                if (unanswered) transport.fail() else pump()
                refreshStatus()
                emitChanges()
            } else {
                // Link lost, POST failed or aborted: the entries stay in the outbox and are resent on the next link
                // (the server dedupes). Rejected after a newer link opened: nobody else will send them now.
                if (epoch != linkEpoch) pump()
                refreshStatus()
            }
        }
    }

    /**
     * The held mutations go out again once the account's entitlement row says it can edit (a payment landed). Called
     * after a snapshot that carries the row and after a delta that carries it (not a PURGE), not on every delta: a
     * stale "can edit" row (a device clock behind the server's) resends at most once per entitlement change or link.
     * No row reads as "can edit" (billing off) but releases nothing: the server decides again on the next link.
     */
    private fun releaseHeldIfWritable() {
        if (state.held.isEmpty()) return
        val row = entitlement() ?: return
        if (!accessOf(row, clock()).canEdit) return
        state.held.clear()
        refreshStatus()
        pump()
    }

    private inner class Handlers : TransportHandlers {
        override suspend fun prepare() {
            if (!state.needsBootstrap) return
            val snap = transport.bootstrap()
            if (closed) return
            state.applySnapshot(snap)
            refreshStatus()
            emitChanges()
            if (snap.entitlements.isNotEmpty()) releaseHeldIfWritable()
        }

        override fun hello(): Hello = Hello(
            protocol_version = PROTOCOL_VERSION,
            client_id = clientId,
            subscriptions = listOf(Subscription(workspace_id = ws, since = state.cursor))
        )

        override fun cursor(): Long = state.cursor

        override fun status(s: LinkStatus) {
            link = s
            refreshStatus()
        }

        override fun open() {
            // A new link asks the server once more about the held mutations (a stale row may say "cannot edit"); the
            // HTTP fallback calls open() before every poll of one session, which is not a new link.
            val fresh = !linkOpen
            linkOpen = true
            linkEpoch++
            if (fresh && state.held.isNotEmpty()) {
                state.held.clear()
                refreshStatus()
            }
            pump()
        }

        override fun close() {
            linkOpen = false
        }

        override fun delta(d: Delta) {
            when (state.onDelta(d)) {
                DeltaOutcome.GAP -> transport.restart()

                DeltaOutcome.APPLIED -> {
                    refreshStatus()
                    emitChanges()
                    if (d.changes.any { it.entitlement != null }) releaseHeldIfWritable()
                }

                DeltaOutcome.IGNORED -> Unit
            }
        }

        override fun reset() {
            state.needsBootstrap = true
        }

        override fun upgradeRequired(minProtocolVersion: Int) {
            halted = SyncStatus.UpgradeRequired(minProtocolVersion)
            refreshStatus()
        }

        override fun authError() {
            halted = SyncStatus.SessionLost
            refreshStatus()
        }

        override fun accessError(status: Int) {
            halted = SyncStatus.Forbidden(status)
            refreshStatus()
        }

        override fun hasPending(): Boolean = this@Engine.hasPending()
    }
}

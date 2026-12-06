// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/Engine.kt (web/src/lib/sync/engine.ts, with
// SyncState.swift): the wiring of the state machine to persistence, the transport and the listeners. The archive
// (ADR 0014), the hide hooks and the cross-tab guards are left out.
import Foundation
public import TPProto
import TPCore

/// Who and where: the signed-in user's workspace on a server.
public struct EngineConfig: Sendable {
    public let baseURL: String
    public let workspaceID: String
    /// The signed-in user: `Engine.settings` is this user's row.
    public let userID: String
    /// The session's bearer token, read before every request (a sign-out takes effect at once). Any thread.
    public let token: @Sendable () -> String?

    public init(baseURL: String, workspaceID: String, userID: String, token: @escaping @Sendable () -> String?) {
        self.baseURL = baseURL
        self.workspaceID = workspaceID
        self.userID = userID
        self.token = token
    }
}

// Batch limits (the web's MAX_PUSH_MUTATIONS / MAX_PUSH_BYTES); per-mutation framing overhead is a tag plus a varint.
let maxPushMutations = 100
let maxPushBytes = 1 << 20
private let frameOverhead = 64
private let mutationOverhead = 6

/// The local-first store and its sync (Android spec §5.1). Main-actor confined: every member reads and writes the
/// store on the main actor; the disk and the decoding run elsewhere, so nothing here waits on the disk or the network.
/// Listeners fire on the main actor. One engine per signed-in session: after `wipe` or `close` it is closed (mutations
/// are ignored); make a new one for the next account.
@MainActor
public final class Engine: StoreReader {
    private let config: EngineConfig
    private let ws: String
    private let persistence: any Persistence
    private let scheduler: any SyncScheduler
    private let connectivity: (any Connectivity)?
    private var state: SyncState
    private var hydrating: Task<Void, any Error>?
    private var starting: Task<Void, Never>?

    /// True once `hydrate` swapped the stored state in.
    public private(set) var isHydrated = false

    private var closed = false
    private var wantRunning = false
    private var clientID = ""
    private var link: LinkStatus = .offline
    private var halted: SyncStatus?
    private var linkOpen = false
    private var inflight = 0
    private var pushSeq = 0
    private var linkEpoch = 0
    private var revisions = [Int](repeating: 0, count: Kind.allCases.count)
    private var listeners = Listeners<StoreChange>()
    private var rejectListeners = Listeners<Rejection>()
    private var syncListeners = Listeners<SyncStatus>()
    private var idleWaiters: [IdleWaiter] = []
    private let handlers = EngineHandlers()
    private let transport: Transport

    /// The sync status (refined by the pending work: `.synced` only when nothing is pending).
    public private(set) var status: SyncStatus = .offline

    /// Mutations made on this device that the server has not acknowledged (the outbox, a push in flight included):
    /// what signing out would lose.
    public private(set) var pending = 0

    /// - Parameters:
    ///   - scheduler: the main-actor queue and clock of every timer (virtual in tests).
    ///   - connectivity: reports the device's network; regained retries at once, lost drops the link.
    ///   - random: the backoff jitter, uniform in [0, 1).
    public init(
        config: EngineConfig,
        persistence: any Persistence,
        network: SyncNetwork,
        scheduler: any SyncScheduler = MainScheduler.shared,
        connectivity: (any Connectivity)? = nil,
        random: @escaping () -> Double = { Double.random(in: 0..<1) }
    ) {
        self.config = config
        ws = config.workspaceID
        self.persistence = persistence
        self.scheduler = scheduler
        self.connectivity = connectivity
        transport = Transport(
            config: TransportConfig(baseURL: config.baseURL, workspaceID: config.workspaceID, token: config.token),
            network: network,
            handlers: handlers,
            scheduler: scheduler,
            random: random
        )
        let p = persistence
        state = SyncState(workspaceID: config.workspaceID, persist: { p.queue(contentsOf: $0) })
        handlers.engine = self
        connectivity?.start { [weak self, scheduler] event in
            scheduler.post { self?.onConnectivityEvent(event) }
        }
    }

    /// An engine dropped without `close()` (a shell bug, a test) still stops its link: no socket outlives it and no
    /// timer reconnects for it. Its database is not flushed here (that needs `close()`).
    isolated deinit {
        transport.stop()
        connectivity?.stop()
        hydrating?.cancel()
        starting?.cancel()
    }

    /// Tests: the state machine.
    var syncState: SyncState { state }

    // MARK: StoreReader

    public var lists: [String: PbList] { state.lists.visible }
    public var tasks: [String: PbTask] { state.tasks.visible }
    public var tags: [String: PbTag] { state.tags.visible }
    public var taskTags: [String: PbTaskTag] { state.taskTags.visible }
    public var attachments: [String: PbAttachment] { state.attachments.visible }

    public var settings: PbUserSettings? {
        state.settings.visible.values.first { $0.userID == config.userID }
    }

    public func revision(_ kind: Kind) -> Int { revisions[kind.ordinal] }

    public func addListener(_ listener: @escaping @MainActor (StoreChange) -> Void) -> ListenerToken {
        let id = listeners.add(listener)
        return ListenerToken { [weak self] in self?.listeners.remove(id) }
    }

    /// Called once per rejected mutation, after its rollback and before the change it caused is reported.
    public func addRejectListener(_ listener: @escaping @MainActor (Rejection) -> Void) -> ListenerToken {
        let id = rejectListeners.add(listener)
        return ListenerToken { [weak self] in self?.rejectListeners.remove(id) }
    }

    /// Called when `status` or `pending` changes (Kotlin's two `StateFlow`s); read both from the engine.
    public func addSyncListener(_ listener: @escaping @MainActor (SyncStatus) -> Void) -> ListenerToken {
        let id = syncListeners.add(listener)
        return ListenerToken { [weak self] in self?.syncListeners.remove(id) }
    }

    /// True when the server has the row: it is confirmed, or this device's CREATE of it was acknowledged and its change
    /// is still to come. False for a local CREATE only (sent or not) and for an unknown id.
    public func isConfirmed(_ kind: Kind, _ id: String) -> Bool { state.isConfirmed(kind, id) }

    // MARK: lifecycle

    /// Load SQLite (read and decoded off the main actor) and swap it in on the main actor. Idempotent: later calls wait
    /// for the first. The store is empty until it returns; `mutate` requires it. Once the engine is closed it returns
    /// without reading (the database is released), and a load that the close overtook is dropped without an error.
    public func hydrate() async throws {
        if let h = hydrating { return try await h.value }
        if closed { return }
        let t = Task { try await self.load() }
        hydrating = t
        try await t.value
    }

    private func load() async throws {
        if closed { return }
        let loaded: Loaded
        do {
            loaded = try await persistence.load(workspaceID: ws)
        } catch {
            if closed { return } // closed while reading: the error is the release's, not the store's
            throw error
        }
        let p = persistence
        let fresh = await Self.build(ws, loaded) { p.queue(contentsOf: $0) }
        if closed { return }
        state = fresh
        if let id = loaded.meta[Meta.clientID], !id.isEmpty {
            clientID = id
        } else {
            clientID = Ids.uuidv7()
            persistence.queue(.putMeta(key: Meta.clientID, value: clientID))
        }
        isHydrated = true
        refreshStatus()
        emitChanges()
    }

    /// Rebases the stored state into a fresh `SyncState` off the main actor; the caller takes it over.
    @concurrent
    private nonisolated static func build(
        _ ws: String,
        _ loaded: Loaded,
        _ persist: @escaping @Sendable ([PersistOp]) -> Void
    ) async -> sending SyncState {
        let s = SyncState(workspaceID: ws, persist: persist)
        s.hydrate(loaded)
        return s
    }

    /// Hydrate if needed, then connect. After a halt (`.sessionLost` and the others) it resumes.
    public func start() {
        if closed { return }
        wantRunning = true
        halted = nil
        refreshStatus()
        if isHydrated {
            _ = scheduler.schedule(afterMs: 0) { [weak self] in self?.connectIfWanted() }
            return
        }
        starting = Task { [weak self] in
            do {
                try await self?.hydrate()
            } catch {
                Faults.report(area: "sync.hydrate", error: error) // an unreadable database: stay offline
                return
            }
            self?.connectIfWanted()
        }
    }

    private func connectIfWanted() {
        if wantRunning, !closed { transport.start() }
    }

    /// Tests: waits for the hydrate a `start()` began.
    func awaitStarting() async { await starting?.value }

    /// Disconnect. The store keeps working offline; `start` connects again.
    public func stop() {
        wantRunning = false
        transport.stop()
        linkOpen = false
        link = .offline
        refreshStatus()
    }

    /// Android spec §5.2: after 30 s in the background with nothing pending the link closes; foreground reconnects.
    /// Going to the background with work pending, and coming back, also wakes the link (`Transport.nudge`): the backoff
    /// starts over and a socket that died during a suspension is replaced at once.
    public func setForeground(_ foreground: Bool) {
        transport.setForeground(foreground)
        if foreground || hasPending() { transport.nudge() }
    }

    /// The device's connectivity changed: regained retries at once, lost drops the link.
    public func onConnectivity(_ available: Bool) { transport.onConnectivity(available) }

    /// The default network changed (Wi-Fi to cellular): the open link may be dead without any signal, so it is dropped
    /// and reopened at once (no backoff). A no-op while stopped, paused in the background or offline.
    public func onNetworkChanged() { transport.onNetworkChanged() }

    private func onConnectivityEvent(_ e: ConnectivityEvent) {
        switch e {
        case .available(let available): onConnectivity(available)
        case .networkChanged: onNetworkChanged()
        }
    }

    /// Persist everything queued (the app going to the background).
    public func flush() async { await persistence.flush() }

    /// Sign-out: disconnect, drop every row and the outbox of every workspace, in memory and on disk, then release the
    /// database. The engine is closed after it.
    public func wipe() async throws {
        shutDown()
        state.wipe()
        refreshStatus()
        emitChanges()
        do {
            try await persistence.wipe()
        } catch {
            await release()
            throw error
        }
        await release()
    }

    /// Disconnect, persist what is queued and release the database (an account switch, the end of a session). The
    /// engine is closed after it: mutations are ignored. Safe to call twice and after `wipe`.
    public func close() async {
        if !closed {
            shutDown()
            refreshStatus()
        }
        await release()
    }

    private func shutDown() {
        closed = true
        wantRunning = false
        transport.stop()
        linkOpen = false
    }

    private func release() async {
        await persistence.close()
        hydrating?.cancel()
        starting?.cancel()
        connectivity?.stop()
    }

    /// Waits until every local mutation is delivered (the outbox is empty: each was acknowledged or rejected) and on
    /// disk, or `timeout` passes. Hydrates first (an unhydrated engine knows nothing of the stored outbox). For a
    /// background task that `start`ed the engine to push what a widget, a notification action or the capture queue
    /// changed. True when everything is delivered; false on a timeout, at once when a halt (`.sessionLost`,
    /// `.forbidden`, `.upgradeRequired`) makes delivery impossible until the next `start`, when the engine is closed
    /// with work left, or when the calling task is cancelled. Waiting wakes the link first (`Transport.nudge`).
    public func awaitIdle(timeout: Duration) async throws -> Bool {
        try await hydrate()
        let delivered: Bool
        if idleReached() {
            delivered = pending == 0
        } else {
            transport.nudge() // a background task's window is short: no backoff, no dead socket

            let w = IdleWaiter()
            delivered = await withTaskCancellationHandler {
                await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
                    w.continuation = c
                    if Task.isCancelled { return w.resolve(false) }
                    idleWaiters.append(w)
                    let ms = timeout.components.seconds * 1000 + timeout.components.attoseconds / 1_000_000_000_000_000
                    w.timer = scheduler.schedule(afterMs: ms) { [weak self] in
                        self?.idleWaiters.removeAll { $0 === w }
                        w.resolve(false)
                    }
                }
            } onCancel: { [scheduler] in
                scheduler.post { w.resolve(false) }
            }
            idleWaiters.removeAll { $0 === w }
        }
        if delivered { await persistence.flush() }
        return delivered
    }

    private func idleReached() -> Bool { pending == 0 || status.isHalt || closed }

    /// Tests: the `awaitIdle` calls waiting.
    var idleWaiterCount: Int { idleWaiters.count }

    /// Apply at once, persist, and queue for the server. Synchronous; never waits on the network. Throws (before
    /// anything applies) on a programmer error: called before `hydrate`, a missing `client_mut_id` or `id`, a duplicate
    /// `client_mut_id`, no op, or a patch whose kind contradicts `entity`. Ignored after `wipe` / `close`. A RESTORE or
    /// PURGE with a `trash_batch_id` acts on the whole batch rooted at its entity (ADR 0016).
    public func mutate(_ mutations: [PbMutation]) throws(MutationError) {
        if closed { return }
        guard isHydrated else { throw .notHydrated }
        try state.mutate(mutations)
        refreshStatus()
        emitChanges()
        pump()
        transport.wakeForPending()
    }

    // MARK: helpers

    private func hasPending() -> Bool { state.outbox.count > 0 || state.ackedCount > 0 || inflight != 0 }

    /// Synced = connected AND caught up AND nothing left to deliver (outbox, acked-awaiting-delta and the push in
    /// flight all empty); otherwise catching up while connected. A halt shows until `start`.
    private func refreshStatus() {
        let s: SyncStatus
        if closed {
            s = .offline
        } else if let halted {
            s = halted
        } else {
            switch link {
            case .offline: s = .offline
            case .connecting: s = .connecting
            case .syncing: s = .catchingUp
            case .synced: s = hasPending() ? .catchingUp : .synced
            }
        }
        let p = state.outbox.count
        if p != pending || s != status {
            pending = p
            status = s
            let l = syncListeners
            l.call(s)
        }
        if !closed, !hasPending() { transport.maybePause() }
        resolveIdleWaiters()
    }

    /// `pending` before a reject listener reads it (Kotlin's `_pending.value = …`).
    private func syncPending() {
        let p = state.outbox.count
        if p != pending {
            pending = p
            let l = syncListeners
            l.call(status)
        }
    }

    private func resolveIdleWaiters() {
        guard !idleWaiters.isEmpty, idleReached() else { return }
        let ws = idleWaiters
        idleWaiters = []
        let delivered = pending == 0
        for w in ws { w.resolve(delivered) }
    }

    private func emitChanges() {
        guard let c = state.drainChanges() else { return }
        for k in c.ids.keys { revisions[k.ordinal] += 1 }
        let l = listeners
        l.call(c)
    }

    private func nextBatch() -> [PbMutation] {
        var batch: [PbMutation] = []
        var bytes = frameOverhead
        state.outbox.forEachInOrder { m in
            if batch.count >= maxPushMutations { return false }
            let size = Wire.size(m) + mutationOverhead
            // A single oversized mutation still goes out alone; the server accepts frames up to 16 MiB.
            if !batch.isEmpty, bytes + size > maxPushBytes { return false }
            batch.append(m)
            bytes += size
            return true
        }
        return batch
    }

    /// At most one push in flight; the next one is sent when its result arrives.
    private func pump() {
        if !linkOpen || inflight != 0 || closed { return }
        let batch = nextBatch()
        if batch.isEmpty { return }
        pushSeq += 1
        let epoch = linkEpoch
        inflight = pushSeq
        refreshStatus()
        var p = PbPush()
        p.workspaceID = ws
        p.mutations = batch
        transport.push(p) { [weak self] result in self?.pushed(batch, epoch, result) }
    }

    private func pushed(_ batch: [PbMutation], _ epoch: Int, _ result: Result<PbPushResult, any Error>) {
        if closed { return }
        inflight = 0
        switch result {
        case .success(let r):
            let rejects = state.onPushResult(r)
            syncPending()
            let rl = rejectListeners
            for info in rejects { rl.call(info) }
            // An answer that leaves a mutation without a verdict is a failure: back off, no tight resend loop.
            if batch.contains(where: { state.outbox.has($0.clientMutID) }) { transport.fail() } else { pump() }
            refreshStatus()
            emitChanges()
        case .failure:
            // Link lost, POST failed or aborted: the entries stay in the outbox and are resent on the next link (the
            // server dedupes). Failed after a newer link opened: nobody else will send them now.
            if epoch != linkEpoch { pump() }
            refreshStatus()
        }
    }

    // MARK: the transport's handlers

    fileprivate func prepareLink(_ done: @escaping @MainActor (Result<Void, any Error>) -> Void) {
        if !state.needsBootstrap { return done(.success(())) }
        transport.bootstrap { [weak self] result in
            guard let self else { return }
            switch result {
            case .failure(let e):
                done(.failure(e))
            case .success(let snap):
                if !self.closed {
                    self.state.applySnapshot(snap)
                    self.refreshStatus()
                    self.emitChanges()
                }
                done(.success(()))
            }
        }
    }

    fileprivate func hello() -> PbHello {
        var sub = PbSubscription()
        sub.workspaceID = ws
        sub.since = state.cursor
        var h = PbHello()
        h.protocolVersion = UInt32(protocolVersion)
        h.clientID = clientID
        h.subscriptions = [sub]
        return h
    }

    fileprivate var cursor: UInt64 { state.cursor }

    fileprivate func linkStatus(_ s: LinkStatus) {
        link = s
        refreshStatus()
    }

    fileprivate func linkOpened() {
        linkOpen = true
        linkEpoch += 1
        pump()
    }

    fileprivate func linkClosed() { linkOpen = false }

    fileprivate func linkDelta(_ d: PbDelta) {
        switch state.onDelta(d) {
        case .gap:
            transport.resync() // counted toward the backoff
        case .applied:
            refreshStatus()
            emitChanges()
        case .ignored:
            break
        }
    }

    fileprivate func linkReset() { state.needsBootstrap = true }

    fileprivate func halt(_ s: SyncStatus) {
        halted = s
        refreshStatus()
    }

    fileprivate var hasPendingWork: Bool { hasPending() }
}

/// The transport's view of the engine (Kotlin's inner `Handlers`); weak, so the transport never keeps it alive.
@MainActor
private final class EngineHandlers: TransportHandlers {
    weak var engine: Engine?

    func prepare(_ done: @escaping @MainActor (Result<Void, any Error>) -> Void) {
        guard let engine else { return done(.failure(NetworkError("engine released"))) }
        engine.prepareLink(done)
    }

    func hello() -> PbHello { engine?.hello() ?? PbHello() }

    func cursor() -> UInt64 { engine?.cursor ?? 0 }

    func status(_ s: LinkStatus) { engine?.linkStatus(s) }

    func open() { engine?.linkOpened() }

    func close() { engine?.linkClosed() }

    func delta(_ d: PbDelta) { engine?.linkDelta(d) }

    func reset() { engine?.linkReset() }

    func upgradeRequired(_ minProtocolVersion: Int) { engine?.halt(.upgradeRequired(minProtocolVersion: minProtocolVersion)) }

    func authError() { engine?.halt(.sessionLost) }

    func accessError(_ status: Int) { engine?.halt(.forbidden(httpStatus: status)) }

    func hasPending() -> Bool { engine?.hasPendingWork ?? false }
}

/// Listeners in registration order. A call walks a copy (Kotlin's `toList()`): a listener added or removed by one of
/// them takes effect from the next call.
private struct Listeners<Value> {
    private var items: [(id: Int, fn: @MainActor (Value) -> Void)] = []
    private var next = 0

    mutating func add(_ fn: @escaping @MainActor (Value) -> Void) -> Int {
        next += 1
        items.append((next, fn))
        return next
    }

    mutating func remove(_ id: Int) { items.removeAll { $0.id == id } }

    @MainActor
    func call(_ v: Value) {
        for item in items { item.fn(v) }
    }
}

/// One `awaitIdle` call: resolved once, by idleness, its timeout or its task's cancellation.
@MainActor
private final class IdleWaiter {
    var continuation: CheckedContinuation<Bool, Never>?
    var timer: (any ScheduledAction)?

    func resolve(_ delivered: Bool) {
        timer?.cancel()
        timer = nil
        guard let c = continuation else { return }
        continuation = nil
        c.resume(returning: delivered)
    }
}

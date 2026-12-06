// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/Transport.kt (web/src/lib/sync/transport.ts, Android
// spec §5.2), plus the mobile background pause and connectivity callbacks. The Kotlin is a coroutine loop; here the
// same state machine is written as continuations on a `SyncScheduler` (each Kotlin suspension point is a callback that
// checks `live(g)` where the coroutine would have been cancelled), so tests drive every timer on virtual time.
import Foundation
public import TPProto
import TPCore

/// The wire protocol version this client speaks (7: list covers, the NONE task cover; 6: won't do, ADR 0035). Sent in
/// Hello and as `X-TP-Protocol`. Android's version: the server's minimum is 7, and version 8's external-calendar kinds
/// are skipped as unknown kinds.
public let protocolVersion = 7

/// Android spec §5.2 (the web's constants). All durations in milliseconds.
enum Timing {
    static let ping: Int64 = 25_000
    static let deadAfter: Int64 = 60_000
    static let connectTimeout: Int64 = 10_000
    static let pushTimeout: Int64 = 60_000
    static let stableAfter: Int64 = 10_000
    static let poll: Int64 = 5_000
    static let fallbackAfter = 3
    static let wsRetryInFallback: Int64 = 60_000
    static let offlineRecheck: Int64 = 30_000
    static let httpTimeout: Int64 = 30_000
    /// Mobile: the socket closes after this long in the background with nothing pending (spec §5.2).
    static let backgroundPause: Int64 = 30_000
}

/// Server close code for a revoked session; handled like an HTTP 401.
let closeUnauthenticated = 4401

/// `min(30 s, 500 ms · 2ⁿ) · (0.5..1.5)`; `random` answers in [0, 1).
func backoffDelay(_ n: Int, _ random: () -> Double) -> Int64 {
    let base = min(30_000.0, 500.0 * pow(2.0, Double(min(max(n, 0), 20))))
    return Int64(base * (0.5 + random()))
}

/// An HTTP status the transport acts on (Kotlin's `HttpStatusException`); `upgradeMin` is set for a 426.
struct HttpStatusError: Error, Equatable {
    let status: Int
    var upgradeMin: Int?

    static func upgrade(_ min: Int) -> HttpStatusError { HttpStatusError(status: 426, upgradeMin: min) }
}

/// What the transport reports; the engine refines it into `SyncStatus`.
enum LinkStatus { case offline, connecting, syncing, synced }

@MainActor
protocol TransportHandlers: AnyObject {
    /// Runs before every connection attempt; may fetch a bootstrap. A failure counts as a failed attempt. `done` is
    /// called on the main actor, at once when there is nothing to fetch.
    func prepare(_ done: @escaping @MainActor (Result<Void, any Error>) -> Void)

    /// A fresh Hello for a WebSocket attempt (cursor read at call time).
    func hello() -> PbHello

    /// The current cursor, for HTTP pulls.
    func cursor() -> UInt64

    func status(_ s: LinkStatus)

    /// The link accepts pushes (HelloAck received, or an HTTP polling cycle started).
    func open()

    /// The link was lost or replaced: whatever was in flight is gone.
    func close()

    func delta(_ d: PbDelta)

    /// ResetRequired from the WebSocket or a 409 from pull: the engine must re-bootstrap.
    func reset()

    func upgradeRequired(_ minProtocolVersion: Int)

    func authError()

    /// 403 / 404: not a member / unknown workspace.
    func accessError(_ status: Int)

    /// Mutations not yet confirmed (the background pause waits for none).
    func hasPending() -> Bool
}

enum SessionEnd { case stable, failed, restart }

enum Mode { case ws, http }

/// One WebSocket with jittered reconnect, heartbeat and a dead-link watchdog, or, after repeated WebSocket failures, an
/// HTTP fallback (push by POST, pull by polling, a WebSocket retry every minute). It knows the wire format, nothing
/// about entities. Main-actor confined: socket callbacks are decoded where they arrive and posted to it; timers are
/// scheduler actions (virtual time in tests). URLSession sees the status of a refused upgrade, so 401 / 403 / 404 halt on
/// the WebSocket path too.
@MainActor
final class Transport {
    fileprivate let config: TransportConfig
    fileprivate let network: SyncNetwork
    fileprivate let h: any TransportHandlers
    fileprivate let scheduler: any SyncScheduler
    private let random: () -> Double

    private var running = false
    private var gen = 0
    private(set) var mode: Mode = .ws
    private var failures = 0 // consecutive failed WS attempts
    fileprivate var attempt = 0 // backoff exponent
    private var lastWsTry: Int64 = 0
    private var wake: Sleep?
    fileprivate var session: WsSession? // the WebSocket session that can be ended
    fileprivate var pushSession: WsSession? // the WebSocket session that accepts pushes
    fileprivate var restartPending = false
    private var restartBacksOff = false // the pending restart waits out the backoff (a delta gap)
    fileprivate var resets = 0 // consecutive resets without a successful sync in between
    private var httpSession: HttpSession? // the open HTTP session: a POST runs in it
    private var httpOpen = false
    private var forceFail = false
    private var online = true
    private var foreground = true
    private var pauseDue = false
    private var paused = false
    private var pauseTimer: (any ScheduledAction)?

    init(
        config: TransportConfig,
        network: SyncNetwork,
        handlers: any TransportHandlers,
        scheduler: any SyncScheduler,
        random: @escaping () -> Double
    ) {
        self.config = config
        self.network = network
        h = handlers
        self.scheduler = scheduler
        self.random = random
    }

    var isRunning: Bool { running }

    fileprivate func now() -> Int64 { scheduler.nowMs() }

    /// Begin (or, after a halt or a background pause, resume) connecting. Idempotent.
    func start() {
        paused = false
        startLoop()
    }

    private func startLoop() {
        if running { return }
        running = true
        gen += 1
        let g = gen
        restartPending = false
        restartBacksOff = false
        failures = 0
        attempt = 0
        mode = .ws
        _ = scheduler.schedule(afterMs: 0) { [weak self] in self?.step(g) }
    }

    /// Stop everything; safe to call twice.
    func stop() {
        paused = false
        halt()
    }

    /// Drop the current link and reconnect at once (no backoff, not counted as a failure).
    func restart() {
        if !running { return }
        restartPending = true
        session?.finish(.restart)
        wakeUp()
    }

    /// A delta gap: drop the link and re-sync from the cursor after the backoff, counted as an attempt (a server that
    /// keeps answering with gaps must not turn into a reconnect loop). A link that stayed stable has reset the backoff,
    /// so a rare gap still reconnects within a second.
    func resync() {
        if !running { return }
        restartPending = true
        restartBacksOff = true
        session?.finish(.restart)
        wakeUp()
    }

    /// The engine got a malformed answer: count it as a failure and reconnect with backoff.
    func fail() {
        if !running { return }
        if let s = session {
            s.finish(.failed)
        } else {
            forceFail = true
            wakeUp()
        }
    }

    /// Connectivity changed (`NWPathMonitor`; the web's online / offline).
    func onConnectivity(_ available: Bool) {
        if available == online { return }
        online = available
        if available {
            attempt = 0
            wakeUp()
        } else if running {
            // The radio is gone: drop the link now instead of waiting for the dead-link watchdog.
            restartPending = true
            session?.finish(.restart)
            wakeUp()
        }
    }

    /// The default network changed while online (Wi-Fi to cellular: the old socket may be dead without a close). Drop
    /// the link and reconnect at once, no backoff. Nothing to do when stopped, paused or offline: the next start or
    /// `onConnectivity` connects afresh.
    func onNetworkChanged() {
        if !running || !online { return }
        attempt = 0
        restart()
    }

    /// Mobile: in the background for `Timing.backgroundPause` with nothing pending, the link closes until foreground.
    func setForeground(_ fg: Bool) {
        if fg == foreground { return }
        foreground = fg
        pauseTimer?.cancel()
        pauseTimer = nil
        if fg {
            pauseDue = false
            if paused {
                paused = false
                startLoop()
            }
        } else {
            pauseTimer = scheduler.schedule(afterMs: Timing.backgroundPause) { [weak self] in
                guard let self else { return }
                self.pauseDue = true
                self.maybePause()
            }
        }
    }

    /// Called by the engine when its pending work drops to none.
    func maybePause() {
        if foreground || !pauseDue || paused || !running || h.hasPending() { return }
        paused = true
        halt()
        h.status(.offline)
    }

    /// The app needs the link now: it went to the background with work pending (its window to deliver is short), a
    /// background task waits for delivery, or it came back to the foreground. The backoff starts over and a loop
    /// sleeping in it (up to 30 s) wakes at once; a socket that has heard nothing for the dead-link threshold — or has
    /// not finished connecting within the connect timeout — is replaced at once (after a long suspension the heartbeat
    /// would notice only at its next tick, whose timer did not run while the process was suspended); a live one is
    /// pinged. Paused in the background, it reconnects only when work is pending.
    func nudge() {
        if paused {
            if h.hasPending() { wakeForPending() }
            return
        }
        guard running else { return }
        attempt = 0
        if let s = session, !s.probe() {
            restartPending = true
            s.finish(.restart)
        }
        wakeUp()
    }

    /// A mutation made while paused (a widget, a notification action): connect to deliver it.
    func wakeForPending() {
        if !paused { return }
        paused = false
        startLoop()
    }

    /// Send a push on the current link; `done` gets its result, or a failure if the link goes away. A push that cannot
    /// be sent at all fails at once (inside this call).
    func push(_ p: PbPush, _ done: @escaping @MainActor (Result<PbPushResult, any Error>) -> Void) {
        guard running else { return done(.failure(NetworkError("transport stopped"))) }
        if let s = pushSession { return s.push(p, done) }
        if let hs = httpSession, httpOpen { return pushHttp(p, hs, done) }
        done(.failure(NetworkError("not connected")))
    }

    func bootstrap(_ done: @escaping @MainActor @Sendable (Result<PbSnapshot, any Error>) -> Void) {
        http("GET", "/sync/bootstrap?ws=\(Self.enc(config.workspaceID))", read: { res in
            guard res.status == 200 else { throw HttpStatusError(status: res.status) }
            return try PbSnapshot(serializedBytes: res.body)
        }, done)
    }

    private func halt() {
        if !running { return }
        running = false
        gen += 1
        session?.finish(.restart)
        httpSession?.cancel()
        if let w = wake {
            wake = nil
            w.cancel()
        }
    }

    fileprivate func live(_ g: Int) -> Bool { running && g == gen }

    private func wakeUp() {
        guard let w = wake else { return }
        w.timer?.cancel()
        w.timer = scheduler.schedule(afterMs: 0) { w.fire() }
    }

    /// Kotlin's interruptible `sleep`: `then` runs after `ms`, or soon after a `wakeUp`, unless a halt cancels it.
    private func sleep(_ ms: Int64, _ then: @escaping @MainActor () -> Void) {
        let s = Sleep()
        wake = s
        s.then = { [weak self, unowned s] in
            if let self, self.wake === s { self.wake = nil }
            then()
        }
        s.timer = scheduler.schedule(afterMs: ms) { s.fire() }
    }

    /// 401 / 403 / 404, or a 426: retrying cannot help. Stop until `start()`.
    fileprivate func fatal(_ e: HttpStatusError) -> Bool {
        if let min = e.upgradeMin {
            if !running { return true }
            halt()
            h.status(.offline)
            h.upgradeRequired(min)
            return true
        }
        let status = e.status
        if status != 401, status != 403, status != 404 { return false }
        if !running { return true }
        halt()
        h.status(.offline)
        if status == 401 { h.authError() } else { h.accessError(status) }
        return true
    }

    // MARK: the loop (Kotlin's `run`)

    private func step(_ g: Int) {
        guard live(g) else { return }
        if !online {
            h.status(.offline)
            sleep(Timing.offlineRecheck) { [weak self] in self?.step(g) }
            return
        }
        // In the fallback, one WebSocket attempt per minute, whether or not the polls succeed.
        if mode == .http, wsRetryDue() {
            lastWsTry = now()
            mode = .ws
        }
        h.status(.connecting)
        guard live(g) else { return } // the status may have paused the link
        let wasWs = mode == .ws
        h.prepare { [weak self] result in
            guard let self, self.live(g) else { return }
            switch result {
            case .failure(let e):
                self.attemptEnded(g, wasWs, .failure(e))
            case .success:
                let done: @MainActor (Result<SessionEnd, any Error>) -> Void = { [weak self] r in
                    self?.attemptEnded(g, wasWs, r)
                }
                if self.mode == .http { self.runHttpSession(g, done) } else { self.runWsSession(g, done) }
            }
        }
    }

    private func attemptEnded(_ g: Int, _ wasWs: Bool, _ r: Result<SessionEnd, any Error>) {
        guard live(g) else { return }
        var end: SessionEnd
        switch r {
        case .success(let e):
            end = e
        case .failure(let e as HttpStatusError):
            if fatal(e) { return }
            end = .failed
        case .failure(let e):
            // A network failure is the link's weather; anything else (a frame that cannot be applied) is a bug that
            // retrying with backoff only hides: it is recorded (Android reliability spec §B).
            if !Self.isWeather(e) { Faults.report(area: "sync.link", error: e) }
            end = .failed
        }
        guard live(g) else { return }
        if restartPending || end == .restart {
            restartPending = false
            if restartBacksOff {
                restartBacksOff = false
                h.status(online ? .connecting : .offline)
                let n = attempt
                attempt += 1
                sleep(backoffDelay(n, random)) { [weak self] in self?.step(g) }
                return
            }
            // A server that keeps answering ResetRequired must not turn this into a hot loop.
            if resets >= 2 {
                sleep(backoffDelay(resets - 2, random)) { [weak self] in self?.step(g) }
            } else {
                step(g)
            }
            return
        }
        // The third failed WS attempt, or a failed WS retry inside the fallback: straight to HTTP.
        if wasWs, end == .failed, mode == .http { return step(g) }
        h.status(online ? .connecting : .offline)
        let n: Int
        if end == .stable {
            n = 0
        } else {
            n = attempt
            attempt += 1
        }
        sleep(backoffDelay(n, random)) { [weak self] in self?.step(g) }
    }

    private nonisolated static func isWeather(_ e: any Error) -> Bool {
        e is NetworkError || e is URLError || e is HttpStatusError || e is BinaryDecodingError
            || e is CancellationError
    }

    private func wsRetryDue() -> Bool { now() - lastWsTry >= Timing.wsRetryInFallback }

    fileprivate func noteFailure() {
        failures += 1
        if failures >= Timing.fallbackAfter, mode == .ws {
            mode = .http
            lastWsTry = now()
        }
    }

    /// A link that stayed up for `Timing.stableAfter` after catching up: the backoff starts over.
    fileprivate func noteStable() {
        failures = 0
        attempt = 0
        mode = .ws
    }

    // MARK: WebSocket

    private func root() -> String {
        var b = config.baseURL
        while b.hasSuffix("/") { b.removeLast() }
        return b
    }

    fileprivate func wsURL() -> String {
        let b = root()
        let ws: String
        if b.hasPrefix("https://") {
            ws = "wss://" + b.dropFirst("https://".count)
        } else if b.hasPrefix("http://") {
            ws = "ws://" + b.dropFirst("http://".count)
        } else {
            ws = b
        }
        return ws + "/sync/ws"
    }

    fileprivate func authHeaders(_ into: inout [String: String]) {
        into["X-TP-Protocol"] = String(protocolVersion)
        if let t = config.token() { into["Authorization"] = "Bearer \(t)" }
    }

    private func runWsSession(_ g: Int, _ done: @escaping @MainActor (Result<SessionEnd, any Error>) -> Void) {
        let s = WsSession(transport: self, g: g, done: done)
        session = s
        s.begin()
    }

    // MARK: HTTP

    nonisolated static func enc(_ s: String) -> String {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._*")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
    }

    /// One HTTP request: the status is classified and the body decoded where the answer arrives (off the main actor),
    /// then `done` runs on the main actor.
    @discardableResult
    private func http<T: Sendable>(
        _ method: String,
        _ path: String,
        body: Data? = nil,
        read: @escaping @Sendable (SyncResponse) throws -> T,
        _ done: @escaping @MainActor @Sendable (Result<T, any Error>) -> Void
    ) -> CallBox {
        var headers = ["Accept": "application/x-protobuf"]
        authHeaders(&headers)
        if body != nil { headers["Content-Type"] = "application/x-protobuf" }
        // The timeout covers the response headers only (the web's timer); the body is read without it.
        let request = SyncRequest(
            method: method,
            url: root() + path,
            headers: headers,
            body: body,
            headersTimeoutMs: Timing.httpTimeout
        )
        let box = CallBox(scheduler: scheduler)
        let scheduler = self.scheduler
        box.call = network.http.execute(request) { result in
            let out: Result<T, any Error> = result.flatMap { res in
                Result {
                    try Self.check(res)
                    return try read(res)
                }
            }
            scheduler.post { if box.settle() { done(out) } }
        }
        box.onAbort = { done(.failure(NetworkError("aborted"))) }
        return box
    }

    /// 401 and 426 are errors at once; 409 (pull: reset) and 429 are the caller's to read.
    private nonisolated static func check(_ res: SyncResponse) throws {
        if res.status == 401 { throw HttpStatusError(status: 401) }
        if res.status == 426 { throw HttpStatusError.upgrade(upgradeMin(res.body)) }
        if !(200..<300).contains(res.status), res.status != 409, res.status != 429 {
            throw HttpStatusError(status: res.status)
        }
    }

    /// The `min` of a 426 body `{"error":"upgrade_required","min":4}`; above this client's when unreadable.
    nonisolated static func upgradeMin(_ body: Data) -> Int {
        let s = Array(String(decoding: body, as: UTF8.self).utf8)
        let key = Array("\"min\"".utf8)
        if let i = firstIndex(of: key, in: s), let colon = s[(i + key.count)...].firstIndex(of: UInt8(ascii: ":")) {
            var j = colon + 1
            while j < s.count, s[j] == UInt8(ascii: " ") { j += 1 }
            var k = j
            while k < s.count, (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(s[k]) { k += 1 }
            if k > j, let v = Int(String(decoding: s[j..<k], as: UTF8.self)), v > 0 { return v }
        }
        return protocolVersion + 1
    }

    private nonisolated static func firstIndex(of needle: [UInt8], in hay: [UInt8]) -> Int? {
        guard needle.count <= hay.count else { return nil }
        for i in 0...(hay.count - needle.count) where hay[i..<(i + needle.count)].elementsEqual(needle) {
            return i
        }
        return nil
    }

    private func pushHttp(
        _ p: PbPush,
        _ hs: HttpSession,
        _ done: @escaping @MainActor (Result<PbPushResult, any Error>) -> Void
    ) {
        // In the session: a POST never outlives its session (the next link would push concurrently).
        let box = http("POST", "/sync/push?ws=\(Self.enc(config.workspaceID))", body: Wire.encode(p), read: { res in
            guard res.status == 200 else { throw HttpStatusError(status: res.status) }
            return try PbPushResult(serializedBytes: res.body)
        }) { [weak self] result in
            guard let self else { return }
            if case .failure(let e) = result {
                // After a halt (this call's own 401 / 403 / 404, or the poll's, which ended the session) the status is
                // final.
                let halted = (e as? HttpStatusError).map { self.fatal($0) } ?? false
                if !halted, self.running, hs.active { self.h.status(self.online ? .connecting : .offline) }
            }
            done(result)
        }
        hs.track(box)
    }

    private enum Pulled: Sendable {
        case reset
        case pulled(PbPullResponse)
    }

    private func runHttpSession(_ g: Int, _ done: @escaping @MainActor (Result<SessionEnd, any Error>) -> Void) {
        let hs = HttpSession()
        httpSession = hs
        hs.onEnd = { [weak self, unowned hs] r in
            // Kotlin's `finally`.
            guard let self else { return }
            self.httpOpen = false
            if self.httpSession === hs { self.httpSession = nil }
            self.h.close()
            done(r)
        }
        pollCycle(g, hs)
    }

    private func pollCycle(_ g: Int, _ hs: HttpSession) {
        guard hs.active else { return }
        httpOpen = true
        h.open()
        guard hs.active else { return }
        let since = h.cursor()
        let ws = config.workspaceID
        let box = http("GET", "/sync/pull?ws=\(Self.enc(ws))&since=\(since)", read: { res -> Pulled in
            if res.status == 409 { return .reset }
            guard res.status == 200 else { throw HttpStatusError(status: res.status) }
            return .pulled(try PbPullResponse(serializedBytes: res.body))
        }) { [weak self] result in
            guard let self, hs.active else { return }
            if !self.live(g) || self.restartPending { return hs.end(.success(.restart)) }
            switch result {
            case .failure(let e):
                hs.end(.failure(e))
            case .success(.reset):
                self.resets += 1
                self.h.reset()
                hs.end(.success(.restart))
            case .success(.pulled(let pull)):
                if !pull.changes.isEmpty || pull.toSyncID > since {
                    var d = PbDelta()
                    d.workspaceID = ws
                    d.fromSyncID = since
                    d.toSyncID = pull.toSyncID
                    d.changes = pull.changes
                    self.h.delta(d)
                }
                guard hs.active else { return }
                if pull.hasMore_p {
                    self.h.status(.syncing)
                    return self.pollCycle(g, hs)
                }
                // Only a complete pull proves the server is reachable and in step.
                self.attempt = 0
                self.resets = 0
                self.h.status(.synced)
                guard hs.active else { return }
                self.sleep(Timing.poll) { [weak self] in
                    guard let self, hs.active else { return }
                    if !self.live(g) || self.restartPending { return hs.end(.success(.restart)) }
                    if self.forceFail {
                        self.forceFail = false
                        return hs.end(.success(.failed))
                    }
                    // The loop switches to one WebSocket attempt.
                    if self.wsRetryDue() { return hs.end(.success(.restart)) }
                    self.pollCycle(g, hs)
                }
            }
        }
        hs.track(box)
    }
}

/// Kotlin's `CompletableDeferred` + `withTimeoutOrNull` sleep: fires once, or not at all when cancelled.
@MainActor
private final class Sleep {
    var timer: (any ScheduledAction)?
    var then: (@MainActor () -> Void)?

    func fire() {
        timer?.cancel()
        timer = nil
        guard let t = then else { return }
        then = nil
        t()
    }

    func cancel() {
        timer?.cancel()
        timer = nil
        then = nil
    }
}

/// An HTTP call of the transport: settles once, by its answer or by an abort (its session ended).
@MainActor
private final class CallBox {
    nonisolated let scheduler: any SyncScheduler
    var call: (any HttpCall)?
    var onAbort: (@MainActor () -> Void)?
    var onSettle: (@MainActor () -> Void)?
    private var settled = false

    nonisolated init(scheduler: any SyncScheduler) { self.scheduler = scheduler }

    /// True for the first settle only.
    func settle() -> Bool {
        if settled { return false }
        settled = true
        onSettle?()
        onSettle = nil
        return true
    }

    /// Cancel the request; its `done` gets a failure ("aborted"), dispatched like any answer.
    func abort() {
        call?.cancel()
        guard settle() else { return }
        let a = onAbort
        onAbort = nil
        _ = scheduler.schedule(afterMs: 0) { a?() }
    }
}

/// The open HTTP session (Kotlin's session `Job`): its calls are aborted when it ends.
@MainActor
private final class HttpSession {
    private(set) var active = true
    var onEnd: (@MainActor (Result<SessionEnd, any Error>) -> Void)?
    private var calls: [ObjectIdentifier: CallBox] = [:]

    func track(_ box: CallBox) {
        guard active else { return box.abort() }
        let key = ObjectIdentifier(box)
        calls[key] = box
        box.onSettle = { [weak self] in self?.calls.removeValue(forKey: key) }
    }

    func end(_ r: Result<SessionEnd, any Error>) {
        guard active else { return }
        active = false
        let pending = calls.values
        calls = [:]
        for c in pending { c.abort() }
        let e = onEnd
        onEnd = nil
        e?(r)
    }

    /// A halt: the session ends as cancelled (the loop that ran it is gone, so its result is ignored).
    func cancel() { end(.success(.restart)) }
}

/// One WebSocket attempt (Kotlin's `WsSession`). The socket's listener keeps it alive past its transport (an engine
/// dropped without `close()`), so its transport is weak: once it is gone every event is ignored.
@MainActor
private final class WsSession {
    private weak var t: Transport?
    private let g: Int
    private var done: (@MainActor (Result<SessionEnd, any Error>) -> Void)?
    private var socket: (any SyncSocket)?
    private var acked = false
    private var caughtUp = false
    private var stable = false
    private var finished = false
    private var lastRecv: Int64
    private var connectTimer: (any ScheduledAction)?
    private var pingTimer: (any ScheduledAction)?
    private var stableTimer: (any ScheduledAction)?
    private var pending: (@MainActor (Result<PbPushResult, any Error>) -> Void)?
    private var pendingTimer: (any ScheduledAction)?

    init(transport: Transport, g: Int, done: @escaping @MainActor (Result<SessionEnd, any Error>) -> Void) {
        t = transport
        self.g = g
        self.done = done
        lastRecv = transport.now()
    }

    func begin() {
        guard let t else { return }
        connectTimer = t.scheduler.schedule(afterMs: Timing.connectTimeout) { [weak self] in self?.finish(.failed) }
        do {
            var headers: [String: String] = [:]
            t.authHeaders(&headers)
            socket = try t.network.webSockets.connect(
                url: t.wsURL(),
                headers: headers,
                listener: SessionListener(session: self, scheduler: t.scheduler)
            )
        } catch {
            finish(.failed)
        }
    }

    func finish(_ end: SessionEnd) {
        if finished { return }
        finished = true
        connectTimer?.cancel()
        stableTimer?.cancel()
        pingTimer?.cancel()
        pendingTimer?.cancel()
        guard let t else { // the transport is gone: nobody waits for a result
            pending = nil
            done = nil
            socket?.close()
            return
        }
        if t.session === self { t.session = nil }
        if t.pushSession === self { t.pushSession = nil }
        if acked { t.h.close() }
        if let p = pending {
            pending = nil
            _ = t.scheduler.schedule(afterMs: 0) { p(.failure(NetworkError("connection lost"))) }
        }
        var result = end
        if end == .failed {
            if stable { result = .stable } else { t.noteFailure() } // never established, or died young
        }
        socket?.close()
        if let d = done {
            done = nil
            _ = t.scheduler.schedule(afterMs: 0) { d(.success(result)) }
        }
    }

    func push(_ p: PbPush, _ completion: @escaping @MainActor (Result<PbPushResult, any Error>) -> Void) {
        if pending != nil { return completion(.failure(NetworkError("push already in flight"))) }
        guard let t, acked, !finished else { return completion(.failure(NetworkError("not connected"))) }
        pending = completion
        pendingTimer = t.scheduler.schedule(afterMs: Timing.pushTimeout) { [weak self] in self?.finish(.failed) }
        var m = PbClientMessage()
        m.push = p
        if socket?.send(Wire.encode(m)) != true {
            pendingTimer?.cancel()
            pending = nil
            completion(.failure(NetworkError("send failed")))
        }
    }

    // MARK: socket events, on the main actor (decoded where they arrived)

    /// The transport, or nil once it is gone (the session is then finished, and the event ignored).
    private func live() -> Transport? {
        if finished { return nil }
        guard let t else {
            finish(.restart)
            return nil
        }
        return t
    }

    func opened() {
        guard let t = live() else { return }
        if !t.live(g) { return finish(.restart) }
        var m = PbClientMessage()
        m.hello = t.h.hello()
        if socket?.send(Wire.encode(m)) != true { finish(.failed) }
    }

    func message(_ m: PbServerMessage?) {
        guard let t = live() else { return }
        lastRecv = t.now()
        guard let m else { return finish(.failed) } // not a frame of the protocol
        switch m.msg {
        case .helloAck:
            if acked { return }
            acked = true
            connectTimer?.cancel()
            t.pushSession = self
            t.h.status(.syncing)
            scheduleHeartbeat()
            t.h.open()
        case .delta(let delta):
            if !acked { return }
            t.h.delta(delta)
            if finished { return } // the engine dropped the link (a gap)
            if delta.caughtUp {
                if !caughtUp {
                    caughtUp = true
                    t.resets = 0
                    // Only a link that stays up after catching up resets the backoff.
                    stableTimer = t.scheduler.schedule(afterMs: Timing.stableAfter) { [weak self] in
                        guard let self else { return }
                        self.stable = true
                        self.t?.noteStable()
                    }
                }
                t.h.status(.synced)
            }
        case .pushResult(let result):
            guard let p = pending else { return }
            pendingTimer?.cancel()
            pending = nil
            p(.success(result))
        case .resetRequired:
            t.resets += 1
            t.h.reset()
            t.restartPending = true
            finish(.restart)
        case .upgradeRequired(let upgrade):
            finish(.restart)
            _ = t.fatal(.upgrade(Int(upgrade.minProtocolVersion)))
        case .pong, nil:
            break // pong and unknown frames only refresh lastRecv
        }
    }

    /// `Transport.nudge`: false when the session is dead by the clock (nothing heard for `Timing.deadAfter`, or not
    /// acknowledged within `Timing.connectTimeout`); a live, acknowledged one is pinged at once.
    func probe() -> Bool {
        guard let t = live() else { return true } // finished already: nothing to replace
        let silent = t.now() - lastRecv
        if silent >= (acked ? Timing.deadAfter : Timing.connectTimeout) { return false }
        if acked {
            var m = PbClientMessage()
            m.ping = PbPing()
            if socket?.send(Wire.encode(m)) != true { return false }
        }
        return true
    }

    private func scheduleHeartbeat() {
        pingTimer = t?.scheduler.schedule(afterMs: Timing.ping) { [weak self] in self?.heartbeat() }
    }

    private func heartbeat() {
        guard let t = live() else { return }
        if t.now() - lastRecv >= Timing.deadAfter { return finish(.failed) }
        var m = PbClientMessage()
        m.ping = PbPing()
        if socket?.send(Wire.encode(m)) != true { return finish(.failed) }
        scheduleHeartbeat()
    }

    func closed(code: Int, reason: String) {
        guard let t = live() else { return }
        // 1008 "forbidden": not a member of the workspace, the verdict of an HTTP 403. 4401: the session was revoked
        // (sign-out elsewhere, a password reset), an HTTP 401.
        if code == 1008, reason == "forbidden" {
            finish(.restart)
            _ = t.fatal(HttpStatusError(status: 403))
        } else if code == closeUnauthenticated {
            finish(.restart)
            _ = t.fatal(HttpStatusError(status: 401))
        } else {
            finish(.failed)
        }
    }

    func failed(httpStatus: Int?) {
        guard let t = live() else { return }
        if let s = httpStatus, s == 401 || s == 403 || s == 404 {
            finish(.restart)
            _ = t.fatal(HttpStatusError(status: s))
            return
        }
        if httpStatus == 426 {
            finish(.restart)
            _ = t.fatal(.upgrade(protocolVersion + 1))
            return
        }
        finish(.failed)
    }
}

/// The socket's listener: frames are decoded on the socket's thread, then handled on the main actor in order.
private struct SessionListener: SocketListener {
    let session: WsSession
    let scheduler: any SyncScheduler

    func onOpen() {
        let s = session
        scheduler.post { s.opened() }
    }

    func onMessage(_ bytes: Data?) {
        var decoded: PbServerMessage?
        if let bytes {
            do {
                decoded = try PbServerMessage(serializedBytes: bytes)
            } catch {
                decoded = nil // not a frame of the protocol: the session fails on it
            }
        }
        let m = decoded
        let s = session
        scheduler.post { s.message(m) }
    }

    func onClosed(code: Int, reason: String) {
        let s = session
        scheduler.post { s.closed(code: code, reason: reason) }
    }

    func onFailure(httpStatus: Int?) {
        let s = session
        scheduler.post { s.failed(httpStatus: httpStatus) }
    }
}

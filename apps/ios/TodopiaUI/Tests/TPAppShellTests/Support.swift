// The shell's test rig: an `AppShell` over in-memory account stores, a fake auth server, a temporary directory for the
// databases and the App Group, a scriptable sync network (Android's TestNet, TPSyncTests' FakeSocket / FakeHttp) on
// virtual time (TPSyncTests' VirtualScheduler), and recording background-task and refresh seams.
import Foundation
import Testing
import TPAccount
import TPAuth
import TPCore
import TPPlatform
import TPProto
import TPReminders
import TPShared
import TPSync
@testable import TPAppShell

let userA = "01900000-0000-7000-8000-0000000000a1"
let userB = "01900000-0000-7000-8000-0000000000b1"
let workspaceA = "01900000-0000-7000-8000-0000000000a2"
let workspaceB = "01900000-0000-7000-8000-0000000000b2"
let tokenA = String(repeating: "A", count: 43)
let tokenB = String(repeating: "B", count: 43)
let accountA = StoredAccount(token: tokenA, userId: userA, workspaceId: workspaceA, email: "a@example.com")

// MARK: - Virtual time

/// Actions run only when the test says so, in due order (FIFO within one instant): TPSyncTests' VirtualScheduler.
// @unchecked Sendable: `post` may be called from any thread, so the jobs and the clock are guarded by `lock`.
nonisolated final class VirtualScheduler: SyncScheduler, @unchecked Sendable {
    private struct Job {
        let due: Int64
        let seq: Int
        let run: @MainActor () -> Void
    }

    private let lock = NSLock()
    private var now: Int64 = 0
    private var seq = 0
    private var jobs: [Job] = []

    func nowMs() -> Int64 { lock.withLock { now } }

    @MainActor
    func schedule(afterMs ms: Int64, _ action: @escaping @MainActor () -> Void) -> any ScheduledAction {
        let token = VirtualAction(action)
        add(after: ms) { token.fire() }
        return token
    }

    func post(_ action: @escaping @MainActor @Sendable () -> Void) { add(after: 0, action) }

    private func add(after ms: Int64, _ run: @escaping @MainActor () -> Void) {
        lock.withLock {
            seq += 1
            jobs.append(Job(due: now + max(ms, 0), seq: seq, run: run))
        }
    }

    private func take(upTo limit: Int64, strict: Bool) -> Job? {
        lock.withLock {
            let due = jobs.indices.filter { strict ? jobs[$0].due < limit : jobs[$0].due <= limit }
            guard let i = due.min(by: { (jobs[$0].due, jobs[$0].seq) < (jobs[$1].due, jobs[$1].seq) }) else { return nil }
            let job = jobs.remove(at: i)
            now = max(now, job.due)
            return job
        }
    }

    @MainActor
    func runCurrent() {
        while let job = take(upTo: nowMs(), strict: false) { job.run() }
    }

    @MainActor
    func advance(by ms: Int64) {
        let target = nowMs() + ms
        while let job = take(upTo: target, strict: true) { job.run() }
        lock.withLock { now = max(now, target) }
        runCurrent()
    }
}

@MainActor
final class VirtualAction: ScheduledAction {
    private var action: (@MainActor () -> Void)?

    init(_ action: @escaping @MainActor () -> Void) { self.action = action }

    func fire() {
        let a = action
        action = nil
        a?()
    }

    func cancel() { action = nil }
}

// MARK: - The sync network

@MainActor
final class FakeSocket: SyncSocket {
    let listener: any SocketListener
    private(set) var closed = false
    private(set) var sent: [PbClientMessage] = []

    init(listener: any SocketListener) { self.listener = listener }

    func send(_ bytes: Data) -> Bool {
        if closed { return false }
        if let m = try? PbClientMessage(serializedBytes: bytes) { sent.append(m) }
        return true
    }

    func close() { closed = true }

    func open() { listener.onOpen() }

    func receive(_ m: PbServerMessage) {
        let bytes: Data? = try? m.serializedData()
        listener.onMessage(bytes)
    }

    var hellos: [PbHello] { sent.compactMap { if case .hello(let h) = $0.msg { h } else { nil } } }
}

@MainActor
final class FakeWebSockets: WebSocketFactory {
    private(set) var sockets: [FakeSocket] = []

    func connect(url: String, headers: [String: String], listener: any SocketListener) throws -> any SyncSocket {
        let s = FakeSocket(listener: listener)
        sockets.append(s)
        return s
    }
}

@MainActor
final class NoopCall: HttpCall {
    func cancel() {}
}

@MainActor
final class FakeHttp: SyncHttp {
    var bootstrapStatus = 200
    var snapshot = PbSnapshot.with { $0.syncID = 1 }
    private(set) var paths: [String] = []

    func execute(
        _ request: SyncRequest,
        completion: @escaping @Sendable (Result<SyncResponse, any Error>) -> Void
    ) -> any HttpCall {
        let path = URLComponents(string: request.url)?.path ?? request.url
        paths.append(path)
        if path == "/sync/bootstrap" {
            let body: Data = bootstrapStatus == 200 ? ((try? snapshot.serializedData()) ?? Data()) : Data()
            completion(.success(SyncResponse(status: bootstrapStatus, body: body)))
        } else {
            completion(.success(SyncResponse(status: 404, body: Data())))
        }
        return NoopCall()
    }
}

// MARK: - The auth server

/// Answers the auth API's routes from a table ("POST signin"); anything else is a 404 (the account keeps working offline).
nonisolated final class FakeAuthServer: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var routes: [String: (Int, String)] = [:]

    func route(_ method: String, _ path: String, _ status: Int, _ body: String) {
        lock.withLock { routes["\(method) \(path)"] = (status, body) }
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        guard let url = request.url else { throw URLError(.badURL) }
        let path = url.path.replacingOccurrences(of: "/api/auth/", with: "")
        let (status, body) = lock.withLock { routes["\(request.httpMethod ?? "GET") \(path)"] }
            ?? (404, #"{"error":"not_found"}"#)
        guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)
        else { throw URLError(.badServerResponse) }
        return (Data(body.utf8), response)
    }
}

func sessionJSON(user: String, workspace: String, token: String) -> String {
    #"{"user":{"id":"\#(user)","email":"b@example.com","hasPassword":true,"providers":[]},"#
        + #""workspaceId":"\#(workspace)","attachments":false,"storage_quota":1000,"token":"\#(token)"}"#
}

/// A web sign-in sheet that is never used.
struct NoWebSession: WebAuthSession {
    func authenticate(url: URL, callback: WebAuthCallback) async -> WebAuthOutcome { .cancelled }
}

// MARK: - Background seams

@MainActor
final class FakeAssertions: BackgroundAssertions {
    private(set) var begun: [String] = []
    private(set) var live: [(name: String, assertion: BackgroundAssertion, expired: @MainActor () -> Void)] = []

    func begin(_ name: String, expired: @escaping @MainActor () -> Void) -> BackgroundAssertion {
        begun.append(name)
        let assertion = BackgroundAssertion {}
        live.append((name, assertion, expired))
        return assertion
    }

    /// Assertions not ended yet.
    var open: [String] { live.filter { !$0.assertion.isEnded }.map(\.name) }

    /// The system takes the time back: every open assertion expires.
    func expireAll() {
        for item in live where !item.assertion.isEnded {
            item.expired()
            item.assertion.end()
        }
    }
}

nonisolated final class FakeRefresh: RefreshScheduling, @unchecked Sendable {
    private let lock = NSLock()
    private var requests: [Date] = []
    @MainActor private(set) var handler: (@MainActor (any RefreshRun) -> Void)?

    @MainActor
    func register(_ handler: @escaping @MainActor (any RefreshRun) -> Void) -> Bool {
        self.handler = handler
        return true
    }

    func schedule(earliest: Date) throws { lock.withLock { requests.append(earliest) } }

    var scheduled: [Date] { lock.withLock { requests } }
}

@MainActor
final class FakeRefreshRun: RefreshRun {
    var expirationHandler: (@MainActor () -> Void)?
    private(set) var completions: [Bool] = []

    func complete(success: Bool) { completions.append(success) }
}

/// A database that counts what the shell asks of it.
// @unchecked Sendable: the counters are guarded by `lock`; `db` is Sendable.
nonisolated final class CountingPersistence: Persistence, @unchecked Sendable {
    private let db: any Persistence
    private let counter: Counter
    private let gate: Gate

    init(_ db: any Persistence, counter: Counter, gate: Gate = Gate()) {
        self.db = db
        self.counter = counter
        self.gate = gate
    }

    func load(workspaceID: String) async throws -> Loaded {
        counter.add("load")
        await gate.wait()
        return try await db.load(workspaceID: workspaceID)
    }

    func queue(_ op: PersistOp) { db.queue(op) }

    func queue(contentsOf ops: [PersistOp]) { db.queue(contentsOf: ops) }

    func flush() async {
        counter.add("flush")
        await db.flush()
    }

    func wipe() async throws {
        counter.add("wipe")
        try await db.wipe()
    }

    func close() async {
        counter.add("close")
        await db.close()
    }
}

/// Holds callers of `wait` while closed (a database read that has not finished: the store not hydrated yet).
// @unchecked Sendable: `isOpen` and `waiters` are guarded by `lock`.
nonisolated final class Gate: @unchecked Sendable {
    private let lock = NSLock()
    private var isOpen = true
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func close() { lock.withLock { isOpen = false } }

    func open() {
        let waiting = lock.withLock {
            isOpen = true
            defer { waiters = [] }
            return waiters
        }
        for w in waiting { w.resume() }
    }

    func wait() async {
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            let go = lock.withLock {
                if isOpen { return true }
                waiters.append(c)
                return false
            }
            if go { c.resume() }
        }
    }
}

nonisolated final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var counts: [String: Int] = [:]

    func add(_ name: String) { lock.withLock { counts[name, default: 0] += 1 } }

    subscript(_ name: String) -> Int { lock.withLock { counts[name] ?? 0 } }
}

// MARK: - The rig

@MainActor
final class ShellRig {
    let dir: URL
    let defaults: UserDefaults
    let sessions: InMemorySessionStore
    let stores = AccountStores.inMemory()
    let auth = FakeAuthServer()
    let scheduler = VirtualScheduler()
    let sockets = FakeWebSockets()
    let http = FakeHttp()
    let assertions = FakeAssertions()
    let refresh = FakeRefresh()
    let counter = Counter()
    /// Database reads wait while it is closed.
    let loads = Gate()
    let group: AppGroup
    let reminderCenter = FakeReminderCenter()
    var protectedData = true
    var background = false
    /// The device's zone as the shell reads it.
    var zone = "Europe/Berlin"
    private(set) var widgetReloads = 0
    private(set) var networksReleased = 0
    private(set) var shell: AppShell!

    /// - Parameter icons: the system's alternate icons the shell drives (nil: the shell leaves the icon alone).
    init(stored: StoredAccount? = accountA, installed: Bool = true, icons: (any AlternateIcons)? = nil) throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("tp-shell-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defaults = try #require(UserDefaults(suiteName: "tp-shell-\(UUID().uuidString)"))
        if installed { defaults.set(true, forKey: "tp.installed") }
        sessions = InMemorySessionStore(stored)
        group = AppGroup(directory: dir.appendingPathComponent("group", isDirectory: true))
        let root = dir.appendingPathComponent("db", isDirectory: true)
        let counter = counter
        let loads = loads
        var env = ShellEnvironment(
            config: AppConfig(
                serverURL: try #require(URL(string: "https://tp.test")),
                oauthRedirect: try #require(URL(string: "https://tp.test/api/auth/oauth/native")),
                appGroup: AppGroup.identifier,
                uiTest: false
            ),
            defaults: defaults,
            journal: nil,
            sessions: sessions,
            accountStores: stores,
            authTransport: auth,
            webSession: NoWebSession(),
            group: group,
            databases: DatabaseLocations {
                try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
                return root
            },
            persistence: { url in CountingPersistence(SqlitePersistence(fileURL: url), counter: counter, gate: loads) },
            network: { [weak self, sockets, http] in
                SessionNetwork(network: SyncNetwork(webSockets: sockets, http: http)) { [weak self] in
                    self?.networksReleased += 1
                }
            },
            scheduler: scheduler,
            connectivity: { nil },
            assertions: assertions,
            refresh: refresh,
            protectedDataAvailable: { [weak self] in self?.protectedData ?? true },
            inBackground: { [weak self] in self?.background ?? false },
            reloadWidgets: { [weak self] in self?.widgetReloads += 1 },
            systemDark: false,
            narrowDevice: true,
            reminderCenter: { [reminderCenter] in reminderCenter },
            deviceZone: { [weak self] in self?.zone ?? "UTC" }
        )
        env.alternateIcons = icons
        shell = AppShell(environment: env)
    }

    var databases: URL { dir.appendingPathComponent("db", isDirectory: true) }

    func databaseDirectory(_ user: String) -> URL { databases.appendingPathComponent(user, isDirectory: true) }

    /// Starts the shell and waits until the launch's session (if any) is hydrated.
    func launch() async {
        shell.start()
        await shell.awaitLaunch()
        await shell.session?.awaitHydrated()
    }

    /// Connects the session's link: bootstrap, socket, HelloAck, a caught-up delta.
    @discardableResult
    func connect() async throws -> FakeSocket {
        scheduler.runCurrent()
        await settle()
        let socket = try #require(sockets.sockets.last)
        socket.open()
        scheduler.runCurrent()
        socket.receive(PbServerMessage.with {
            $0.helloAck = PbHelloAck.with { $0.protocolVersion = UInt32(protocolVersion) }
        })
        scheduler.runCurrent()
        let cursor = socket.hellos.last?.subscriptions.first?.since ?? 0
        socket.receive(PbServerMessage.with {
            $0.delta = PbDelta.with {
                $0.workspaceID = workspaceA
                $0.fromSyncID = cursor
                $0.toSyncID = cursor
                $0.caughtUp = true
            }
        })
        scheduler.runCurrent()
        await settle()
        return socket
    }

    /// Lets main-actor tasks and posted actions run.
    func settle(_ rounds: Int = 20) async {
        for _ in 0..<rounds {
            await Task.yield()
            scheduler.runCurrent()
        }
    }

    func remove() {
        try? FileManager.default.removeItem(at: dir)
    }
}

/// Waits (bounded) until `condition` holds, letting other main-actor work run.
@MainActor
func eventually(
    _ rig: ShellRig,
    timeout: Duration = .seconds(5),
    _ condition: @MainActor () -> Bool
) async -> Bool {
    let clock = ContinuousClock()
    let end = clock.now + timeout
    while !condition() {
        if clock.now > end { return false }
        await rig.settle(1)
        try? await Task.sleep(for: .milliseconds(2))
    }
    return true
}

/// The notification center of the rig's sessions (TPRemindersTests' FakeCenter, the parts the shell reaches).
@MainActor
final class FakeReminderCenter: ReminderNotificationCenter {
    var status: ReminderAuthorization = .authorized
    private(set) var requests: [String: ReminderRequest] = [:]
    var deliveredIds: [String] = []
    private(set) var categories = 0

    func authorization() async -> ReminderAuthorization { status }

    func requestAuthorization() async throws -> Bool { status == .authorized }

    func pending() async -> [PendingNotification] {
        requests.values.sorted { $0.id < $1.id }.map { PendingNotification(id: $0.id, request: $0) }
    }

    func add(_ request: ReminderRequest) async throws { requests[request.id] = request }

    func remove(ids: [String]) {
        for id in ids { requests[id] = nil }
    }

    func delivered() async -> [String] { deliveredIds }

    func removeDelivered(ids: [String]) { deliveredIds.removeAll { ids.contains($0) } }

    func registerCategory() { categories += 1 }
}

func captureEntry(_ title: String) -> CaptureEntry {
    CaptureEntry(id: Ids.uuidv7(), at: 1_800_000_000_000, title: title)
}

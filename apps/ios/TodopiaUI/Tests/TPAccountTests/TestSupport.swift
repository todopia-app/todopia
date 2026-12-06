// Port of apps/android/feature/account/src/test/kotlin/com/todopia/feature/account/TestSupport.kt and AccountFixture.kt:
// the server as a transport with canned answers, recording stores, a movable clock and a counted data wipe.
import Foundation
import TPAuth
import TPCore
import Testing

@testable import TPAccount

let tokenA = String(repeating: "A", count: 43)
let tokenB = String(repeating: "B", count: 43)
let signedOutError = #"{"error":"unauthenticated"}"#

let storedAccount = StoredAccount(token: tokenA, userId: "u1", workspaceId: "w1", email: "a@b.co")

/// An ordered record of what happened, from any thread.
nonisolated final class Log: @unchecked Sendable {
    private let lock = NSLock()
    private var lines: [String] = []

    func add(_ line: String) { lock.withLock { lines.append(line) } }

    var all: [String] { lock.withLock { lines } }

    func clear() { lock.withLock { lines.removeAll() } }

    func index(of line: String) -> Int? { all.firstIndex(of: line) }
}

/// A gate that holds a request (or a web session) until it is opened.
nonisolated final class Latch: @unchecked Sendable {
    private let lock = NSLock()
    private var isOpen = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func wait() async {
        await withCheckedContinuation { continuation in
            let ready = lock.withLock { () -> Bool in
                if isOpen { return true }
                waiters.append(continuation)
                return false
            }
            if ready { continuation.resume() }
        }
    }

    func open() {
        let toResume = lock.withLock { () -> [CheckedContinuation<Void, Never>] in
            isOpen = true
            defer { waiters = [] }
            return waiters
        }
        toResume.forEach { $0.resume() }
    }
}

nonisolated struct Seen: Sendable {
    let method: String
    let path: String
    let query: String?
    let authorization: String?
    let body: String
}

/// A stand-in for the server: no sockets, so the controller runs against the real `AuthAPI` with canned answers. Every
/// call is recorded in `seen` and, with its path, in the shared log. An unknown route answers 404 `not_found`.
nonisolated final class FakeServer: HTTPTransport, @unchecked Sendable {
    enum Answer: Sendable {
        case reply(status: Int, body: String, hold: Latch?)
        case unreachable
        case hang
    }

    private let lock = NSLock()
    private var routes: [String: Answer] = [:]
    private var recorded: [Seen] = []
    private let log: Log

    init(log: Log = Log()) { self.log = log }

    func route(_ method: String, _ path: String, _ status: Int, _ body: String = "{}", hold: Latch? = nil) {
        lock.withLock { routes["\(method) \(path)"] = .reply(status: status, body: body, hold: hold) }
    }

    func unreachable(_ method: String, _ path: String) {
        lock.withLock { routes["\(method) \(path)"] = .unreachable }
    }

    /// The call never answers (until it is cancelled).
    func hang(_ method: String, _ path: String) {
        lock.withLock { routes["\(method) \(path)"] = .hang }
    }

    var seen: [Seen] { lock.withLock { recorded } }

    func count(_ path: String) -> Int { seen.filter { $0.path == path }.count }

    func last(_ path: String) throws -> Seen {
        try #require(seen.last { $0.path == path }, "no request to \(path)")
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let url = try #require(request.url)
        let path = url.path.replacingOccurrences(of: "/api/auth/", with: "")
        let method = request.httpMethod ?? "GET"
        let body = request.httpBody.flatMap { String(data: $0, encoding: .utf8) } ?? ""
        let entry = Seen(
            method: method, path: path, query: url.query, authorization: request.value(forHTTPHeaderField: "Authorization"),
            body: body
        )
        let answer = lock.withLock { () -> Answer in
            recorded.append(entry)
            return routes["\(method) \(path)"] ?? .reply(status: 404, body: #"{"error":"not_found"}"#, hold: nil)
        }
        log.add("server:\(path)")
        switch answer {
        case .unreachable:
            throw URLError(.notConnectedToInternet)
        case .hang:
            try await Task.sleep(for: .seconds(60))
            throw URLError(.timedOut)
        case .reply(let status, let text, let hold):
            await hold?.wait()
            let response = try #require(
                HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)
            )
            return (Data(text.utf8), response)
        }
    }
}

func meJSON(
    userId: String = "u1", email: String = "a@b.co", workspace: String = "w1", token: String? = tokenA
) -> String {
    let tokenField = token.map { #","token":"\#($0)""# } ?? ""
    return #"{"user":{"id":"\#(userId)","email":"\#(email)","hasPassword":true,"providers":[]},"#
        + #""workspaceId":"\#(workspace)","attachments":false,"storage_quota":1000\#(tokenField)}"#
}

nonisolated struct StoreFailure: Error, Equatable { let name: String }

/// A `SessionStore` in memory that logs and can fail.
nonisolated final class MemorySessions: SessionStore, @unchecked Sendable {
    private let lock = NSLock()
    private var current: StoredAccount?
    private let log: Log
    var loadError: (any Error)?
    var saveError: (any Error)?
    var clearError: (any Error)?
    private(set) var clearCalls = 0

    init(log: Log, account: StoredAccount? = nil) {
        self.log = log
        current = account
    }

    var account: StoredAccount? {
        get { lock.withLock { current } }
        set { lock.withLock { current = newValue } }
    }

    func load() throws -> StoredAccount? {
        if let loadError { throw loadError }
        return account
    }

    func save(_ account: StoredAccount) throws {
        if let saveError { throw saveError }
        log.add("save:\(account.userId)")
        self.account = account
    }

    func clear() throws {
        lock.withLock { clearCalls += 1 }
        if let clearError { throw clearError }
        log.add("clear")
        account = nil
    }
}

nonisolated final class RecordingSignOuts: PendingSignOutStore, @unchecked Sendable {
    private let inner = InMemoryPendingSignOutStore()
    private let log: Log
    var addError: (any Error)?

    init(log: Log) { self.log = log }

    func all() -> [PendingSignOut] { inner.all() }

    func add(_ pending: PendingSignOut) throws {
        if let addError { throw addError }
        log.add("pending")
        inner.add(pending)
    }

    func remove(_ pending: PendingSignOut) { inner.remove(pending) }
}

/// A web session that answers from a closure over the start URL it was opened with.
@MainActor
final class FakeWebSession: WebAuthSession {
    private(set) var opened: [(url: URL, callback: WebAuthCallback)] = []
    var hold: Latch?
    var answer: (URL) -> WebAuthOutcome = { _ in .cancelled }

    func authenticate(url: URL, callback: WebAuthCallback) async -> WebAuthOutcome {
        opened.append((url, callback))
        await hold?.wait()
        return answer(url)
    }
}

/// Collects what `Faults.report` receives; installed once for the process (tests run in parallel, so each test looks
/// for the error it caused by its `StoreFailure.name`).
nonisolated final class FaultRecorder: FaultReporter, @unchecked Sendable {
    static let shared: FaultRecorder = {
        let recorder = FaultRecorder()
        Faults.install(recorder)
        return recorder
    }()

    private let lock = NSLock()
    private var entries: [(area: String, error: any Error)] = []

    func report(area: String, error: any Error) { lock.withLock { entries.append((area, error)) } }

    func areas(for name: String) -> [String] {
        lock.withLock { entries.filter { ($0.error as? StoreFailure)?.name == name }.map(\.area) }
    }
}

/// An `AccountController` over the fakes, with everything logged in `log` in the order it happened.
@MainActor
final class Fixture {
    let log = Log()
    let server: FakeServer
    let sessions: MemorySessions
    let signOuts: RecordingSignOuts
    let owner = InMemoryDataOwnerStore()
    let web = FakeWebSession()
    let clock = FixedClock(Date(timeIntervalSince1970: 1_800_000_000))
    private(set) var wipes = 0
    var wipeFails = false
    private var transport: (any HTTPTransport)?

    init() {
        _ = FaultRecorder.shared
        server = FakeServer(log: log)
        sessions = MemorySessions(log: log)
        signOuts = RecordingSignOuts(log: log)
    }

    var stores: AccountStores { AccountStores(signOuts: signOuts, owner: owner) }

    var ownerID: String? {
        get { owner.get() }
        set {
            if let newValue { owner.set(newValue) } else { owner.clear() }
        }
    }

    /// Replaces the fake server by another transport (a hanging one).
    func use(_ transport: any HTTPTransport) { self.transport = transport }

    func controller(
        configuration: AccountConfiguration = AccountConfiguration(serverURL: URL(string: "http://dope.test")!),
        supportsHTTPSCallback: Bool = true,
        signOutTimeout: Duration = .seconds(3)
    ) -> AccountController {
        let api = AuthAPI(baseURL: URL(string: "http://dope.test")!, transport: transport ?? server)
        return AccountController(
            api: api,
            sessions: sessions,
            stores: stores,
            configuration: configuration,
            wipeLocalData: { [self] in
                log.add("wipe")
                wipes += 1
                if wipeFails { throw StoreFailure(name: "disk") }
            },
            webSession: web,
            clock: clock,
            signOutTimeout: signOutTimeout,
            supportsHTTPSCallback: supportsHTTPSCallback
        )
    }

    /// A controller that has started, signed in as `storedAccount` with `owner`, the `me()` refresh answered.
    func signedInController(owner: String? = "u1") async -> AccountController {
        sessions.account = storedAccount
        ownerID = owner
        server.route("GET", "me", 200, meJSON(token: nil))
        let controller = self.controller()
        await controller.start()
        await controller.settle()
        return controller
    }
}

/// Polls `condition` (every 10 ms, at most 5 s).
func waitUntil(
    _ message: Comment = "the condition",
    sourceLocation: SourceLocation = #_sourceLocation,
    _ condition: @MainActor () -> Bool
) async {
    for _ in 0..<500 {
        if condition() { return }
        try? await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("timed out waiting for \(message)", sourceLocation: sourceLocation)
}

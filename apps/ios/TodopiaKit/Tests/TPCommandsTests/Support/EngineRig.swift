// No Kotlin counterpart (the Android commands are tested over a fake store only): the real `TPSync.Engine` on virtual
// time with an in-memory persistence and a scriptable socket and HTTP, so the runner is driven against the engine it
// runs on in the app. The doubles are the minimum of TPSyncTests' `VirtualScheduler`, `FakeSocket`, `FakeHttp` and
// `Rig` (test targets cannot share files).
import Foundation
import TPCore
import TPProto
@testable import TPSync

let RIG_WS = "01900000-0000-7000-8000-00000000aaaa"
let RIG_USER = "01900000-0000-7000-8000-00000000bbbb"

/// Kotlin's `StandardTestDispatcher`: actions run only when the test says so, in due order (FIFO within one instant).
// @unchecked Sendable: `post` may be called from any thread, so the jobs and the clock are guarded by `lock`; jobs run
// only on the main actor, outside the lock.
final class RigScheduler: SyncScheduler, @unchecked Sendable {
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
        let token = RigAction(action)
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

    private func takeDue() -> Job? {
        lock.withLock {
            var best: Int?
            for (i, j) in jobs.enumerated() where j.due <= now {
                if let b = best, (jobs[b].due, jobs[b].seq) <= (j.due, j.seq) { continue }
                best = i
            }
            guard let b = best else { return nil }
            return jobs.remove(at: b)
        }
    }

    /// Runs what is due now (and what that schedules for now).
    @MainActor
    func runCurrent() {
        while let j = takeDue() { j.run() }
    }
}

@MainActor
final class RigAction: ScheduledAction {
    private var action: (@MainActor () -> Void)?

    init(_ action: @escaping @MainActor () -> Void) { self.action = action }

    func fire() {
        guard let a = action else { return }
        action = nil
        a()
    }

    func cancel() { action = nil }
}

/// A socket the test drives; what the client sent is in `sent`.
@MainActor
final class RigSocket: SyncSocket {
    private let listener: any SocketListener
    private(set) var sent: [PbClientMessage] = []
    private var closed = false

    init(listener: any SocketListener) { self.listener = listener }

    func send(_ bytes: Data) -> Bool {
        if closed { return false }
        guard let m = try? PbClientMessage(serializedBytes: bytes) else { return false }
        sent.append(m)
        return true
    }

    func close() { closed = true }

    func open() { listener.onOpen() }

    func receive(_ m: PbServerMessage) { listener.onMessage(Wire.encode(m)) }

    func pushes() -> [PbPush] { sent.compactMap { if case let .push(p) = $0.msg { p } else { nil } } }

    func hellos() -> [PbHello] { sent.compactMap { if case let .hello(h) = $0.msg { h } else { nil } } }
}

@MainActor
final class RigSockets: WebSocketFactory {
    private(set) var sockets: [RigSocket] = []

    func connect(url: String, headers: [String: String], listener: any SocketListener) throws -> any SyncSocket {
        let s = RigSocket(listener: listener)
        sockets.append(s)
        return s
    }
}

@MainActor
final class RigCall: HttpCall {
    func cancel() {}
}

/// HTTP answered synchronously: the bootstrap returns `snapshot`, everything else 404.
@MainActor
final class RigHttp: SyncHttp {
    var snapshot = PbSnapshot()

    func execute(
        _ request: SyncRequest,
        completion: @escaping @Sendable (Result<SyncResponse, any Error>) -> Void
    ) -> any HttpCall {
        let path = URLComponents(string: request.url)?.path ?? request.url
        if path == "/sync/bootstrap" {
            completion(.success(SyncResponse(status: 200, body: Wire.encode(snapshot))))
        } else {
            completion(.success(SyncResponse(status: 404, body: Data())))
        }
        return RigCall()
    }
}

/// A persistence that keeps nothing: every start is a first start (a bootstrap).
final class MemoryPersistence: Persistence {
    func load(workspaceID: String) async throws -> Loaded { Loaded(meta: [:], rows: [], outbox: []) }
    func queue(_ op: PersistOp) {}
    func flush() async {}
    func wipe() async throws {}
    func close() async {}
}

/// The engine on virtual time, connected and caught up by `connect()`.
@MainActor
final class EngineRig {
    let scheduler = RigScheduler()
    let sockets = RigSockets()
    let http = RigHttp()
    let engine: Engine

    init(snapshot: PbSnapshot) {
        http.snapshot = snapshot
        engine = Engine(
            config: EngineConfig(baseURL: "https://tp.test", workspaceID: RIG_WS, userID: RIG_USER) { "secret" },
            persistence: MemoryPersistence(),
            network: SyncNetwork(webSockets: sockets, http: http),
            scheduler: scheduler,
            random: { 0.5 }
        )
    }

    func run() async {
        await engine.awaitStarting()
        scheduler.runCurrent()
    }

    var socket: RigSocket? { sockets.sockets.last }

    /// Start, bootstrap, open the socket, HelloAck and an empty caught-up delta.
    func connect() async throws {
        engine.start()
        await run()
        guard let s = socket else { throw RigError.noSocket }
        s.open()
        await run()
        s.receive(Self.message { $0.helloAck = PbHelloAck.with { $0.protocolVersion = UInt32(protocolVersion) } })
        let cursor = s.hellos().last?.subscriptions.first?.since ?? 0
        s.receive(Self.message {
            $0.delta = PbDelta.with {
                $0.workspaceID = RIG_WS
                $0.fromSyncID = cursor
                $0.toSyncID = cursor
                $0.caughtUp = true
            }
        })
        await run()
    }

    /// The server refuses `clientMutID` (a push result with one reject).
    func reject(_ clientMutID: String, _ code: PbRejectCode) async throws {
        guard let s = socket else { throw RigError.noSocket }
        s.receive(Self.message {
            $0.pushResult = PbPushResult.with {
                $0.results = [PbMutationResult.with {
                    $0.clientMutID = clientMutID
                    $0.reject = PbReject.with {
                        $0.code = code
                        $0.message = "no"
                    }
                }]
            }
        })
        await run()
    }

    /// The server acks `ids` at sync ids `from`, `from + 1`, ... (a push result).
    func ack(_ ids: [String], from: UInt64) async throws {
        guard let s = socket else { throw RigError.noSocket }
        s.receive(Self.message {
            $0.pushResult = PbPushResult.with {
                $0.results = ids.enumerated().map { i, id in
                    PbMutationResult.with {
                        $0.clientMutID = id
                        $0.ack = PbAck.with { $0.syncID = from + UInt64(i) }
                    }
                }
            }
        })
        await run()
    }

    func finish() async {
        engine.stop()
        await run()
    }

    private static func message(_ build: (inout PbServerMessage) -> Void) -> PbServerMessage {
        var m = PbServerMessage()
        build(&m)
        return m
    }
}

enum RigError: Error {
    case noSocket
}

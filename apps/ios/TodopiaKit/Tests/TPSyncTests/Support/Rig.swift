// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/Rig.kt: an engine on virtual time with a scriptable
// socket and HTTP (the web's sync-harness `startEngine`).
import Foundation
@testable import TPSync
import TPProto

@MainActor
final class Rig {
    let scheduler: VirtualScheduler
    let sockets: FakeWebSockets
    let http: FakeHttp
    let persistence: SqlitePersistence
    let engine: Engine
    var changes: [StoreChange] = []
    var rejects: [Rejection] = []
    private var tokens: [ListenerToken] = []

    /// The snapshot GET /sync/bootstrap answers; `bootstrapStatus` other than 200 fails it.
    var snapshot: PbSnapshot = TPSyncTests.snapshot(1)
    var bootstrapStatus = 200
    var pull: (UInt64) -> SyncResponse = { since in
        SyncResponse(status: 200, body: PbPullResponse.with { $0.toSyncID = since }.bytes)
    }
    var push: (Data) -> SyncResponse = { _ in SyncResponse(status: 500, body: Data()) }

    init(
        file: String = ":memory:",
        scheduler: VirtualScheduler = VirtualScheduler(),
        sockets: FakeWebSockets = FakeWebSockets(),
        http: FakeHttp = FakeHttp(),
        seed: UInt64 = 1,
        connectivity: (any Connectivity)? = nil
    ) {
        self.scheduler = scheduler
        self.sockets = sockets
        self.http = http
        persistence = SqlitePersistence(path: file)
        let random = RandomBox(seed)
        engine = Engine(
            config: EngineConfig(baseURL: "https://tp.test", workspaceID: WS, userID: USER) { "secret" },
            persistence: persistence,
            network: SyncNetwork(webSockets: sockets, http: http),
            scheduler: scheduler,
            connectivity: connectivity,
            random: { random.double() }
        )
        tokens.append(engine.addListener { [unowned self] in self.changes.append($0) })
        tokens.append(engine.addRejectListener { [unowned self] in self.rejects.append($0) })
        http.handler = { [unowned self] req in
            let path = FakeHttp.path(req.url)
            switch path {
            case "/sync/bootstrap":
                return SyncResponse(
                    status: self.bootstrapStatus,
                    body: self.bootstrapStatus == 200 ? self.snapshot.bytes : Data()
                )
            case "/sync/pull":
                return self.pull(UInt64(FakeHttp.query(req.url)["since"] ?? "") ?? 0)
            case "/sync/push":
                return self.push(req.body ?? Data())
            default:
                return SyncResponse(status: 404, body: Data())
            }
        }
    }

    /// Kotlin's `runCurrent`: what a started hydrate needs, then every action due now.
    func run() async {
        await engine.awaitStarting()
        scheduler.runCurrent()
    }

    /// Kotlin's `advanceTimeBy`.
    func advance(_ ms: Int64) { scheduler.advance(by: ms) }

    var socket: FakeSocket { sockets.last }

    /// Start, bootstrap, open the socket and catch up (an empty caught-up delta).
    @discardableResult
    func connect() async -> FakeSocket {
        engine.start()
        await run()
        return await handshake()
    }

    /// Open the newest socket, HelloAck, and an empty caught-up delta at the engine's cursor.
    @discardableResult
    func handshake(caughtUp: Bool = true) async -> FakeSocket {
        let s = socket
        s.open()
        await run()
        s.receive(serverMessage { $0.helloAck = PbHelloAck.with { $0.protocolVersion = UInt32(protocolVersion) } })
        let cursor = s.hellos().last?.subscriptions.first?.since ?? 0
        if caughtUp { s.receive(serverMessage { $0.delta = TPSyncTests.delta(cursor, cursor, caughtUp: true) }) }
        await run()
        return s
    }

    func delta(_ from: UInt64, _ to: UInt64, _ changes: PbChange..., caughtUp: Bool = false) async {
        socket.receive(serverMessage { $0.delta = TPSyncTests.delta(from, to, changes, caughtUp: caughtUp) })
        await run()
    }

    func ack(_ pairs: (String, UInt64)...) async { await ack(pairs) }

    func ack(_ pairs: [(String, UInt64)]) async {
        let result = PbPushResult.with {
            $0.results = pairs.map { id, sync in
                PbMutationResult.with {
                    $0.clientMutID = id
                    $0.ack = PbAck.with { $0.syncID = sync }
                }
            }
        }
        socket.receive(serverMessage { $0.pushResult = result })
        await run()
    }

    func reject(_ id: String, _ code: PbRejectCode) async {
        let result = PbPushResult.with {
            $0.results = [
                PbMutationResult.with {
                    $0.clientMutID = id
                    $0.reject = PbReject.with {
                        $0.code = code
                        $0.message = "no"
                    }
                },
            ]
        }
        socket.receive(serverMessage { $0.pushResult = result })
        await run()
    }

    /// The ids of the mutations in each push the socket sent.
    func pushed() -> [[String]] { socket.pushes().map { $0.mutations.map(\.clientMutID) } }

    /// Stop the engine and let its last actions run (the Kotlin `engineTest`'s `finally`).
    func finish() async {
        engine.stop()
        await run()
    }
}

/// Kotlin's `engineTest`: a rig, the test, then a stopped engine.
@MainActor
func engineTest(_ body: (Rig) async throws -> Void) async throws {
    let r = Rig()
    do {
        try await body(r)
    } catch {
        await r.finish()
        throw error
    }
    await r.finish()
}

// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/OkHttpNetworkTest.kt: the URLSession adapters against a
// real HTTP server on 127.0.0.1 — headers, gzip, the WebSocket upgrade and its frames, close codes, the headers-only
// timeout. The engine runs on the real main queue (`MainScheduler`).
import Compression
import Foundation
import Testing
@testable import TPSync
import TPProto

/// gzip (RFC 1952) of `data`: a header, raw deflate (Compression's ZLIB), the CRC-32 and the size.
private func gzip(_ data: Data) -> Data {
    var out = Data([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0x03])
    let capacity = data.count + 1024
    var deflated = [UInt8](repeating: 0, count: capacity)
    let n = data.withUnsafeBytes { src in
        compression_encode_buffer(
            &deflated, capacity, src.bindMemory(to: UInt8.self).baseAddress!, data.count, nil, COMPRESSION_ZLIB
        )
    }
    out.append(contentsOf: deflated[0..<n])
    var crc: UInt32 = 0xffff_ffff
    for byte in data {
        crc ^= UInt32(byte)
        for _ in 0..<8 { crc = crc & 1 == 1 ? (crc >> 1) ^ 0xedb8_8320 : crc >> 1 }
    }
    crc ^= 0xffff_ffff
    for v in [crc, UInt32(truncatingIfNeeded: data.count)] {
        out.append(contentsOf: [UInt8(v & 0xff), UInt8((v >> 8) & 0xff), UInt8((v >> 16) & 0xff), UInt8(v >> 24)])
    }
    return out
}

/// Frames the server received (on its queue).
// @unchecked Sendable: `items` is guarded by `lock`.
private final class FrameLog: @unchecked Sendable {
    private let lock = NSLock()
    private var items: [PbClientMessage] = []

    func add(_ m: PbClientMessage) { lock.withLock { items.append(m) } }

    var hellos: [PbHello] { lock.withLock { items.compactMap { if case .hello(let h) = $0.msg { h } else { nil } } } }
}

@MainActor
/// Waits for `check` (an upper bound: it returns as soon as `check` holds). Generous, because Swift Testing runs suites in
/// parallel and the budget suite saturates the CPU of a simulator run.
private func until(_ what: String, seconds: Double = 20, _ check: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
    while !check() {
        if ContinuousClock.now > deadline {
            Issue.record("timed out waiting for: \(what)")
            return
        }
        try await Task.sleep(for: .milliseconds(10))
    }
}

/// Answers a Hello with HelloAck and an empty caught-up delta at `cursor`.
private func helloResponder(_ frames: FrameLog, cursor: UInt64) -> LoopbackServer.Reply {
    .webSocket { peer in
        peer.onMessage = { peer, bytes in
            guard let m = try? PbClientMessage(serializedBytes: bytes) else { return }
            frames.add(m)
            if case .hello = m.msg {
                peer.send(serverMessage { $0.helloAck = PbHelloAck.with { $0.protocolVersion = UInt32(protocolVersion) } }.bytes)
                peer.send(serverMessage { $0.delta = delta(cursor, cursor, caughtUp: true) }.bytes)
            }
        }
    }
}

@MainActor
@Suite(.serialized)
struct URLSessionNetworkTests {
    private func engine(_ base: String, _ net: URLSessionNetwork, token: String) -> Engine {
        Engine(
            config: EngineConfig(baseURL: base + "/", workspaceID: WS, userID: USER) { token },
            persistence: SqlitePersistence(path: ":memory:"),
            network: net.network
        )
    }

    @Test func theEngineBootstrapsWithBearerAndProtocolHeadersOverGzipAndSaysHelloOnTheSocket() async throws {
        let server = LoopbackServer()
        let frames = FrameLog()
        server.enqueue(.ok(
            gzip(snapshot(4, tasks: [task("t1", "from the server")]).bytes),
            headers: [("Content-Type", "application/x-protobuf"), ("Content-Encoding", "gzip")]
        ))
        server.enqueue(helloResponder(frames, cursor: 4))
        let base = try await server.start()
        let net = URLSessionNetwork()
        let e = engine(base, net, token: "tok-123")
        e.start()
        try await until("synced") { e.status == .synced }

        let requests = server.requests
        try #require(requests.count == 2)
        let bootstrap = requests[0]
        #expect(bootstrap.target == "/sync/bootstrap?ws=\(WS)")
        #expect(bootstrap.headers["authorization"] == "Bearer tok-123")
        #expect(bootstrap.headers["x-tp-protocol"] == String(protocolVersion))
        #expect(bootstrap.headers["accept"] == "application/x-protobuf")
        #expect(bootstrap.headers["accept-encoding"]?.contains("gzip") == true)
        #expect(bootstrap.headers["origin"] == nil)

        let upgrade = requests[1]
        #expect(upgrade.target == "/sync/ws")
        #expect(upgrade.headers["authorization"] == "Bearer tok-123")
        #expect(upgrade.headers["x-tp-protocol"] == String(protocolVersion))
        #expect(upgrade.headers["origin"] == nil)

        #expect(frames.hellos.map { $0.subscriptions.map(\.since) } == [[4]])
        #expect(e.tasks["t1"]?.title == "from the server")
        e.stop()
        await e.close()
        net.invalidate()
        server.stop()
    }

    @Test func aRefusedUpgradeReportsItsStatus() async throws {
        let server = LoopbackServer()
        server.enqueue(.ok(snapshot(1).bytes))
        server.enqueue(.status(401))
        let base = try await server.start()
        let net = URLSessionNetwork()
        let e = engine(base, net, token: "revoked")
        e.start()
        try await until("session lost") { e.status == .sessionLost }
        #expect(server.requests.count == 2)
        await e.close()
        net.invalidate()
        server.stop()
    }

    @Test func aRevokedSessionClosesWith4401AndIsLost() async throws {
        let server = LoopbackServer()
        server.enqueue(.ok(snapshot(1).bytes))
        server.enqueue(.webSocket { peer in
            peer.onMessage = { peer, _ in peer.close(code: 4401, reason: "unauthenticated") }
        })
        let base = try await server.start()
        let net = URLSessionNetwork()
        let e = engine(base, net, token: "tok")
        e.start()
        try await until("session lost") { e.status == .sessionLost }
        await e.close()
        net.invalidate()
        server.stop()
    }

    private func execute(_ net: URLSessionNetwork, _ request: SyncRequest) async -> Result<SyncResponse, any Error> {
        await withCheckedContinuation { c in _ = net.execute(request) { c.resume(returning: $0) } }
    }

    @Test func theHttpTimeoutCoversTheHeadersOnlyNotTheBodyDownload() async throws {
        // 12 kB at 1 kB per 100 ms: the body takes over a second, the headers arrive at once.
        let server = LoopbackServer()
        server.enqueue(.http(status: 200, headers: [], body: Data(count: 12_000), headersDelayMs: 0, chunk: (1_000, 100)))
        let base = try await server.start()
        let net = URLSessionNetwork()
        let started = ContinuousClock.now
        let res = try await execute(net, SyncRequest(
            method: "GET", url: base + "/sync/bootstrap", headers: [:], body: nil, headersTimeoutMs: 300
        )).get()
        #expect(res.status == 200)
        #expect(res.body.count == 12_000)
        #expect(ContinuousClock.now - started > .milliseconds(600), "the body outlasted the headers timeout")
        net.invalidate()
        server.stop()
    }

    @Test func aServerThatNeverSendsHeadersTimesOutAsANetworkFailure() async throws {
        let server = LoopbackServer()
        server.enqueue(.http(status: 200, headers: [], body: Data(), headersDelayMs: 5_000, chunk: nil))
        let base = try await server.start()
        let net = URLSessionNetwork()
        let result = await execute(net, SyncRequest(
            method: "GET", url: base + "/sync/bootstrap", headers: [:], body: nil, headersTimeoutMs: 200
        ))
        switch result {
        case .success(let r): Issue.record("expected a timeout, got \(r.status)")
        case .failure(let e): #expect(e as? NetworkError == NetworkError("timeout"), "was \(e)")
        }
        net.invalidate()
        server.stop()
    }

    /// Review finding 6: sync answers are never cached, even when the configuration given has a cache and the server
    /// says the answer may be kept.
    @Test func syncAnswersAreNeverCachedWhateverTheConfigurationSays() async throws {
        let server = LoopbackServer()
        for body in ["one", "two"] { server.enqueue(.ok(Data(body.utf8), headers: [("Cache-Control", "max-age=3600")])) }
        let base = try await server.start()
        let cache = URLCache(memoryCapacity: 1 << 20, diskCapacity: 0)
        let given = URLSessionConfiguration.ephemeral
        given.urlCache = cache
        given.requestCachePolicy = .returnCacheDataElseLoad
        let net = URLSessionNetwork(configuration: given)
        #expect(net.configuration.urlCache == nil)
        #expect(net.configuration.requestCachePolicy == .reloadIgnoringLocalCacheData)
        #expect(given.urlCache === cache) // the caller's configuration is left alone
        let request = SyncRequest(method: "GET", url: base + "/sync/bootstrap?ws=\(WS)", headers: [:], body: nil)
        let first = try await execute(net, request).get()
        let second = try await execute(net, request).get()
        #expect(first.body == Data("one".utf8))
        #expect(second.body == Data("two".utf8)) // asked again, not served from a cache
        #expect(server.requests.count == 2)
        #expect(cache.currentMemoryUsage == 0)
        net.invalidate()
        server.stop()
    }

    @Test func aBodyIsPostedWithItsHeaders() async throws {
        let server = LoopbackServer()
        server.enqueue(.ok(Data("ok".utf8)))
        let base = try await server.start()
        let net = URLSessionNetwork()
        let res = try await execute(net, SyncRequest(
            method: "POST",
            url: base + "/sync/push?ws=\(WS)",
            headers: ["Content-Type": "application/x-protobuf", "X-TP-Protocol": "7"],
            body: Data([1, 2, 3])
        )).get()
        #expect(res.status == 200)
        #expect(res.body == Data("ok".utf8))
        let req = try #require(server.requests.first)
        #expect(req.method == "POST")
        #expect(req.body == Data([1, 2, 3]))
        #expect(req.headers["content-type"] == "application/x-protobuf")
        net.invalidate()
        server.stop()
    }
}

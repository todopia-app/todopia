// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/TestNet.kt (the test doubles of web/test/sync-harness.ts):
// a scriptable WebSocket and an HTTP backend.
import Foundation
@testable import TPSync
import TPProto

/// A socket the test drives: `open`, `receive`, `drop`, `fail`; what the client sent is in `sent`.
@MainActor
final class FakeSocket: SyncSocket {
    let url: String
    let headers: [String: String]
    private let listener: any SocketListener
    private(set) var sent: [PbClientMessage] = []
    private(set) var closed = false
    private(set) var closeCalls = 0

    /// Set by a simulation: called for every frame the client sends.
    var onSend: ((PbClientMessage) -> Void)?

    init(url: String, headers: [String: String], listener: any SocketListener) {
        self.url = url
        self.headers = headers
        self.listener = listener
    }

    func send(_ bytes: Data) -> Bool {
        if closed { return false }
        guard let m = try? PbClientMessage(serializedBytes: bytes) else { return false }
        sent.append(m)
        onSend?(m)
        return true
    }

    func close() {
        closeCalls += 1
        closed = true
    }

    // MARK: test controls

    func open() { listener.onOpen() }

    func receive(_ m: PbServerMessage) {
        listener.onMessage(m.bytes) // a frame may race the close: the transport ignores it
    }

    /// The peer went away; `code` / `reason` are its close frame's.
    func drop(code: Int = 1006, reason: String = "") {
        closed = true
        listener.onClosed(code: code, reason: reason)
    }

    /// The connection failed (a refused upgrade with `status`, or an I/O error).
    func fail(_ status: Int? = nil) {
        closed = true
        listener.onFailure(httpStatus: status)
    }

    func pushes() -> [PbPush] {
        sent.compactMap { if case .push(let p) = $0.msg { p } else { nil } }
    }

    func pings() -> Int { sent.count { if case .ping = $0.msg { true } else { false } } }

    func hellos() -> [PbHello] {
        sent.compactMap { if case .hello(let h) = $0.msg { h } else { nil } }
    }
}

@MainActor
final class FakeWebSockets: WebSocketFactory {
    private(set) var sockets: [FakeSocket] = []

    /// Called for each new socket (a simulation wires it to its server).
    var onConnect: ((FakeSocket) -> Void)?

    func connect(url: String, headers: [String: String], listener: any SocketListener) throws -> any SyncSocket {
        let s = FakeSocket(url: url, headers: headers, listener: listener)
        sockets.append(s)
        onConnect?(s)
        return s
    }

    var last: FakeSocket {
        guard let s = sockets.last else { preconditionFailure("no socket was opened") }
        return s
    }
}

@MainActor
final class NoopCall: HttpCall {
    func cancel() {}
}

/// HTTP answered by `handler` (synchronously); every request is recorded.
@MainActor
final class FakeHttp: SyncHttp {
    var handler: (SyncRequest) throws -> SyncResponse = { _ in SyncResponse(status: 404, body: Data()) }
    private(set) var requests: [SyncRequest] = []

    func execute(
        _ request: SyncRequest,
        completion: @escaping @Sendable (Result<SyncResponse, any Error>) -> Void
    ) -> any HttpCall {
        requests.append(request)
        completion(Result { try handler(request) })
        return NoopCall()
    }

    /// "GET /sync/bootstrap" for each request.
    func paths() -> [String] { requests.map { "\($0.method) \(Self.path($0.url))" } }

    static func path(_ url: String) -> String {
        guard let c = URLComponents(string: url) else { return url }
        return c.path
    }

    static func query(_ url: String) -> [String: String] {
        var out: [String: String] = [:]
        for item in URLComponents(string: url)?.queryItems ?? [] { out[item.name] = item.value ?? "" }
        return out
    }
}

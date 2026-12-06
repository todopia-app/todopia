// Port of MockWebServer's role in apps/android/auth/src/test/kotlin/com/todopia/auth/AuthApiTest.kt: a real HTTP/1.1
// server on 127.0.0.1 (Network.framework, first-party) so the tests see what `URLSessionTransport` puts on the wire —
// headers, bodies, cookies, redirects — not what a fake was handed.
import Foundation
import Network

/// Answers queued replies in order, one per connection (`Connection: close`), and records every request.
final class LocalHTTPServer: @unchecked Sendable {
    struct Reply: Sendable {
        var status: Int
        var body: String
        var headers: [(String, String)]
    }

    struct Recorded: Sendable {
        let method: String
        /// The request target: the path and the query, as sent.
        let target: String
        /// Header names lower-cased.
        let headers: [String: String]
        let body: Data

        var path: String { String(target.split(separator: "?", maxSplits: 1).first ?? "") }
        var bodyText: String { String(decoding: body, as: UTF8.self) }
        func header(_ name: String) -> String? { headers[name.lowercased()] }
    }

    private let lock = NSLock()
    private var replies: [Reply] = []
    private var recorded: [Recorded] = []
    private let listener: NWListener
    private let queue = DispatchQueue(label: "LocalHTTPServer")

    init() async throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
        let listener = try NWListener(using: parameters)
        self.listener = listener
        listener.newConnectionHandler = { [weak self] connection in self?.accept(connection) }
        let queue = queue
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
            let once = Once()
            listener.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if once.claim() { continuation.resume() }
                case .failed(let error):
                    if once.claim() { continuation.resume(throwing: error) }
                default:
                    break
                }
            }
            listener.start(queue: queue)
        }
    }

    var port: UInt16 { listener.port?.rawValue ?? 0 }

    deinit {
        listener.cancel()
    }

    /// The base URL of this server, with a trailing slash.
    var url: URL { URL(string: "http://127.0.0.1:\(port)/")! }

    func url(_ path: String) -> URL { URL(string: "http://127.0.0.1:\(port)\(path)")! }

    func enqueue(_ status: Int, _ body: String = "", headers: [(String, String)] = []) {
        lock.withLock { replies.append(Reply(status: status, body: body, headers: headers)) }
    }

    /// The requests received so far, oldest first.
    var requests: [Recorded] { lock.withLock { recorded } }

    var requestCount: Int { lock.withLock { recorded.count } }

    /// The oldest request not yet taken.
    func takeRequest() -> Recorded? {
        lock.withLock { recorded.isEmpty ? nil : recorded.removeFirst() }
    }

    /// Stops listening: later requests fail to connect.
    func close() {
        listener.cancel()
    }

    private func accept(_ connection: NWConnection) {
        connection.start(queue: queue)
        receive(connection, buffer: Data())
    }

    private func receive(_ connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, isComplete, error in
            guard let self else { return }
            var buffer = buffer
            if let data { buffer.append(data) }
            if let request = Self.parse(buffer) {
                respond(to: request, on: connection)
            } else if isComplete || error != nil {
                connection.cancel()
            } else {
                receive(connection, buffer: buffer)
            }
        }
    }

    private func respond(to request: Recorded, on connection: NWConnection) {
        let reply: Reply = lock.withLock {
            recorded.append(request)
            return replies.isEmpty ? Reply(status: 500, body: "no reply queued", headers: []) : replies.removeFirst()
        }
        var head = "HTTP/1.1 \(reply.status) Status\r\nContent-Length: \(reply.body.utf8.count)\r\nConnection: close\r\n"
        for (name, value) in reply.headers { head += "\(name): \(value)\r\n" }
        head += "\r\n"
        let bytes = Data(head.utf8) + Data(reply.body.utf8)
        connection.send(content: bytes, completion: .contentProcessed { _ in connection.cancel() })
    }

    /// A complete request in `buffer` (the head and `Content-Length` bytes of body), or nil while it is incomplete.
    private static func parse(_ buffer: Data) -> Recorded? {
        guard let end = buffer.range(of: Data("\r\n\r\n".utf8)) else { return nil }
        let head = String(decoding: buffer[..<end.lowerBound], as: UTF8.self)
        var lines = head.components(separatedBy: "\r\n")
        let start = lines.removeFirst().split(separator: " ")
        guard start.count >= 2 else { return nil }
        var headers: [String: String] = [:]
        for line in lines {
            guard let colon = line.firstIndex(of: ":") else { continue }
            let name = line[..<colon].lowercased()
            let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            headers[name] = headers[name].map { "\($0), \(value)" } ?? value
        }
        let length = Int(headers["content-length"] ?? "0") ?? 0
        let body = buffer[end.upperBound...]
        guard body.count >= length else { return nil }
        return Recorded(
            method: String(start[0]),
            target: String(start[1]),
            headers: headers,
            body: Data(body.prefix(length))
        )
    }
}

/// True the first time only (a continuation is resumed once).
private final class Once: @unchecked Sendable {
    private let lock = NSLock()
    private var claimed = false

    func claim() -> Bool {
        lock.withLock {
            defer { claimed = true }
            return !claimed
        }
    }
}

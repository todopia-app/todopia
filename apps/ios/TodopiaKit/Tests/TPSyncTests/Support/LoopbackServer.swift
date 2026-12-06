// The test counterpart of OkHttp's MockWebServer that OkHttpNetworkTest.kt uses: a tiny HTTP/1.1 and WebSocket
// (RFC 6455) server on 127.0.0.1 over Network.framework. Replies are queued and answer requests in order; every
// request is recorded with its headers.
import CryptoKit
import Foundation
import Network

// @unchecked Sendable: every mutable property is touched only on `queue` (the listener's and the connections' queue).
final class LoopbackServer: @unchecked Sendable {
    struct Request: Sendable {
        let method: String
        let target: String
        /// Lowercased names.
        let headers: [String: String]
        let body: Data
    }

    enum Reply: Sendable {
        /// `chunk` throttles the body (bytes per write, ms between writes); `headersDelayMs` holds everything back.
        case http(status: Int, headers: [(String, String)], body: Data, headersDelayMs: Int, chunk: (Int, Int)?)
        /// Upgrade and hand the socket to `script`.
        case webSocket(@Sendable (WebSocketPeer) -> Void)

        static func ok(_ body: Data, headers: [(String, String)] = []) -> Reply {
            .http(status: 200, headers: headers, body: body, headersDelayMs: 0, chunk: nil)
        }

        static func status(_ s: Int) -> Reply { .http(status: s, headers: [], body: Data(), headersDelayMs: 0, chunk: nil) }
    }

    private let queue = DispatchQueue(label: "app.todopia.test.loopback")
    private var listener: NWListener?
    private var replies: [Reply] = []
    private var recorded: [Request] = []
    private var connections: [NWConnection] = []
    private var peers: [WebSocketPeer] = []

    func enqueue(_ r: Reply) { queue.sync { replies.append(r) } }

    var requests: [Request] { queue.sync { recorded } }

    /// Starts listening; returns the base URL (`http://127.0.0.1:<port>`).
    func start() async throws -> String {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        let l = try NWListener(using: params)
        listener = l
        l.newConnectionHandler = { [weak self] c in self?.accept(c) }
        let port: UInt16 = try await withCheckedThrowingContinuation { cont in
            let once = Once()
            l.stateUpdateHandler = { state in
                switch state {
                case .ready: if once.take() { cont.resume(returning: l.port?.rawValue ?? 0) }
                case .failed(let e): if once.take() { cont.resume(throwing: e) }
                default: break
                }
            }
            l.start(queue: queue)
        }
        return "http://127.0.0.1:\(port)"
    }

    func stop() {
        queue.sync {
            for c in connections { c.cancel() }
            connections = []
            peers = []
            listener?.cancel()
            listener = nil
        }
    }

    // MARK: connections (on queue)

    private func accept(_ c: NWConnection) {
        connections.append(c)
        c.start(queue: queue)
        readRequest(c, Data())
    }

    private func readRequest(_ c: NWConnection, _ buffer: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { [weak self] data, _, done, error in
            guard let self else { return }
            var buf = buffer
            if let data { buf.append(data) }
            if let end = buf.range(of: Data("\r\n\r\n".utf8)) {
                let head = String(decoding: buf[..<end.lowerBound], as: UTF8.self)
                var lines = head.components(separatedBy: "\r\n")
                let first = lines.removeFirst().split(separator: " ")
                var headers: [String: String] = [:]
                for line in lines {
                    guard let colon = line.firstIndex(of: ":") else { continue }
                    let k = line[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
                    headers[k] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
                }
                let length = Int(headers["content-length"] ?? "") ?? 0
                let bodyStart = end.upperBound
                if buf.count - bodyStart < length {
                    if error == nil, !done { self.readRequest(c, buf) }
                    return
                }
                let body = Data(buf[bodyStart..<(bodyStart + length)])
                let req = Request(
                    method: first.first.map(String.init) ?? "",
                    target: first.count > 1 ? String(first[1]) : "",
                    headers: headers,
                    body: body
                )
                self.recorded.append(req)
                self.reply(c, req)
                return
            }
            if error == nil, !done { self.readRequest(c, buf) }
        }
    }

    private func reply(_ c: NWConnection, _ req: Request) {
        guard !replies.isEmpty else {
            return send(c, status: 404, headers: [], body: Data(), close: true)
        }
        switch replies.removeFirst() {
        case .http(let status, let headers, let body, let delay, let chunk):
            queue.asyncAfter(deadline: .now() + .milliseconds(delay)) { [weak self] in
                guard let self else { return }
                if let (size, every) = chunk {
                    self.sendHead(c, status: status, headers: headers, length: body.count)
                    self.drip(c, body, size: size, everyMs: every)
                } else {
                    self.send(c, status: status, headers: headers, body: body, close: false)
                }
            }
        case .webSocket(let script):
            let key = req.headers["sec-websocket-key"] ?? ""
            let accept = Data(Insecure.SHA1.hash(data: Data((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8)))
                .base64EncodedString()
            let head = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Accept: \(accept)\r\n\r\n"
            c.send(content: Data(head.utf8), completion: .contentProcessed { _ in })
            let peer = WebSocketPeer(connection: c, queue: queue)
            peers.append(peer)
            script(peer)
            peer.read()
        }
    }

    private func sendHead(_ c: NWConnection, status: Int, headers: [(String, String)], length: Int) {
        var head = "HTTP/1.1 \(status) \(status == 200 ? "OK" : "Status")\r\nContent-Length: \(length)\r\n"
        for (k, v) in headers { head += "\(k): \(v)\r\n" }
        head += "\r\n"
        c.send(content: Data(head.utf8), completion: .contentProcessed { _ in })
    }

    private func send(_ c: NWConnection, status: Int, headers: [(String, String)], body: Data, close: Bool) {
        sendHead(c, status: status, headers: headers + (close ? [("Connection", "close")] : []), length: body.count)
        c.send(content: body, completion: .contentProcessed { _ in })
        readRequest(c, Data()) // keep-alive: the next request on this connection
    }

    private func drip(_ c: NWConnection, _ body: Data, size: Int, everyMs: Int) {
        guard !body.isEmpty else { return readRequest(c, Data()) }
        c.send(content: body.prefix(size), completion: .contentProcessed { _ in })
        let rest = body.dropFirst(size)
        queue.asyncAfter(deadline: .now() + .milliseconds(everyMs)) { [weak self] in
            self?.drip(c, Data(rest), size: size, everyMs: everyMs)
        }
    }
}

/// The server's end of an upgraded connection: binary frames out, the client's (masked) frames in.
// @unchecked Sendable: `onMessage` and the buffer are touched only on `queue`.
final class WebSocketPeer: @unchecked Sendable {
    private let connection: NWConnection
    private let queue: DispatchQueue
    private var buffer = Data()

    /// Each binary frame the client sent (on the server's queue).
    var onMessage: (@Sendable (WebSocketPeer, Data) -> Void)?

    init(connection: NWConnection, queue: DispatchQueue) {
        self.connection = connection
        self.queue = queue
    }

    func send(_ payload: Data) { frame(0x2, payload) }

    /// A close frame with `code` and `reason`.
    func close(code: UInt16, reason: String) {
        var p = Data([UInt8(code >> 8), UInt8(code & 0xff)])
        p.append(Data(reason.utf8))
        frame(0x8, p)
    }

    private func frame(_ opcode: UInt8, _ payload: Data) {
        var f = Data([0x80 | opcode])
        if payload.count < 126 {
            f.append(UInt8(payload.count))
        } else if payload.count <= 0xffff {
            f.append(126)
            f.append(contentsOf: [UInt8(payload.count >> 8), UInt8(payload.count & 0xff)])
        } else {
            f.append(127)
            for i in (0..<8).reversed() { f.append(UInt8((payload.count >> (8 * i)) & 0xff)) }
        }
        f.append(payload)
        connection.send(content: f, completion: .contentProcessed { _ in })
    }

    func read() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { [weak self] data, _, done, error in
            guard let self else { return }
            if let data { self.buffer.append(data) }
            self.parse()
            if error == nil, !done { self.read() }
        }
    }

    private func parse() {
        while true {
            let b = [UInt8](buffer)
            guard b.count >= 2 else { return }
            let opcode = b[0] & 0x0f
            var len = Int(b[1] & 0x7f)
            var i = 2
            if len == 126 {
                guard b.count >= 4 else { return }
                len = Int(b[2]) << 8 | Int(b[3])
                i = 4
            } else if len == 127 {
                guard b.count >= 10 else { return }
                len = (2..<10).reduce(0) { $0 << 8 | Int(b[$1]) }
                i = 10
            }
            let masked = b[1] & 0x80 != 0
            let maskStart = i
            if masked { i += 4 }
            guard b.count >= i + len else { return }
            var payload = [UInt8](b[i..<(i + len)])
            if masked { for j in payload.indices { payload[j] ^= b[maskStart + j % 4] } }
            buffer = Data(b[(i + len)...])
            if opcode == 0x2 { onMessage?(self, Data(payload)) }
            if opcode == 0x8 { connection.cancel() }
        }
    }
}

/// Resumes a continuation once.
// @unchecked Sendable: `taken` is guarded by `lock`.
final class Once: @unchecked Sendable {
    private let lock = NSLock()
    private var taken = false

    func take() -> Bool {
        lock.withLock {
            if taken { return false }
            taken = true
            return true
        }
    }
}

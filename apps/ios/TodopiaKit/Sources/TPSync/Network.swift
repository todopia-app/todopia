// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/Network.kt: the two network seams of the transport;
// `URLSessionNetwork` implements both. Callbacks arrive on any thread; the transport decodes there and hops to the main
// actor through its `SyncScheduler`.
public import Foundation

/// The transport's network.
@MainActor
public struct SyncNetwork {
    public let webSockets: any WebSocketFactory
    public let http: any SyncHttp

    public init(webSockets: any WebSocketFactory, http: any SyncHttp) {
        self.webSockets = webSockets
        self.http = http
    }
}

/// Where and as whom the transport connects.
public struct TransportConfig: Sendable {
    /// Origin (and optional path prefix) of the server, e.g. `https://todopia.app`.
    public let baseURL: String
    public let workspaceID: String
    /// The session's bearer token (ADR 0044), read before every request and every WebSocket attempt, so a sign-out
    /// takes effect at once. nil sends no `Authorization` header. Any thread.
    public let token: @Sendable () -> String?

    public init(baseURL: String, workspaceID: String, token: @escaping @Sendable () -> String?) {
        self.baseURL = baseURL
        self.workspaceID = workspaceID
        self.token = token
    }
}

/// Opens WebSockets (called on the main actor). The listener may be called on any thread, in order; the transport hops
/// to its own.
@MainActor
public protocol WebSocketFactory: AnyObject {
    func connect(url: String, headers: [String: String], listener: any SocketListener) throws -> any SyncSocket
}

@MainActor
public protocol SyncSocket: AnyObject {
    /// Queue a binary frame; false when the socket is closing or closed.
    func send(_ bytes: Data) -> Bool

    func close()
}

/// What a socket reports, on any thread, in order, and nothing after `onClosed` or `onFailure`.
public protocol SocketListener: Sendable {
    func onOpen()

    /// A frame: its bytes, or nil for a text frame (not part of the protocol).
    func onMessage(_ bytes: Data?)

    /// The peer closed the socket with `code` and `reason`.
    func onClosed(code: Int, reason: String)

    /// The connection failed: a refused upgrade with its HTTP status, or an I/O failure (nil).
    func onFailure(httpStatus: Int?)
}

/// One HTTP request of the transport, its headers complete. `headersTimeoutMs` bounds the wait for the response headers
/// only (0 = unbounded), as the web's timer, which is cleared once `fetch` resolves: the body that follows is bounded by
/// the session's per-read timeout, so a large snapshot on a slow link is never cut off by it.
public struct SyncRequest: Sendable {
    public let method: String
    public let url: String
    public let headers: [String: String]
    public let body: Data?
    public let headersTimeoutMs: Int64

    public init(method: String, url: String, headers: [String: String], body: Data?, headersTimeoutMs: Int64 = 0) {
        self.method = method
        self.url = url
        self.headers = headers
        self.body = body
        self.headersTimeoutMs = headersTimeoutMs
    }
}

/// An HTTP answer, its body read; header names lowercase.
public struct SyncResponse: Sendable {
    public let status: Int
    public let body: Data
    public let headers: [String: String]

    public init(status: Int, body: Data, headers: [String: String] = [:]) {
        self.status = status
        self.body = body
        self.headers = headers
    }
}

/// A request in flight; cancelling it completes it with a failure (unless it already completed).
@MainActor
public protocol HttpCall: AnyObject {
    func cancel()
}

/// Executes HTTP requests (called on the main actor). `completion` is called exactly once, on any thread: with the response, or with an error
/// offline, on cancellation, and when the response headers do not arrive within `SyncRequest.headersTimeoutMs`.
@MainActor
public protocol SyncHttp: AnyObject {
    func execute(
        _ request: SyncRequest,
        completion: @escaping @Sendable (Result<SyncResponse, any Error>) -> Void
    ) -> any HttpCall
}

/// A network failure: the link's weather, retried with backoff (Kotlin's `IOException`).
public struct NetworkError: Error, Equatable, Sendable, CustomStringConvertible {
    public let message: String

    public init(_ message: String) { self.message = message }

    public var description: String { message }
}

// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/OkHttpNetwork.kt: the transport's network over
// URLSession — `URLSessionWebSocketTask` for /sync/ws (binary frames) and data tasks for the HTTP endpoints. URLSession
// asks for gzip and inflates transparently; no protocol-level ping is sent (the server's read deadline is reset only by
// frames: the transport sends the protocol's own `Ping`); no `Origin` header is ever set (Android spec §6).
public import Foundation

/// One `URLSession` for the sync link. Share one per signed-in session; `invalidate()` it when the session ends
/// (URLSession keeps its delegate, and so this object, alive until then).
public final class URLSessionNetwork: WebSocketFactory, SyncHttp, Sendable {
    /// The server accepts frames up to 16 MiB (a catch-up page of 1 000 changes is larger than URLSession's 1 MiB
    /// default).
    static let maximumMessageSize = 16 << 20

    private let session: URLSession
    private let router: Router

    /// `configuration` is copied (the caller's object is left as it is); its `timeoutIntervalForRequest` bounds each
    /// read (the transport's own timer bounds the wait for the response headers). Whatever it says, the copy has no
    /// URL cache and ignores cached data: a bootstrap or a pull page is the user's data and must never land in
    /// Library/Caches, which a sign-out does not wipe.
    public init(configuration: URLSessionConfiguration = .default) {
        let router = Router()
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1 // callbacks in order (a socket's frames, then its close)
        queue.name = "app.todopia.sync.network"
        self.router = router
        let config = (configuration.copy() as? URLSessionConfiguration) ?? configuration
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: config, delegate: router, delegateQueue: queue)
    }

    /// Tests: the configuration the session runs with.
    var configuration: URLSessionConfiguration { session.configuration }

    /// The network the engine takes.
    @MainActor
    public var network: SyncNetwork { SyncNetwork(webSockets: self, http: self) }

    /// Cancels every task and releases the session (and its delegate).
    public func invalidate() { session.invalidateAndCancel() }

    // MARK: WebSocket

    @MainActor
    public func connect(url: String, headers: [String: String], listener: any SocketListener) throws -> any SyncSocket {
        guard let u = URL(string: url) else { throw NetworkError("bad url \(url)") }
        var request = URLRequest(url: u)
        for (k, v) in headers { request.setValue(v, forHTTPHeaderField: k) }
        let task = session.webSocketTask(with: request)
        task.maximumMessageSize = Self.maximumMessageSize
        let state = SocketState(listener: listener)
        router.add(task, .socket(state))
        task.resume()
        Self.receive(task, state)
        return URLSessionSocket(task: task, state: state)
    }

    /// The receive loop: one `receive` at a time, the next asked for when a frame arrived.
    private nonisolated static func receive(_ task: URLSessionWebSocketTask, _ state: SocketState) {
        task.receive { result in
            switch result {
            case .success(.data(let d)):
                state.message(d)
                receive(task, state)
            case .success(.string):
                state.message(nil)
                receive(task, state)
            case .success:
                receive(task, state)
            case .failure:
                // The close or the failure is reported by the delegate (with its code or status).
                Router.ended(task, state, error: nil)
            }
        }
    }

    // MARK: HTTP

    @MainActor
    public func execute(
        _ request: SyncRequest,
        completion: @escaping @Sendable (Result<SyncResponse, any Error>) -> Void
    ) -> any HttpCall {
        guard let u = URL(string: request.url) else {
            completion(.failure(NetworkError("bad url \(request.url)")))
            return URLSessionCall(task: nil, state: nil)
        }
        var r = URLRequest(url: u)
        r.httpMethod = request.method
        for (k, v) in request.headers { r.setValue(v, forHTTPHeaderField: k) }
        r.httpBody = request.body
        let task = session.dataTask(with: r)
        let state = HttpState(completion: completion)
        router.add(task, .http(state))
        // Armed for the headers only: `didReceive response` disarms it before the body is read, as the web clears its
        // timer once `fetch` resolves.
        if request.headersTimeoutMs > 0 {
            let timeout = DispatchTime.now() + .milliseconds(Int(clamping: request.headersTimeoutMs))
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: timeout) { [weak task] in
                if state.timeOut() { task?.cancel() }
            }
        }
        task.resume()
        return URLSessionCall(task: task, state: state)
    }
}

/// A WebSocket's state: the listener and the once-only end (OkHttp's `done` flag).
// @unchecked Sendable: `ended` is guarded by `lock`; `listener` is Sendable and immutable.
private final class SocketState: @unchecked Sendable {
    let listener: any SocketListener
    private let lock = NSLock()
    private var ended = false
    private var closing = false

    init(listener: any SocketListener) { self.listener = listener }

    func message(_ d: Data?) {
        if lock.withLock({ ended }) { return }
        listener.onMessage(d)
    }

    /// True the first time: the caller reports the end.
    func end() -> Bool {
        lock.withLock {
            if ended { return false }
            ended = true
            return true
        }
    }

    /// The client closes: sends are refused from now on.
    func close() -> Bool {
        lock.withLock {
            if closing { return false }
            closing = true
            return true
        }
    }

    var isClosing: Bool { lock.withLock { closing || ended } }
}

/// An HTTP call's state: the body as it arrives, the headers timer, the once-only completion.
// @unchecked Sendable: every mutable property is guarded by `lock`.
private final class HttpState: @unchecked Sendable {
    private let lock = NSLock()
    private var completion: (@Sendable (Result<SyncResponse, any Error>) -> Void)?
    private var response: HTTPURLResponse?
    private var body = Data()
    private var timedOut = false
    private var headersArrived = false

    init(completion: @escaping @Sendable (Result<SyncResponse, any Error>) -> Void) { self.completion = completion }

    func received(_ r: URLResponse) {
        lock.withLock {
            headersArrived = true
            response = r as? HTTPURLResponse
        }
    }

    func append(_ d: Data) { lock.withLock { body.append(d) } }

    /// The headers timer fired: true when the call is still waiting for them (the caller cancels it).
    func timeOut() -> Bool {
        lock.withLock {
            if headersArrived || completion == nil { return false }
            timedOut = true
            return true
        }
    }

    func complete(error: (any Error)?) {
        let (c, result): ((@Sendable (Result<SyncResponse, any Error>) -> Void)?, Result<SyncResponse, any Error>) =
            lock.withLock {
                let c = completion
                completion = nil
                if timedOut { return (c, .failure(NetworkError("timeout"))) }
                if let error { return (c, .failure(error)) }
                guard let r = response else { return (c, .failure(NetworkError("no HTTP response"))) }
                var headers: [String: String] = [:]
                for (k, v) in r.allHeaderFields {
                    if let k = k as? String, let v = v as? String { headers[k.lowercased()] = v }
                }
                return (c, .success(SyncResponse(status: r.statusCode, body: body, headers: headers)))
            }
        c?(result)
    }
}

/// Routes URLSession's delegate callbacks to the task's state.
// @unchecked Sendable: `tasks` is guarded by `lock`; the delegate methods run on the session's serial queue.
private final class Router: NSObject, URLSessionDataDelegate, URLSessionWebSocketDelegate, @unchecked Sendable {
    enum Entry {
        case socket(SocketState)
        case http(HttpState)
    }

    private let lock = NSLock()
    private var tasks: [Int: Entry] = [:]

    func add(_ task: URLSessionTask, _ e: Entry) { lock.withLock { tasks[task.taskIdentifier] = e } }

    private func entry(_ task: URLSessionTask) -> Entry? { lock.withLock { tasks[task.taskIdentifier] } }

    private func remove(_ task: URLSessionTask) -> Entry? {
        lock.withLock { tasks.removeValue(forKey: task.taskIdentifier) }
    }

    // MARK: WebSocket

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol p: String?) {
        if case .socket(let s) = entry(webSocketTask) { s.listener.onOpen() }
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
        reason: Data?
    ) {
        guard case .socket(let s) = entry(webSocketTask), s.end() else { return }
        s.listener.onClosed(code: closeCode.rawValue, reason: reason.map { String(decoding: $0, as: UTF8.self) } ?? "")
    }

    /// A socket's receive failed or its task completed: report the close (with the peer's code) or the failure (with
    /// the status of a refused upgrade), once.
    static func ended(_ task: URLSessionWebSocketTask, _ s: SocketState, error: (any Error)?) {
        guard s.end() else { return }
        if task.closeCode != .invalid {
            let reason = task.closeReason.map { String(decoding: $0, as: UTF8.self) } ?? ""
            s.listener.onClosed(code: task.closeCode.rawValue, reason: reason)
            return
        }
        let status = (task.response as? HTTPURLResponse)?.statusCode
        s.listener.onFailure(httpStatus: status == 101 ? nil : status)
    }

    // MARK: HTTP

    func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void
    ) {
        if case .http(let h) = entry(dataTask) { h.received(response) }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        if case .http(let h) = entry(dataTask) { h.append(data) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        switch remove(task) {
        case .http(let h):
            h.complete(error: error)
        case .socket(let s):
            if let ws = task as? URLSessionWebSocketTask { Self.ended(ws, s, error: error) }
        case nil:
            break
        }
    }
}

/// The transport's handle on a WebSocket.
@MainActor
private final class URLSessionSocket: SyncSocket {
    private let task: URLSessionWebSocketTask
    private let state: SocketState

    init(task: URLSessionWebSocketTask, state: SocketState) {
        self.task = task
        self.state = state
    }

    func send(_ bytes: Data) -> Bool {
        if state.isClosing { return false }
        // A failed send surfaces as the task's failure (the delegate reports it).
        task.send(.data(bytes)) { _ in }
        return true
    }

    func close() {
        guard state.close() else { return }
        task.cancel(with: .normalClosure, reason: nil)
    }
}

/// The transport's handle on an HTTP call.
@MainActor
private final class URLSessionCall: HttpCall {
    private let task: URLSessionTask?
    private let state: HttpState?

    init(task: URLSessionTask?, state: HttpState?) {
        self.task = task
        self.state = state
    }

    func cancel() { task?.cancel() }
}

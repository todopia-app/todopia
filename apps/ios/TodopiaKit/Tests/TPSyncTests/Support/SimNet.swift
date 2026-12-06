// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/SimNet.kt: wires FakeWebSockets and FakeHttp to a
// FakeServer the way server/internal/api/syncapi/{ws.go,http.go} do: Hello → HelloAck and the catch-up (pages of up to
// 1000, the last caught_up), live deltas from the hub, PushResult inline, Ping → Pong, ResetRequired for a pruned
// cursor; GET /sync/bootstrap, GET /sync/pull (409 on reset), POST /sync/push. Frames are queued both ways: a test (or
// the convergence simulation) decides when they arrive.
import Foundation
@testable import TPSync
import TPProto

@MainActor
final class SimNet {
    let server: FakeServer
    private var random: SeededRandom
    let sockets = FakeWebSockets()
    let http = FakeHttp()
    var network: SyncNetwork { SyncNetwork(webSockets: sockets, http: http) }
    private(set) var links: [Link] = []

    /// Upcoming WebSocket connects that fail (a refused or broken connection).
    var failConnects = 0

    /// Every HTTP request fails like a lost network.
    var httpDown = false

    @MainActor
    final class Link {
        let socket: FakeSocket
        unowned let net: SimNet
        var toServer: [PbClientMessage] = []
        var toClient: [PbServerMessage] = []
        var opened = false
        private(set) var dead = false
        private var last: UInt64 = 0
        private var unsubscribe: (() -> Void)?

        init(socket: FakeSocket, net: SimNet) {
            self.socket = socket
            self.net = net
        }

        func deliverToServer(_ n: Int = .max) {
            var i = 0
            while i < n, !dead, !toServer.isEmpty {
                i += 1
                handle(toServer.removeFirst())
            }
        }

        func deliverToClient(_ n: Int = .max) {
            var i = 0
            while i < n, !dead, !toClient.isEmpty {
                i += 1
                socket.receive(toClient.removeFirst())
            }
        }

        /// The connection breaks: frames in flight are lost.
        func kill(code: Int = 1006, reason: String = "") {
            if dead { return }
            dead = true
            unsubscribe?()
            unsubscribe = nil
            toServer = []
            toClient = []
            if !socket.closed { socket.drop(code: code, reason: reason) }
        }

        private func handle(_ m: PbClientMessage) {
            let server = net.server
            switch m.msg {
            case .hello(let hello):
                let since = hello.subscriptions.first?.since ?? 0
                if server.needsReset(since) {
                    toClient.append(serverMessage { $0.resetRequired = PbResetRequired.with { $0.workspaceID = server.ws } })
                    return
                }
                toClient.append(serverMessage { $0.helloAck = PbHelloAck.with { $0.protocolVersion = UInt32(protocolVersion) } })
                last = since
                while true {
                    let page = server.pull(last)
                    if !page.changes.isEmpty || !page.hasMore_p {
                        let to = page.changes.isEmpty ? last : page.toSyncID
                        let d = delta(last, to, page.changes, caughtUp: !page.hasMore_p, ws: server.ws)
                        toClient.append(serverMessage { $0.delta = d })
                        last = to
                    }
                    if !page.hasMore_p { break }
                }
                unsubscribe = server.subscribe { [weak self] changes in
                    guard let self, !self.dead else { return }
                    let rest = changes.filter { $0.syncID > self.last }
                    guard let tail = rest.last else { return }
                    let d = delta(self.last, tail.syncID, rest, ws: server.ws)
                    self.toClient.append(serverMessage { $0.delta = d })
                    self.last = tail.syncID
                }
            case .push(let push):
                let before = toClient.count
                let result = server.push(push)
                // The result and the push's own delta race on the real server: either may arrive first.
                let at = before + net.nextInt(toClient.count - before + 1)
                toClient.insert(serverMessage { $0.pushResult = result }, at: at)
            case .ping:
                toClient.append(serverMessage { $0.pong = PbPong() })
            case nil:
                break
            }
        }
    }

    init(server: FakeServer, seed: UInt64 = 0) {
        self.server = server
        random = SeededRandom(seed)
        sockets.onConnect = { [unowned self] s in
            if self.failConnects > 0 {
                self.failConnects -= 1
                s.fail(nil)
            } else {
                let link = Link(socket: s, net: self)
                self.links.append(link)
                s.onSend = { [unowned link] in link.toServer.append($0) }
            }
        }
        http.handler = { [unowned self] req in try self.route(req) }
    }

    fileprivate func nextInt(_ bound: Int) -> Int { random.int(bound) }

    /// Open the sockets that connected since the last call.
    func openPending() {
        for l in links where !l.opened && !l.dead {
            l.opened = true
            l.socket.open()
        }
    }

    func live() -> [Link] { links.filter { !$0.dead && !$0.socket.closed } }

    /// Forget links the clients closed themselves.
    func prune() {
        for l in links where !l.dead && l.socket.closed { l.kill() }
        links.removeAll { $0.dead }
    }

    private func route(_ req: SyncRequest) throws -> SyncResponse {
        if httpDown { throw NetworkError("network down") }
        let query = FakeHttp.query(req.url)
        switch FakeHttp.path(req.url) {
        case "/sync/bootstrap":
            return SyncResponse(status: 200, body: server.snapshot().bytes)
        case "/sync/pull":
            let since = UInt64(query["since"] ?? "") ?? 0
            if server.needsReset(since) {
                return SyncResponse(status: 409, body: PbResetRequired.with { $0.workspaceID = server.ws }.bytes)
            }
            return SyncResponse(status: 200, body: server.pull(since).bytes)
        case "/sync/push":
            let p = try PbPush(serializedBytes: req.body ?? Data())
            return SyncResponse(status: 200, body: server.push(p).bytes)
        default:
            return SyncResponse(status: 404, body: Data())
        }
    }
}

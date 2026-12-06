// Wires FakeWebSockets and FakeHttp to a FakeServer the way server/internal/api/syncapi/{ws.go,http.go} do: Hello →
// HelloAck and the catch-up (pages of up to 1000, the last caught_up), live deltas from the hub, PushResult inline,
// Ping → Pong, ResetRequired for a pruned cursor; GET /sync/bootstrap, GET /sync/pull (409 on reset), POST
// /sync/push. Frames are queued both ways: a test (or the convergence simulation) decides when they arrive.
package com.todopia.sync

import java.io.IOException
import kotlin.random.Random
import todopia.sync.v1.ClientMessage
import todopia.sync.v1.Delta
import todopia.sync.v1.HelloAck
import todopia.sync.v1.Pong
import todopia.sync.v1.Push
import todopia.sync.v1.ResetRequired
import todopia.sync.v1.ServerMessage

class SimNet(val server: FakeServer, private val random: Random = Random(0)) {
    val sockets = FakeWebSockets()
    val http = FakeHttp()
    val network = SyncNetwork(sockets, http)
    val links = ArrayList<Link>()

    /** Upcoming WebSocket connects that fail (a refused or broken connection). */
    var failConnects = 0

    /** Every HTTP request fails like a lost network. */
    var httpDown = false

    inner class Link(val socket: FakeSocket) {
        val toServer = ArrayDeque<ClientMessage>()
        val toClient = ArrayDeque<ServerMessage>()
        var opened = false
        var dead = false
        private var last = 0L
        private var sub: AutoCloseable? = null

        fun deliverToServer(n: Int = Int.MAX_VALUE) {
            var i = 0
            while (i++ < n && !dead) {
                val m = toServer.removeFirstOrNull() ?: return
                handle(m)
            }
        }

        fun deliverToClient(n: Int = Int.MAX_VALUE) {
            var i = 0
            while (i++ < n && !dead) {
                val m = toClient.removeFirstOrNull() ?: return
                socket.receive(m)
            }
        }

        /** The connection breaks: frames in flight are lost. */
        fun kill(code: Int = 1006, reason: String = "") {
            if (dead) return
            dead = true
            sub?.close()
            toServer.clear()
            toClient.clear()
            if (!socket.closed) socket.drop(code, reason)
        }

        private fun handle(m: ClientMessage) {
            val hello = m.hello
            val push = m.push
            when {
                hello != null -> {
                    val since = hello.subscriptions.firstOrNull()?.since ?: 0
                    if (server.needsReset(since)) {
                        toClient.add(ServerMessage(reset_required = ResetRequired(workspace_id = server.ws)))
                        return
                    }
                    toClient.add(ServerMessage(hello_ack = HelloAck(protocol_version = PROTOCOL_VERSION)))
                    last = since
                    while (true) {
                        val page = server.pull(last)
                        if (page.changes.isNotEmpty() || !page.has_more) {
                            val to = if (page.changes.isNotEmpty()) page.to_sync_id else last
                            toClient.add(
                                ServerMessage(
                                    delta = Delta(
                                        server.ws,
                                        last,
                                        to,
                                        caught_up = !page.has_more,
                                        changes = page.changes
                                    )
                                )
                            )
                            last = to
                        }
                        if (!page.has_more) break
                    }
                    sub =
                        server.subscribe { changes ->
                            val rest = changes.filter { it.sync_id > last }
                            if (!dead && rest.isNotEmpty()) {
                                toClient.add(
                                    ServerMessage(delta = Delta(server.ws, last, rest.last().sync_id, changes = rest))
                                )
                                last = rest.last().sync_id
                            }
                        }
                }

                push != null -> {
                    val before = toClient.size
                    val result = server.push(push)
                    // The result and the push's own delta race on the real server: either may arrive first.
                    toClient.add(
                        before + random.nextInt(toClient.size - before + 1),
                        ServerMessage(push_result = result)
                    )
                }

                m.ping != null -> toClient.add(ServerMessage(pong = Pong()))
            }
        }
    }

    init {
        sockets.onConnect = { s ->
            if (failConnects > 0) {
                failConnects--
                s.fail(null)
            } else {
                val link = Link(s)
                links.add(link)
                s.onSend = { link.toServer.add(it) }
            }
        }
        http.handler = { req -> route(req) }
    }

    /** Open the sockets that connected since the last call. */
    fun openPending() {
        for (l in links) {
            if (!l.opened && !l.dead) {
                l.opened = true
                l.socket.open()
            }
        }
    }

    fun live(): List<Link> = links.filter { !it.dead && !it.socket.closed }

    /** Forget links the clients closed themselves. */
    fun prune() {
        for (l in links) if (!l.dead && l.socket.closed) l.kill()
        links.removeAll { it.dead }
    }

    private fun route(req: SyncRequest): SyncResponse {
        if (httpDown) throw IOException("network down")
        val path = req.url.substringAfter("://").substringAfter('/').let { "/" + it.substringBefore('?') }
        val query = req.url.substringAfter('?', "").split('&').associate {
            it.substringBefore('=') to
                it.substringAfter('=')
        }
        return when (path) {
            "/sync/bootstrap" -> SyncResponse(200, server.snapshot().encode())

            "/sync/pull" -> {
                val since = query["since"]?.toLongOrNull() ?: 0
                if (server.needsReset(since)) {
                    SyncResponse(409, ResetRequired(workspace_id = server.ws).encode())
                } else {
                    SyncResponse(200, server.pull(since).encode())
                }
            }

            "/sync/push" -> SyncResponse(200, server.push(Push.ADAPTER.decode(req.body ?: ByteArray(0))).encode())

            else -> SyncResponse(404, ByteArray(0))
        }
    }
}

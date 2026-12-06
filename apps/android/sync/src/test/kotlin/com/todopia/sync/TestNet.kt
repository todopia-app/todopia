// Port of the test doubles of web/test/sync-harness.ts: a scriptable WebSocket and an HTTP backend.
package com.todopia.sync

import todopia.sync.v1.ClientMessage
import todopia.sync.v1.Push
import todopia.sync.v1.ServerMessage

/** A socket the test drives: [open], [receive], [drop], [fail]; what the client sent is in [sent]. */
class FakeSocket(val url: String, val headers: Map<String, String>, private val listener: SocketListener) : SyncSocket {
    val sent = ArrayList<ClientMessage>()
    var closed = false
        private set
    var closeCalls = 0
        private set

    /** Set by a simulation: called for every frame the client sends. */
    var onSend: ((ClientMessage) -> Unit)? = null

    override fun send(bytes: ByteArray): Boolean {
        if (closed) return false
        val m = ClientMessage.ADAPTER.decode(bytes)
        sent.add(m)
        onSend?.invoke(m)
        return true
    }

    override fun close() {
        closeCalls++
        closed = true
    }

    // ---- test controls ----

    fun open() = listener.onOpen()

    fun receive(m: ServerMessage) {
        listener.onMessage(m.encode()) // a frame may race the close: the transport ignores it
    }

    /** The peer went away; [code] / [reason] are its close frame's. */
    fun drop(code: Int = 1006, reason: String = "") {
        closed = true
        listener.onClosed(code, reason)
    }

    /** The connection failed (a refused upgrade with [status], or an I/O error). */
    fun fail(status: Int? = null) {
        closed = true
        listener.onFailure(status)
    }

    fun pushes(): List<Push> = sent.mapNotNull { it.push }

    fun pings(): Int = sent.count { it.ping != null }

    fun hellos() = sent.mapNotNull { it.hello }
}

class FakeWebSockets : WebSocketFactory {
    val sockets = ArrayList<FakeSocket>()

    /** Called for each new socket (a simulation wires it to its server). */
    var onConnect: ((FakeSocket) -> Unit)? = null

    override fun connect(url: String, headers: Map<String, String>, listener: SocketListener): SyncSocket {
        val s = FakeSocket(url, headers, listener)
        sockets.add(s)
        onConnect?.invoke(s)
        return s
    }

    val last: FakeSocket get() = sockets.last()
}

/** HTTP answered by [handler]; every request is recorded. */
class FakeHttp(var handler: suspend (SyncRequest) -> SyncResponse = { SyncResponse(404, ByteArray(0)) }) : SyncHttp {
    val requests = ArrayList<SyncRequest>()

    override suspend fun execute(request: SyncRequest): SyncResponse {
        requests.add(request)
        return handler(request)
    }

    fun paths(): List<String> = requests.map {
        it.method + " " +
            it.url.substringAfter("://").substringAfter('/').let { p -> "/" + p.substringBefore('?') }
    }
}

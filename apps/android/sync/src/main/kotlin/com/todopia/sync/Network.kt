package com.todopia.sync

/** The two network seams of the transport; [OkHttpNetwork] implements both. */
class SyncNetwork(val webSockets: WebSocketFactory, val http: SyncHttp)

/** Where and as whom the transport connects. */
class TransportConfig(
    /** Origin (and optional path prefix) of the server, e.g. `https://todopia.app`. */
    val baseUrl: String,
    val workspaceId: String,
    /** The session's bearer token (ADR 0044), read before every request and every WebSocket attempt. */
    val token: TokenProvider
)

/** The bearer token of the signed-in session; null sends no `Authorization` header. Any thread. */
fun interface TokenProvider {
    fun token(): String?
}

/** Opens WebSockets. The listener may be called on any thread, in order; the transport hops to its own. */
fun interface WebSocketFactory {
    fun connect(url: String, headers: Map<String, String>, listener: SocketListener): SyncSocket
}

interface SyncSocket {
    /** Queue a binary frame; false when the socket is closing or closed. */
    fun send(bytes: ByteArray): Boolean

    fun close()
}

interface SocketListener {
    fun onOpen()

    /** A frame: its bytes, or null for a text frame (not part of the protocol). */
    fun onMessage(bytes: ByteArray?)

    /** The peer closed the socket with [code] and [reason]. */
    fun onClosed(code: Int, reason: String)

    /** The connection failed: a refused upgrade with its HTTP status, or an I/O failure (null). */
    fun onFailure(httpStatus: Int?)
}

/**
 * One HTTP request of the transport, its headers complete. [headersTimeoutMs] bounds the wait for the response
 * headers only (0 = unbounded), as the web's timer, which is cleared once `fetch` resolves: the body that follows is
 * bounded by the client's per-read timeout, so a large snapshot on a slow link is never cut off by it.
 */
class SyncRequest(
    val method: String,
    val url: String,
    val headers: Map<String, String>,
    val body: ByteArray?,
    val headersTimeoutMs: Long = 0L
)

/** An HTTP answer, its body read; header names lowercase. */
class SyncResponse(val status: Int, val body: ByteArray, val headers: Map<String, String> = emptyMap())

/**
 * Executes HTTP requests; cancellable (cancelling the caller cancels the call). Throws an IOException offline, and
 * when the response headers do not arrive within [SyncRequest.headersTimeoutMs].
 */
fun interface SyncHttp {
    suspend fun execute(request: SyncRequest): SyncResponse
}

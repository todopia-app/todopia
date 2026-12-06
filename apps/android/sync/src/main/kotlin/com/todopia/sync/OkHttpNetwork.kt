package com.todopia.sync

import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString

/**
 * The transport's network over OkHttp. Share the app's one [OkHttpClient]; set no `Accept-Encoding` on it (OkHttp
 * then asks for gzip and inflates transparently) and no protocol-level ping (the server's read deadline is reset only
 * by frames: the transport sends the protocol's own `Ping`). No `Origin` header is ever sent (spec §6).
 */
object OkHttpNetwork {
    fun create(client: OkHttpClient): SyncNetwork = SyncNetwork(OkHttpWebSockets(client), OkHttpSyncHttp(client))
}

class OkHttpWebSockets(private val client: OkHttpClient) : WebSocketFactory {
    override fun connect(url: String, headers: Map<String, String>, listener: SocketListener): SyncSocket {
        val request = Request.Builder().url(url).apply { headers.forEach { (k, v) -> header(k, v) } }.build()
        val done = AtomicBoolean(false)
        val ws =
            client.newWebSocket(
                request,
                object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) = listener.onOpen()

                    override fun onMessage(webSocket: WebSocket, bytes: ByteString) =
                        listener.onMessage(bytes.toByteArray())

                    override fun onMessage(webSocket: WebSocket, text: String) = listener.onMessage(null)

                    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                        webSocket.close(1000, null)
                        if (done.compareAndSet(false, true)) listener.onClosed(code, reason)
                    }

                    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                        if (done.compareAndSet(false, true)) listener.onClosed(code, reason)
                    }

                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                        val status = response?.code?.takeIf { it != 101 }
                        if (done.compareAndSet(false, true)) listener.onFailure(status)
                    }
                }
            )
        return object : SyncSocket {
            override fun send(bytes: ByteArray): Boolean = ws.send(bytes.toByteString())

            override fun close() {
                if (!ws.close(1000, null)) ws.cancel()
            }
        }
    }
}

class OkHttpSyncHttp(private val client: OkHttpClient) : SyncHttp {
    override suspend fun execute(request: SyncRequest): SyncResponse = coroutineScope {
        val body = request.body?.toRequestBody(null)
        val r =
            Request.Builder()
                .url(request.url)
                .method(request.method, body)
                .apply { request.headers.forEach { (k, v) -> header(k, v) } }
                .build()
        val call = client.newCall(r)
        // Armed for the headers only: onResponse disarms it before the body is read, as the web clears its timer once
        // `fetch` resolves. The body is then bounded by the client's per-read timeout.
        val timedOut = AtomicBoolean(false)
        val timer =
            if (request.headersTimeoutMs > 0) {
                launch {
                    delay(request.headersTimeoutMs)
                    timedOut.set(true)
                    call.cancel()
                }
            } else {
                null
            }
        try {
            suspendCancellableCoroutine { cont ->
                cont.invokeOnCancellation { call.cancel() }
                call.enqueue(
                    object : Callback {
                        override fun onFailure(call: Call, e: IOException) {
                            cont.resumeWithException(if (timedOut.get()) IOException("timeout", e) else e)
                        }

                        override fun onResponse(call: Call, response: Response) {
                            timer?.cancel()
                            val result =
                                try {
                                    response.use {
                                        val headers = HashMap<String, String>()
                                        for ((k, v) in it.headers) headers[k.lowercase()] = v
                                        SyncResponse(it.code, it.body.bytes(), headers)
                                    }
                                } catch (e: IOException) {
                                    cont.resumeWithException(e)
                                    return
                                }
                            cont.resume(result)
                        }
                    }
                )
            }
        } finally {
            timer?.cancel()
        }
    }
}

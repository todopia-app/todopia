package com.todopia.sync

import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.Buffer
import okio.ByteString
import okio.ByteString.Companion.toByteString
import okio.GzipSink
import okio.buffer
import todopia.sync.v1.ClientMessage
import todopia.sync.v1.Delta
import todopia.sync.v1.HelloAck
import todopia.sync.v1.ServerMessage
import todopia.sync.v1.Snapshot

/** The OkHttp adapters against a real HTTP server: headers, gzip, the WebSocket upgrade and its frames. */
class OkHttpNetworkTest {
    private val server = MockWebServer()
    private val main = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val client = OkHttpClient()

    @AfterTest
    fun tearDown() {
        // The client's sockets first: the server's close waits for its connections, and a WebSocket the engine's stop
        // is still closing on another thread made it give up under a loaded machine (a flake of the full run).
        client.dispatcher.cancelAll()
        client.connectionPool.evictAll()
        server.close()
        main.close()
        client.dispatcher.executorService.shutdown()
    }

    private fun gzip(bytes: ByteArray): Buffer {
        val out = Buffer()
        GzipSink(out).buffer().use { it.write(bytes) }
        return out
    }

    @Test
    fun theEngineBootstrapsWithBearerAndProtocolHeadersOverGzipAndSaysHelloOnTheSocket() = runBlocking {
        val frames = LinkedBlockingQueue<ClientMessage>()
        server.enqueue(
            MockResponse.Builder()
                .addHeader("Content-Type", "application/x-protobuf")
                .addHeader("Content-Encoding", "gzip")
                .body(gzip(Snapshot(sync_id = 4, tasks = listOf(task("t1", "from the server"))).encode()))
                .build()
        )
        server.enqueue(
            MockResponse.Builder()
                .webSocketUpgrade(
                    object : WebSocketListener() {
                        override fun onOpen(webSocket: WebSocket, response: Response) = Unit

                        override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                            val m = ClientMessage.ADAPTER.decode(bytes)
                            frames.add(m)
                            if (m.hello != null) {
                                webSocket.send(
                                    ServerMessage(
                                        hello_ack = HelloAck(protocol_version = PROTOCOL_VERSION)
                                    ).encode().toByteString()
                                )
                                webSocket.send(
                                    ServerMessage(delta = Delta(WS, 4, 4, caught_up = true)).encode().toByteString()
                                )
                            }
                        }
                    }
                ).build()
        )
        server.start()
        val engine =
            Engine(
                EngineConfig(server.url("/").toString(), WS, USER) { "tok-123" },
                SqlitePersistence(BundledSQLiteDriver(), ":memory:", Dispatchers.IO),
                OkHttpNetwork.create(client),
                main,
                Dispatchers.IO
            )
        engine.start()

        val bootstrap = server.takeRequest(5, TimeUnit.SECONDS)!!
        assertEquals("/sync/bootstrap?ws=$WS", bootstrap.target)
        assertEquals("Bearer tok-123", bootstrap.headers["Authorization"])
        assertEquals(PROTOCOL_VERSION.toString(), bootstrap.headers["X-TP-Protocol"])
        assertEquals("application/x-protobuf", bootstrap.headers["Accept"])
        assertEquals("gzip", bootstrap.headers["Accept-Encoding"])
        assertNull(bootstrap.headers["Origin"])

        val upgrade = server.takeRequest(5, TimeUnit.SECONDS)!!
        assertEquals("/sync/ws", upgrade.target)
        assertEquals("Bearer tok-123", upgrade.headers["Authorization"])
        assertEquals(PROTOCOL_VERSION.toString(), upgrade.headers["X-TP-Protocol"])
        assertNull(upgrade.headers["Origin"])

        val hello = frames.poll(5, TimeUnit.SECONDS)!!.hello!!
        assertEquals(4L, hello.subscriptions.single().since)
        withTimeout(5_000) {
            while (engine.status.value != SyncStatus.Synced) delay(10)
        }
        val title = kotlinx.coroutines.withContext(main) { engine.tasks["t1"]?.title }
        assertEquals("from the server", title)
        kotlinx.coroutines.withContext(main) { engine.stop() }
    }

    @Test
    fun aRefusedUpgradeReportsItsStatus() = runBlocking {
        server.enqueue(
            MockResponse.Builder().body(
                Snapshot(sync_id = 1).encode().toByteString().let {
                    Buffer().write(it)
                }
            ).build()
        )
        server.enqueue(MockResponse.Builder().code(401).build())
        server.start()
        val engine =
            Engine(
                EngineConfig(server.url("/").toString(), WS, USER) { "revoked" },
                SqlitePersistence(BundledSQLiteDriver(), ":memory:", Dispatchers.IO),
                OkHttpNetwork.create(client),
                main,
                Dispatchers.IO
            )
        engine.start()
        withTimeout(5_000) {
            while (engine.status.value != SyncStatus.SessionLost) delay(10)
        }
        assertTrue(server.requestCount == 2)
    }

    @Test
    fun theHttpTimeoutCoversTheHeadersOnlyNotTheBodyDownload() = runBlocking {
        // 12 kB at 1 kB per 100 ms: the body takes over a second, the headers arrive at once.
        server.enqueue(
            MockResponse.Builder().body(
                Buffer().write(ByteArray(12_000))
            ).throttleBody(1_000, 100, TimeUnit.MILLISECONDS).build()
        )
        server.start()
        val http = OkHttpSyncHttp(client)
        val started = System.nanoTime()
        val res = http.execute(
            SyncRequest("GET", server.url("/sync/bootstrap").toString(), emptyMap(), null, headersTimeoutMs = 300)
        )
        assertEquals(200, res.status)
        assertEquals(12_000, res.body.size)
        assertTrue((System.nanoTime() - started) / 1_000_000 > 600, "the body outlasted the headers timeout")
    }

    @Test
    fun aServerThatNeverSendsHeadersTimesOutAsAnIoFailure() = runBlocking {
        server.enqueue(MockResponse.Builder().headersDelay(5, TimeUnit.SECONDS).build())
        server.start()
        val http = OkHttpSyncHttp(client)
        val failure =
            runCatching {
                http.execute(
                    SyncRequest(
                        "GET",
                        server.url("/sync/bootstrap").toString(),
                        emptyMap(),
                        null,
                        headersTimeoutMs = 200
                    )
                )
            }.exceptionOrNull()
        assertTrue(failure is java.io.IOException, "was $failure")
        assertEquals("timeout", failure.message)
    }
}

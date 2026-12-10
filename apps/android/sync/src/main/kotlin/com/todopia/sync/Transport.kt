// Port of web/src/lib/sync/transport.ts (spec §5.2), plus Android's background pause and connectivity callbacks.
package com.todopia.sync

import com.todopia.core.Faults
import java.io.IOException
import java.net.URLEncoder
import kotlin.math.max
import kotlin.math.min
import kotlin.random.Random
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import todopia.sync.v1.ClientMessage
import todopia.sync.v1.Delta
import todopia.sync.v1.Hello
import todopia.sync.v1.Ping
import todopia.sync.v1.PullResponse
import todopia.sync.v1.Push
import todopia.sync.v1.PushResult
import todopia.sync.v1.ServerMessage
import todopia.sync.v1.Snapshot

/**
 * The wire protocol version this client speaks (9: the entitlement kind and PAYMENT_REQUIRED, ADR 0064; 8, the external
 * calendar kinds, is skipped: this client does not show them; 7: list covers, the NONE task cover; 6: won't do, ADR
 * 0035). Sent in Hello and as `X-TP-Protocol`.
 */
const val PROTOCOL_VERSION = 9

// Spec §5.2 (the web's constants). All durations in milliseconds.
internal const val PING_MS = 25_000L
internal const val DEAD_AFTER_MS = 60_000L
internal const val CONNECT_TIMEOUT_MS = 10_000L
internal const val PUSH_TIMEOUT_MS = 60_000L
internal const val STABLE_AFTER_MS = 10_000L
internal const val POLL_MS = 5_000L
internal const val FALLBACK_AFTER = 3
internal const val WS_RETRY_IN_FALLBACK_MS = 60_000L
internal const val OFFLINE_RECHECK_MS = 30_000L
internal const val HTTP_TIMEOUT_MS = 30_000L

/** Android: the socket closes after this long in the background with nothing pending (spec §5.2). */
internal const val BACKGROUND_PAUSE_MS = 30_000L

/** Server close code for a revoked session; handled like an HTTP 401. */
internal const val CLOSE_UNAUTHENTICATED = 4401

/** `min(30 s, 500 ms · 2ⁿ) · (0.5..1.5)`. */
internal fun backoffDelay(n: Int, random: Random): Long =
    (min(30_000.0, 500.0 * Math.pow(2.0, min(max(n, 0), 20).toDouble())) * (0.5 + random.nextDouble())).toLong()

internal open class HttpStatusException(val status: Int) : IOException("HTTP $status")

/** A 426 from an HTTP sync request: the server needs protocol [min]. */
internal class UpgradeRequiredException(val min: Int) : HttpStatusException(426)

/** What the transport reports; the engine refines it into [SyncStatus]. */
internal enum class LinkStatus { OFFLINE, CONNECTING, SYNCING, SYNCED }

internal interface TransportHandlers {
    /** Runs before every connection attempt; may fetch a bootstrap. A throw counts as a failure. */
    suspend fun prepare()

    /** A fresh Hello for a WebSocket attempt (cursor read at call time). */
    fun hello(): Hello

    /** The current cursor, for HTTP pulls. */
    fun cursor(): Long

    fun status(s: LinkStatus)

    /** The link accepts pushes (HelloAck received, or an HTTP polling cycle started). */
    fun open()

    /** The link was lost or replaced: whatever was in flight is gone. */
    fun close()

    fun delta(d: Delta)

    /** ResetRequired from the WebSocket or a 409 from pull: the engine must re-bootstrap. */
    fun reset()

    fun upgradeRequired(minProtocolVersion: Int)

    fun authError()

    /** 403 / 404: not a member / unknown workspace. */
    fun accessError(status: Int)

    /** Mutations not yet confirmed (the background pause waits for none). */
    fun hasPending(): Boolean
}

private enum class SessionEnd { STABLE, FAILED, RESTART }

internal enum class Mode { WS, HTTP }

/**
 * One WebSocket with jittered reconnect, heartbeat and a dead-link watchdog, or, after repeated WebSocket failures,
 * an HTTP fallback (push by POST, pull by polling, a WebSocket retry every minute). It knows the wire format, nothing
 * about entities. Confined to [scope]'s (main) thread: socket callbacks are decoded where they arrive and posted to
 * it; timers are coroutine delays on it (virtual time in tests). Unlike a browser, OkHttp sees the status of a refused
 * upgrade, so 401 / 403 / 404 halt on the WebSocket path too.
 */
internal class Transport(
    private val config: TransportConfig,
    private val network: SyncNetwork,
    private val h: TransportHandlers,
    private val scope: CoroutineScope,
    private val io: CoroutineDispatcher,
    private val now: () -> Long,
    private val random: Random
) {
    private var running = false
    private var gen = 0
    private var loop: Job? = null
    var mode = Mode.WS
        private set
    private var failures = 0 // consecutive failed WS attempts
    private var attempt = 0 // backoff exponent
    private var lastWsTry = 0L
    private var wake: CompletableDeferred<Unit>? = null
    private var session: WsSession? = null // the WebSocket session that can be ended
    private var pushSession: WsSession? = null // the WebSocket session that accepts pushes
    private var restart = false
    private var resets = 0 // consecutive resets without a successful sync in between
    private var httpSession: Job? = null // the open HTTP session: a POST runs in it
    private var httpOpen = false
    private var forceFail = false
    private var online = true
    private var foreground = true
    private var pauseDue = false
    private var paused = false
    private var pauseTimer: Job? = null

    val isRunning: Boolean get() = running

    /** Begin (or, after a halt or a background pause, resume) connecting. Idempotent. */
    fun start() {
        paused = false
        startLoop()
    }

    private fun startLoop() {
        if (running) return
        running = true
        val g = ++gen
        restart = false
        failures = 0
        attempt = 0
        mode = Mode.WS
        loop = scope.launch { run(g) }
    }

    /** Stop everything; safe to call twice. */
    fun stop() {
        paused = false
        halt()
    }

    /** Drop the current link and reconnect at once (no backoff, not counted as a failure). */
    fun restart() {
        if (!running) return
        restart = true
        session?.finish(SessionEnd.RESTART)
        wakeUp()
    }

    /** The engine got a malformed answer: count it as a failure and reconnect with backoff. */
    fun fail() {
        if (!running) return
        val s = session
        if (s != null) {
            s.finish(SessionEnd.FAILED)
        } else {
            forceFail = true
            wakeUp()
        }
    }

    /** Connectivity changed (Android's `ConnectivityManager` callback; the web's online / offline). */
    fun onConnectivity(available: Boolean) {
        if (available == online) return
        online = available
        if (available) {
            attempt = 0
            wakeUp()
        } else if (running) {
            // The radio is gone: drop the link now instead of waiting for the dead-link watchdog.
            restart = true
            session?.finish(SessionEnd.RESTART)
            wakeUp()
        }
    }

    /**
     * The default network changed while online (Wi-Fi to cellular: Android may deliver `onAvailable` without
     * `onLost`, and the old socket is then dead without a close). Drop the link and reconnect at once, no backoff.
     * Nothing to do when stopped, paused or offline: the next start or [onConnectivity] connects afresh.
     */
    fun onNetworkChanged() {
        if (!running || !online) return
        attempt = 0
        restart()
    }

    /** Android: in the background for [BACKGROUND_PAUSE_MS] with nothing pending, the link closes until foreground. */
    fun setForeground(fg: Boolean) {
        if (fg == foreground) return
        foreground = fg
        pauseTimer?.cancel()
        pauseTimer = null
        if (fg) {
            pauseDue = false
            if (paused) {
                paused = false
                startLoop()
            } else {
                reconnectIfDown()
            }
        } else {
            pauseTimer =
                scope.launch {
                    delay(BACKGROUND_PAUSE_MS)
                    pauseDue = true
                    maybePause()
                }
        }
    }

    /**
     * Back in the foreground with no live WebSocket: connect over it at once. The OS cuts a background app's network
     * (Android 15+'s background firewall chain, OEM freezers) and destroys its sockets, so every retry made in the
     * background failed: the backoff grew and, after three, the HTTP fallback took over. Those failures say nothing
     * about the link, and waiting them out left the phone seconds behind (spec §5.2: reconnect on foreground). A
     * WebSocket attempt already under way is left to finish.
     */
    private fun reconnectIfDown() {
        if (!running || session != null) return
        failures = 0
        attempt = 0
        mode = Mode.WS
        if (httpSession != null) restart = true // the poll loop ends; the run loop opens a WebSocket
        wakeUp()
    }

    /** Called by the engine when its pending work drops to none. */
    fun maybePause() {
        if (foreground || !pauseDue || paused || !running || h.hasPending()) return
        paused = true
        halt()
        h.status(LinkStatus.OFFLINE)
    }

    /** A mutation made while paused (a widget, a notification action): connect to deliver it. */
    fun wakeForPending() {
        if (!paused) return
        paused = false
        startLoop()
    }

    /** Send a push on the current link; returns its result, throws if the link goes away. */
    suspend fun push(p: Push): PushResult {
        if (!running) throw IOException("transport stopped")
        pushSession?.let { return it.push(p) }
        val hs = httpSession
        if (hs != null && httpOpen) return pushHttp(p, hs)
        throw IOException("not connected")
    }

    suspend fun bootstrap(): Snapshot {
        val res = http("GET", "/sync/bootstrap?ws=${enc(config.workspaceId)}")
        if (res.status != 200) throw HttpStatusException(res.status)
        return withContext(io) { Snapshot.ADAPTER.decode(res.body) }
    }

    private fun halt() {
        if (!running) return
        running = false
        gen++
        session?.finish(SessionEnd.RESTART)
        httpSession?.cancel()
        wakeUp()
        loop?.cancel()
        loop = null
    }

    private fun live(g: Int): Boolean = running && g == gen

    private fun wakeUp() {
        wake?.complete(Unit)
    }

    private suspend fun sleep(ms: Long) {
        val w = CompletableDeferred<Unit>()
        wake = w
        try {
            withTimeoutOrNull(ms) { w.await() }
        } finally {
            if (wake === w) wake = null
        }
    }

    /** 401 / 403 / 404, or a 426: retrying cannot help. Stop until `start()`. */
    private fun fatal(e: HttpStatusException): Boolean {
        if (e is UpgradeRequiredException) {
            if (!running) return true
            halt()
            h.status(LinkStatus.OFFLINE)
            h.upgradeRequired(e.min)
            return true
        }
        val status = e.status
        if (status != 401 && status != 403 && status != 404) return false
        if (!running) return true
        halt()
        h.status(LinkStatus.OFFLINE)
        if (status == 401) h.authError() else h.accessError(status)
        return true
    }

    private suspend fun run(g: Int) {
        while (live(g)) {
            if (!online) {
                h.status(LinkStatus.OFFLINE)
                sleep(OFFLINE_RECHECK_MS)
                continue
            }
            // In the fallback, one WebSocket attempt per minute, whether or not the polls succeed.
            if (mode == Mode.HTTP && wsRetryDue()) {
                lastWsTry = now()
                mode = Mode.WS
            }
            h.status(LinkStatus.CONNECTING)
            val wasWs = mode == Mode.WS
            var end = SessionEnd.FAILED
            try {
                h.prepare()
                if (!live(g)) break
                end = if (mode == Mode.HTTP) httpSession(g) else wsSession(g)
            } catch (e: CancellationException) {
                throw e
            } catch (e: HttpStatusException) {
                if (!live(g)) break
                if (fatal(e)) return
                end = SessionEnd.FAILED
            } catch (e: Exception) {
                if (!live(g)) break
                // A network failure is the link's weather; anything else (a frame that cannot be applied) is a bug that
                // retrying with backoff only hides: it is recorded (spec 2026-11-23 reliability §B).
                if (e !is IOException) Faults.report("sync.link", e)
                end = SessionEnd.FAILED
            }
            if (!live(g)) break
            if (restart || end == SessionEnd.RESTART) {
                restart = false
                // A server that keeps answering ResetRequired must not turn this into a hot loop.
                if (resets >= 2) sleep(backoffDelay(resets - 2, random))
                continue
            }
            // The third failed WS attempt, or a failed WS retry inside the fallback: straight to HTTP.
            if (wasWs && end == SessionEnd.FAILED && mode == Mode.HTTP) continue
            h.status(if (online) LinkStatus.CONNECTING else LinkStatus.OFFLINE)
            sleep(backoffDelay(if (end == SessionEnd.STABLE) 0 else attempt++, random))
        }
    }

    private fun wsRetryDue(): Boolean = now() - lastWsTry >= WS_RETRY_IN_FALLBACK_MS

    private fun noteFailure() {
        failures++
        if (failures >= FALLBACK_AFTER && mode == Mode.WS) {
            mode = Mode.HTTP
            lastWsTry = now()
        }
    }

    // ---- WebSocket ----

    private fun root(): String = config.baseUrl.trimEnd('/')

    private fun wsUrl(): String {
        val b = root()
        return when {
            b.startsWith("https://") -> "wss://" + b.removePrefix("https://")
            b.startsWith("http://") -> "ws://" + b.removePrefix("http://")
            else -> b
        } + "/sync/ws"
    }

    private fun authHeaders(into: MutableMap<String, String>) {
        into["X-TP-Protocol"] = PROTOCOL_VERSION.toString()
        config.token.token()?.let { into["Authorization"] = "Bearer $it" }
    }

    private suspend fun wsSession(g: Int): SessionEnd {
        val s = WsSession(g)
        session = s
        s.begin()
        return try {
            s.done.await()
        } finally {
            s.finish(SessionEnd.RESTART) // the loop was cancelled (a halt): tear the socket down
        }
    }

    private inner class WsSession(private val g: Int) : SocketListener {
        val done = CompletableDeferred<SessionEnd>()
        private var socket: SyncSocket? = null
        private var acked = false
        private var caughtUp = false
        private var stable = false
        private var opened = false
        private var finished = false
        private var lastRecv = now()
        private var connectTimer: Job? = null
        private var pingTimer: Job? = null
        private var stableTimer: Job? = null
        private var pending: CompletableDeferred<PushResult>? = null
        private var pendingTimer: Job? = null

        fun begin() {
            connectTimer =
                scope.launch {
                    delay(CONNECT_TIMEOUT_MS)
                    finish(SessionEnd.FAILED)
                }
            try {
                val headers = HashMap<String, String>()
                authHeaders(headers)
                socket = network.webSockets.connect(wsUrl(), headers, this)
            } catch (e: Exception) {
                finish(SessionEnd.FAILED)
            }
        }

        fun finish(end: SessionEnd) {
            if (finished) return
            finished = true
            connectTimer?.cancel()
            stableTimer?.cancel()
            pingTimer?.cancel()
            if (session === this) session = null
            if (pushSession === this) pushSession = null
            if (acked) h.close()
            pending?.let {
                pendingTimer?.cancel()
                pending = null
                it.completeExceptionally(IOException("connection lost"))
            }
            var result = end
            if (end == SessionEnd.FAILED) {
                if (stable) result = SessionEnd.STABLE else noteFailure() // never established, or died young
            }
            try {
                socket?.close()
            } catch (_: Exception) {
                // already closing
            }
            done.complete(result)
        }

        suspend fun push(p: Push): PushResult {
            if (pending != null) throw IOException("push already in flight")
            if (!acked || finished) throw IOException("not connected")
            val d = CompletableDeferred<PushResult>()
            pending = d
            pendingTimer =
                scope.launch {
                    delay(PUSH_TIMEOUT_MS)
                    finish(SessionEnd.FAILED)
                }
            if (socket?.send(ClientMessage(push = p).encode()) != true) {
                pendingTimer?.cancel()
                pending = null
                throw IOException("send failed")
            }
            return d.await()
        }

        // ---- socket events (any thread): decode where they arrive, handle on the scope's thread ----

        override fun onOpen() {
            scope.launch { opened() }
        }

        override fun onMessage(bytes: ByteArray?) {
            val m =
                try {
                    bytes?.let { ServerMessage.ADAPTER.decode(it) }
                } catch (e: IOException) {
                    null
                }
            scope.launch { message(m) }
        }

        override fun onClosed(code: Int, reason: String) {
            scope.launch { closed(code, reason) }
        }

        override fun onFailure(httpStatus: Int?) {
            scope.launch { failed(httpStatus) }
        }

        private fun opened() {
            if (finished) return
            opened = true
            if (!live(g)) {
                finish(SessionEnd.RESTART)
                return
            }
            if (socket?.send(ClientMessage(hello = h.hello()).encode()) != true) finish(SessionEnd.FAILED)
        }

        private fun message(m: ServerMessage?) {
            if (finished) return
            lastRecv = now()
            if (m == null) {
                finish(SessionEnd.FAILED) // not a frame of the protocol
                return
            }
            val delta = m.delta
            val result = m.push_result
            val upgrade = m.upgrade_required
            when {
                m.hello_ack != null -> {
                    if (acked) return
                    acked = true
                    connectTimer?.cancel()
                    pushSession = this
                    h.status(LinkStatus.SYNCING)
                    pingTimer = scope.launch { heartbeat() }
                    h.open()
                }

                delta != null -> {
                    if (!acked) return
                    h.delta(delta)
                    if (finished) return // the engine dropped the link (a gap)
                    if (delta.caught_up) {
                        if (!caughtUp) {
                            caughtUp = true
                            resets = 0
                            // Only a link that stays up after catching up resets the backoff.
                            stableTimer =
                                scope.launch {
                                    delay(STABLE_AFTER_MS)
                                    stable = true
                                    failures = 0
                                    attempt = 0
                                    mode = Mode.WS
                                }
                        }
                        h.status(LinkStatus.SYNCED)
                    }
                }

                result != null -> {
                    val p = pending ?: return
                    pendingTimer?.cancel()
                    pending = null
                    p.complete(result)
                }

                m.reset_required != null -> {
                    resets++
                    h.reset()
                    restart = true
                    finish(SessionEnd.RESTART)
                }

                upgrade != null -> {
                    finish(SessionEnd.RESTART)
                    halt()
                    h.status(LinkStatus.OFFLINE)
                    h.upgradeRequired(upgrade.min_protocol_version)
                }

                else -> Unit // pong and unknown frames only refresh lastRecv
            }
        }

        private suspend fun heartbeat() {
            while (true) {
                delay(PING_MS)
                if (finished) return
                if (now() - lastRecv >= DEAD_AFTER_MS) {
                    finish(SessionEnd.FAILED)
                    return
                }
                if (socket?.send(ClientMessage(ping = Ping()).encode()) != true) {
                    finish(SessionEnd.FAILED)
                    return
                }
            }
        }

        private fun closed(code: Int, reason: String) {
            if (finished) return
            // 1008 "forbidden": not a member of the workspace, the verdict of an HTTP 403. 4401: the session was
            // revoked (sign-out elsewhere, a password reset), an HTTP 401.
            when {
                code == 1008 && reason == "forbidden" -> {
                    finish(SessionEnd.RESTART)
                    fatal(HttpStatusException(403))
                }

                code == CLOSE_UNAUTHENTICATED -> {
                    finish(SessionEnd.RESTART)
                    fatal(HttpStatusException(401))
                }

                else -> finish(SessionEnd.FAILED)
            }
        }

        private fun failed(httpStatus: Int?) {
            if (finished) return
            if (httpStatus == 401 || httpStatus == 403 || httpStatus == 404) {
                finish(SessionEnd.RESTART)
                fatal(HttpStatusException(httpStatus))
                return
            }
            if (httpStatus == 426) {
                finish(SessionEnd.RESTART)
                fatal(UpgradeRequiredException(PROTOCOL_VERSION + 1))
                return
            }
            finish(SessionEnd.FAILED)
        }
    }

    // ---- HTTP ----

    private fun enc(s: String): String = URLEncoder.encode(s, Charsets.UTF_8.name())

    private suspend fun http(method: String, path: String, body: ByteArray? = null): SyncResponse {
        val headers = LinkedHashMap<String, String>()
        headers["Accept"] = "application/x-protobuf"
        authHeaders(headers)
        if (body != null) headers["Content-Type"] = "application/x-protobuf"
        // The timeout covers the response headers only (the web's timer); the body is read without it.
        val res = network.http.execute(SyncRequest(method, root() + path, headers, body, HTTP_TIMEOUT_MS))
        if (res.status == 401) throw HttpStatusException(401)
        if (res.status == 426) throw UpgradeRequiredException(upgradeMin(res.body))
        // 409 (pull: reset) and 429 are the caller's to read.
        if (res.status !in 200..299 && res.status != 409 && res.status != 429) throw HttpStatusException(res.status)
        return res
    }

    /** The `min` of a 426 body `{"error":"upgrade_required","min":4}`; above this client's when unreadable. */
    private fun upgradeMin(body: ByteArray): Int {
        val s = String(body, Charsets.UTF_8)
        val i = s.indexOf("\"min\"")
        if (i >= 0) {
            var j = s.indexOf(':', i) + 1
            while (j in 1 until s.length && s[j] == ' ') j++
            var k = j
            while (k < s.length && s[k].isDigit()) k++
            if (k > j) s.substring(j, k).toIntOrNull()?.takeIf { it > 0 }?.let { return it }
        }
        return PROTOCOL_VERSION + 1
    }

    private suspend fun pushHttp(p: Push, sessionJob: Job): PushResult {
        try {
            val res =
                try {
                    // In the session's job: a POST never outlives its session (the next link would push concurrently).
                    withContext(sessionJob) {
                        http("POST", "/sync/push?ws=${enc(config.workspaceId)}", Push.ADAPTER.encode(p))
                    }
                } catch (e: CancellationException) {
                    currentCoroutineContext().ensureActive()
                    throw IOException("aborted", e)
                }
            if (res.status != 200) throw HttpStatusException(res.status)
            return withContext(io) { PushResult.ADAPTER.decode(res.body) }
        } catch (e: IOException) {
            // After a halt (this call's own 401 / 403 / 404, or the poll's, which ended the session) the status is final.
            val fatal = e is HttpStatusException && fatal(e)
            if (!fatal && running && sessionJob.isActive) {
                h.status(if (online) LinkStatus.CONNECTING else LinkStatus.OFFLINE)
            }
            throw e
        }
    }

    private suspend fun httpSession(g: Int): SessionEnd {
        val job = Job()
        httpSession = job
        try {
            while (true) {
                httpOpen = true
                h.open()
                val since = h.cursor()
                val res = http("GET", "/sync/pull?ws=${enc(config.workspaceId)}&since=$since")
                if (!live(g) || restart) return SessionEnd.RESTART
                if (res.status == 409) {
                    resets++
                    h.reset()
                    return SessionEnd.RESTART
                }
                if (res.status != 200) throw HttpStatusException(res.status)
                val pull = withContext(io) { PullResponse.ADAPTER.decode(res.body) }
                if (!live(g) || restart) return SessionEnd.RESTART
                if (pull.changes.isNotEmpty() || pull.to_sync_id > since) {
                    h.delta(
                        Delta(
                            workspace_id = config.workspaceId,
                            from_sync_id = since,
                            to_sync_id = pull.to_sync_id,
                            changes = pull.changes
                        )
                    )
                }
                if (pull.has_more) {
                    h.status(LinkStatus.SYNCING)
                    continue
                }
                // Only a complete pull proves the server is reachable and in step.
                attempt = 0
                resets = 0
                h.status(LinkStatus.SYNCED)
                sleep(POLL_MS)
                if (!live(g) || restart) return SessionEnd.RESTART
                if (forceFail) {
                    forceFail = false
                    return SessionEnd.FAILED
                }
                if (wsRetryDue()) return SessionEnd.RESTART // the loop switches to one WebSocket attempt
            }
        } finally {
            httpOpen = false
            job.cancel()
            if (httpSession === job) httpSession = null
            h.close()
        }
    }
}

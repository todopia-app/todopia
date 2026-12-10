// Ports of the transport cases of web/src/lib/sync/engine.test.ts ("reconnect", "HTTP fallback", "auth") and
// engine.final ("WebSocket close reasons"), on virtual time, plus Android's background pause and connectivity.
package com.todopia.sync

import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.test.advanceTimeBy
import todopia.sync.v1.Ack
import todopia.sync.v1.MutationResult
import todopia.sync.v1.PullResponse
import todopia.sync.v1.Push
import todopia.sync.v1.PushResult
import todopia.sync.v1.ResetRequired
import todopia.sync.v1.ServerMessage
import todopia.sync.v1.Snapshot
import todopia.sync.v1.UpgradeRequired

class TransportTest {
    private val Rig.socketCount get() = sockets.sockets.size

    @Test
    fun theBackoffScheduleStaysInItsBounds() {
        val r = Random(3)
        repeat(200) {
            for (n in 0..30) {
                val d = backoffDelay(n, r)
                val base = minOf(30_000.0, 500.0 * Math.pow(2.0, minOf(n, 20).toDouble()))
                assertTrue(d >= (base * 0.5).toLong() && d <= (base * 1.5).toLong(), "n=$n d=$d")
            }
        }
        assertTrue(backoffDelay(-1, Random(1)) <= 750)
    }

    @Test
    fun theHeartbeatSendsAPingEvery25Seconds() = engineTest { r ->
        val s = r.connect()
        advanceTimeBy(PING_MS - 1)
        r.run()
        assertEquals(0, s.pings())
        advanceTimeBy(1)
        r.run()
        assertEquals(1, s.pings())
        s.receive(ServerMessage(pong = todopia.sync.v1.Pong()))
        advanceTimeBy(PING_MS)
        r.run()
        assertEquals(2, s.pings())
        assertFalse(s.closed)
    }

    @Test
    fun aLinkWithoutAnyFrameFor60SecondsIsDeadAndReconnected() = engineTest { r ->
        val s = r.connect()
        advanceTimeBy(DEAD_AFTER_MS + PING_MS)
        r.run()
        assertTrue(s.closed)
        advanceTimeBy(1_000)
        r.run()
        assertTrue(r.socket !== s)
    }

    @Test
    fun aSocketThatNeverAnswersTheHelloIsAbandonedAfterTheConnectTimeout() = engineTest { r ->
        r.engine.start()
        r.run()
        val s = r.socket
        s.open()
        r.run()
        advanceTimeBy(CONNECT_TIMEOUT_MS - 1)
        r.run()
        assertFalse(s.closed)
        advanceTimeBy(1)
        r.run()
        assertTrue(s.closed)
    }

    @Test
    fun aPushWithoutAResultFor60SecondsReconnectsAndResends() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        val s = r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        s.receive(ServerMessage(pong = todopia.sync.v1.Pong())) // frames keep coming: not a dead link
        advanceTimeBy(PUSH_TIMEOUT_MS)
        r.run()
        assertTrue(s.closed)
        advanceTimeBy(1_000)
        r.run()
        r.handshake()
        assertEquals(listOf(listOf("m1")), r.pushed())
    }

    @Test
    fun retriesAfterAShortBackoffThatGrowsAndResetsOnlyAfterCatchUpAndTenStableSeconds() = engineTest { r ->
        r.engine.start()
        r.run()
        r.socket.fail()
        r.run()
        assertEquals(1, r.socketCount)
        advanceTimeBy(750) // attempt 0: at most 500 ms · 1.5
        r.run()
        assertEquals(2, r.socketCount)
        r.socket.fail()
        r.run()
        advanceTimeBy(249) // attempt 1: at least 1 s · 0.5
        r.run()
        assertEquals(2, r.socketCount)
        advanceTimeBy(1_500)
        r.run()
        assertEquals(3, r.socketCount)
        // Caught up and stable for 10 s: the next drop retries on the shortest delay again.
        r.handshake()
        advanceTimeBy(STABLE_AFTER_MS)
        r.run()
        r.socket.drop()
        r.run()
        advanceTimeBy(750)
        r.run()
        assertEquals(4, r.socketCount)
    }

    @Test
    fun aCaughtUpLinkThatDiesBeforeTenSecondsStillCountsAsAFailure() = engineTest { r ->
        r.engine.start()
        r.run()
        repeat(FALLBACK_AFTER) {
            r.handshake()
            advanceTimeBy(STABLE_AFTER_MS - 1)
            r.run()
            r.socket.drop()
            r.run()
            advanceTimeBy(3_500) // the backoff, not the connect timeout of the next socket
            r.run()
        }
        // Three young deaths: the HTTP fallback polls instead of opening a socket.
        assertTrue(r.http.paths().contains("GET /sync/pull"))
    }

    @Test
    fun afterThreeWebSocketFailuresTheFallbackPollsEvery5SecondsAndPushesByPost() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.engine.start()
        r.run()
        repeat(FALLBACK_AFTER) {
            r.socket.fail()
            r.run()
            advanceTimeBy(40_000)
            r.run()
        }
        val sockets = r.socketCount
        val pulls = { r.http.paths().count { it == "GET /sync/pull" } }
        val before = pulls()
        assertTrue(before >= 1)
        advanceTimeBy(POLL_MS)
        r.run()
        assertEquals(before + 1, pulls())
        assertEquals(SyncStatus.Synced, r.engine.status.value)
        var pushed: Push? = null
        r.push = { body ->
            val p = Push.ADAPTER.decode(body)
            pushed = p
            SyncResponse(
                200,
                PushResult(
                    results = p.mutations.map {
                        MutationResult(client_mut_id = it.client_mut_id, ack = Ack(sync_id = 6))
                    }
                ).encode()
            )
        }
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.run()
        assertEquals(listOf("m1"), pushed?.mutations?.map { it.client_mut_id })
        val post = r.http.requests.last { "/sync/push" in it.url }
        assertEquals("application/x-protobuf", post.headers["Content-Type"])
        assertEquals("Bearer secret", post.headers["Authorization"])
        assertEquals(PROTOCOL_VERSION.toString(), post.headers["X-TP-Protocol"])
        r.pull = { since ->
            val changes = if (since < 6) listOf(change(6, task("t1", "b"), clientMutId = "m1")) else emptyList()
            SyncResponse(200, PullResponse(changes = changes, to_sync_id = maxOf(since, 6)).encode())
        }
        advanceTimeBy(POLL_MS)
        r.run()
        assertEquals(SyncStatus.Synced, r.engine.status.value)
        assertEquals("b", r.engine.tasks["t1"]?.title)
        assertEquals(sockets, r.socketCount) // no socket while polling
        advanceTimeBy(WS_RETRY_IN_FALLBACK_MS)
        r.run()
        assertEquals(sockets + 1, r.socketCount) // one WebSocket retry a minute (abandoned if it hangs)
        r.socket.fail()
        r.run()
        val polls = pulls()
        r.run()
        advanceTimeBy(POLL_MS)
        r.run()
        assertTrue(pulls() > polls) // a failed retry goes straight back to polling
    }

    @Test
    fun hasMorePullsContinueAtOnce() = engineTest { r ->
        r.engine.start()
        r.run()
        repeat(FALLBACK_AFTER) {
            r.socket.fail()
            r.run()
            advanceTimeBy(40_000)
            r.run()
        }
        r.pull = { since ->
            if (since < 3) {
                SyncResponse(
                    200,
                    PullResponse(
                        changes = listOf(change(since + 1, task("t$since"))),
                        to_sync_id =
                            since + 1,
                        has_more = true
                    ).encode()
                )
            } else {
                SyncResponse(200, PullResponse(to_sync_id = since).encode())
            }
        }
        advanceTimeBy(POLL_MS)
        r.run()
        assertEquals(setOf("t1", "t2"), r.engine.tasks.keys)
    }

    @Test
    fun a409FromPullRebootstraps() = engineTest { r ->
        r.engine.start()
        r.run()
        repeat(FALLBACK_AFTER) {
            r.socket.fail()
            r.run()
            advanceTimeBy(40_000)
            r.run()
        }
        r.pull = { SyncResponse(409, ResetRequired(workspace_id = WS).encode()) }
        r.snapshot = Snapshot(sync_id = 9, tasks = listOf(task("fresh")))
        advanceTimeBy(POLL_MS)
        r.run()
        assertTrue(r.http.paths().count { it == "GET /sync/bootstrap" } >= 2)
        assertTrue(r.engine.tasks.containsKey("fresh"))
    }

    @Test
    fun repeatedResetRequiredBacksOffInsteadOfSpinning() = engineTest { r ->
        r.engine.start()
        r.run()
        repeat(4) {
            r.socket.open()
            r.run()
            r.socket.receive(ServerMessage(reset_required = ResetRequired(workspace_id = WS)))
            r.run()
            advanceTimeBy(4_000) // the reset backoff so far (never the connect timeout: that would be a failure)
            r.run()
        }
        val n = r.socketCount
        r.socket.open()
        r.run()
        r.socket.receive(ServerMessage(reset_required = ResetRequired(workspace_id = WS)))
        r.run()
        assertEquals(n, r.socketCount) // the third reset in a row waits
    }

    @Test
    fun aPushResultWithoutAVerdictCountsAsAFailureWithBackoff() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        val s = r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        s.receive(ServerMessage(push_result = PushResult(results = listOf(MutationResult(client_mut_id = "m1")))))
        r.run()
        assertTrue(s.closed)
        assertEquals(1, r.engine.pending.value)
        assertEquals(1, s.pushes().size) // no tight resend loop
    }

    // ---- halts ----

    @Test
    fun upgradeRequiredHaltsUntilStart() = engineTest { r ->
        val s = r.connect()
        s.receive(ServerMessage(upgrade_required = UpgradeRequired(min_protocol_version = 7)))
        r.run()
        assertEquals(SyncStatus.UpgradeRequired(7), r.engine.status.value)
        val n = r.socketCount
        advanceTimeBy(600_000)
        r.run()
        assertEquals(n, r.socketCount)
        r.engine.start()
        r.run()
        assertEquals(n + 1, r.socketCount)
        assertEquals(SyncStatus.Connecting, r.engine.status.value)
    }

    @Test
    fun a426FromTheBootstrapTakesTheUpgradePathWithItsMinimum() = engineTest { r ->
        r.http.handler = { SyncResponse(426, """{"error":"upgrade_required","min": 8}""".toByteArray()) }
        r.engine.start()
        r.run()
        assertEquals(SyncStatus.UpgradeRequired(8), r.engine.status.value)
        assertEquals(0, r.socketCount)
    }

    @Test
    fun a401FromTheBootstrapIsALostSessionWithNoRetries() = engineTest { r ->
        r.bootstrapStatus = 401
        r.engine.start()
        r.run()
        assertEquals(SyncStatus.SessionLost, r.engine.status.value)
        advanceTimeBy(600_000)
        r.run()
        assertEquals(1, r.http.requests.size)
    }

    @Test
    fun a503FromTheBootstrapIsRetried() = engineTest { r ->
        r.bootstrapStatus = 503
        r.engine.start()
        r.run()
        assertEquals(SyncStatus.Connecting, r.engine.status.value)
        advanceTimeBy(5_000)
        r.run()
        assertTrue(r.http.requests.size >= 2)
    }

    @Test
    fun closeCodesHaltOrRetry() {
        fun closeWith(code: Int, reason: String, expect: SyncStatus?) = engineTest { r ->
            val s = r.connect()
            s.drop(code, reason)
            r.run()
            val n = r.socketCount
            advanceTimeBy(60_000)
            r.run()
            if (expect != null) {
                assertEquals(expect, r.engine.status.value)
                assertEquals(n, r.socketCount)
            } else {
                assertTrue(r.socketCount > n)
            }
        }
        closeWith(4401, "", SyncStatus.SessionLost)
        closeWith(1008, "forbidden", SyncStatus.Forbidden(403))
        closeWith(1008, "slow consumer", null)
        closeWith(1011, "", null)
        closeWith(1001, "", null)
    }

    @Test
    fun aRefusedUpgradeWithItsStatusHalts() {
        for ((status, expect) in listOf(
            401 to SyncStatus.SessionLost,
            403 to SyncStatus.Forbidden(403),
            404 to SyncStatus.Forbidden(404)
        )) {
            engineTest { r ->
                r.engine.start()
                r.run()
                r.socket.fail(status)
                r.run()
                assertEquals(expect, r.engine.status.value)
                advanceTimeBy(60_000)
                r.run()
                assertEquals(1, r.socketCount)
            }
        }
    }

    // ---- Android: background and connectivity ----

    @Test
    fun inTheBackgroundTheLinkClosesAfter30SecondsWithNothingPendingAndForegroundReconnects() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        val s = r.connect()
        r.engine.setForeground(false)
        advanceTimeBy(BACKGROUND_PAUSE_MS - 1)
        r.run()
        s.receive(ServerMessage(pong = todopia.sync.v1.Pong()))
        r.run()
        assertFalse(s.closed)
        advanceTimeBy(1)
        r.run()
        assertTrue(s.closed)
        assertEquals(SyncStatus.Offline, r.engine.status.value)
        val n = r.socketCount
        advanceTimeBy(600_000)
        r.run()
        assertEquals(n, r.socketCount)
        // A widget's checkbox in the background: connect, deliver, close again.
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.run()
        assertEquals(n + 1, r.socketCount)
        r.handshake()
        r.ack("m1" to 6)
        r.delta(5, 6, change(6, task("t1", "b"), clientMutId = "m1"))
        assertTrue(r.socket.closed)
        r.engine.setForeground(true)
        r.run()
        assertEquals(n + 2, r.socketCount)
    }

    @Test
    fun theBackgroundPauseWaitsForPendingWork() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        val s = r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.engine.setForeground(false)
        advanceTimeBy(BACKGROUND_PAUSE_MS)
        r.run()
        assertFalse(s.closed) // m1 is not delivered yet
        r.ack("m1" to 6)
        assertFalse(s.closed) // acked, its change still to come
        r.delta(5, 6, change(6, task("t1", "b"), clientMutId = "m1"))
        assertTrue(s.closed)
    }

    @Test
    fun aForegroundBeforeThe30SecondsKeepsTheLink() = engineTest { r ->
        val s = r.connect()
        r.engine.setForeground(false)
        advanceTimeBy(BACKGROUND_PAUSE_MS / 2)
        r.engine.setForeground(true)
        s.receive(ServerMessage(pong = todopia.sync.v1.Pong()))
        advanceTimeBy(BACKGROUND_PAUSE_MS)
        r.run()
        assertFalse(s.closed)
    }

    // Android 15+ (the background firewall chain) and OEM freezers cut a background app's network and destroy its
    // sockets 5 s later: every retry in the background fails, the backoff grows. Back in the foreground the link must
    // come back at once, not when that backoff ends (a web edit showed up on the phone ~10 s late).
    @Test
    fun foregroundReconnectsAtOnceALinkThatFailedInTheBackground() = engineTest { r ->
        val s = r.connect()
        advanceTimeBy(STABLE_AFTER_MS)
        r.run()
        r.engine.setForeground(false)
        s.drop()
        r.run()
        repeat(FALLBACK_AFTER - 1) {
            advanceTimeBy(3_000) // past attempt 1's longest delay (1 s · 1.5)
            r.run()
            r.socket.fail()
            r.run()
        }
        val n = r.socketCount
        r.engine.setForeground(true)
        r.run()
        assertEquals(n + 1, r.socketCount)
        r.handshake()
        assertEquals(SyncStatus.Synced, r.engine.status.value)
    }

    @Test
    fun foregroundLeavesTheHttpFallbackOfFailuresInTheBackgroundForTheWebSocket() = engineTest { r ->
        val s = r.connect()
        r.http.handler = { throw java.io.IOException("network blocked") } // after the bootstrap
        advanceTimeBy(STABLE_AFTER_MS)
        r.run()
        r.engine.setForeground(false)
        s.drop()
        r.run()
        repeat(FALLBACK_AFTER) {
            advanceTimeBy(3_000)
            r.run()
            r.socket.fail()
            r.run()
        }
        assertTrue(r.http.paths().contains("GET /sync/pull")) // the fallback took over
        val n = r.socketCount
        r.engine.setForeground(true)
        r.run()
        assertEquals(n + 1, r.socketCount) // a WebSocket now, not a poll in up to a minute
    }

    @Test
    fun foregroundKeepsALiveLink() = engineTest { r ->
        val s = r.connect()
        r.engine.setForeground(false)
        r.engine.setForeground(true)
        r.run()
        assertFalse(s.closed)
        assertEquals(1, r.socketCount)
    }

    @Test
    fun lostConnectivityDropsTheLinkAndRegainedRetriesAtOnce() = engineTest { r ->
        val s = r.connect()
        r.engine.onConnectivity(false)
        r.run()
        assertTrue(s.closed)
        assertEquals(SyncStatus.Offline, r.engine.status.value)
        val n = r.socketCount
        advanceTimeBy(20_000)
        r.run()
        assertEquals(n, r.socketCount)
        r.engine.onConnectivity(true)
        r.run()
        assertEquals(n + 1, r.socketCount)
    }

    @Test
    fun framesAfterTheSessionEndedAreIgnored() = engineTest { r ->
        val s = r.connect()
        s.drop()
        r.run()
        s.receive(ServerMessage(delta = todopia.sync.v1.Delta(WS, 1, 2, changes = listOf(change(2, task("late"))))))
        r.run()
        assertFalse(r.engine.tasks.containsKey("late"))
    }
}

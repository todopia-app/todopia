// Port of web/src/lib/sync/engine.billing.svelte.test.ts (billing spec §5.4 "Held mutations", ADR 0064): a mutation
// the server refuses with PAYMENT_REQUIRED stays in the outbox and the overlay, held, until the account can edit
// again or a new link asks the server once more. The cases after `newLinkResendsHeldOnce` are Android's own (the
// HTTP fallback's polls, the background pause, `awaitIdle`).
package com.todopia.sync

import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import java.io.File
import java.nio.file.Files
import java.time.Duration
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.async
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import todopia.sync.v1.MutationResult
import todopia.sync.v1.Op
import todopia.sync.v1.Plan
import todopia.sync.v1.Push
import todopia.sync.v1.PushResult
import todopia.sync.v1.Reject
import todopia.sync.v1.RejectCode
import todopia.sync.v1.Snapshot
import todopia.sync.v1.Task
import todopia.sync.v1.UserSettings

private val PAYMENT_REQUIRED = RejectCode.REJECT_CODE_PAYMENT_REQUIRED
private val DAY = Duration.ofDays(1)

/** A snapshot of an account whose trial ended yesterday. */
private fun expired(vararg tasks: Task, settings: List<UserSettings> = emptyList()) = Snapshot(
    sync_id = 5,
    tasks = tasks.toList(),
    user_settings = settings,
    entitlements = listOf(entitlement(Plan.PLAN_TRIAL, NOW - DAY))
)

private fun motto(cm: String, text: String) = mut(cm, Op.OP_UPDATE, "s1", UserSettings(motto = text), listOf("motto"))

/** A device on a [SimNet] wired to a [FakeServer]: the server's payment gate decides. */
private class Device(private val scope: TestScope, val server: FakeServer, file: String) {
    val net = SimNet(server)
    private val dispatcher = StandardTestDispatcher(scope.testScheduler)
    val engine =
        Engine(
            EngineConfig("https://tp.test", WS, USER) { "token" },
            SqlitePersistence(BundledSQLiteDriver(), file, dispatcher),
            net.network,
            dispatcher,
            dispatcher,
            scope.testScheduler.timeSource,
            Random(1)
        ) { server.now() }

    /** Open what connected and deliver every queued frame both ways until nothing moves. */
    fun settle() {
        repeat(20) {
            scope.runCurrent()
            net.openPending()
            for (l in net.live()) {
                l.deliverToServer()
                l.deliverToClient()
            }
        }
        scope.runCurrent()
    }

    fun pushed(): List<String> = net.links.flatMap { l -> l.socket.pushes().flatMap { p -> p.mutations } }
        .map { it.client_mut_id }
}

class EngineBillingTest {
    @Test
    fun paymentRequiredIsHeldNotRolledBack() = engineTest { r ->
        r.snapshot = expired(task("t1", "a"))
        val s = r.connect()
        assertNotNull(r.engine.entitlement())
        assertFalse(accessOf(r.engine.entitlement(), r.now).canEdit)
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.reject("m1", PAYMENT_REQUIRED)
        assertEquals("b", r.engine.tasks["t1"]?.title) // still in the overlay
        assertEquals(1, r.engine.pending.value) // still counted
        assertEquals(1, r.engine.held.value)
        assertEquals(emptyList(), r.rejects) // not a Rejection
        assertFalse(s.closed) // not a push without a verdict: no back-off
        r.engine.flush()
        assertEquals(listOf("m1"), r.persistence.load(WS).outbox.map { it.client_mut_id }) // still persisted
        // Nothing left that the server would take now: the link is quiet and says so.
        assertEquals(SyncStatus.Synced, r.engine.status.value)
    }

    @Test
    fun heldSkippedThenSettingsSent() = engineTest { r ->
        r.snapshot = expired(task("t0", "a"), settings = listOf(settings("s1")))
        r.connect()
        val created = mut("m1", Op.OP_CREATE, "t1", task("t1", "b"), listOf("list_id", "title", "sort_key"))
        r.engine.mutate(listOf(created))
        r.reject("m1", PAYMENT_REQUIRED)
        r.engine.mutate(listOf(update("t1", "m2", "renamed"), motto("m3", "Ship it")))
        // Only the settings mutation goes: the held CREATE and the UPDATE behind it wait, in order.
        assertEquals(listOf(listOf("m1"), listOf("m3")), r.pushed())
        r.ack("m3" to 6)
        r.delta(5, 6, change(6, settings("s1").copy(motto = "Ship it"), clientMutId = "m3"))
        assertEquals("Ship it", r.engine.settings?.motto)
        // A delta that leaves the account expired does not resend.
        assertEquals(listOf(listOf("m1"), listOf("m3")), r.pushed())
        assertEquals(1, r.engine.held.value)
        assertEquals(2, r.engine.pending.value)
        assertEquals("renamed", r.engine.tasks["t1"]?.title)
        r.engine.flush()
        assertEquals(listOf("m1", "m2"), r.persistence.load(WS).outbox.map { it.client_mut_id })
    }

    @Test
    fun heldSurvivesReloadAndSyncsAfterAccess() {
        val dir = Files.createTempDirectory("tp-held").toFile()
        val file = File(dir, "tp.db").path
        try {
            runTest {
                val server = FakeServer()
                server.setEntitlement(entitlement(Plan.PLAN_TRIAL, server.now() - DAY))
                val created =
                    mut(
                        "01900000-0000-7000-8000-000000000001",
                        Op.OP_CREATE,
                        "t1",
                        Task(id = "t1", list_id = INBOX, title = "Written offline", sort_key = "V"),
                        listOf("list_id", "title", "sort_key")
                    )

                val a = Device(this, server, file)
                a.engine.start()
                a.settle()
                assertFalse(accessOf(a.engine.entitlement(), server.now()).canEdit)
                a.engine.mutate(listOf(created))
                a.settle()
                assertEquals(1, a.engine.held.value)
                assertEquals("Written offline", a.engine.tasks["t1"]?.title)
                assertNull(server.rows.getValue(Kind.TASK)["t1"])
                a.engine.close()

                // Held is not persisted: the reload restores the outbox, the first push learns it again.
                val b = Device(this, server, file)
                b.engine.hydrate()
                assertEquals(0, b.engine.held.value)
                assertEquals(Plan.PLAN_TRIAL, b.engine.entitlement()?.plan) // the row came back from SQLite
                assertEquals(1, b.engine.pending.value)
                assertEquals("Written offline", b.engine.tasks["t1"]?.title)
                b.engine.start()
                b.settle()
                assertEquals(listOf(created.client_mut_id), b.pushed())
                assertEquals(1, b.engine.held.value)
                assertEquals("Written offline", b.engine.tasks["t1"]?.title)

                // An entitlement delta that still has no access releases nothing.
                val lapsed = server.now() - DAY.multipliedBy(2)
                server.setEntitlement(entitlement(Plan.PLAN_TRIAL, lapsed))
                b.settle()
                assertEquals(lapsed, b.engine.entitlement()?.access_until)
                assertEquals(listOf(created.client_mut_id), b.pushed())
                assertEquals(1, b.engine.held.value)

                // The payment lands: the entitlement's delta makes the account writable, the held edit is sent.
                server.setEntitlement(entitlement(Plan.PLAN_PRO_YEARLY, server.now() + DAY.multipliedBy(365)))
                b.settle()
                assertEquals(listOf(created.client_mut_id, created.client_mut_id), b.pushed())
                assertEquals(0, b.engine.held.value)
                assertEquals(0, b.engine.pending.value)
                assertEquals("Written offline", (server.rows.getValue(Kind.TASK)["t1"] as Task?)?.title)
                assertEquals("Written offline", b.engine.tasks["t1"]?.title)
                assertEquals(SyncStatus.Synced, b.engine.status.value)
                b.engine.close()
            }
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun newLinkResendsHeldOnce() = engineTest { r ->
        r.snapshot = expired(task("t1", "a"), settings = listOf(settings("s1")))
        val first = r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.reject("m1", PAYMENT_REQUIRED)
        first.drop()
        r.run()
        advanceTimeBy(3_500) // the backoff, not the connect timeout of the next socket
        r.run()
        val second = r.handshake()
        assertNotEquals(first, second)
        assertEquals(listOf(listOf("m1")), r.pushed()) // asked again on the new link (a stale row may say "can edit")
        r.reject("m1", PAYMENT_REQUIRED)
        assertEquals(1, r.engine.held.value)
        r.engine.mutate(listOf(motto("m2", "x")))
        advanceTimeBy(20_000)
        r.run()
        assertEquals(listOf(listOf("m1"), listOf("m2")), r.pushed()) // once per link
    }

    // ---- Android ----

    @Test
    fun theHttpFallbacksPollsDoNotResendHeld() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.engine.start()
        r.run()
        repeat(FALLBACK_AFTER) {
            r.socket.fail()
            r.run()
            advanceTimeBy(40_000)
            r.run()
        }
        var pushes = 0
        r.push = { body ->
            pushes++
            val p = Push.ADAPTER.decode(body)
            SyncResponse(
                200,
                PushResult(
                    results = p.mutations.map {
                        MutationResult(
                            client_mut_id = it.client_mut_id,
                            reject = Reject(code = PAYMENT_REQUIRED, message = "payment required")
                        )
                    }
                ).encode()
            )
        }
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.run()
        assertEquals(1, pushes)
        assertEquals(1, r.engine.held.value)
        repeat(5) {
            advanceTimeBy(POLL_MS)
            r.run()
        }
        assertEquals(1, pushes) // a poll is not a new link
        assertEquals(SyncStatus.Synced, r.engine.status.value)
    }

    @Test
    fun aPurgedEntitlementReleasesNothing() = engineTest { r ->
        // No row reads as "can edit" (billing off), but only a carried row that allows editing releases (the web's
        // `row !== null`): the server decides again on the next link.
        r.snapshot = expired(task("t1", "a"))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.reject("m1", PAYMENT_REQUIRED)
        r.delta(5, 6, change(6, null, kind = Kind.ENTITLEMENT, id = USER))
        assertNull(r.engine.entitlement())
        assertEquals(listOf(listOf("m1")), r.pushed())
        assertEquals(1, r.engine.held.value)
    }

    @Test
    fun heldEditsParkedDataDoNotKeepTheLinkOpenInTheBackground() = engineTest { r ->
        // A data mutation made while another is held is parked behind it: not sendable work either.
        r.snapshot = expired(task("t1", "a"))
        val s = r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.reject("m1", PAYMENT_REQUIRED)
        r.engine.mutate(listOf(update("t1", "m2", "c")))
        assertEquals(listOf(listOf("m1")), r.pushed())
        assertEquals(SyncStatus.Synced, r.engine.status.value)
        r.engine.setForeground(false)
        advanceTimeBy(BACKGROUND_PAUSE_MS)
        r.run()
        assertTrue(s.closed)
        assertEquals(2, r.engine.pending.value)
    }

    @Test
    fun awaitIdleGivesUpAtOnceWhenOnlyHeldAndParkedEditsRemain() = engineTest { r ->
        r.snapshot = expired(task("t1", "a"), settings = listOf(settings("s1")))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.reject("m1", PAYMENT_REQUIRED)
        r.engine.mutate(listOf(update("t1", "m2", "c"), motto("m3", "x")))
        val idle = async { r.engine.awaitIdle(30.seconds) }
        r.run()
        assertFalse(idle.isCompleted) // the settings push has no verdict yet
        val before = testScheduler.currentTime
        r.ack("m3" to 6)
        assertFalse(idle.await())
        assertEquals(before, testScheduler.currentTime)
        assertEquals(2, r.engine.pending.value)
    }

    @Test
    fun heldEditsDoNotKeepTheLinkOpenInTheBackground() = engineTest { r ->
        r.snapshot = expired(task("t1", "a"))
        val s = r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.reject("m1", PAYMENT_REQUIRED)
        r.engine.setForeground(false)
        advanceTimeBy(BACKGROUND_PAUSE_MS)
        r.run()
        assertTrue(s.closed)
        assertEquals(SyncStatus.Offline, r.engine.status.value)
        assertEquals(1, r.engine.pending.value)
    }

    @Test
    fun awaitIdleGivesUpAtOnceWhenOnlyHeldEditsRemain() = engineTest { r ->
        r.snapshot = expired(task("t1", "a"))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        val idle = async { r.engine.awaitIdle(30.seconds) }
        r.run()
        assertFalse(idle.isCompleted) // the push has no verdict yet
        val before = testScheduler.currentTime
        r.reject("m1", PAYMENT_REQUIRED)
        assertFalse(idle.await())
        assertEquals(before, testScheduler.currentTime)
    }
}

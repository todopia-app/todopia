// Ports of web/src/lib/sync/engine.test.ts, engine.trash, engine.settings, engine.change, engine.pending and
// engine.final cases (the parts this engine has: no archive, no hide hooks, no other tabs).
package com.todopia.sync

import com.todopia.core.Ids
import java.io.File
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Op
import todopia.sync.v1.RejectCode
import todopia.sync.v1.ResetRequired
import todopia.sync.v1.ServerMessage
import todopia.sync.v1.Snapshot
import todopia.sync.v1.Task
import todopia.sync.v1.UserSettings

fun engineTest(block: suspend TestScope.(Rig) -> Unit) = runTest {
    val r = Rig(this)
    try {
        block(r)
    } finally {
        r.engine.stop()
        r.run()
    }
}

fun update(id: String, cm: String, title: String) = mut(cm, Op.OP_UPDATE, id, Task(title = title), listOf("title"))

class EngineTest {
    // ---- mutate ----

    @Test
    fun mutateIsSynchronousTheVisibleStateChangesBeforeAnyDispatch() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        assertEquals("b", r.engine.tasks["t1"]?.title)
        assertEquals(1, r.engine.pending.value)
    }

    @Test
    fun programmerErrorsThrowBeforeAnythingApplies() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m0", "x")))
        val bad =
            listOf(
                update("t1", "", "b"),
                update("", "m1", "b"),
                mut("m1", Op.OP_UNSPECIFIED, "t1"),
                mut("m1", Op.OP_UPDATE, "t1", list("t1"), listOf("name"), entity = EntityKind.ENTITY_KIND_TASK),
                mut("m1", Op.OP_UPDATE, "t1", entity = EntityKind.ENTITY_KIND_UNSPECIFIED),
                update("t1", "m0", "dup of the outbox")
            )
        for (m in bad) assertFailsWith<IllegalArgumentException> { r.engine.mutate(listOf(update("t1", "ok", "y"), m)) }
        assertFailsWith<IllegalArgumentException> {
            r.engine.mutate(listOf(update("t1", "d", "y"), update("t1", "d", "z")))
        }
        assertEquals("x", r.engine.tasks["t1"]?.title)
        assertEquals(1, r.engine.pending.value)
    }

    @Test
    fun mutateBeforeHydrateThrowsAndAfterWipeIsIgnored() = engineTest { r ->
        assertFailsWith<IllegalStateException> { r.engine.mutate(listOf(update("t1", "m1", "b"))) }
        r.connect()
        r.engine.wipe()
        r.engine.mutate(listOf(update("t1", "m2", "b")))
        assertEquals(0, r.engine.pending.value)
    }

    // ---- connect ----

    @Test
    fun firstStartBootstrapsOverHttpThenConnectsWithSinceTheCursor() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 7, lists = listOf(list("l1", "Work")))
        r.engine.start()
        r.run()
        assertEquals(listOf("GET /sync/bootstrap"), r.http.paths())
        val req = r.http.requests.single()
        assertEquals("https://tp.test/sync/bootstrap?ws=$WS", req.url)
        assertEquals("Bearer secret", req.headers["Authorization"])
        assertEquals(PROTOCOL_VERSION.toString(), req.headers["X-TP-Protocol"])
        assertFalse(req.headers.keys.any { it.equals("Origin", ignoreCase = true) })
        assertEquals("Work", r.engine.lists["l1"]?.name)
        val s = r.socket
        assertEquals("wss://tp.test/sync/ws", s.url)
        assertEquals("Bearer secret", s.headers["Authorization"])
        assertEquals(PROTOCOL_VERSION.toString(), s.headers["X-TP-Protocol"])
        s.open()
        r.run()
        val hello = s.hellos().single()
        assertEquals(PROTOCOL_VERSION, hello.protocol_version)
        assertEquals(7L, hello.subscriptions.single().since)
        assertEquals(WS, hello.subscriptions.single().workspace_id)
        assertTrue(hello.client_id.isNotEmpty())
    }

    @Test
    fun statusGoesOfflineConnectingCatchingUpSyncedAndBackToConnectingOnDrop() = engineTest { r ->
        assertEquals(SyncStatus.Offline, r.engine.status.value)
        r.engine.start()
        r.run()
        assertEquals(SyncStatus.Connecting, r.engine.status.value)
        r.handshake(caughtUp = false)
        assertEquals(SyncStatus.CatchingUp, r.engine.status.value) // no quiet-period heuristic: caught_up decides
        r.delta(1, 1, caughtUp = true) // honoured even when the delta carries nothing new
        assertEquals(SyncStatus.Synced, r.engine.status.value)
        r.socket.drop()
        r.run()
        assertEquals(SyncStatus.Connecting, r.engine.status.value)
    }

    @Test
    fun syncedRequiresAnEmptyOutboxNoAckedAwaitingAndNoPushInFlight() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        assertEquals(SyncStatus.Synced, r.engine.status.value)
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        assertEquals(SyncStatus.CatchingUp, r.engine.status.value)
        r.ack("m1" to 6)
        assertEquals(SyncStatus.CatchingUp, r.engine.status.value) // acked, its change still to come
        r.delta(5, 6, change(6, task("t1", "b"), clientMutId = "m1"))
        assertEquals(SyncStatus.Synced, r.engine.status.value)
    }

    // ---- push ----

    @Test
    fun anAckRemovesTheOutboxEntryButKeepsTheEffectUntilTheDelta() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        assertEquals(listOf(listOf("m1")), r.pushed())
        r.ack("m1" to 6)
        assertEquals(0, r.engine.pending.value)
        r.engine.flush()
        assertEquals(emptyList(), r.persistence.load(WS).outbox)
        assertEquals("b", r.engine.tasks["t1"]?.title)
        r.delta(5, 6, change(6, task("t1", "b"), clientMutId = "m1"))
        assertEquals("b", r.engine.tasks["t1"]?.title)
        assertEquals(0, r.engine.syncState.ackedCount)
    }

    @Test
    fun aRemoteChangeRebasesUnderAPendingEdit() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.delta(5, 6, change(6, task("t1", "a").copy(priority = 3)))
        assertEquals("b", r.engine.tasks["t1"]?.title) // the pending title survives
        assertEquals(3, r.engine.tasks["t1"]?.priority) // the remote priority shows
    }

    @Test
    fun ackFirstThenADeltaWithAnotherTitleTheServerWinsOnceTheCursorPasses() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.ack("m1" to 7)
        r.delta(5, 6, change(6, task("t1", "c"))) // another device, before our change
        assertEquals("b", r.engine.tasks["t1"]?.title)
        r.delta(6, 8, change(7, task("t1", "b"), clientMutId = "m1"), change(8, task("t1", "z")))
        assertEquals("z", r.engine.tasks["t1"]?.title)
    }

    @Test
    fun theAuthorsOwnChangeUnmasksAServerNormalizedRowBeforeTheAck() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "  b  ")))
        r.delta(5, 6, change(6, task("t1", "b"), clientMutId = "m1"))
        assertEquals("b", r.engine.tasks["t1"]?.title)
        assertEquals(1, r.engine.pending.value) // in the outbox until its Ack
        r.ack("m1" to 6)
        assertEquals("b", r.engine.tasks["t1"]?.title)
    }

    @Test
    fun unmaskingFollowsOnlyTheMutationsOwnEntity() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a"), task("t2", "x")))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        // A cascade row carries the mutation's id too; it must not unmask t1.
        r.delta(5, 6, change(6, task("t2", "y"), clientMutId = "m1"))
        r.delta(6, 7, change(7, task("t1", "remote")))
        assertEquals("b", r.engine.tasks["t1"]?.title)
    }

    @Test
    fun aRejectRollsBackRemovesTheEntryAndIsReportedBeforeTheChange() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        val events = ArrayList<String>()
        r.engine.addRejectListener {
            events.add("reject ${it.code} title=${r.engine.tasks["t1"]?.title} pending=${r.engine.pending.value}")
        }
        r.engine.addListener { events.add("change ${it[Kind.TASK]}") }
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        events.clear()
        r.reject("m1", RejectCode.REJECT_CODE_DELETED)
        assertEquals(listOf("reject REJECT_CODE_DELETED title=a pending=0", "change [t1]"), events)
        assertEquals("m1", r.rejects.single().mutation.client_mut_id)
        r.engine.flush()
        assertEquals(emptyList(), r.persistence.load(WS).outbox)
    }

    @Test
    fun aClosedListenerIsNotCalled() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        var calls = 0
        r.engine.addRejectListener { calls++ }.close()
        r.engine.addListener { calls++ }.close()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.reject("m1", RejectCode.REJECT_CODE_INVALID)
        assertEquals(0, calls)
    }

    @Test
    fun batchesHoldAtMost100MutationsKeepOrderAndOneIsInFlight() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        val ids = (1..250).map { "m%03d".format(it) }
        r.engine.mutate(ids.map { update("t1", it, it) })
        assertEquals(listOf(ids.take(100)), r.pushed())
        r.ack(*ids.take(100).map { it to 0L }.toTypedArray())
        r.ack(*ids.subList(100, 200).map { it to 0L }.toTypedArray())
        assertEquals(listOf(ids.take(100), ids.subList(100, 200), ids.drop(200)), r.pushed())
    }

    @Test
    fun batchesSplitBySizeAndAnOversizedMutationGoesAlone() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        val big = "x".repeat(400_000)
        r.engine.mutate(
            (1..3).map {
                mut("m$it", Op.OP_UPDATE, "t1", Task(description_md = big), listOf("description_md"))
            }
        )
        r.ack("m1" to 0, "m2" to 0)
        assertEquals(listOf(listOf("m1", "m2"), listOf("m3")), r.pushed())
        assertTrue(r.socket.pushes().all { it.encode().size < MAX_PUSH_BYTES })
        r.ack("m3" to 0)
        r.engine.mutate(
            listOf(
                mut("huge", Op.OP_UPDATE, "t1", Task(description_md = "y".repeat(1_200_000)), listOf("description_md"))
            )
        )
        assertEquals(listOf("huge"), r.pushed().last())
    }

    @Test
    fun pendingMutationsAreSentWhenTheLinkOpensAndResentAfterAReconnect() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.engine.start()
        r.run()
        r.engine.mutate(listOf(update("t1", "m1", "b"))) // offline: nothing to send on
        r.handshake()
        assertEquals(listOf(listOf("m1")), r.pushed())
        val first = r.socket
        first.drop()
        r.run()
        advanceTimeBy(1_000)
        r.run()
        assertTrue(r.socket !== first)
        r.handshake()
        assertEquals(listOf(listOf("m1")), r.pushed()) // the same id: the server dedupes
    }

    // ---- deltas ----

    @Test
    fun aPurgeChangeRemovesTheRowAndTheCursorIsPersisted() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        r.delta(5, 6, change(6, null, id = "t1", kind = Kind.TASK))
        assertNull(r.engine.tasks["t1"])
        r.engine.flush()
        val loaded = r.persistence.load(WS)
        assertEquals("6", loaded.meta[Meta.cursor(WS)])
        assertTrue(loaded.rows.none { it.kind == Kind.TASK })
    }

    @Test
    fun staleDuplicateAndOverlappingDeltasApplyOnlyWhatIsNew() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        r.delta(5, 6, change(6, task("t1", "b")))
        r.delta(5, 6, change(6, task("t1", "dup")))
        r.delta(4, 5, change(5, task("t1", "stale")))
        assertEquals("b", r.engine.tasks["t1"]?.title)
        r.delta(5, 7, change(6, task("t1", "old")), change(7, task("t2", "new")))
        assertEquals("b", r.engine.tasks["t1"]?.title)
        assertEquals("new", r.engine.tasks["t2"]?.title)
    }

    @Test
    fun aGapDropsTheLinkAndReconnectsFromTheCursor() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5)
        r.connect()
        val first = r.socket
        r.delta(9, 10, change(10, task("t1", "x")))
        assertNull(r.engine.tasks["t1"])
        assertTrue(first.closed)
        r.run()
        assertTrue(r.socket !== first) // at once: a restart, not a failure
        r.socket.open()
        r.run()
        assertEquals(5L, r.socket.hellos().single().subscriptions.single().since)
    }

    @Test
    fun deltasOfAnotherWorkspaceAreIgnored() = engineTest { r ->
        r.connect()
        r.socket.receive(
            ServerMessage(delta = todopia.sync.v1.Delta("other", 1, 2, changes = listOf(change(2, task("t1")))))
        )
        r.run()
        assertNull(r.engine.tasks["t1"])
    }

    @Test
    fun unknownKindsAndMismatchedArmsAreSkipped() = engineTest { r ->
        r.connect()
        r.delta(
            1,
            3,
            change(2, task("t1")).copy(entity = EntityKind.ENTITY_KIND_UNSPECIFIED),
            change(3, task("t2")).copy(entity = EntityKind.ENTITY_KIND_LIST)
        )
        assertTrue(r.engine.tasks.isEmpty() && r.engine.lists.isEmpty())
    }

    // ---- reset ----

    @Test
    fun resetRequiredRebootstrapsWholesaleKeepsTheOutboxAndResends() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a"), task("gone", "g")))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.snapshot = Snapshot(sync_id = 3, tasks = listOf(task("t1", "server")))
        r.socket.receive(ServerMessage(reset_required = ResetRequired(workspace_id = WS)))
        r.run()
        assertEquals(2, r.http.paths().count { it == "GET /sync/bootstrap" })
        assertNull(r.engine.tasks["gone"])
        assertEquals("b", r.engine.tasks["t1"]?.title)
        r.handshake()
        assertEquals(3L, r.socket.hellos().single().subscriptions.single().since) // moved backwards
        assertEquals(listOf(listOf("m1")), r.pushed())
        r.engine.flush()
        val stored = r.persistence.load(WS)
        assertEquals(setOf("t1"), stored.rows.map { Rows.id(it.row) }.toSet())
        assertEquals("3", stored.meta[Meta.cursor(WS)])
    }

    @Test
    fun aBootstrapReplaceDropsARowShownOnlyByAnAckedCreateTheServerNoLongerHas() = engineTest { r ->
        // Found by the convergence test: the web's #applySnapshot leaves such a row on screen.
        r.snapshot = Snapshot(sync_id = 5)
        r.connect()
        r.engine.mutate(listOf(mut("m1", Op.OP_CREATE, "t1", task("t1", "new"), listOf("title", "list_id"))))
        r.ack("m1" to 6) // acked, its change still to come; meanwhile it was purged elsewhere
        r.snapshot = Snapshot(sync_id = 9)
        r.socket.receive(ServerMessage(reset_required = ResetRequired(workspace_id = WS)))
        r.run()
        assertNull(r.engine.tasks["t1"])
    }

    // ---- restart ----

    @Test
    fun aRestartRendersFromSqliteBeforeConnectingAndResendsTheOutboxInOrder() {
        val dir = Files.createTempDirectory("tp-restart").toFile()
        val file = File(dir, "tp.db").path
        val first = Ids.uuidv7(3_000_000_000_000)
        val second = Ids.uuidv7(3_000_000_000_001)
        // Written by a clock far ahead (literal: this process's generator never made it, so the floor is what orders
        // the next id after it).
        val later = "03a35294-4000-7000-8000-000000000001"
        val ids = listOf(first, second, later)
        try {
            runTest {
                val a = Rig(this, file)
                a.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
                a.engine.start()
                a.run()
                a.engine.mutate(listOf(update("t1", ids[1], "b"), update("t1", ids[0], "c"))) // stamped out of order
                a.engine.mutate(listOf(update("t1", later, "d")))
                a.engine.stop()
                a.run()
                a.persistence.close()

                val b = Rig(this, file)
                b.engine.hydrate()
                assertEquals("d", b.engine.tasks["t1"]?.title) // rendered before any network
                assertEquals(3, b.engine.pending.value)
                assertTrue(Ids.uuidv7() > later) // the generator is floored to the newest restored id
                b.engine.start()
                b.run()
                assertEquals(emptyList(), b.http.requests) // cursor and kind set stored: no bootstrap
                b.handshake()
                assertEquals(5L, b.socket.hellos().single().subscriptions.single().since)
                assertEquals(listOf(ids), b.pushed()) // ordered by client_mut_id
                b.engine.stop()
                b.run()
                b.persistence.close()
            }
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun aStoredKindSetThatDiffersForcesABootstrap() {
        val dir = Files.createTempDirectory("tp-kinds").toFile()
        val file = File(dir, "tp.db").path
        try {
            runTest {
                val a = Rig(this, file)
                a.persistence.queue(PersistOp.PutMeta(Meta.cursor(WS), "4"))
                a.persistence.queue(PersistOp.PutMeta(Meta.kinds(WS), "list,tag,task,task_tag"))
                a.persistence.close()
                val b = Rig(this, file)
                b.snapshot = Snapshot(sync_id = 9)
                b.engine.start()
                b.run()
                assertEquals(listOf("GET /sync/bootstrap"), b.http.paths())
                b.engine.flush()
                assertEquals(Kind.SNAPSHOT_SHAPE, b.persistence.load(WS).meta[Meta.kinds(WS)])
                assertEquals("attachment,entitlement,list,tag,task,task_tag,user_settings+trash", Kind.SNAPSHOT_SHAPE)
                b.engine.stop()
                b.run()
                b.persistence.close()
            }
        } finally {
            dir.deleteRecursively()
        }
    }

    // ---- trash batches (ADR 0016) ----

    private fun trashed(row: Row, batch: String): Row = Rows.trash(row, ts(1), batch)

    @Test
    fun aBatchRestoreRestoresEveryConfirmedRowOfTheBatchAndARejectRollsItBack() = engineTest { r ->
        r.snapshot =
            Snapshot(
                sync_id = 5,
                lists = listOf(trashed(list("l1"), "b1") as PbList),
                tasks = listOf(trashed(task("t1", listId = "l1"), "b1") as Task, trashed(task("t2"), "b2") as Task)
            )
        r.connect()
        r.changes.clear()
        r.engine.mutate(listOf(mut("m1", Op.OP_RESTORE, "l1", batch = "b1", entity = EntityKind.ENTITY_KIND_LIST)))
        assertNull(r.engine.lists["l1"]?.deleted_at)
        assertNull(r.engine.tasks["t1"]?.deleted_at)
        assertNotNull(r.engine.tasks["t2"]?.deleted_at) // another batch
        assertEquals(1, r.changes.size) // one change batch
        r.reject("m1", RejectCode.REJECT_CODE_DELETED)
        assertNotNull(r.engine.lists["l1"]?.deleted_at)
        assertNotNull(r.engine.tasks["t1"]?.deleted_at)
    }

    @Test
    fun aRowThatJoinsTheBatchByADeltaIsRestoredWithIt() = engineTest { r ->
        r.snapshot =
            Snapshot(
                sync_id = 5,
                lists = listOf(trashed(list("l1"), "b1") as PbList),
                tasks = listOf(task("t1", listId = "l1"))
            )
        r.connect()
        r.engine.mutate(listOf(mut("m1", Op.OP_RESTORE, "l1", batch = "b1", entity = EntityKind.ENTITY_KIND_LIST)))
        r.delta(5, 6, change(6, trashed(task("t1", listId = "l1"), "b1")))
        assertNull(r.engine.tasks["t1"]?.deleted_at)
    }

    @Test
    fun anAckedBatchRestoreSplitOverTwoPagesKeepsMaskingUntilTheCursorReachesItsAck() = engineTest { r ->
        r.snapshot =
            Snapshot(
                sync_id = 5,
                lists = listOf(trashed(list("l1"), "b1") as PbList),
                tasks = listOf(trashed(task("t1", listId = "l1"), "b1") as Task)
            )
        r.connect()
        r.engine.mutate(listOf(mut("m1", Op.OP_RESTORE, "l1", batch = "b1", entity = EntityKind.ENTITY_KIND_LIST)))
        r.ack("m1" to 7)
        r.delta(5, 6, change(6, list("l1"), Op.OP_RESTORE, clientMutId = "m1"))
        assertNull(r.engine.tasks["t1"]?.deleted_at) // its row arrives on the next page
        r.delta(6, 7, change(7, task("t1", listId = "l1"), Op.OP_RESTORE, clientMutId = "m1"))
        assertNull(r.engine.tasks["t1"]?.deleted_at)
        assertEquals(0, r.engine.syncState.ackedCount)
    }

    @Test
    fun aBatchPurgeHidesTheBatchAtOnceAndARejectBringsItBack() = engineTest { r ->
        r.snapshot =
            Snapshot(
                sync_id = 5,
                lists = listOf(trashed(list("l1"), "b1") as PbList),
                tasks = listOf(trashed(task("t1", listId = "l1"), "b1") as Task, task("t2"))
            )
        r.connect()
        r.engine.mutate(listOf(mut("m1", Op.OP_PURGE, "l1", batch = "b1", entity = EntityKind.ENTITY_KIND_LIST)))
        assertNull(r.engine.lists["l1"])
        assertNull(r.engine.tasks["t1"])
        assertNotNull(r.engine.tasks["t2"])
        r.reject("m1", RejectCode.REJECT_CODE_NOT_FOUND)
        assertNotNull(r.engine.lists["l1"])
        assertNotNull(r.engine.tasks["t1"])
    }

    @Test
    fun aPerRowPurgeRemovesOnlyItsRow() = engineTest { r ->
        r.snapshot =
            Snapshot(sync_id = 5, tasks = listOf(trashed(task("t1"), "b1") as Task, trashed(task("t2"), "b1") as Task))
        r.connect()
        r.engine.mutate(listOf(mut("m1", Op.OP_PURGE, "t1")))
        assertNull(r.engine.tasks["t1"])
        assertNotNull(r.engine.tasks["t2"])
    }

    @Test
    fun batchOpsOfARestoredOutboxOverlayTheirBatchesAtHydrate() {
        val dir = Files.createTempDirectory("tp-batch").toFile()
        val file = File(dir, "tp.db").path
        try {
            runTest {
                val a = Rig(this, file)
                a.persistence.queue(PersistOp.PutEntity(Kind.TASK, trashed(task("t1"), "b1"), 3))
                a.persistence.queue(PersistOp.PutEntity(Kind.TASK, trashed(task("t2"), "b1"), 3))
                a.persistence.queue(PersistOp.PutEntity(Kind.TASK, trashed(task("t3"), "b2"), 3))
                a.persistence.queue(PersistOp.PutEntity(Kind.TASK, trashed(task("t4"), "b2"), 3))
                a.persistence.queue(PersistOp.PutOutbox(WS, mut("m1", Op.OP_RESTORE, "t1", batch = "b1")))
                a.persistence.queue(PersistOp.PutOutbox(WS, mut("m2", Op.OP_PURGE, "t3", batch = "b2")))
                a.persistence.close()
                val b = Rig(this, file)
                b.engine.hydrate()
                assertNull(b.engine.tasks["t2"]?.deleted_at)
                assertNotNull(b.engine.tasks["t2"])
                assertNull(b.engine.tasks["t4"])
                b.persistence.close()
            }
        } finally {
            dir.deleteRecursively()
        }
    }

    // ---- settings ----

    @Test
    fun settingsIsTheSignedInUsersRowAndAnUpdateShowsAtOnce() = engineTest { r ->
        r.snapshot =
            Snapshot(
                sync_id = 5,
                user_settings = listOf(settings("s0", "someone-else"), settings("s1").copy(week_start = 0, motto = "m"))
            )
        r.connect()
        assertEquals("s1", r.engine.settings?.id)
        r.engine.mutate(
            listOf(
                mut("m1", Op.OP_UPDATE, "s1", UserSettings(title_case = true, motto = "ignored"), listOf("title_case"))
            )
        )
        assertEquals(true, r.engine.settings?.title_case)
        assertEquals("m", r.engine.settings?.motto)
        assertEquals(EntityKind.ENTITY_KIND_USER_SETTINGS, r.socket.pushes().single().mutations.single().entity)
        r.reject("m1", RejectCode.REJECT_CODE_INVALID)
        assertEquals(false, r.engine.settings?.title_case)
        r.delta(5, 6, change(6, settings("s1").copy(week_start = 1)))
        assertEquals(1, r.engine.settings?.week_start)
    }

    // ---- change reports, revisions, pending ----

    @Test
    fun aLocalMutateIsReportedOnceWithItsIdsAndBumpsOnlyItsKindsRevision() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")), tags = listOf(tag("g1")))
        r.connect()
        r.changes.clear()
        val tasks = r.engine.revision(Kind.TASK)
        val tags = r.engine.revision(Kind.TAG)
        r.engine.mutate(listOf(update("t1", "m1", "b"), update("t1", "m2", "c")))
        assertEquals(listOf(StoreChange(mapOf(Kind.TASK to setOf("t1")))), r.changes)
        assertEquals(tasks + 1, r.engine.revision(Kind.TASK))
        assertEquals(tags, r.engine.revision(Kind.TAG))
    }

    @Test
    fun aNoOpRecomputeIsNotReported() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        r.changes.clear()
        r.engine.mutate(listOf(update("t1", "m1", "a")))
        assertEquals(emptyList(), r.changes)
    }

    @Test
    fun theHydrateAndTheFirstBootstrapReportEveryRowTheyCreate() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1"), task("t2")), lists = listOf(list("l1")))
        r.connect()
        assertEquals(setOf("t1", "t2"), r.changes.flatMap { it[Kind.TASK] }.toSet())
        assertEquals(setOf("l1"), r.changes.flatMap { it[Kind.LIST] }.toSet())
    }

    @Test
    fun aThrowingListenerDoesNotStopTheOthers() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        r.engine.addListener { error("boom") }
        var seen = 0
        r.engine.addListener { seen++ }
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        assertEquals(1, seen)
    }

    @Test
    fun isConfirmedFollowsTheServer() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1")))
        r.connect()
        assertTrue(r.engine.isConfirmed(Kind.TASK, "t1"))
        r.engine.mutate(listOf(mut("m1", Op.OP_CREATE, "t2", task("t2"), listOf("title", "list_id"))))
        assertFalse(r.engine.isConfirmed(Kind.TASK, "t2"))
        r.ack("m1" to 6)
        assertTrue(r.engine.isConfirmed(Kind.TASK, "t2"))
        assertFalse(r.engine.isConfirmed(Kind.TASK, "nope"))
    }

    @Test
    fun wipeDropsEveryRowAndTheOutboxInMemoryAndOnDisk() = engineTest { r ->
        r.snapshot = Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.changes.clear()
        r.engine.wipe()
        assertTrue(r.engine.tasks.isEmpty())
        assertEquals(0, r.engine.pending.value)
        assertEquals(SyncStatus.Offline, r.engine.status.value)
        assertEquals(setOf("t1"), r.changes.single()[Kind.TASK])
        val stored = r.persistence.load(WS)
        assertEquals(0, stored.rows.size + stored.outbox.size + stored.meta.size)
        val sockets = r.sockets.sockets.size
        advanceTimeBy(120_000)
        r.run()
        assertEquals(sockets, r.sockets.sockets.size) // disconnected for good
    }
}

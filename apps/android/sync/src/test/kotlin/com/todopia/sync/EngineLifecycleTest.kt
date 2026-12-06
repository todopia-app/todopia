// The engine's end of life and its network and idle hooks: wipe and close release the database, a changed default
// network restarts the link, awaitIdle waits for the outbox. No web counterpart (Android additions, spec §5.2).
package com.todopia.sync

import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import java.io.File
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import todopia.sync.v1.Op

class EngineLifecycleTest {
    private fun fileTest(block: suspend TestScope.(File, CountingDriver) -> Unit) = runTest {
        val dir = Files.createTempDirectory("tp-engine").toFile()
        try {
            block(File(dir, "todopia.db"), CountingDriver())
        } finally {
            dir.deleteRecursively()
        }
    }

    private suspend fun stored(file: File, workspace: String): Loaded =
        SqlitePersistence(BundledSQLiteDriver(), file.path, Dispatchers.IO).let { p ->
            p.load(workspace).also { p.close() }
        }

    // ---- wipe and close (M4) ----

    @Test
    fun wipeReleasesTheDatabaseAndDropsEveryWorkspacesRowsAndOutbox() = fileTest { file, driver ->
        val r = Rig(this, file.path, driver = driver)
        r.persistence.queue(PersistOp.PutOutbox("another-workspace", mut("old", Op.OP_CREATE, "t9")))
        r.snapshot = todopia.sync.v1.Snapshot(sync_id = 5, tasks = listOf(task("t1", "a")))
        r.connect()
        r.engine.mutate(listOf(update("t1", "m1", "b")))
        r.persistence.flush()
        assertEquals(1, driver.open)

        r.engine.wipe()
        r.run()

        assertEquals(0, driver.open) // the connection is closed, not leaked
        val mine = stored(file, WS)
        assertEquals(0, mine.rows.size + mine.outbox.size + mine.meta.size)
        assertEquals(0, stored(file, "another-workspace").outbox.size)
    }

    @Test
    fun closePersistsWhatIsQueuedReleasesTheDatabaseAndIsIdempotent() = fileTest { file, driver ->
        val r = Rig(this, file.path, driver = driver)
        r.connect()
        r.engine.mutate(listOf(mut("c1", Op.OP_CREATE, "t1", task("t1", "kept"), listOf("title", "list_id"))))
        val sockets = r.sockets.sockets.size

        r.engine.close()
        r.engine.close()
        r.run()

        assertEquals(0, driver.open)
        assertEquals(listOf("c1"), stored(file, WS).outbox.map { it.client_mut_id }) // flushed before closing
        r.engine.mutate(listOf(update("t1", "m2", "ignored"))) // closed: ignored
        assertEquals(1, r.engine.pending.value)
        assertEquals(SyncStatus.Offline, r.engine.status.value)
        advanceTimeBy(120_000)
        r.run()
        assertEquals(sockets, r.sockets.sockets.size) // disconnected for good
    }

    @Test
    fun closeAfterWipeDoesNotReopenTheDatabase() = fileTest { file, driver ->
        val r = Rig(this, file.path, driver = driver)
        r.connect()
        r.engine.wipe()
        r.engine.close()
        r.run()
        assertEquals(1, driver.opened)
        assertEquals(0, driver.open)
    }

    // ---- a changed default network (M7) ----

    @Test
    fun aChangedDefaultNetworkRestartsTheOpenLinkAtOnce() = engineTest { r ->
        val first = r.connect()
        val n = r.sockets.sockets.size

        r.engine.onNetworkChanged() // Wi-Fi to cellular: no onLost, the old socket is dead
        r.run()

        assertTrue(first.closed)
        assertEquals(n + 1, r.sockets.sockets.size) // reconnected without any backoff
        val second = r.handshake()
        assertEquals(SyncStatus.Synced, r.engine.status.value)
        assertFalse(second.closed)
        // Not a failure: the next change is again at once, never after a growing backoff.
        r.engine.onNetworkChanged()
        r.run()
        assertEquals(n + 2, r.sockets.sockets.size)
    }

    @Test
    fun aChangedNetworkDoesNothingWhileOfflineStoppedOrPausedInTheBackground() = engineTest { r ->
        r.engine.onNetworkChanged() // not started
        r.run()
        assertEquals(0, r.sockets.sockets.size)

        r.connect()
        r.engine.onConnectivity(false)
        r.run()
        val n = r.sockets.sockets.size
        r.engine.onNetworkChanged() // no network at all: onConnectivity(true) will connect
        r.run()
        assertEquals(n, r.sockets.sockets.size)
        r.engine.onConnectivity(true)
        r.run()
        r.handshake()
        assertEquals(n + 1, r.sockets.sockets.size)

        r.engine.setForeground(false)
        advanceTimeBy(BACKGROUND_PAUSE_MS + 1)
        r.run()
        assertEquals(SyncStatus.Offline, r.engine.status.value)
        r.engine.onNetworkChanged() // paused: the radio stays down
        r.run()
        assertEquals(n + 1, r.sockets.sockets.size)
    }

    // ---- awaitIdle ----

    @Test
    fun awaitIdleWaitsForTheServerToAcknowledgeTheOutboxAndFlushes() = fileTest { file, driver ->
        val r = Rig(this, file.path, driver = driver)
        r.connect()
        r.engine.mutate(listOf(update("nope", "m1", "x")))
        r.engine.mutate(listOf(update("nope", "m2", "y")))
        val idle = async { r.engine.awaitIdle(30.seconds) }
        r.run()
        assertFalse(idle.isCompleted)
        r.ack("m1" to 2)
        advanceTimeBy(1_000)
        r.run()
        assertFalse(idle.isCompleted) // m2 is still on its way
        r.ack("m2" to 3)
        assertTrue(idle.await())
        assertEquals(0, r.engine.pending.value)
        assertEquals(0, stored(file, WS).outbox.size) // on disk when it returns
        r.engine.close()
    }

    @Test
    fun awaitIdleHydratesFirstAndReturnsAtOnceWithNothingToDeliver() = engineTest { r ->
        assertTrue(r.engine.awaitIdle(1.seconds))
        assertTrue(r.engine.isHydrated)
    }

    @Test
    fun awaitIdleGivesUpAtTheTimeoutAndAtAHalt() = engineTest { r ->
        val s = r.connect()
        r.engine.mutate(listOf(update("nope", "m1", "x")))
        val slow = async { r.engine.awaitIdle(5.seconds) }
        advanceTimeBy(5_001)
        r.run()
        assertFalse(slow.await())
        assertEquals(1, r.engine.pending.value)

        val halted = async { r.engine.awaitIdle(60.seconds) }
        r.run()
        s.drop(code = 4401) // the session is revoked: delivery is impossible until a new start
        r.run()
        assertEquals(SyncStatus.SessionLost, r.engine.status.value)
        assertFalse(halted.await())
        assertTrue(testScheduler.currentTime < 60_000) // returned at the halt, not at the timeout
    }
}

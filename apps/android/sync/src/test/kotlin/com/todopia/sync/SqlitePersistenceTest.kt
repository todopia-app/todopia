package com.todopia.sync

import androidx.sqlite.SQLiteConnection
import androidx.sqlite.SQLiteDriver
import androidx.sqlite.SQLiteStatement
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import androidx.sqlite.execSQL
import java.io.File
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import todopia.sync.v1.Op
import todopia.sync.v1.Task

class SqlitePersistenceTest {
    private val dir: File = Files.createTempDirectory("tp-persist").toFile()
    private val file = File(dir, "todopia.db").path

    @AfterTest
    fun cleanUp() {
        dir.deleteRecursively()
    }

    private fun TestScope.open(): SqlitePersistence =
        SqlitePersistence(BundledSQLiteDriver(), file, StandardTestDispatcher(testScheduler))

    @Test
    fun rowsOutboxAndMetaRoundTrip() = runTest {
        val p = open()
        val t = task("t1", "hello").copy(start_at = ts(1234))
        val m = mut("m1", Op.OP_UPDATE, "t1", Task(title = "x"), listOf("title"))
        p.queue(PersistOp.PutEntity(Kind.TASK, t, 7))
        p.queue(PersistOp.PutEntity(Kind.LIST, list("l1", "Work"), 8))
        p.queue(PersistOp.PutOutbox(WS, m))
        p.queue(PersistOp.PutOutbox("another-workspace", mut("m2", Op.OP_CREATE, "t9")))
        p.queue(PersistOp.PutMeta(Meta.cursor(WS), "8"))
        p.close()

        val loaded = open().load(WS)
        assertEquals(mapOf(Meta.cursor(WS) to "8"), loaded.meta)
        assertEquals(setOf(t, list("l1", "Work")), loaded.rows.map { it.row }.toSet())
        assertEquals(7L, loaded.rows.single { it.kind == Kind.TASK }.rev)
        assertEquals(listOf(m), loaded.outbox) // the other workspace's entry is not this one's
    }

    @Test
    fun deletesRemoveRowsAndOutboxEntries() = runTest {
        val p = open()
        p.queue(PersistOp.PutEntity(Kind.TASK, task("t1"), 1))
        p.queue(PersistOp.PutOutbox(WS, mut("m1", Op.OP_CREATE, "t1")))
        p.flush()
        p.queue(PersistOp.DelEntity(Kind.TASK, "t1"))
        p.queue(PersistOp.DelOutbox("m1"))
        p.flush()
        val loaded = p.load(WS)
        assertEquals(emptyList(), loaded.rows)
        assertEquals(emptyList(), loaded.outbox)
        p.close()
    }

    @Test
    fun writesWithinOneFrameAreCoalescedIntoOneTransaction() = runTest {
        val p = open()
        p.load(WS) // opens the database
        repeat(50) { p.queue(PersistOp.PutEntity(Kind.TASK, task("t$it"), it.toLong())) }
        runCurrent()
        assertEquals(0, p.transactions) // nothing is written before the frame ends
        advanceTimeBy(17)
        runCurrent()
        assertEquals(1, p.transactions)
        assertEquals(50, p.load(WS).rows.size)
        p.queue(PersistOp.PutMeta("k", "v"))
        advanceTimeBy(17)
        runCurrent()
        assertEquals(2, p.transactions)
        p.close()
    }

    @Test
    fun flushWritesAtOnce() = runTest {
        val p = open()
        p.queue(PersistOp.PutEntity(Kind.TASK, task("t1"), 1))
        p.flush()
        assertEquals(1, p.transactions)
        assertEquals(1, p.load(WS).rows.size)
        p.close()
    }

    @Test
    fun replaceWorkspaceReplacesEveryRowAndTheCursorInOneTransaction() = runTest {
        val p = open()
        p.queue(PersistOp.PutEntity(Kind.TASK, task("old"), 1))
        p.queue(PersistOp.PutEntity(Kind.TAG, tag("g1"), 1))
        p.queue(PersistOp.PutOutbox(WS, mut("m1", Op.OP_CREATE, "t1")))
        p.queue(PersistOp.PutMeta(Meta.cursor(WS), "40"))
        p.flush()
        val before = p.transactions
        p.queue(PersistOp.ReplaceWorkspace(WS, listOf(task("new"), list("l1")), cursor = 12))
        p.flush()
        assertEquals(before + 1, p.transactions)
        val loaded = p.load(WS)
        assertEquals(setOf<Row>(task("new"), list("l1")), loaded.rows.map { it.row }.toSet())
        assertTrue(loaded.rows.all { it.rev == 12L })
        assertEquals("12", loaded.meta[Meta.cursor(WS)]) // a reset may move the cursor backwards
        assertEquals(1, loaded.outbox.size) // the outbox is kept
        p.close()
    }

    @Test
    fun wipeDropsEverything() = runTest {
        val p = open()
        p.queue(PersistOp.PutEntity(Kind.TASK, task("t1"), 1))
        p.queue(PersistOp.PutOutbox(WS, mut("m1", Op.OP_CREATE, "t1")))
        p.queue(PersistOp.PutOutbox("another-workspace", mut("m2", Op.OP_CREATE, "t9")))
        p.queue(PersistOp.PutMeta(Meta.CLIENT_ID, "c"))
        p.flush()
        p.queue(PersistOp.PutEntity(Kind.TASK, task("t2"), 2)) // still queued: dropped too
        p.wipe()
        p.flush()
        val loaded = p.load(WS)
        assertEquals(0, loaded.rows.size + loaded.outbox.size + loaded.meta.size)
        assertEquals(0, p.load("another-workspace").outbox.size) // every workspace's outbox, not only this one
        p.close()
    }

    @Test
    fun anUnknownSchemaVersionWipesTheDatabase() = runTest {
        val p = open()
        p.queue(PersistOp.PutEntity(Kind.TASK, task("t1"), 1))
        p.queue(PersistOp.PutMeta(Meta.cursor(WS), "5"))
        p.close()
        // A newer build wrote this file (a downgrade).
        BundledSQLiteDriver().open(file).use { it.execSQL("PRAGMA user_version = 99") }

        val loaded = open().load(WS)
        assertEquals(0, loaded.rows.size + loaded.meta.size)
        val version = BundledSQLiteDriver().open(file).use { c ->
            c.prepare("PRAGMA user_version").use {
                it.step()
                it.getLong(0)
            }
        }
        assertEquals(SqlitePersistence.SCHEMA_VERSION.toLong(), version)
    }

    @Test
    fun theDatabaseIsInWalMode() = runTest {
        open().apply {
            load(WS)
            close()
        }
        val mode = BundledSQLiteDriver().open(file).use { c ->
            c.prepare("PRAGMA journal_mode").use {
                it.step()
                it.getText(0)
            }
        }
        assertEquals("wal", mode)
    }

    // ---- failed writes (M2) ----

    /** The bundled driver whose entity inserts fail while [failing] is set (a full or busy disk). */
    private class FlakyDriver(private val real: SQLiteDriver = BundledSQLiteDriver()) : SQLiteDriver by real {
        @Volatile
        var failing = false

        override fun open(fileName: String): SQLiteConnection {
            val c = real.open(fileName)
            return object : SQLiteConnection by c {
                override fun prepare(sql: String): SQLiteStatement {
                    if (failing && sql.startsWith("INSERT OR REPLACE INTO entity")) error("disk I/O error")
                    return c.prepare(sql)
                }
            }
        }
    }

    private fun TestScope.flaky(driver: FlakyDriver, errors: MutableList<Throwable> = ArrayList()) =
        SqlitePersistence(driver, file, StandardTestDispatcher(testScheduler), onError = { errors.add(it) })

    private suspend fun metaOf(): Map<String, String> = SqlitePersistence(BundledSQLiteDriver(), file, Dispatchers.IO)
        .let { p -> p.load(WS).meta.also { p.close() } }

    @Test
    fun aFailedWriteIsRetriedWithBackoffInOrderAndNothingIsLost() = runTest {
        val driver = FlakyDriver()
        val errors = ArrayList<Throwable>()
        val p = flaky(driver, errors)
        p.load(WS)

        driver.failing = true
        p.queue(PersistOp.PutEntity(Kind.TASK, task("t1"), 1))
        p.queue(PersistOp.PutMeta(Meta.cursor(WS), "1"))
        advanceTimeBy(17)
        runCurrent()
        assertEquals(1, errors.size) // the first attempt failed
        assertEquals(0, p.transactions)
        p.queue(PersistOp.PutEntity(Kind.TASK, task("t2"), 2)) // queued during the backoff: goes after the batch
        p.queue(PersistOp.PutMeta(Meta.cursor(WS), "2"))
        advanceTimeBy(SqlitePersistence.RETRY_BASE_MS - 20) // the retry is due 250 ms after the failure, at 266
        runCurrent()
        assertEquals(1, errors.size) // still waiting
        driver.failing = false
        advanceTimeBy(20)
        runCurrent()
        assertEquals(1, p.transactions)
        val loaded = p.load(WS)
        assertEquals(setOf("t1", "t2"), loaded.rows.map { (it.row as Task).id }.toSet())
        assertEquals("2", loaded.meta[Meta.cursor(WS)])
        p.close()
    }

    @Test
    fun aBatchThatNeverWritesDropsTheCursorAndNoLaterBatchWritesOneUntilABootstrap() = runTest {
        val driver = FlakyDriver()
        val p = flaky(driver)
        p.queue(PersistOp.PutEntity(Kind.TASK, task("t0"), 1))
        p.queue(PersistOp.PutMeta(Meta.cursor(WS), "1"))
        p.queue(PersistOp.PutMeta(Meta.kinds(WS), Kind.SNAPSHOT_SHAPE))
        p.queue(PersistOp.PutMeta(Meta.CLIENT_ID, "c"))
        p.flush()
        assertEquals("1", p.load(WS).meta[Meta.cursor(WS)])

        driver.failing = true
        p.queue(PersistOp.PutEntity(Kind.TASK, task("t1"), 2))
        p.queue(PersistOp.PutMeta(Meta.cursor(WS), "2"))
        advanceTimeBy(60_000) // every retry fails
        runCurrent()
        driver.failing = false
        // Dropped: the next start must bootstrap, not trust a cursor ahead of the rows.
        var meta = p.load(WS).meta
        assertEquals(mapOf(Meta.CLIENT_ID to "c"), meta)

        // A later batch commits its rows but never its cursor ...
        p.queue(PersistOp.PutEntity(Kind.TASK, task("t3"), 3))
        p.queue(PersistOp.PutMeta(Meta.cursor(WS), "3"))
        p.queue(PersistOp.PutMeta(Meta.kinds(WS), Kind.SNAPSHOT_SHAPE))
        p.queue(PersistOp.PutMeta("other", "kept"))
        p.flush()
        meta = p.load(WS).meta
        assertEquals(mapOf(Meta.CLIENT_ID to "c", "other" to "kept"), meta)

        // ... until a bootstrap replaces every row.
        p.queue(PersistOp.ReplaceWorkspace(WS, listOf(task("t9")), cursor = 9))
        p.queue(PersistOp.PutMeta(Meta.kinds(WS), Kind.SNAPSHOT_SHAPE))
        p.queue(PersistOp.PutMeta(Meta.cursor(WS), "10"))
        p.flush()
        val loaded = p.load(WS)
        assertEquals("10", loaded.meta[Meta.cursor(WS)])
        assertEquals(Kind.SNAPSHOT_SHAPE, loaded.meta[Meta.kinds(WS)])
        assertEquals(setOf("t9"), loaded.rows.map { (it.row as Task).id }.toSet())
        p.close()
    }

    @Test
    fun aFailedWriteThatIsStillQueuedWhenTheDatabaseClosesDropsTheCursorToo() = runTest {
        val driver = FlakyDriver()
        val p = flaky(driver)
        p.queue(PersistOp.PutEntity(Kind.TASK, task("t0"), 1))
        p.queue(PersistOp.PutMeta(Meta.cursor(WS), "1"))
        p.flush()
        driver.failing = true
        p.queue(PersistOp.PutEntity(Kind.TASK, task("t1"), 2))
        p.queue(PersistOp.PutMeta(Meta.cursor(WS), "2"))
        p.close() // the flush fails and its retry will never run
        assertEquals(emptyMap(), metaOf())
    }
}

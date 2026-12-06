// The Android counterpart of web/src/lib/sync/persistence.ts: SQLite through androidx.sqlite's SQLiteDriver (the
// framework driver on a device, the bundled one in JVM tests), the schema of spec §5.3.
package com.todopia.sync

import androidx.sqlite.SQLiteConnection
import androidx.sqlite.SQLiteDriver
import androidx.sqlite.execSQL
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Mutation

/**
 * One connection, one writer: [queue] appends to a list; the first write after an idle period waits [coalesceMs]
 * (one frame) and then writes everything queued in one transaction, in order. Every database call runs on [io] under
 * one mutex. A failed write is reported to [onError] (the server is the authority; the outbox entries
 * of a failed write are still in memory and are resent). The connection opens lazily, off the caller's thread.
 *
 * A failed write never lets the stored cursor run ahead of the stored rows: the batch goes back to the front of the
 * queue and is retried with backoff (a busy or full disk is usually transient); after [MAX_ATTEMPTS] failures it is
 * dropped, the stored `cursor:` / `kinds:` meta is deleted so the next start bootstraps, and no cursor is written
 * again until a bootstrap replace restores the rows.
 */
class SqlitePersistence(
    private val driver: SQLiteDriver,
    private val fileName: String,
    private val io: CoroutineDispatcher,
    private val coalesceMs: Long = 16,
    private val onError: (Throwable) -> Unit = {}
) : Persistence {
    private val scope = CoroutineScope(SupervisorJob() + io)
    private val mutex = Mutex()
    private val lock = Any()
    private var pending = ArrayList<PersistOp>()
    private var scheduled = false
    private var conn: SQLiteConnection? = null
    private var failures = 0 // consecutive failed writes; guarded by the mutex
    private var poisoned = false // a batch was dropped: no cursor is written until a bootstrap replace; the mutex

    /** Write transactions committed so far (tests: coalescing). */
    @Volatile
    internal var transactions = 0
        private set

    override fun queue(op: PersistOp) {
        val launch: Boolean
        synchronized(lock) {
            pending.add(op)
            launch = !scheduled
            scheduled = true
        }
        if (launch) {
            scope.launch {
                delay(coalesceMs)
                writePending()
            }
        }
    }

    override suspend fun flush() = writePending()

    private suspend fun writePending() = withContext(io) {
        mutex.withLock {
            val batch =
                synchronized(lock) {
                    val b = pending
                    pending = ArrayList()
                    scheduled = false
                    b
                }
            if (batch.isEmpty()) return@withLock
            try {
                write(connection(), batch)
                failures = 0
            } catch (e: Exception) {
                onError(e)
                writeFailed(batch)
            }
        }
    }

    /** Under the mutex: re-queue [batch] ahead of what came after it and retry with backoff, or give up. */
    private fun writeFailed(batch: List<PersistOp>) {
        if (++failures >= MAX_ATTEMPTS) {
            failures = 0
            giveUp()
            return
        }
        val launch: Boolean
        synchronized(lock) {
            val next = ArrayList<PersistOp>(batch.size + pending.size)
            next.addAll(batch)
            next.addAll(pending)
            pending = next
            launch = !scheduled
            scheduled = true
        }
        if (launch) {
            val wait = RETRY_BASE_MS shl (failures - 1)
            scope.launch {
                delay(wait)
                writePending()
            }
        }
    }

    /**
     * The batch cannot be written: drop it and make the next start bootstrap instead of trusting a cursor that is ahead
     * of the rows (the server is the authority). Later batches write no cursor until a bootstrap replace.
     */
    private fun giveUp() {
        poisoned = true
        try {
            val c = connection()
            c.execSQL("BEGIN IMMEDIATE")
            try {
                c.execSQL("DELETE FROM meta WHERE key LIKE 'cursor:%' OR key LIKE 'kinds:%'")
                c.execSQL("COMMIT")
            } catch (e: Exception) {
                c.execSQL("ROLLBACK")
                throw e
            }
        } catch (e: Exception) {
            onError(e) // the connection itself is broken: nothing more can be done from here
        }
    }

    override suspend fun load(workspaceId: String): Loaded = withContext(io) {
        mutex.withLock {
            val c = connection()
            val meta = HashMap<String, String>()
            c.prepare("SELECT key, value FROM meta").use { st ->
                while (st.step()) meta[st.getText(0)] = String(st.getBlob(1), Charsets.UTF_8)
            }
            val rows = ArrayList<StoredRow>()
            c.prepare("SELECT kind, data, rev FROM entity").use { st ->
                while (st.step()) {
                    val entity = EntityKind.fromValue(st.getLong(0).toInt()) ?: continue
                    val kind = Kind.of(entity) ?: continue
                    rows.add(StoredRow(kind, Rows.decode(kind, st.getBlob(1)), st.getLong(2)))
                }
            }
            val outbox = ArrayList<Mutation>()
            c.prepare("SELECT data FROM outbox WHERE workspace_id = ?").use { st ->
                st.bindText(1, workspaceId)
                while (st.step()) outbox.add(Mutation.ADAPTER.decode(st.getBlob(0)))
            }
            Loaded(meta, rows, outbox)
        }
    }

    override suspend fun wipe() = withContext(io) {
        mutex.withLock {
            synchronized(lock) { pending = ArrayList() }
            failures = 0
            poisoned = false
            val c = connection()
            c.execSQL("BEGIN IMMEDIATE")
            try {
                c.execSQL("DELETE FROM entity")
                c.execSQL("DELETE FROM outbox")
                c.execSQL("DELETE FROM meta")
                c.execSQL("COMMIT")
            } catch (e: Exception) {
                c.execSQL("ROLLBACK")
                throw e
            }
        }
    }

    override suspend fun close() {
        flush()
        withContext(io) {
            mutex.withLock {
                // The last write failed and its retry will never run: give up as a retry loop would.
                if (synchronized(lock) { pending.isNotEmpty() }) {
                    giveUp()
                    synchronized(lock) { pending = ArrayList() }
                }
                conn?.close()
                conn = null
            }
        }
        scope.cancel()
    }

    // ---- the database (on io, under the mutex) ----

    private fun connection(): SQLiteConnection = conn ?: open().also { conn = it }

    private fun open(): SQLiteConnection {
        val c = driver.open(fileName)
        c.prepare("PRAGMA journal_mode=WAL").use { it.step() }
        c.execSQL("PRAGMA synchronous=NORMAL")
        val version = c.prepare("PRAGMA user_version").use { if (it.step()) it.getLong(0) else 0L }
        if (version != SCHEMA_VERSION.toLong()) {
            // 0: a new file. Anything else is a version this build does not know (a downgrade): wipe, and the engine
            // bootstraps again (the server is the authority).
            c.execSQL("BEGIN IMMEDIATE")
            for (t in listOf("entity", "outbox", "meta", "archive")) c.execSQL("DROP TABLE IF EXISTS $t")
            c.execSQL(
                "CREATE TABLE entity (kind INTEGER NOT NULL, id TEXT NOT NULL, data BLOB NOT NULL, " +
                    "rev INTEGER NOT NULL, PRIMARY KEY (kind, id)) WITHOUT ROWID"
            )
            c.execSQL(
                "CREATE TABLE outbox (client_mut_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, " +
                    "data BLOB NOT NULL) WITHOUT ROWID"
            )
            c.execSQL("CREATE TABLE meta (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID")
            c.execSQL("PRAGMA user_version = $SCHEMA_VERSION")
            c.execSQL("COMMIT")
        }
        return c
    }

    private fun write(c: SQLiteConnection, batch: List<PersistOp>) {
        var skipCursors = poisoned
        c.execSQL("BEGIN IMMEDIATE")
        try {
            val putEntity = c.prepare("INSERT OR REPLACE INTO entity (kind, id, data, rev) VALUES (?, ?, ?, ?)")
            val delEntity = c.prepare("DELETE FROM entity WHERE kind = ? AND id = ?")
            val putOutbox = c.prepare(
                "INSERT OR REPLACE INTO outbox (client_mut_id, workspace_id, data) VALUES (?, ?, ?)"
            )
            val delOutbox = c.prepare("DELETE FROM outbox WHERE client_mut_id = ?")
            val putMeta = c.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)")
            try {
                for (op in batch) {
                    when (op) {
                        is PersistOp.PutEntity -> putEntity(putEntity, op.kind, op.row, op.rev)

                        is PersistOp.DelEntity -> {
                            delEntity.bindLong(1, op.kind.entity.value.toLong())
                            delEntity.bindText(2, op.id)
                            delEntity.step()
                            delEntity.reset()
                        }

                        is PersistOp.PutOutbox -> {
                            putOutbox.bindText(1, op.mutation.client_mut_id)
                            putOutbox.bindText(2, op.workspaceId)
                            putOutbox.bindBlob(3, Mutation.ADAPTER.encode(op.mutation))
                            putOutbox.step()
                            putOutbox.reset()
                        }

                        is PersistOp.DelOutbox -> {
                            delOutbox.bindText(1, op.clientMutId)
                            delOutbox.step()
                            delOutbox.reset()
                        }

                        is PersistOp.PutMeta ->
                            if (!(skipCursors && Meta.isCursorKey(op.key))) putMeta(putMeta, op.key, op.value)

                        is PersistOp.ReplaceWorkspace -> {
                            skipCursors = false // every row and the cursor are replaced: consistent again
                            c.execSQL("DELETE FROM entity")
                            for (row in op.rows) putEntity(putEntity, Rows.kindOf(row), row, op.cursor)
                            putMeta(putMeta, Meta.cursor(op.workspaceId), op.cursor.toString())
                        }
                    }
                }
            } finally {
                putEntity.close()
                delEntity.close()
                putOutbox.close()
                delOutbox.close()
                putMeta.close()
            }
            c.execSQL("COMMIT")
            transactions++
            poisoned = skipCursors
        } catch (e: Exception) {
            if (c.inTransaction()) c.execSQL("ROLLBACK")
            throw e
        }
    }

    private fun putEntity(st: androidx.sqlite.SQLiteStatement, kind: Kind, row: Row, rev: Long) {
        st.bindLong(1, kind.entity.value.toLong())
        st.bindText(2, Rows.id(row))
        st.bindBlob(3, Rows.encode(kind, row))
        st.bindLong(4, rev)
        st.step()
        st.reset()
    }

    private fun putMeta(st: androidx.sqlite.SQLiteStatement, key: String, value: String) {
        st.bindText(1, key)
        st.bindBlob(2, value.toByteArray(Charsets.UTF_8))
        st.step()
        st.reset()
    }

    companion object {
        /** `PRAGMA user_version` of this schema; a stored version that differs wipes the database. */
        const val SCHEMA_VERSION = 1

        /** Consecutive failed writes of a batch before it is dropped. */
        internal const val MAX_ATTEMPTS = 5

        /** The first retry's delay; each next one doubles it. */
        internal const val RETRY_BASE_MS = 250L
    }
}

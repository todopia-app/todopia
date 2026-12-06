// The seam of web/src/lib/sync/persistence.ts, reduced to what one native engine needs (no tombstones, rev guards or
// archive: those protect against other tabs, spec §5.1).
package com.todopia.sync

import todopia.sync.v1.Mutation

/**
 * Durable local state: confirmed rows (Protobuf bytes with their rev), the outbox and a few meta values (spec §5.3).
 * [queue] never blocks: writes are coalesced and written by one background writer, in queue order.
 */
interface Persistence {
    /** Everything for hydrate, decoded off the caller's thread: every stored row, the workspace's outbox, the meta. */
    suspend fun load(workspaceId: String): Loaded

    /** Queue a write. Any thread; returns at once. */
    fun queue(op: PersistOp)

    /** Write everything queued so far; returns once it is on disk. */
    suspend fun flush()

    /** Drop every row of every table (sign-out); writes still queued are dropped too. */
    suspend fun wipe()

    /** Flush, then release the database (the connection is closed; the instance is not used after it). */
    suspend fun close()
}

sealed interface PersistOp {
    data class PutEntity(val kind: Kind, val row: Row, val rev: Long) : PersistOp

    data class DelEntity(val kind: Kind, val id: String) : PersistOp

    data class PutOutbox(val workspaceId: String, val mutation: Mutation) : PersistOp

    data class DelOutbox(val clientMutId: String) : PersistOp

    data class PutMeta(val key: String, val value: String) : PersistOp

    /**
     * A bootstrap replace (the web's `replaceWorkspace`): every entity row is replaced by [rows] and meta
     * `cursor:<ws>` set to [cursor], in the transaction of its write. The database holds one signed-in account's
     * workspace (sign-out wipes it), so "every entity row" is the workspace's.
     */
    data class ReplaceWorkspace(val workspaceId: String, val rows: List<Row>, val cursor: Long) : PersistOp
}

/** What [Persistence.load] returns. */
class Loaded(val meta: Map<String, String>, val rows: List<StoredRow>, val outbox: List<Mutation>)

class StoredRow(val kind: Kind, val row: Row, val rev: Long)

/** Meta keys (the web's). */
internal object Meta {
    const val CLIENT_ID = "client_id"

    fun cursor(workspaceId: String) = "cursor:$workspaceId"

    fun kinds(workspaceId: String) = "kinds:$workspaceId"

    /** The keys that say how far the stored rows are up to date. */
    fun isCursorKey(key: String) = key.startsWith("cursor:") || key.startsWith("kinds:")
}

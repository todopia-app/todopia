// Port of web/src/lib/sync/outbox.ts.
package com.todopia.sync

import todopia.sync.v1.Mutation
import todopia.sync.v1.Op

/** A batch op (ADR 0016): a RESTORE or PURGE that names a trash batch acts on every row of that batch. */
internal fun Mutation.isBatchOp(): Boolean = (op == Op.OP_RESTORE || op == Op.OP_PURGE) && trash_batch_id.isNotEmpty()

/**
 * Pending mutations in send order. `seq` fixes the order within this instance and is never persisted: a restored
 * outbox is ordered by `client_mut_id` (UUIDv7: unique and time-ordered). Indexed by entity id and trash batch id,
 * so overlay lookups stay O(1). Not thread-safe (the engine's main thread owns it).
 */
internal class Outbox {
    private class Entry(val seq: Long, val mutation: Mutation)

    private val entries = LinkedHashMap<String, Entry>()
    private val byEntity = HashMap<String, MutableList<Entry>>()
    private val byBatch = HashMap<String, MutableList<Entry>>()
    private var next = 1L

    val size: Int get() = entries.size

    fun enqueue(mutation: Mutation): Long {
        val e = Entry(next++, mutation)
        entries[mutation.client_mut_id] = e
        byEntity.getOrPut(mutation.id) { ArrayList(2) }.add(e)
        if (mutation.isBatchOp()) byBatch.getOrPut(mutation.trash_batch_id) { ArrayList(1) }.add(e)
        return e.seq
    }

    fun has(clientMutId: String): Boolean = entries.containsKey(clientMutId)

    fun get(clientMutId: String): Mutation? = entries[clientMutId]?.mutation

    /** The server accepted the mutation: drop it. Returns whether it was pending (duplicate acks are safe). */
    fun ack(clientMutId: String): Boolean = reject(clientMutId) != null

    /** Drop the mutation and return it (null if it is not pending). */
    fun reject(clientMutId: String): Mutation? {
        val e = entries.remove(clientMutId) ?: return null
        drop(byEntity, e.mutation.id, e)
        if (e.mutation.isBatchOp()) drop(byBatch, e.mutation.trash_batch_id, e)
        return e.mutation
    }

    private fun drop(map: HashMap<String, MutableList<Entry>>, key: String, e: Entry) {
        val l = map[key] ?: return
        l.remove(e)
        if (l.isEmpty()) map.remove(key)
    }

    fun pendingFor(id: String): List<Mutation> = byEntity[id]?.map { it.mutation } ?: emptyList()

    /** Pending mutations of entity [id] plus the batch ops of [batch], in send order, each once. */
    fun pendingForWithBatch(id: String, batch: String): List<Mutation> {
        val a = byEntity[id]
        val b = if (batch.isNotEmpty()) byBatch[batch] else null
        if (b == null) return a?.map { it.mutation } ?: emptyList()
        if (a == null) return b.map { it.mutation }
        val merged = ArrayList(a)
        for (e in b) if (e !in a) merged.add(e)
        merged.sortBy { it.seq }
        return merged.map { it.mutation }
    }

    fun all(): List<Mutation> = entries.values.map { it.mutation }

    /** Replace the contents with persisted mutations, ordered by `client_mut_id` (code units). */
    fun restore(mutations: List<Mutation>) {
        next = 1
        entries.clear()
        byEntity.clear()
        byBatch.clear()
        for (m in mutations.sortedBy { it.client_mut_id }) enqueue(m)
    }
}

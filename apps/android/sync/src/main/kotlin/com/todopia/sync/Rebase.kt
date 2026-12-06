// Port of web/src/lib/sync/rebase.ts `rebase`.
package com.todopia.sync

import com.todopia.core.Ids
import java.time.Instant
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op

object Rebase {
    /**
     * Pure: the visible state of one entity = the confirmed row with the pending mutations applied in order (null:
     * no row). Wire messages are immutable, so inputs are never changed. Deterministic: a pending DELETE stamps
     * `deleted_at` with the time in its UUIDv7 `client_mut_id` (when `mutate` ran), so recomputes are stable;
     * [fallback] is used only for an id that is not a UUIDv7.
     */
    fun rebase(confirmed: Row?, pending: List<Mutation>, fallback: Instant = Instant.EPOCH): Row? {
        // Fast path: start at the last op that replaces or clears the row (a PURGE, or a CREATE with a patch).
        var start = 0
        var cur: Row? = confirmed
        for (i in pending.indices.reversed()) {
            val m = pending[i]
            if (m.op == Op.OP_PURGE) {
                start = i + 1
                cur = null
                break
            }
            if (m.op == Op.OP_CREATE && Rows.patchOf(m) != null) {
                start = i
                break
            }
        }
        for (i in start until pending.size) {
            val m = pending[i]
            when (m.op) {
                Op.OP_CREATE -> Rows.patchOf(m)?.let { cur = it }

                Op.OP_UPDATE -> {
                    // The server rejects an UPDATE of a trashed row (DELETED) and of a link (INVALID); mirror that.
                    val c = cur
                    val p = Rows.patchOf(m)
                    val mask = m.mask
                    if (c != null && p != null && mask != null && !Rows.kindOf(c).immutable && !Rows.trashed(c)) {
                        cur = Masks.apply(c, p, mask.paths)
                    }
                }

                Op.OP_DELETE -> {
                    val c = cur
                    if (c != null && Rows.kindOf(c).trashable && !Rows.trashed(c)) {
                        cur = Rows.trash(c, deleteTime(m, fallback), m.trash_batch_id)
                    }
                }

                Op.OP_RESTORE -> {
                    val c = cur
                    if (c != null && Rows.kindOf(c).trashable && Rows.trashed(c) &&
                        Rows.batchOf(c) == m.trash_batch_id
                    ) {
                        cur = Rows.restore(c)
                    }
                }

                Op.OP_PURGE -> cur = null

                Op.OP_UNSPECIFIED -> Unit
            }
        }
        return cur
    }

    private fun deleteTime(m: Mutation, fallback: Instant): Instant =
        Ids.millisOfOrNull(m.client_mut_id)?.let { Instant.ofEpochMilli(it) } ?: fallback
}

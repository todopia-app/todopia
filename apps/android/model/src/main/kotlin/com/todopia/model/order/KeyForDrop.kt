// Port of web/src/lib/model/order.ts (ADR 0006)
package com.todopia.model.order

import com.todopia.core.SortKeys
import todopia.sync.v1.Task

/** A replacement of a key that would grow beyond this many characters is a rebalance (ADR 0006). */
const val MAX_KEY_LENGTH = 24

data class Keyed(val id: String, val sortKey: String)

sealed interface DropKeys {
    val sortKey: String

    data class Key(override val sortKey: String) : DropKeys

    /** [sortKey] is the moved item's; [changed] excludes it and every row whose key stays as it is. */
    data class Rebalance(override val sortKey: String, val changed: List<Keyed>) : DropKeys
}

/**
 * The key for dropping [movedId] at [index] among [siblings]: the live set in order, which may contain [movedId];
 * [index] counts the set without it. An index past the end appends; a negative index clamps to 0. A plain key between
 * the neighbours when one exists and is short enough, otherwise a rebalance of the whole set (ADR 0006): neighbours
 * that are equal or out of order (two devices appended concurrently) or a key past [MAX_KEY_LENGTH].
 */
fun keyForDrop(siblings: List<Keyed>, movedId: String, index: Int): DropKeys {
    val others = siblings.filter { it.id != movedId }
    val at = index.coerceIn(0, others.size)
    val a = others.getOrNull(at - 1)?.sortKey
    val b = others.getOrNull(at)?.sortKey
    if (a == null || b == null || a < b) {
        val key = SortKeys.between(a, b)
        if (key.length <= MAX_KEY_LENGTH) return DropKeys.Key(key)
    }
    val order = others.subList(0, at) + Keyed(movedId, "") + others.subList(at, others.size)
    val keys = SortKeys.even(order.size)
    val changed = ArrayList<Keyed>()
    order.forEachIndexed { i, row ->
        if (row.id != movedId &&
            row.sortKey != keys[i]
        ) {
            changed.add(Keyed(row.id, keys[i]))
        }
    }
    return DropKeys.Rebalance(keys[at], changed)
}

/** The live children of one task, order kept: the sibling set of a subtask drop (a rebalance never writes a trashed row). */
fun liveChildren(children: List<Task>): List<Task> = children.filter { it.deleted_at == null }

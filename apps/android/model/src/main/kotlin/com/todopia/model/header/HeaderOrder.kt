// Port of web/src/lib/model/header-order.ts `headerDropKeys` and `setHeaderKey` (ADR 0021): the order among the calendar
// header bars that start on one day is a fractional `Task.header_sort_key`; a reorder happens inside one start group and
// writes keys. The start group itself (the bars of a day, in `headerOrder`) is the calendar model's: this file takes it
// as [HeaderBar]s.
package com.todopia.model.header

import com.todopia.core.SortKeys
import com.todopia.model.mutation.updateTask
import com.todopia.model.order.DropKeys
import com.todopia.model.order.Keyed
import com.todopia.model.order.keyForDrop
import todopia.sync.v1.Mutation
import todopia.sync.v1.Task

/** One bar of a start group: the task that holds it and its key (null = never ordered by the user). */
data class HeaderBar(val task: String, val key: String?)

/**
 * The header keys a drop writes (task id to key): [moved] (a task id, in the group or not yet: a copy to be created)
 * stands directly below the bar of task [after] (null: the top; an [after] not in the group: the bottom). The group's
 * unkeyed bars ABOVE the drop get keys after the last keyed one, in their order, so the group reads exactly as dropped
 * (the materialisation of ADR 0021); unkeyed bars below it stay unkeyed (they already sort after every keyed bar), so a
 * series bar there keeps its other days as they were. Keyed bars keep theirs unless `keyForDrop` rebalances the group
 * (ADR 0006). Null when the bar is already there.
 */
fun headerDropKeys(group: List<HeaderBar>, moved: String, after: String?): Map<String, String>? {
    var last: String? = null
    val unkeyed = HashMap<String, String>()
    val keyed = group.map { bar ->
        val key = bar.key ?: SortKeys.between(last, null).also { unkeyed[bar.task] = it }
        last = key
        Keyed(bar.task, key)
    }
    val others = keyed.filter { it.id != moved }
    val found = if (after == null) -1 else others.indexOfFirst { it.id == after }
    val index = if (after == null) {
        0
    } else if (found < 0) {
        others.size
    } else {
        found + 1
    }
    // Among the others, the moved bar stands at its own index in the group: there already.
    if (keyed.indexOfFirst { it.id == moved } == index) return null
    val drop = keyForDrop(keyed, moved, index)
    val out = LinkedHashMap<String, String>()
    for (k in others.take(index)) unkeyed[k.id]?.let { out[k.id] = it }
    if (drop is DropKeys.Rebalance) for (c in drop.changed) out[c.id] = c.sortKey
    out[moved] = drop.sortKey
    return out
}

/** One UPDATE of a task's header key. */
fun setHeaderKey(t: Task, key: String): Mutation =
    updateTask(t) { set("header_sort_key") { copy(header_sort_key = key) } }

/** A schedule UPDATE that also writes the moved task's header key (one mutation per task in a step). */
fun Mutation.withHeaderKey(key: String): Mutation {
    val row = checkNotNull(task) { "not a task mutation" }
    val mask = checkNotNull(mask) { "an UPDATE without a mask" }
    return copy(task = row.copy(header_sort_key = key), mask = mask.copy(mask.paths + "header_sort_key"))
}

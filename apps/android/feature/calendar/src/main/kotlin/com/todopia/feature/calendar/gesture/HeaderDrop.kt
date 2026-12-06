// The place of a drop among the header bars of a start group (ADR 0021): the `after` of web/src/lib/model/
// calendar-gesture.ts `placed` (the gap between the group's other bars nearest the pointer, in the lanes of the column
// under it) and the keys of web/src/lib/commands/defs/task.ts `headerMoveStep` (`headerDropKeys` with the moved task, or
// the copy sentinel for an occurrence that a move detaches). The web's make-room shifts of the other bars while
// dragging are not drawn here.
package com.todopia.feature.calendar.gesture

import com.todopia.model.header.HeaderBar
import com.todopia.model.header.headerDropKeys

/** The copy a detached occurrence becomes (task ids are UUIDs, never empty): the web's `NEW_COPY`. */
internal const val NEW_COPY = ""

/** A start group's bar as the column under the pointer shows it: its task, header key and lane. */
internal class GroupRow(val task: String, val key: String?, val lane: Int)

/**
 * The task the drop stands directly below (null: the top), among the start group's [rows] other than [moved],
 * for a pointer at [laneY] (lanes from the header's top, fractional): the bars whose lane's middle is above it.
 */
internal fun afterAt(rows: List<GroupRow>, moved: String, laneY: Float): String? {
    var after: String? = null
    var afterLane = Int.MIN_VALUE
    for (r in rows) {
        if (r.task == moved) continue
        if (r.lane + 0.5f < laneY && r.lane > afterLane) {
            after = r.task
            afterLane = r.lane
        }
    }
    return after
}

/** The keys a header drop writes: the moved task's (or its copy's) [key] and the [others] (materialised or rebalanced). */
internal class HeaderKeys(val key: String, val others: Map<String, String>)

/**
 * The keys of a drop of [task] below [after] in the start [group] (its bars in `headerOrder`); [copy] when the drop
 * detaches an occurrence to a copy. Null when the bar already stands there (nothing to write).
 */
internal fun headerKeys(group: List<HeaderBar>, task: String, after: String?, copy: Boolean): HeaderKeys? {
    val moved = if (copy) NEW_COPY else task
    val writes = headerDropKeys(group, moved, after) ?: return null
    val key = writes[moved] ?: return null
    return HeaderKeys(key, writes.filterKeys { it != moved })
}

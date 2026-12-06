// Port of web/src/lib/model/sidebar-view.ts
package com.todopia.model.sidebar

import kotlin.math.floor

// The sidebar's view state that persists on this device (M2b spec §5.6, M2c §5.2): the grouping, the collapsed set
// (list ids, task ids, the priority groups `p0`-`p3`, the tag groups `t:<tagId>` and `t:none`), whether tasks on the
// calendar are hidden, and the panel's width and whether it is hidden. Pure normalisation of what was stored (a JSON
// object read into a map of String, Number, Boolean, List ... values by the owner, which writes [toMap] back):
// garbage in, defaults out, field by field. It is UI state, not user data: never a mutation, never synced.

const val SIDEBAR_DEFAULT_WIDTH = 320
const val SIDEBAR_MIN_WIDTH = 240
const val SIDEBAR_MAX_WIDTH = 560

/** The calendar keeps at least this much width beside a widened panel (the drag handle's limit). */
const val CALENDAR_MIN_WIDTH = 360

/**
 * At most this many collapsed keys are stored; the oldest are dropped. Task and tag ids are never checked against the
 * data (it may not be loaded yet), so this bound is what keeps the set small.
 */
const val MAX_COLLAPSED = 500

data class SidebarView(
    val groupBy: GroupBy = GroupBy.LIST,
    /** Oldest first (the order the keys were collapsed in). */
    val collapsed: List<String> = emptyList(),
    /** Hide the tasks that have a schedule (they are on the calendar); true unless the user chose otherwise. */
    val hideScheduled: Boolean = true,
    /** The panel's width, [SIDEBAR_MIN_WIDTH]..[SIDEBAR_MAX_WIDTH]. */
    val width: Int = SIDEBAR_DEFAULT_WIDTH,
    /** The whole panel is hidden (wide screens only: a narrow screen always shows its Lists pane). */
    val hidden: Boolean = false
) {
    /** The persisted form, [parseSidebarView]'s input (collapsed capped at [MAX_COLLAPSED], the newest kept). */
    fun toMap(): Map<String, Any> = mapOf(
        "groupBy" to groupBy.stored,
        "collapsed" to capped(collapsed),
        "hideScheduled" to hideScheduled,
        "width" to width,
        "hidden" to hidden
    )

    /** The options the rows are built with, over the synced preferences and the session's transient state. */
    fun options(
        hideCompleted: Boolean,
        hideNotes: Boolean,
        hideCompletedSubtasks: Boolean,
        mode: SidebarMode = SidebarMode.LISTS,
        doneOpen: Set<String> = emptySet(),
        lingering: Set<String> = emptySet(),
        draft: Draft? = null
    ) = SidebarOptions(
        groupBy = groupBy,
        mode = mode,
        collapsed = collapsed.toSet(),
        doneOpen = doneOpen,
        lingering = lingering,
        hideScheduled = hideScheduled,
        hideCompleted = hideCompleted,
        hideNotes = hideNotes,
        hideCompletedSubtasks = hideCompletedSubtasks,
        draft = draft
    )
}

/** A width as a whole number within [SIDEBAR_MIN_WIDTH]..[SIDEBAR_MAX_WIDTH]; not a finite number: the default. */
fun clampSidebarWidth(px: Double): Int {
    if (!px.isFinite()) return SIDEBAR_DEFAULT_WIDTH
    return floor(px + 0.5).coerceIn(SIDEBAR_MIN_WIDTH.toDouble(), SIDEBAR_MAX_WIDTH.toDouble()).toInt()
}

/** The newest [MAX_COLLAPSED] keys. */
private fun capped(keys: List<String>): List<String> =
    if (keys.size > MAX_COLLAPSED) keys.subList(keys.size - MAX_COLLAPSED, keys.size).toList() else keys

/** The view [raw] stores, field by field; unknown ids are kept, strings only, without duplicates. */
fun parseSidebarView(raw: Map<*, *>?): SidebarView {
    var view = SidebarView()
    if (raw == null) return view
    GroupBy.entries.firstOrNull { it.stored == raw["groupBy"] }?.let { view = view.copy(groupBy = it) }
    (raw["hideScheduled"] as? Boolean)?.let { view = view.copy(hideScheduled = it) }
    (raw["collapsed"] as? Collection<*>)?.let { keys ->
        view = view.copy(collapsed = capped(keys.filterIsInstance<String>().distinct()))
    }
    (raw["width"] as? Number)?.let { view = view.copy(width = clampSidebarWidth(it.toDouble())) }
    if (raw["hidden"] == true) view = view.copy(hidden = true)
    return view
}

private val GROUP_KEYS = setOf("p0", "p1", "p2", "p3")

/**
 * Drops ids that are not in [liveIds]; keeps the priority groups and the tag group keys (`t:...`). List and task ids
 * look alike, so a caller that wants collapsed tasks kept passes live list AND task ids.
 */
fun pruneCollapsed(collapsed: List<String>, liveIds: Set<String>): List<String> =
    collapsed.filter { it in GROUP_KEYS || it.startsWith("t:") || it in liveIds }

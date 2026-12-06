// Port of web/src/lib/model/drop.ts `resolveDrop` for the rows of one drag on the phone: a task in List mode (reorder,
// nest, move between lists) or Priority mode (a priority group), and a list (reorder, nest); a task dragged off the
// calendar (`offCalendar`, the calendar-to-sidebar spec: its place from the store, `samePlace`). Tag mode has no drop
// here (no retag callback; spec §8.3 asks for List drags). Copies and groups are not ported.
package com.todopia.feature.tasks

import com.todopia.model.sidebar.AddTarget
import com.todopia.model.sidebar.AddTaskRow
import com.todopia.model.sidebar.DoneToggleRow
import com.todopia.model.sidebar.GroupBy
import com.todopia.model.sidebar.GroupRow
import com.todopia.model.sidebar.ListDraftRow
import com.todopia.model.sidebar.ListRow as ListRowData
import com.todopia.model.sidebar.NewListRow
import com.todopia.model.sidebar.Row
import com.todopia.model.sidebar.TaskDraftRow
import com.todopia.model.sidebar.TaskRow as TaskRowData

/** An index past the end of a sibling set: "append" (the commands' `keyForDrop` clamps it). */
internal const val END_INDEX = Int.MAX_VALUE

/** What a drop does: one command each. */
internal sealed interface DropTarget {
    /** `task.move`: [parentTaskId] null = the list's top level; [index] counts the new parent's open rows without the moved one. */
    data class TaskMove(val listId: String, val parentTaskId: String?, val index: Int) : DropTarget

    data class TaskPriority(val priority: Int) : DropTarget

    /** `list.move`: [index] counts the new parent's lists without the Inbox and the moved list. */
    data class ListMove(val parentId: String?, val index: Int) : DropTarget

    data object None : DropTarget
}

/** What the drag shows for a target. */
internal sealed interface DropIndicator {
    /** A line above row [beforeRow] (the row count = after the last), indented for [depth]. */
    data class Line(val beforeRow: Int, val depth: Int) : DropIndicator

    /** The row is highlighted: the item goes inside it. */
    data class Inside(val row: Int) : DropIndicator

    /** No target, and the reason is a rule (nesting too deep, a cycle): "not allowed". */
    data object Blocked : DropIndicator

    data object None : DropIndicator
}

internal class DropResult(val target: DropTarget, val indicator: DropIndicator) {
    companion object {
        val NONE = DropResult(DropTarget.None, DropIndicator.None)
        val BLOCKED = DropResult(DropTarget.None, DropIndicator.Blocked)
    }
}

/**
 * Where a task is (web `TaskPlace`): its list, its parent (null at the list's top level), its priority as Priority mode
 * groups it, whether the screen hides it ([hidden]: no row, no list's `topCount` counts it) and whether it is a note.
 */
internal data class TaskPlace(
    val listId: String,
    val parentTaskId: String?,
    val priority: Int,
    val hidden: Boolean,
    val note: Boolean
)

/** The tree rules a target is checked against (the model's `canNest` and `canMoveList` over the store). */
internal interface DropRules {
    fun canMoveList(id: String, parentId: String?): Boolean

    fun canNest(id: String, parentTaskId: String?, listId: String): Boolean

    /** An outside drag's task: its place from the store when it is live and open, else null (web `DropRules.source`). */
    fun source(id: String): TaskPlace? = null

    /**
     * Closed subtasks have rows under their parent (the synced "hide completed subtasks" off, owner 2026-11-24): they
     * count as siblings and are targets before or after them (never inside), as `task.move` places among the rows
     * shown, and a closed subtask drags among them (web `DropRules.doneSubtasks`).
     */
    fun doneSubtasks(): Boolean = false
}

/** What is dragged: a task row (its [key] names the row in the flat modes) or a list. */
internal sealed interface DragItem {
    /**
     * [offCalendar]: dragged off the calendar (it may have no row; [key] is then empty): the drop also removes its date,
     * and its own row or place is a target (web `samePlace`).
     */
    data class Task(val id: String, val key: String, val offCalendar: Boolean = false) : DragItem

    data class ListItem(val id: String) : DragItem
}

private const val INSIDE_FROM = 0.25f
private const val INSIDE_UNTIL = 0.75f
private const val HALF = 0.5f

/** Where [item] lands when dropped on row [i] of [rows], [frac] (0..1) of the way down that row. */
internal fun resolveDrop(
    rows: List<Row>,
    item: DragItem,
    i: Int,
    frac: Float,
    groupBy: GroupBy,
    rules: DropRules
): DropResult {
    if (i !in rows.indices) return DropResult.NONE
    return when (item) {
        is DragItem.Task -> when (groupBy) {
            GroupBy.LIST -> dropTaskInLists(rows, item, i, frac, rules)
            GroupBy.PRIORITY -> dropTaskOnPriority(rows, item, i, rules)
            GroupBy.TAG -> DropResult.NONE
        }

        is DragItem.ListItem -> if (groupBy ==
            GroupBy.LIST
        ) {
            dropList(rows, item.id, i, frac, rules)
        } else {
            DropResult.NONE
        }
    }
}

// List mode's task rows: a list's open section is contiguous (its list row above, a non-task row below), top-level
// rows have the list's depth and a subtask is one deeper than its parent, so the parent of a row is the nearest task
// row above with a smaller depth, inside that section.

/**
 * Sibling rows before task row [i] (same parent, same list) that `task.move`'s index counts, without the moved task
 * [except]: the open ones, and closed subtasks when [done] (their rows are shown, [DropRules.doneSubtasks]).
 */
private fun openSiblingsBefore(rows: List<Row>, i: Int, except: String, done: Boolean = false): Int {
    val depth = (rows[i] as TaskRowData).depth
    val withDone = done && parentTaskOf(rows, i) != null
    var n = 0
    for (j in i - 1 downTo 0) {
        val r = rows[j]
        if (r !is TaskRowData || r.depth < depth) break
        if (r.depth == depth && (!r.done || withDone) && r.id != except) n++
    }
    return n
}

/** The parent task id of task row [i], null at the list's top level. */
private fun parentTaskOf(rows: List<Row>, i: Int): String? {
    val depth = (rows[i] as TaskRowData).depth
    for (j in i - 1 downTo 0) {
        val r = rows[j]
        if (r !is TaskRowData) return null
        if (r.depth < depth) return r.id
    }
    return null
}

/** Child rows of task row [i] that `task.move`'s index counts (open, and closed when [done]), without [except]. */
private fun openChildRows(rows: List<Row>, i: Int, except: String, done: Boolean = false): Int {
    val depth = (rows[i] as TaskRowData).depth
    var n = 0
    for (j in i + 1 until rows.size) {
        val r = rows[j]
        if (r !is TaskRowData || r.depth <= depth) break
        if (r.depth == depth + 1 && (!r.done || done) && r.id != except) n++
    }
    return n
}

/** The row after task row [i]'s visible subtree (a collapsed task is a leaf): "after it" is drawn there. */
private fun subtreeEnd(rows: List<Row>, i: Int): Int {
    val depth = (rows[i] as TaskRowData).depth
    var j = i + 1
    while (true) {
        val r = rows.getOrNull(j)
        if (r !is TaskRowData || r.depth <= depth) return j
        j++
    }
}

private fun isAddRow(r: Row) = r is AddTaskRow || r is TaskDraftRow

/** The row of the dragged task: by its key, else by its id; -1 when it has none. */
private fun sourceRow(rows: List<Row>, item: DragItem.Task): Int {
    val si = rows.indexOfFirst { it is TaskRowData && it.key == item.key && it.id == item.id }
    return if (si >= 0) si else rows.indexOfFirst { it is TaskRowData && it.id == item.id }
}

private fun dropTaskInLists(rows: List<Row>, item: DragItem.Task, i: Int, frac: Float, rules: DropRules): DropResult {
    val id = item.id
    val own = item.offCalendar
    val done = rules.doneSubtasks()
    val si = sourceRow(rows, item)
    val src = rows.getOrNull(si) as? TaskRowData
    // A done or lingering task is not draggable, except a closed subtask while closed subtasks have rows: it reorders
    // among its siblings like an open one.
    if (src?.done == true && !(done && parentTaskOf(rows, si) != null)) return DropResult.NONE
    // An outside drag: the task's place comes from the store, with or without a row.
    val outside = if (own) rules.source(id) ?: return DropResult.NONE else null
    if (outside == null && src == null) return DropResult.NONE
    val r = rows[i]

    // Whether the moved task is one of list [listId]'s open top-level tasks (counted in its `topCount`: a task hidden as
    // scheduled is not).
    fun topLevelIn(listId: String) = if (outside != null) {
        !outside.hidden && outside.listId == listId && outside.parentTaskId == null
    } else {
        src!!.parent == listId && parentTaskOf(rows, si) == null
    }

    val listId: String
    val parentTaskId: String?
    val index: Int
    val indicator: DropIndicator
    when {
        r is ListRowData -> {
            // The end of the list's open top-level tasks, notes included (also when collapsed: topCount is its own count).
            listId = r.id
            parentTaskId = null
            index = r.topCount - if (topLevelIn(listId)) 1 else 0
            indicator = DropIndicator.Inside(i)
        }

        isAddRow(r) -> {
            // After the list's last open top-level task: the end.
            val group = (r as? AddTaskRow)?.group ?: (r as TaskDraftRow).group
            if (group !is AddTarget.ByList) return DropResult.NONE
            val list = rows.firstOrNull { it is ListRowData && it.id == group.listId } as? ListRowData
                ?: return DropResult.NONE
            listId = group.listId
            parentTaskId = null
            index = list.topCount - if (topLevelIn(listId)) 1 else 0
            val depth = (r as? AddTaskRow)?.depth ?: (r as TaskDraftRow).depth
            indicator = DropIndicator.Line(i, depth)
        }

        r is TaskRowData && (!r.done || (done && parentTaskOf(rows, i) != null)) -> {
            if (r.id == id && !own) return DropResult.NONE // its own row, inside itself included
            listId = r.parent
            if (r.id == id) {
                // Its own row as its own place (`samePlace`): where it is, the row highlighted.
                parentTaskId = parentTaskOf(rows, i)
                index = openSiblingsBefore(rows, i, id, done)
                indicator = DropIndicator.Inside(i)
            } else if (frac >= INSIDE_FROM && frac < INSIDE_UNTIL && !r.done) {
                // Inside: the end of its open children.
                parentTaskId = r.id
                index = if (r.collapsed) END_INDEX else openChildRows(rows, i, id, done)
                indicator = DropIndicator.Inside(i)
            } else {
                val after = if (r.done) frac >= HALF else frac >= INSIDE_UNTIL // a closed subtask takes no children
                parentTaskId = parentTaskOf(rows, i)
                index = openSiblingsBefore(rows, i, id, done) + if (after) 1 else 0
                indicator = DropIndicator.Line(if (after) subtreeEnd(rows, i) else i, r.depth)
            }
        }

        else -> return DropResult.NONE // done-toggle, done / lingering task, draft, new-list
    }
    if (!own && src != null && src.parent == listId && parentTaskOf(rows, si) == parentTaskId &&
        index == openSiblingsBefore(rows, si, id, done)
    ) {
        return DropResult.NONE // where it already is
    }
    if (!rules.canNest(id, parentTaskId, listId)) return DropResult.BLOCKED
    return DropResult(DropTarget.TaskMove(listId, parentTaskId, index), indicator)
}

/** Row index of the group header above row [i] (the flat modes), -1 when none. */
private fun headerOf(rows: List<Row>, i: Int): Int {
    var h = i
    while (h >= 0 && rows[h] !is GroupRow) h--
    return h
}

private fun dropTaskOnPriority(rows: List<Row>, item: DragItem.Task, i: Int, rules: DropRules): DropResult {
    if (rows.firstOrNull() !is GroupRow) return DropResult.NONE
    val si = sourceRow(rows, item)
    val src = rows.getOrNull(si) as? TaskRowData
    if (src?.done == true) return DropResult.NONE
    val outside = if (item.offCalendar) rules.source(item.id) ?: return DropResult.NONE else null
    if (outside == null && src == null) return DropResult.NONE
    val r = rows[i]
    if (r !is GroupRow && r !is TaskRowData && !isAddRow(r)) return DropResult.NONE
    val header = headerOf(rows, i)
    val group = (rows.getOrNull(header) as? GroupRow)?.group as? com.todopia.model.sidebar.Group.ByPriority
        ?: return DropResult.NONE
    // A note has no priority but "No priority": another priority group refuses it.
    if (group.priority != 0 && (outside?.note ?: src!!.note)) return DropResult.BLOCKED
    // Off the calendar every group is a target, its own included (`samePlace`: the drop removes the date).
    if (outside != null) return DropResult(DropTarget.TaskPriority(group.priority), DropIndicator.Inside(header))
    val from = (rows.getOrNull(headerOf(rows, si)) as? GroupRow)?.group
    if (from == group) return DropResult.NONE // its own group
    return DropResult(DropTarget.TaskPriority(group.priority), DropIndicator.Inside(header))
}

// Lists.

/** Row index of the list row whose section row [i] belongs to (a list, its task rows, its done-toggle, its add row). */
private fun listRowOf(rows: List<Row>, i: Int): Int {
    val r = rows[i]
    if (r is ListRowData) return i
    val id = when (r) {
        is TaskRowData -> r.parent
        is DoneToggleRow -> r.listId
        is AddTaskRow -> (r.group as? AddTarget.ByList)?.listId
        is TaskDraftRow -> (r.group as? AddTarget.ByList)?.listId
        else -> null
    } ?: return -1
    for (j in i - 1 downTo 0) {
        val c = rows[j]
        if (c is ListRowData && c.id == id) return j
    }
    return -1
}

/** Row index of the parent of list row [ai] (the nearest list row above with a smaller depth), -1 at top level. */
private fun parentRowOf(rows: List<Row>, ai: Int, depth: Int): Int {
    if (depth <= 1) return -1
    for (j in ai - 1 downTo 0) {
        val r = rows[j]
        if (r is ListRowData && r.depth < depth) return j
    }
    return -1
}

/** Sibling lists (not the Inbox, not [exceptId]) before row [ai] under the same parent. */
private fun siblingsBefore(rows: List<Row>, ai: Int, depth: Int, exceptId: String): Int {
    var n = 0
    for (j in ai - 1 downTo 0) {
        val r = rows[j]
        if (r !is ListRowData) continue
        if (r.depth < depth) break
        if (r.depth == depth && !r.inbox && r.id != exceptId) n++
    }
    return n
}

/** The row after list row [ai]'s whole section: "after the list" lands there, so the line is drawn there. */
private fun sectionEnd(rows: List<Row>, ai: Int, depth: Int): Int {
    for (j in ai + 1 until rows.size) {
        val r = rows[j]
        if (r is ListRowData && r.depth <= depth) return j
        if (r is ListDraftRow && r.depth <= depth) return j
        if (r === NewListRow) return j
    }
    return rows.size
}

/** Visible child lists of list row [pi], without [exceptId]. */
private fun visibleChildren(rows: List<Row>, pi: Int, exceptId: String): Int {
    val depth = (rows[pi] as ListRowData).depth
    var n = 0
    for (j in pi + 1 until rows.size) {
        val r = rows[j]
        if (r !is ListRowData) continue
        if (r.depth <= depth) break
        if (r.depth == depth + 1 && r.id != exceptId) n++
    }
    return n
}

private fun dropList(rows: List<Row>, id: String, i: Int, frac: Float, rules: DropRules): DropResult {
    val si = rows.indexOfFirst { it is ListRowData && it.id == id }
    val src = rows.getOrNull(si) as? ListRowData
    if (src == null || src.inbox) return DropResult.NONE
    val ai = listRowOf(rows, i)
    if (ai < 0) return DropResult.NONE
    val anchor = rows[ai] as ListRowData
    val onRow = rows[i]
    val place = when {
        onRow !is ListRowData || (frac >= INSIDE_FROM && frac < INSIDE_UNTIL) -> Place.INSIDE
        frac < INSIDE_FROM -> Place.BEFORE
        else -> Place.AFTER
    }
    val parentId: String?
    val index: Int
    val indicator: DropIndicator
    if (place == Place.INSIDE) {
        if (anchor.id == id) return DropResult.NONE
        parentId = anchor.id
        index = if (anchor.collapsed) END_INDEX else visibleChildren(rows, ai, id)
        indicator = DropIndicator.Inside(ai)
    } else {
        if (anchor.id == id) return DropResult.NONE // before or after itself
        if (anchor.inbox && place == Place.BEFORE) return DropResult.NONE // the Inbox stays first
        val pi = parentRowOf(rows, ai, anchor.depth)
        parentId = if (pi < 0) null else (rows[pi] as ListRowData).id
        index = siblingsBefore(rows, ai, anchor.depth, id) + if (place == Place.AFTER && !anchor.inbox) 1 else 0
        indicator = DropIndicator.Line(
            if (place == Place.AFTER) sectionEnd(rows, ai, anchor.depth) else ai,
            anchor.depth
        )
    }
    val spi = parentRowOf(rows, si, src.depth)
    val srcParent = if (spi < 0) null else (rows[spi] as ListRowData).id
    if (parentId == srcParent && index == siblingsBefore(rows, si, src.depth, id)) return DropResult.NONE
    if (!rules.canMoveList(id, parentId)) return DropResult.BLOCKED
    return DropResult(DropTarget.ListMove(parentId, index), indicator)
}

private enum class Place { BEFORE, AFTER, INSIDE }

/** The rows a drag lifts out of view: the dragged row and its visible subtree. Used to fade them while it is lifted. */
internal fun liftedRange(rows: List<Row>, item: DragItem): IntRange? {
    val start = rows.indexOfFirst {
        when (item) {
            is DragItem.ListItem -> it is ListRowData && it.id == item.id
            is DragItem.Task -> it is TaskRowData && it.key == item.key
        }
    }
    if (start < 0) return null
    val row = rows[start]
    if (row is TaskRowData) return start until subtreeEnd(rows, start)
    val depth = (row as ListRowData).depth
    var end = start + 1
    while (end < rows.size) {
        val r = rows[end]
        if (r === NewListRow || r is GroupRow) break
        if ((r is ListRowData && r.depth <= depth) || (r is ListDraftRow && r.depth <= depth)) break
        end++
    }
    return start until end
}

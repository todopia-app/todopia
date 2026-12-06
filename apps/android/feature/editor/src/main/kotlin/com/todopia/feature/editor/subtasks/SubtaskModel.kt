// Port of web/src/lib/model/subtask-list.ts (openChildren, doneChildren) and web/src/lib/model/subtask-drop.ts
// (resolveSubtaskDrop): the task editor's subtask list. Closed means done or won't do.
package com.todopia.feature.editor.subtasks

import com.todopia.model.store.PlannerReader
import com.todopia.model.task.isClosed
import com.todopia.model.task.isOpen
import com.todopia.model.task.isWontDo
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/**
 * The live children of a task that are open, in order: with a row (to do, or a note), or, under a backlog parent, not
 * closed (its backlog subtasks, the tolerated to-do ones and its notes).
 */
internal fun openChildren(r: PlannerReader, id: String): List<Task> {
    val backlogParent = r.tasks[id]?.status == TaskStatus.TASK_STATUS_BACKLOG
    return r.childrenOf(id).filter { it.deleted_at == null && (if (backlogParent) !it.isClosed else it.isOpen) }
}

/** The live closed children of a task (done and won't do), in order. */
internal fun doneChildren(r: PlannerReader, id: String): List<Task> =
    r.childrenOf(id).filter { it.deleted_at == null && it.isClosed }

/** "1/3": the heading's progress counts tasks only (a note is never done, a won't-do subtask is in neither number). */
internal class SubtaskProgress(val done: Int, val total: Int)

internal fun subtaskProgress(open: List<Task>, closed: List<Task>): SubtaskProgress {
    val done = closed.count { !it.isWontDo }
    return SubtaskProgress(done, done + open.count { it.status != TaskStatus.TASK_STATUS_NOTE })
}

/** Where a dragged subtask would land: the open siblings' [index] without it, and the row boundary [slot] a line shows at. */
internal class SubtaskDrop(val index: Int, val slot: Int)

/**
 * Where a subtask dragged in the list lands: among its parent's open children only (open rows first, then closed).
 * The slot is the row boundary nearest the pointer (over the closed rows: the end of the open ones); `index` counts the
 * open children without the moved one; its own place is null. [y] is the distance from the list's top to the dragged
 * row's centre, [rowHeight] one row's height; [openIds] the open rows in order.
 */
internal fun resolveSubtaskDrop(openIds: List<String>, id: String, y: Float, rowHeight: Float): SubtaskDrop? {
    val from = openIds.indexOf(id)
    if (from < 0 || !(y >= 0f) || rowHeight <= 0f) return null
    val slot = Math.round(y / rowHeight).coerceAtMost(openIds.size)
    val index = slot - if (from < slot) 1 else 0
    return if (index == from) null else SubtaskDrop(index, slot)
}

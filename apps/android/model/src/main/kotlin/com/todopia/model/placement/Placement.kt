// Port of placeTask (web/src/lib/commands/defs/task.ts), siblingsOf (model/task.ts), indentTarget and outdentTarget
// (defs/task.ts): where a task goes in the tree and the mutations of putting it there.
package com.todopia.model.placement

import com.todopia.model.backlog.toBacklog
import com.todopia.model.order.DropKeys
import com.todopia.model.order.Keyed
import com.todopia.model.order.keyForDrop
import com.todopia.model.order.liveChildren
import com.todopia.model.store.PlannerReader
import com.todopia.model.subtasks.reopenUnderTask
import com.todopia.model.subtasks.subtreeListMoves
import com.todopia.model.task.canNest
import com.todopia.model.task.isBacklog
import com.todopia.model.task.isClosed
import com.todopia.model.task.isOpen
import com.todopia.model.task.liveTopLevel
import com.todopia.model.task.moveTask
import todopia.sync.v1.Mutation
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/** The live siblings in order: the children of [parentId], or the list's top-level tasks (null). */
fun siblingsOf(r: PlannerReader, listId: String, parentId: String?): List<Task> =
    if (parentId == null) liveTopLevel(r.tasksIn(listId)) else liveChildren(r.childrenOf(parentId))

/**
 * The step that puts [t] under [parentId] (null = top level) of [listId] at position [at] of [siblings] without it
 * (ADR 0006: a rebalance rewrites the changed live siblings in the same step). A done parent chain above the new
 * parent is reopened (an open child of a done parent is a state the UI avoids), and a task that changes list takes its
 * live subtree along locally: the server cascades it, the optimistic view only applies what is sent. [r] is what it
 * reads: the store, or a set step's projection.
 */
fun placeTask(
    r: PlannerReader,
    t: Task,
    listId: String,
    parentId: String?,
    siblings: List<Task>,
    at: Int
): List<Mutation> {
    val drop = keyForDrop(siblings.map { Keyed(it.id, it.sort_key) }, t.id, at)
    val out = arrayListOf(moveTask(t, listId, parentId, drop.sortKey))
    if (drop is DropKeys.Rebalance) {
        val byId = siblings.associateBy { it.id }
        for (c in drop.changed) {
            val s = byId[c.id] ?: continue
            out.add(moveTask(s, s.list_id, s.parent_task_id.ifEmpty { null }, c.sortKey))
        }
    }
    // Only an unfinished task reopens the chain above it: a closed task under a closed parent is consistent, and so is
    // a note (it reopens nothing; `reopenUnderTask`). Under a parent that is (or reopens as) backlog, it goes into the
    // backlog with its subtree.
    if (!t.isClosed) {
        val up = reopenUnderTask(r, t, parentId)
        out.addAll(up.mutations)
        if (up.status == TaskStatus.TASK_STATUS_BACKLOG && t.status != TaskStatus.TASK_STATUS_BACKLOG) {
            out.addAll(toBacklog(r, t))
        }
    }
    if (t.list_id != listId) out.addAll(subtreeListMoves(r, t.id, listId))
    return out
}

private fun liveTask(r: PlannerReader, id: String): Task? = r.tasks[id]?.takeIf { it.deleted_at == null }

/** The previous open sibling [into] that [t] may become a subtask of. */
class IndentTarget(val t: Task, val into: Task)

/**
 * The previous sibling of a task that it may become a subtask of, if the tree rules allow it; null for a trashed or
 * backlog task (the order commands assume open = to-do). [visible] picks the siblings the user sees: in the sidebar
 * (the task selected there) one that it shows, skipping scheduled siblings it hides; elsewhere (the editor's subtask
 * list shows every subtask) any open one.
 */
fun indentTarget(r: PlannerReader, id: String, visible: (Task) -> Boolean = { it.isOpen }): IndentTarget? {
    val t = liveTask(r, id)
    if (t == null || t.isBacklog) return null
    val siblings = siblingsOf(r, t.list_id, t.parent_task_id.ifEmpty { null })
    val i = siblings.indexOfFirst { it.id == id }
    val into = siblings.take(maxOf(i, 0)).asReversed().firstOrNull(visible)
    return if (into != null && canNest(r, id, into.id, into.list_id)) IndentTarget(t, into) else null
}

/** Make subtask: at the end of the new parent's children (done and open alike). Null when there is no target. */
fun indentMutations(r: PlannerReader, id: String, visible: (Task) -> Boolean = { it.isOpen }): List<Mutation>? {
    val target = indentTarget(r, id, visible) ?: return null
    val siblings = siblingsOf(r, target.into.list_id, target.into.id)
    return placeTask(r, target.t, target.into.list_id, target.into.id, siblings, siblings.size)
}

/** Where a subtask goes when it moves out: right after its [parent] among the parent's [siblings] under [grand]. */
class OutdentTarget(val t: Task, val parent: Task, val grand: String?, val siblings: List<Task>)

fun outdentTarget(r: PlannerReader, id: String): OutdentTarget? {
    val t = liveTask(r, id)
    val parent = t?.parent_task_id?.takeIf { it.isNotEmpty() }?.let { liveTask(r, it) }
    if (t == null || parent == null || t.isBacklog) return null
    val grand = parent.parent_task_id.ifEmpty { null }
    val siblings = siblingsOf(r, parent.list_id, grand)
    return if (siblings.any { it.id == parent.id } && canNest(r, id, grand, parent.list_id)) {
        OutdentTarget(t, parent, grand, siblings)
    } else {
        null
    }
}

/** Move out: one step after its parent. Null when there is no target. */
fun outdentMutations(r: PlannerReader, id: String): List<Mutation>? {
    val target = outdentTarget(r, id) ?: return null
    val at = target.siblings.indexOfFirst { it.id == target.parent.id } + 1
    return placeTask(r, target.t, target.parent.list_id, target.grand, target.siblings, at)
}

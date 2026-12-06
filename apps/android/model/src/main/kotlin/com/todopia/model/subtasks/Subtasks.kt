// Port of web/src/lib/model/subtasks.ts (subtask completion rules, M2c §2, §5.1), pure over the reader. They only
// compute the mutations; the commands put them in one undo step. The reader includes trashed rows, so every walk skips
// them (and never writes one). "Open" is a task with a row (to do or a note) wherever rows are shown or ordered; the
// sweeps here (`closeTree`, the reopen guards) use "not closed" (done or won't do), so a closed subtask keeps its own
// closed status. A note subtask follows its parent and keeps being a note: no sweep writes its status. Under a backlog
// parent the backlog's rule applies (`backlog`): its open children are the not-closed ones, and a task reopened there
// reopens as backlog.
package com.todopia.model.subtasks

import com.todopia.model.backlog.intoBacklog
import com.todopia.model.backlog.isScheduled
import com.todopia.model.backlog.openStatusUnder
import com.todopia.model.store.PlannerReader
import com.todopia.model.task.closeTask
import com.todopia.model.task.isClosed
import com.todopia.model.task.isNote
import com.todopia.model.task.setDone
import com.todopia.model.task.setTaskList
import todopia.sync.v1.Mutation
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

private val Task.live: Boolean get() = deleted_at == null

/**
 * The task's mutation to the closed [status] plus one for every open (to-do, backlog) live descendant, parents before
 * children. A trashed task's subtree is skipped; a closed task's is not (an open child of a closed parent can arrive
 * from another device). A closed descendant keeps its own status (completing a parent leaves a won't-do subtask won't
 * do); a note descendant is skipped (it stays a note); the open subtasks of either close.
 */
fun closeTree(r: PlannerReader, t: Task, status: TaskStatus): List<Mutation> {
    val out = arrayListOf(closeTask(t, status))
    val seen = hashSetOf(t.id)
    fun walk(id: String) {
        for (c in r.childrenOf(id)) {
            if (!c.live || !seen.add(c.id)) continue
            if (c.status == TaskStatus.TASK_STATUS_TODO || c.status == TaskStatus.TASK_STATUS_BACKLOG) {
                out.add(closeTask(c, status))
            }
            walk(c.id)
        }
    }
    walk(t.id)
    return out
}

/** The UPDATE that reopens a task as [status]: to-do (status only), or backlog (`intoBacklog`, the date cleared). */
private fun reopen(t: Task, status: TaskStatus): Mutation =
    if (status == TaskStatus.TASK_STATUS_TODO) setDone(t, false) else intoBacklog(t)

private class Up(val out: List<Mutation>, val parent: Task?)

/**
 * The reopen of the parent chain: one UPDATE for the parent and every ancestor above it that is closed (done or
 * won't do), nearest first, and the parent as it is once they apply (its status). Each reopened task takes
 * `openStatusUnder` its own parent as it will be, so a closed chain under a backlog ancestor reopens as backlog
 * throughout, under anything else as to-do; [backlog] reopens the run of undated closed ancestors right above the task
 * as backlog (a reopen in the backlog panel); from the first open or dated ancestor up the usual rule applies, so a
 * date is kept. The walk goes past open ancestors.
 */
private fun reopenUp(r: PlannerReader, parentId: String?, backlog: Boolean = false): Up {
    val chain = ArrayList<Task>() // nearest first
    val seen = HashSet<String>()
    var cur = parentId?.let { r.tasks[it] }
    while (cur != null && seen.add(cur.id)) {
        chain.add(cur)
        cur = if (cur.parent_task_id.isEmpty()) null else r.tasks[cur.parent_task_id]
    }
    // `backlog` forces only the undated closed run right above the task (chain[0 until forced]); from the first open or
    // dated ancestor up the usual rule (a dated one keeps its day).
    val reopens = { t: Task -> t.live && t.isClosed }
    val stop = chain.indexOfFirst { !reopens(it) || it.isScheduled }
    val forced = if (!backlog) {
        0
    } else if (stop < 0) {
        chain.size
    } else {
        stop
    }
    // From the top down, so each task knows its parent as it will be after the reopen.
    val out = ArrayList<Mutation>()
    var above: Task? = null
    for (i in chain.indices.reversed()) {
        val c = chain[i]
        if (reopens(c)) {
            val status = if (i < forced) TaskStatus.TASK_STATUS_BACKLOG else openStatusUnder(above)
            out.add(reopen(c, status))
            above = Task(status = status)
        } else {
            above = c
        }
    }
    out.reverse()
    return Up(out, above)
}

/** The mutations of [reopenUnder] and the status the child takes. */
class ReopenUnder(val mutations: List<Mutation>, val status: TaskStatus)

/**
 * The reopen mutations for a parent and every ancestor above it that is closed (none for an open chain or no parent),
 * nearest first, plus the status an open child of [parentId] takes once they apply (`openStatusUnder` the parent as it
 * will be; to-do without a parent): a new or moved child under a closed parent whose grandparent is backlog is backlog
 * too.
 */
fun reopenUnder(r: PlannerReader, parentId: String?): ReopenUnder {
    val up = reopenUp(r, parentId)
    return ReopenUnder(up.out, openStatusUnder(up.parent))
}

/**
 * [reopenUnder] for the task that lands under [parentId]: a note reopens nothing (a note under a closed parent is a
 * valid state) and takes the status answer of the parent as it is; any other task reopens the closed chain above it.
 */
fun reopenUnderTask(r: PlannerReader, t: Task, parentId: String?): ReopenUnder =
    if (t.isNote) ReopenUnder(emptyList(), openStatusUnder(parentId?.let { r.tasks[it] })) else reopenUnder(r, parentId)

/**
 * The task's reopen mutation (backlog under a backlog parent, `openStatusUnder`) plus one for every closed ancestor,
 * nearest first. [backlog] (unchecking in the backlog panel keeps the task there; the caller passes it for an undated
 * task only) reopens the run of undated closed ancestors right above it as backlog, and the task as backlog unless
 * its parent, as it will be, is an open to-do task (then to-do); from the first open or dated ancestor up the usual rule.
 */
fun reopenChain(r: PlannerReader, t: Task, backlog: Boolean = false): List<Mutation> {
    val up = reopenUp(r, t.parent_task_id.ifEmpty { null }, backlog)
    val status = if (backlog && up.parent?.status != TaskStatus.TASK_STATUS_TODO) {
        TaskStatus.TASK_STATUS_BACKLOG
    } else {
        openStatusUnder(up.parent)
    }
    return listOf(reopen(t, status)) + up.out
}

/**
 * One `list_id` UPDATE per live descendant of the task whose list is not [listId], parents first. The server cascades a
 * parent's list move to its live subtasks; the optimistic view only applies the parent's own mutation, so the commands
 * that move a task to another list append these in the same step to keep the local view right (also offline).
 */
fun subtreeListMoves(r: PlannerReader, id: String, listId: String): List<Mutation> {
    val out = ArrayList<Mutation>()
    val seen = hashSetOf(id)
    fun walk(parent: String) {
        for (c in r.childrenOf(parent)) {
            if (!c.live || !seen.add(c.id)) continue
            if (c.list_id != listId) out.add(setTaskList(c, listId))
            walk(c.id)
        }
    }
    walk(id)
    return out
}

/**
 * The ids with every task that has an ancestor among [covers] (default: the ids themselves) left out (a selected task's
 * subtree is acted on as a whole), input order kept, each id once. An id the store does not know stays (nothing says it
 * hangs under another).
 */
fun topmost(r: PlannerReader, ids: List<String>, covers: Set<String> = ids.toSet()): List<String> {
    val out = ArrayList<String>()
    for (id in LinkedHashSet(ids)) {
        val seen = hashSetOf(id)
        var covered = false
        var p = r.tasks[id]?.parent_task_id.orEmpty()
        while (p.isNotEmpty() && p !in seen) {
            if (p in covers) {
                covered = true
                break
            }
            seen.add(p)
            p = r.tasks[p]?.parent_task_id.orEmpty()
        }
        if (!covered) out.add(id)
    }
    return out
}

// Port of web/src/lib/model/backlog.ts: the backlog's membership rule (an open subtask of a backlog task is in the
// backlog). A client rule (the server does not enforce it): these builders keep it when a task goes in or out with its
// subtree; `createTask` and the reopen builders (`subtasks`) keep it for a task created or reopened under a backlog
// parent. Only mutations: the commands put them in one undo step. The reader includes trashed rows, so every walk skips
// them and what hangs under them.
package com.todopia.model.backlog

import com.todopia.model.mutation.updateTask
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.noRepeat
import com.todopia.model.schedule.schedule
import com.todopia.model.store.PlannerReader
import com.todopia.model.task.isClosed
import todopia.sync.v1.Mutation
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/** A task with a date: going into the backlog clears it (a backlog task has none, `planner.Normalize`). */
val Task.isScheduled: Boolean
    get() = schedule_kind == ScheduleKind.SCHEDULE_KIND_ALL_DAY || schedule_kind == ScheduleKind.SCHEDULE_KIND_TIMED

/**
 * The UPDATE that makes [t] backlog whatever its status: `status` alone, or with the six schedule fields cleared for a
 * scheduled task (the server's `Normalize` turns a dated backlog task to-do, so the optimistic view would disagree),
 * the repeat cleared with them for a repeating one and the reminders for one that has any - written explicitly, so undo
 * restores them. The one builder of a backlog entry: [toBacklog], the reopens of `subtasks` and `trash`'s restore use it.
 */
fun intoBacklog(t: Task): Mutation = updateTask(t) {
    set("status") { copy(status = TaskStatus.TASK_STATUS_BACKLOG) }
    if (t.rrule.isNotEmpty() || t.isScheduled) schedule(Schedule.None)
    if (t.rrule.isNotEmpty()) noRepeat()
    if (t.reminders.isNotEmpty()) set("reminders") { copy(reminders = emptyList()) }
}

/** The task's live descendants, parents before children; a `seen` set against a transient cycle. */
internal fun eachDescendant(r: PlannerReader, t: Task, visit: (Task) -> Unit) {
    val seen = hashSetOf(t.id)
    fun walk(id: String) {
        for (c in r.childrenOf(id)) {
            if (c.deleted_at != null || !seen.add(c.id)) continue
            visit(c)
            walk(c.id)
        }
    }
    walk(t.id)
}

/**
 * The UPDATEs that put [t] and its live to-do descendants into the backlog, parents first. Empty for a closed (done or
 * won't do) or trashed task; a task already in the backlog gives only its descendants; a closed descendant keeps its
 * status. A note is skipped (it stays a note and travels with the subtree, a child row of its backlog parent); its own
 * to-do subtasks go in.
 */
fun toBacklog(r: PlannerReader, t: Task): List<Mutation> {
    if (t.deleted_at != null || t.isClosed) return emptyList()
    val out = ArrayList<Mutation>()
    val put = { c: Task -> if (c.status == TaskStatus.TASK_STATUS_TODO) out.add(intoBacklog(c)) }
    put(t)
    eachDescendant(r, t) { put(it) }
    return out
}

/**
 * The UPDATEs (`status` alone) that turn [t] (when backlog) and its live backlog descendants to-do, parents first; [t]
 * itself is left out with `includeSelf = false` (a date already changes its status, `setSchedule`). Empty for a trashed task.
 */
fun fromBacklog(r: PlannerReader, t: Task, includeSelf: Boolean = true): List<Mutation> {
    if (t.deleted_at != null) return emptyList()
    val out = ArrayList<Mutation>()
    val take = { c: Task ->
        if (c.status == TaskStatus.TASK_STATUS_BACKLOG) {
            out.add(updateTask(c) { set("status") { copy(status = TaskStatus.TASK_STATUS_TODO) } })
        }
    }
    if (includeSelf) take(t)
    eachDescendant(r, t) { take(it) }
    return out
}

/** The status an open task gets under [parent] (backlog under a backlog parent, else to-do). */
fun openStatusUnder(parent: Task?): TaskStatus = if (parent?.status ==
    TaskStatus.TASK_STATUS_BACKLOG
) {
    TaskStatus.TASK_STATUS_BACKLOG
} else {
    TaskStatus.TASK_STATUS_TODO
}

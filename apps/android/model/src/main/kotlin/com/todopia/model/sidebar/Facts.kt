// Port of web/src/lib/model/sidebar.ts (TaskFact, listFacts, backlogFacts, scheduledIds, hiddenInSidebar, shownOpen,
// underNote, withoutNotes, hiddenIds)
package com.todopia.model.sidebar

import com.todopia.model.store.PlannerReader
import com.todopia.model.task.isNote
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/**
 * What the rows need of one task: its place in the tree and its status. A fact's [status] is to do, done, won't do or
 * note (done and won't do are the closed facts, alike everywhere but the row's `wontDo`). [task] is the task, for the
 * fields only one mode reads (priority, completion time).
 */
class TaskFact(val id: String, val parent: String?, val status: TaskStatus, val task: Task) {
    val closed: Boolean get() = status == TaskStatus.TASK_STATUS_DONE || status == TaskStatus.TASK_STATUS_WONT_DO
    val isNote: Boolean get() = status == TaskStatus.TASK_STATUS_NOTE
}

private fun closedStatus(s: TaskStatus) = s == TaskStatus.TASK_STATUS_DONE || s == TaskStatus.TASK_STATUS_WONT_DO

/**
 * The list's facts in the order the store keeps the tasks (sort key, then id). Reads the list's index only (never
 * `childrenOf`): the tree is built from these.
 *
 * [SidebarMode.LISTS]: its live to-do, note and closed tasks, subtasks included (a backlog task is no fact, so its
 * whole subtree stays out of the tree).
 *
 * [SidebarMode.BACKLOG]: a task is in view when it is backlog, or to-do or a note with its parent in view; each
 * in-view task is an open (TODO) fact, a note a NOTE one, a root when its parent is not in view (a subtask moved
 * alone; never a note, which is in view only under its parent). Closed tasks are facts too, so a task closed in this
 * session can linger in place: under their parent when it is in view or closed itself, else a root. A parent is
 * looked up in this list only; a memo of "in view" with a cycle guard keeps it one pass over the list's index.
 */
fun listFacts(r: PlannerReader, listId: String, mode: SidebarMode = SidebarMode.LISTS): List<TaskFact> {
    if (mode == SidebarMode.BACKLOG) return backlogFacts(r.tasksIn(listId))
    val facts = ArrayList<TaskFact>()
    for (t in r.tasksIn(listId)) {
        if (t.deleted_at != null) continue
        val s = t.status
        if (s != TaskStatus.TASK_STATUS_TODO && s != TaskStatus.TASK_STATUS_NOTE && !closedStatus(s)) continue
        facts += TaskFact(t.id, t.parent_task_id.ifEmpty { null }, s, t)
    }
    return facts
}

private fun backlogFacts(all: List<Task>): List<TaskFact> {
    val tasks = ArrayList<Task>()
    var nested = false
    var hasBacklog = false
    var hasDone = false
    for (t in all) {
        if (t.deleted_at != null) continue
        if (t.status == TaskStatus.TASK_STATUS_BACKLOG) {
            hasBacklog = true
        } else if (closedStatus(t.status)) {
            hasDone = true
        }
        tasks += t
        if (t.parent_task_id.isNotEmpty()) nested = true
    }
    if (!hasBacklog && !hasDone) return emptyList()
    val n = tasks.size
    // The index of a task's live parent in this list, -1 when it has none here.
    val parentAt = IntArray(n) { -1 }
    // "In view", memoized: 0 unknown, 1 in, 2 out (also while being decided: a cycle in the parent links ends there).
    val view = ByteArray(n)
    if (nested) {
        val at = HashMap<String, Int>(n * 2)
        for (k in 0 until n) at[tasks[k].id] = k
        for (k in 0 until n) {
            val p = tasks[k].parent_task_id
            if (p.isNotEmpty()) parentAt[k] = at[p] ?: -1
        }
    }

    fun isIn(k: Int): Boolean {
        if (!hasBacklog) return false
        if (!nested) return tasks[k].status == TaskStatus.TASK_STATUS_BACKLOG
        if (view[k].toInt() == 0) {
            view[k] = 2
            val s = tasks[k].status
            val p = parentAt[k]
            if (s == TaskStatus.TASK_STATUS_BACKLOG ||
                ((s == TaskStatus.TASK_STATUS_TODO || s == TaskStatus.TASK_STATUS_NOTE) && p >= 0 && isIn(p))
            ) {
                view[k] = 1
            }
        }
        return view[k].toInt() == 1
    }

    val facts = ArrayList<TaskFact>()
    for (k in 0 until n) {
        val p = parentAt[k]
        val t = tasks[k]
        val s = t.status
        if (closedStatus(s)) {
            val up = if (p >= 0) tasks[p].status else null
            val upClosed = up != null && closedStatus(up)
            val under = p >= 0 && (upClosed || isIn(p))
            facts += TaskFact(t.id, if (under) tasks[p].id else null, s, t)
        } else if (isIn(k)) {
            val open = if (t.isNote) TaskStatus.TASK_STATUS_NOTE else TaskStatus.TASK_STATUS_TODO
            facts += TaskFact(t.id, if (p >= 0 && isIn(p)) tasks[p].id else null, open, t)
        }
    }
    return facts
}

/** On the calendar: an all-day or a timed schedule. */
internal fun isScheduled(t: Task): Boolean =
    t.schedule_kind == ScheduleKind.SCHEDULE_KIND_ALL_DAY || t.schedule_kind == ScheduleKind.SCHEDULE_KIND_TIMED

internal val NO_IDS: Set<String> = emptySet()

/**
 * The ids of the list's tasks that are on the calendar, for "hide scheduled". Trashed and done tasks are in it (the
 * sections only ask about their facts).
 */
fun scheduledIds(r: PlannerReader, listId: String): Set<String> {
    var ids: HashSet<String>? = null
    for (t in r.tasksIn(listId)) {
        if (!isScheduled(t)) continue
        (ids ?: HashSet<String>().also { ids = it }).add(t.id)
    }
    return ids ?: NO_IDS
}

private const val WALK_CAP = 11

/**
 * Whether the lists panel hides a live task while "hide scheduled" is on: the one-task form of [hiddenIds], read from
 * the store (no lingering: a linger is a few frames). A note is never hidden, and a note child keeps a scheduled parent
 * only through an open to-do descendant it keeps. The walk is capped at the deepest tree plus one, so a transient cycle
 * in the parent links ends.
 */
fun hiddenInSidebar(r: PlannerReader, t: Task, level: Int = 0): Boolean {
    if (!isScheduled(t) || level > WALK_CAP) return false
    return !keptBelow(r, t.id, level)
}

/** Whether a live child of [id] keeps it in the sidebar: a shown to-do child, or a note child that a kept descendant keeps. */
private fun keptBelow(r: PlannerReader, id: String, level: Int): Boolean {
    if (level > WALK_CAP) return true // the cap: an unknown tree is shown
    for (c in r.childrenOf(id)) {
        if (c.deleted_at != null) continue
        val kept = when (c.status) {
            TaskStatus.TASK_STATUS_TODO -> !hiddenInSidebar(r, c, level + 1)
            TaskStatus.TASK_STATUS_NOTE -> keptBelow(r, c.id, level + 1)
            else -> false
        }
        if (kept) return true
    }
    return false
}

/**
 * The open tasks the sidebar lists, as a filter over siblings: with a row (to do, or a note), and not hidden by
 * "hide scheduled" ([hide]) nor, with [hideNotes], under a note, so an index or a step counts rows the user sees.
 * [except] stays in (the task a command acts on, shown or not).
 */
fun shownOpen(r: PlannerReader, hide: Boolean, except: String? = null, hideNotes: Boolean = false): (Task) -> Boolean =
    { t ->
        (t.status == TaskStatus.TASK_STATUS_TODO || t.status == TaskStatus.TASK_STATUS_NOTE) &&
            (t.id == except || ((!hide || !hiddenInSidebar(r, t)) && !(hideNotes && underNote(r, t))))
    }

/**
 * Whether "hide notes" hides a task: it is a note or under one. The walk up is capped at the deepest tree plus one,
 * so a transient cycle in the parent links ends.
 */
fun underNote(r: PlannerReader, task: Task?): Boolean {
    var t = task
    var level = 0
    while (t != null && level <= WALK_CAP) {
        if (t.status == TaskStatus.TASK_STATUS_NOTE) return true
        t = if (t.parent_task_id.isNotEmpty()) r.tasks[t.parent_task_id] else null
        level++
    }
    return false
}

/** The facts without the notes and everything under them ("hide notes"). */
fun withoutNotes(r: PlannerReader, facts: List<TaskFact>): List<TaskFact> = facts.filter { !underNote(r, it.task) }

/** Children by parent id, in fact order; null when the list has no subtask. */
internal fun childrenOf(facts: List<TaskFact>): Map<String, List<TaskFact>>? {
    var children: HashMap<String, ArrayList<TaskFact>>? = null
    for (f in facts) {
        val parent = f.parent ?: continue
        val map = children ?: HashMap<String, ArrayList<TaskFact>>().also { children = it }
        map.getOrPut(parent) { ArrayList() } += f
    }
    return children
}

/**
 * The shown tasks the "hide scheduled" filter hides: scheduled ones with no kept shown child. "Shown" is what the
 * sections show (to do, or closed and lingering: a lingering task counts as the open task it was); the walk goes from
 * the top-level tasks down like the sections do, and a kept descendant keeps every ancestor (the tree stays whole), so
 * a scheduled task whose whole open subtree is scheduled is hidden with it. A note is never hidden: shown where its
 * parent is, a top-level one always; it keeps its parent only through a kept descendant of its own (a note child alone
 * does not keep a scheduled parent). [scheduled] is [scheduledIds] (empty = no filter). Every mode asks the same, so
 * a task is hidden or shown alike in all three groupings.
 */
internal fun hiddenIds(
    facts: List<TaskFact>,
    lingering: Set<String>,
    scheduled: Set<String>,
    children: Map<String, List<TaskFact>>? = null
): Set<String> {
    if (scheduled.isEmpty()) return NO_IDS
    val kids = children ?: childrenOf(facts)
    val hidden = HashSet<String>()

    // Whether the task, shown, stays in the sidebar. Every shown child is visited (no short-circuit).
    fun keep(f: TaskFact): Boolean {
        if (f.closed && f.id !in lingering) return false
        val note = f.isNote
        // A lingering task keeps its place though dated: a completion moves it to today (owner 2026-12-11).
        var kept = !note && (f.id !in scheduled || f.id in lingering)
        val under = kids?.get(f.id)
        if (under != null) for (k in under) if (keep(k)) kept = true
        if (!kept && !note) hidden += f.id
        return kept
    }
    for (f in facts) if (f.parent == null) keep(f)
    return hidden
}

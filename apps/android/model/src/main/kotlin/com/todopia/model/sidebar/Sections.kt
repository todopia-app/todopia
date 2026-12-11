// Port of web/src/lib/model/sidebar.ts (ListSection, listSection, PriorityBuckets, priorityBuckets, tagIdsByTask,
// TagBuckets, tagBuckets)
package com.todopia.model.sidebar

import com.todopia.model.store.PlannerReader
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

private fun taskRow(
    key: String,
    id: String,
    depth: Int,
    parent: String,
    done: Boolean,
    lingering: Boolean,
    hasChildren: Boolean = false,
    note: Boolean = false,
    wontDo: Boolean = false
) = TaskRow(key, id, depth, parent, done, lingering, hasChildren, collapsed = false, note = note, wontDo = wontDo)

/** A list's rows in List mode before the view state is applied: its row's data, its open section and "Completed". */
internal class ListSection(
    val id: String,
    val depth: Int,
    val inbox: Boolean,
    val hue: Hue,
    /** To-do top-level tasks (lingering ones, notes and subtasks are not counted): the list's badge. */
    val openCount: Int,
    /** The open top-level rows, to-dos and notes (lingering ones not counted). */
    val topCount: Int,
    /**
     * The open and lingering task rows as a tree: each top-level task, then its shown children depth-first, each one
     * level deeper, in the order the store keeps the tasks (a lingering task is done in the store but keeps its place;
     * a closed subtask has a row in its place while closed subtasks are shown).
     */
    val tasks: List<TaskRow>,
    /** The closed top-level task rows that do not linger, newest closing first, without children: "Completed (N)". */
    val done: List<TaskRow>
)

/**
 * `depth` is the list's; top-level task rows share it. A top-level task is shown when it is to do or a note, or
 * closed and lingering; a child when it is, or when it is closed and [doneSubtasks] (the synced "hide completed
 * subtasks" off, owner 2026-11-24: a parent's progress reads in its subtree, and what hangs under a closed subtask
 * shows with it). A shown task's shown children follow it (so a done parent's children and a trashed parent's subtree
 * never show, and a lingering parent keeps its lingering subtree). A row's `lingering` is set only for a task in
 * [lingering]. The tree is walked from the top-level tasks down, so a transient cycle in the parent links (not
 * reachable from a top-level task) is never entered. A closed top-level task completed before [since] (epoch ms,
 * [doneSince]) is left out of `done`.
 */
internal fun listSection(
    list: PbList,
    depth: Int,
    facts: List<TaskFact>,
    lingering: Set<String>,
    since: Long = Long.MIN_VALUE,
    scheduled: Set<String> = NO_IDS,
    doneSubtasks: Boolean = false
): ListSection {
    val id = list.id
    val children = childrenOf(facts)
    val hidden = hiddenIds(facts, lingering, scheduled, children)

    // A child row: open, lingering, or closed while [doneSubtasks].
    fun shown(f: TaskFact) = (doneSubtasks || !f.closed || f.id in lingering) && f.id !in hidden
    val tasks = ArrayList<TaskRow>()
    val done = ArrayList<Completion>()
    var openCount = 0
    var topCount = 0

    fun emit(f: TaskFact, d: Int) {
        val kids = children?.get(f.id)?.filter(::shown).orEmpty()
        val wontDo = f.status == TaskStatus.TASK_STATUS_WONT_DO
        val closed = f.closed
        val lingers = closed && f.id in lingering
        tasks += taskRow("t:${f.id}", f.id, d, id, closed, lingers, kids.isNotEmpty(), f.isNote, wontDo)
        for (k in kids) emit(k, d + 1)
    }
    for (f in facts) {
        if (f.parent != null || f.id in hidden) continue
        if (!f.closed) {
            if (f.status == TaskStatus.TASK_STATUS_TODO) openCount++
            topCount++
            emit(f, depth)
        } else if (f.id in lingering) {
            emit(f, depth)
        } else {
            val at = completedMs(f.task)
            if (at >= since) done += Completion(f.id, at, f.status == TaskStatus.TASK_STATUS_WONT_DO)
        }
    }
    done.sortWith(NEWEST_FIRST)
    return ListSection(
        id = id,
        depth = depth,
        inbox = list.kind == ListKind.LIST_KIND_INBOX,
        hue = hueOf(list.color),
        openCount = openCount,
        topCount = topCount,
        tasks = tasks,
        done = done.map { taskRow("t:${it.id}", it.id, depth, id, true, false, wontDo = it.wontDo) }
    )
}

/** One list's contribution to Priority mode, indexed by priority 0..3: its task rows and its open count. */
internal class PriorityBuckets(val rows: List<List<TaskRow>>, val open: IntArray)

private val EMPTY_PRIORITY = PriorityBuckets(List(4) { emptyList() }, IntArray(4))

/** A task's priority as a group index: 0..3, anything else counts as 0. */
private fun priorityOf(t: Task): Int = if (t.priority in 0..3) t.priority else 0

/** When [scheduled] is non-empty and the list has subtasks, the tree-aware hidden set; flat lists check [scheduled] directly. */
private fun hiddenFlat(facts: List<TaskFact>, lingering: Set<String>, scheduled: Set<String>): Set<String>? {
    if (scheduled.isEmpty()) return null
    val children = childrenOf(facts) ?: return null
    return hiddenIds(facts, lingering, scheduled, children)
}

/**
 * Priority mode: the list's open top-level tasks (and lingering closed ones) split by priority, in store order; a note
 * sits in "No priority" (its priority is not read). `open` counts to-do tasks only (not a note).
 */
internal fun priorityBuckets(
    facts: List<TaskFact>,
    lingering: Set<String>,
    scheduled: Set<String> = NO_IDS
): PriorityBuckets {
    if (facts.isEmpty()) return EMPTY_PRIORITY
    val rows = List(4) { ArrayList<TaskRow>() }
    val open = IntArray(4)
    val hidden = hiddenFlat(facts, lingering, scheduled)
    for (f in facts) {
        if (f.parent != null) continue
        val done = f.closed
        if (done && f.id !in lingering) continue
        val note = f.isNote
        // A lingering task keeps its place though dated: a completion moves it to today (owner 2026-12-11).
        val gone = if (hidden != null) f.id in hidden else scheduled.isNotEmpty() && !note && f.id in scheduled
        if (gone && f.id !in lingering) continue
        val p = if (note) 0 else priorityOf(f.task)
        if (f.status == TaskStatus.TASK_STATUS_TODO) open[p]++
        rows[p] += taskRow(
            "t:${f.id}",
            f.id,
            1,
            priorityKey(p),
            done,
            done,
            note = note,
            wontDo = f.status == TaskStatus.TASK_STATUS_WONT_DO
        )
    }
    return PriorityBuckets(rows, open)
}

/**
 * The live tag ids of every task that has one, by task id: one pass over the links. Links to trashed or absent tags
 * are left out, so a task whose tags are all trashed belongs to "No tags"; links of trashed tasks stay in (their tasks
 * are not in any facts).
 */
internal fun tagIdsByTask(r: PlannerReader): Map<String, List<String>> {
    val live = HashSet<String>()
    for (t in r.tags.values) if (t.deleted_at == null) live += t.id
    val out = HashMap<String, ArrayList<String>>()
    for (l in r.taskTags.values) {
        if (l.tag_id !in live) continue
        out.getOrPut(l.task_id) { ArrayList() } += l.tag_id
    }
    return out
}

/**
 * One list's contribution to Tag mode: its task rows in store order, a task once per live tag (or once for "No tags"),
 * with the row's tag at the same index in [tags] (null = "No tags").
 */
internal class TagBuckets(val rows: List<TaskRow>, val tags: List<String?>)

private val EMPTY_TAGS = TagBuckets(emptyList(), emptyList())

/**
 * Tag mode: the list's open top-level tasks (and lingering closed ones) under each of their live tags ([tagIds]), or
 * under null; store order. A note's rows carry `note` (the assembly's group counts leave them out).
 */
internal fun tagBuckets(
    facts: List<TaskFact>,
    tagIds: Map<String, List<String>>,
    lingering: Set<String>,
    scheduled: Set<String> = NO_IDS
): TagBuckets {
    if (facts.isEmpty()) return EMPTY_TAGS
    val rows = ArrayList<TaskRow>()
    val tags = ArrayList<String?>()
    val hidden = hiddenFlat(facts, lingering, scheduled)

    fun add(tagId: String?, f: TaskFact, done: Boolean, note: Boolean, wontDo: Boolean) {
        val group = tagGroupKey(tagId)
        rows += taskRow("$group:${f.id}", f.id, 1, group, done, done, note = note, wontDo = wontDo)
        tags += tagId
    }
    for (f in facts) {
        if (f.parent != null) continue
        val wontDo = f.status == TaskStatus.TASK_STATUS_WONT_DO
        val done = f.closed
        if (done && f.id !in lingering) continue
        val note = f.isNote
        // A lingering task keeps its place though dated: a completion moves it to today (owner 2026-12-11).
        val gone = if (hidden != null) f.id in hidden else scheduled.isNotEmpty() && !note && f.id in scheduled
        if (gone && f.id !in lingering) continue
        val ids = tagIds[f.id]
        if (ids != null) for (t in ids) add(t, f, done, note, wontDo) else add(null, f, done, note, wontDo)
    }
    return TagBuckets(rows, tags)
}

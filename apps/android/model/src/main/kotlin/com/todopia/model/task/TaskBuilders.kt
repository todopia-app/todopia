// Port of the mutation builders of web/src/lib/model/task.ts (createTask, renameTask, setDone, closeTask,
// setDescription, moveTask, setTaskList, setPriority, setReminders, trashTask)
package com.todopia.model.task

import com.squareup.wire.FieldMask
import com.todopia.model.mutation.deleteOf
import com.todopia.model.mutation.updateTask
import com.todopia.model.reminders.Reminder
import com.todopia.model.reminders.ReminderKind
import com.todopia.model.reminders.canonical
import com.todopia.model.reminders.remindersOf
import com.todopia.model.reminders.sameReminders
import com.todopia.model.reminders.toPb
import com.todopia.model.schedule.SCHEDULE_PATHS
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.withSchedule
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskCover
import todopia.sync.v1.TaskStatus

// Server-owned task fields (`completed_at`, `deleted_at`, `created_at`, ...) are never sent: the server derives them.

/**
 * What [createTask] writes. A subtask passes [parentTaskId] and its parent's [listId] (a subtask's list is its
 * parent's; the server normalises it anyway).
 */
data class NewTask(
    /** A client-made id (the keyboard draft focuses the card it creates); null = a fresh one from `idGen`. */
    val id: String? = null,
    val listId: String,
    val title: String,
    val sortKey: String,
    val priority: Int = Priority.NONE,
    val parentTaskId: String = "",
    /** Written as `setSchedule` writes it; null or [Schedule.None] leaves the task unscheduled. The caller checks `validSchedule`. */
    val schedule: Schedule? = null,
    /**
     * A backlog task (the backlog's add rows, a subtask of a backlog parent; the caller gives it no schedule), a closed
     * one (a completed occurrence's copy, done or won't do) or a note (a note's duplicate; the caller gives it none of
     * the fields the notes invariant clears); default to-do.
     */
    val status: TaskStatus = TaskStatus.TASK_STATUS_TODO,
    /** Markdown (a repeat copy carries the series' description); written and masked only when not empty. */
    val descriptionMd: String = "",
    /**
     * The defaults of the schedule's kind or a detached copy's list; written in canonical order and masked only when not
     * empty, with a schedule and valid for its kind (`canonical`, the schedule's kind): an invalid list would make the
     * server refuse the whole CREATE, one of the other kind would be dropped by its `Normalize`, so either is left out.
     */
    val reminders: List<Reminder> = emptyList(),
    /** The header order key (a detached occurrence dropped at a place in the header); written and masked only when not empty. */
    val headerSortKey: String = "",
    /** A cover (a repeat copy carries the series'); masked only when given. */
    val cover: TaskCover? = null
)

private fun kindOf(s: Schedule?): ReminderKind? = when (s) {
    is Schedule.Timed -> ReminderKind.TIMED
    is Schedule.AllDay -> ReminderKind.ALL_DAY
    else -> null
}

/** The CREATE of a task. The mask is the web's, in its order: list, parent, title, description, status, priority, schedule, reminders, sort key, header key, cover. */
fun createTask(o: NewTask, idGen: () -> String): Mutation {
    val id = o.id ?: idGen()
    val schedule = o.schedule?.takeIf { it != Schedule.None }
    val described = o.descriptionMd.isNotEmpty()
    val reminders = if (schedule != null) canonical(o.reminders) else null
    val reminded = reminders != null && reminders.isNotEmpty() && reminders[0].kind == kindOf(schedule)
    val headed = o.headerSortKey.isNotEmpty()
    var row = Task(
        id = id,
        list_id = o.listId,
        parent_task_id = o.parentTaskId,
        title = o.title,
        description_md = if (described) o.descriptionMd else "",
        status = o.status,
        priority = o.priority,
        schedule_kind = ScheduleKind.SCHEDULE_KIND_NONE,
        sort_key = o.sortKey,
        header_sort_key = if (headed) o.headerSortKey else "",
        cover = o.cover
    )
    if (schedule != null) row = row.withSchedule(schedule)
    if (reminded) row = row.copy(reminders = toPb(reminders))
    val paths = buildList {
        add("list_id")
        if (o.parentTaskId.isNotEmpty()) add("parent_task_id")
        add("title")
        if (described) add("description_md")
        add("status")
        add("priority")
        if (schedule != null) addAll(SCHEDULE_PATHS) else add("schedule_kind")
        if (reminded) add("reminders")
        add("sort_key")
        if (headed) add("header_sort_key")
        if (o.cover != null) add("cover")
    }
    return Mutation(
        id = id,
        entity = EntityKind.ENTITY_KIND_TASK,
        op = Op.OP_CREATE,
        mask = FieldMask(paths),
        task = row
    )
}

fun renameTask(task: Task, title: String): Mutation = updateTask(task) { set("title") { copy(title = title) } }

/** Status only: the server sets and clears `completed_at` itself. */
fun setDone(task: Task, done: Boolean): Mutation =
    closeOrReopen(task, if (done) TaskStatus.TASK_STATUS_DONE else TaskStatus.TASK_STATUS_TODO)

/** Closes the task as done or won't do; status only (the server keeps `completed_at` from one closed status to the other). */
fun closeTask(task: Task, status: TaskStatus): Mutation {
    require(isClosedStatus(status)) { "not a closed status: $status" }
    return closeOrReopen(task, status)
}

private fun closeOrReopen(task: Task, status: TaskStatus) = updateTask(task) { set("status") { copy(status = status) } }

/** The markdown description as the editor serialised it (the caller never rewrites it unless the user edited it). */
fun setDescription(task: Task, descriptionMd: String): Mutation =
    updateTask(task) { set("description_md") { copy(description_md = descriptionMd) } }

/**
 * Move to a list, under a parent (null = top level) and to a position. The caller states the whole target and the
 * parent is used exactly as passed: a list change without a new parent (`task.pickList`, a drop on a list header)
 * passes null. Only what changes is masked, but `list_id` goes with every list OR parent change, so the destination
 * list is pinned even when the task's own local list lags behind its parent's (the server cascades a parent's list move
 * to its subtasks; the optimistic view does not). `sort_key` is masked when it changes, or alone when nothing else
 * does (never an empty mask).
 */
fun moveTask(task: Task, listId: String, parentTaskId: String?, sortKey: String): Mutation {
    val parent = parentTaskId.orEmpty()
    val parentChanged = parent != task.parent_task_id
    return updateTask(task) {
        // The row carries the whole target; only what changes is masked.
        write { copy(list_id = listId, parent_task_id = parent, sort_key = sortKey) }
        if (listId != task.list_id || parentChanged) mask("list_id")
        if (parentChanged) mask("parent_task_id")
        if (sortKey != task.sort_key || (listId == task.list_id && !parentChanged)) mask("sort_key")
    }
}

/** `list_id` alone: a subtask following its parent into another list (`subtreeListMoves`). */
fun setTaskList(task: Task, listId: String): Mutation = updateTask(task) { set("list_id") { copy(list_id = listId) } }

fun setPriority(task: Task, priority: Int): Mutation = updateTask(task) {
    set("priority") { copy(priority = priority) }
}

/**
 * One UPDATE masking `reminders` with [list] in canonical order. Null when unchanged, when the server would refuse it
 * (not canonical), or when not empty while the task has no schedule or a schedule of the other kind, which the
 * server's `Normalize` would drop (the optimistic view would disagree). The command's own guards are its business
 * (a live, scheduled task; a done one may still have its reminders set).
 */
fun setReminders(task: Task, list: List<Reminder>): Mutation? {
    val next = canonical(list) ?: return null
    val kind = when (task.schedule_kind) {
        ScheduleKind.SCHEDULE_KIND_TIMED -> ReminderKind.TIMED
        ScheduleKind.SCHEDULE_KIND_ALL_DAY -> ReminderKind.ALL_DAY
        else -> null
    }
    if (next.isNotEmpty() && next[0].kind != kind) return null
    if (sameReminders(next, remindersOf(task.reminders))) return null
    return updateTask(task) { set("reminders") { copy(reminders = toPb(next)) } }
}

/** Soft delete (trash); the runner gives every DELETE a fresh batch id (the server rejects one without). */
fun trashTask(task: Task): Mutation = deleteOf(EntityKind.ENTITY_KIND_TASK, task.id)

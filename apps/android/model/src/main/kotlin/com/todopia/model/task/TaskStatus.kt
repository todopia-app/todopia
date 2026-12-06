// Port of the status predicates of web/src/lib/model/task.ts (isOpenTask, isClosed, isWontDo, isNote) and the
// live-sibling helpers. The one place these rules live in the Android model.
package com.todopia.model.task

import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/** Not in the trash. */
val Task.isLive: Boolean get() = deleted_at == null

/** Open: it has a row in the lists — to do, or a note (a backlog task has no row there). */
val Task.isOpen: Boolean get() = status == TaskStatus.TASK_STATUS_TODO || status == TaskStatus.TASK_STATUS_NOTE

/** Closed: done or won't do (ADR 0035); `completed_at` is the closing time of both. */
val Task.isClosed: Boolean get() = isClosedStatus(status)

val Task.isDone: Boolean get() = status == TaskStatus.TASK_STATUS_DONE

val Task.isWontDo: Boolean get() = status == TaskStatus.TASK_STATUS_WONT_DO

/** A note (ADR 0030): a row that is never done, scheduled, counted nor a backlog root. */
val Task.isNote: Boolean get() = status == TaskStatus.TASK_STATUS_NOTE

val Task.isBacklog: Boolean get() = status == TaskStatus.TASK_STATUS_BACKLOG

/** A to-do: what counts as work (a note never counts). */
val Task.isTodo: Boolean get() = status == TaskStatus.TASK_STATUS_TODO

val Task.isSubtask: Boolean get() = parent_task_id.isNotEmpty()

fun isClosedStatus(status: TaskStatus): Boolean =
    status == TaskStatus.TASK_STATUS_DONE || status == TaskStatus.TASK_STATUS_WONT_DO

/** Live top-level tasks of a list's index, order kept: the set a sort-key rebalance rewrites. */
fun liveTopLevel(tasks: List<Task>): List<Task> = tasks.filter { it.isLive && !it.isSubtask }

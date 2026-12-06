package com.todopia.model.sidebar

import com.todopia.model.store.PlannerReader
import com.todopia.model.view.mkList
import com.todopia.model.view.mkTask
import com.todopia.model.view.ts
import java.time.Instant
import todopia.sync.v1.ListKind
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

val INBOX = mkList("inbox", sortKey = "a0", color = "green", kind = ListKind.LIST_KIND_INBOX)

fun todo(id: String, listId: String, sortKey: String, parent: String = "", priority: Int = 0): Task =
    mkTask(id, listId, sortKey).copy(parent_task_id = parent, priority = priority)

fun done(id: String, listId: String, sortKey: String, ms: Long, parent: String = "", priority: Int = 0): Task =
    mkTask(id, listId, sortKey, TaskStatus.TASK_STATUS_DONE)
        .copy(parent_task_id = parent, completed_at = ts(ms), priority = priority)

fun wontDo(id: String, listId: String, sortKey: String, ms: Long, parent: String = ""): Task =
    mkTask(id, listId, sortKey, TaskStatus.TASK_STATUS_WONT_DO).copy(parent_task_id = parent, completed_at = ts(ms))

fun note(id: String, listId: String, sortKey: String, parent: String = "", priority: Int = 0): Task =
    mkTask(id, listId, sortKey, TaskStatus.TASK_STATUS_NOTE).copy(parent_task_id = parent, priority = priority)

fun backlog(id: String, listId: String, sortKey: String, parent: String = "", priority: Int = 0): Task =
    mkTask(id, listId, sortKey, TaskStatus.TASK_STATUS_BACKLOG).copy(parent_task_id = parent, priority = priority)

/** On the calendar: an all-day schedule. */
fun Task.allDay(): Task =
    copy(schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY, start_date = "2026-11-16", end_date = "2026-11-16")

/** On the calendar: a timed schedule. */
fun Task.timed(): Task = copy(
    schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
    start_at = ts(1_000_000),
    end_at = ts(2_000_000),
    tz = "Europe/Kyiv"
)

fun Task.trashed(): Task = copy(deleted_at = ts(1))

/** The fixtures complete tasks at a few thousand ms: the clock stands at 0, inside the Completed window. */
val EARLY: Instant = Instant.ofEpochMilli(0)

fun keys(rows: List<Row>): List<String> = rows.map { it.key }

private fun isAdd(r: Row) = r is AddTaskRow || r is TaskDraftRow

/** The rows without the add rows and task drafts: the tests of everything else do not mention them. */
fun sidebarRows(r: PlannerReader, o: SidebarOptions = SidebarOptions()): List<Row> =
    com.todopia.model.sidebar.sidebarRows(r, o, EARLY).filterNot(::isAdd)

fun withAdd(r: PlannerReader, o: SidebarOptions = SidebarOptions()): List<Row> =
    com.todopia.model.sidebar.sidebarRows(r, o, EARLY)

fun taskRowOf(rows: List<Row>, id: String): TaskRow? = rows.filterIsInstance<TaskRow>().firstOrNull { it.id == id }

fun taskKeys(rows: List<Row>): List<String> = rows.filterIsInstance<TaskRow>().map { it.key }

/** A row as the list shows it; the defaults are an open top-level task of a list. */
fun trow(
    id: String,
    parent: String,
    key: String = "t:$id",
    depth: Int = 1,
    done: Boolean = false,
    lingering: Boolean = false,
    hasChildren: Boolean = false,
    collapsed: Boolean = false,
    note: Boolean = false,
    wontDo: Boolean = false
) = TaskRow(key, id, depth, parent, done, lingering, hasChildren, collapsed, note, wontDo)

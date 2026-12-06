package com.todopia.model

import com.todopia.model.mutation.paths
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.withSchedule
import com.todopia.model.store.MapPlannerReader
import java.time.Instant
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag

/** A trashed row's `deleted_at`. */
val TRASHED: Instant = Instant.ofEpochMilli(1_000)

/** A task row for the model tests: list `l1`, top level, sort key [key] by default. */
fun tk(
    id: String,
    status: TaskStatus = TaskStatus.TASK_STATUS_TODO,
    list: String = "l1",
    parent: String = "",
    key: String = "a",
    deleted: Boolean = false,
    schedule: Schedule = Schedule.None,
    rrule: String = "",
    batch: String = ""
): Task = Task(
    id = id,
    status = status,
    list_id = list,
    parent_task_id = parent,
    sort_key = key,
    deleted_at = if (deleted) TRASHED else null,
    rrule = rrule,
    trash_batch_id = batch,
    completed_at = if (status == TaskStatus.TASK_STATUS_DONE ||
        status == TaskStatus.TASK_STATUS_WONT_DO
    ) {
        TRASHED
    } else {
        null
    }
).withSchedule(schedule)

fun todo(id: String, parent: String = "", key: String = "a", list: String = "l1", schedule: Schedule = Schedule.None) =
    tk(id, TaskStatus.TASK_STATUS_TODO, list, parent, key, schedule = schedule)

fun done(id: String, parent: String = "", key: String = "a", list: String = "l1", schedule: Schedule = Schedule.None) =
    tk(id, TaskStatus.TASK_STATUS_DONE, list, parent, key, schedule = schedule)

fun wontDo(id: String, parent: String = "", key: String = "a", list: String = "l1") =
    tk(id, TaskStatus.TASK_STATUS_WONT_DO, list, parent, key)

fun backlog(id: String, parent: String = "", key: String = "a", list: String = "l1") =
    tk(id, TaskStatus.TASK_STATUS_BACKLOG, list, parent, key)

fun note(id: String, parent: String = "", key: String = "a", list: String = "l1") =
    tk(id, TaskStatus.TASK_STATUS_NOTE, list, parent, key)

fun lst(
    id: String,
    parent: String = "",
    key: String = "a",
    kind: ListKind = ListKind.LIST_KIND_CUSTOM,
    color: String = "",
    deleted: Boolean = false,
    batch: String = "",
    created: Instant? = null
) = PbList(
    id = id,
    parent_id = parent,
    sort_key = key,
    kind = kind,
    color = color,
    name = id,
    deleted_at = if (deleted) TRASHED else null,
    trash_batch_id = batch,
    created_at = created
)

fun tg(
    id: String,
    name: String = id,
    key: String = "a",
    color: String = "",
    deleted: Boolean = false,
    batch: String = "",
    created: Instant? = null
) = Tag(
    id = id,
    name = name,
    sort_key = key,
    color = color,
    deleted_at = if (deleted) TRASHED else null,
    trash_batch_id = batch,
    created_at = created
)

fun link(id: String, task: String, tag: String) = TaskTag(id = id, task_id = task, tag_id = tag)

/** A reader over [tasks], lists `l1` and `l2` by default. */
fun reader(
    vararg tasks: Task,
    lists: List<PbList> = listOf(lst("l1", key = "a"), lst("l2", key = "b")),
    tags: List<Tag> = emptyList(),
    links: List<TaskTag> = emptyList()
) = MapPlannerReader(
    lists = lists.associateBy { it.id },
    tasks = tasks.associateBy { it.id },
    tags = tags.associateBy { it.id },
    taskTags = links.associateBy { it.id }
)

/** (id, status, mask paths) of each task UPDATE; the mutation's entity, op and empty client id are asserted on the way. */
fun summary(ms: List<Mutation>): List<Triple<String, TaskStatus, List<String>>> = ms.map {
    kotlin.test.assertEquals(todopia.sync.v1.Op.OP_UPDATE, it.op)
    kotlin.test.assertEquals(todopia.sync.v1.EntityKind.ENTITY_KIND_TASK, it.entity)
    kotlin.test.assertEquals("", it.client_mut_id)
    Triple(it.id, it.task!!.status, it.paths)
}

val SCHEDULE_MASK = listOf("schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz")
val REPEAT_MASK = listOf("rrule", "repeat_mode", "exdates")

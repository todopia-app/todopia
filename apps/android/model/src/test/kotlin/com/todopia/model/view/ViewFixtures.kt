package com.todopia.model.view

import com.todopia.model.store.MapPlannerReader
import java.time.Instant
import java.time.LocalDate
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag

// Fixtures of the view tests (calendar, sidebar, search): small rows built with the wire classes' `copy` for the
// fields a test varies.

fun ts(ms: Long): Instant = Instant.ofEpochMilli(ms)

/** The epoch day of an ISO date. */
fun day(iso: String): Int = LocalDate.parse(iso).toEpochDay().toInt()

fun at(iso: String): Instant = Instant.parse(iso)

fun mkTask(id: String, listId: String = "", sortKey: String = "", status: TaskStatus = TaskStatus.TASK_STATUS_TODO) =
    Task(id = id, list_id = listId, sort_key = sortKey, status = status)

fun mkList(
    id: String,
    sortKey: String = "",
    parentId: String = "",
    color: String = "",
    kind: ListKind = ListKind.LIST_KIND_CUSTOM
) = PbList(id = id, sort_key = sortKey, parent_id = parentId, color = color, kind = kind)

fun mkTag(id: String, name: String) = Tag(id = id, name = name)

fun mkLink(taskId: String, tagId: String) = TaskTag(id = "$taskId+$tagId", task_id = taskId, tag_id = tagId)

fun reader(
    lists: List<PbList> = emptyList(),
    tasks: List<Task> = emptyList(),
    tags: List<Tag> = emptyList(),
    links: List<TaskTag> = emptyList()
) = MapPlannerReader(
    lists = lists.associateBy { it.id },
    tasks = tasks.associateBy { it.id },
    tags = tags.associateBy { it.id },
    taskTags = links.associateBy { it.id }
)

/** A timed task from [start] to [end] (RFC 3339) in [tz]. */
fun timedTask(
    id: String,
    start: String,
    end: String,
    tz: String = "Europe/Berlin",
    status: TaskStatus = TaskStatus.TASK_STATUS_TODO
) = mkTask(id, status = status).copy(
    schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
    start_at = at(start),
    end_at = at(end),
    tz = tz
)

/** An all-day task on [from]..[to] (ISO dates). */
fun allDayTask(id: String, from: String, to: String = from, status: TaskStatus = TaskStatus.TASK_STATUS_TODO) =
    mkTask(id, status = status).copy(
        schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
        start_date = from,
        end_date = to
    )

/** A repeating all-day task. */
fun repeatingAllDay(id: String, rule: String, from: String, to: String = from) =
    allDayTask(id, from, to).copy(rrule = rule, repeat_mode = RepeatMode.REPEAT_MODE_DUE)

/** A repeating timed task. */
fun repeatingTimed(id: String, rule: String, start: String, end: String, tz: String) =
    timedTask(id, start, end, tz).copy(rrule = rule, repeat_mode = RepeatMode.REPEAT_MODE_DUE)

/** A stored JSON object as the owner of the persisted view state reads it: a map of plain values; null for anything else. */
fun jsonObject(raw: String?): Map<String, Any?>? {
    if (raw == null) return null
    val element = try {
        kotlinx.serialization.json.Json.parseToJsonElement(raw)
    } catch (_: Exception) {
        return null
    }
    return (plain(element) as? Map<*, *>)?.entries?.associate { it.key as String to it.value }
}

private fun plain(e: kotlinx.serialization.json.JsonElement): Any? = when (e) {
    is kotlinx.serialization.json.JsonNull -> null

    is kotlinx.serialization.json.JsonArray -> e.map(::plain)

    is kotlinx.serialization.json.JsonObject -> e.mapValues { plain(it.value) }

    is kotlinx.serialization.json.JsonPrimitive -> when {
        e.isString -> e.content
        e.content == "true" -> true
        e.content == "false" -> false
        else -> e.content.toDouble()
    }
}

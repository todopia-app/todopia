package com.todopia.model

import com.todopia.model.reminders.Reminder
import java.io.File
import java.time.Instant
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import todopia.sync.v1.DayReminder
import todopia.sync.v1.Reminder as PbReminder
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/** A shared corpus of the repository (`proto/testdata/<path>`), read from the system property `tp.repoRoot`. */
fun corpus(path: String): JsonElement {
    val root = checkNotNull(System.getProperty("tp.repoRoot")) { "tp.repoRoot is not set" }
    return Json.parseToJsonElement(File(root, "proto/testdata/$path").readText())
}

fun JsonElement.array(key: String): JsonArray = jsonObject.getValue(key).jsonArray

fun JsonObject.str(key: String): String = getValue(key).jsonPrimitive.content

fun JsonObject.strings(key: String): List<String> = getValue(key).jsonArray.map { it.jsonPrimitive.content }

fun instant(s: String): Instant = Instant.parse(s)

/** A live to-do series (a plain task when [rule] is empty) on [start]..[end], all-day. */
fun allDay(
    rule: String,
    start: String,
    end: String = start,
    exdates: List<String> = emptyList(),
    mode: RepeatMode = RepeatMode.REPEAT_MODE_DUE,
    id: String = "t"
): Task = Task(
    id = id,
    status = TaskStatus.TASK_STATUS_TODO,
    schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
    start_date = start,
    end_date = end,
    rrule = rule,
    repeat_mode = mode,
    exdates = exdates
)

/** A live to-do series from [start] to [end] (RFC 3339) in [tz]. */
fun timed(
    rule: String,
    start: String,
    end: String,
    tz: String,
    exdates: List<String> = emptyList(),
    mode: RepeatMode = RepeatMode.REPEAT_MODE_DUE,
    id: String = "t"
): Task = Task(
    id = id,
    status = TaskStatus.TASK_STATUS_TODO,
    schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
    start_at = instant(start),
    end_at = instant(end),
    tz = tz,
    rrule = rule,
    repeat_mode = mode,
    exdates = exdates
)

/** A reminder by its code: `b15`, `d1m540`. */
fun reminder(code: String): Reminder = if (code.startsWith("b")) {
    Reminder.Timed(code.drop(1).toInt())
} else {
    val (d, m) = code.drop(1).split("m")
    Reminder.AllDay(d.toInt(), m.toInt())
}

fun pbReminders(vararg codes: String): List<PbReminder> = codes.map {
    when (val r = reminder(it)) {
        is Reminder.Timed -> PbReminder(before_min = r.beforeMin)
        is Reminder.AllDay -> PbReminder(day = DayReminder(days_before = r.daysBefore, minute = r.minute))
    }
}

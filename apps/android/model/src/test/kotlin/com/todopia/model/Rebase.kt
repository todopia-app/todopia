package com.todopia.model

import com.todopia.model.mutation.paths
import java.security.MessageDigest
import todopia.sync.v1.Mutation
import todopia.sync.v1.Task

/** The task after UPDATE [m] under its mask (the test twin of the web's `rebase` for one task UPDATE). */
fun Task.applying(m: Mutation): Task {
    val patch = checkNotNull(m.task) { "not a task mutation" }
    var t = this
    for (p in m.paths) {
        t = when (p) {
            "list_id" -> t.copy(list_id = patch.list_id)
            "parent_task_id" -> t.copy(parent_task_id = patch.parent_task_id)
            "title" -> t.copy(title = patch.title)
            "description_md" -> t.copy(description_md = patch.description_md)
            "status" -> t.copy(status = patch.status)
            "priority" -> t.copy(priority = patch.priority)
            "sort_key" -> t.copy(sort_key = patch.sort_key)
            "schedule_kind" -> t.copy(schedule_kind = patch.schedule_kind)
            "start_date" -> t.copy(start_date = patch.start_date)
            "end_date" -> t.copy(end_date = patch.end_date)
            "start_at" -> t.copy(start_at = patch.start_at)
            "end_at" -> t.copy(end_at = patch.end_at)
            "tz" -> t.copy(tz = patch.tz)
            "rrule" -> t.copy(rrule = patch.rrule)
            "repeat_mode" -> t.copy(repeat_mode = patch.repeat_mode)
            "exdates" -> t.copy(exdates = patch.exdates)
            "reminders" -> t.copy(reminders = patch.reminders)
            "cover" -> t.copy(cover = patch.cover)
            "header_sort_key" -> t.copy(header_sort_key = patch.header_sort_key)
            else -> error("unmasked path in the test applier: $p")
        }
    }
    return t
}

/** A counter id source for the builders' `idGen` parameter. */
class Ids(private val prefix: String = "id") {
    private var n = 0
    val gen: () -> String = { "$prefix${++n}" }
}

/** An id source of UUID-shaped ids (a link id is a UUIDv5 over the raw bytes of both ids). */
class UuidIds {
    private var n = 0
    val gen: () -> String = { "00000000-0000-7000-8000-%012d".format(++n) }
}

/** UUIDv5 as RFC 4122 §4.3 and the web's `uuidv5` (the test twin of `:core`'s `Ids.uuidv5`, which lands separately). */
fun testUuidV5(namespace: String, data: ByteArray): String {
    val md = MessageDigest.getInstance("SHA-1")
    md.update(uuidBytes(namespace))
    md.update(data)
    val h = md.digest()
    h[6] = ((h[6].toInt() and 0x0f) or 0x50).toByte()
    h[8] = ((h[8].toInt() and 0x3f) or 0x80).toByte()
    val hex = h.take(16).joinToString("") { "%02x".format(it) }
    return "${hex.substring(
        0,
        8
    )}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}"
}

/** The 16 bytes of a UUID string. */
fun uuidBytes(uuid: String): ByteArray {
    val hex = uuid.replace("-", "")
    return ByteArray(16) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
}

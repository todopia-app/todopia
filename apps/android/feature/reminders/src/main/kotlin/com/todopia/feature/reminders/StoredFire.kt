// No web twin: a fire with the words it needs so that it can be delivered while the store is not loaded.
package com.todopia.feature.reminders

import com.todopia.model.reminders.Fire
import com.todopia.model.reminders.OccurrenceStart
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeParseException
import org.json.JSONException
import org.json.JSONObject

/**
 * A [fire] with its task's [title] and list name, and the user's clock style ([hour12]), at the time it was stored.
 * A row stored before the clock style was kept reads 24-hour, the default.
 */
internal data class StoredFire(val fire: Fire, val title: String, val list: String?, val hour12: Boolean = false) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("task", fire.taskId)
        put("code", fire.reminderCode)
        put("occ", fire.occurrence.toString())
        put("at", fire.fireAt.toString())
        put("due", fire.dueSeries)
        when (val s = fire.start) {
            is OccurrenceStart.AllDay -> put("day", s.day.toString())

            is OccurrenceStart.Timed -> {
                put("day", s.day.toString())
                put("start", s.at.toString())
                put("end", s.end.toString())
            }
        }
        put("title", title)
        if (list != null) put("list", list)
        if (hour12) put("h12", true)
    }

    companion object {
        /** The row [json] holds, or null when it is not one (the file is read defensively: a bad row is dropped). */
        fun fromJson(json: JSONObject): StoredFire? = try {
            val day = LocalDate.parse(json.getString("day"))
            val start =
                if (json.has("start")) {
                    OccurrenceStart.Timed(
                        day,
                        Instant.parse(json.getString("start")),
                        Instant.parse(json.getString("end"))
                    )
                } else {
                    OccurrenceStart.AllDay(day)
                }
            StoredFire(
                Fire(
                    taskId = json.getString("task"),
                    reminderCode = json.getString("code"),
                    occurrence = LocalDate.parse(json.getString("occ")),
                    fireAt = Instant.parse(json.getString("at")),
                    start = start,
                    dueSeries = json.getBoolean("due")
                ),
                title = json.getString("title"),
                list = if (json.has("list")) json.getString("list") else null,
                hour12 = json.optBoolean("h12", false)
            )
        } catch (_: JSONException) {
            null
        } catch (_: DateTimeParseException) {
            null
        }
    }
}

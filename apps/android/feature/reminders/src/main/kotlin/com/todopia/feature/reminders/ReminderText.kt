// Port of web/src/sw/notification.ts (`read`, `dayLabel`, `clockOptions`): the title "<title> · <when>" and the when.
// Pure: the clock, the zone, the locale and the words are arguments. The web writes English names; the device's
// locale and string resources write them here.
package com.todopia.feature.reminders

import com.todopia.core.DayStyle
import com.todopia.core.formatDay
import com.todopia.core.formatTime
import com.todopia.model.reminders.OccurrenceStart
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.Locale

/** The words a notification uses besides the task's own: from the string resources. */
internal data class ReminderWords(val today: String, val tomorrow: String, val untitled: String)

internal object ReminderText {
    /** `"<title> · <when>"`; an empty title reads [ReminderWords.untitled]. */
    fun title(taskTitle: String, whenLabel: String, words: ReminderWords): String =
        "${taskTitle.ifBlank { words.untitled }} · $whenLabel"

    /**
     * When the occurrence starts, as the web shows it, in [zone] (the device's): timed, the time, preceded by `Tomorrow ` or
     * `Mon 23 Nov ` when the start is not today there; all-day, `Today`, `Tomorrow` or `Mon 23 Nov`.
     */
    fun whenLabel(
        start: OccurrenceStart,
        now: Instant,
        zone: ZoneId,
        hour12: Boolean,
        locale: Locale,
        words: ReminderWords
    ): String {
        val today = now.atZone(zone).toLocalDate()
        return when (start) {
            is OccurrenceStart.AllDay -> dayLabel(start.day, today, locale, words)

            is OccurrenceStart.Timed -> {
                val local = start.at.atZone(zone)
                val time = formatTime(local.hour * 60 + local.minute, hour12)
                val day = local.toLocalDate()
                if (day == today) time else "${dayLabel(day, today, locale, words)} $time"
            }
        }
    }

    private fun dayLabel(day: LocalDate, today: LocalDate, locale: Locale, words: ReminderWords): String =
        when (ChronoUnit.DAYS.between(today, day)) {
            0L -> words.today
            1L -> words.tomorrow
            else -> formatDay(day, DayStyle.CHIP, locale)
        }
}

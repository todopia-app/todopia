// Port of the text of web/src/lib/model/schedule.ts `scheduleLabel` over the model's structured ScheduleLabel.
package com.todopia.appponents

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import com.todopia.core.DayStyle
import com.todopia.core.formatDay
import com.todopia.core.formatTime
import com.todopia.model.schedule.DayName
import com.todopia.model.schedule.LabelDay
import com.todopia.model.schedule.ScheduleLabel
import java.util.Locale

/** The words of a schedule label that are not dates: "No date" and the three named days. */
@Immutable
class ScheduleWords(val noDate: String, val yesterday: String, val today: String, val tomorrow: String)

/**
 * The schedule chip's text: `No date`, `Mon 16 Nov` (`Today` / `Tomorrow` / `Yesterday` for a single day near today), a
 * range `16–18 Nov` (both months when it crosses one) and, for a timed schedule, its times after the day on one day
 * (`Mon 16 Nov · 10:00–11:00`) or after each day across days (`Mon 16 Nov 10:00 – Wed 18 Nov 11:00`).
 */
fun formatSchedule(label: ScheduleLabel?, words: ScheduleWords, hour12: Boolean, locale: Locale): String {
    if (label == null) return words.noDate

    fun name(day: LabelDay): String = when (day.name) {
        DayName.YESTERDAY -> words.yesterday
        DayName.TODAY -> words.today
        DayName.TOMORROW -> words.tomorrow
        DayName.DATE -> formatDay(day.date, DayStyle.CHIP, locale)
    }
    val from = label.from.date
    val to = label.to.date
    val days = when {
        !label.isRange -> name(label.from)

        from.year == to.year && from.month == to.month ->
            "${from.dayOfMonth}–${formatDay(to, DayStyle.DATE, locale)}"

        else -> "${formatDay(from, DayStyle.DATE, locale)}–${formatDay(to, DayStyle.DATE, locale)}"
    }
    val times = label.times ?: return days
    val start = formatTime(times.startMinute, hour12)
    val end = formatTime(times.endMinute, hour12)
    if (label.isRange) return "${name(label.from)} $start – ${name(label.to)} $end"
    return "$days · $start–$end"
}

/** The words in the current locale's resources. */
@Composable
fun rememberScheduleWords(): ScheduleWords {
    val noDate = stringResource(R.string.schedule_no_date)
    val yesterday = stringResource(R.string.schedule_yesterday)
    val today = stringResource(R.string.schedule_today)
    val tomorrow = stringResource(R.string.schedule_tomorrow)
    return remember(noDate, yesterday, today, tomorrow) { ScheduleWords(noDate, yesterday, today, tomorrow) }
}

/** [formatSchedule] with the localised words, remembered per label. */
@Composable
fun scheduleText(label: ScheduleLabel?, hour12: Boolean, locale: Locale): String {
    val words = rememberScheduleWords()
    return remember(label, words, hour12, locale) { formatSchedule(label, words, hour12, locale) }
}

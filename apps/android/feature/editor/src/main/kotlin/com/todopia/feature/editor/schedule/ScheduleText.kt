// Port of web/src/lib/model/schedule.ts `scheduleLabel`'s strings over `:model`'s structured `ScheduleLabel`: `No date`,
// `Mon 16 Nov`, `16–18 Nov` (a range; both months when it crosses one) and, for a timed schedule, its times, after the
// day on one day (`Mon 16 Nov · 10:00–11:00`), each after its own day across days (`Mon 16 Nov 10:00 – Wed 18 Nov
// 11:00`). The words (Today, No date) are string resources, passed as [DayNames]; month and weekday names follow the
// locale. The module keeps its own copy: the shared renderer is `:components`' (being added in parallel).
package com.todopia.feature.editor.schedule

import com.todopia.core.DayStyle
import com.todopia.core.formatDay
import com.todopia.core.formatTime
import com.todopia.model.schedule.DayName
import com.todopia.model.schedule.LabelDay
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleLabel
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale

/** The localised words of a schedule label. */
internal class DayNames(val yesterday: String, val today: String, val tomorrow: String, val noDate: String)

private const val EN_DASH = "–"
private const val MIDDLE_DOT = "·"

internal fun scheduleText(
    s: Schedule,
    zone: ZoneId,
    today: LocalDate,
    hour12: Boolean,
    locale: Locale,
    names: DayNames
): String {
    val label = scheduleLabel(s, zone, today) ?: return names.noDate
    fun day(d: LabelDay): String = when (d.name) {
        DayName.YESTERDAY -> names.yesterday
        DayName.TODAY -> names.today
        DayName.TOMORROW -> names.tomorrow
        DayName.DATE -> formatDay(d.date, DayStyle.CHIP, locale)
    }
    val from = label.from
    val to = label.to
    val days = when {
        !label.isRange -> day(from)

        from.date.year == to.date.year && from.date.month == to.date.month ->
            "${from.date.dayOfMonth}$EN_DASH${formatDay(to.date, DayStyle.DATE, locale)}"

        else -> "${formatDay(from.date, DayStyle.DATE, locale)}$EN_DASH${formatDay(to.date, DayStyle.DATE, locale)}"
    }
    val times = label.times ?: return days
    val start = formatTime(times.startMinute, hour12)
    val end = formatTime(times.endMinute, hour12)
    // Across days each end names its own day.
    if (label.isRange) return "${day(from)} $start $EN_DASH ${day(to)} $end"
    return "$days $MIDDLE_DOT $start$EN_DASH$end"
}

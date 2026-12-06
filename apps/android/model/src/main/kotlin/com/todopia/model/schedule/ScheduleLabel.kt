// Port of web/src/lib/model/schedule.ts `scheduleLabel`, as structured data: the strings (and their month and weekday
// names, 12 / 24 h clock) belong to the UI's formatting (`:core` TimeFormat and string resources).
package com.todopia.model.schedule

import java.time.LocalDate
import java.time.ZoneId

/** How a day of the label is named: near [today] by a word, else by its [DATE]. */
enum class DayName { YESTERDAY, TODAY, TOMORROW, DATE }

data class LabelDay(val date: LocalDate, val name: DayName)

/** The times of a timed schedule: [startMinute] belongs to [ScheduleLabel.from], [endMinute] (up to 1440) to [ScheduleLabel.to]. */
data class LabelTimes(val startMinute: Int, val endMinute: Int)

/**
 * What the schedule chip says: the first and last day (equal for a single day; a range of dates keeps its dates, only
 * a single day near today is named) and, for a timed schedule, its times. Across days each end names its own day.
 */
data class ScheduleLabel(val from: LabelDay, val to: LabelDay, val times: LabelTimes?) {
    val isRange: Boolean get() = from.date != to.date
    val isTimed: Boolean get() = times != null
}

/**
 * The label of [s] on the wall clock of [zone]; null for "No date". With [today] a single day within one day of it is
 * named ([DayName]); without it every day is a [DayName.DATE].
 */
fun scheduleLabel(s: Schedule, zone: ZoneId, today: LocalDate? = null): ScheduleLabel? {
    val span = daysOf(s, zone) ?: return null
    val single = span.from == span.to
    fun day(d: LocalDate): LabelDay {
        val near = if (today == null) -2L else d.toEpochDay() - today.toEpochDay()
        val name = when (near) {
            -1L -> DayName.YESTERDAY
            0L -> DayName.TODAY
            1L -> DayName.TOMORROW
            else -> DayName.DATE
        }
        // A range of dates keeps its dates: only a single day (or the ends of a timed range) is named.
        return LabelDay(d, if (single || (s is Schedule.Timed)) name else DayName.DATE)
    }
    val times = (s as? Schedule.Timed)?.let { wallOf(it, zone).let { w -> LabelTimes(w.startMinute, w.endMinute) } }
    return ScheduleLabel(day(span.from), day(span.to), times)
}

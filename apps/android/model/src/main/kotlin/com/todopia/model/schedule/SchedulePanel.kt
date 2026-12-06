// Port of web/src/lib/model/schedule-panel.ts: the date panel's transitions (a range, the All day switch, a start and an
// end). Same rules as ScheduleTransitions.kt: wall time of `ScheduleCtx.zone`, the caller checks `validSchedule`.
package com.todopia.model.schedule

import com.todopia.core.atWallTime
import com.todopia.core.minuteOfDay
import com.todopia.core.parseIsoDate
import java.time.Duration
import java.time.LocalDate

private const val DEFAULT_START_MINUTE = 9 * 60
private const val LAST_HOUR_MINUTE = 23 * 60

/** An all-day or empty schedule as the single day it stands for (empty: today). */
private fun firstDay(s: Schedule, c: ScheduleCtx): LocalDate =
    (s as? Schedule.AllDay)?.let { parseIsoDate(it.start) } ?: today(c)

/**
 * Picking a range (either order): all-day dates, or a timed schedule from the first day at its start time to the last
 * day at its end time (one task that crosses midnight). A single day is [pickDay]. The result may break the limits.
 */
fun pickRange(s: Schedule, from: LocalDate, to: LocalDate, c: ScheduleCtx): Schedule {
    val (first, last) = if (from <= to) from to to else to to from
    if (first == last) return pickDay(s, first, c)
    if (s !is Schedule.Timed) return allDayOn(first, last)
    val w = wallOf(s, c.zone)
    return Schedule.Timed(atWallTime(first, w.startMinute, c.zone), atWallTime(last, w.endMinute, c.zone), c.zone.id)
}

/**
 * The All day switch. On: a timed schedule becomes the local dates it covers. Off: an all-day schedule becomes its
 * first day at the next round hour after now when that day is today (not past 23:00, so it stays on the day), else at
 * 09:00, for the default duration. With no date the day is today.
 */
fun setAllDay(s: Schedule, on: Boolean, c: ScheduleCtx): Schedule {
    if (on) {
        if (s is Schedule.AllDay) return s
        if (s == Schedule.None) return allDayOn(today(c), today(c))
        val w = wallOf(s as Schedule.Timed, c.zone)
        return allDayOn(w.startDay, w.endDay)
    }
    if (s is Schedule.Timed) return s
    val day = firstDay(s, c)
    val nextHour = (minuteOfDay(c.now, c.zone) / 60 + 1) * 60
    val minute = if (day == today(c)) minOf(nextHour, LAST_HOUR_MINUTE) else DEFAULT_START_MINUTE
    return timedAt(day, minute, Duration.ofMinutes(c.defaultDurationMin.toLong()), c.zone)
}

/** A new start minute of day (0-1439); the duration is kept. A non-timed schedule or an invalid minute returns [s] as it is. */
fun setStart(s: Schedule, minute: Int, c: ScheduleCtx): Schedule {
    if (s !is Schedule.Timed || minute < 0 || minute >= END_OF_DAY) return s
    val w = wallOf(s, c.zone)
    return timedAt(w.startDay, minute, w.duration, c.zone)
}

/**
 * A new end minute of day (0-1440, 1440 = the end of the day) on the end's own day. Null when that is not after the
 * start (the field shows the error). Anything but a timed schedule is returned as it is.
 */
fun setEnd(s: Schedule, minute: Int, c: ScheduleCtx): Schedule? {
    if (s !is Schedule.Timed) return s
    if (minute < 0 || minute > END_OF_DAY) return null
    val endAt = atWallTime(wallOf(s, c.zone).endDay, minute, c.zone)
    return if (endAt.isAfter(s.startAt)) Schedule.Timed(s.startAt, endAt, c.zone.id) else null
}

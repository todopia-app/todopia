// Port of web/src/lib/model/schedule.ts: the pure transitions (wallOf, daysOf, timedAt, pickDay, preset, shiftSchedule,
// offsetSchedule, slotSchedule). Every transition of a timed schedule works in the wall time of the device zone and
// writes that zone as `tz`; a schedule merely read is never rewritten.
package com.todopia.model.schedule

import com.todopia.core.atWallTime
import com.todopia.core.localDay
import com.todopia.core.minuteOfDay
import com.todopia.core.parseIsoDate
import com.todopia.core.toIso
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId

/** An end at a local midnight is minute 1440 of the previous day. */
const val END_OF_DAY = 1440

/** The 15-minute grid of the calendar: the step of a keyboard time move. */
const val GRID_MIN = 15

/** What the transitions need besides the schedule: the device zone and clock, and the preferences they use. */
data class ScheduleCtx(
    val zone: ZoneId,
    val now: Instant,
    /** `Preferences.defaultDurationMin`. */
    val defaultDurationMin: Int,
    /** ISO weekday, 1 Monday ... 7 Sunday (`Preferences.weekStart`). */
    val weekStart: Int
)

fun today(c: ScheduleCtx): LocalDate = localDay(c.now, c.zone)

fun allDayOn(a: LocalDate, b: LocalDate): Schedule = Schedule.AllDay(a.toIso(), b.toIso())

/** A timed schedule on a zone's wall clock: the days and minutes of day its two ends show there. */
data class Wall(
    val startDay: LocalDate,
    val startMinute: Int,
    val endDay: LocalDate,
    val endMinute: Int,
    val duration: Duration
)

fun wallOf(s: Schedule.Timed, zone: ZoneId): Wall {
    // An end at midnight closes the day before (minute 1440), it does not start the next one.
    val endDay = localDay(s.endAt.minusMillis(1), zone)
    return Wall(
        startDay = localDay(s.startAt, zone),
        startMinute = minuteOfDay(s.startAt, zone),
        endDay = endDay,
        endMinute = if (endDay == localDay(s.endAt, zone)) minuteOfDay(s.endAt, zone) else END_OF_DAY,
        duration = Duration.between(s.startAt, s.endAt)
    )
}

/** The inclusive days a schedule covers. */
data class DaySpan(val from: LocalDate, val to: LocalDate)

/** The inclusive days a schedule covers on the wall clock of [zone]; null for no date or an unreadable all-day date. */
fun daysOf(s: Schedule, zone: ZoneId): DaySpan? = when (s) {
    Schedule.None -> null

    is Schedule.AllDay -> {
        val a = parseIsoDate(s.start)
        val b = parseIsoDate(s.end)
        if (a == null || b == null) null else DaySpan(a, b)
    }

    is Schedule.Timed -> wallOf(s, zone).let { DaySpan(it.startDay, it.endDay) }
}

/** A timed schedule starting on [day] at wall [minute] (may be 1440 or more: it carries over) and lasting [duration]. */
fun timedAt(day: LocalDate, minute: Int, duration: Duration, zone: ZoneId): Schedule.Timed {
    val startAt = atWallTime(day, minute, zone)
    return Schedule.Timed(startAt, startAt.plus(duration), zone.id)
}

/** Picking a day: a timed schedule keeps its time of day and duration, anything else becomes that all-day date. */
fun pickDay(s: Schedule, day: LocalDate, c: ScheduleCtx): Schedule {
    if (s !is Schedule.Timed) return allDayOn(day, day)
    val w = wallOf(s, c.zone)
    return timedAt(day, w.startMinute, w.duration, c.zone)
}

enum class SchedulePreset { TODAY, TOMORROW, NEXT_WEEK, CLEAR }

/** Today, Tomorrow, Next week (the next week start after today) keep a timed schedule's time of day; Clear removes the date. */
fun preset(p: SchedulePreset, s: Schedule, c: ScheduleCtx): Schedule {
    if (p == SchedulePreset.CLEAR) return Schedule.None
    val now = today(c)
    val days = when (p) {
        SchedulePreset.TODAY -> 0L
        SchedulePreset.TOMORROW -> 1L
        else -> ((c.weekStart - now.dayOfWeek.value + 7) % 7).let { if (it == 0) 7L else it.toLong() }
    }
    return pickDay(s, now.plusDays(days), c)
}

/**
 * The instant of the wall time [ldt] in [zone] under Temporal's "earlier" (or "later") disambiguation: an overlap
 * has two instants, a gap shifts the wall time back (earlier) or forward (later) by its length.
 */
private fun disambiguated(ldt: LocalDateTime, zone: ZoneId, earlier: Boolean): Instant {
    val rules = zone.rules
    val offsets = rules.getValidOffsets(ldt)
    if (offsets.size == 1) return ldt.toInstant(offsets[0])
    if (offsets.size == 2) return ldt.toInstant(if (earlier) offsets[0] else offsets[1])
    val t = rules.getTransition(ldt)
    // A gap: the offset after the transition reads the wall time as the earlier instant.
    return ldt.toInstant(if (earlier) t.offsetAfter else t.offsetBefore)
}

private fun wall(day: LocalDate, minute: Int): LocalDateTime =
    LocalDateTime.of(day, LocalTime.MIDNIGHT).plusMinutes(minute.toLong())

/**
 * The schedule moved by keyboard steps on the wall clock of [zone] (M4c A16): [days] moves a timed or all-day schedule
 * by whole days (a timed one keeps its wall times, DST-safe); [minutes] (its sign gives the direction) moves a timed
 * schedule's start to the next quarter-hour line that way, the end moving by the same time (the duration kept). A
 * timed schedule inside one local day stays inside it. Null when nothing moves, or the move is not allowed: no date,
 * minutes on an all-day schedule, or a move off the day. The caller checks [validSchedule] and [sameSchedule].
 */
fun shiftSchedule(s: Schedule, zone: ZoneId, minutes: Int = 0, days: Int = 0): Schedule? {
    if (s == Schedule.None || (days == 0 && minutes == 0)) return null
    if (s is Schedule.AllDay) {
        if (minutes != 0) return null
        val a = parseIsoDate(s.start) ?: return null
        val b = parseIsoDate(s.end) ?: return null
        return allDayOn(a.plusDays(days.toLong()), b.plusDays(days.toLong()))
    }
    s as Schedule.Timed
    val w = wallOf(s, zone)
    var delta = 0
    if (minutes != 0) {
        val line = if (minutes > 0) {
            (Math.floorDiv(w.startMinute, GRID_MIN) + 1) * GRID_MIN
        } else {
            (-Math.floorDiv(-w.startMinute, GRID_MIN) - 1) * GRID_MIN
        }
        delta = line - w.startMinute
    }
    // The wall minute may leave the day (a move across midnight): the date plus the minutes carries over.
    val wallStart = wall(w.startDay.plusDays(days.toLong()), w.startMinute + delta)
    var startAt = atWallTime(w.startDay.plusDays(days.toLong()), w.startMinute + delta, zone)
    if (minutes != 0 && days == 0) {
        // A repeated wall time (the clocks going back) has two instants: take the nearest one in the direction of the step.
        val ahead = { i: Instant -> if (minutes > 0) i.isAfter(s.startAt) else i.isBefore(s.startAt) }
        val near = listOf(true, false)
            .map { disambiguated(wallStart, zone, it) }
            .filter(ahead)
            .sortedWith { a, b -> if (minutes > 0) a.compareTo(b) else b.compareTo(a) }
        startAt = near.firstOrNull() ?: startAt
    }
    // A day move keeps the wall time of the end (an end at midnight stays the end of its day); a minute move keeps the duration.
    val endAt = if (minutes == 0) {
        atWallTime(w.endDay.plusDays(days.toLong()), w.endMinute, zone)
    } else {
        startAt.plus(w.duration)
    }
    val next = Schedule.Timed(startAt, endAt, zone.id)
    if (w.startDay == w.endDay) {
        // Inside one local day the schedule may not leave it; one that already crosses midnight moves freely.
        val r = wallOf(next, zone)
        val day = w.startDay.plusDays(days.toLong())
        if (r.startDay != day || r.endDay != day) return null
    }
    return next
}

/**
 * The schedule moved by exactly [days] whole days and [minutes] on the wall clock of [zone] (a group drag or a rigid
 * offset of several items): no snap to the grid, unlike [shiftSchedule]; a timed one keeps its wall times across a DST
 * change, both ends moved by the same days and minutes (an end at midnight, minute 1440, carries over to the next
 * day's midnight); an all-day one moves by [days] only; null for no date. Writes [zone] as `tz`.
 */
fun offsetSchedule(s: Schedule, zone: ZoneId, days: Int = 0, minutes: Int = 0): Schedule? = when (s) {
    Schedule.None -> null

    is Schedule.AllDay -> {
        val a = parseIsoDate(s.start)
        val b = parseIsoDate(s.end)
        if (a == null || b == null) null else allDayOn(a.plusDays(days.toLong()), b.plusDays(days.toLong()))
    }

    is Schedule.Timed -> {
        val w = wallOf(s, zone)
        Schedule.Timed(
            atWallTime(w.startDay.plusDays(days.toLong()), w.startMinute + minutes, zone),
            atWallTime(w.endDay.plusDays(days.toLong()), w.endMinute + minutes, zone),
            zone.id
        )
    }
}

/** A timed schedule on [day] at [minute] (0-1439) for [durationMin] in [zone] (the keyboard draft's slot); the end may be 24:00. */
fun slotSchedule(day: LocalDate, minute: Int, durationMin: Int, zone: ZoneId): Schedule =
    timedAt(day, minute, Duration.ofMinutes(durationMin.toLong()), zone)

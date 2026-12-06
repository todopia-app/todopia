// Port of web/src/lib/model/repeat.ts (the series: seriesOf, isOccurrence, futureOccurrences, occurrenceSchedule,
// nextStart, seriesToday, occurrenceDayIn) and of server/internal/planner/series/series.go (Of, IsOccurrence, After,
// Start, lastOf)
package com.todopia.model.repeat

import com.todopia.core.atWallTime
import com.todopia.core.epochDayInt
import com.todopia.core.epochDayOfIso
import com.todopia.core.isoOfEpochDay
import com.todopia.core.wallClock
import com.todopia.core.zoneOf
import com.todopia.model.recurrence.Rule
import com.todopia.model.recurrence.addInterval
import com.todopia.model.recurrence.matches
import com.todopia.model.recurrence.nextDate
import com.todopia.model.recurrence.parseRule
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import todopia.sync.v1.RepeatMode as PbRepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

// Repeating series (ADR 0017): the task is the series, its schedule the current occurrence; later occurrences are
// computed (`recurrence` over epoch days on the series' wall clock: the floating dates of an all-day series, `tz` for
// a timed one). An occurrence is named by its date, `YYYY-MM-DD`.

enum class RepeatMode { DUE, COMPLETION }

/** The mode a stored task has (an unspecified mode reads as due). */
fun repeatModeOf(t: Task): RepeatMode =
    if (t.repeat_mode == PbRepeatMode.REPEAT_MODE_COMPLETION) RepeatMode.COMPLETION else RepeatMode.DUE

internal fun isClosedStatus(s: TaskStatus): Boolean =
    s == TaskStatus.TASK_STATUS_DONE || s == TaskStatus.TASK_STATUS_WONT_DO

/** Where a timed series' occurrences start on the wall clock of [zone]: [startMinute], lasting [duration]. */
class TimedShape(val startMinute: Int, val duration: Duration, val tz: String, val zone: ZoneId)

/** Where a schedule sits on its own wall clock. */
internal class Shape(val anchor: Int, val spanDays: Int, val timed: TimedShape?)

/** Where a schedule sits on its own wall clock; null for no date or one that cannot be read. */
internal fun shapeOf(s: Schedule): Shape? = when (s) {
    Schedule.None -> null

    is Schedule.AllDay -> {
        val a = epochDayOfIso(s.start)
        val b = epochDayOfIso(s.end)
        if (a == null || b == null || b < a) null else Shape(a, b - a, null)
    }

    is Schedule.Timed -> {
        val zone = zoneOf(s.tz)
        if (zone == null || !s.endAt.isAfter(s.startAt)) {
            null
        } else {
            val w = wallClock(s.startAt, zone)
            // An end at midnight closes the day before, it does not start the next one.
            val endDay = wallClock(s.endAt.minusNanos(1), zone).day
            Shape(w.day, endDay - w.day, TimedShape(w.minute, Duration.between(s.startAt, s.endAt), s.tz, zone))
        }
    }
}

/** The schedule of the occurrence on [day]: the shape's shifted by whole days, or its wall start minute that day plus the duration. */
internal fun scheduleAt(s: Shape, day: Int): Schedule {
    val timed = s.timed ?: return Schedule.AllDay(isoOfEpochDay(day), isoOfEpochDay(day + s.spanDays))
    val startAt = atWallTime(day, timed.startMinute, timed.zone)
    return Schedule.Timed(startAt, startAt.plus(timed.duration), timed.tz)
}

internal class NextOccurrence(val day: Int, val passed: Int)

/**
 * A repeating task's expansion state. [task] is the series; [anchor] the current occurrence's date (epoch day on the
 * series' wall clock: the floating start date, or the local start date in `tz`); [spanDays] the whole days an
 * occurrence spans after its first; [exdates] the skipped or detached dates; [last] the last allowed occurrence from
 * COUNT (the anchor plus COUNT - 1 rule dates, exdated ones counting) or UNTIL (inclusive), null = no end.
 */
class Series internal constructor(
    val task: Task,
    val rule: Rule,
    val mode: RepeatMode,
    val anchor: Int,
    val spanDays: Int,
    val timed: TimedShape?,
    val exdates: Set<Int>,
    val last: Int?
) {
    internal val shape: Shape get() = Shape(anchor, spanDays, timed)

    private fun within(d: Int) = last == null || d <= last

    /** Whether [day] is an occurrence now: the current one, or (due mode) a rule date after it, not an exdate, within [last]. */
    fun isOccurrence(day: Int): Boolean {
        if (day == anchor) return true
        return mode == RepeatMode.DUE && day > anchor && within(day) && day !in exdates && matches(rule, anchor, day)
    }

    /**
     * The first occurrence strictly after [day]: the anchor when [day] is before it, then (due mode) the rule dates
     * minus exdates, up to [last]; null when none is left (completion mode has the anchor only).
     */
    fun after(day: Int): Int? {
        if (day < anchor) return anchor
        if (mode != RepeatMode.DUE) return null
        // Each exdate skipped is one step; nextDate itself gives up after 1000 periods.
        var n = nextDate(rule, anchor, day)
        while (n != null && within(n)) {
            if (n !in exdates) return n
            n = nextDate(rule, anchor, n)
        }
        return null
    }

    /** Due mode: the occurrence dates (epoch days) in [from]..[to] after the anchor, minus exdates, up to [last]; completion mode: none. */
    fun futureOccurrences(from: Int, to: Int): List<Int> {
        if (mode == RepeatMode.COMPLETION) return emptyList()
        val out = ArrayList<Int>()
        val end = if (last == null) to else minOf(to, last)
        var d = nextDate(rule, anchor, maxOf(anchor, from - 1))
        while (d != null && d <= end) {
            if (d !in exdates) out.add(d)
            d = nextDate(rule, anchor, d)
        }
        return out
    }

    /**
     * The schedule of the occurrence on [day]: the anchor's shifted by whole days (all-day), or the wall start minute
     * in `tz` on that day plus the duration (timed; DST "compatible"). The current occurrence is the task's own schedule.
     */
    fun occurrenceSchedule(day: Int): Schedule = if (day == anchor) scheduleOf(task) else scheduleAt(shape, day)

    /**
     * The date (epoch day) the occurrence on [day] is drawn on in [zone] (the device's): an all-day occurrence's own
     * floating date; a timed one's start instant's local date there.
     */
    fun occurrenceDayIn(day: Int, zone: ZoneId): Int {
        val o = occurrenceSchedule(day)
        return if (o is Schedule.Timed) wallClock(o.startAt, zone).day else day
    }

    /** The first occurrence after [after] (not an exdate, within [last]) and how many rule dates that passes, exdated ones counting. */
    internal fun nextOccurrence(after: Int): NextOccurrence? {
        var passed = 0
        var d = nextDate(rule, anchor, after)
        while (d != null && within(d)) {
            passed++
            if (d !in exdates) return NextOccurrence(d, passed)
            d = nextDate(rule, anchor, d)
        }
        return null
    }

    /**
     * The series' next start after completing / skipping the current occurrence on [today]: due mode the next
     * occurrence after the current one; completion mode [today] plus the interval; null when the series ends
     * (COUNT=1, past UNTIL).
     */
    fun nextStart(today: Int): Int? {
        if (mode == RepeatMode.DUE) return nextOccurrence(anchor)?.day
        if (rule.count == 1) return null
        val d = addInterval(rule, today)
        return if (rule.until != null && d > rule.until.epochDayInt) null else d
    }

    companion object {
        /**
         * A live, not closed (done or won't do), scheduled top-level task with a valid rule (a simple one in
         * completion mode) and a readable schedule (a known zone) as a series; null otherwise.
         */
        fun of(t: Task): Series? {
            if (t.rrule.isEmpty() || t.deleted_at != null || isClosedStatus(t.status) ||
                t.parent_task_id.isNotEmpty()
            ) {
                return null
            }
            val rule = parseRule(t.rrule) ?: return null
            val mode = repeatModeOf(t)
            if (mode == RepeatMode.COMPLETION && !rule.isSimple) return null
            val shape = shapeOf(scheduleOf(t)) ?: return null
            val exdates = HashSet<Int>()
            for (x in t.exdates) epochDayOfIso(x)?.let(exdates::add)
            return Series(
                t,
                rule,
                mode,
                shape.anchor,
                shape.spanDays,
                shape.timed,
                exdates,
                lastOf(rule, mode, shape.anchor)
            )
        }

        private fun lastOf(rule: Rule, mode: RepeatMode, anchor: Int): Int? {
            var last = rule.until?.epochDayInt
            if (rule.count != null) {
                var d = anchor
                if (mode == RepeatMode.DUE) {
                    // The current occurrence plus COUNT - 1 rule dates after it, exdated ones counting.
                    for (i in 1 until rule.count) d = nextDate(rule, anchor, d) ?: break
                }
                // Completion mode: a COUNT above 1 ends the series at some completion, only COUNT=1 here.
                if (mode == RepeatMode.DUE || rule.count == 1) last = minOf(last ?: Int.MAX_VALUE, d)
            }
            return last
        }
    }
}

/** The current occurrence's date, `YYYY-MM-DD`; null for a non-series. */
fun currentOccurrence(t: Task): String? = Series.of(t)?.let { isoOfEpochDay(it.anchor) }

/** Whether [date] names an occurrence of [t] now. */
fun isOccurrence(t: Task, date: String): Boolean {
    val s = Series.of(t) ?: return false
    val d = epochDayOfIso(date) ?: return false
    return s.isOccurrence(d)
}

/**
 * "Today" for a series: the device's date for an all-day series, the date in `tz` for a timed one (epoch day). A zone
 * this device does not know falls back to the device's date (such a task is no series).
 */
fun seriesToday(t: Task, now: Instant, deviceZone: ZoneId): Int {
    if (t.schedule_kind == ScheduleKind.SCHEDULE_KIND_TIMED && t.tz.isNotEmpty()) {
        val zone = zoneOf(t.tz)
        if (zone != null) return wallClock(now, zone).day
    }
    return wallClock(now, deviceZone).day
}

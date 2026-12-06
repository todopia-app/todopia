// No web twin: the Calendar sheet's edits as pure functions (spec 2026-11-25 §5): a drag of the task's body or of one of its
// grips on the timeline, the quick shifts, the day steps and the All day switch. A slot stays inside its day and snaps to the
// calendar's 15-minute grid (GRID_MIN, the step of the calendar's own gestures); a schedule is written by :model's
// transitions, so the sheet and the calendar give the same result for the same move.
package com.todopia.feature.appwidget

import com.todopia.core.atWallTime
import com.todopia.model.schedule.GRID_MIN
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.ScheduleCtx
import com.todopia.model.schedule.setAllDay
import com.todopia.model.schedule.shiftSchedule
import java.time.LocalDate
import java.time.ZoneId
import kotlin.math.roundToInt

/** What a finger holds on the sheet's timeline. */
internal enum class Grip { BODY, START, END }

internal object SheetEdits {
    /**
     * [slot] after a drag of its [grip] by [deltaMin] minutes: the moved edge on the 15-minute grid (rounded to the nearest
     * line), the body keeping its length; never outside the day, never shorter than [GRID_MIN] by a grip.
     */
    fun dragged(slot: Slot, grip: Grip, deltaMin: Float): Slot = when (grip) {
        Grip.BODY -> {
            val start = snap(slot.startMin + deltaMin).coerceIn(0, maxOf(0, DAY_MIN - slot.length))
            Slot(start, start + slot.length)
        }

        // A task already shorter than a quarter at the day's start or end has no room for one: the edge stays at the day's.
        Grip.START -> Slot(snap(slot.startMin + deltaMin).coerceIn(0, maxOf(0, slot.endMin - GRID_MIN)), slot.endMin)

        Grip.END -> Slot(
            slot.startMin,
            snap(slot.endMin + deltaMin).coerceIn(minOf(DAY_MIN, slot.startMin + GRID_MIN), DAY_MIN)
        )
    }

    /** [slot] stretched by [minutes] at its end (the accessibility actions "Longer" / "Shorter"); null when it cannot. */
    fun stretched(slot: Slot, minutes: Int): Slot? {
        val end = slot.endMin + minutes
        return if (end - slot.startMin < GRID_MIN || end > DAY_MIN) null else Slot(slot.startMin, end)
    }

    /**
     * [slot] moved by [minutes]: ±15 moves the start to the next quarter-hour line that way (the calendar's keyboard step,
     * `shiftSchedule`), any other amount moves it exactly; the length is kept; null when it would leave the day.
     */
    fun shifted(slot: Slot, minutes: Int): Slot? {
        val start = if (minutes == GRID_MIN || minutes == -GRID_MIN) {
            if (minutes >
                0
            ) {
                (Math.floorDiv(slot.startMin, GRID_MIN) + 1) * GRID_MIN
            } else {
                -Math.floorDiv(-slot.startMin, GRID_MIN) *
                    GRID_MIN -
                    GRID_MIN
            }
        } else {
            slot.startMin + minutes
        }
        val next = Slot(start, start + slot.length)
        return next.takeIf { it.startMin >= 0 && it.endMin <= DAY_MIN }
    }

    /** The timed schedule of [slot] on [day], written in the device's [zone] (as a calendar drop is). */
    fun scheduleOf(day: LocalDate, slot: Slot, zone: ZoneId): Schedule.Timed =
        Schedule.Timed(atWallTime(day, slot.startMin, zone), atWallTime(day, slot.endMin, zone), zone.id)

    /** [schedule] moved by [days] whole days, its wall times kept (the calendar's `shiftSchedule`); null when it cannot. */
    fun dayStep(schedule: Schedule, zone: ZoneId, days: Int): Schedule? = shiftSchedule(schedule, zone, days = days)

    /**
     * [schedule] moved by [minutes] when it is not a one-day slot (a timed task over midnight): `shiftSchedule`'s exact
     * quarter steps for ±15, else whole quarter steps repeated; null for an all-day schedule or a move that is refused.
     */
    fun shiftedSchedule(schedule: Schedule, zone: ZoneId, minutes: Int): Schedule? {
        if (schedule !is Schedule.Timed) return null
        var s: Schedule = schedule
        val step = if (minutes > 0) GRID_MIN else -GRID_MIN
        repeat(kotlin.math.abs(minutes) / GRID_MIN) { s = shiftSchedule(s, zone, minutes = step) ?: return null }
        return s
    }

    /** The All day switch ([on]): `setAllDay`, the schedule panel's own rule (a timed task off it gets the default length). */
    fun allDay(schedule: Schedule, on: Boolean, ctx: ScheduleCtx): Schedule = setAllDay(schedule, on, ctx)

    /** The nearest line of the 15-minute grid. */
    fun snap(minute: Float): Int = (minute / GRID_MIN).roundToInt() * GRID_MIN
}

// Port of web/src/lib/model/schedule.ts (the `Schedule` value and `scheduleOf`)
package com.todopia.model.schedule

import java.time.Instant
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task

/**
 * The value a task's six schedule fields make. `start` / `end` of an all-day schedule are the inclusive `YYYY-MM-DD`
 * strings as stored; a timed schedule is two instants and the zone it was set in. The rules, transitions and the
 * builder that writes it are in `ScheduleRules.kt`, `ScheduleTransitions.kt`, `ScheduleLabel.kt` and `SetSchedule.kt`.
 */
sealed interface Schedule {
    data object None : Schedule

    data class AllDay(val start: String, val end: String) : Schedule

    data class Timed(val startAt: Instant, val endAt: Instant, val tz: String) : Schedule
}

/** The schedule a task's fields hold; [Schedule.None] without a readable one. */
fun scheduleOf(t: Task): Schedule {
    if (t.schedule_kind == ScheduleKind.SCHEDULE_KIND_ALL_DAY) return Schedule.AllDay(t.start_date, t.end_date)
    val start = t.start_at
    val end = t.end_at
    if (t.schedule_kind == ScheduleKind.SCHEDULE_KIND_TIMED && start != null && end != null) {
        return Schedule.Timed(start, end, t.tz)
    }
    return Schedule.None
}

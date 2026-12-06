// Port of web/src/lib/model/schedule.ts: sameSchedule, validSchedule, SCHEDULE_PATHS, REPEAT_PATHS, NO_REPEAT,
// scheduleFields (as TaskPatch / Task writes)
package com.todopia.model.schedule

import com.todopia.core.epochDayOfIso
import com.todopia.model.mutation.TaskPatch
import todopia.sync.v1.RepeatMode as PbRepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task

private const val MAX_ALL_DAY_DAYS = 366
private const val MAX_TIMED_MS = 14L * 24 * 60 * 60_000

/** The proto paths of the six schedule fields: `schedule_kind` and the five it owns. */
val SCHEDULE_PATHS: List<String> = listOf("schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz")

/** The proto paths of the three repeat fields (ADR 0017). */
val REPEAT_PATHS: List<String> = listOf("rrule", "repeat_mode", "exdates")

/** Equal in every stored field, the zone included. */
fun sameSchedule(a: Schedule, b: Schedule): Boolean = a == b

/** Whether the planner accepts it: all-day `end >= start` at most 366 days apart, timed `end > start` at most 14 days, with a zone. */
fun validSchedule(s: Schedule): Boolean = when (s) {
    Schedule.None -> true

    is Schedule.AllDay -> {
        val a = epochDayOfIso(s.start)
        val b = epochDayOfIso(s.end)
        a != null && b != null && b - a in 0..MAX_ALL_DAY_DAYS
    }

    is Schedule.Timed -> {
        val span = s.endAt.toEpochMilli() - s.startAt.toEpochMilli()
        span in 1..MAX_TIMED_MS && s.tz.isNotEmpty()
    }
}

/** The six schedule fields of [s], the other kind's cleared (write them under [SCHEDULE_PATHS]). */
fun Task.withSchedule(s: Schedule): Task = when (s) {
    Schedule.None -> copy(
        schedule_kind = ScheduleKind.SCHEDULE_KIND_NONE,
        start_date = "",
        end_date = "",
        start_at = null,
        end_at = null,
        tz = ""
    )

    is Schedule.AllDay -> copy(
        schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
        start_date = s.start,
        end_date = s.end,
        start_at = null,
        end_at = null,
        tz = ""
    )

    is Schedule.Timed -> copy(
        schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
        start_date = "",
        end_date = "",
        start_at = s.startAt,
        end_at = s.endAt,
        tz = s.tz
    )
}

/** Writes [s] under [SCHEDULE_PATHS]. */
fun TaskPatch.schedule(s: Schedule) = set(*SCHEDULE_PATHS.toTypedArray()) { withSchedule(s) }

/** The three repeat fields cleared (as `planner.Normalize` leaves an unscheduled task), under [REPEAT_PATHS]. */
fun TaskPatch.noRepeat() = set(*REPEAT_PATHS.toTypedArray()) {
    copy(rrule = "", repeat_mode = PbRepeatMode.REPEAT_MODE_DUE, exdates = emptyList())
}

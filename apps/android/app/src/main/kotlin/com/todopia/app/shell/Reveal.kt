package com.todopia.app.shell

import com.todopia.core.parseIsoDate
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.schedule.wallOf
import com.todopia.model.store.PlannerReader
import java.time.LocalDate
import java.time.ZoneId

/** How far above a revealed timed task's start the calendar's top stands (minutes): its morning in view. */
internal const val REVEAL_LEAD_MIN = 60

/** Where the calendar shows a task: its [day] and, for a timed one, its start [minute] on the wall clock. */
internal data class RevealPlace(val day: LocalDate, val minute: Int?)

/**
 * Where "Show in the calendar" takes the calendar for [taskId]: the [occurrence]'s day for an occurrence of a repeating
 * task (else its schedule's first day), at its start for a timed task; null for a task without a date, gone or deleted.
 */
internal fun revealPlace(reader: PlannerReader, zone: ZoneId, taskId: String, occurrence: String?): RevealPlace? {
    val task = reader.tasks[taskId]?.takeIf { it.deleted_at == null } ?: return null
    val occ = occurrence?.let(::parseIsoDate)
    return when (val s = scheduleOf(task)) {
        Schedule.None -> null
        is Schedule.AllDay -> (occ ?: parseIsoDate(s.start))?.let { RevealPlace(it, null) }
        is Schedule.Timed -> wallOf(s, zone).let { RevealPlace(occ ?: it.startDay, it.startMinute) }
    }
}

// Port of web/src/lib/commands/defs/task.ts `detachStep`, `occurrenceChange`, `dateRefused`, `scheduleChange`,
// `leavingBacklog`: the pieces the schedule and repeat commands share.
package com.todopia.appmands

import com.todopia.model.backlog.fromBacklog
import com.todopia.model.repeat.Series
import com.todopia.model.repeat.detachOccurrenceMutations
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.sameSchedule
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.schedule.validSchedule
import com.todopia.model.store.PlannerReader
import com.todopia.model.task.isNote
import todopia.sync.v1.Mutation
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/** A detach's mutations and the task that holds the occurrence afterwards (the copy, or the series at its last one). */
internal class DetachStep(val mutations: List<Mutation>, val holder: String)

/** A14: the occurrence [date] of [t] detached into a to-do copy at [schedule] (default its own) with a fresh id. */
internal fun CommandContext.detachStep(
    t: Task,
    date: String?,
    schedule: Schedule? = null,
    headerSortKey: String = ""
): DetachStep? {
    val copyId = idGen()
    val ms = detachOccurrenceMutations(
        reader,
        t,
        seriesDay(t),
        copyId,
        uuidv5,
        date,
        schedule,
        defaults,
        headerSortKey
    ) ?: return null
    return DetachStep(ms, if (creates(ms, copyId)) copyId else t.id)
}

/** A series and the schedule its occurrence takes. */
internal class OccurrenceChange(val t: Task, val next: Schedule)

/** The occurrence's schedule after [change] (A14: a gesture, a preset), when it is a valid, different date. */
internal fun CommandContext.occurrenceChange(
    id: String,
    occurrence: String,
    change: (current: Schedule) -> Schedule?
): OccurrenceChange? {
    val t = liveSubject(id, occurrence) ?: return null
    val s = Series.of(t) ?: return null
    val current = s.occurrenceSchedule(epochDayOf(occurrence))
    val next = change(current) ?: return null
    return if (next != Schedule.None && validSchedule(next) && !sameSchedule(current, next)) {
        OccurrenceChange(t, next)
    } else {
        null
    }
}

/** The detach by a schedule change (each its own step, A14); the selection follows to the holder (A21). */
internal fun CommandContext.detachTo(c: OccurrenceChange, date: String): CommandResult? =
    detachStep(c.t, date, c.next)?.let { CommandResult.Data(it.mutations, info = Detached(it.holder)) }

/**
 * C4 (with A14): a backlog subtask of a backlog parent cannot leave alone, so it takes no date: its parent moves out
 * first.
 */
internal fun CommandContext.dateRefused(t: Task, next: Schedule): Boolean {
    if (t.status != TaskStatus.TASK_STATUS_BACKLOG || next == Schedule.None || t.parent_task_id.isEmpty()) return false
    return reader.tasks[t.parent_task_id]?.status == TaskStatus.TASK_STATUS_BACKLOG
}

/** The task when [schedule] is a valid, different date it may take (a session given; never a note). */
internal fun CommandContext.scheduleChange(id: String, schedule: Schedule, session: String): Task? =
    liveTask(id)?.takeIf {
        !it.isNote && session.isNotEmpty() && validSchedule(schedule) && !sameSchedule(scheduleOf(it), schedule) &&
            !dateRefused(it, schedule)
    }

/** A15: a backlog task given a date takes its backlog descendants out too (its own status is in `setSchedule`'s UPDATE). */
internal fun leavingBacklog(r: PlannerReader, t: Task, next: Schedule): List<Mutation> =
    if (t.status == TaskStatus.TASK_STATUS_BACKLOG && next != Schedule.None) {
        fromBacklog(r, t, includeSelf = false)
    } else {
        emptyList()
    }

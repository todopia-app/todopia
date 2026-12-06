// Port of web/src/lib/model/note.ts (the notes invariant's builder) and of web/src/lib/commands/convert-step.ts (the
// per-task mutations of Convert to note / Convert to task). ADR 0030.
package com.todopia.model.note

import com.todopia.model.backlog.fromBacklog
import com.todopia.model.mutation.TaskPatch
import com.todopia.model.mutation.updateTask
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.noRepeat
import com.todopia.model.schedule.schedule
import com.todopia.model.store.PlannerReader
import com.todopia.model.subtasks.reopenUnder
import todopia.sync.v1.Mutation
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/**
 * The notes invariant as one UPDATE's writes: `status` NOTE, and every field a note cannot have cleared - the schedule
 * as `setSchedule` clears it, the repeat, the reminders, the priority and the header key - each only when it differs
 * from [t], so undo restores exactly what the conversion took. `completed_at` is server-written: never masked (the
 * server clears it for a note).
 */
fun noteFields(t: Task): TaskPatch.() -> Unit = {
    set("status") { copy(status = TaskStatus.TASK_STATUS_NOTE) }
    if (t.schedule_kind == ScheduleKind.SCHEDULE_KIND_ALL_DAY || t.schedule_kind == ScheduleKind.SCHEDULE_KIND_TIMED) {
        schedule(Schedule.None)
    }
    if (t.rrule.isNotEmpty() || t.exdates.isNotEmpty()) noRepeat()
    if (t.reminders.isNotEmpty()) set("reminders") { copy(reminders = emptyList()) }
    if (t.priority != 0) set("priority") { copy(priority = 0) }
    if (t.header_sort_key.isNotEmpty()) set("header_sort_key") { copy(header_sort_key = "") }
}

/**
 * Convert to note, one task (a series acts as its series): its [noteFields], and a backlog task's backlog subtree
 * leaves the backlog with it, so no backlog task is left under a note. A set step applies these one task at a time on
 * a projection.
 */
fun convertToNote(r: PlannerReader, t: Task): List<Mutation> = listOf(updateTask(t, noteFields(t))) +
    if (t.status == TaskStatus.TASK_STATUS_BACKLOG) fromBacklog(r, t, includeSelf = false) else emptyList()

/**
 * Convert to task, one note: to-do, or backlog under a backlog parent (`reopenUnder`: a done parent chain above it
 * reopens, like every path that makes an open task there).
 */
fun convertToTask(r: PlannerReader, t: Task): List<Mutation> {
    val up = reopenUnder(r, t.parent_task_id.ifEmpty { null })
    return listOf(updateTask(t) { set("status") { copy(status = up.status) } }) + up.mutations
}

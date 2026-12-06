// Port of web/src/lib/model/schedule.ts `setSchedule`
package com.todopia.model.schedule

import com.todopia.model.mutation.updateTask
import com.todopia.model.reminders.NO_DEFAULTS
import com.todopia.model.reminders.ReminderDefaults
import com.todopia.model.reminders.remindersFor
import com.todopia.model.reminders.toPb
import todopia.sync.v1.Mutation
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/**
 * One UPDATE masking `schedule_kind` and the five schedule fields (the other kind's cleared); a backlog task given a
 * date also becomes to-do (mirrors `planner.Normalize`), and a repeating task losing its date loses its repeat in the
 * same UPDATE (written explicitly, so undo restores it). A new date of a series moves its start and keeps the rule.
 * The reminders follow [remindersFor] with the user's defaults [d] (masked only when it writes them). Null when
 * unchanged. The caller checks [validSchedule].
 */
fun setSchedule(t: Task, s: Schedule, d: ReminderDefaults = NO_DEFAULTS): Mutation? {
    if (sameSchedule(scheduleOf(t), s)) return null
    return updateTask(t) {
        schedule(s)
        if (t.status == TaskStatus.TASK_STATUS_BACKLOG && s != Schedule.None) {
            set("status") { copy(status = TaskStatus.TASK_STATUS_TODO) }
        }
        if (s == Schedule.None && t.rrule.isNotEmpty()) noRepeat()
        remindersFor(t, s, d)?.let { r -> set("reminders") { copy(reminders = toPb(r)) } }
    }
}

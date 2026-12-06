package com.todopia.app.wiring

import com.todopia.model.reminders.Fire
import com.todopia.model.reminders.ReminderFires
import com.todopia.sync.accessOf
import java.time.Instant
import java.time.ZoneId
import todopia.sync.v1.Entitlement
import todopia.sync.v1.Task

/**
 * The next fire of every reminder of [tasks] after [now] (the reminder hook's answer), or none while the account cannot
 * edit at [now] (billing spec §5.4: local reminders are not scheduled; an empty answer cancels the alarm), and none due
 * when the account could no longer edit (at or after `access_until`): an alarm armed before the end must not post after
 * it, when the app is not running to ask again. The session asks again when access returns or the row changes
 * (`PlannerSession`), so they come back without a restart.
 */
internal fun reminderFires(tasks: Collection<Task>, entitlement: Entitlement?, zone: ZoneId, now: Instant): List<Fire> {
    if (!accessOf(entitlement, now).canEdit) return emptyList()
    return tasks.flatMap { ReminderFires.next(it, zone, now) }.filter { accessOf(entitlement, it.fireAt).canEdit }
}

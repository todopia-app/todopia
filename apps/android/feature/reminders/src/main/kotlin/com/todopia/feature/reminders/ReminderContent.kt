// No web twin: what a notification shows and carries, built once so that a snooze can re-post it without the store.
package com.todopia.feature.reminders

import android.content.Intent

/**
 * A posted reminder: the stable [tag] (`task:<id>:<occ>`, a re-post replaces), the [title] ("<task> · <when>"), the list
 * name as [body], and the task and occurrence a tap opens.
 */
internal data class ReminderContent(
    val tag: String,
    val title: String,
    val body: String?,
    val taskId: String,
    val occurrence: String?
) {
    fun putInto(intent: Intent): Intent = intent
        .putExtra(ReminderIntents.EXTRA_TITLE, title)
        .putExtra(ReminderIntents.EXTRA_BODY, body)
        .putExtra(ReminderIntents.EXTRA_TASK_ID, taskId)
        .putExtra(ReminderIntents.EXTRA_OCCURRENCE, occurrence)

    companion object {
        /** The content an intent built by [putInto] carries, null when it names no task. */
        fun from(intent: Intent): ReminderContent? {
            val taskId = intent.getStringExtra(ReminderIntents.EXTRA_TASK_ID) ?: return null
            val occurrence = intent.getStringExtra(ReminderIntents.EXTRA_OCCURRENCE)
            return ReminderContent(
                tag = ReminderIntents.tagOf(taskId, occurrence),
                title = intent.getStringExtra(ReminderIntents.EXTRA_TITLE).orEmpty(),
                body = intent.getStringExtra(ReminderIntents.EXTRA_BODY),
                taskId = taskId,
                occurrence = occurrence
            )
        }
    }
}

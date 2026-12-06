// No web twin: the intents of the reminders. The open action and its extras are the widgets' own strings
// (`WidgetIntents`), so the app's one deep-link parser reads both (web: `notificationclick` in `web/src/sw`).
package com.todopia.feature.reminders

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.todopia.model.reminders.Fire

/** What a notification's tap sends, and what the app must handle. */
object ReminderIntents {
    /**
     * Open a task: [EXTRA_TASK_ID] and, for an occurrence of a due-mode repeating task, [EXTRA_OCCURRENCE] (`YYYY-MM-DD`).
     * Delivered to the app's launcher activity (explicit component, flags `NEW_TASK | SINGLE_TOP`), like the widgets'.
     */
    const val ACTION_OPEN_TASK = "com.todopia.action.OPEN_TASK"

    const val EXTRA_TASK_ID = "com.todopia.extra.TASK_ID"
    const val EXTRA_OCCURRENCE = "com.todopia.extra.OCCURRENCE"

    // The notification's own buttons and alarms, to ReminderReceiver.
    internal const val ACTION_FIRE = "com.todopia.reminders.action.FIRE"
    internal const val ACTION_COMPLETE = "com.todopia.reminders.action.COMPLETE"
    internal const val ACTION_SNOOZE = "com.todopia.reminders.action.SNOOZE"
    internal const val ACTION_SNOOZE_DUE = "com.todopia.reminders.action.SNOOZE_DUE"

    internal const val EXTRA_TITLE = "com.todopia.reminders.extra.TITLE"
    internal const val EXTRA_BODY = "com.todopia.reminders.extra.BODY"

    /** The stable notification tag of a task's occurrence, the web's `task:<id>:<occ>` (`occ` empty unless a due series). */
    internal fun tagOf(fire: Fire): String =
        tagOf(fire.taskId, if (fire.dueSeries) fire.occurrence.toString() else null)

    internal fun tagOf(taskId: String, occurrence: String?): String = "task:$taskId:${occurrence.orEmpty()}"

    /** The data URI that tells one task's pending intents from another's (an extra does not make a pending intent differ). */
    internal fun dataOf(tag: String): Uri =
        Uri.Builder().scheme("todopia").authority("reminder").appendPath(tag).build()

    /**
     * The intent for the activity behind the app's launcher entry that opens the task, null extras left out. The entry is
     * an alias that changes with the app icon (app icons spec §5), so a posted notification names its target, which stays.
     */
    internal fun openTask(context: Context, taskId: String, occurrence: String?): Intent {
        val pm = context.packageManager
        val launcher = pm.getLaunchIntentForPackage(context.packageName)?.component?.let { entry ->
            val target = pm.getActivityInfo(entry, 0).targetActivity
            if (target != null) ComponentName(entry.packageName, target) else entry
        }
        val intent = Intent(ACTION_OPEN_TASK)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .setData(dataOf(tagOf(taskId, occurrence)))
            .putExtra(EXTRA_TASK_ID, taskId)
        if (occurrence != null) intent.putExtra(EXTRA_OCCURRENCE, occurrence)
        return if (launcher != null) intent.setComponent(launcher) else intent.setPackage(context.packageName)
    }

    /** An intent for [ReminderReceiver]. */
    internal fun toReceiver(context: Context, action: String): Intent =
        Intent(action).setComponent(ComponentName(context, ReminderReceiver::class.java))
}

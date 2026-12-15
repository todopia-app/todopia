// Port of web/src/sw/notification.ts (`notificationOf`): the notification a reminder shows. The web's `tag` is the id here
// (a re-post replaces), its `data` is the tap's intent, its `renotify` is a notification that alerts again.
package com.todopia.feature.reminders

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.PendingIntentCompat
import com.todopia.core.Clock
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

/**
 * Builds and posts the reminders' notifications, in the device's zone and locale and the user's clock style (the synced
 * `time_format`, as the web's push). Main thread.
 */
internal class ReminderNotifier(
    private val context: Context,
    private val clock: Clock,
    private val zone: () -> ZoneId,
    private val locale: () -> Locale = { context.resources.configuration.locales[0] }
) {
    private val words: ReminderWords
        get() = ReminderWords(
            today = context.getString(R.string.reminder_today),
            tomorrow = context.getString(R.string.reminder_tomorrow),
            untitled = context.getString(R.string.reminder_untitled)
        )

    /**
     * What the stored fire's notification shows at [now]: the live task's words when [info] knows it and the live clock
     * style when [hour12] is known, else the stored ones.
     */
    fun contentOf(stored: StoredFire, info: TaskInfo?, hour12: Boolean?, now: Instant): ReminderContent {
        val fire = stored.fire
        val whenLabel = ReminderText.whenLabel(fire.start, now, zone(), hour12 ?: stored.hour12, locale(), words)
        val occurrence = if (fire.dueSeries) fire.occurrence.toString() else null
        return ReminderContent(
            tag = ReminderIntents.tagOf(fire),
            title = ReminderText.title(info?.title ?: stored.title, whenLabel, words),
            body = (if (info != null) info.listName else stored.list)?.takeIf { it.isNotEmpty() },
            taskId = fire.taskId,
            occurrence = occurrence
        )
    }

    /** Posts [content]; false when the user has notifications off (nothing is posted). */
    @SuppressLint("MissingPermission") // notificationsEnabled() is the permission check
    fun post(content: ReminderContent): Boolean {
        if (!ReminderPermissions.notificationsEnabled(context)) return false
        ensureChannel()
        NotificationManagerCompat.from(context).notify(content.tag, NOTIFICATION_ID, build(content))
        return true
    }

    fun cancel(tag: String) = NotificationManagerCompat.from(context).cancel(tag, NOTIFICATION_ID)

    /** Cancels every reminder that is showing (sign-out). */
    fun cancelAll() {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.activeNotifications.filter {
            it.tag?.startsWith(TAG_PREFIX) == true
        }.forEach { manager.cancel(it.tag, it.id) }
    }

    private fun ensureChannel() {
        val channel = NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.reminders_channel_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = context.getString(R.string.reminders_channel_description)
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        }
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun build(c: ReminderContent): Notification {
        val public = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_reminder)
            .setContentTitle(context.getString(R.string.reminder_public_title))
            .build()
        val data = ReminderIntents.dataOf(c.tag)
        val complete = ReminderIntents.toReceiver(
            context,
            ReminderIntents.ACTION_COMPLETE
        ).setData(data).also(c::putInto)
        val snooze = ReminderIntents.toReceiver(context, ReminderIntents.ACTION_SNOOZE).setData(data).also(c::putInto)
        return NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_reminder)
            .setContentTitle(c.title)
            .apply { c.body?.let(::setContentText) }
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(public)
            .setAutoCancel(true)
            .setContentIntent(
                pending(
                    PendingIntentCompat::getActivity,
                    OPEN_REQUEST,
                    ReminderIntents.openTask(context, c.taskId, c.occurrence)
                )
            )
            .addAction(
                0,
                context.getString(R.string.reminder_action_complete),
                pending(PendingIntentCompat::getBroadcast, COMPLETE_REQUEST, complete)
            )
            .addAction(
                0,
                context.getString(R.string.reminder_action_snooze),
                pending(PendingIntentCompat::getBroadcast, SNOOZE_REQUEST, snooze)
            )
            .build()
    }

    private fun pending(
        make: (Context, Int, android.content.Intent, Int, Boolean) -> PendingIntent?,
        requestCode: Int,
        intent: android.content.Intent
    ): PendingIntent = requireNotNull(make(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT, false))

    companion object {
        const val CHANNEL_ID = "reminders"
        private const val NOTIFICATION_ID = 0
        internal const val TAG_PREFIX = "task:"
        private const val OPEN_REQUEST = 10
        private const val COMPLETE_REQUEST = 11
        private const val SNOOZE_REQUEST = 12
    }
}

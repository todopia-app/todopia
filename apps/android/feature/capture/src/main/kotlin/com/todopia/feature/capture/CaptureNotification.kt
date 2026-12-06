package com.todopia.feature.capture

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.edit

/**
 * The optional ongoing "New task" notification (off by default): a tap on the lock screen opens the capture window.
 * It shows no user data, so it is public on the lock screen.
 */
object CaptureNotification {
    private const val KEY_ENABLED = "notification_enabled"
    internal const val CHANNEL_ID = "capture"
    internal const val NOTIFICATION_ID = 0x4450
    private const val REQUEST_CODE = 2

    fun isEnabled(context: Context): Boolean = CapturePrefs.of(context).getBoolean(KEY_ENABLED, false)

    /**
     * Posts or cancels the notification and remembers the choice (it is re-posted after a reboot or an update).
     * Enabling returns false, and changes nothing, when notifications are not allowed: the app asks for
     * POST_NOTIFICATIONS first (API 33+).
     */
    fun setEnabled(context: Context, enabled: Boolean): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return false
        if (!enabled) {
            CapturePrefs.of(context).edit { putBoolean(KEY_ENABLED, false) }
            manager.cancel(NOTIFICATION_ID)
            return true
        }
        if (!manager.areNotificationsEnabled()) return false
        CapturePrefs.of(context).edit { putBoolean(KEY_ENABLED, true) }
        post(context, manager)
        return true
    }

    /** Re-posts after a boot or an app update when it is enabled (a no-op otherwise or when not allowed). */
    internal fun restore(context: Context) {
        if (!isEnabled(context)) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (manager.areNotificationsEnabled()) post(context, manager)
    }

    private fun post(context: Context, manager: NotificationManager) {
        val channel = NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.notification_channel),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = context.getString(R.string.notification_channel_description)
            setShowBadge(false)
            setSound(null, null)
            enableVibration(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        manager.createNotificationChannel(channel)
        val notification = Notification.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_capture_notification)
            .setContentTitle(context.getString(R.string.notification_title))
            .setContentText(context.getString(R.string.notification_text))
            .setContentIntent(CaptureIntents.pending(context, REQUEST_CODE))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .build()
        manager.notify(NOTIFICATION_ID, notification)
    }
}

/** Re-posts the ongoing notification after a reboot or an app update. */
class CaptureBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> CaptureNotification.restore(context)
        }
    }
}

// No web twin: what the platform asks before reminders can work (spec §11). The app asks the user; this only looks.
package com.todopia.feature.reminders

import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

object ReminderPermissions {
    /** `Manifest.permission.POST_NOTIFICATIONS` (API 33+), the runtime permission to request, for an activity-result launcher. */
    const val NOTIFICATION_PERMISSION = "android.permission.POST_NOTIFICATIONS"

    /** True when the app must still ask for `POST_NOTIFICATIONS` (API 33+, not granted): ask when the first reminder is set. */
    fun needsNotificationPermission(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, NOTIFICATION_PERMISSION) != PackageManager.PERMISSION_GRANTED

    /** Whether notifications can show at all (the permission, and the user's switch for the app). */
    fun notificationsEnabled(context: Context): Boolean = !needsNotificationPermission(context) &&
        NotificationManagerCompat.from(context).areNotificationsEnabled()

    /** Whether an alarm can fire at its exact time: always before API 31, then only with the `SCHEDULE_EXACT_ALARM` grant. */
    fun canScheduleExact(context: Context): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
        context.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()

    /**
     * The settings screen where the user grants exact alarms to this app (API 31+); below that, the app's own details
     * screen (nothing to grant). Start it with `startActivity`.
     */
    fun exactAlarmSettingsIntent(context: Context): Intent {
        val app = Uri.fromParts("package", context.packageName, null)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, app)
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app)
        }
    }
}

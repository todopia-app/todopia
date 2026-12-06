// No web twin: re-arms the alarm after the device forgot it (spec §11). The web's server queue needs no such thing.
package com.todopia.feature.reminders

import android.app.AlarmManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * A boot, an app update, a clock or zone change, or the exact-alarm grant changing (API 31+: the user turned it on or
 * off in settings; a revoked grant also drops the app's exact alarms): an alarm does not survive a reboot, and a changed
 * clock moves what is due. Delivers what the device missed (within the hour), then asks the app to recompute when it can, else re-arms from
 * the stored fires. Not exported: the system's protected broadcasts reach it.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED -> Unit

            else -> return
        }
        val wiring = Reminders.wiring(context)
        val pending: PendingResult? = goAsync()
        wiring.scope.launch {
            try {
                withTimeoutOrNull(BUDGET_MS) { wiring.engine.onWake() }
            } finally {
                pending?.finish()
            }
        }
    }

    private companion object {
        const val BUDGET_MS = 9_000L
    }
}

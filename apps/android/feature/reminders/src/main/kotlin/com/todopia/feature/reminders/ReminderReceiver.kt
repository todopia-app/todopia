// No web twin: the alarm and the notification's buttons (web: `push` and `notificationclick` in web/src/sw).
package com.todopia.feature.reminders

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The alarm (deliver what is due, re-arm), a notification's Complete and Snooze 10 min, and a snooze's own alarm. Not
 * exported: only this app's pending intents send these.
 */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val wiring = Reminders.wiring(context)
        val content = ReminderContent.from(intent)
        val pending: PendingResult? = goAsync()
        wiring.scope.launch {
            try {
                withTimeoutOrNull(BUDGET_MS) {
                    when (action) {
                        ReminderIntents.ACTION_FIRE -> wiring.engine.onWake()
                        ReminderIntents.ACTION_COMPLETE -> content?.let { wiring.engine.complete(it) }
                        ReminderIntents.ACTION_SNOOZE -> content?.let { wiring.engine.snooze(it) }
                        ReminderIntents.ACTION_SNOOZE_DUE -> content?.let { wiring.engine.onSnoozeDue(it) }
                    }
                }
            } finally {
                pending?.finish()
            }
        }
    }

    private companion object {
        const val BUDGET_MS = 9_000L
    }
}

// No web twin: the target of the collections' pending-intent template. A collection takes one template and a row has two
// kinds of taps, so the template opens this invisible activity and the row's fill-in intent says which (the way Glance
// does it): open a task or a day in the app, open the Calendar widget's sheet, or send a toggle or a view change to
// [WidgetActionReceiver]. It finishes in onCreate.
package com.todopia.feature.appwidget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.os.Bundle

/** Forwards a row's tap; shows nothing. Not exported: only the widgets' own pending intent starts it. */
class WidgetTrampolineActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        forward()
        finish()
    }

    private fun forward() {
        val taskId = intent.getStringExtra(WidgetIntents.FILL_TASK)
        val occurrence = intent.getStringExtra(WidgetIntents.FILL_OCCURRENCE)
        val op = intent.getStringExtra(WidgetIntents.EXTRA_OP)
        WidgetLog.i("tap op=$op task=$taskId occurrence=$occurrence")
        when (op) {
            WidgetIntents.OP_OPEN_TASK -> if (taskId !=
                null
            ) {
                startActivity(WidgetIntents.openTask(this, taskId, occurrence))
            }

            WidgetIntents.OP_OPEN_DAY -> {
                val day = intent.getStringExtra(WidgetIntents.FILL_DAY)
                if (day != null) startActivity(WidgetIntents.openDay(this, day))
            }

            WidgetIntents.OP_EDIT, WidgetIntents.OP_CREATE -> SheetSeed.from(intent)?.let {
                startActivity(WidgetIntents.sheet(this, it))
            }

            WidgetIntents.OP_EARLIER -> {
                val id = intent.getIntExtra(WidgetIntents.FILL_WIDGET, AppWidgetManager.INVALID_APPWIDGET_ID)
                if (id != AppWidgetManager.INVALID_APPWIDGET_ID) sendBroadcast(WidgetIntents.earlierBroadcast(this, id))
            }

            WidgetIntents.OP_TOGGLE -> if (taskId != null) {
                // The launcher's check response (API 31+) adds EXTRA_CHECKED; the row's own ask is the fallback.
                val asked = intent.getBooleanExtra(WidgetIntents.FILL_DONE, true)
                val done = intent.getBooleanExtra(WidgetIntents.EXTRA_CHECKED, asked)
                sendBroadcast(WidgetIntents.toggleBroadcast(this, taskId, occurrence, done))
            }
        }
    }
}

// No web twin: what a widget's taps change (spec §9 "Interaction", spec 2026-11-25 §3.1). A checkbox: a row's tap reaches
// [WidgetTrampolineActivity], which sends the toggle here (a Calendar bar's box sends it directly); the receiver runs the
// command through the app's [WidgetActions] and re-renders at once. A Calendar widget's header buttons and its "Earlier" row
// change that widget's view state ([WidgetState], its day count) and re-render it.
package com.todopia.feature.appwidget

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import com.todopia.core.Clock
import com.todopia.core.Faults
import com.todopia.core.wallClock
import java.time.ZoneId
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** Completes or reopens a task, or changes a Calendar widget's view. Not exported: only this app's intents reach it. */
class WidgetActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            WidgetIntents.ACTION_TOGGLE -> toggle(context, intent)
            in WidgetIntents.VIEW_ACTIONS -> view(context, intent)
        }
    }

    private fun toggle(context: Context, intent: Intent) {
        val taskId = intent.getStringExtra(WidgetIntents.EXTRA_TASK_ID)
        val wiring = WidgetHost.current()
        if (taskId == null || wiring == null) return
        val occurrence = intent.getStringExtra(WidgetIntents.EXTRA_OCCURRENCE)
        // A bar's API 31 check response adds the new state; the intent's own ask is the fallback.
        val done = intent.getBooleanExtra(
            WidgetIntents.EXTRA_CHECKED,
            intent.getBooleanExtra(WidgetIntents.EXTRA_DONE, true)
        )
        val pending: PendingResult? = goAsync()
        val app = context.applicationContext
        WidgetLog.i("toggle task=$taskId occurrence=$occurrence done=$done")
        wiring.scope.launch {
            try {
                val started = WidgetLog.now()
                withTimeoutOrNull(BUDGET_MS) {
                    if (wiring.actions.canEdit()) {
                        wiring.actions.toggleDone(taskId, occurrence, done)
                    } else {
                        // Editing paused (billing spec §5.4): a word instead of a box that silently springs back.
                        WidgetLog.i("toggle task=$taskId refused: editing is paused")
                        paused(app)
                    }
                    WidgetUpdater.updateNow(app)
                } ?: WidgetLog.w("toggle task=$taskId ran past the receiver's budget")
                WidgetLog.i("toggle task=$taskId took ${WidgetLog.ms(started)}ms")
            } catch (e: RuntimeException) {
                // A command that failed leaves the task as it was; the update below puts the widget back in step.
                Faults.report("${WidgetHost.AREA}.toggle", e)
                WidgetUpdater.updateNow(app)
            } finally {
                pending?.finish()
            }
        }
    }

    /** The paused notice as a toast, on the main thread (a widget has no room for a line of its own). */
    private fun paused(context: Context) {
        Handler(Looper.getMainLooper()).post {
            Toast.makeText(context, context.getString(R.string.sheet_editing_paused), Toast.LENGTH_LONG).show()
        }
    }

    /** A view change is local to the widget: it is saved here, synchronously, and the widget is redrawn. */
    private fun view(context: Context, intent: Intent) {
        val id = intent.getIntExtra(WidgetIntents.EXTRA_WIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return
        val delta = intent.getIntExtra(WidgetIntents.EXTRA_DELTA, 0)
        WidgetLog.i("view ${intent.action?.substringAfterLast('.')} id=$id delta=$delta")
        val today = wallClock((WidgetHost.current()?.clock ?: Clock.System).now(), ZoneId.systemDefault()).day
        val states = WidgetStateStore(context)
        val state = states.load(id)
        when (intent.action) {
            WidgetIntents.ACTION_PAGE -> states.save(id, state.paged(delta, today))

            WidgetIntents.ACTION_TODAY -> states.save(id, state.home())

            WidgetIntents.ACTION_EARLIER -> states.save(id, state.withEarlier(true, today))

            WidgetIntents.ACTION_CYCLE_DAYS -> {
                val configs = WidgetConfigStore(context)
                configs.save(id, configs.load(id, WidgetKind.CALENDAR).copy(days = delta))
            }
        }
        WidgetUpdater.updateFromReceiver(context, setOf(id), goAsync())
    }

    private companion object {
        const val BUDGET_MS = 9_000L
    }
}

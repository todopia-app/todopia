package com.todopia.app.smoke

import android.app.Activity
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import com.todopia.app.MainActivity
import com.todopia.app.R
import com.todopia.feature.appwidget.R as WidgetR
import com.todopia.feature.appwidget.WidgetIntents
import java.time.LocalDate
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertTrue
import org.junit.Test

/** What happens outside the shell's screens: rotation, the lock-screen capture window, the widgets and their sheet. */
class DeviceSmokeTest : SmokeTest() {
    @Test
    fun landscapeShowsThePanelThatResizesAndHidesThenPortraitAgain() {
        rotate(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE)
        tag(TAG_CALENDAR)
        tag(TAG_TASKS)
        val grip = tag(TAG_PANEL_GRIP)
        grip.performTouchInput {
            down(center)
            repeat(10) { moveBy(androidx.compose.ui.geometry.Offset(-12f, 0f)) }
            up()
        }
        rule.waitForIdle()
        desc(s(R.string.tasks_panel_hide)).performClick()
        desc(s(R.string.tasks_panel_show)).performClick()
        desc(s(R.string.tasks_panel_hide))
        tag(TAG_TASKS)
        rotate(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT)
        desc(s(R.string.tab_tasks))
        rule.activityRule.scenario.onActivity { it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }
    }

    @Test
    fun theCaptureWindowOpensAndSavesATaskThatReachesTheApp() {
        val title = "Smoke capture ${System.currentTimeMillis() % 100_000}"
        val intent = Intent("com.todopia.action.CAPTURE")
            .setClassName(context, "com.todopia.feature.capture.CaptureActivity")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ActivityScenario.launch<Activity>(intent).use { capture ->
            capture.onActivity { a ->
                val input = a.findViewById<EditText>(com.todopia.feature.capture.R.id.capture_input)
                input.setText(title)
                input.onEditorAction(EditorInfo.IME_ACTION_DONE)
            }
            rule.waitUntil(WAIT_MS) { capture.state == Lifecycle.State.DESTROYED }
        }
        // Back in the app, the captured task is drained into the store: Search finds it.
        backInTheAppSearchFinds(title)
    }

    @Test
    fun theCalendarWidgetsSheetAddsATaskAtAnHourThatReachesTheApp() {
        // The seeder trashes the "Smoke capture…" titles on the next run.
        val title = "Smoke capture widget ${System.currentTimeMillis() % 100_000}"
        // What a Calendar widget's empty hour opens: the sheet adding a task today at 10:00.
        val intent = WidgetIntents.newTaskSheet(context, LocalDate.now().toString(), hour = 10)
        ActivityScenario.launch<Activity>(intent).use { sheet ->
            waitFor(hasSetTextAction() and hasText(s(WidgetR.string.sheet_new_title))).performTextInput(title)
            // The draft moves before it is added (the sheet's own edit, no write), then Add writes it once.
            waitFor(hasText(s(WidgetR.string.sheet_plus_quarter)) and hasClickAction()).performClick()
            waitFor(hasText(s(WidgetR.string.sheet_add)) and hasClickAction()).performClick()
            rule.waitUntil(WAIT_MS) { sheet.state == Lifecycle.State.DESTROYED }
        }
        backInTheAppSearchFinds(title)
    }

    @Test
    fun aWidgetUpdateBroadcastDrawsEveryWidget() {
        val manager = AppWidgetManager.getInstance(context)
        val providers = manager.getInstalledProvidersForPackage(context.packageName, null)
        assertTrue("the app declares widgets", providers.isNotEmpty())
        val host = AppWidgetHost(context, WIDGET_HOST)
        // A bound id makes the provider really draw (scripts/android-smoke.sh grants the bind permission); without it
        // the update still runs the provider's code.
        val ids = providers.associateWith { p ->
            host.allocateAppWidgetId().also { id -> runCatching { manager.bindAppWidgetIdIfAllowed(id, p.provider) } }
        }
        try {
            for ((p, id) in ids) {
                val done = CountDownLatch(1)
                val update = Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
                    .setComponent(p.provider)
                    .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, intArrayOf(id))
                context.sendOrderedBroadcast(
                    update,
                    null,
                    object : BroadcastReceiver() {
                        override fun onReceive(c: Context, i: Intent) = done.countDown()
                    },
                    null,
                    Activity.RESULT_OK,
                    null,
                    null
                )
                assertTrue(
                    "${p.provider.shortClassName} handled the update",
                    done.await(WIDGET_WAIT_S, TimeUnit.SECONDS)
                )
            }
            rule.waitForIdle()
            desc(s(R.string.new_task))
        } finally {
            ids.values.forEach(host::deleteAppWidgetId)
        }
    }

    /** Brings the app back to the front and finds [title] through the Tasks screen's Search. */
    private fun backInTheAppSearchFinds(title: String) {
        context.startActivity(
            Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        )
        openTasks()
        desc(s(com.todopia.feature.tasks.R.string.tasks_search)).performClick()
        waitFor(hasContentDescription(s(com.todopia.feature.search.R.string.search_field)) and hasSetTextAction())
            .performTextInput(title)
        waitFor(hasText(title) and hasClickAction(), STARTUP_MS)
    }

    private companion object {
        const val WIDGET_HOST = 0x5303
        const val WIDGET_WAIT_S = 20L
    }
}

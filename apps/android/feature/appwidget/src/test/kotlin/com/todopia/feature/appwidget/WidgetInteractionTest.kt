package com.todopia.feature.appwidget

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
internal class WidgetInteractionTest : WidgetTestBase() {
    private fun sentBroadcasts(): List<Intent> = shadowOf(app).broadcastIntents.filter {
        it.action ==
            WidgetIntents.ACTION_TOGGLE
    }

    /** What the launcher does with a collection row's tap: the template with the fill-in merged into it. */
    private fun merged(fillIn: Intent): Intent {
        val template = shadowOf(WidgetIntents.template(app)).savedIntent
        return Intent(template).apply { fillIn(fillIn, 0) }
    }

    private fun trampoline(intent: Intent) =
        Robolectric.buildActivity(WidgetTrampolineActivity::class.java, intent).create()

    // --- The template and its fill-ins ---

    @Test
    fun theTemplateIsTheMutableTrampolineActivity() {
        val template = WidgetIntents.template(app)
        val shadow = shadowOf(template)
        assertTrue(shadow.isActivity)
        assertEquals(WidgetTrampolineActivity::class.java.name, shadow.savedIntent.component?.className)
        assertTrue(Build.VERSION.SDK_INT < 31 || shadow.flags and PendingIntent.FLAG_MUTABLE != 0)
    }

    @Test
    fun aRowBodyTapOpensTheTaskInTheAppWithItsOccurrence() {
        trampoline(merged(WidgetIntents.openTaskFillIn("t1", "2026-11-24")))

        val open = assertNotNull(shadowOf(app).nextStartedActivity)
        assertEquals(WidgetIntents.ACTION_OPEN_TASK, open.action)
        assertEquals("t1", open.getStringExtra(WidgetIntents.EXTRA_TASK_ID))
        assertEquals("2026-11-24", open.getStringExtra(WidgetIntents.EXTRA_OCCURRENCE))
        assertTrue(open.flags and Intent.FLAG_ACTIVITY_NEW_TASK != 0)
        assertEquals(app.packageName, open.component?.packageName ?: open.`package`)
    }

    @Test
    fun aPlainTasksOpenIntentCarriesNoOccurrence() {
        trampoline(merged(WidgetIntents.openTaskFillIn("t1", null)))

        assertFalse(assertNotNull(shadowOf(app).nextStartedActivity).hasExtra(WidgetIntents.EXTRA_OCCURRENCE))
    }

    @Test
    fun aDayHeaderTapOpensTheCalendarOnThatDay() {
        trampoline(merged(WidgetIntents.openDayFillIn("2026-11-25")))

        val open = assertNotNull(shadowOf(app).nextStartedActivity)
        assertEquals(WidgetIntents.ACTION_OPEN_DAY, open.action)
        assertEquals("2026-11-25", open.getStringExtra(WidgetIntents.EXTRA_DAY))
    }

    @Test
    fun aBoxTapSendsTheToggleToTheReceiverAndStartsNoActivity() {
        trampoline(merged(WidgetIntents.toggleFillIn("t1", "2026-11-23", true)))

        val toggle = sentBroadcasts().single()
        assertEquals(WidgetActionReceiver::class.java.name, toggle.component?.className)
        assertEquals("t1", toggle.getStringExtra(WidgetIntents.EXTRA_TASK_ID))
        assertEquals("2026-11-23", toggle.getStringExtra(WidgetIntents.EXTRA_OCCURRENCE))
        assertTrue(toggle.getBooleanExtra(WidgetIntents.EXTRA_DONE, false))
        assertNull(shadowOf(app).nextStartedActivity)
    }

    @Test
    fun theLaunchersCheckResponseDecidesTheStateTheBoxAsksFor() {
        val tap = WidgetIntents.toggleFillIn("t1", null, true).putExtra(WidgetIntents.EXTRA_CHECKED, false)

        trampoline(merged(tap))

        assertFalse(sentBroadcasts().single().getBooleanExtra(WidgetIntents.EXTRA_DONE, true))
    }

    @Test
    fun theTrampolineFinishesAtOnceAndIgnoresWhatItDoesNotKnow() {
        val unknown = trampoline(merged(Intent().putExtra(WidgetIntents.EXTRA_OP, "bogus")))
        assertTrue(unknown.get().isFinishing)
        assertNull(shadowOf(app).nextStartedActivity)
        val noTask = trampoline(merged(Intent().putExtra(WidgetIntents.EXTRA_OP, WidgetIntents.OP_TOGGLE)))
        assertTrue(noTask.get().isFinishing)
        assertTrue(sentBroadcasts().isEmpty())
    }

    // --- The toggle receiver ---

    private fun toggleBroadcast(task: String, occurrence: String?, done: Boolean) {
        app.sendBroadcast(WidgetIntents.toggleBroadcast(app, task, occurrence, done))
        shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    @Test
    fun theReceiverRunsTheCommandThroughTheAppsAction() {
        toggleBroadcast("t1", "2026-11-23", true)

        assertEquals(listOf(Toggle("t1", "2026-11-23", true)), toggles)
    }

    @Test
    fun whileEditingIsPausedTheBoxRunsNothingAndSaysSoInAToast() {
        actions.editable = false
        toggleBroadcast("t1", null, true)

        assertTrue(toggles.isEmpty())
        assertEquals(
            "Editing is paused on this account. Your data is safe.",
            org.robolectric.shadows.ShadowToast.getTextOfLatestToast()
        )
    }

    @Test
    fun aReopenAsksForNotDone() {
        toggleBroadcast("t1", null, false)

        assertEquals(listOf(Toggle("t1", null, false)), toggles)
    }

    @Test
    fun theReceiverRendersTheWidgetsAgainAtOnce() {
        val id = place(DayWidgetProvider::class.java)
        loads = 0
        reader = reader(listOf(allDay("a", "2026-11-23")))
        toggleBroadcast("a", null, true)

        assertEquals(1, loads)
        assertEquals(
            android.view.View.VISIBLE,
            shadowOf(manager).getViewFor(id).findViewById<android.view.View>(R.id.widget_list).visibility
        )
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun aFailedCommandStillPutsTheWidgetBackInStep() {
        val id = place(DayWidgetProvider::class.java)
        WidgetHost.install(
            dataSource = {
                loads++
                WidgetData(reader, prefs(), java.time.ZoneId.of("Europe/Berlin"))
            },
            actions = FakeActions(onToggle = { _, _, _ -> error("the command failed") }),
            clock = clockAt(NOW),
            dispatcher = kotlinx.coroutines.test.UnconfinedTestDispatcher(),
            renderDispatcher = kotlinx.coroutines.test.UnconfinedTestDispatcher()
        )
        loads = 0

        toggleBroadcast("a", null, true)

        assertEquals(1, loads)
        assertNotNull(shadowOf(manager).getViewFor(id))
    }

    @Test
    fun aToggleWithoutATaskOrWithoutTheAppsWiringDoesNothing() {
        app.sendBroadcast(Intent(WidgetIntents.ACTION_TOGGLE).setClass(app, WidgetActionReceiver::class.java))
        WidgetHost.reset()
        toggleBroadcast("t1", null, true)

        assertTrue(toggles.isEmpty())
    }

    @Test
    fun theReceiverIgnoresOtherActions() {
        app.sendBroadcast(Intent("bogus").setClass(app, WidgetActionReceiver::class.java))

        assertTrue(toggles.isEmpty())
    }

    // --- Direct intents ---

    @Test
    fun theCaptureIntentNamesTheCaptureActivityAndItsAction() {
        val intent = WidgetIntents.capture(app)
        assertEquals("com.todopia.feature.capture.CaptureActivity", intent.component?.className)
        assertEquals("com.todopia.action.CAPTURE", intent.action)
        assertTrue(intent.flags and Intent.FLAG_ACTIVITY_NEW_TASK != 0)
    }

    @Test
    fun oneDayHasOnePendingIntentAndTwoDaysTwo() {
        val a = WidgetIntents.openDayPending(app, day("2026-11-23"), "2026-11-23")
        val b = WidgetIntents.openDayPending(app, day("2026-11-24"), "2026-11-24")
        assertEquals("2026-11-23", shadowOf(a).savedIntent.getStringExtra(WidgetIntents.EXTRA_DAY))
        assertEquals("2026-11-24", shadowOf(b).savedIntent.getStringExtra(WidgetIntents.EXTRA_DAY))
        assertEquals(a, WidgetIntents.openDayPending(app, day("2026-11-23"), "2026-11-23"))
    }

    @Test
    fun theTemplatesFillInsStayInsideTheAppsOwnPackage() {
        assertEquals(app.packageName, shadowOf(WidgetIntents.template(app)).savedIntent.component?.packageName)
    }

    @Test
    @Config(sdk = [26])
    fun belowApi31TheTemplateStillWorks() {
        trampoline(merged(WidgetIntents.toggleFillIn("t1", null, true)))

        assertEquals(1, sentBroadcasts().size)
    }
}

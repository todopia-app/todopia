package com.todopia.feature.appwidget

import android.content.Intent
import android.os.Looper
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** The Calendar widget's header buttons, its Earlier row and the sheet's way in (spec 2026-11-25 §3.1, §5, §6). */
@RunWith(RobolectricTestRunner::class)
internal class CalendarInteractionTest : WidgetTestBase() {
    private val monday = day("2026-11-23")
    private val states get() = WidgetStateStore(app)

    /** Sends what a header button's pending intent holds, as the launcher does, and lets the receiver finish. */
    private fun press(action: String, id: Int, delta: Int = 0) {
        app.sendBroadcast(shadowOf(WidgetIntents.viewPending(app, id, action, delta)).savedIntent)
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun trampoline(intent: Intent) {
        val template = shadowOf(WidgetIntents.template(app)).savedIntent
        Robolectric.buildActivity(WidgetTrampolineActivity::class.java, Intent(template).apply { fillIn(intent, 0) })
            .create()
    }

    @Test
    fun theArrowsPageByTheShownDaysAndRedrawOnlyThatWidget() {
        val id = place(CalendarWidgetProvider::class.java)
        loads = 0
        press(WidgetIntents.ACTION_PAGE, id, 3)
        assertEquals(WidgetState(3, monday), states.load(id))
        assertEquals(1, loads)
        press(WidgetIntents.ACTION_PAGE, id, -5)
        assertEquals(WidgetState(-2, monday), states.load(id))
    }

    @Test
    fun todayComesBack() {
        val id = place(CalendarWidgetProvider::class.java)
        press(WidgetIntents.ACTION_PAGE, id, 7)
        press(WidgetIntents.ACTION_TODAY, id)
        assertEquals(WidgetState.NONE, states.load(id))
    }

    @Test
    fun theChipSavesTheDayCountItWasDrawnWith() {
        val id = place(CalendarWidgetProvider::class.java)
        press(WidgetIntents.ACTION_CYCLE_DAYS, id, 5)
        assertEquals(5, WidgetConfigStore(app).load(id, WidgetKind.CALENDAR).days)
    }

    @Test
    fun theEarlierRowShowsTheWholeDayThroughTheTrampoline() {
        val id = place(CalendarWidgetProvider::class.java)
        trampoline(WidgetIntents.earlierFillIn(id))
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(states.load(id).earlier)
    }

    @Test
    fun theHeaderButtonsOfTwoWidgetsAreDifferentPendingIntents() {
        val a = WidgetIntents.viewPending(app, 1, WidgetIntents.ACTION_PAGE, 3)
        val b = WidgetIntents.viewPending(app, 2, WidgetIntents.ACTION_PAGE, 3)
        val back = WidgetIntents.viewPending(app, 1, WidgetIntents.ACTION_PAGE, -3)
        assertTrue(a != b && a != back)
        assertEquals(-3, shadowOf(back).savedIntent.getIntExtra(WidgetIntents.EXTRA_DELTA, 0))
    }

    @Test
    fun aViewChangeForAnUnknownWidgetIsIgnored() {
        app.sendBroadcast(Intent(WidgetIntents.ACTION_PAGE).setClass(app, WidgetActionReceiver::class.java))
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(0, loads)
    }

    @Test
    fun aCardsTapOpensTheSheetWithItsSeedAsANewTaskOverTheHomeScreen() {
        val seed = SheetSeed.create(4, "2026-11-24", 16, "forest")
        trampoline(WidgetIntents.createFillIn(seed))
        val sheet = assertNotNull(shadowOf(app).nextStartedActivity)
        assertEquals(WidgetSheetActivity::class.java.name, sheet.component?.className)
        assertTrue(sheet.flags and Intent.FLAG_ACTIVITY_NEW_TASK != 0)
        assertTrue(sheet.flags and Intent.FLAG_ACTIVITY_CLEAR_TASK != 0)
        assertEquals(seed, SheetSeed.from(sheet))
    }

    @Test
    fun aBarsCheckResponseWinsOverItsOwnAsk() {
        val pending = WidgetIntents.togglePending(app, 1, "t1", null, done = true)
        val intent = Intent(shadowOf(pending).savedIntent).putExtra(WidgetIntents.EXTRA_CHECKED, false)
        app.sendBroadcast(intent)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(Toggle("t1", null, false)), toggles)
    }

    @Test
    fun aSeedSurvivesTheIntentWholeAndABrokenOneIsNone() {
        val seed = SheetSeed(
            widgetId = 3,
            taskId = "t",
            occurrence = "2026-11-30",
            dayIso = "2026-11-30",
            startMin = 600,
            endMin = 660,
            title = "Gym",
            hue = com.todopia.ui.theme.ListHue.Green,
            priority = com.todopia.ui.theme.Priority.High,
            mark = RowMark.DONE,
            theme = "paper"
        )
        assertEquals(seed, SheetSeed.from(seed.into(Intent())))
        val allDay = seed.copy(startMin = null, endMin = null)
        assertEquals(allDay, SheetSeed.from(allDay.into(Intent())))
        assertEquals(null, SheetSeed.from(Intent()))
    }
}

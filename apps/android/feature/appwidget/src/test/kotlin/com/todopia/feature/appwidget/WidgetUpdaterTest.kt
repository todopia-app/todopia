package com.todopia.feature.appwidget

import android.appwidget.AppWidgetManager
import android.view.View
import android.widget.ListView
import android.widget.TextView
import androidx.compose.ui.graphics.toArgb
import com.todopia.core.Faults
import com.todopia.ui.theme.ThemeId
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import todopia.sync.v1.TaskStatus

@RunWith(RobolectricTestRunner::class)
internal class WidgetUpdaterTest : WidgetTestBase() {
    private val t1 = timed("t1", "2026-11-23T08:00:00Z", "2026-11-23T09:00:00Z")

    private fun shown(id: Int): View = shadowOf(manager).getViewFor(id)

    private fun title(id: Int): String = shown(id).findViewById<TextView>(R.id.header_title).text.toString()

    @Test
    fun aRequestRendersEveryPlacedWidgetOfEveryKindFromTheStore() {
        reader = reader(listOf(t1, allDay("ad", "2026-11-23")))
        val day = place(DayWidgetProvider::class.java)
        val days = place(DaysWidgetProvider::class.java)
        val week = place(WeekWidgetProvider::class.java)

        WidgetUpdater.requestUpdate(app)

        assertEquals("Today", title(day))
        assertEquals("November 2026", title(days))
        assertEquals(2, shown(day).findViewById<ListView>(R.id.widget_list).adapter.count)
        assertNotNull(shown(week).findViewById<View>(R.id.week_columns))
    }

    @Test
    fun aCalendarWidgetIsRenderedWithItsSizeAndViewState() {
        reader = reader(listOf(t1, allDay("ad", "2026-11-23")))
        val calendar = place(CalendarWidgetProvider::class.java)
        manager.updateAppWidgetOptions(
            calendar,
            android.os.Bundle().apply {
                putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 330)
                putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 500)
            }
        )
        WidgetUpdater.requestUpdate(app)
        assertEquals(4, shown(calendar).findViewById<android.view.ViewGroup>(R.id.cal_heads).childCount)
        assertEquals(1, shown(calendar).findViewById<android.view.ViewGroup>(R.id.cal_lanes).childCount)

        WidgetStateStore(app).save(calendar, WidgetState(pageOffset = 31, pagedOn = day("2026-11-23")))
        WidgetUpdater.requestUpdate(app)
        assertEquals("December 2026", title(calendar))
        assertEquals(0, shown(calendar).findViewById<android.view.ViewGroup>(R.id.cal_lanes).childCount)
    }

    @Test
    fun theCalendarAndTheAgendasShareOneReadOfAWindowThatHoldsAllTheirDays() {
        reader = reader(listOf(allDay("far", "2026-12-24")))
        val calendar = place(CalendarWidgetProvider::class.java)
        val days = place(DaysWidgetProvider::class.java)
        WidgetStateStore(app).save(calendar, WidgetState(pageOffset = 31, pagedOn = day("2026-11-23")))
        loads = 0
        WidgetUpdater.requestUpdate(app)
        assertEquals(1, loads)
        assertEquals(1, shown(calendar).findViewById<android.view.ViewGroup>(R.id.cal_lanes).childCount)
        assertEquals("November 2026", title(days))
    }

    @Test
    fun oneUpdateReadsTheStoreOnceForAllWidgets() {
        place(DayWidgetProvider::class.java)
        place(DaysWidgetProvider::class.java)
        place(WeekWidgetProvider::class.java)
        loads = 0

        WidgetUpdater.requestUpdate(app)

        assertEquals(1, loads)
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun theRemoteViewsAreRenderedAndHandedOverOnTheRenderDispatcher() {
        var dispatched = 0
        val counting = object : kotlinx.coroutines.CoroutineDispatcher() {
            override fun dispatch(context: kotlin.coroutines.CoroutineContext, block: Runnable) {
                dispatched++
                block.run()
            }
        }
        WidgetHost.install(
            dataSource = { WidgetData(reader, prefs(settings), java.time.ZoneId.of("Europe/Berlin")) },
            actions = FakeActions(),
            clock = clockAt(NOW),
            dispatcher = kotlinx.coroutines.test.UnconfinedTestDispatcher(),
            renderDispatcher = counting
        )
        val id = place(DayWidgetProvider::class.java)

        WidgetUpdater.requestUpdate(app)

        assertTrue(dispatched > 0, "the render ran on the render dispatcher")
        assertEquals("Today", title(id))
    }

    @Test
    fun withNoWidgetPlacedNoDataIsRead() {
        WidgetUpdater.requestUpdate(app)

        assertEquals(0, loads)
    }

    @Test
    fun withoutTheAppsWiringNothingHappens() {
        WidgetHost.reset()
        val id = place(DayWidgetProvider::class.java)

        WidgetUpdater.requestUpdate(app)
        WidgetUpdater.updateFromReceiver(app, null, null)

        assertNotNull(shown(id).findViewById<View>(R.id.loading_text))
        assertEquals(0, loads)
    }

    @Test
    fun theSameContentIsNotHandedToTheLauncherAgainButAChangeIs() {
        val id = place(CalendarWidgetProvider::class.java)
        WidgetUpdater.requestUpdate(app)
        val logged = { org.robolectric.shadows.ShadowLog.getLogsForTag(WidgetLog.TAG).map { it.msg } }
        val updates = { logged().count { it.startsWith("update CALENDAR id=$id") } }
        val sentOnce = updates()
        assertTrue(sentOnce >= 1)

        // A burst of passes over unchanged data (a resize report, the configuration's Done) sends nothing more.
        WidgetUpdater.requestUpdate(app)
        WidgetUpdater.requestUpdate(app)
        assertEquals(sentOnce, updates())
        assertTrue(logged().any { it == "skip CALENDAR id=$id: unchanged" })

        reader = reader(listOf(t1))
        WidgetUpdater.requestUpdate(app)
        assertEquals(sentOnce + 1, updates())

        // A deleted widget's id is forgotten: if it comes back, it is sent whatever it shows.
        WidgetUpdater.forget(intArrayOf(id))
        WidgetUpdater.requestUpdate(app)
        assertEquals(sentOnce + 2, updates())
    }

    @Test
    fun anUpdateShowsWhatChangedInTheStore() {
        val id = place(DayWidgetProvider::class.java)
        WidgetUpdater.requestUpdate(app)
        assertEquals(View.VISIBLE, shown(id).findViewById<View>(R.id.widget_empty).visibility)

        reader = reader(listOf(t1))
        WidgetUpdater.requestUpdate(app)

        assertEquals(View.GONE, shown(id).findViewById<View>(R.id.widget_empty).visibility)
        assertEquals(View.VISIBLE, shown(id).findViewById<View>(R.id.widget_list).visibility)
    }

    @Test
    fun eachWidgetWearsItsOwnConfigAndSomeFollowTheApp() {
        settings = todopia.sync.v1.UserSettings(
            time_format = H12.time_format,
            theme = "paper"
        )
        val own = place(DayWidgetProvider::class.java)
        val follower = place(DayWidgetProvider::class.java)
        WidgetConfigStore(app).save(own, WidgetConfig(WidgetKind.DAY, theme = "forest"))

        WidgetUpdater.requestUpdate(app)

        val ink = { id: Int -> shown(id).findViewById<TextView>(R.id.header_title).currentTextColor }
        assertEquals(ThemeId.Forest.tokens.colors.foreground.toArgb(), ink(own))
        assertEquals(ThemeId.Paper.tokens.colors.foreground.toArgb(), ink(follower))
    }

    @Test
    fun aTomorrowWidgetShowsTomorrow() {
        val id = place(DayWidgetProvider::class.java)
        WidgetConfigStore(app).save(id, WidgetConfig(WidgetKind.DAY, dayOffset = DayOffset.TOMORROW))

        WidgetUpdater.requestUpdate(app)

        assertEquals("Tomorrow", title(id))
    }

    @Test
    fun aResizeMakesTheWeekFitItsChipsToTheNewHeight() {
        reader = reader((1..12).map { allDay("a$it", "2026-11-23") })
        val week = place(WeekWidgetProvider::class.java)
        shadowOf(manager).setAlwaysRecreateViewsDuringUpdate(true)
        val chips = { id: Int ->
            shown(id).findViewById<android.view.ViewGroup>(R.id.week_columns).getChildAt(0)
                .findViewById<android.view.ViewGroup>(R.id.column_chips).childCount
        }

        resize(week, widthDp = 300, heightDp = 110)
        WidgetUpdater.updateFromReceiver(app, setOf(week), null)
        val short = chips(week)
        resize(week, widthDp = 300, heightDp = 500)
        WidgetUpdater.updateFromReceiver(app, setOf(week), null)
        val tall = chips(week)

        assertTrue(short < tall, "a taller widget fits more chips ($short, $tall)")
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun aStoreThatCannotBeReadLeavesTheWidgetsAndDoesNotCrashTheApp() {
        val id = place(DayWidgetProvider::class.java)
        val before = shown(id).findViewById<TextView>(R.id.header_title).text.toString()
        WidgetHost.install(
            dataSource = { error("the store is not readable") },
            actions = FakeActions(),
            clock = clockAt(NOW),
            dispatcher = kotlinx.coroutines.test.UnconfinedTestDispatcher(),
            renderDispatcher = kotlinx.coroutines.test.UnconfinedTestDispatcher()
        )

        val reported = mutableListOf<String>()
        Faults.install { area, _ -> reported += area }
        try {
            WidgetUpdater.requestUpdate(app)
            WidgetUpdater.updateFromReceiver(app, null, null)
        } finally {
            Faults.reset()
        }

        assertEquals(before, shown(id).findViewById<TextView>(R.id.header_title).text.toString())
        // Reliability spec §B: the failure is in the crash journal, once per update.
        assertEquals(listOf("widget.update", "widget.update"), reported)
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun anErrorPastTheUpdatesCatchEndsTheJobAloneAndIsReported() {
        place(DayWidgetProvider::class.java)
        WidgetHost.install(
            dataSource = { throw NoClassDefFoundError("a class R8 stripped") },
            actions = FakeActions(),
            clock = clockAt(NOW),
            dispatcher = kotlinx.coroutines.test.UnconfinedTestDispatcher(),
            renderDispatcher = kotlinx.coroutines.test.UnconfinedTestDispatcher()
        )
        val reported = mutableListOf<String>()
        Faults.install { area, _ -> reported += area }
        try {
            WidgetUpdater.requestUpdate(app)
        } finally {
            Faults.reset()
        }
        assertEquals(listOf(WidgetHost.AREA), reported)
    }

    @Test
    fun aReceiverUpdateReadsTheStoreOnce() {
        place(DayWidgetProvider::class.java)
        loads = 0

        WidgetUpdater.updateFromReceiver(app, null, null)

        assertEquals(1, loads)
    }

    @Test
    fun aDoneTaskIsHiddenWhenTheWidgetHidesCompleted() {
        reader = reader(listOf(t1, allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE)))
        val id = place(DayWidgetProvider::class.java)
        WidgetConfigStore(app).save(id, WidgetConfig(WidgetKind.DAY, showCompleted = false))
        shadowOf(manager).setAlwaysRecreateViewsDuringUpdate(true)

        WidgetUpdater.requestUpdate(app)

        assertEquals(1, shown(id).findViewById<ListView>(R.id.widget_list).adapter.count)
    }

    private fun resize(id: Int, widthDp: Int, heightDp: Int) {
        val options = android.os.Bundle().apply {
            putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, widthDp)
            putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, widthDp)
            putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, heightDp)
            putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, heightDp)
        }
        manager.updateAppWidgetOptions(id, options)
    }
}

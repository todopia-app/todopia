package com.todopia.feature.appwidget

import android.app.AlarmManager
import android.content.Intent
import java.time.Instant
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

// Robolectric's alarm shadow marks the accessors it still offers for scheduled alarms deprecated.
@Suppress("DEPRECATION")
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
internal class WidgetScheduleTest : WidgetTestBase() {
    private val berlin = ZoneId.of("Europe/Berlin")
    private val alarms get() = shadowOf(app.getSystemService(AlarmManager::class.java))

    /** The first scheduled midnight alarm, left in place (the shadow's own `nextScheduledAlarm` removes it). */
    private fun armed() = alarms.scheduledAlarms.firstOrNull { !tickOf(it) }

    @Test
    fun theNextMidnightIsTheStartOfTomorrowOnTheLocalClock() {
        val at = WidgetSchedule.nextMidnightMillis(Instant.parse("2026-11-23T10:00:00Z"), berlin)
        // 2026-11-24 00:00 in Berlin (UTC+1) is 23:00 UTC the day before; the alarm fires a second after it.
        assertEquals(Instant.parse("2026-11-23T23:00:01Z").toEpochMilli(), at)
    }

    @Test
    fun aDayWithADstChangeStillEndsAtLocalMidnight() {
        val springForward = WidgetSchedule.nextMidnightMillis(Instant.parse("2026-03-29T00:30:00Z"), berlin)
        assertEquals(Instant.parse("2026-03-29T22:00:01Z").toEpochMilli(), springForward)
        val fallBack = WidgetSchedule.nextMidnightMillis(Instant.parse("2026-10-25T00:30:00Z"), berlin)
        assertEquals(Instant.parse("2026-10-25T23:00:01Z").toEpochMilli(), fallBack)
    }

    @Test
    fun justAfterMidnightTheNextOneIsADayAway() {
        val at = WidgetSchedule.nextMidnightMillis(Instant.parse("2026-11-23T23:00:30Z"), berlin)
        assertEquals(Instant.parse("2026-11-24T23:00:01Z").toEpochMilli(), at)
    }

    @Test
    fun aUpdateArmsOneAlarmForTheNextMidnightAndAnotherReplacesIt() {
        place(DayWidgetProvider::class.java)
        assertNotNull(armed())

        now = "2026-11-24T10:00:00Z"
        WidgetHost.install(
            dataSource = { WidgetData(reader, prefs(), berlin) },
            actions = FakeActions(),
            clock = clockAt(now),
            dispatcher = UnconfinedTestDispatcher(),
            renderDispatcher = UnconfinedTestDispatcher()
        )
        WidgetUpdater.requestUpdate(app)

        assertEquals(1, alarms.scheduledAlarms.count { !tickOf(it) })
        assertEquals(
            Instant.parse("2026-11-24T23:00:01Z").toEpochMilli(),
            assertNotNull(armed()).triggerAtMs
        )
    }

    @Test
    fun theAlarmDeliversToTheTimeReceiver() {
        place(DayWidgetProvider::class.java)

        val alarm = assertNotNull(armed())
        assertEquals(WidgetTimeReceiver::class.java.name, shadowOf(alarm.operation).savedIntent.component?.className)
        assertEquals(WidgetSchedule.ACTION_MIDNIGHT, shadowOf(alarm.operation).savedIntent.action)
    }

    @Test
    fun noAlarmIsArmedWithoutAPlacedWidget() {
        WidgetUpdater.requestUpdate(app)

        assertNull(armed())
    }

    @Test
    fun everyTimeChangeBroadcastRendersTheWidgetsAgain() {
        place(DayWidgetProvider::class.java)
        for (action in WidgetSchedule.TRIGGERS - WidgetSchedule.ACTION_TICK) {
            loads = 0
            app.sendBroadcast(Intent(action).setClass(app, WidgetTimeReceiver::class.java))
            shadowOf(android.os.Looper.getMainLooper()).idle()
            assertEquals(1, loads, action)
        }
    }

    @Test
    fun theNextTickIsTheNextQuarterHour() {
        assertEquals(
            Instant.parse("2026-11-23T10:15:01Z").toEpochMilli(),
            WidgetSchedule.nextTickMillis(Instant.parse("2026-11-23T10:00:00Z"))
        )
        assertEquals(
            Instant.parse("2026-11-23T10:15:01Z").toEpochMilli(),
            WidgetSchedule.nextTickMillis(Instant.parse("2026-11-23T10:14:59Z"))
        )
    }

    @Test
    fun aCalendarShowingTodayIsRedrawnEveryQuarterHourAndOnlyIt() {
        place(DayWidgetProvider::class.java)
        assertTrue(alarms.scheduledAlarms.none { tickOf(it) })
        val calendar = place(CalendarWidgetProvider::class.java)
        val tick = assertNotNull(alarms.scheduledAlarms.firstOrNull { tickOf(it) })
        assertEquals(Instant.parse("2026-11-23T10:15:01Z").toEpochMilli(), tick.triggerAtMs)
        assertEquals(AlarmManager.RTC, tick.type)

        loads = 0
        app.sendBroadcast(Intent(WidgetSchedule.ACTION_TICK).setClass(app, WidgetTimeReceiver::class.java))
        shadowOf(android.os.Looper.getMainLooper()).idle()
        assertEquals(1, loads)

        // Paged away from today: no now line to move, no tick.
        WidgetStateStore(app).save(calendar, WidgetState(pageOffset = 7, pagedOn = day("2026-11-23")))
        WidgetUpdater.requestUpdate(app)
        assertTrue(alarms.scheduledAlarms.none { tickOf(it) })
    }

    @Test
    fun anUpdateOfOtherWidgetsKeepsTheCalendarsTick() {
        place(CalendarWidgetProvider::class.java)
        // The Day widget's placement and its own update pass see only it: the Calendar's tick stays.
        val day = place(DayWidgetProvider::class.java)
        WidgetUpdater.updateFromReceiver(app, setOf(day), null)
        shadowOf(android.os.Looper.getMainLooper()).idle()
        assertNotNull(alarms.scheduledAlarms.firstOrNull { tickOf(it) })
    }

    @Test
    fun aTickWithoutACalendarReadsNothing() {
        place(DayWidgetProvider::class.java)
        loads = 0
        app.sendBroadcast(Intent(WidgetSchedule.ACTION_TICK).setClass(app, WidgetTimeReceiver::class.java))
        shadowOf(android.os.Looper.getMainLooper()).idle()
        assertEquals(0, loads)
    }

    private fun tickOf(alarm: org.robolectric.shadows.ShadowAlarmManager.ScheduledAlarm): Boolean =
        shadowOf(alarm.operation).savedIntent.action == WidgetSchedule.ACTION_TICK

    @Test
    fun theTimeReceiverIgnoresOtherBroadcasts() {
        place(DayWidgetProvider::class.java)
        loads = 0

        app.sendBroadcast(Intent("bogus").setClass(app, WidgetTimeReceiver::class.java))

        assertEquals(0, loads)
    }

    @Test
    fun whenNoWidgetIsLeftTheAlarmIsCancelled() {
        WidgetSchedule.armMidnight(app, at(NOW), berlin)
        assertNotNull(armed())

        DayWidgetProvider().onDisabled(app)

        assertNull(armed())
    }

    @Test
    fun anotherKindStillPlacedKeepsTheAlarm() {
        place(WeekWidgetProvider::class.java)
        assertNotNull(armed())

        DayWidgetProvider().onDisabled(app)

        assertNotNull(armed())
    }

    @Test
    fun theProvidersForgetTheViewStateOfARemovedOrRestoredWidget() {
        val states = WidgetStateStore(app)
        states.save(5, WidgetState(2, 100))
        CalendarWidgetProvider().onRestored(app, intArrayOf(5), intArrayOf(6))
        assertEquals(WidgetState.NONE, states.load(5))
        states.save(7, WidgetState(2, 100))
        CalendarWidgetProvider().onDeleted(app, intArrayOf(7))
        assertEquals(WidgetState.NONE, states.load(7))
    }

    @Test
    fun theProvidersForgetTheSettingsOfARemovedWidgetAndMoveThoseOfARestoredOne() {
        val store = WidgetConfigStore(app)
        store.save(5, WidgetConfig(WidgetKind.DAY, opacity = 30))
        DayWidgetProvider().onRestored(app, intArrayOf(5), intArrayOf(6))
        assertEquals(30, store.load(6, WidgetKind.DAY).opacity)
        DayWidgetProvider().onDeleted(app, intArrayOf(6))
        assertEquals(100, store.load(6, WidgetKind.DAY).opacity)
        assertTrue(store.load(5, WidgetKind.DAY).showCompleted)
    }
}

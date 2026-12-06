package com.todopia.feature.reminders

import android.app.AlarmManager
import com.todopia.model.reminders.Fire
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlarmManager

@RunWith(RobolectricTestRunner::class)
internal class ReminderSchedulerTest : ReminderTestBase() {
    private val scheduler get() = wiring.scheduler
    private val store get() = wiring.store

    private fun fire(task: String, fireIso: String): Fire =
        timedFire(task, fireIso = fireIso, startIso = "2026-11-23T13:00:00Z")

    @Test
    fun armsOneAlarmForTheEarliestFireAfterNow() {
        scheduler.reschedule(
            listOf(
                fire("late", "2026-11-23T12:00:00Z"),
                fire("early", "2026-11-23T10:30:00Z"),
                fire("mid", "2026-11-23T11:00:00Z")
            )
        )
        val alarm = assertNotNull(armed())
        assertEquals(at("2026-11-23T10:30:00Z").toEpochMilli(), alarm.atMs)
        assertEquals(AlarmManager.RTC_WAKEUP, alarm.type)
        assertEquals(1, allArmed().size)
        assertEquals(ReminderIntents.ACTION_FIRE, intentOf(alarm.operation).action)
        assertTrue(shadowIsBroadcast(alarm.operation))
    }

    @Test
    fun aFireAtOrBeforeNowIsNotTheOneArmed() {
        scheduler.reschedule(
            listOf(fire("past", "2026-11-23T09:00:00Z"), fire("now", NOW), fire("next", "2026-11-23T10:05:00Z"))
        )
        assertEquals(at("2026-11-23T10:05:00Z").toEpochMilli(), assertNotNull(armed()).atMs)
    }

    @Test
    fun withExactAlarmsAllowedTheAlarmIsExactAndFiresInDozeToo() {
        ShadowAlarmManager.setCanScheduleExactAlarms(true)
        scheduler.reschedule(listOf(fire("t1", "2026-11-23T10:30:00Z")))
        val alarm = assertNotNull(armed())
        assertTrue(alarm.idle)
        assertEquals(0L, alarm.windowMs)
    }

    @Test
    fun withoutTheExactGrantTheAlarmIsInexactButStillRunsInDoze() {
        ShadowAlarmManager.setCanScheduleExactAlarms(false)
        scheduler.reschedule(listOf(fire("t1", "2026-11-23T10:30:00Z")))
        val alarm = assertNotNull(armed())
        assertTrue(alarm.idle, "setWindow would wait for a Doze maintenance window")
        assertEquals(at("2026-11-23T10:30:00Z").toEpochMilli(), alarm.atMs)
    }

    @Test
    @Config(sdk = [30])
    fun beforeApi31ExactAlarmsNeedNoGrant() {
        ShadowAlarmManager.setCanScheduleExactAlarms(false)
        scheduler.reschedule(listOf(fire("t1", "2026-11-23T10:30:00Z")))
        assertTrue(assertNotNull(armed()).idle)
    }

    @Test
    fun noFiresCancelTheAlarmAndEmptyTheStore() {
        scheduler.reschedule(listOf(fire("t1", "2026-11-23T10:30:00Z")))
        scheduler.reschedule(emptyList())
        assertNull(armed())
        assertEquals(emptyList(), store.read())
    }

    @Test
    fun onlyFiresInThePastCancelTheAlarm() {
        scheduler.reschedule(listOf(fire("t1", "2026-11-23T10:30:00Z")))
        scheduler.reschedule(listOf(fire("t1", "2026-11-23T09:30:00Z")))
        assertNull(armed())
    }

    @Test
    fun theEarliestFewAreStoredInOrderWithTheirWords() {
        val fires = (1..40).map { fire("t$it", "2026-11-23T${10 + it / 60}:${"%02d".format(it % 60)}:00Z") }
        scheduler.reschedule(fires.reversed(), mapOf("t1" to TaskInfo("One", "Inbox")))
        val stored = store.read()
        assertEquals(ReminderScheduler.MAX_STORED, stored.size)
        assertEquals(fires.take(ReminderScheduler.MAX_STORED).map { it.taskId }, stored.map { it.fire.taskId })
        assertEquals("One", stored[0].title)
        assertEquals("Inbox", stored[0].list)
    }

    @Test
    fun aTaskTheCallerDoesNotKnowKeepsItsStoredWords() {
        scheduler.reschedule(listOf(fire("t1", "2026-11-23T10:30:00Z")), mapOf("t1" to TaskInfo("One", "Inbox")))
        scheduler.reschedule(listOf(fire("t1", "2026-11-23T10:40:00Z")))
        assertEquals(listOf(StoredFire(fire("t1", "2026-11-23T10:40:00Z"), "One", "Inbox")), store.read())
    }

    @Test
    fun aKnownTaskWithoutAListLosesTheOldList() {
        scheduler.reschedule(listOf(fire("t1", "2026-11-23T10:30:00Z")), mapOf("t1" to TaskInfo("One", "Inbox")))
        scheduler.reschedule(listOf(fire("t1", "2026-11-23T10:30:00Z")), mapOf("t1" to TaskInfo("One", null)))
        assertNull(store.read().single().list)
    }

    @Test
    fun rearmArmsFromTheStoreAlone() {
        scheduler.reschedule(listOf(fire("t1", "2026-11-23T10:30:00Z")))
        val manager = app.getSystemService(AlarmManager::class.java)
        manager.cancel(requireNotNull(requireNotNull(armed()).operation))
        assertNull(armed())

        scheduler.rearm()
        assertEquals(at("2026-11-23T10:30:00Z").toEpochMilli(), assertNotNull(armed()).atMs)
    }

    @Test
    fun clearCancelsTheAlarmAndForgetsTheFires() {
        scheduler.reschedule(listOf(fire("t1", "2026-11-23T10:30:00Z")))
        scheduler.clear()
        assertNull(armed())
        assertEquals(emptyList(), store.read())
    }

    private fun shadowIsBroadcast(p: android.app.PendingIntent?) =
        org.robolectric.Shadows.shadowOf(requireNotNull(p)).isBroadcast
}

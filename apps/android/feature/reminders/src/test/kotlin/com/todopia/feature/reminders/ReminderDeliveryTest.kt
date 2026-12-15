package com.todopia.feature.reminders

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import com.todopia.core.Faults
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
internal class ReminderDeliveryTest : ReminderTestBase() {
    private val engine get() = wiring.engine
    private val store get() = wiring.store

    /** A stored fire for [task] that fires at [fireIso] for a start at 11:00 UTC (12:00 in Berlin). */
    private fun stored(
        task: String = "t1",
        fireIso: String = "2026-11-23T09:55:00Z",
        due: Boolean = false,
        title: String = "Call mum",
        list: String? = "Family",
        hour12: Boolean = false
    ) = StoredFire(timedFire(task, fireIso = fireIso, dueSeries = due), title, list, hour12)

    @Test
    fun aDueFirePostsTheWebsNotification() = runTest {
        store.write(listOf(stored()))
        engine.deliverDue()

        val n = assertNotNull(shown("task:t1:"))
        assertEquals("Call mum · 12:00 PM", titleOf(n))
        assertEquals("Family", n.extras.getString(Notification.EXTRA_TEXT))
        assertEquals("reminders", n.channelId)
        assertEquals(Notification.CATEGORY_REMINDER, n.category)
        assertTrue(n.flags and Notification.FLAG_AUTO_CANCEL != 0)
    }

    @Test
    fun theChannelIsRemindersWithHighImportanceAndAPrivateLockScreen() = runTest {
        store.write(listOf(stored()))
        engine.deliverDue()

        val channel = notifications.notificationChannels.single { it.id == "reminders" }
        assertEquals("Reminders", channel.name.toString())
        assertEquals(NotificationManager.IMPORTANCE_HIGH, channel.importance)
        assertEquals(Notification.VISIBILITY_PRIVATE, channel.lockscreenVisibility)
    }

    @Test
    fun theLockScreenShowsAPublicVersionWithoutTheTitle() = runTest {
        store.write(listOf(stored()))
        engine.deliverDue()

        val n = assertNotNull(shown("task:t1:"))
        assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility)
        val public = assertNotNull(n.publicVersion)
        assertEquals("todopia — Reminder", titleOf(public))
    }

    @Test
    fun theNotificationOffersCompleteAndSnoozeAndATapThatOpensTheTask() = runTest {
        store.write(listOf(stored(due = true)))
        engine.deliverDue()

        val n = assertNotNull(shown("task:t1:2026-11-23"))
        assertEquals(listOf("Complete", "Snooze 10 min"), n.actions.map { it.title.toString() })
        val open = intentOf(assertNotNull(n.contentIntent))
        assertEquals(ReminderIntents.ACTION_OPEN_TASK, open.action)
        assertEquals("t1", open.getStringExtra(ReminderIntents.EXTRA_TASK_ID))
        assertEquals("2026-11-23", open.getStringExtra(ReminderIntents.EXTRA_OCCURRENCE))
        assertTrue(open.flags and Intent.FLAG_ACTIVITY_NEW_TASK != 0)
        assertTrue(shadowOf(n.contentIntent).isActivity)
    }

    @Test
    fun everyPendingIntentOfTheNotificationIsImmutable() = runTest {
        store.write(listOf(stored()))
        engine.deliverDue()

        val n = assertNotNull(shown("task:t1:"))
        val all = listOfNotNull(n.contentIntent) + n.actions.mapNotNull { it.actionIntent }
        assertEquals(3, all.size)
        assertTrue(all.all { shadowOf(it).isImmutable })
    }

    @Test
    fun anOccurrenceOfACompletionSeriesNamesTheTaskAlone() = runTest {
        store.write(listOf(stored(due = false)))
        engine.deliverDue()

        val open = intentOf(assertNotNull(shown("task:t1:")?.contentIntent))
        assertNull(open.getStringExtra(ReminderIntents.EXTRA_OCCURRENCE))
    }

    @Test
    fun theLiveTasksWordsBeatTheStoredOnes() = runTest {
        hook.infos["t1"] = TaskInfo("Call dad", "Work")
        store.write(listOf(stored()))
        engine.deliverDue()

        val n = assertNotNull(shown("task:t1:"))
        assertEquals("Call dad · 12:00 PM", titleOf(n))
        assertEquals("Work", n.extras.getString(Notification.EXTRA_TEXT))
    }

    @Test
    fun anEmptyTitleReadsUntitledTaskAndNoListMeansNoBody() = runTest {
        store.write(listOf(stored(title = "", list = null)))
        engine.deliverDue()

        val n = assertNotNull(shown("task:t1:"))
        assertEquals("Untitled task · 12:00 PM", titleOf(n))
        assertNull(n.extras.getCharSequence(Notification.EXTRA_TEXT))
    }

    @Test
    fun anAllDayFireNamesTheDay() = runTest {
        store.write(listOf(StoredFire(allDayFire("t1", "2026-11-24", "2026-11-23T09:30:00Z"), "Dentist", null)))
        engine.deliverDue()

        assertEquals("Dentist · Tomorrow", titleOf(assertNotNull(shown("task:t1:"))))
    }

    @Test
    fun aFireMoreThanAnHourLateIsNotDeliveredButIsForgotten() = runTest {
        store.write(listOf(stored(fireIso = "2026-11-23T08:59:00Z")))
        engine.deliverDue()

        assertNull(shown("task:t1:"))
        assertEquals(emptyList(), store.read())
    }

    @Test
    fun aFireJustInsideTheHourIsDelivered() = runTest {
        store.write(listOf(stored(fireIso = "2026-11-23T09:00:00Z")))
        engine.deliverDue()

        assertNotNull(shown("task:t1:"))
    }

    @Test
    fun aFireInTheFutureStaysStored() = runTest {
        store.write(listOf(stored("t1", "2026-11-23T10:30:00Z"), stored("t2", "2026-11-23T09:55:00Z")))
        engine.deliverDue()

        assertNull(shown("task:t1:"))
        assertNotNull(shown("task:t2:"))
        assertEquals(listOf("t1"), store.read().map { it.fire.taskId })
    }

    @Test
    fun twoRemindersOfOneOccurrenceReplaceEachOther() = runTest {
        store.write(listOf(stored(fireIso = "2026-11-23T09:50:00Z"), stored(fireIso = "2026-11-23T09:55:00Z")))
        engine.deliverDue()

        assertEquals(1, notifications.size())
    }

    @Test
    fun nothingIsPostedWhenNotificationsAreDisabled() = runTest {
        notifications.setNotificationsEnabled(false)
        store.write(listOf(stored()))
        engine.deliverDue()

        assertEquals(0, notifications.size())
        assertEquals(emptyList(), store.read())
    }

    @Test
    fun nothingIsPostedWithoutTheNotificationPermission() = runTest {
        shadowOf(app).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
        store.write(listOf(stored()))
        engine.deliverDue()

        assertEquals(0, notifications.size())
    }

    @Test
    fun theAlarmDeliversWhatIsDueThenRearmsFromTheApp() = runTest {
        store.write(listOf(stored()))
        hook.fires = listOf(timedFire("t2", fireIso = "2026-11-23T11:30:00Z", startIso = "2026-11-23T12:00:00Z"))
        hook.infos["t2"] = TaskInfo("Standup", "Work")

        engine.onWake()

        assertNotNull(shown("task:t1:"))
        assertEquals(at("2026-11-23T11:30:00Z").toEpochMilli(), assertNotNull(armed()).atMs)
        assertEquals(listOf(StoredFire(hook.fires[0], "Standup", "Work", hour12 = true)), store.read())
    }

    @Test
    fun theTimeFollowsTheUsersTimeFormatNotTheDevicesClock() = runTest {
        // The synced time_format, as the web's push (owner 2026-12-15): 24-hour unless the user chose 12-hour.
        hook.userHour12 = false
        store.write(listOf(stored(hour12 = true)))
        engine.deliverDue()

        assertEquals("Call mum · 12:00", titleOf(assertNotNull(shown("task:t1:"))))
    }

    @Test
    fun beforeTheStoreLoadsTheTimeUsesTheStoredClockStyle() = runTest {
        hook.userHour12 = null
        store.write(listOf(stored("twelve", hour12 = true), stored("default")))
        engine.deliverDue()

        assertEquals("Call mum · 12:00 PM", titleOf(assertNotNull(shown("task:twelve:"))))
        assertEquals("Call mum · 12:00", titleOf(assertNotNull(shown("task:default:"))))
    }

    @Test
    fun aRearmStoresTheUsersClockStyleAndKeepsTheOldOneWhenTheAppDoesNotKnowIt() = runTest {
        hook.fires = listOf(timedFire("t2", fireIso = "2026-11-23T11:30:00Z"))
        engine.recompute()
        assertEquals(listOf(true), store.read().map { it.hour12 })

        hook.userHour12 = null
        engine.recompute()
        assertEquals(listOf(true), store.read().map { it.hour12 })

        hook.userHour12 = false
        engine.recompute()
        assertEquals(listOf(false), store.read().map { it.hour12 })
    }

    @Test
    fun whenTheAppDoesNotAnswerInTimeItRearmsFromTheStoredFires() = runTest {
        store.write(listOf(stored("due"), stored("next", "2026-11-23T10:40:00Z")))
        hook.hangs = true

        engine.onWake()

        assertNotNull(shown("task:due:"))
        assertEquals(at("2026-11-23T10:40:00Z").toEpochMilli(), assertNotNull(armed()).atMs)
    }

    @Test
    fun whenTheAppFailsItRearmsFromTheStoredFires() = runTest {
        store.write(listOf(stored("next", "2026-11-23T10:40:00Z")))
        hook.fails = true
        val reported = mutableListOf<String>()
        Faults.install { area, _ -> reported += area }

        try {
            engine.onWake()
        } finally {
            Faults.reset()
        }

        assertEquals(at("2026-11-23T10:40:00Z").toEpochMilli(), assertNotNull(armed()).atMs)
        // Reliability spec §B: the failure is recorded in the crash journal.
        assertEquals(listOf("reminders.hook"), reported)
    }

    @Test
    fun withoutAHookItDeliversAndRearmsFromTheStoredFires() = runTest {
        install(null)
        store.write(listOf(stored("due"), stored("next", "2026-11-23T10:40:00Z")))

        wiring.engine.onWake()

        assertNotNull(shown("task:due:"))
        assertEquals(at("2026-11-23T10:40:00Z").toEpochMilli(), assertNotNull(armed()).atMs)
    }

    @Test
    fun clearTakesEverythingAway() = runTest {
        store.write(listOf(stored("due"), stored("next", "2026-11-23T10:40:00Z")))
        wiring.scheduler.rearm()
        engine.deliverDue()

        Reminders.clear(app)

        assertEquals(0, notifications.size())
        assertNull(armed())
        assertEquals(emptyList(), store.read())
    }
}

package com.todopia.feature.reminders

import android.app.Notification
import android.app.PendingIntent
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** The notification's buttons, pressed the way the system does: the pending intent's intent into the receiver. */
@RunWith(RobolectricTestRunner::class)
internal class ReminderActionsTest : ReminderTestBase() {
    private fun post(due: Boolean = false): Notification {
        wiring.store.write(
            listOf(StoredFire(timedFire(fireIso = "2026-11-23T09:55:00Z", dueSeries = due), "Call mum", "Family"))
        )
        wiring.engine.deliverDue()
        return assertNotNull(shown(if (due) "task:t1:2026-11-23" else "task:t1:"))
    }

    private fun press(action: Notification.Action) = press(assertNotNull(action.actionIntent))

    private fun press(pending: PendingIntent) = ReminderReceiver().onReceive(app, intentOf(pending))

    @Test
    fun completeRunsTheHooksCommandThenCancelsTheNotification() {
        val n = post()
        press(n.actions[0])

        assertEquals(listOf<Pair<String, LocalDate?>>("t1" to null), hook.completed)
        assertNull(shown("task:t1:"))
    }

    @Test
    fun completeOfADueSeriesOccurrenceNamesItsDate() {
        val n = post(due = true)
        press(n.actions[0])

        assertEquals(listOf<Pair<String, LocalDate?>>("t1" to LocalDate.parse("2026-11-23")), hook.completed)
        assertNull(shown("task:t1:2026-11-23"))
    }

    @Test
    fun completeThenAsksTheAppForTheFiresAgain() {
        val n = post()
        hook.fires = emptyList()
        press(n.actions[0])

        assertEquals(1, hook.computes)
        assertNull(armed())
    }

    @Test
    fun aCompleteTheAppCannotRunLeavesTheNotification() {
        val n = post()
        hook.hangs = true
        // The receiver's budget is virtual here: the hook never answers, the scope is unconfined, so call the engine directly.
        install(hook)
        kotlinx.coroutines.test.runTest {
            wiring.engine.complete(ReminderContent.from(intentOf(assertNotNull(n.actions[0].actionIntent)))!!)
        }
        assertNotNull(shown("task:t1:"))
    }

    @Test
    fun aCompleteRefusedWhileEditingIsPausedLeavesTheNotification() {
        val n = post()
        hook.accepts = false
        press(n.actions[0])

        assertEquals(emptyList(), hook.completed)
        assertNotNull(shown("task:t1:"))
        assertEquals(0, hook.computes)
    }

    @Test
    fun snoozeTakesTheNotificationAwayAndArmsItsOwnAlarmTenMinutesOn() {
        val n = post()
        press(n.actions[1])

        assertNull(shown("task:t1:"))
        val alarm = assertNotNull(armed())
        assertEquals(now.plusSeconds(600).toEpochMilli(), alarm.atMs)
        assertEquals(ReminderIntents.ACTION_SNOOZE_DUE, intentOf(alarm.operation).action)
    }

    @Test
    fun theSnoozeAlarmPostsTheSameNotificationAgain() {
        val n = post()
        press(n.actions[1])
        val alarm = assertNotNull(armed())

        now = now.plusSeconds(600)
        ReminderReceiver().onReceive(app, intentOf(alarm.operation))

        val again = assertNotNull(shown("task:t1:"))
        assertEquals(titleOf(n), titleOf(again))
        assertEquals("Family", again.extras.getString(Notification.EXTRA_TEXT))
        assertEquals(2, again.actions.size)
    }

    @Test
    fun snoozesOfTwoTasksAreTwoAlarms() {
        val a = post()
        wiring.store.write(listOf(StoredFire(timedFire("t2", fireIso = "2026-11-23T09:55:00Z"), "Other", null)))
        wiring.engine.deliverDue()
        press(a.actions[1])
        press(assertNotNull(shown("task:t2:")).actions[1])

        assertEquals(2, allArmed().size)
    }

    @Test
    fun completeAlsoForgetsASnoozeOfTheSameTask() {
        val n = post()
        press(n.actions[1])
        val again = run {
            now = now.plusSeconds(600)
            ReminderReceiver().onReceive(app, intentOf(assertNotNull(armed()).operation))
            assertNotNull(shown("task:t1:"))
        }
        press(again.actions[1]) // snoozed again
        press(PendingIntentOf.complete(app, ReminderContent.from(intentOf(again.actions[0].actionIntent))!!))

        assertTrue(allArmed().none { intentOf(it.operation).action == ReminderIntents.ACTION_SNOOZE_DUE })
    }

    @Test
    fun clearCancelsPendingSnoozeAlarms() {
        val n = post()
        press(n.actions[1])
        assertEquals(1, allArmed().count { intentOf(it.operation).action == ReminderIntents.ACTION_SNOOZE_DUE })

        Reminders.clear(app)

        assertTrue(allArmed().isEmpty(), "no snooze may show the old account's title again")
        assertEquals(emptyList(), wiring.store.snoozes())
    }

    @Test
    fun aSnoozeThatFiredIsNoLongerTracked() {
        val n = post()
        press(n.actions[1])
        assertEquals(listOf("task:t1:"), wiring.store.snoozes())
        now = now.plusSeconds(600)
        ReminderReceiver().onReceive(app, intentOf(assertNotNull(armed()).operation))

        assertEquals(emptyList(), wiring.store.snoozes())
    }

    @Test
    fun aSnoozeIntentWithoutATaskDoesNothing() {
        ReminderReceiver().onReceive(app, ReminderIntents.toReceiver(app, ReminderIntents.ACTION_SNOOZE))
        assertEquals(0, notifications.size())
        assertNull(armed())
        assertTrue(hook.completed.isEmpty())
    }

    @Test
    fun tappingTheNotificationBodyTargetsTheLauncherWithTheDeepLinkAction() {
        val n = post()
        val open = intentOf(assertNotNull(n.contentIntent))
        assertEquals(ReminderIntents.ACTION_OPEN_TASK, open.action)
        assertEquals("com.todopia.action.OPEN_TASK", open.action)
        assertEquals(app.packageName, open.component?.packageName ?: open.`package`)
        assertTrue(shadowOf(n.contentIntent).isActivity)
    }

    /** A Complete button's pending intent, built the way the notification builds it (for an intent not on screen). */
    private object PendingIntentOf {
        fun complete(app: android.app.Application, c: ReminderContent): PendingIntent = requireNotNull(
            androidx.core.app.PendingIntentCompat.getBroadcast(
                app,
                0,
                c.putInto(ReminderIntents.toReceiver(app, ReminderIntents.ACTION_COMPLETE)),
                PendingIntent.FLAG_UPDATE_CURRENT,
                false
            )
        )
    }
}

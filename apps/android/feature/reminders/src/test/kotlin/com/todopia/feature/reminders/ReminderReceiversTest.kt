package com.todopia.feature.reminders

import android.content.Intent
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.shadows.ShadowAlarmManager

@RunWith(RobolectricTestRunner::class)
internal class ReminderReceiversTest : ReminderTestBase() {
    private fun stored(task: String, fireIso: String) =
        StoredFire(timedFire(task, fireIso = fireIso), "Task $task", null)

    @Test
    fun theAlarmReceiverDeliversWhatIsDueAndRearms() {
        wiring.store.write(listOf(stored("due", "2026-11-23T09:59:00Z"), stored("next", "2026-11-23T10:40:00Z")))
        hook.fires = listOf(timedFire("next", fireIso = "2026-11-23T10:40:00Z"))

        ReminderReceiver().onReceive(app, ReminderIntents.toReceiver(app, ReminderIntents.ACTION_FIRE))

        assertNotNull(shown("task:due:"))
        assertEquals(at("2026-11-23T10:40:00Z").toEpochMilli(), assertNotNull(armed()).atMs)
    }

    @Test
    fun aBootRearmsFromTheAppsFires() {
        hook.fires = listOf(timedFire("next", fireIso = "2026-11-23T10:40:00Z"))

        BootReceiver().onReceive(app, Intent(Intent.ACTION_BOOT_COMPLETED))

        assertEquals(at("2026-11-23T10:40:00Z").toEpochMilli(), assertNotNull(armed()).atMs)
    }

    @Test
    fun aBootWhileTheAppCannotAnswerRearmsFromTheStore() {
        install(null)
        wiring.store.write(listOf(stored("next", "2026-11-23T10:40:00Z")))

        BootReceiver().onReceive(app, Intent(Intent.ACTION_BOOT_COMPLETED))

        assertEquals(at("2026-11-23T10:40:00Z").toEpochMilli(), assertNotNull(armed()).atMs)
    }

    @Test
    fun aBootDeliversWhatTheDeviceMissedWithinTheHour() {
        install(null)
        wiring.store.write(listOf(stored("missed", "2026-11-23T09:30:00Z"), stored("gone", "2026-11-23T08:00:00Z")))

        BootReceiver().onReceive(app, Intent(Intent.ACTION_BOOT_COMPLETED))

        assertNotNull(shown("task:missed:"))
        assertNull(shown("task:gone:"))
    }

    @Test
    fun everyClockAndUpdateBroadcastRearms() {
        for (action in listOf(
            Intent.ACTION_MY_PACKAGE_REPLACED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED
        )) {
            hook.computes = 0
            BootReceiver().onReceive(app, Intent(action))
            assertEquals(1, hook.computes, action)
        }
    }

    @Test
    fun theExactAlarmGrantChangingRecomputesAndRearms() {
        ShadowAlarmManager.setCanScheduleExactAlarms(false)
        hook.fires = listOf(timedFire("next", fireIso = "2026-11-23T10:40:00Z"))
        wiring.store.write(listOf(stored("next", "2026-11-23T10:40:00Z")))
        wiring.scheduler.rearm()
        hook.computes = 0

        ShadowAlarmManager.setCanScheduleExactAlarms(true)
        BootReceiver().onReceive(
            app,
            Intent(android.app.AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED)
        )

        assertEquals(1, hook.computes)
        assertEquals(at("2026-11-23T10:40:00Z").toEpochMilli(), assertNotNull(armed()).atMs)
    }

    @Test
    fun theManifestListensForTheExactAlarmGrantChanging() {
        val resolved = app.packageManager.queryBroadcastReceivers(
            Intent(
                android.app.AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED
            ).setPackage(app.packageName),
            0
        )
        assertEquals(
            listOf("com.todopia.feature.reminders.BootReceiver"),
            resolved.map { it.activityInfo.name }
        )
    }

    @Test
    fun aFireThatIsDueButNotYetDeliveredSurvivesTheAppsReschedule() {
        // The inexact alarm has not run yet: the app opens in the minute after the fire and recomputes (fires after now).
        wiring.store.write(listOf(stored("due", "2026-11-23T09:59:30Z")))
        hook.fires = listOf(timedFire("next", fireIso = "2026-11-23T10:40:00Z"))

        Reminders.reschedule(app)

        assertNotNull(shown("task:due:"))
        assertEquals(at("2026-11-23T10:40:00Z").toEpochMilli(), assertNotNull(armed()).atMs)
    }

    @Test
    fun anUnrelatedBroadcastIsIgnored() {
        BootReceiver().onReceive(app, Intent(Intent.ACTION_BATTERY_LOW))
        assertEquals(0, hook.computes)
    }

    @Test
    fun theManifestDeclaresTheReceiversAndPermissions() {
        val pm = app.packageManager
        val info = pm.getPackageInfo(
            app.packageName,
            android.content.pm.PackageManager.GET_RECEIVERS or android.content.pm.PackageManager.GET_PERMISSIONS
        )
        val receivers = info.receivers.orEmpty().associateBy { it.name }
        assertNotNull(receivers["com.todopia.feature.reminders.ReminderReceiver"])
        assertNotNull(receivers["com.todopia.feature.reminders.BootReceiver"])
        val perms = info.requestedPermissions.orEmpty().toSet()
        assertEquals(
            setOf(
                "android.permission.POST_NOTIFICATIONS",
                "android.permission.SCHEDULE_EXACT_ALARM",
                "android.permission.RECEIVE_BOOT_COMPLETED"
            ),
            perms.intersect(
                setOf(
                    "android.permission.POST_NOTIFICATIONS",
                    "android.permission.SCHEDULE_EXACT_ALARM",
                    "android.permission.RECEIVE_BOOT_COMPLETED"
                )
            )
        )
    }
}

package com.todopia.feature.reminders

import android.Manifest
import android.provider.Settings
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlarmManager

@RunWith(RobolectricTestRunner::class)
internal class ReminderPermissionsTest : ReminderTestBase() {
    @Test
    fun theNotificationPermissionIsNeededUntilGranted() {
        shadowOf(app).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
        assertTrue(ReminderPermissions.needsNotificationPermission(app))
        assertFalse(ReminderPermissions.notificationsEnabled(app))

        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        assertFalse(ReminderPermissions.needsNotificationPermission(app))
        assertTrue(ReminderPermissions.notificationsEnabled(app))
    }

    @Test
    @Config(sdk = [32])
    fun beforeApi33NoPermissionIsAsked() {
        assertFalse(ReminderPermissions.needsNotificationPermission(app))
    }

    @Test
    fun exactAlarmsFollowTheGrant() {
        ShadowAlarmManager.setCanScheduleExactAlarms(false)
        assertFalse(ReminderPermissions.canScheduleExact(app))
        ShadowAlarmManager.setCanScheduleExactAlarms(true)
        assertTrue(ReminderPermissions.canScheduleExact(app))
    }

    @Test
    @Config(sdk = [30])
    fun beforeApi31ExactAlarmsAreAlwaysAllowed() {
        ShadowAlarmManager.setCanScheduleExactAlarms(false)
        assertTrue(ReminderPermissions.canScheduleExact(app))
    }

    @Test
    fun theSettingsIntentNamesThisAppsExactAlarmScreen() {
        val intent = ReminderPermissions.exactAlarmSettingsIntent(app)
        assertEquals(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, intent.action)
        assertEquals("package:${app.packageName}", intent.dataString)
    }
}

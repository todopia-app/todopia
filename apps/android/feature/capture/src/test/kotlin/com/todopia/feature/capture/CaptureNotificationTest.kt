package com.todopia.feature.capture

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class CaptureNotificationTest : CaptureTestBase() {
    private val manager get() = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    @Test
    fun isOffByDefault() {
        assertFalse(CaptureNotification.isEnabled(app))
        assertTrue(shadowOf(manager).allNotifications.isEmpty())
    }

    @Test
    fun enablingPostsAnOngoingSilentNotificationOnItsChannel() {
        assertTrue(CaptureNotification.setEnabled(app, true))

        val notification = shadowOf(manager).allNotifications.single()
        assertTrue(notification.flags and Notification.FLAG_ONGOING_EVENT != 0)
        assertEquals(CaptureNotification.CHANNEL_ID, notification.channelId)
        assertEquals(Notification.VISIBILITY_PUBLIC, notification.visibility)
        assertNotNull(notification.contentIntent)
        val channel = assertNotNull(manager.getNotificationChannel(CaptureNotification.CHANNEL_ID))
        assertEquals(NotificationManager.IMPORTANCE_LOW, channel.importance)
        assertTrue(CaptureNotification.isEnabled(app))
    }

    @Test
    fun disablingCancelsItAndRemembersTheChoice() {
        CaptureNotification.setEnabled(app, true)
        assertTrue(CaptureNotification.setEnabled(app, false))

        assertTrue(shadowOf(manager).allNotifications.isEmpty())
        assertFalse(CaptureNotification.isEnabled(app))
    }

    @Test
    fun enablingWithoutNotificationPermissionFailsAndChangesNothing() {
        shadowOf(manager).setNotificationsEnabled(false)

        assertFalse(CaptureNotification.setEnabled(app, true))

        assertTrue(shadowOf(manager).allNotifications.isEmpty())
        assertFalse(CaptureNotification.isEnabled(app))
    }

    @Test
    fun aBootRepostsItWhenEnabledAndNotOtherwise() {
        CaptureBootReceiver().onReceive(app, Intent(Intent.ACTION_BOOT_COMPLETED))
        assertTrue(shadowOf(manager).allNotifications.isEmpty())

        CaptureNotification.setEnabled(app, true)
        manager.cancelAll()
        CaptureBootReceiver().onReceive(app, Intent(Intent.ACTION_BOOT_COMPLETED))
        assertEquals(1, shadowOf(manager).allNotifications.size)

        manager.cancelAll()
        CaptureBootReceiver().onReceive(app, Intent(Intent.ACTION_MY_PACKAGE_REPLACED))
        assertEquals(1, shadowOf(manager).allNotifications.size)
    }
}

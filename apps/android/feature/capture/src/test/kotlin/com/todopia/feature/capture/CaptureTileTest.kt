package com.todopia.feature.capture

import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
class CaptureTileTest : CaptureTestBase() {
    // The API 34 branch uses the PendingIntent overload, which Robolectric does not shadow; API 33 covers the Intent one.
    @Test
    @Config(sdk = [33])
    fun aClickOpensTheCaptureWindow() {
        val service = Robolectric.setupService(CaptureTileService::class.java)
        service.onClick()

        val started = assertNotNull(shadowOf(app).nextStartedActivity)
        assertEquals(CaptureActivity::class.java.name, started.component?.className)
        assertEquals(CaptureIntents.ACTION_CAPTURE, started.action)
    }

    @Test
    @Config(sdk = [26])
    fun addingTheTileCannotBeRequestedBelowApi33() {
        assertFalse(CaptureTiles.requestAdd(app))
    }
}

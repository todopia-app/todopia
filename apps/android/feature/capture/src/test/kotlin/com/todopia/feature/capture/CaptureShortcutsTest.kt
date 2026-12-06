package com.todopia.feature.capture

import androidx.core.content.pm.ShortcutManagerCompat
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class CaptureShortcutsTest : CaptureTestBase() {
    @Test
    fun publishesOneDynamicShortcutThatOpensTheCaptureWindow() {
        assertTrue(CaptureShortcuts.publish(app))
        CaptureShortcuts.publish(app)

        val shortcut = ShortcutManagerCompat.getDynamicShortcuts(app).single()
        assertEquals(CaptureActivity::class.java.name, shortcut.intent.component?.className)
        assertEquals(CaptureIntents.ACTION_CAPTURE, shortcut.intent.action)
        assertEquals("New task", shortcut.shortLabel.toString())
    }
}

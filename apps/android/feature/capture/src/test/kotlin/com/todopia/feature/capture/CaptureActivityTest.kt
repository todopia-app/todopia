package com.todopia.feature.capture

import android.app.KeyguardManager
import android.content.Context
import android.os.Looper
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config

// The window flags and ADJUST_RESIZE are deprecated yet exactly what the window must still set on API 26-29.
@Suppress("DEPRECATION")
@RunWith(RobolectricTestRunner::class)
class CaptureActivityTest : CaptureTestBase() {
    private fun launch(): ActivityController<CaptureActivity> =
        Robolectric.buildActivity(CaptureActivity::class.java, CaptureIntents.open(app)).setup()

    private fun ActivityController<CaptureActivity>.input(): EditText = get().findViewById(R.id.capture_input)

    private fun ActivityController<CaptureActivity>.type(text: String) = input().setText(text)

    private fun ActivityController<CaptureActivity>.done() = input().onEditorAction(EditorInfo.IME_ACTION_DONE)

    private fun ActivityController<CaptureActivity>.plus() =
        get().findViewById<View>(R.id.capture_add_button).performClick()

    @Test
    fun startsWithTheFieldFocusedAndTheKeyboardRequestedInTheFirstFrame() {
        val controller = launch()
        val activity = controller.get()
        assertTrue(controller.input().isFocused)
        assertEquals(EditText::class, controller.input()::class)
        val mode = activity.window.attributes.softInputMode
        assertEquals(
            WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE,
            mode and WindowManager.LayoutParams.SOFT_INPUT_MASK_STATE
        )
        assertEquals(
            WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE,
            mode and WindowManager.LayoutParams.SOFT_INPUT_MASK_ADJUST
        )
    }

    @Test
    fun showsOverTheLockScreenWithoutTurningTheScreenOn() {
        val activity = launch().get()
        assertTrue(shadowOf(activity).showWhenLocked)
        assertEquals(0, activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }

    @Test
    @Config(sdk = [26])
    fun onApi26TheWindowFlagShowsItOverTheLockScreen() {
        val activity = launch().get()
        assertTrue(activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED != 0)
    }

    @Test
    fun doneSavesExactlyOneEntryAndCloses() {
        val controller = launch()
        controller.type("  Buy milk  ")
        controller.done()

        val saved = queued().single()
        assertEquals("Buy milk", saved.title)
        assertEquals(36, saved.id.length)
        assertTrue(saved.capturedAtMillis > 0)
        assertTrue(controller.get().isFinishing)
    }

    @Test
    fun plusSavesClearsAndStaysOpenForTheNextTask() {
        val controller = launch()
        controller.type("First")
        controller.plus()

        assertEquals(listOf("First"), queued().map { it.title })
        assertEquals("", controller.input().text.toString())
        assertFalse(controller.get().isFinishing)

        controller.type("Second")
        controller.done()
        assertEquals(listOf("First", "Second"), queued().map { it.title })
        assertEquals(2, queued().map { it.id }.toSet().size)
        assertTrue(controller.get().isFinishing)
    }

    @Test
    fun blankInputAppendsNothingAndDoneJustCloses() {
        val controller = launch()
        controller.type(" \t ")
        controller.plus()
        assertTrue(queued().isEmpty())
        assertFalse(controller.get().isFinishing)

        controller.done()
        assertTrue(queued().isEmpty())
        assertTrue(controller.get().isFinishing)
    }

    @Test
    fun backClosesAndKeepsWhatWasTyped() {
        val controller = launch()
        controller.type("A thought")
        controller.get().onBackPressed()

        assertEquals(listOf("A thought"), queued().map { it.title })
        assertTrue(controller.get().isFinishing)
    }

    @Test
    fun aTapOutsideTheCardClosesAndAnEmptyFieldSavesNothing() {
        val controller = launch()
        val scrim = controller.get().findViewById<View>(R.id.capture_card).parent as View
        scrim.performClick()
        assertTrue(queued().isEmpty())
        assertTrue(controller.get().isFinishing)
    }

    @Test
    fun aTapOnTheCardDoesNotClose() {
        val controller = launch()
        controller.get().findViewById<View>(R.id.capture_card).performClick()
        assertFalse(controller.get().isFinishing)
    }

    @Test
    fun leavingTheScreenSavesTheDraftAndClosesTheWindow() {
        val controller = launch()
        controller.type("Unsent")
        controller.pause().stop()

        assertEquals(listOf("Unsent"), queued().map { it.title })
        assertTrue(controller.get().isFinishing)
    }

    @Test
    fun theKeyboardGoingAwayAfterItShowedClosesTheWindow() {
        val controller = launch()
        controller.type("Back with keyboard up")
        controller.get().onImeVisibilityChanged(false)
        assertFalse(controller.get().isFinishing, "a keyboard that never showed does not close the window")

        controller.get().onImeVisibilityChanged(true)
        controller.get().onImeVisibilityChanged(false)

        assertTrue(controller.get().isFinishing)
        assertEquals(listOf("Back with keyboard up"), queued().map { it.title })
    }

    @Test
    fun theKeyboardGoingAwayWhileTheWindowIsClosingSavesNothingMore() {
        val controller = launch()
        controller.type("Once")
        controller.get().onImeVisibilityChanged(true)
        controller.done()
        assertTrue(controller.get().isFinishing)

        controller.get().onImeVisibilityChanged(false)
        controller.get().onBackPressed()

        assertEquals(listOf("Once"), queued().map { it.title })
    }

    @Test
    fun leavingTheScreenWithAFailedWriteKeepsTheTextAndTheWindow() {
        val controller = launch()
        controller.type("Precious")
        // A directory where the queue file goes: the append fails.
        java.io.File(app.noBackupFilesDir, CaptureQueue.QUEUE_NAME).mkdirs()
        controller.pause().stop()

        assertEquals("Precious", controller.input().text.toString())
        assertFalse(controller.get().isFinishing)
        java.io.File(app.noBackupFilesDir, CaptureQueue.QUEUE_NAME).delete()
    }

    @Test
    fun aLongTitleIsCappedLikeTheOthers() {
        val controller = launch()
        controller.type("x".repeat(900))
        controller.done()
        assertEquals(MAX_TITLE_CODE_POINTS, queued().single().title.length)
    }

    @Test
    fun aSaveWhileTheAppRunsReachesItsSink() {
        val received = mutableListOf<CaptureEntry>()
        Capture.install { entries ->
            received += entries
            true
        }
        val controller = launch()
        controller.type("Live")
        controller.done()
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals(listOf("Live"), received.map { it.title })
        assertTrue(queued().isEmpty())
    }

    @Test
    fun showsNoUserData() {
        val controller = launch()
        assertEquals("", controller.input().text.toString())
        assertNotNull(controller.input().hint)
    }

    private fun keyguard() = shadowOf(app.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager)

    @Test
    fun withoutUnlockingOffAndADeviceLockedTheInputWaitsForTheKeyguard() {
        CaptureSettings.setCaptureWithoutUnlocking(app, false)
        keyguard().setKeyguardLocked(true)

        val activity = Robolectric.buildActivity(CaptureActivity::class.java, CaptureIntents.open(app)).setup().get()

        assertNull(activity.findViewById<View>(R.id.capture_input), "no input while the keyguard is up")
        assertFalse(activity.isFinishing)

        // Robolectric's shadow reports the dismissal as succeeded when the lock goes away.
        keyguard().setKeyguardLocked(false)

        assertNotNull(activity.findViewById<View>(R.id.capture_input))
        assertFalse(activity.isFinishing)
    }

    @Test
    fun aCancelledUnlockClosesTheWindowWithoutShowingTheInput() {
        CaptureSettings.setCaptureWithoutUnlocking(app, false)
        keyguard().setKeyguardLocked(true)
        val activity = Robolectric.buildActivity(CaptureActivity::class.java, CaptureIntents.open(app)).setup().get()

        keyguard().setKeyguardLocked(true) // the shadow reports a second request while locked as a cancel

        assertNull(activity.findViewById<View>(R.id.capture_input))
        assertTrue(activity.isFinishing)
    }

    @Test
    fun withoutUnlockingOffAnUnlockedDeviceOpensAtOnce() {
        CaptureSettings.setCaptureWithoutUnlocking(app, false)
        keyguard().setKeyguardLocked(false)
        val controller = launch()
        assertNotNull(controller.get().findViewById<View>(R.id.capture_input))
    }

    @Test
    fun withoutUnlockingOnALockedDeviceOpensAtOnce() {
        keyguard().setKeyguardLocked(true)
        val controller = launch()
        assertTrue(controller.input().isFocused)
        assertFalse(controller.get().isFinishing)
    }
}

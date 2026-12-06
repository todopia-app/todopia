package com.todopia.app.smoke

import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import com.todopia.app.R
import org.junit.Assert.assertFalse
import org.junit.Test

/**
 * The expired account (billing spec §5.4) on the real runtime: the read-only strip, a refused edit that changes nothing
 * and says why, New task opening no field, and the data still there to read. `scripts/android-smoke.sh` runs this class
 * alone, after the other scenarios, with the smoke account's access ended by the server's dev-only
 * `worker dev-billing-set` and given back afterwards; run by hand only in that state.
 */
class ExpiredSmokeTest : SmokeTest() {
    private val inTasks = hasAnyAncestor(hasTestTag(TAG_TASKS))
    private val paused get() = s(R.string.editing_paused)

    @Test
    fun anExpiredAccountReadsButDoesNotEdit() {
        // The entitlement's delta may come after the shell: the strip appears once it is in the store.
        waitFor(hasText(s(R.string.access_strip_ended)), STARTUP_MS)

        openTasks()
        val box = hasContentDescription("Smoke complete me") and isCheckbox() and inTasks
        waitFor(box).performClick()
        waitText(paused)
        waitFor(box).assertIsOff()

        desc(s(R.string.new_task)).performClick()
        waitText(paused)
        rule.waitForIdle()
        assertFalse("New task opens no field while editing is paused", exists(editorPane))

        openTaskFromTasks("Smoke complete me")
    }
}

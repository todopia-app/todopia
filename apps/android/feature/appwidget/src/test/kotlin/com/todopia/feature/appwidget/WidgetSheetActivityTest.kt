package com.todopia.feature.appwidget

import android.content.Intent
import android.os.Looper
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.model.schedule.Schedule
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The sheet's window over the app's real wiring (the widgets' data source and actions; spec 2026-11-25 §5, §6). */
@RunWith(AndroidJUnit4::class)
internal class WidgetSheetActivityTest : WidgetTestBase() {
    @get:Rule
    val rule = createEmptyComposeRule()

    /** 14:30-15:30 Berlin on Monday. */
    private val call = timed("call", "2026-11-23T13:30:00Z", "2026-11-23T14:30:00Z").copy(title = "Call")

    private fun launch(seed: SheetSeed?): ActivityScenario<WidgetSheetActivity> {
        val intent = Intent(app, WidgetSheetActivity::class.java)
        seed?.into(intent)
        return ActivityScenario.launch(intent)
    }

    private fun finished(scenario: ActivityScenario<WidgetSheetActivity>): Boolean {
        if (scenario.state == Lifecycle.State.DESTROYED) return true
        var finishing = false
        scenario.onActivity { finishing = it.isFinishing }
        return finishing
    }

    private fun seedOf(taskId: String?, start: Int = 14 * 60 + 30) =
        seed(taskId = taskId, start = start, end = if (taskId == null) null else start + 60).copy(title = "Call")

    @Test
    fun anIntentWithoutASeedFinishesAtOnce() {
        val scenario = launch(null)
        assertEquals(Lifecycle.State.DESTROYED, scenario.state)
    }

    @Test
    fun aShiftIsTheTasksNewScheduleThroughTheAppsActions() {
        reader = reader(listOf(call))
        launch(seedOf("call"))
        rule.onAllNodesWithText("Call").assertCountEquals(2)
        rule.onNodeWithText("+1h").performClick()
        rule.waitForIdle()
        val write = actions.reschedules.single()
        assertEquals("call", write.taskId)
        val s = write.schedule as Schedule.Timed
        assertEquals(Instant.parse("2026-11-23T14:30:00Z"), s.startAt)
        assertEquals(Instant.parse("2026-11-23T15:30:00Z"), s.endAt)
    }

    @Test
    fun theCheckboxRunsTheAppsToggle() {
        reader = reader(listOf(call))
        launch(seedOf("call"))
        // The header's box (the card's is the second).
        rule.onAllNodesWithContentDescription("Complete Call")[0].performClick()
        rule.waitForIdle()
        assertEquals(listOf(Toggle("call", null, true)), toggles)
    }

    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun deleteRunsTheAppsDeleteAndCloses() {
        reader = reader(listOf(call))
        val scenario = launch(seedOf("call"))
        rule.onNodeWithContentDescription("Delete task").performClick()
        rule.onNodeWithText("Delete").performClick()
        rule.waitForIdle()
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(Delete("call", null, null)), actions.deletes)
        assertTrue(finished(scenario))
    }

    @Test
    fun openInAppStartsTheAppOnTheTaskAndCloses() {
        reader = reader(listOf(call))
        val scenario = launch(seedOf("call"))
        rule.onNodeWithContentDescription("Open in app").performClick()
        rule.waitForIdle()
        shadowOf(Looper.getMainLooper()).idle()
        val open = assertNotNull(shadowOf(app).nextStartedActivity)
        assertEquals(WidgetIntents.ACTION_OPEN_TASK, open.action)
        assertEquals("call", open.getStringExtra(WidgetIntents.EXTRA_TASK_ID))
        assertTrue(finished(scenario))
    }

    @Test
    fun aTaskDeletedSinceTheWidgetDrewItClosesTheSheet() {
        val scenario = launch(seedOf("gone"))
        rule.waitForIdle()
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(finished(scenario))
    }

    @Test
    fun addingATaskCreatesItAtTheTappedHourForTheDefaultLength() {
        launch(seedOf(null, start = 16 * 60))
        rule.onNodeWithText("New task").performClick()
        rule.onNodeWithText("New task").performTextInput("Dentist")
        rule.onNodeWithText("Add").performClick()
        rule.waitForIdle()
        val created = actions.creates.single()
        assertEquals("Dentist", created.title)
        val s = created.schedule as Schedule.Timed
        assertEquals(Instant.parse("2026-11-23T15:00:00Z"), s.startAt)
    }
}

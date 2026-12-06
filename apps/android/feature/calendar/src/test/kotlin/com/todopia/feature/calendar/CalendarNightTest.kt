// Hide the night on the calendar (spec 2026-11-30 §2, §5, §6, §8; the web's NightStrip.browser.test.ts and the
// Calendar.browser.test.ts night cases for what a phone has): the strip, the hidden cards and their counts, the open
// and the collapse, the hold to open, the drops kept out of the night, the handles and the reveal.
package com.todopia.feature.calendar

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pinch
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appponents.PlannerSnapshot
import com.todopia.core.atWallTime
import com.todopia.feature.calendar.ui.NIGHT_CHIP_TAG
import com.todopia.model.schedule.Schedule
import com.todopia.model.view.CalendarViewKind
import com.todopia.model.view.Night
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CalendarNightTest {
    @get:Rule
    val rule = createComposeRule()

    private val actions = RecordingActions()
    private val zone = CalendarPreviewData.ZONE
    private val monday: LocalDate = CalendarPreviewData.TODAY
    private lateinit var planner: MutableState<PlannerSnapshot>
    private val highlight = mutableStateOf<CalendarHighlight?>(null)
    private lateinit var state: MutableState<CalendarState>

    private val density: Float get() = rule.density.density

    /** Monday in Day view from [scrollMinute], the night [night] (the preview week: Gym 07:00–08:00, done). */
    private fun show(night: Night?, scrollMinute: Int = 0) {
        val base = CalendarPreviewData.snapshot()
        val prefs = if (night == null) base.prefs else base.prefs.copy(night = night)
        planner = mutableStateOf(PlannerSnapshot(base.reader, prefs, base.zone, base.locale, base.now))
        val initial = CalendarState.initial()
        state = mutableStateOf(CalendarState(initial.view.copy(view = CalendarViewKind.DAY), monday, scrollMinute))
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                CalendarScreen(
                    planner,
                    state.value,
                    actions,
                    Modifier.fillMaxSize().testTag(SCREEN),
                    highlight = highlight.value
                )
            }
        }
        rule.waitForIdle()
    }

    private fun node(description: String) = rule.onNodeWithContentDescription(description, substring = true)

    private fun exists(description: String): Boolean = rule.onAllNodesWithContentDescriptionSubstring(description) > 0

    private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onAllNodesWithContentDescriptionSubstring(
        description: String
    ): Int = onAllNodes(androidx.compose.ui.test.hasContentDescription(description, substring = true))
        .fetchSemanticsNodes().size

    private fun boundsOf(description: String) = node(description).fetchSemanticsNode().boundsInRoot

    private fun at(minute: Int) = atWallTime(monday, minute, zone)

    @Test
    fun offTheCalendarHasNoNightControlsAndShowsEveryCard() {
        show(null)
        assertTrue(!exists("Show night hours"))
        node("Gym, Mon 23 Nov").assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithTag(NIGHT_CHIP_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test
    fun aCollapsedNightHidesACardWhollyInsideItAndCountsItOnTheStripAndInTheLabel() {
        show(Night(true, 60, 480))
        assertTrue(!exists("Gym, Mon 23 Nov"), "07:00–08:00 lies wholly in 01:00–08:00")
        node("Show night hours, 1:00 AM–8:00 AM, 1 item hidden").assertIsDisplayed()
        assertEquals(1, rule.onAllNodesWithTag(NIGHT_CHIP_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
        // The day after the night keeps its cards.
        node("Stand-up, Mon 23 Nov").assertIsDisplayed()
    }

    @Test
    fun aCardCrossingTheStripsEdgeIsDrawnAndNotCounted() {
        show(Night(true, 60, 450))
        node("Gym, Mon 23 Nov").assertIsDisplayed()
        node("Show night hours, 1:00 AM–7:30 AM, 0 items hidden").assertExists()
        assertEquals(0, rule.onAllNodesWithTag(NIGHT_CHIP_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test
    fun theLabelOpensTheNightWithItsHandlesAndCollapseClosesIt() {
        show(Night(true, 60, 480))
        node("Show night hours").performClick()
        rule.waitForIdle()
        node("Gym, Mon 23 Nov").assertExists()
        node("Night starts at 1 AM").assertExists()
        node("Night ends at 8 AM").assertExists()
        node("Collapse night hours").performClick()
        rule.waitForIdle()
        assertTrue(!exists("Gym, Mon 23 Nov"))
        node("Show night hours").assertExists()
        assertEquals(0, actions.writes, "opening is a view state: no write")
    }

    @Test
    fun aTapOnTheStripAcrossTheDayOpensTheNight() {
        show(Night(true, 60, 480))
        val label = boundsOf("Show night hours")
        val stand = boundsOf("Stand-up, Mon 23 Nov")
        rule.onNodeWithTag(SCREEN).performTouchInput { click(Offset(stand.center.x, label.center.y)) }
        rule.waitForIdle()
        node("Night starts at 1 AM").assertExists()
        assertTrue(actions.drafts.isEmpty())
    }

    @Test
    fun aDragRestingOnTheStripOpensTheNightAfterTheHoldNotBeforeAndCollapsesItAfterTheDrop() {
        show(Night(true, 60, 480))
        val label = boundsOf("Show night hours")
        val start = boundsOf("Lunch with Ana, ").center
        val strip = Offset(start.x, label.center.y)
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(LONG_PRESS)
            moveTo(start + Offset(0f, -40 * density))
            moveTo(strip)
        }
        rule.mainClock.advanceTimeBy(300)
        assertTrue(!exists("Night starts at"), "the hold has not filled yet")
        rule.mainClock.advanceTimeBy(500)
        node("Night starts at 1 AM").assertExists()
        // Opened at the strip's top: the finger is near 01:00 now; two hours down is inside the night.
        rule.onNodeWithTag(SCREEN).performTouchInput {
            moveBy(Offset(0f, 60 * density))
            moveBy(Offset(0f, 60 * density))
            up()
        }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        // Dropped in the opened night; the auto-opened night collapses again and its chip takes the card.
        assertEquals(1, actions.rescheduled.size)
        val s = actions.rescheduled.single().schedule as Schedule.Timed
        assertTrue(s.startAt >= at(60) && s.endAt <= at(480), "landed in the night: $s")
        node("Show night hours").assertExists()
        assertTrue(!exists("Night starts at"))
    }

    @Test
    fun passingOverTheStripAndDroppingOnItWithoutTheHoldLandsJustOutsideTheNight() {
        show(Night(true, 60, 480))
        val label = boundsOf("Show night hours")
        val start = boundsOf("Lunch with Ana, ").center
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(start)
            advanceEventTime(LONG_PRESS)
            moveTo(start + Offset(0f, -40 * density))
            moveTo(Offset(start.x, label.center.y))
            up()
        }
        rule.waitForIdle()
        // Came from below: 08:00–09:00, wholly visible, the hour kept.
        assertEquals(
            listOf(RecordingActions.Reschedule("lunch", null, Schedule.Timed(at(480), at(540), zone.id))),
            actions.rescheduled
        )
        node("Show night hours").assertExists()
    }

    @Test
    fun aHandleDraggedAnHourDownSetsTheRangeOnceOnRelease() {
        show(Night(true, 60, 480))
        node("Show night hours").performClick()
        rule.waitForIdle()
        val handle = boundsOf("Night starts at 1 AM").center
        val hour = 60 * density // the default zoom is 1 dp a minute
        node("Night starts at 1 AM").performTouchInput {
            down(center)
            moveBy(Offset(0f, hour / 3))
            moveBy(Offset(0f, hour / 3))
            moveBy(Offset(0f, hour / 3))
            up()
        }
        rule.waitForIdle()
        assertEquals(listOf(120 to 480), actions.nightHours)
        assertTrue(handle.y > 0f)
    }

    @Test
    fun showInTheCalendarOnAHiddenTaskOpensTheNight() {
        show(Night(true, 60, 480), scrollMinute = 12 * 60)
        assertTrue(!exists("Gym, Mon 23 Nov"))
        // "Show in the calendar": the app moves the calendar an hour before the task and points it out.
        state.value = state.value.copy(scrollMinute = 6 * 60)
        highlight.value = CalendarHighlight("gym", null, 1L)
        rule.waitForIdle()
        node("Gym, Mon 23 Nov").assertIsDisplayed()
        node("Night starts at 1 AM").assertExists()
    }

    // ---- Review fixes ----

    @Test
    fun scrollingAndZoomingWithTheNightCollapsedBuildNoHatchPathAfterTheFirst() {
        show(Night(true, 60, 480))
        rule.onNodeWithTag(SCREEN).performTouchInput { swipeUp() }
        rule.waitForIdle()
        val built = com.todopia.feature.calendar.ui.hatchBuilds
        for (i in 0 until 3) {
            rule.onNodeWithTag(SCREEN).performTouchInput { swipeDown() }
            rule.onNodeWithTag(SCREEN).performTouchInput { swipeUp() }
        }
        rule.onNodeWithTag(SCREEN).performTouchInput {
            pinch(
                center - Offset(0f, 50f),
                center - Offset(0f, 200f),
                center + Offset(0f, 50f),
                center + Offset(0f, 200f)
            )
        }
        rule.waitForIdle()
        assertEquals(
            built,
            com.todopia.feature.calendar.ui.hatchBuilds,
            "the grid's and the gutter's bands keep their paths"
        )
    }

    @Test
    fun theCollapseButtonAndTheLabelAreActivatedBySemanticsAndTheHandlesAreAdjustable() {
        show(Night(true, 60, 480))
        node("Show night hours").performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        val start = node("Night starts at 1 AM")
        start.assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo))
        start.assertHeightIsAtLeast(48.dp)
        node("Collapse night hours").assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp)
        start.performSemanticsAction(SemanticsActions.SetProgress) { it(120f) }
        rule.waitForIdle()
        assertEquals(listOf(120 to 480), actions.nightHours)
        node("Collapse night hours").performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        node("Show night hours").assertExists()
        assertTrue(!exists("Night starts at"))
    }

    @Test
    fun aRevealAskedForWhileAGestureHoldsTheAxisIsDropped() {
        show(Night(true, 60, 480), scrollMinute = 12 * 60)
        val lunch = boundsOf("Lunch with Ana, ").center
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(lunch)
            advanceEventTime(LONG_PRESS)
            moveTo(lunch + Offset(0f, 20 * density))
        }
        rule.mainClock.advanceTimeByFrame()
        state.value = state.value.copy(scrollMinute = 6 * 60)
        highlight.value = CalendarHighlight("gym", null, 2L)
        Snapshot.sendApplyNotifications()
        rule.mainClock.advanceTimeBy(500)
        val before = exists("Night starts at")
        rule.onNodeWithTag(SCREEN).performTouchInput { up() }
        assertTrue(!before, "not opened while held")
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertTrue(!exists("Night starts at"), "the night stays collapsed (moves: ${actions.rescheduled})")
        assertTrue(!exists("Gym, Mon 23 Nov"))
    }

    @Test
    fun theLabelOfAStripAtTheDaysEndOpensTheNightByATouch() {
        // The strip of a wrapped night's evening (or one ending at midnight) is the last thing of the day: with the grid
        // scrolled to its end, the label stands on the grid's bottom edge (device smoke, 2026-11-30).
        show(Night(true, 22 * 60, 0), scrollMinute = 23 * 60)
        rule.onNodeWithTag(SCREEN).performTouchInput { swipeUp() }
        rule.waitForIdle()
        node("Show night hours").performClick()
        rule.waitForIdle()
        node("Night starts at 10 PM").assertExists()
    }

    private companion object {
        const val SCREEN = "calendar"
        const val LONG_PRESS = 700L
    }
}

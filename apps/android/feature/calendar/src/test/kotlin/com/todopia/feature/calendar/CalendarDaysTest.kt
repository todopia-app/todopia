package com.todopia.feature.calendar

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.feature.calendar.ui.DATE_CELL_TAG
import com.todopia.feature.calendar.ui.DATE_CORNER_TAG
import com.todopia.feature.calendar.ui.DATE_ROW_HEIGHT
import com.todopia.feature.calendar.ui.DENSE_DATE_ROW_HEIGHT
import com.todopia.model.view.CalendarViewKind
import com.todopia.model.view.CalendarViewState
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * The phone's day counts and date row per window (owner 2026-11-23, landscape spec §3): 1–3 days in portrait, 1–7 in
 * landscape, a stored count above the window's most shown as the most and back on a wider window; the one-line date
 * row on a short calendar, keeping its cells' semantics; nothing of the ribbon in the date row's gutter corner.
 */
@RunWith(AndroidJUnit4::class)
class CalendarDaysTest {
    @get:Rule
    val rule = createComposeRule()

    private val actions = RecordingActions()

    private fun show(view: CalendarViewState, compact: MutableState<Boolean>) {
        val planner = mutableStateOf(CalendarPreviewData.snapshot())
        val state = CalendarState(view, null, 8 * 60)
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                CalendarScreen(planner, state, actions, Modifier.fillMaxSize().testTag(SCREEN), compact = compact.value)
            }
        }
        rule.waitForIdle()
    }

    private val today = "Monday 23 November, today"

    private fun cellHeight(): Float = rule.onNodeWithContentDescription(today).fetchSemanticsNode().boundsInRoot.height

    private fun assertCountsOffered(offered: List<String>, absent: List<String>) {
        for (label in offered) rule.onNodeWithContentDescription(label).assertExists()
        for (label in absent) {
            assertEquals(0, rule.onAllNodes(hasContentDescription(label)).fetchSemanticsNodes().size, label)
        }
    }

    @Test
    @Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
    fun portraitOffersOneToThreeDaysWithTheTwoLineDateRow() {
        show(CalendarViewState(CalendarViewKind.DAY), mutableStateOf(true))
        assertEquals(DATE_ROW_HEIGHT.value * rule.density.density, cellHeight(), 1f)
        rule.onNodeWithText("Day").performClick()
        rule.waitForIdle()
        assertCountsOffered(listOf("Day", "2 days", "3 days"), listOf("4 days", "6 days", "Week"))
        rule.onNodeWithContentDescription("2 days").performClick()
        rule.waitForIdle()
        assertEquals(CalendarViewKind.DAYS, actions.states.last().view.view)
        assertEquals(2, actions.states.last().view.days)
        rule.onNodeWithText("2 days").assertExists()
    }

    @Test
    @Config(qualifiers = "w870dp-h411dp-land-xxhdpi")
    fun landscapeOffersOneToSevenDaysWithTheOneLineDateRow() {
        show(CalendarViewState(CalendarViewKind.DAY), mutableStateOf(false))
        // One line, and the cell is still a heading named by its date.
        assertEquals(DENSE_DATE_ROW_HEIGHT.value * rule.density.density, cellHeight(), 1f)
        rule.onNodeWithContentDescription(today)
            .assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading))
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.TestTag, DATE_CELL_TAG))
        rule.onNodeWithText("Day").performClick()
        rule.waitForIdle()
        assertCountsOffered(listOf("Day", "2 days", "3 days", "4 days", "5 days", "6 days", "Week"), listOf("8 days"))
        rule.onNodeWithContentDescription("5 days").performClick()
        rule.waitForIdle()
        assertEquals(CalendarViewKind.DAYS, actions.states.last().view.view)
        assertEquals(5, actions.states.last().view.days)
        rule.onNodeWithContentDescription("Friday 27 November").assertIsDisplayed()
        rule.onNodeWithContentDescription("Saturday 28 November").assertIsNotDisplayed()
    }

    @Test
    @Config(qualifiers = "w870dp-h411dp-land-xxhdpi")
    fun aStoredCountAboveTheWindowsMostShowsAsItAndComesBack() {
        val compact = mutableStateOf(false)
        show(CalendarViewState(CalendarViewKind.DAYS, days = 5), compact)
        rule.onNodeWithText("5 days").assertExists()
        compact.value = true
        rule.waitForIdle()
        rule.onNodeWithText("3 days").assertExists()
        rule.onNodeWithContentDescription("Thursday 26 November").assertIsNotDisplayed()
        compact.value = false
        rule.waitForIdle()
        rule.onNodeWithText("5 days").assertExists()
        rule.onNodeWithContentDescription("Friday 27 November").assertIsDisplayed()
        // The rotation chose nothing: whatever was reported still stores 5 days.
        actions.states.lastOrNull()?.let { assertEquals(5, it.view.days) }
    }

    @Test
    @Config(qualifiers = "w870dp-h411dp-land-xxhdpi")
    fun noDateCellDrawsInTheGutterCornerWhileTheRibbonMoves() {
        show(CalendarViewState(CalendarViewKind.DAYS, days = 3), mutableStateOf(false))
        val corner = rule.onNodeWithTag(DATE_CORNER_TAG).fetchSemanticsNode().boundsInRoot
        val screen = rule.onNodeWithTag(SCREEN).fetchSemanticsNode().boundsInRoot
        assertEquals(screen.left, corner.left, 1f)
        assertTrue(corner.width > 0f)
        // Mid-drag the left day is partly behind the gutter: what shows of it starts at the corner's end.
        rule.onNodeWithTag(SCREEN).performTouchInput {
            down(center)
            moveBy(Offset(-width / 8f, 0f))
            moveBy(Offset(-width / 16f, 0f))
        }
        rule.waitForIdle()
        val shown = rule.onAllNodesWithTag(DATE_CELL_TAG).fetchSemanticsNodes()
            .map { it.boundsInRoot }
            .filter { it.width > 0f && it.height > 0f }
        assertTrue(shown.isNotEmpty())
        val first = shown.minOf { it.left }
        assertTrue(
            first >= corner.right - 1f,
            "a date cell starts at $first, inside the corner ending at ${corner.right}"
        )
        assertTrue(abs(first - corner.right) <= 1f, "the cells start where the corner ends")
        rule.onNodeWithTag(SCREEN).performTouchInput { up() }
    }

    private companion object {
        const val SCREEN = "calendar"
    }
}

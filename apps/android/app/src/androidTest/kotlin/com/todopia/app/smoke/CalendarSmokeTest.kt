package com.todopia.app.smoke

import android.content.pm.ActivityInfo
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pinch
import androidx.compose.ui.test.swipe
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.swipeUp
import com.todopia.feature.account.R as AccountR
import com.todopia.feature.calendar.R as CalR
import com.todopia.feature.tasks.R as TasksR
import org.junit.Test

/** The calendar: every day count, paging, the pinch to the zoom's floor, the hidden night. */
class CalendarSmokeTest : SmokeTest() {
    private fun label(n: Int): String = when (n) {
        1 -> s(CalR.string.cal_view_day)
        7 -> s(CalR.string.cal_view_week)
        else -> plural(CalR.plurals.cal_view_days, n)
    }

    private fun chooseDays(n: Int) {
        val chip = hasClickLabel(s(CalR.string.cal_change_view))
        waitFor(chip).performClick()
        desc(label(n)).performClick()
        waitFor(chip and hasText(label(n)))
    }

    @Test
    fun everyDayCountInPortraitAndAWeekInLandscape() {
        openCalendar()
        for (n in 1..3) chooseDays(n)
        rotate(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE)
        for (n in listOf(4, 7)) chooseDays(n)
        rotate(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT)
        chooseDays(1)
    }

    @Test
    fun pagingTheDaysAndBackToToday() {
        openCalendar()
        chooseDays(3)
        val grid = tag(TAG_CALENDAR)
        repeat(4) {
            grid.performTouchInput { swipeLeft(startX = width * 0.85f, endX = width * 0.15f, durationMillis = 200) }
        }
        repeat(6) {
            grid.performTouchInput { swipeRight(startX = width * 0.15f, endX = width * 0.85f, durationMillis = 200) }
        }
        waitFor(hasText(s(CalR.string.cal_today)) and hasClickAction()).performClick()
        rule.waitForIdle()
        tag(TAG_CALENDAR)
        chooseDays(1)
    }

    @Test
    fun aVerticalDragRightAfterASwipeScrollsTheHours() {
        // Owner 2026-11-30 (POCO M6 Pro): after a swipe to the next days, the hours would not scroll for half a second
        // to a second. Here the vertical drag follows the swipe at once, during its settle.
        openCalendar()
        chooseDays(3)
        val grid = tag(TAG_CALENDAR)
        val noon = hasText("12 PM") or hasText("12:00")
        val before = waitFor(noon).fetchSemanticsNode().boundsInRoot.top
        // Two touches, as a finger lifts and lands again: the second starts while the first's settle runs.
        grid.performTouchInput { swipeLeft(startX = width * 0.85f, endX = width * 0.45f, durationMillis = 80) }
        grid.performTouchInput { swipeUp(startY = height * 0.8f, endY = height * 0.4f, durationMillis = 300) }
        rule.waitForIdle()
        val after = rule.onAllNodes(noon).fetchSemanticsNodes().firstOrNull()?.boundsInRoot?.top
        val moved = after?.let { before - it } ?: Float.MAX_VALUE
        check(moved > 50f) { "the hours scrolled right after the swipe: $moved px" }
        chooseDays(1)
    }

    @Test
    fun pinchingTheHoursDownToTheFloorAndBack() {
        openCalendar()
        val grid = tag(TAG_CALENDAR)
        // Fingers closing vertically: the time axis shrinks to its minimum (and stays there), then opens again.
        repeat(6) {
            grid.performTouchInput {
                pinch(
                    start0 = center + Offset(0f, -height * 0.3f),
                    end0 = center + Offset(0f, -height * 0.05f),
                    start1 = center + Offset(0f, height * 0.3f),
                    end1 = center + Offset(0f, height * 0.05f)
                )
            }
        }
        rule.waitForIdle()
        grid.performTouchInput {
            pinch(
                start0 = center + Offset(0f, -height * 0.05f),
                end0 = center + Offset(0f, -height * 0.2f),
                start1 = center + Offset(0f, height * 0.05f),
                end1 = center + Offset(0f, height * 0.2f)
            )
        }
        waitFor(hasContentDescription(s(com.todopia.app.R.string.new_task)))
    }

    private fun nightSwitch(on: Boolean) {
        openTasks()
        desc(s(TasksR.string.tasks_more)).performClick()
        waitFor(hasText(s(TasksR.string.panel_settings)) and hasClickAction()).performScrollTo().performClick()
        waitFor(hasText(s(AccountR.string.settings_title)))
        // The hub's Calendar row (a button; the bottom bar's Calendar is a tab).
        waitFor(
            hasContentDescription(s(AccountR.string.settings_calendar)) and
                SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button)
        ).performClick()
        val switch = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Switch) and
            hasText(s(AccountR.string.settings_hide_night))
        val node = waitFor(switch).performScrollTo()
        val checked = node.fetchSemanticsNode().config.getOrElseNullable(SemanticsProperties.ToggleableState) { null }
        if ((checked == androidx.compose.ui.state.ToggleableState.On) != on) node.performClick()
        rule.waitForIdle()
        back() // the hub
        back()
    }

    /** Scrolls the grid until [matcher]'s node stands inside it (composed and on screen). */
    private fun scrollIntoGrid(matcher: SemanticsMatcher, later: Boolean = true) {
        val grid = tag(TAG_CALENDAR)
        repeat(16) { attempt ->
            val box = grid.fetchSemanticsNode().boundsInRoot
            // A node off the screen (the 23:00 strip's label in the morning) has empty on-screen bounds at the origin,
            // which read as "above the grid": the scroll went the wrong way and the tap went to the origin (2026-12-01:
            // the scenario passed in the evening and failed in the morning). Only a showing node counts; until one
            // shows, the scroll goes the way [later] says first, then the other way.
            val at = placed(matcher)
            if (at != null && at.top >= box.top && at.bottom <= box.bottom - 8f) return
            val down = if (at != null) at.top < box.top else (attempt >= 8) == later
            // A drag that holds still before it lifts: no fling, so the grid stops where the finger left it and the next
            // measure (and the tap after it) sees where the node really is.
            grid.performTouchInput {
                val x = width * 0.6f
                val from = Offset(x, height * if (down) 0.45f else 0.75f)
                val to = Offset(x, height * if (down) 0.75f else 0.45f)
                down(from)
                for (i in 1..10) moveTo(from + (to - from) * (i / 10f), delayMillis = 30)
                advanceEventTime(250)
                up()
            }
            rule.waitForIdle()
        }
        checkNotNull(placed(matcher)) { "$matcher never came into the grid" }
    }

    /**
     * The on-screen bounds of [matcher]'s first node that shows: a node off the screen (the 23:00 strip's label in the
     * morning) is clipped to an empty rect at the origin, which is not "above the grid".
     */
    private fun placed(matcher: SemanticsMatcher): Rect? = rule.onAllNodes(matcher).fetchSemanticsNodes()
        .map { it.boundsInRoot }
        .firstOrNull { it.width > 0f && it.height > 0f }

    /** A touch at [x] in [box] (root coordinates), sent to the grid. */
    private fun touchAt(x: Float, box: Rect) {
        val grid = tag(TAG_CALENDAR)
        val g = grid.fetchSemanticsNode().boundsInRoot
        grid.performTouchInput { click(Offset(x - g.left, box.center.y - g.top)) }
    }

    @Test
    fun hidingTheNightFoldsItIntoAStripThatOpensAndCollapses() {
        // Hide the night (spec 2026-11-30): the setting on; the label opens the night by a semantics click and by a
        // touch, the strip across the days by a touch; the collapse button folds it by both; a handle dragged down and
        // back (two ranges, the last the first); the setting off at the end.
        nightSwitch(on = true)
        try {
            openCalendar()
            val prefix = s(CalR.string.cal_night_show, "\u0000", "\u0000").substringBefore("\u0000").trimEnd(',', ' ')
            val label = hasContentDescription(prefix, substring = true)
            val collapse = hasContentDescription(s(CalR.string.cal_night_collapse))
            val start = hasContentDescription(s(CalR.string.cal_night_start, ""), substring = true)
            val grid = tag(TAG_CALENDAR)
            waitFor(label).performSemanticsAction(SemanticsActions.OnClick)
            waitFor(collapse).performSemanticsAction(SemanticsActions.OnClick)
            // A touch on the label.
            scrollIntoGrid(label)
            // The label's left end, inside the gutter: its range text may run on over the days, where a card may stand.
            placed(label)!!.let { touchAt(it.left + minOf(it.width * 0.25f, 24f), it) }
            waitFor(collapse).performSemanticsAction(SemanticsActions.OnClick)
            // A touch on the strip across the days.
            scrollIntoGrid(label)
            touchAt(grid.fetchSemanticsNode().boundsInRoot.width * 0.6f, placed(label)!!)
            // A handle dragged an hour's worth down and back.
            scrollIntoGrid(start)
            val before = waitFor(start).fetchSemanticsNode().config[SemanticsProperties.ContentDescription].first()
            waitFor(start).performTouchInput { swipe(center, center + Offset(0f, 120f), durationMillis = 400) }
            rule.waitForIdle()
            waitGone(hasContentDescription(before))
            waitFor(start).performTouchInput { swipe(center, center - Offset(0f, 120f), durationMillis = 400) }
            rule.waitForIdle()
            waitFor(hasContentDescription(before))
            // A touch on the collapse button.
            scrollIntoGrid(collapse, later = false)
            waitFor(collapse).performClick()
            waitFor(label)
            grid.performTouchInput { swipeLeft(startX = width * 0.85f, endX = width * 0.15f, durationMillis = 200) }
            waitFor(label)
        } finally {
            nightSwitch(on = false)
        }
    }
}

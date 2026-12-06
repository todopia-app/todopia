package com.todopia.app.smoke

import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.test.platform.app.InstrumentationRegistry
import com.todopia.app.R
import com.todopia.feature.calendar.R as CalR
import com.todopia.feature.search.R as SearchR
import org.junit.Test

/** A row's left swipe puts its task on the calendar by a tap; a card there moves by a long press and a drag. */
class PlacementSmokeTest : SmokeTest() {
    /** The card of [title] on the calendar's grid (named by its title, with the item's Open action). */
    private fun card(title: String): SemanticsMatcher =
        hasContentDescription(title, substring = true) and hasCustomAction(s(CalR.string.cal_open))

    private fun placeByATap(title: String) {
        openTasks()
        waitFor(hasText(title) and hasClickAction() and hasAnyAncestor(hasTestTag(TAG_TASKS)))
            .performTouchInput { swipeLeft(startX = right - 4f, endX = left - width * 0.5f, durationMillis = 250) }
        tag(TAG_PLACING)
        waitFor(hasText(s(R.string.placing_hint, title)))
        tag(TAG_CALENDAR).performTouchInput { click(Offset(width * 0.6f, height * 0.55f)) }
        waitGone(hasTestTag(TAG_PLACING))
        waitFor(hasText(s(R.string.rescheduled), substring = true))
        waitFor(card(title))
    }

    /** The calendar on the reorder scenario's far day (only two all-day bars there): Search's calendar button. */
    private fun toTheBarsDay() {
        openTasks()
        desc(s(com.todopia.feature.tasks.R.string.tasks_search)).performClick()
        waitFor(
            hasContentDescription(s(SearchR.string.search_field)) and hasSetTextAction()
        ).performTextInput("Smoke bar")
        desc(s(SearchR.string.search_show_in_calendar, "Smoke bar B")).performClick()
        tag(TAG_CALENDAR)
    }

    @Test
    fun aLeftSwipeAndATapScheduleTheTaskAndUndoTakesItBack() {
        val title = "Smoke place me"
        val card = card(title)
        placeByATap(title)
        undoNotice(s(R.string.rescheduled))
        waitGone(card)
        openTasks()
        waitFor(hasText(title) and hasAnyAncestor(hasTestTag(TAG_TASKS)))
    }

    @Test
    fun aCardMovesByAHoldAndADragAndUndoPutsItBack() {
        // Its own fixture: it stays on the calendar (placed) until the seeder puts it back before the next run. Placed on
        // the bars' far day, where the grid is empty: on today's crowded grid (the dataset's timed tasks, four columns
        // deep) another card covered it and its centre was a neighbour's checkbox.
        val title = "Smoke drag me"
        val card = card(title)
        toTheBarsDay()
        placeByATap(title)
        val before = waitFor(card).fetchSemanticsNode().boundsInRoot
        val at = waitFor(card).fetchSemanticsNode().boundsInWindow.center
        // A real hand: the touches go to the window directly, and both clocks run a frame per step — the device's (the
        // hold's timer) and the test's (the calendar's frames; a held card animates every frame, so the test's idle
        // synchronisation would never return while the finger is down).
        rule.mainClock.autoAdvance = false
        try {
            touch(MotionEvent.ACTION_DOWN, at.x, at.y)
            repeat((LONG_PRESS_MS / FRAME_MS).toInt()) { frame() }
            // An hour up (the card is an hour tall), well inside the grid: no edge scroll.
            repeat(STEPS) { i ->
                touch(MotionEvent.ACTION_MOVE, at.x, at.y - before.height * (i + 1) / STEPS)
                frame()
            }
            repeat(SETTLE_FRAMES) { frame() }
            touch(MotionEvent.ACTION_UP, at.x, at.y - before.height)
            repeat(SETTLE_FRAMES) { frame() }
        } finally {
            rule.mainClock.autoAdvance = true
        }
        rule.waitForIdle()
        val moved = {
            rule.onAllNodes(card).fetchSemanticsNodes(false).any {
                it.boundsInRoot.top <
                    before.top - before.height / 2
            }
        }
        rule.waitUntil(WAIT_MS) { moved() }
        // The move is one step: its notice's Undo puts the card back where it was placed.
        undoNotice(s(R.string.rescheduled))
        rule.waitUntil(WAIT_MS) {
            rule.onAllNodes(card).fetchSemanticsNodes(false).any {
                kotlin.math.abs(it.boundsInRoot.top - before.top) <
                    2f
            }
        }
    }

    @Test
    fun anAllDayBarDraggedAboveAnotherOfItsDayStaysAboveIt() {
        // The bars stand alone on a far day.
        toTheBarsDay()
        val a = card("Smoke bar A")
        val b = card("Smoke bar B")
        fun box(m: SemanticsMatcher): androidx.compose.ui.geometry.Rect {
            // After the jump the bars are composed a frame before they are placed.
            rule.waitUntil(WAIT_MS) { exists(m) && !waitFor(m).fetchSemanticsNode().boundsInWindow.isEmpty }
            return waitFor(m).fetchSemanticsNode().boundsInWindow
        }
        val (upper, lower) = if (box(a).top < box(b).top) a to b else b to a
        val up = box(upper)
        val low = box(lower)
        // The lower bar held and carried into the upper one's lane, a quarter down it: it goes above.
        holdAndDrag(low.center, Offset(low.center.x, up.top + up.height / 4))
        // The order, not the place: a fresh packing may put the day's group below bars from earlier days (unclipped).
        fun y(m: SemanticsMatcher) = waitFor(m).fetchSemanticsNode().positionInRoot.y
        rule.waitUntil(WAIT_MS) { y(lower) < y(upper) }
    }

    /** A real hand: hold [from] for a long press, carry it to [to] in steps, lift. */
    private fun holdAndDrag(from: Offset, to: Offset) {
        rule.mainClock.autoAdvance = false
        try {
            touch(MotionEvent.ACTION_DOWN, from.x, from.y)
            repeat((LONG_PRESS_MS / FRAME_MS).toInt()) { frame() }
            repeat(STEPS) { i ->
                val f = (i + 1).toFloat() / STEPS
                touch(MotionEvent.ACTION_MOVE, from.x + (to.x - from.x) * f, from.y + (to.y - from.y) * f)
                frame()
            }
            repeat(SETTLE_FRAMES) { frame() }
            touch(MotionEvent.ACTION_UP, to.x, to.y)
            repeat(SETTLE_FRAMES) { frame() }
        } finally {
            rule.mainClock.autoAdvance = true
        }
        rule.waitForIdle()
    }

    private var downAt = 0L

    private fun frame() {
        Thread.sleep(FRAME_MS)
        rule.mainClock.advanceTimeBy(FRAME_MS)
    }

    /** One touch event straight into the activity's window, on its main thread. */
    private fun touch(action: Int, x: Float, y: Float) {
        val now = SystemClock.uptimeMillis()
        if (action == MotionEvent.ACTION_DOWN) downAt = now
        var window: android.view.Window? = null
        rule.activityRule.scenario.onActivity { window = it.window }
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            val e = MotionEvent.obtain(downAt, now, action, x, y, 0)
            e.source = InputDevice.SOURCE_TOUCHSCREEN
            checkNotNull(window).decorView.dispatchTouchEvent(e)
            e.recycle()
        }
    }

    private companion object {
        const val LONG_PRESS_MS = 700L
        const val FRAME_MS = 16L
        const val STEPS = 20
        const val SETTLE_FRAMES = 15
    }
}

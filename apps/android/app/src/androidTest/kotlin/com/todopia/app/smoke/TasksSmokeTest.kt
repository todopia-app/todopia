package com.todopia.app.smoke

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeUp
import com.todopia.app.R
import com.todopia.appponents.R as RowR
import com.todopia.feature.tasks.R as TasksR
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Tasks screen over the ≈5 000-task account: scrolling, expanding, the subtask draft, a reorder, a completion. */
class TasksSmokeTest : SmokeTest() {
    private val inTasks = hasAnyAncestor(hasTestTag(TAG_TASKS))

    private fun row(title: String): SemanticsNodeInteraction = waitFor(hasText(title) and hasClickAction() and inTasks)

    @Test
    fun scrollingTheWholeListAndBack() {
        openTasks()
        val list = waitFor(hasScrollAction() and inTasks)
        repeat(8) {
            list.performTouchInput { swipeUp(startY = bottom * 0.9f, endY = bottom * 0.1f, durationMillis = 150) }
        }
        val rows = list.fetchSemanticsNode().config[SemanticsProperties.CollectionInfo].rowCount
        assertTrue("the list holds the seeded account ($rows rows)", rows > 1_000)
        list.performScrollToIndex(rows / 2)
        repeat(4) {
            list.performTouchInput { swipeUp(startY = bottom * 0.9f, endY = bottom * 0.1f, durationMillis = 150) }
        }
        list.performScrollToIndex(rows - 1)
        repeat(4) {
            list.performTouchInput { swipeDown(startY = bottom * 0.1f, endY = bottom * 0.9f, durationMillis = 150) }
        }
        list.performScrollToIndex(0)
        row("Smoke scratch")
    }

    @Test
    fun aParentCollapsesAndExpands() {
        openTasks()
        val expand = hasContentDescription(s(RowR.string.row_expand, "Smoke parent"))
        if (exists(expand)) waitFor(expand).performClick()
        desc(s(RowR.string.row_collapse, "Smoke parent")).performClick()
        waitGone(hasText("Smoke child") and inTasks)
        desc(s(RowR.string.row_expand, "Smoke parent")).performClick()
        row("Smoke child")
    }

    @Test
    fun thePlusOpensASubtaskDraftUnderItsParent() {
        openTasks()
        desc(s(RowR.string.task_add_subtask, "Smoke parent")).performClick()
        waitFor(hasContentDescription(s(TasksR.string.field_new_subtask)) and hasSetTextAction())
    }

    @Test
    fun aRowMovesByLongPressAndDragAndUndoPutsItBack() {
        openTasks()
        val a = row("Smoke reorder A")
        val b = row("Smoke reorder B")
        val aTop = a.fetchSemanticsNode().boundsInRoot.top
        val bBounds = b.fetchSemanticsNode().boundsInRoot
        assertTrue(bBounds.top > aTop)
        // A long press lifts the row; a hand's slow move up past A; the release drops it there.
        b.performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(LONG_PRESS_MS)
        val step = (bBounds.top - aTop) * 1.6f / STEPS
        repeat(STEPS) {
            b.performTouchInput { moveBy(Offset(0f, -step)) }
            rule.mainClock.advanceTimeBy(FRAME_MS)
        }
        b.performTouchInput { up() }
        rule.waitForIdle()
        rule.waitUntil(WAIT_MS) {
            row("Smoke reorder B").fetchSemanticsNode().boundsInRoot.top <
                row("Smoke reorder A").fetchSemanticsNode().boundsInRoot.top
        }
        // The bar's trash goes with the drag: New task is back (it stayed a trash after a reorder until 2026-11-25).
        waitGone(hasContentDescription(s(R.string.drop_to_trash)))
        waitFor(hasContentDescription(s(R.string.new_task)) and hasClickAction())
        undoNotice(s(R.string.moved))
        rule.waitUntil(WAIT_MS) {
            row("Smoke reorder B").fetchSemanticsNode().boundsInRoot.top >
                row("Smoke reorder A").fetchSemanticsNode().boundsInRoot.top
        }
    }

    @Test
    fun collapseAllFoldsEveryListAndExpandAllOpensThem() {
        // Owner 2026-11-25: one button beside Search folds every list and every task with subtasks of the ≈5 000-task
        // account; a list opened by hand then shows its parents folded.
        openTasks()
        row("Smoke reorder A")
        desc(s(TasksR.string.tasks_collapse_all)).performClick()
        waitGone(hasText("Smoke reorder A") and inTasks)
        row("Inbox").performClick()
        row("Smoke parent")
        assertTrue(!exists(hasText("Smoke child") and inTasks))
        desc(s(TasksR.string.tasks_collapse_all)).performClick()
        desc(s(TasksR.string.tasks_expand_all)).performClick()
        row("Smoke reorder A")
        row("Smoke child")
    }

    @Test
    fun completingATaskAndUndoReopensIt() {
        openTasks()
        val box = hasContentDescription("Smoke complete me") and isCheckbox() and inTasks
        waitFor(box).performClick()
        undoNotice(s(R.string.completed))
        waitFor(box).assertIsOff()
    }

    private companion object {
        const val LONG_PRESS_MS = 700L
        const val FRAME_MS = 16L
        const val STEPS = 20
    }
}

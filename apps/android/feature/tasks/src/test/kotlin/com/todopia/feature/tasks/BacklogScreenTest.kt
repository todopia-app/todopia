package com.todopia.feature.tasks

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appmands.Closed
import com.todopia.appmands.Panel
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import todopia.sync.v1.Op
import todopia.sync.v1.TaskStatus

private class RecordingBacklogActions : BacklogActions {
    var left = 0
    val opened = mutableListOf<String>()
    val scheduled = mutableListOf<String>()
    val closed = mutableListOf<Closed>()
    var movedOut = 0

    override fun back() {
        left++
    }

    override fun openTask(taskId: String) {
        opened += taskId
    }

    override fun scheduleTask(taskId: String) {
        scheduled += taskId
    }

    override fun closed(info: Closed) {
        closed += info
    }

    override fun movedOut() {
        movedOut++
    }
}

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h2000dp-mdpi")
class BacklogScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private val actions = RecordingBacklogActions()

    private val backlog = TaskStatus.TASK_STATUS_BACKLOG

    private fun store() = ScreenStore(
        lists = listOf(Rows.list("work", "Work", "blue")),
        tasks = listOf(
            Rows.task("t-plumber", "Call the plumber", status = backlog),
            Rows.task("t-trip", "Plan the trip", "work", status = backlog),
            Rows.task("t-hotel", "Book the hotel", "work", parent = "t-trip", status = backlog),
            Rows.task("t-milk", "Buy milk")
        ),
        panel = Panel.BACKLOG
    )

    private fun show(store: ScreenStore) {
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) { BacklogScreen(store.state, store.runner, actions) }
            }
        }
    }

    private fun exists(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun menuOf(title: String) {
        rule.onNodeWithContentDescription("More actions for $title").performClick()
        rule.waitForIdle()
    }

    private fun inPopup(text: String) = rule.onNode(hasText(text) and hasAnyAncestor(isPopup()))

    @Test
    fun showsTheBacklogTasksUnderTheirListsAndNothingElse() {
        show(store())
        for (text in listOf("Call the plumber", "Plan the trip", "Book the hotel", "Work", "Inbox")) {
            assertTrue(exists(text), text)
        }
        assertTrue(!exists("Buy milk"))
    }

    @Test
    fun moveToListRunsToggleBacklogOnTheTaskAndItsSubtree() {
        val store = store()
        show(store)
        menuOf("Plan the trip")
        inPopup("Move to list").performClick()
        rule.waitForIdle()
        assertEquals(TaskStatus.TASK_STATUS_TODO, store.tasks.getValue("t-trip").status)
        assertEquals(TaskStatus.TASK_STATUS_TODO, store.tasks.getValue("t-hotel").status)
        assertEquals(setOf("t-trip", "t-hotel"), store.sent.map { it.id }.toSet())
        assertTrue(store.sent.all { it.op == Op.OP_UPDATE })
        assertEquals(1, actions.movedOut)
        assertTrue(!exists("Plan the trip"))
        assertTrue(store.runner.canUndo.value)
    }

    @Test
    fun aSubtaskOfABacklogTaskCannotLeaveAlone() {
        val store = store()
        show(store)
        menuOf("Book the hotel")
        inPopup("Move to list").assertIsNotEnabled()
        assertTrue(store.sent.isEmpty())
    }

    @Test
    fun aTapOpensTheTaskAndALeftSwipeSchedulesIt() {
        show(store())
        rule.onNodeWithText("Call the plumber").performClick()
        assertEquals(listOf("t-plumber"), actions.opened)
        rule.onNodeWithText("Call the plumber").performTouchInput { swipeLeft() }
        assertEquals(listOf("t-plumber"), actions.scheduled)
    }

    @Test
    fun theCheckboxCompletesATaskAndItLeavesTheBacklogAfterTheMoment() {
        val store = store()
        show(store)
        rule.onNodeWithContentDescription("Call the plumber").performClick()
        assertEquals(TaskStatus.TASK_STATUS_DONE, store.tasks.getValue("t-plumber").status)
        assertEquals(1, actions.closed.size)
        rule.waitUntil(5_000) { !exists("Call the plumber") }
    }

    @Test
    fun aListCollapsesItsTasks() {
        show(store())
        rule.onNodeWithText("Work").performClick()
        rule.waitForIdle()
        assertTrue(!exists("Plan the trip"))
        assertTrue(exists("Call the plumber"))
    }

    @Test
    fun anEmptyBacklogSaysSo() {
        show(ScreenStore())
        assertTrue(exists("The backlog is empty"))
    }

    @Test
    fun theBackArrowLeaves() {
        show(store())
        rule.onNodeWithContentDescription("Back").performClick()
        assertEquals(1, actions.left)
    }
}

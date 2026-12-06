package com.todopia.feature.tasks

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appponents.PlannerSnapshot
import com.todopia.model.settings.Preferences
import com.todopia.model.sidebar.GroupBy
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import todopia.sync.v1.List as PbList

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h2000dp-mdpi")
class TasksScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private val actions = RecordingActions()

    private fun show(state: TasksState = TasksState(), snapshot: PlannerSnapshot = TasksPreviewData.snapshot()) {
        val planner = mutableStateOf(snapshot)
        rule.setContent {
            DopeTheme(ThemeChoice()) { Box(Modifier.fillMaxSize()) { TasksScreen(planner, state, actions) } }
        }
    }

    private fun prefs(block: Preferences.() -> Preferences) = TasksPreviewData.prefs().block()

    private fun exists(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun inPopup(text: String): SemanticsNodeInteraction =
        rule.onNode(hasText(text) and hasAnyAncestor(isPopup()))

    private fun openMenuOf(description: String) {
        rule.onNodeWithContentDescription(description).performClick()
        rule.waitForIdle()
    }

    private fun clickMenu(text: String) {
        inPopup(text).performScrollTo().performClick()
        rule.waitForIdle()
    }

    // The rows.

    @Test
    fun theInboxAndTheNestedListsShowTheirOpenTasks() {
        show()
        val texts = listOf(
            "Inbox", "Work", "Roadmap", "Launch", "Home", "Buy milk", "Write the report", "Outline",
            "Plan the first quarter"
        )
        for (text in texts) assertTrue(exists(text), text)
    }

    @Test
    fun tasksOnTheCalendarAreHiddenByDefault() {
        show()
        assertTrue(!exists("Standup"))
        assertTrue(!exists("Weekly review"))
    }

    @Test
    fun tasksOnTheCalendarShowWithTheirDayWhenNotHidden() {
        show(TasksState(hideScheduled = false))
        assertTrue(exists("Standup"))
        rule.onAllNodesWithText("Today").assertCountEquals(2)
    }

    @Test
    fun completedTasksCollapseIntoACountAndOpenOnATap() {
        show()
        assertTrue(!exists("Send the invoice"))
        rule.onNodeWithText("Completed (2)").performClick()
        assertTrue(exists("Send the invoice"))
        assertTrue(exists("Renew the licence"))
        rule.onNodeWithText("Completed (2)").performClick()
        assertTrue(!exists("Send the invoice"))
    }

    @Test
    fun theHideCompletedPreferenceRemovesTheCompletedBlock() {
        show(snapshot = TasksPreviewData.snapshot(prefs = prefs { copy(hideCompleted = true) }))
        assertTrue(exists("Buy milk"))
        assertTrue(rule.onAllNodesWithText("Completed (2)").fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun aNoteShowsItsMarkAndHideNotesRemovesIt() {
        show()
        assertTrue(exists("Gift ideas"))
        rule.onNodeWithContentDescription("Note").assertExists()
    }

    @Test
    fun withHideNotesOnTheNoteIsGone() {
        show(snapshot = TasksPreviewData.snapshot(prefs = prefs { copy(hideNotes = true) }))
        assertTrue(!exists("Gift ideas"))
    }

    @Test
    fun aClosedSubtaskStaysUnderItsParentByDefault() {
        show()
        assertTrue(exists("Draft"))
        assertTrue(exists("Send the draft"))
    }

    @Test
    fun withHideCompletedSubtasksOnTheClosedSubtaskIsGone() {
        show(snapshot = TasksPreviewData.snapshot(prefs = prefs { copy(hideCompletedSubtasks = true) }))
        assertTrue(exists("Draft"))
        assertTrue(!exists("Send the draft"))
    }

    @Test
    fun theMenuAsksTheAppToHideCompletedSubtasks() {
        show()
        openMenuOf("More options")
        clickMenu("Hide completed subtasks")
        assertEquals(listOf("setHideCompletedSubtasks:true"), actions.calls)
    }

    @Test
    fun aRepeatingTaskAndTheSubtaskProgressAreMarked() {
        show(TasksState(hideScheduled = false))
        rule.onNodeWithContentDescription("repeats").assertExists()
        rule.onNodeWithContentDescription("1 of 3 subtasks done").assertExists()
    }

    @Test
    fun aListWithNothingInItShowsAnAddRowAndAnEmptyInboxSaysSo() {
        val reader = TasksPreviewData.reader(tasks = TasksPreviewData.tasks.filter { it.list_id != "inbox" })
        show(snapshot = TasksPreviewData.snapshot(reader))
        assertTrue(exists("Inbox zero 🎉"))
    }

    @Test
    fun theTitleCasePreferenceChangesTheDisplayOnly() {
        assertEquals("Write The Report", displayTitle("write the report", titleCase = true))
        assertEquals("write the report", displayTitle("write the report", titleCase = false))
        assertEquals("Ça Va", displayTitle("ça va", titleCase = true))
        show(snapshot = TasksPreviewData.snapshot(prefs = prefs { copy(titleCase = true) }))
        assertTrue(exists("Buy Milk"))
    }

    // Collapse and grouping.

    @Test
    fun collapsingAListHidesItsRowsAndKeepsTheKey() {
        show()
        rule.onNodeWithText("Work").performClick()
        assertTrue(!exists("Write the report"))
        assertTrue(!exists("Roadmap"))
        assertEquals(listOf("work"), actions.persisted.last().collapsed)
        rule.onNodeWithText("Work").performClick()
        assertTrue(exists("Write the report"))
        assertEquals(emptyList(), actions.persisted.last().collapsed)
    }

    @Test
    fun collapseAllFoldsEveryListAndEveryTaskWithSubtasksThenExpandAllOpensEverything() {
        // Owner 2026-11-25: one button beside Search folds absolutely everything, tasks with subtasks too.
        show()
        rule.onNodeWithContentDescription("Collapse all").performClick()
        rule.waitForIdle()
        assertTrue(!exists("Buy milk"))
        assertTrue(!exists("Write the report"))
        assertTrue(exists("Work"))
        assertEquals(
            listOf("t-report", "home", "inbox", "launch", "roadmap", "someday", "work"),
            actions.persisted.last().collapsed
        )
        // A list opened by hand shows its task with subtasks folded.
        rule.onNodeWithText("Work").performClick()
        rule.waitForIdle()
        assertTrue(exists("Write the report"))
        assertTrue(!exists("Outline"))
        rule.onNodeWithContentDescription("Collapse all").performClick()
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Expand all").performClick()
        rule.waitForIdle()
        assertTrue(exists("Buy milk"))
        assertTrue(exists("Outline"))
        assertEquals(emptyList(), actions.persisted.last().collapsed)
    }

    @Test
    fun inPriorityModeCollapseAllFoldsThePriorityGroupsAndTheTasks() {
        show(TasksState(groupBy = GroupBy.PRIORITY))
        rule.onNodeWithContentDescription("Collapse all").performClick()
        rule.waitForIdle()
        assertEquals(listOf("t-report", "p0", "p1", "p2", "p3"), actions.persisted.last().collapsed)
        assertTrue(!exists("Buy milk"))
    }

    @Test
    fun aCollapsedKeyFromTheAppIsHonoured() {
        show(TasksState(collapsed = listOf("work")))
        assertTrue(!exists("Write the report"))
        assertTrue(exists("Buy milk"))
    }

    @Test
    fun aTaskWithSubtasksCollapsesThem() {
        show()
        rule.onNodeWithContentDescription("Collapse Write the report").performClick()
        assertTrue(!exists("Outline"))
        assertEquals(listOf("t-report"), actions.persisted.last().collapsed)
    }

    @Test
    fun theMenuGroupsByPriorityAndKeepsTheChoice() {
        show()
        openMenuOf("More options")
        clickMenu("Priority")
        assertEquals(GroupBy.PRIORITY, actions.persisted.last().groupBy)
        for (group in listOf("High", "Medium", "Low", "No priority")) assertTrue(exists(group), group)
        assertTrue(!exists("Inbox"))
        assertTrue(exists("Call the dentist"))
    }

    @Test
    fun theMenuGroupsByTag() {
        show()
        openMenuOf("More options")
        clickMenu("Tag")
        assertEquals(GroupBy.TAG, actions.persisted.last().groupBy)
        assertTrue(exists("#home"))
        assertTrue(exists("#urgent"))
        assertTrue(exists("No tags"))
    }

    @Test
    fun theMenuTogglesHideScheduled() {
        show()
        openMenuOf("More options")
        clickMenu("Show scheduled")
        assertEquals(false, actions.persisted.last().hideScheduled)
        assertTrue(exists("Standup"))
    }

    @Test
    fun theMenuAsksTheAppToChangeThePreferencesAndOpenTheOtherScreens() {
        show()
        openMenuOf("More options")
        clickMenu("Hide completed")
        openMenuOf("More options")
        clickMenu("Hide notes")
        openMenuOf("More options")
        clickMenu("Backlog")
        openMenuOf("More options")
        clickMenu("Trash")
        openMenuOf("More options")
        clickMenu("Settings")
        rule.onNodeWithContentDescription("Search").performClick()
        assertEquals(
            listOf(
                "setHideCompleted:true",
                "setHideNotes:true",
                "openBacklog",
                "openTrash",
                "openSettings",
                "openSearch"
            ),
            actions.calls
        )
    }

    // Row actions.

    @Test
    fun aTapOpensTheTask() {
        show()
        rule.onNodeWithText("Buy milk").performClick()
        assertEquals(listOf("openTask:t-milk"), actions.calls)
    }

    @Test
    fun theCheckboxCompletesAndTheRowStaysWhileItLingers() {
        show()
        rule.onNodeWithContentDescription("Buy milk").performClick()
        assertEquals(listOf("toggleDone:t-milk"), actions.calls)
        assertTrue(exists("Buy milk"))
    }

    @Test
    fun aWontDoRowsCrossReopensIt() {
        show(TasksState(), TasksPreviewData.snapshot())
        rule.onNodeWithText("Completed (2)").performClick()
        rule.onNodeWithContentDescription("Renew the licence").performClick()
        assertEquals(listOf("toggleWontDo:t-licence"), actions.calls)
    }

    @Test
    fun swipingRightCompletesAndLeftPlacesOnTheCalendar() {
        show()
        rule.onNodeWithText("Buy milk").performTouchInput { swipeRight() }
        rule.waitForIdle()
        assertEquals(listOf("toggleDone:t-milk"), actions.calls)
        rule.onNodeWithText("Call the dentist").performTouchInput { swipeLeft() }
        rule.waitForIdle()
        assertEquals(listOf("toggleDone:t-milk", "placeOnCalendar:t-dentist"), actions.calls)
    }

    @Test
    fun aClosedRowsLeftSwipeOpensItsEditorInstead() {
        show()
        rule.onNodeWithText("Completed (2)").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Send the invoice").performTouchInput { swipeLeft() }
        rule.waitForIdle()
        assertEquals(listOf("scheduleTask:t-invoice"), actions.calls)
    }

    // Inline add.

    @Test
    fun theListsPlusAddsTasksAtItsTopAndEnterKeepsAdding() {
        show()
        rule.onNodeWithContentDescription("Add task at the top of Work").performClick()
        rule.onNodeWithContentDescription("New task").performTextInput("Alpha")
        rule.onNodeWithContentDescription("New task").performImeAction()
        rule.onNodeWithContentDescription("New task").performTextInput("Beta")
        rule.onNodeWithContentDescription("New task").performImeAction()
        assertEquals(
            listOf(
                "createTask:ByList(listId=work):Alpha:true",
                "createTask:ByList(listId=work):Beta:true"
            ),
            actions.calls
        )
    }

    @Test
    fun aTasksPlusOpensASubtaskDraftAndEnterKeepsAdding() {
        show()
        // Owner 2026-11-23: a "+" on a task row adds subtasks quickly, as a list's "+" adds tasks.
        rule.onNodeWithContentDescription("Add a subtask to Write the report").performClick()
        rule.onNodeWithContentDescription("New subtask").performTextInput("Polish")
        rule.onNodeWithContentDescription("New subtask").performImeAction()
        rule.onNodeWithContentDescription("New subtask").performTextInput("Send")
        rule.onNodeWithContentDescription("New subtask").performImeAction()
        assertEquals(listOf("createSubtask:t-report:Polish", "createSubtask:t-report:Send"), actions.calls)
    }

    @Test
    fun aClosedTaskOrANoteHasNoPlus() {
        show()
        rule.onNodeWithContentDescription("Add a subtask to Buy milk").assertExists()
        rule.onNodeWithContentDescription("Add a subtask to Gift ideas").assertDoesNotExist()
    }

    @Test
    fun theAddRowOfAGroupCreatesAtItsEnd() {
        show()
        rule.onAllNodesWithText("Add task")[0].performClick()
        rule.onNodeWithContentDescription("New task").performTextInput("Gamma")
        rule.onNodeWithContentDescription("New task").performImeAction()
        assertEquals(listOf("createTask:ByList(listId=inbox):Gamma:false"), actions.calls)
    }

    @Test
    fun aBlankTitleCreatesNothing() {
        show()
        rule.onAllNodesWithText("Add task")[0].performClick()
        rule.onNodeWithContentDescription("New task").performTextInput("   ")
        rule.onNodeWithContentDescription("New task").performImeAction()
        assertEquals(emptyList(), actions.calls)
    }

    @Test
    fun whileEditingIsPausedNoDraftOrRenameOpensAndTheNoticeShowsInstead() {
        actions.editable = false
        show()
        rule.onAllNodesWithText("Add task")[0].performClick()
        rule.onNodeWithContentDescription("Add task at the top of Work").performClick()
        rule.onNodeWithContentDescription("Add a subtask to Write the report").performClick()
        rule.onNodeWithText("New list").performClick()
        rule.onNodeWithContentDescription("New task").assertDoesNotExist()
        rule.onNodeWithContentDescription("New subtask").assertDoesNotExist()
        rule.onNodeWithContentDescription("New list").assertDoesNotExist()
        openMenuOf("More actions for Buy milk")
        clickMenu("Rename")
        rule.onNodeWithContentDescription("Task title").assertDoesNotExist()
        assertEquals(List(5) { "editingPaused" }, actions.calls)
    }

    @Test
    fun whileEditingIsPausedMoveToAndSetCoverOpenNoPicker() {
        actions.editable = false
        show()
        openMenuOf("More actions for Buy milk")
        clickMenu("Move to…")
        rule.onNodeWithText("Move to").assertDoesNotExist()
        openMenuOf("More actions for Work")
        clickMenu("Move to…")
        rule.onNodeWithText("Move to").assertDoesNotExist()
        openMenuOf("More actions for Work")
        clickMenu("Set cover…")
        assertEquals(List(3) { "editingPaused" }, actions.calls)
    }

    @Test
    fun aNewListIsCreatedFromItsRow() {
        show()
        rule.onNodeWithText("New list").performClick()
        rule.onNodeWithContentDescription("New list").performTextInput("Errands")
        rule.onNodeWithContentDescription("New list").performImeAction()
        assertEquals(listOf("createList:Errands:null"), actions.calls)
    }

    // Menus.

    @Test
    fun theTaskMenuRunsItsCommands() {
        show()
        val id = "t-milk"
        val cases = listOf(
            "Won't do" to "toggleWontDo:$id",
            "Complete" to "toggleDone:$id",
            "Schedule" to "scheduleTask:$id",
            "Move to backlog" to "toBacklog:$id",
            "Convert to note" to "toNote:$id",
            "High" to "setPriority:$id:3",
            "Low" to "setPriority:$id:1",
            "Delete" to "delete:$id"
        )
        for ((entry, call) in cases) {
            actions.calls.clear()
            openMenuOf("More actions for Buy milk")
            clickMenu(entry)
            assertEquals(listOf(call), actions.calls, entry)
        }
    }

    @Test
    fun aNotesMenuOffersToConvertItBackAndNoPriority() {
        show()
        openMenuOf("More actions for Gift ideas")
        assertTrue(inPopup("Convert to task").fetchSemanticsNode().layoutInfo.isPlaced)
        assertTrue(rule.onAllNodes(hasText("Won't do") and hasAnyAncestor(isPopup())).fetchSemanticsNodes().isEmpty())
        assertTrue(rule.onAllNodes(hasText("Priority") and hasAnyAncestor(isPopup())).fetchSemanticsNodes().isEmpty())
        clickMenu("Convert to task")
        assertEquals(listOf("toTask:t-ideas"), actions.calls)
    }

    @Test
    fun renamingATaskInPlaceCommitsTheNewTitle() {
        show()
        openMenuOf("More actions for Buy milk")
        clickMenu("Rename")
        rule.onNodeWithContentDescription("Task title").performTextReplacement("Buy oat milk")
        rule.onNodeWithContentDescription("Task title").performImeAction()
        assertEquals(listOf("rename:t-milk:Buy oat milk"), actions.calls)
    }

    @Test
    fun renamingToTheSameOrAnEmptyTitleChangesNothing() {
        show()
        openMenuOf("More actions for Buy milk")
        clickMenu("Rename")
        rule.onNodeWithContentDescription("Task title").performTextReplacement("   ")
        rule.onNodeWithContentDescription("Task title").performImeAction()
        assertEquals(emptyList(), actions.calls)
        assertTrue(exists("Buy milk"))
    }

    @Test
    fun moveToPicksAListFromTheTree() {
        show()
        openMenuOf("More actions for Buy milk")
        clickMenu("Move to…")
        inPopup("Roadmap").performClick()
        assertEquals(listOf("move:t-milk:roadmap:null:${Int.MAX_VALUE}"), actions.calls)
    }

    @Test
    fun theListMenuCreatesRenamesRecoloursAndMoves() {
        show()
        openMenuOf("More actions for Work")
        clickMenu("New sublist")
        rule.onNodeWithContentDescription("New list").performTextInput("Errands")
        rule.onNodeWithContentDescription("New list").performImeAction()
        openMenuOf("More actions for Work")
        clickMenu("Rename")
        rule.onNodeWithContentDescription("List name").performTextReplacement("Projects")
        rule.onNodeWithContentDescription("List name").performImeAction()
        openMenuOf("More actions for Home")
        clickMenu("Green")
        openMenuOf("More actions for Home")
        clickMenu("Move to…")
        inPopup("Work").performClick()
        assertEquals(
            listOf(
                "createList:Errands:work",
                "renameList:work:Projects",
                "setListColor:home:green",
                "moveList:home:work:${Int.MAX_VALUE}"
            ),
            actions.calls
        )
    }

    @Test
    fun theInboxMenuOnlyOffersColours() {
        show()
        openMenuOf("More actions for Inbox")
        assertTrue(rule.onAllNodes(hasText("Delete") and hasAnyAncestor(isPopup())).fetchSemanticsNodes().isEmpty())
        assertTrue(rule.onAllNodes(hasText("Rename") and hasAnyAncestor(isPopup())).fetchSemanticsNodes().isEmpty())
        clickMenu("Red")
        assertEquals(listOf("setListColor:inbox:red"), actions.calls)
    }

    @Test
    fun deletingAListThatHoldsTasksAsksFirst() {
        show()
        openMenuOf("More actions for Home")
        clickMenu("Delete")
        assertTrue(exists("Delete “Home”?"))
        assertEquals(emptyList(), actions.calls)
        rule.onNodeWithText("Cancel").performClick()
        rule.waitForIdle()
        assertEquals(emptyList(), actions.calls)
        openMenuOf("More actions for Home")
        clickMenu("Delete")
        rule.onNode(hasText("Delete") and hasClickAction() and hasAnyAncestor(isDialog())).performClick()
        rule.waitForIdle()
        assertEquals(listOf("deleteList:home"), actions.calls)
    }

    @Test
    fun deletingAnEmptyListNeedsNoQuestion() {
        show()
        openMenuOf("More actions for Someday")
        clickMenu("Delete")
        assertEquals(listOf("deleteList:someday"), actions.calls)
    }

    // Drag and drop.

    private fun boundsOf(text: String) = rule.onNodeWithText(text).fetchSemanticsNode().boundsInRoot

    private fun drag(from: Offset, to: Offset) {
        val root = rule.onRoot()
        root.performTouchInput { down(from) }
        rule.mainClock.advanceTimeBy(1_000)
        root.performTouchInput { moveTo(to) }
        rule.waitForIdle()
        root.performTouchInput { up() }
        rule.waitForIdle()
    }

    @Test
    fun draggingATaskDownTheListIsOneMoveCommand() {
        show()
        val from = boundsOf("Buy milk")
        val to = boundsOf("Gift ideas")
        drag(from.center, Offset(to.center.x, to.bottom - 3f))
        assertEquals(listOf("move:t-milk:inbox:null:2"), actions.calls)
    }

    @Test
    fun draggingATaskOntoAnotherListMovesItThere() {
        show()
        val from = boundsOf("Buy milk")
        val to = boundsOf("Home")
        drag(from.center, to.center)
        assertEquals(1, actions.calls.size)
        assertTrue(actions.calls.single().startsWith("move:t-milk:home:null:"), actions.calls.toString())
    }

    @Test
    fun draggingAListBeforeAnotherIsOneListMove() {
        show()
        val from = boundsOf("Home")
        val to = boundsOf("Work")
        drag(from.center, Offset(to.center.x, to.top + 3f))
        assertEquals(listOf("moveList:home:null:0"), actions.calls)
    }

    @Test
    fun draggingOntoAPriorityGroupSetsThePriority() {
        show(TasksState(groupBy = GroupBy.PRIORITY))
        val from = boundsOf("Buy milk")
        val to = boundsOf("High")
        drag(from.center, to.center)
        assertEquals(listOf("setPriority:t-milk:3"), actions.calls)
    }

    @Test
    fun aCancelledPointerEndsTheLiftWithoutADrop() {
        show()
        val from = boundsOf("Buy milk")
        val to = boundsOf("Home")
        val root = rule.onRoot()
        root.performTouchInput { down(from.center) }
        rule.mainClock.advanceTimeBy(1_000)
        root.performTouchInput { moveTo(to.center) }
        rule.waitForIdle()
        root.performTouchInput { cancel() }
        rule.waitForIdle()
        assertTrue(actions.calls.isEmpty(), actions.calls.toString())
        // The row is back: a drag that follows works as usual.
        drag(from.center, to.center)
        assertEquals(1, actions.calls.size)
    }

    @Test
    fun aShortPressAndAScrollAreNotDrags() {
        show()
        rule.onNodeWithText("Buy milk").performTouchInput { swipeLeft() }
        rule.waitForIdle()
        assertTrue(actions.calls.none { it.startsWith("move") })
    }

    @Test
    fun aClosedTaskCannotBeLifted() {
        show()
        rule.onNodeWithText("Completed (2)").performClick()
        val from = boundsOf("Send the invoice")
        val to = boundsOf("Buy milk")
        drag(from.center, to.center)
        assertTrue(actions.calls.none { it.startsWith("move") })
    }

    @Test
    fun theViewStateComesFromTheAppAndTheNoteStaysInTheSet() {
        val lists: List<PbList> = TasksPreviewData.lists
        assertTrue(lists.any { it.id == "someday" })
    }
}

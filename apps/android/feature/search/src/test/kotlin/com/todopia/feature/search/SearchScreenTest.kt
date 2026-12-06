package com.todopia.feature.search

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.TextDecoration
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appmands.Closed
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import todopia.sync.v1.TaskStatus

private const val WAIT_MS = 5_000L

private class RecordingActions : SearchActions {
    val opened = mutableListOf<String>()
    val closedInfos = mutableListOf<Closed>()
    var left = 0

    override fun openTask(taskId: String) {
        opened += taskId
    }

    override fun close() {
        left++
    }

    override fun closed(info: Closed) {
        closedInfos += info
    }
}

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h2000dp-mdpi")
class SearchScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private val actions = RecordingActions()

    private fun show(store: SearchStore = SearchStore()): SearchStore {
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) { SearchScreen(store.state, store.runner, actions) }
            }
        }
        return store
    }

    private fun exists(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun type(text: String) {
        rule.onNodeWithContentDescription("Search").performTextInput(text)
    }

    private fun waitForText(text: String) = rule.waitUntil(WAIT_MS) { exists(text) }

    private fun waitForNoText(text: String) = rule.waitUntil(WAIT_MS) { !exists(text) }

    @Test
    fun theFieldTakesFocusOnOpenAndAHintShowsBeforeTyping() {
        show()
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Search").assertIsFocused()
        assertTrue(exists("Find a task by its title or description. Add #tag to narrow it to a tag."))
        assertTrue(!exists("Buy milk"))
    }

    @Test
    fun theQuerySurvivesARecreate() {
        val store = SearchStore()
        val restoration = androidx.compose.ui.test.junit4.StateRestorationTester(rule)
        restoration.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) { SearchScreen(store.state, store.runner, actions) }
            }
        }
        type("milk")
        waitForText("Buy milk")

        restoration.emulateSavedInstanceStateRestore()

        waitForText("Buy milk")
        rule.onNodeWithContentDescription("Search").assertTextEquals("milk")
    }

    @Test
    fun typingShowsTheMatchingRowsOnly() {
        show()
        type("milk")
        waitForText("Buy milk")
        assertTrue(exists("Pay the milk bill"))
        assertTrue(exists("Groceries"))
        assertTrue(!exists("Write the report"))
    }

    @Test
    fun aDescriptionOnlyHitShowsItsSnippetWithTheListAndTheTitleOnlyHitShowsTheList() {
        show()
        type("milk")
        waitForText("Groceries")
        assertTrue(exists("Remember to buy milk tomorrow"))
        // A hit in the title shows "List", not a snippet.
        assertTrue(exists("Work"))
    }

    @Test
    fun aTagTokenNarrowsToTheTasksCarryingTheTag() {
        show()
        type("#urgent")
        waitForText("Buy milk")
        assertTrue(!exists("Groceries"))
        assertTrue(exists("#urgent"))
    }

    @Test
    fun aTagTokenCombinesWithTheWords() {
        show()
        type("milk #home")
        waitForText("Buy milk")
        assertTrue(exists("Groceries"))
        assertTrue(!exists("Pay the milk bill"))
    }

    @Test
    fun aTagNobodyHasSaysSo() {
        show()
        type("milk #nope")
        waitForText("No tag matches #nope")
        assertTrue(!exists("Buy milk"))
    }

    @Test
    fun aQueryNothingMatchesSaysSo() {
        show()
        type("zzzz")
        waitForText("No tasks match “zzzz”")
    }

    @Test
    fun closedTasksAreInTheirOwnSectionUntilItIsOpened() {
        show()
        type("milk")
        waitForText("Completed (1)")
        assertTrue(!exists("Milk the cow"))
        rule.onNodeWithText("Completed (1)").performClick()
        waitForText("Milk the cow")
        rule.onNodeWithText("Completed (1)").performClick()
        waitForNoText("Milk the cow")
    }

    @Test
    fun whenNothingOpenMatchesTheCompletedSectionStartsOpen() {
        show()
        type("cow")
        waitForText("Milk the cow")
        assertTrue(exists("Completed (1)"))
    }

    @Test
    fun aClosedResultShowsItsClosingDayWhenItHasNoDate() {
        show()
        type("licence")
        waitForText("Renew the licence")
        assertTrue(exists("Work · Won't do 19 Nov 2026"))
    }

    @Test
    fun aClosedResultIsMutedWithoutAStrike() {
        // The web's rows (owner 2026-11-24): a done or won't-do title stays pale, no line through it.
        show()
        type("cow")
        waitForText("Milk the cow")
        assertFalse(rule.onNodeWithText("Milk the cow").struck())
        rule.onNodeWithContentDescription("Search").performTextClearance()
        type("licence")
        waitForText("Renew the licence")
        assertFalse(rule.onNodeWithText("Renew the licence").struck())
    }

    /** Whether the shown text, or any part of it, has a line through it. */
    private fun SemanticsNodeInteraction.struck(): Boolean {
        val out = mutableListOf<TextLayoutResult>()
        performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(out) }
        val input = out.single().layoutInput
        val decorations = listOfNotNull(input.style.textDecoration) +
            input.text.spanStyles.mapNotNull { it.item.textDecoration }
        return decorations.any { it.contains(TextDecoration.LineThrough) }
    }

    @Test
    fun theCheckboxRunsToggleDoneAndTheResultMovesToCompleted() {
        val store = show()
        type("milk")
        waitForText("Buy milk")
        rule.onNodeWithContentDescription("Buy milk").assertIsOff().performClick()
        assertEquals(TaskStatus.TASK_STATUS_DONE, store.tasks.getValue("t-milk").status)
        assertEquals(1, actions.closedInfos.size)
        assertEquals(listOf("t-milk"), actions.closedInfos.single().celebrate)
        waitForText("Completed (2)")
    }

    @Test
    fun theCheckboxOfAClosedResultReopensIt() {
        val store = show()
        type("cow")
        waitForText("Milk the cow")
        rule.onNodeWithContentDescription("Milk the cow").assertIsOn().performClick()
        assertEquals(TaskStatus.TASK_STATUS_TODO, store.tasks.getValue("t-cow").status)
        assertTrue(actions.closedInfos.isEmpty())
    }

    @Test
    fun theCheckboxOfAWontDoResultReopensIt() {
        val store = show()
        type("licence")
        waitForText("Renew the licence")
        rule.onNodeWithContentDescription("Renew the licence").performClick()
        assertEquals(TaskStatus.TASK_STATUS_TODO, store.tasks.getValue("t-dropped").status)
    }

    @Test
    fun aTapOnAResultOpensThatTask() {
        show()
        type("milk")
        waitForText("Buy milk")
        rule.onNodeWithText("Buy milk").performClick()
        assertEquals(listOf("t-milk"), actions.opened)
    }

    @Test
    fun aNoteIsFoundAndHasNoCheckbox() {
        show()
        type("ideas")
        waitForText("Gift ideas")
        rule.onNodeWithContentDescription("Note").assertExists()
        rule.onNodeWithContentDescription("Gift ideas").assertDoesNotExist()
    }

    @Test
    fun aTaskCreatedWhileTheScreenIsOpenIsFoundWithoutReopeningIt() {
        val store = show()
        type("report")
        waitForText("Write the report")
        store.edit { tasks["t-new"] = Seed.task("t-new", "Report to the bank") }
        waitForText("Report to the bank")
        store.edit {
            tasks["t-new"] =
                Seed.task(
                    "t-new",
                    "Report to the bank",
                    status = TaskStatus.TASK_STATUS_DONE,
                    closedAt = "2026-11-22T10:00:00Z"
                )
        }
        waitForText("Completed (1)")
        store.edit { tasks.remove("t-new") }
        waitForNoText("Completed (1)")
    }

    @Test
    fun aTrashedTaskLeavesTheResults() {
        val store = show()
        type("report")
        waitForText("Write the report")
        store.edit { tasks["t-report"] = tasks.getValue("t-report").copy(deleted_at = NOW) }
        waitForNoText("Write the report")
    }

    @Test
    fun aRenamedTagIsFoundUnderItsNewName() {
        val store = show()
        type("#errands")
        waitForText("No tag matches #errands")
        store.edit { tags["g-home"] = tags.getValue("g-home").copy(name = "errands") }
        waitForText("Buy milk")
    }

    @Test
    fun clearingTheFieldReturnsToTheHint() {
        show()
        type("milk")
        waitForText("Buy milk")
        rule.onNodeWithContentDescription("Search").performTextClearance()
        waitForNoText("Buy milk")
        assertTrue(exists("Find a task by its title or description. Add #tag to narrow it to a tag."))
    }

    @Test
    fun theBackArrowLeaves() {
        show()
        rule.onNodeWithContentDescription("Back").performClick()
        assertEquals(1, actions.left)
    }
}

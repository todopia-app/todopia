package com.todopia.feature.tasks

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.feature.tasks.Rows.gone
import com.todopia.model.trash.TrashKind
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import todopia.sync.v1.Op
import todopia.sync.v1.Tag

private class RecordingTrashActions : TrashActions {
    var left = 0
    val restored = mutableListOf<TrashKind>()

    override fun back() {
        left++
    }

    override fun restored(kind: TrashKind) {
        restored += kind
    }
}

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h2000dp-mdpi")
class TrashScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private val actions = RecordingTrashActions()

    // A task, a task with subtasks, a list with a sublist and two tasks (and an older task nested in the sublist), a tag.
    private fun store() = ScreenStore(
        lists = listOf(
            Rows.list("work", "Work").gone("b3", 5),
            Rows.list("sub", "Sub", parent = "work").gone("b3", 5)
        ),
        tasks = listOf(
            Rows.task("t-milk", "Buy milk").gone("b1", 3),
            Rows.task("t-plan", "Plan").gone("b2", 1),
            Rows.task("t-plan1", "Step one", parent = "t-plan").gone("b2", 1),
            Rows.task("t-plan2", "Step two", parent = "t-plan").gone("b2", 1),
            Rows.task("w1", "x", "work").gone("b3", 5),
            Rows.task("w2", "x", "sub").gone("b3", 5),
            Rows.task("t-old", "Old", "sub").gone("b4", 9)
        ),
        tags = listOf(Tag(id = "g-urgent", name = "urgent").gone("b5", 0, 3_600_000))
    )

    private fun show(store: ScreenStore) {
        rule.setContent {
            DopeTheme(ThemeChoice()) { Box(Modifier.fillMaxSize()) { TrashScreen(store.state, store.runner, actions) } }
        }
    }

    private fun exists(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun inDialog(text: String) = rule.onNode(hasText(text) and hasAnyAncestor(isDialog()))

    @Test
    fun everyBatchIsOneEntryWithItsTitleAndDays() {
        show(store())
        assertTrue(exists("“Buy milk”"))
        assertTrue(exists("Deleted 3 days ago · 27 days left"))
        assertTrue(exists("“Plan” and 2 subtasks"))
        assertTrue(exists("Deleted yesterday · 29 days left"))
        assertTrue(exists("List “Work”, 1 list and 2 tasks"))
        assertTrue(exists("Tag “urgent”"))
        assertTrue(exists("Deleted today · 30 days left"))
    }

    @Test
    fun aNestedEntryIsListedWithItsContainerAndCannotBeRestored() {
        show(store())
        assertTrue(exists("Deleted 9 days ago · In “Sub”, which is in the trash"))
        rule.onNodeWithContentDescription("Restore “Old”").assertIsNotEnabled()
        rule.onNodeWithContentDescription("Restore “Buy milk”").assertIsEnabled()
    }

    @Test
    fun restoreRunsTheCommandAndTheEntryLeaves() {
        val store = store()
        show(store)
        rule.onNodeWithContentDescription("Restore “Buy milk”").performClick()
        val sent = store.sent.single()
        assertEquals(Op.OP_RESTORE, sent.op)
        assertEquals("t-milk", sent.id)
        assertEquals("b1", sent.trash_batch_id)
        assertNull(store.tasks.getValue("t-milk").deleted_at)
        assertEquals(listOf(TrashKind.TASK), actions.restored)
        rule.waitForIdle()
        assertTrue(!exists("“Buy milk”"))
        assertTrue(store.runner.canUndo.value)
    }

    @Test
    fun deleteForeverAsksFirstAndCancelChangesNothing() {
        val store = store()
        show(store)
        rule.onNodeWithContentDescription("Delete forever “Buy milk”").performClick()
        inDialog("Delete forever?").assertExists()
        inDialog("“Buy milk” will be deleted for good. This can't be undone.").assertExists()
        assertTrue(store.sent.isEmpty())
        inDialog("Cancel").performClick()
        rule.waitForIdle()
        assertTrue(store.sent.isEmpty())
        assertTrue(exists("“Buy milk”"))
    }

    @Test
    fun confirmingDeleteForeverPurgesTheBatchWithNoUndoStep() {
        val store = store()
        show(store)
        rule.onNodeWithContentDescription("Delete forever “Buy milk”").performClick()
        inDialog("Delete forever").performClick()
        rule.waitForIdle()
        val sent = store.sent.single()
        assertEquals(Op.OP_PURGE, sent.op)
        assertEquals("t-milk", sent.id)
        assertEquals("b1", sent.trash_batch_id)
        assertNull(store.tasks["t-milk"])
        assertTrue(!exists("“Buy milk”"))
        assertTrue(!store.runner.canUndo.value)
    }

    @Test
    fun theQuestionMentionsWhatWasDeletedFromTheListBefore() {
        show(store())
        rule.onNodeWithContentDescription("Delete forever List “Work”, 1 list and 2 tasks").performClick()
        inDialog(
            "List “Work”, 1 list and 2 tasks will be deleted for good. This can't be undone. " +
                "Everything deleted from it before goes with it."
        )
            .assertExists()
    }

    @Test
    fun emptyTrashAsksThenPurgesEveryEntryThatIsNotNested() {
        val store = store()
        show(store)
        rule.onNodeWithText("Empty trash").performClick()
        inDialog("Empty the trash?").assertExists()
        inDialog("4 entries will be deleted for good. This can't be undone.").assertExists()
        assertTrue(store.sent.isEmpty())
        inDialog("Empty trash").performClick()
        rule.waitForIdle()
        assertEquals(setOf("b1", "b2", "b3", "b5"), store.sent.map { it.trash_batch_id }.toSet())
        assertTrue(store.sent.all { it.op == Op.OP_PURGE })
        assertTrue(!store.runner.canUndo.value)
        assertNotNull(store.tasks["t-old"]) // nested: the server takes it with its container
    }

    @Test
    fun anEmptyTrashSaysSoAndHasNothingToEmpty() {
        show(ScreenStore())
        assertTrue(exists("The trash is empty"))
        rule.onNodeWithText("Empty trash").assertIsNotEnabled()
    }

    @Test
    fun theBackArrowLeaves() {
        show(store())
        rule.onNodeWithContentDescription("Back").performClick()
        assertEquals(1, actions.left)
    }
}

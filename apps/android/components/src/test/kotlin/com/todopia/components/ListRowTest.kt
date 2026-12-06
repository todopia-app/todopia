package com.todopia.appponents

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appponents.cover.CoverPhoto
import com.todopia.appponents.cover.CoverRef
import com.todopia.appponents.cover.RowCoverLook
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ListRowTest {
    @get:Rule
    val rule = createComposeRule()

    private fun show(content: @Composable () -> Unit) = rule.setContent { DopeTheme(ThemeChoice()) { content() } }

    @Test
    fun pressingTheNameTogglesTheList() {
        var toggled = 0
        show { ListRow("Work", 3, ListHue.Blue, depth = 1, collapsed = false, onToggle = { toggled++ }) }
        rule.onNodeWithText("Work").performClick()
        assertEquals(1, toggled)
    }

    @Test
    fun theCountIsAnnouncedAsOpenTasks() {
        show { ListRow("Work", 3, ListHue.Blue, depth = 1, collapsed = false, onToggle = {}) }
        rule.onNodeWithContentDescription("3 open").assertExists()
    }

    @Test
    fun aListWithNothingOpenShowsNoCount() {
        show { ListRow("Work", 0, ListHue.Blue, depth = 1, collapsed = false, onToggle = {}) }
        rule.onNodeWithContentDescription("0 open").assertDoesNotExist()
    }

    @Test
    fun addAndMoreAreTheirOwnButtons() {
        var added = 0
        var more = 0
        show {
            ListRow(
                "Work",
                3,
                ListHue.Blue,
                depth = 1,
                collapsed = false,
                onToggle = {},
                onAddTask = { added++ },
                onMore = { more++ }
            )
        }
        rule.onNodeWithContentDescription("Add task at the top of Work").performClick()
        rule.onNodeWithContentDescription("More actions for Work").performClick()
        assertEquals(1, added)
        assertEquals(1, more)
    }

    @Test
    fun theNameFieldReplacesTheNameWhileRenaming() {
        show {
            ListRow(
                "Work",
                3,
                ListHue.Blue,
                depth = 1,
                collapsed = false,
                onToggle = {},
                renameState = androidx.compose.foundation.text.input.TextFieldState("Work"),
                onAddTask = {},
                onMore = {}
            )
        }
        rule.onNodeWithContentDescription("List name").assertExists()
        rule.onNodeWithContentDescription("More actions for Work").assertDoesNotExist()
    }

    @Test
    fun indentFollowsTheTreeStepsAndNarrowsWhenDeep() {
        assertEquals(0f, treeOffset(0).value)
        assertEquals(TREE_STEP.toFloat(), treeOffset(1).value)
        assertEquals((WIDE_LEVELS * TREE_STEP).toFloat(), treeOffset(WIDE_LEVELS).value)
        assertEquals((WIDE_LEVELS * TREE_STEP + DEEP_STEP).toFloat(), treeOffset(WIDE_LEVELS + 1).value)
        assertEquals(true, taskIndent(2) > taskIndent(1))
        assertEquals(true, listIndent(3) > listIndent(2))
    }

    @Test
    fun theIndentStopsGrowingPastTheCoarseLevelsAsTheWebsOnATouchScreen() {
        // fix/main-red (owner 2026-11-23): a list ten levels deep kept its "+" and "⋯" on a phone.
        assertEquals(true, listIndent(COARSE_TREE_LEVELS) > listIndent(COARSE_TREE_LEVELS - 1))
        for (depth in COARSE_TREE_LEVELS + 1..10) {
            assertEquals(listIndent(COARSE_TREE_LEVELS), listIndent(depth), "list depth $depth")
        }
        assertEquals(true, taskIndent(COARSE_TREE_LEVELS + 1) > taskIndent(COARSE_TREE_LEVELS))
        for (depth in COARSE_TREE_LEVELS + 2..20) {
            assertEquals(taskIndent(COARSE_TREE_LEVELS + 1), taskIndent(depth), "task depth $depth")
        }
    }

    @Test
    fun aListsOwnCoverMarksItsRowInEitherLookAndNoCoverMarksNothing() {
        val photo = CoverPhoto(null, Color.Gray, 50, 50, "https://images.unsplash.com/photo-1")
        show {
            Column {
                ListRow("Photo", 2, ListHue.Blue, 1, false, {}, cover = photo, coverLook = RowCoverLook.PHOTO)
                ListRow("Thumb", 2, ListHue.Blue, 1, false, {}, cover = photo, coverLook = RowCoverLook.THUMBNAIL)
                ListRow("Plain", 2, ListHue.Blue, 1, false, {})
            }
        }
        rule.onAllNodes(SemanticsMatcher.expectValue(CoverRef, photo.ref)).assertCountEquals(2)
        // The row still works as a row: its name toggles, its count is announced.
        rule.onNodeWithText("Thumb").assertExists()
        rule.onAllNodesWithContentDescription("2 open").assertCountEquals(3)
    }

    @Test
    fun aListsTaskStartsUnderItsListsName() {
        // Owner 2026-11-23: a list's task's checkbox starts where its list's name starts, at every list depth (the
        // deep ones at the capped indent too).
        val depths = listOf(1, 2, WIDE_LEVELS + 1, COARSE_TREE_LEVELS + 1, 10)
        show {
            Column {
                for (depth in depths) {
                    ListRow("List $depth", 0, ListHue.Blue, depth = depth, collapsed = false, onToggle = {})
                    TaskRow("Task $depth", onClick = {}, onCheckedChange = {}, depth = depth + 1)
                }
            }
        }
        for (depth in depths) {
            val name = rule.onNodeWithText("List $depth", useUnmergedTree = true).getBoundsInRoot().left
            assertEquals(name.value, taskIndent(depth + 1).value, 0.5f, "depth $depth")
        }
    }
}

// List covers spec §4.4–4.6 on the Tasks screen: no row shows a cover, a list's or a task's (owner 2026-12-22); the list
// menu's cover entries. Structure, not pixels.
package com.todopia.feature.tasks

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appponents.cover.CoverRef
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import todopia.sync.v1.CoverSource
import todopia.sync.v1.TaskCover

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h2000dp-mdpi")
class TasksCoversTest {
    @get:Rule
    val rule = createComposeRule()

    private val actions = RecordingActions()
    private val listRef = "https://images.unsplash.com/photo-list?ixid=l"
    private val ownRef = "https://images.unsplash.com/photo-own?ixid=o"

    private fun cover(ref: String) = TaskCover(source = CoverSource.COVER_SOURCE_UNSPLASH, ref = ref, color = "#336699")

    private fun show() {
        val lists = TasksPreviewData.lists.map { if (it.id == "home") it.copy(cover = cover(listRef)) else it }
        val tasks = TasksPreviewData.tasks.map { if (it.id == "t-review") it.copy(cover = cover(ownRef)) else it }
        val snapshot = TasksPreviewData.snapshot(
            TasksPreviewData.reader(lists, tasks),
            TasksPreviewData.prefs()
        )
        val planner = mutableStateOf(snapshot)
        rule.setContent {
            DopeTheme(ThemeChoice()) { Box(Modifier.fillMaxSize()) { TasksScreen(planner, TasksState(), actions) } }
        }
        rule.waitForIdle()
    }

    private fun row(ref: String) = rule.onAllNodes(SemanticsMatcher.expectValue(CoverRef, ref))

    @Test
    fun noRowShowsACover() {
        show()
        assertEquals(0, row(listRef).fetchSemanticsNodes().size)
        assertEquals(0, row(ownRef).fetchSemanticsNodes().size)
    }

    @Test
    fun aListsMenuChangesOrRemovesItsCoverAndSetsOneOnAListWithout() {
        show()
        rule.onNodeWithContentDescription("More actions for Home").performClick()
        rule.waitForIdle()
        rule.onNode(hasText("Change cover…") and hasAnyAncestor(isPopup())).performClick()
        rule.waitForIdle()
        rule.onNodeWithContentDescription("More actions for Home").performClick()
        rule.waitForIdle()
        rule.onNode(hasText("Remove cover") and hasAnyAncestor(isPopup())).performClick()
        rule.waitForIdle()
        rule.onNodeWithContentDescription("More actions for Work").performClick()
        rule.waitForIdle()
        rule.onNode(hasText("Remove cover") and hasAnyAncestor(isPopup())).assertDoesNotExist()
        rule.onNode(hasText("Set cover…") and hasAnyAncestor(isPopup())).performClick()
        rule.waitForIdle()
        assertEquals(
            listOf("pickListCover:home", "removeListCover:home", "pickListCover:work"),
            actions.calls.filter { it.contains("Cover") }
        )
    }

    @Test
    fun theInboxMayHaveACoverLikeItsColour() {
        show()
        rule.onNodeWithContentDescription("More actions for Inbox").performClick()
        rule.waitForIdle()
        rule.onNode(hasText("Set cover…") and hasAnyAncestor(isPopup())).performClick()
        rule.waitForIdle()
        assertEquals(listOf("pickListCover:inbox"), actions.calls.filter { it.contains("Cover") })
    }
}

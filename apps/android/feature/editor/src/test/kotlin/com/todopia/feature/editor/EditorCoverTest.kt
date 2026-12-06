// The editor's cover (list covers spec §4.3, §4.4): the strip shows the cover the cards show, the ⋯ menu removes it,
// brings the list's back or asks for the picker. Asserted on the store and the semantics tree, never on pixels.
package com.todopia.feature.editor

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appponents.cover.CoverRef
import com.todopia.model.cover.NONE_COVER
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import org.junit.Rule
import org.junit.runner.RunWith
import todopia.sync.v1.CoverSource
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.TaskCover

@RunWith(AndroidJUnit4::class)
class EditorCoverTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun s(id: Int, vararg args: Any): String = context.getString(id, *args)

    private val listRef = "https://images.unsplash.com/photo-list?ixid=l"
    private val ownRef = "https://images.unsplash.com/photo-own?ixid=o"

    private fun cover(ref: String) = TaskCover(
        source = CoverSource.COVER_SOURCE_UNSPLASH,
        ref = ref,
        color = "#336699",
        focus_x = 50,
        focus_y = 50,
        photo_id = ref.takeLast(1),
        author_name = "Ada",
        author_username = "ada"
    )

    private fun work(withCover: Boolean) = PbList(
        id = WORK,
        name = "Work",
        sort_key = "a2",
        kind = ListKind.LIST_KIND_CUSTOM,
        color = "green",
        cover = if (withCover) cover(listRef) else null
    )

    private class Picks : EditorActions {
        val picked = ArrayList<String>()

        override fun close() = Unit

        override fun openTask(taskId: String, occurrenceDate: String?) = Unit

        override fun pickCover(taskId: String) {
            picked.add(taskId)
        }
    }

    private fun show(env: Env, actions: EditorActions = Picks()) {
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) {
                    TaskEditorSheet(env.planner, env.runner, EditorTarget.Existing("t"), actions)
                }
            }
        }
        rule.waitForIdle()
    }

    private fun strip(ref: String) = rule.onNode(SemanticsMatcher.expectValue(CoverRef, ref))

    private fun menu(item: Int) {
        rule.onNodeWithContentDescription(s(R.string.editor_more)).performClick()
        rule.onNodeWithText(s(item)).performClick()
        rule.waitForIdle()
    }

    @Test
    fun aListsCoverShowsOnTheStripRemoveCoverHidesItAndUseListCoverBringsItBack() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T", list_id = WORK) }), lists = listOf(work(true)))
        show(env)
        strip(listRef).assertExists()
        menu(R.string.action_remove_cover)
        assertEquals(NONE_COVER, env.tasks.getValue("t").cover)
        strip(listRef).assertDoesNotExist()
        menu(R.string.action_use_list_cover)
        assertNull(env.tasks.getValue("t").cover)
        strip(listRef).assertExists()
    }

    @Test
    fun aTasksOwnCoverWinsAndTheStripOffersTheListsBack() {
        val env = Env(
            tasks = listOf(task("t") { it.copy(title = "T", list_id = WORK, cover = cover(ownRef)) }),
            lists = listOf(work(true))
        )
        show(env)
        strip(ownRef).assertExists()
        strip(listRef).assertDoesNotExist()
        rule.onNodeWithText(s(R.string.action_use_list_cover)).performClick()
        rule.waitForIdle()
        assertNull(env.tasks.getValue("t").cover)
        strip(listRef).assertExists()
    }

    @Test
    fun aNoneCoverUnderAListWithoutOneShowsNothingAndTheMenuOffersSetCover() {
        val env = Env(
            tasks = listOf(task("t") { it.copy(title = "T", list_id = WORK, cover = NONE_COVER) }),
            lists = listOf(work(false))
        )
        val actions = Picks()
        show(env, actions)
        rule.onNode(SemanticsMatcher.keyIsDefined(CoverRef)).assertDoesNotExist()
        rule.onNodeWithContentDescription(s(R.string.editor_more)).performClick()
        rule.onNodeWithText(s(R.string.action_remove_cover)).assertDoesNotExist()
        rule.onNodeWithText(s(R.string.action_use_list_cover)).assertDoesNotExist()
        rule.onNodeWithText(s(R.string.action_set_cover)).performClick()
        assertEquals(listOf("t"), actions.picked)
    }

    @Test
    fun theStripsChangeAsksForThePicker() {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T", list_id = WORK) }), lists = listOf(work(true)))
        val actions = Picks()
        show(env, actions)
        rule.onNodeWithText(s(R.string.cover_change)).performClick()
        assertEquals(listOf("t"), actions.picked)
    }
}

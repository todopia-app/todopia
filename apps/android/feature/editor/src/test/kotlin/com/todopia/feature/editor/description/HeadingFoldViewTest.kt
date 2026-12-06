// Folded headings in the editor's rendered description (owner 2026-11-24), through its semantics: a heading's chevron
// hides its section and brings it back, the fold is kept by the host's store and comes back with the task, the
// description itself never changes, and the field being edited shows everything.
package com.todopia.feature.editor.description

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.feature.editor.EditorTarget
import com.todopia.feature.editor.Env
import com.todopia.feature.editor.MemoryHeadingFolds
import com.todopia.feature.editor.R
import com.todopia.feature.editor.RecordingActions
import com.todopia.feature.editor.TaskEditorSheet
import com.todopia.feature.editor.task
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class HeadingFoldViewTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private val collapse get() = context.getString(R.string.description_collapse)
    private val expand get() = context.getString(R.string.description_expand)

    private val doc = "# Plan\n\nIntro\n\n## Steps\n\n- one\n- two\n\n## Notes\n\nLast words"

    private fun show(folds: MemoryHeadingFolds, description: String = doc): Env {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T", description_md = description) }))
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) {
                    TaskEditorSheet(
                        env.planner,
                        env.runner,
                        EditorTarget.Existing("t"),
                        RecordingActions(),
                        folds = folds
                    )
                }
            }
        }
        rule.waitForIdle()
        return env
    }

    private fun shown(text: String) = rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun aHeadingsChevronFoldsItsSectionAndTheStoreKeepsIt() {
        val folds = MemoryHeadingFolds()
        val env = show(folds)
        // Plan, Steps and Notes each have something under them.
        rule.onAllNodesWithContentDescription(collapse).assertCountEquals(3)
        assertTrue(shown("one"))

        // The second chevron is Steps'.
        // The half-height sheet of the test screen shows only the top: a press through the button's action.
        rule.onAllNodesWithContentDescription(collapse)[1].performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        assertTrue(!shown("one") && !shown("two"))
        assertTrue(shown("Intro") && shown("Last words"))
        assertEquals(listOf("2|0|Steps"), folds.get("t"))
        rule.onNodeWithContentDescription(expand).performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        assertTrue(shown("one"))
        assertTrue(folds.get("t").isEmpty())
        // A fold is a view: nothing was written.
        assertTrue(env.sent.isEmpty())
        assertEquals(doc, env.tasks.getValue("t").description_md)
    }

    @Test
    fun aFoldedLevelOneHeadingHidesTheLevelTwoHeadingsUnderIt() {
        show(MemoryHeadingFolds(mapOf("t" to listOf("1|0|Plan"))))
        assertTrue(shown("Plan"))
        for (t in listOf("Intro", "Steps", "one", "Notes", "Last words")) assertTrue(!shown(t), t)
        rule.onNodeWithContentDescription(expand).assertExists()
    }

    @Test
    fun theStoredFoldsComeBackWithTheTaskAndTheFieldBeingEditedShowsEverything() {
        show(MemoryHeadingFolds(mapOf("t" to listOf("2|0|Steps"))))
        assertTrue(!shown("one"))
        assertTrue(shown("Last words"))
        // A tap on the text opens the field, which shows the whole Markdown.
        rule.onNodeWithText("Intro").performClick()
        rule.waitForIdle()
        assertTrue(shown("- one"))
    }
}

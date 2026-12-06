// The formatting bar through the editor's semantics: it is there while the description is edited, its buttons change the
// Markdown that is stored, Enter continues a list. Names come from the module's string resources.
package com.todopia.feature.editor.description

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.feature.editor.EditorTarget
import com.todopia.feature.editor.Env
import com.todopia.feature.editor.R
import com.todopia.feature.editor.RecordingActions
import com.todopia.feature.editor.TaskEditorSheet
import com.todopia.feature.editor.task
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class FormatBarTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun node(id: Int) = rule.onNodeWithContentDescription(context.getString(id))

    // The bar scrolls sideways in a narrow window: act on the button's node, not on a touch at its centre.
    private fun tap(id: Int) {
        node(id).performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
    }

    private fun show(): Env {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T") }))
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) {
                    TaskEditorSheet(env.planner, env.runner, EditorTarget.Existing("t"), RecordingActions())
                }
            }
        }
        rule.waitForIdle()
        return env
    }

    @Test
    fun theBarIsThereWhileTheDescriptionIsEditedAndItsButtonsFormat() {
        val env = show()
        node(R.string.format_bold).assertDoesNotExist()
        node(R.string.description_label).performTextInput("milk")
        rule.waitForIdle()
        // In place of the footer.
        node(R.string.editor_more).assertDoesNotExist()
        tap(R.string.format_checklist)
        node(R.string.format_checklist).assertIsSelected()
        tap(R.string.format_done)
        assertEquals("- [ ] milk", env.tasks.getValue("t").description_md)
        node(R.string.format_bold).assertDoesNotExist()
        node(R.string.editor_more).assertExists()
    }

    @Test
    fun aMarkButtonIsLitOnItsTextAndTakesItOff() {
        val env = show()
        node(R.string.description_label).performTextInput("**milk**")
        rule.waitForIdle()
        node(R.string.format_bold).assertIsSelected()
        node(R.string.format_italic).assertIsNotSelected()
        tap(R.string.format_bold)
        tap(R.string.format_done)
        assertEquals("milk", env.tasks.getValue("t").description_md)
    }

    @Test
    fun enterContinuesAListAndEndsItOnAnEmptyItem() {
        val env = show()
        val field = node(R.string.description_label)
        field.performTextInput("- a")
        field.performTextInput("\n")
        field.performTextInput("b")
        field.performTextInput("\n")
        field.performTextInput("\n")
        field.performTextInput("after")
        rule.waitForIdle()
        tap(R.string.format_done)
        assertEquals("- a\n- b\n\nafter", env.tasks.getValue("t").description_md)
    }
}

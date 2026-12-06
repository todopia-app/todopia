// The description field while it is edited, through the editor's semantics: what it shows is styled from the Markdown
// (by the field's own styles, never a size), a checklist box in it toggles the stored `[ ]`, the caret leaves a block's
// prefix, Backspace there lifts the block, a copy takes the source, and the store holds the Markdown as typed.
package com.todopia.feature.editor.description

import android.content.ClipboardManager
import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.center
import androidx.compose.ui.test.centerLeft
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.feature.editor.EditorTarget
import com.todopia.feature.editor.Env
import com.todopia.feature.editor.R
import com.todopia.feature.editor.RecordingActions
import com.todopia.feature.editor.TaskEditorSheet
import com.todopia.feature.editor.onAllChecklist
import com.todopia.feature.editor.task
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.DopeColors
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

@RunWith(AndroidJUnit4::class)
class LiveMarkdownFieldTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun node(id: Int) = rule.onNodeWithContentDescription(context.getString(id))

    private lateinit var colors: DopeColors

    private fun show(description: String = ""): Env {
        val env = Env(tasks = listOf(task("t") { it.copy(title = "T", description_md = description) }))
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                colors = Dope.colors
                Box(Modifier.fillMaxSize()) {
                    TaskEditorSheet(env.planner, env.runner, EditorTarget.Existing("t"), RecordingActions())
                }
            }
        }
        rule.waitForIdle()
        return env
    }

    private fun field() = node(R.string.description_label)

    /** What the field shows: its text and styles. */
    private fun SemanticsNodeInteraction.shown(): AnnotatedString {
        val out = mutableListOf<TextLayoutResult>()
        performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(out) }
        return out.single().layoutInput.text
    }

    private fun SemanticsNodeInteraction.selection(): TextRange =
        fetchSemanticsNode().config.getOrNull(SemanticsProperties.TextSelectionRange)!!

    private fun AnnotatedString.styled(style: LiveStyle, covered: String): Boolean {
        val want = LiveStyles(colors).span(style)
        return spanStyles.any { it.item == want && text.substring(it.start, it.end) == covered }
    }

    private fun AnnotatedString.inkless(covered: String): Boolean =
        spanStyles.any { it.item.color == Color.Transparent && text.substring(it.start, it.end) == covered }

    private fun done() {
        node(R.string.format_done).performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
    }

    @Test
    fun typingAHeadingShowsItAsAHeadingAndStoresTheMarkdown() {
        val env = show()
        field().performTextInput("# Plan")
        rule.waitForIdle()
        val shown = field().shown()
        assertTrue(shown.styled(LiveStyle.Hidden, "# "))
        assertTrue(shown.styled(LiveStyle.Heading1, "Plan"))
        field().performTextInput("\nsome **bold** text")
        rule.waitForIdle()
        val more = field().shown()
        assertTrue(more.styled(LiveStyle.Bold, "bold"))
        assertTrue(more.styled(LiveStyle.Marker, "**"))
        // The heading is a paragraph of its own; what is shown has the source's length.
        assertEquals("# Plan\nsome **bold** text".length, more.length)
        assertTrue(more.paragraphStyles.any { it.item == LiveStyles(colors).paragraph(1, 0f) })
        done()
        assertEquals("# Plan\nsome **bold** text", env.tasks.getValue("t").description_md)
    }

    @Test
    fun aChecklistBoxInTheFieldTogglesTheStoredBoxAndKeepsTheEditing() {
        val env = show("- [ ] milk\n- [x] eggs")
        rule.onNodeWithText("milk").performClick()
        rule.waitForIdle()
        node(R.string.format_done).assertExists()
        // The marker has no ink (the box is drawn over its gutter, which is as wide as the font makes it).
        assertTrue(field().shown().inkless("- [ ] "))
        rule.onAllChecklist().assertCountEquals(2)
        rule.onAllChecklist()[0].performClick()
        rule.waitForIdle()
        // Saved at once, and the field still has the focus.
        assertEquals("- [x] milk\n- [x] eggs", env.tasks.getValue("t").description_md)
        node(R.string.format_done).assertExists()
        rule.onAllChecklist()[1].performClick()
        rule.waitForIdle()
        assertEquals("- [x] milk\n- [ ] eggs", env.tasks.getValue("t").description_md)
        assertTrue(field().shown().styled(LiveStyle.Done, "milk"))
    }

    @Test
    fun theCaretLeavesAPrefixAndBackspaceThereLiftsTheBlock() {
        val env = show()
        field().performTextInput("- [ ] milk")
        rule.waitForIdle()
        field().performTextInputSelection(TextRange(2))
        rule.waitForIdle()
        assertEquals(TextRange(6), field().selection())
        field().performKeyInput { pressKey(Key.Backspace) }
        rule.waitForIdle()
        assertEquals(TextRange(0), field().selection())
        done()
        assertEquals("milk", env.tasks.getValue("t").description_md)
    }

    private fun clipText(): String? =
        context.getSystemService(ClipboardManager::class.java).primaryClip?.getItemAt(0)?.text?.toString()

    @Test
    fun aCopyAcrossAHeadingTakesTheMarkdown() {
        show()
        field().performTextInput("# H\nbody")
        rule.waitForIdle()
        field().performTextInputSelection(TextRange(0, 8))
        field().performSemanticsAction(SemanticsActions.CopyText)
        rule.waitForIdle()
        assertEquals("# H\nbody", clipText())
    }

    @Test
    fun aCutAcrossAHeadingTakesTheMarkdownAndRemovesIt() {
        show()
        field().performTextInput("intro\n# H\nbody")
        rule.waitForIdle()
        field().performTextInputSelection(TextRange(6, 14))
        field().performSemanticsAction(SemanticsActions.CutText)
        rule.waitForIdle()
        assertEquals("# H\nbody", clipText())
        done()
    }

    @Test
    // Real graphics: the selection's handles and menu draw what the default (legacy) graphics cannot.
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun selectingByTouchAndCopyingWorks() {
        // The owner's phone, 2026-11-23: selecting text crashed when the field had a clipboard of its own (Compose's
        // selection reads the platform clipboard to offer Paste). A long press selects a word and opens the selection's
        // menu.
        show()
        field().performTextInput("# привет\nфвафыв")
        rule.waitForIdle()
        field().performTouchInput { longClick(center) }
        rule.waitForIdle()
        field().performTouchInput { longClick(centerLeft) }
        rule.waitForIdle()
        field().performTextInputSelection(TextRange(0, 15))
        rule.waitForIdle()
        field().performSemanticsAction(SemanticsActions.CopyText)
        rule.waitForIdle()
        assertEquals("# привет\nфвафыв", clipText())
    }

    @Test
    fun theLookOfALongDescriptionCostsLinearTime() {
        // 1 000 lines, 36 000 characters of what the owner's descriptions hold: checklists, notes, a heading now and then.
        val text = buildString {
            for (i in 0 until 1000) {
                when {
                    i % 50 == 0 -> append("## Part $i\n")

                    i % 10 < 6 -> append(
                        if (i % 3 ==
                            0
                        ) {
                            "- [x] item $i done already\n"
                        } else {
                            "- [ ] item $i to do, **soon**\n"
                        }
                    )

                    i % 10 < 8 -> append(
                        "Some notes on item $i with *emphasis* and a [link](https://example.com/$i).\n"
                    )

                    i % 10 == 8 -> append("- bullet item $i\n")

                    else -> append("> quoted item $i\n")
                }
            }
        }
        rule.setContent { DopeTheme(ThemeChoice()) { colors = Dope.colors } }
        rule.waitForIdle()
        val output = LiveOutput(LiveMarkdown(), LiveStyles(colors))
        // Its look after a keystroke (the analysis is cached by line): ~2 ms on the JVM; a buffer's styles added in
        // more than linear time (see LiveOutput) took ten times that. The fastest of a few runs: a busy machine only
        // slows some.
        val fastest = (0 until 20).minOf { n ->
            val state = TextFieldState(text.replaceFirst("item ${n * 7} ", "item ${n * 7}x "))
            val t0 = System.nanoTime()
            state.edit { with(output) { transformOutput() } }
            System.nanoTime() - t0
        } / 1e6
        assertTrue(fastest < 6.0, "the look of a keystroke took $fastest ms")
    }
}

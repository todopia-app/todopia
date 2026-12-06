package com.todopia.app.smoke

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.TextRange
import com.todopia.feature.calendar.R as CalR
import com.todopia.feature.editor.R as EditorR
import com.todopia.feature.search.R as SearchR
import com.todopia.feature.tasks.R as TasksR
import org.junit.Assert.assertEquals
import org.junit.Test

/** The task editor: both sizes, the cover strip, the breadcrumbs, the live Markdown field, the format bar, checklists. */
class EditorSmokeTest : SmokeTest() {
    private fun description(): SemanticsNodeInteraction =
        waitFor(hasContentDescription(s(EditorR.string.description_label)) and hasSetTextAction() and inEditor)

    private fun title(text: String) =
        waitFor(hasContentDescription(s(EditorR.string.editor_title)) and hasText(text) and inEditor)

    @Test
    fun halfAndFullSizeWithTheCoverStrip() {
        openTaskFromTasks("Smoke cover")
        waitFor(hasText(s(EditorR.string.cover_change)) and hasClickAction() and inEditor)
        waitFor(hasCustomAction(s(EditorR.string.editor_expand))).customAction(s(EditorR.string.editor_expand))
        // In the editor only: in Russian the sheet's scrim is "Закрыть" too (ui_dismiss), and it stays while the sheet
        // does (the phone's run, 2026-11-23; the AVD runs in English, where they differ).
        val close = hasContentDescription(s(EditorR.string.editor_close)) and inEditor
        waitFor(close)
        waitFor(hasCustomAction(s(EditorR.string.editor_collapse))).customAction(s(EditorR.string.editor_collapse))
        waitGone(close)
        back()
        waitGone(editorPane)
    }

    @Test
    fun theFootersCalendarButtonShowsTheTaskInTheCalendar() {
        // It did nothing on the phone until 2026-11-25 (the editor's actions did not forward it).
        openTasks()
        desc(s(TasksR.string.tasks_search)).performClick()
        waitFor(hasContentDescription(s(SearchR.string.search_field)) and hasSetTextAction()).performTextInput(BAR)
        waitFor(hasText(BAR, substring = true) and hasClickAction() and !hasSetTextAction()).performClick()
        title(BAR)
        waitFor(hasContentDescription(s(EditorR.string.editor_show_in_calendar)) and inEditor).performClick()
        waitGone(editorPane)
        tag(TAG_CALENDAR)
        waitFor(hasContentDescription(BAR, substring = true) and hasCustomAction(s(CalR.string.cal_open)))
    }

    @Test
    fun theBreadcrumbsLeadToTheParentAndBackReturns() {
        openTaskFromTasks("Smoke grandchild")
        title("Smoke grandchild")
        waitFor(hasText("Smoke parent") and hasClickAction() and inEditor)
        waitFor(hasText("Smoke child") and hasClickAction() and inEditor).performClick()
        title("Smoke child")
        back()
        title("Smoke grandchild")
        back()
        waitGone(editorPane)
    }

    @Test
    fun typingMarkdownSelectingByLongPressAndCopyingGivesTheSource() {
        openTaskFromTasks("Smoke scratch")
        val field = description()
        field.performClick()
        field.performTextReplacement("")
        field.performTextInput(TYPED)
        rule.waitForIdle()
        // A long press selects a word (Compose's selection reads the platform clipboard to offer Paste: the crash of
        // 2026-11-23 with a clipboard of the field's own); then the whole text is copied.
        field.performTouchInput { longClick(center) }
        rule.waitForIdle()
        field.performTouchInput { longClick(centerLeft) }
        rule.waitForIdle()
        field.performTextInputSelection(TextRange(0, TYPED.length))
        field.performSemanticsAction(SemanticsActions.CopyText)
        rule.waitUntil(WAIT_MS) { clipText() == TYPED }
        assertEquals(TYPED, clipText())
    }

    @Test
    fun everyFormatBarButtonEditsTheDescription() {
        openTaskFromTasks("Smoke format")
        val field = description()
        field.performClick()
        field.performTextReplacement("plain words\nsecond line")
        field.performTextInputSelection(TextRange(0, 5))
        val buttons = listOf(
            EditorR.string.format_heading, EditorR.string.format_bold, EditorR.string.format_italic,
            EditorR.string.format_strike, EditorR.string.format_checklist, EditorR.string.format_bullets,
            EditorR.string.format_numbers, EditorR.string.format_indent, EditorR.string.format_outdent,
            EditorR.string.format_quote, EditorR.string.format_code, EditorR.string.format_link
        )
        for (b in buttons) {
            val button = hasContentDescription(s(b)) and hasClickAction()
            // Outdent and Indent are enabled only where they apply; a disabled one is skipped.
            if (rule.onAllNodes(button).fetchSemanticsNodes().none { SemanticsActions.OnClick in it.config }) continue
            // The bar scrolls sideways on a narrow phone: a button out of view would take the tap past the sheet.
            waitFor(button).performScrollTo().performClick()
            rule.waitForIdle()
        }
        waitFor(hasContentDescription(s(EditorR.string.format_done)) and hasClickAction()).performClick()
        waitGone(hasContentDescription(s(EditorR.string.format_bold)) and hasClickAction())
    }

    @Test
    fun aChecklistItemTogglesInTheRenderedDescription() {
        openTaskFromTasks("Smoke checklist")
        val item = hasContentDescription(s(EditorR.string.description_task_item)) and isCheckbox() and inEditor
        waitFor(item).assertIsOff().performClick()
        rule.waitUntil(WAIT_MS) {
            rule.onAllNodes(
                item
            )[0].fetchSemanticsNode().config.getOrNull(
                androidx.compose.ui.semantics.SemanticsProperties.ToggleableState
            ) ==
                androidx.compose.ui.state.ToggleableState.On
        }
        rule.onAllNodes(item)[0].assertIsOn().performClick()
        rule.waitUntil(WAIT_MS) {
            rule.onAllNodes(
                item
            )[0].fetchSemanticsNode().config.getOrNull(
                androidx.compose.ui.semantics.SemanticsProperties.ToggleableState
            ) ==
                androidx.compose.ui.state.ToggleableState.Off
        }
    }

    @Test
    fun theCoverPickerOpensFromTheStrip() {
        openTaskFromTasks("Smoke cover")
        waitFor(hasText(s(EditorR.string.cover_change)) and hasClickAction() and inEditor).performClick()
        val picker = hasPaneTitle(s(com.todopia.feature.covers.R.string.picker_label))
        waitFor(picker)
        // Whatever the proxy answers (photos, no key on this server, no connection), the sheet stays and closes.
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        waitFor(picker)
        back()
        waitGone(picker)
    }

    private companion object {
        const val TYPED = "# привет\nфвафыв"
        const val BAR = "Smoke bar B"
    }
}

package com.todopia.app.smoke

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.TextRange
import com.todopia.feature.editor.R as EditorR
import com.todopia.feature.search.R as SearchR
import java.util.regex.Pattern
import java.util.regex.PatternSyntaxException
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test

/**
 * The canary of the two crashes of 2026-11-23 that every JVM test missed (spec §Tests): it runs the paths where they
 * lived on this runtime, so bringing either back fails here — a `(?U)` regex in the search text (Android's ICU refuses
 * it: Search building its index closed the app) and a `Clipboard` of the description field's own (the platform's
 * selection checks its type: a long press on the text closed the app).
 */
class CanarySmokeTest : SmokeTest() {
    @Test
    fun thisRuntimeRefusesTheJvmOnlyRegexFlag() {
        // The canary has teeth only where the flag is refused, as on every Android runtime.
        try {
            Pattern.compile("(?U)\\w+")
            fail("this runtime accepts (?U): the regex canary proves nothing here")
        } catch (_: PatternSyntaxException) {
        }
    }

    @Test
    fun searchBuildsItsIndexOverTheMarkdownDescriptions() {
        openTasks()
        desc(s(com.todopia.feature.tasks.R.string.tasks_search)).performClick()
        // A word that lives only in the seeded descriptions' Markdown (`**important** things`).
        waitFor(
            hasContentDescription(s(SearchR.string.search_field)) and hasSetTextAction()
        ).performTextInput("important")
        waitFor(
            hasClickAction() and hasAnyAncestor(hasContentDescription(s(SearchR.string.search_results))),
            STARTUP_MS
        )
    }

    @Test
    fun aLongPressSelectsDescriptionTextAndACopyGivesItsMarkdown() {
        openTaskFromTasks("Smoke copy")
        // The rendered view: a tap on its text opens the live field.
        waitFor(hasContentDescription(s(EditorR.string.description_task_item)) and inEditor)
        val source = "## Checklist\n\n- [ ] First item\n- [ ] Second item\n"
        rule.onAllNodes(androidx.compose.ui.test.hasText("Checklist", substring = true) and inEditor)[0].performClick()
        val field =
            waitFor(hasContentDescription(s(EditorR.string.description_label)) and hasSetTextAction() and inEditor)
        field.performTouchInput { longClick(center) }
        rule.waitForIdle()
        field.performTextInputSelection(TextRange(0, source.length))
        field.performSemanticsAction(SemanticsActions.CopyText)
        rule.waitUntil(WAIT_MS) { clipText() == source }
        assertEquals(source, clipText())
    }
}

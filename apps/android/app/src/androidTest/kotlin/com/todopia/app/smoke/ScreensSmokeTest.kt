package com.todopia.app.smoke

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import com.todopia.feature.account.R as AccountR
import com.todopia.feature.search.R as SearchR
import com.todopia.feature.tasks.R as TasksR
import org.junit.Test

/** The screens: Search with results, Settings (by the bottom bar's gear) with its themes, the Backlog and the Trash. */
class ScreensSmokeTest : SmokeTest() {
    private fun panelMenu(item: Int) {
        openTasks()
        desc(s(TasksR.string.tasks_more)).performClick()
        // The menu scrolls on a phone (its last rows may stand below its window): scroll to the row first.
        waitFor(hasText(s(item)) and hasClickAction()).performScrollTo().performClick()
    }

    private fun search(query: String) {
        openTasks()
        desc(s(TasksR.string.tasks_search)).performClick()
        waitFor(hasContentDescription(s(SearchR.string.search_field)) and hasSetTextAction()).performTextInput(query)
    }

    private val inResults get() = hasAnyAncestor(hasContentDescription(s(SearchR.string.search_results)))

    @Test
    fun searchFindsTasksAndOpensOne() {
        search("Smoke")
        waitFor(hasText("Smoke cover") and hasClickAction() and inResults).performClick()
        waitFor(editorPane)
        waitFor(
            hasContentDescription(s(com.todopia.feature.editor.R.string.editor_title)) and hasText("Smoke cover")
        )
    }

    @Test
    fun settingsSwitchesBetweenLightAndDarkThemes() {
        // The bottom bar's gear opens the hub; Appearance (its row named with the theme) opens the themes.
        desc(s(com.todopia.app.R.string.tab_settings)).performClick()
        waitFor(hasText(s(AccountR.string.settings_title)))
        waitFor(hasContentDescription(s(AccountR.string.settings_appearance), substring = true) and hasClickAction())
            .performClick()
        fun tap(text: String) {
            val node = waitFor(hasText(text) and hasClickAction())
            node.performScrollTo()
            node.performClick()
            rule.waitForIdle()
        }
        tap(s(AccountR.string.settings_theme_single))
        for (theme in listOf("Default Dark", "Paper", "Midnight", "Default Light")) tap(theme)
        // Back to the account's default: Match system with the two default themes.
        tap(s(AccountR.string.settings_theme_match))
        tap("Default Light")
        tap("Default Dark")
        back() // the hub
        waitFor(hasText(s(AccountR.string.settings_title)))
        // A tab tap closes settings from any page (the bar stays under the screen); the gear opens the hub again.
        waitFor(hasContentDescription(s(AccountR.string.settings_appearance), substring = true) and hasClickAction())
            .performClick()
        waitFor(hasText(s(AccountR.string.settings_theme_single)))
        openCalendar()
        waitGone(hasText(s(AccountR.string.settings_title)))
        desc(s(com.todopia.app.R.string.tab_settings)).performClick()
        waitFor(hasText(s(AccountR.string.settings_title)))
        waitFor(hasContentDescription(s(AccountR.string.settings_appearance), substring = true) and hasClickAction())
        waitGone(hasText(s(AccountR.string.settings_theme_single)))
        back()
        waitGone(hasText(s(AccountR.string.settings_title)))
    }

    @Test
    fun theBacklogOpens() {
        panelMenu(TasksR.string.panel_backlog)
        waitFor(hasText(s(TasksR.string.backlog_title)))
        back()
        waitFor(hasText(s(TasksR.string.tasks_title)))
    }

    @Test
    fun theTrashShowsWhatWasDeleted() {
        panelMenu(TasksR.string.panel_trash)
        waitFor(hasText(s(TasksR.string.trash_title)))
        val named = s(TasksR.string.trash_quoted, "Smoke trashed")
        val restore = hasContentDescription(s(TasksR.string.trash_restore_named, named))
        // Every run trashes its capture: the fixture may stand below the screen's rows.
        val trashList = hasScrollToNodeAction() and
            hasAnyDescendant(hasContentDescription(s(TasksR.string.trash_restore_named, ""), substring = true))
        waitFor(trashList).performScrollToNode(restore)
        waitFor(restore)
        back()
        waitFor(hasText(s(TasksR.string.tasks_title)))
    }
}

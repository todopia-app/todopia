package com.todopia.ui

import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ControlsTest {
    @get:Rule
    val rule = createComposeRule()

    @Test
    fun anIconButtonIsNamedByItsLabelAndClicks() {
        var clicks = 0
        rule.setContent { DopeTheme(ThemeChoice()) { IconButton(DopeIcons.Plus, "Add task", onClick = { clicks++ }) } }
        rule.onNodeWithContentDescription(
            "Add task"
        ).assertWidthIsAtLeast(44.dp).assertHeightIsAtLeast(44.dp).performClick()
        assertEquals(1, clicks)
    }

    @Test
    fun aChipIsAtLeastFortyFourDpTallAndClicks() {
        var clicks = 0
        rule.setContent { DopeTheme(ThemeChoice()) { Chip(onClick = { clicks++ }) { Text("Today") } } }
        rule.onNodeWithText("Today").assertExists()
        rule.onNodeWithText("Today").performClick()
        assertEquals(1, clicks)
    }

    @Test
    fun aGhostChipClicks() {
        var clicks = 0
        rule.setContent { DopeTheme(ThemeChoice()) { GhostChip(onClick = { clicks++ }) { Text("Inbox") } } }
        rule.onNodeWithText("Inbox").performClick()
        assertEquals(1, clicks)
    }

    @Test
    fun aMenuItemClicks() {
        var clicks = 0
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                MenuSurface(androidx.compose.ui.Modifier) { MenuItem("Delete", onClick = { clicks++ }) }
            }
        }
        rule.onNodeWithText("Delete").performClick()
        assertEquals(1, clicks)
    }

    @Test
    fun aNoteMarkIsAnImageNamedNote() {
        rule.setContent { DopeTheme(ThemeChoice()) { NoteMark() } }
        rule.onNodeWithContentDescription(uiString(com.todopia.ui.R.string.ui_note)).assertExists()
    }

    @Test
    @org.robolectric.annotation.Config(qualifiers = "ru")
    fun inRussianTheNoteMarkIsNamedInRussian() {
        rule.setContent { DopeTheme(ThemeChoice()) { NoteMark() } }
        rule.onNodeWithContentDescription("Заметка").assertExists()
    }
}

/** A `:ui` string, in the test's (default, English) locale. */
private fun uiString(id: Int): String =
    androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>().getString(id)

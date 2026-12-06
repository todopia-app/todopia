package com.todopia.appponents

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasProgressBarRangeInfo
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.TextDecoration
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import org.junit.Rule
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class TaskRowTest {
    @get:Rule
    val rule = createComposeRule()

    private fun show(content: @Composable () -> Unit) = rule.setContent { DopeTheme(ThemeChoice()) { content() } }

    @Test
    fun theTitleOpensAndTheBoxReportsTheNewValue() {
        var opened = 0
        val reported = mutableListOf<Boolean>()
        show { TaskRow("Write report", onClick = { opened++ }, onCheckedChange = { reported += it }) }
        rule.onNodeWithText("Write report").performClick()
        assertEquals(1, opened)
        rule.onNodeWithContentDescription("Write report").assertIsOff().performClick()
        assertEquals(listOf(true), reported)
    }

    @Test
    fun aDoneRowIsCheckedAndAWontDoRowSaysSo() {
        show {
            TaskRow("Done one", onClick = {}, onCheckedChange = {}, done = true)
            TaskRow("Dropped one", onClick = {}, onCheckedChange = {}, wontDo = true)
        }
        rule.onNodeWithContentDescription("Done one").assertIsOn()
        rule.onNodeWithContentDescription("Dropped one").assertIsOn()
        rule.onNodeWithContentDescription("Dropped one")
            .assert(
                SemanticsMatcher.expectValue(
                    SemanticsProperties.StateDescription,
                    uiString(com.todopia.ui.R.string.ui_wont_do)
                )
            )
    }

    @Test
    fun aClosedRowIsMutedWithoutAStrike() {
        // Owner 2026-11-24 (the web's sidebar): closed rows stay pale, no line through the title.
        show {
            TaskRow("Done one", onClick = {}, onCheckedChange = {}, done = true)
            TaskRow("Dropped one", onClick = {}, onCheckedChange = {}, wontDo = true)
        }
        assertFalse(rule.onNodeWithText("Done one").struck())
        assertFalse(rule.onNodeWithText("Dropped one").struck())
    }

    /** Whether the shown text, or any part of it, has a line through it. */
    private fun SemanticsNodeInteraction.struck(): Boolean {
        val out = mutableListOf<TextLayoutResult>()
        performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(out) }
        val input = out.single().layoutInput
        val decorations = listOfNotNull(input.style.textDecoration) +
            input.text.spanStyles.mapNotNull { it.item.textDecoration }
        return decorations.any { it.contains(TextDecoration.LineThrough) }
    }

    @Test
    fun aNoteShowsItsMarkInsteadOfABox() {
        show { TaskRow("Ideas", onClick = {}, onCheckedChange = {}, note = true) }
        rule.onNodeWithContentDescription(uiString(com.todopia.ui.R.string.ui_note)).assertExists()
        rule.onNodeWithContentDescription("Ideas").assertDoesNotExist()
    }

    @Test
    fun anEmptyTitleStillHasAName() {
        show { TaskRow("", onClick = {}, onCheckedChange = {}) }
        rule.onNodeWithContentDescription("Untitled task").assertExists()
    }

    @Test
    fun theMarksAreAnnounced() {
        show {
            TaskRow(
                "Plan",
                onClick = {},
                onCheckedChange = {},
                repeats = true,
                attachments = true,
                subtasks = SubtaskProgress(1, 3)
            )
        }
        rule.onNodeWithContentDescription("repeats").assertExists()
        rule.onNodeWithContentDescription("has attachments").assertExists()
        rule.onNode(
            hasProgressBarRangeInfo(androidx.compose.ui.semantics.ProgressBarRangeInfo(1f / 3f, 0f..1f))
        ).assertExists()
    }

    @Test
    fun theChevronTogglesTheSubtasks() {
        var toggled = 0
        show {
            TaskRow("Parent", onClick = {
            }, onCheckedChange = {}, depth = 2, expanded = true, onToggleExpanded = { toggled++ })
        }
        rule.onNodeWithContentDescription("Collapse Parent").performClick()
        assertEquals(1, toggled)
    }

    @Test
    fun swipingRightCompletesAndLeftSchedules() {
        var right = 0
        var left = 0
        show {
            TaskRow(
                "Swipe me",
                onClick = {},
                onCheckedChange = {},
                swipe = TaskSwipe("Complete", { right++ }, "Schedule", { left++ })
            )
        }
        rule.onNodeWithText("Swipe me").performTouchInput { swipeRight() }
        rule.waitForIdle()
        assertEquals(1, right)
        assertEquals(0, left)
        rule.onNodeWithText("Swipe me").performTouchInput { swipeLeft() }
        rule.waitForIdle()
        assertEquals(1, right)
        assertEquals(1, left)
    }

    @Test
    fun aShortSwipeDoesNothing() {
        var fired = 0
        show {
            TaskRow(
                "Swipe me",
                onClick = {},
                onCheckedChange = {},
                swipe = TaskSwipe("Complete", { fired++ }, "Schedule", { fired++ })
            )
        }
        rule.onNodeWithText("Swipe me").performTouchInput { swipeRight(startX = left + 10f, endX = left + 40f) }
        rule.waitForIdle()
        assertEquals(0, fired)
    }

    @Test
    fun aNoteIsNotSwipeable() {
        var fired = 0
        show {
            TaskRow(
                "Ideas",
                onClick = {},
                onCheckedChange = {},
                note = true,
                swipe = TaskSwipe("Complete", { fired++ }, "Schedule", { fired++ })
            )
        }
        rule.onNodeWithText("Ideas").performTouchInput { swipeRight() }
        rule.waitForIdle()
        assertEquals(0, fired)
    }

    @Test
    fun theMoreButtonCallsBack() {
        var more = 0
        show { TaskRow("Task", onClick = {}, onCheckedChange = {}, onMore = { more++ }) }
        rule.onNodeWithContentDescription("More actions for Task").performClick()
        assertEquals(1, more)
    }

    @Test
    fun renamingShowsAFieldInsteadOfTheTitle() {
        show { TaskRow("Old", onClick = {}, onCheckedChange = {}, renameState = TextFieldState("Old")) }
        rule.onNodeWithContentDescription("Task title").assertExists()
    }

    @Test
    fun aTasksOwnCoverMarksItsRowInEitherLook() {
        val photo = com.todopia.appponents.cover.CoverPhoto(
            null,
            androidx.compose.ui.graphics.Color.Gray,
            50,
            50,
            "https://images.unsplash.com/photo-2"
        )
        show {
            androidx.compose.foundation.layout.Column {
                TaskRow("Photo", onClick = {}, onCheckedChange = {}, cover = photo)
                TaskRow(
                    "Thumb",
                    onClick = {},
                    onCheckedChange = {},
                    cover = photo,
                    coverLook = com.todopia.appponents.cover.RowCoverLook.THUMBNAIL
                )
                TaskRow("Plain", onClick = {}, onCheckedChange = {})
            }
        }
        rule.onAllNodes(SemanticsMatcher.expectValue(com.todopia.appponents.cover.CoverRef, photo.ref))
            .assertCountEquals(2)
        rule.onNodeWithText("Thumb").performClick()
    }
}

/** A `:ui` string, in the test's (default, English) locale. */
private fun uiString(id: Int): String =
    androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>().getString(id)

package com.todopia.ui

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class SheetTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private var open by mutableStateOf(true)
    private var dismissals = 0

    private fun show(initiallyOpen: Boolean = true) {
        open = initiallyOpen
        dismissals = 0
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Sheet(visible = open, onDismiss = {
                    dismissals++
                    open = false
                }, label = "Task") { Text("Sheet body") }
            }
        }
    }

    @Test
    fun anOpenSheetShowsItsContent() {
        show()
        rule.waitForIdle()
        rule.onNodeWithText("Sheet body").assertExists()
    }

    @Test
    fun aClosedSheetShowsNothing() {
        show(initiallyOpen = false)
        rule.waitForIdle()
        rule.onNodeWithText("Sheet body").assertDoesNotExist()
        rule.onNodeWithContentDescription(uiString(com.todopia.ui.R.string.ui_dismiss)).assertDoesNotExist()
    }

    @Test
    fun itOpensAndClosesWithVisible() {
        show(initiallyOpen = false)
        rule.runOnIdle { open = true }
        rule.waitForIdle()
        rule.onNodeWithText("Sheet body").assertExists()
        rule.runOnIdle { open = false }
        rule.waitForIdle()
        rule.onNodeWithText("Sheet body").assertDoesNotExist()
        assertEquals(0, dismissals)
    }

    @Test
    fun aTapOnTheScrimAsksToDismissAndTheSheetCloses() {
        show()
        rule.waitForIdle()
        // The scrim's centre is under the sheet at half height: act on the node, not on a touch at its centre.
        rule.onNodeWithContentDescription(
            uiString(com.todopia.ui.R.string.ui_dismiss)
        ).performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        assertEquals(1, dismissals)
        rule.onNodeWithText("Sheet body").assertDoesNotExist()
    }

    /** A sheet at half over content that scrolls (the editor's body): a fling starts in the content. */
    private fun showScrolling(state: SheetState) {
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Sheet(visible = true, onDismiss = {}, label = "Task", state = state) {
                    Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState())) {
                        Text("Sheet body")
                        Column(Modifier.fillMaxWidth().height(2000.dp)) {}
                    }
                }
            }
        }
        rule.waitForIdle()
    }

    @Test
    fun aShortFlingUpOnTheContentExpandsTheSheetAndItStaysFull() {
        val state = SheetState(SheetDetent.Half)
        showScrolling(state)
        rule.onNodeWithText("Sheet body").performTouchInput {
            swipeUp(startY = centerY + 40f, endY = centerY - 20f, durationMillis = 60)
        }
        rule.waitForIdle()
        assertEquals(SheetDetent.Full, state.detent)
    }

    @Test
    fun theSystemBackAsksToDismiss() {
        show()
        rule.waitForIdle()
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
        assertEquals(1, dismissals)
        rule.onNodeWithText("Sheet body").assertDoesNotExist()
    }
}

/** A `:ui` string, in the test's (default, English) locale. */
private fun uiString(id: Int): String =
    androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>().getString(id)

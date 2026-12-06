package com.todopia.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.Priority
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CheckboxTest {
    @get:Rule
    val rule = createComposeRule()

    private val roleIsCheckbox = SemanticsMatcher("role is Checkbox") {
        it.config.getOrNull(SemanticsProperties.Role) ==
            Role.Checkbox
    }

    @Test
    fun itIsAToggleableCheckboxNamedByItsLabel() {
        rule.setContent {
            DopeTheme(ThemeChoice()) { Checkbox(checked = false, onCheckedChange = {}, label = "Write report") }
        }
        rule.onNodeWithContentDescription("Write report").assert(roleIsCheckbox).assertIsOff()
    }

    @Test
    fun aCheckedBoxIsOn() {
        rule.setContent {
            DopeTheme(ThemeChoice()) { Checkbox(checked = true, onCheckedChange = {}, label = "Write report") }
        }
        rule.onNodeWithContentDescription("Write report").assertIsOn()
    }

    @Test
    fun aTapReportsTheOppositeAndTheBoxStaysControlled() {
        val reported = mutableListOf<Boolean>()
        rule.setContent {
            DopeTheme(ThemeChoice()) { Checkbox(checked = false, onCheckedChange = { reported += it }, label = "Task") }
        }
        rule.onNodeWithContentDescription("Task").performClick()
        assertEquals(listOf(true), reported)
        // The caller did not accept the change: the box still shows unchecked.
        rule.onNodeWithContentDescription("Task").assertIsOff()
    }

    @Test
    fun priorityDoesNotChangeSemantics() {
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Column {
                    Priority.entries.forEach {
                        Checkbox(checked = false, onCheckedChange = {}, label = "Priority ${it.name}", priority = it)
                    }
                }
            }
        }
        val seen =
            Priority.entries.map {
                val config = rule.onNodeWithContentDescription("Priority ${it.name}").fetchSemanticsNode().config
                config.getOrNull(SemanticsProperties.Role) to config.getOrNull(SemanticsProperties.ToggleableState)
            }
        assertEquals(listOf(Role.Checkbox to ToggleableState.Off), seen.distinct())
    }

    @Test
    fun aWontDoBoxIsCheckedAndDescribedAsWontDo() {
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Checkbox(checked = true, onCheckedChange = {}, label = "Task", mark = CheckMark.Cross)
            }
        }
        val config = rule.onNodeWithContentDescription("Task").assertIsOn().fetchSemanticsNode().config
        assertEquals(
            uiString(com.todopia.ui.R.string.ui_wont_do),
            config.getOrNull(SemanticsProperties.StateDescription)
        )
    }

    @Test
    fun aDoneBoxHasNoStateDescription() {
        rule.setContent { DopeTheme(ThemeChoice()) { Checkbox(checked = true, onCheckedChange = {}, label = "Task") } }
        val config = rule.onNodeWithContentDescription("Task").fetchSemanticsNode().config
        assertEquals(null, config.getOrNull(SemanticsProperties.StateDescription))
    }

    @Test
    fun theTouchTargetIsAtLeastFortyFourDp() {
        rule.setContent { DopeTheme(ThemeChoice()) { Checkbox(checked = false, onCheckedChange = {}, label = "Task") } }
        rule.onNodeWithContentDescription("Task").assertWidthIsAtLeast(44.dp).assertHeightIsAtLeast(44.dp)
    }

    @Test
    fun theCompletionMomentEndsWithTheBoxCheckedAndTheMomentWithinItsBudget() {
        var checked by mutableStateOf(false)
        rule.setContent {
            DopeTheme(ThemeChoice()) { Checkbox(checked = checked, onCheckedChange = {}, label = "Task") }
        }
        rule.runOnUiThread { checked = true }
        // Idle only once every animation of the moment has ended.
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Task").assertIsOn()
        assertTrue(COMPLETE_MS <= 360)
    }

    @Test
    fun aCelebratedUncheckedBoxEndsUnchecked() {
        var celebrate by mutableStateOf(false)
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Checkbox(checked = false, onCheckedChange = {}, label = "Task", celebrate = celebrate)
            }
        }
        rule.runOnUiThread { celebrate = true }
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Task").assertIsOff()
    }
}

/** A `:ui` string, in the test's (default, English) locale. */
private fun uiString(id: Int): String =
    androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>().getString(id)

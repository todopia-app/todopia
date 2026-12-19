package com.todopia.feature.account

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeId
import kotlin.test.Test
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Where a settings row puts its control and how many theme tiles share a line: relations, not sizes. Native graphics, so
 * text is measured as on a device (the legacy mode's text widths are not).
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w411dp-h900dp")
class SettingsLayoutTest {
    @get:Rule
    val rule = createComposeRule()

    private fun bounds(text: String): Rect = rule.onNodeWithText(text).fetchSemanticsNode().boundsInRoot

    private fun row(width: Int, label: String, hint: String? = null, switch: Boolean = false) {
        rule.setContent {
            DopeTheme(ThemeId.Light) {
                Column(Modifier.width(width.dp)) {
                    if (switch) {
                        SwitchRow(label, false, {})
                    } else {
                        SettingsRow(label, hint = hint, fill = true) {
                            Segmented("Mode", listOf(Segment(1, "First choice"), Segment(2, "Second")), 1, {})
                        }
                    }
                }
            }
        }
    }

    private fun Rect.beside(other: Rect) = top < other.bottom && other.top < bottom && right <= other.left
    private fun Rect.above(other: Rect) = bottom <= other.top

    @Test
    fun aControlSitsBesideALabelThatFits() {
        row(400, "Mode")
        assertTrue(bounds("Mode").beside(rule.onNodeWithContentDescription("Mode").fetchSemanticsNode().boundsInRoot))
    }

    @Test
    fun aControlGoesUnderALabelThatWouldWrap() {
        row(300, "A label far too long to share its line")
        val label = bounds("A label far too long to share its line")
        val control = rule.onNodeWithContentDescription("Mode").fetchSemanticsNode().boundsInRoot
        assertTrue(label.above(control))
    }

    @Test
    fun aWideControlGoesUnderAHintThatWouldWrap() {
        row(360, "Mode", hint = "A hint long enough that it would need a second line beside the control")
        val hint = bounds("A hint long enough that it would need a second line beside the control")
        assertTrue(hint.above(rule.onNodeWithContentDescription("Mode").fetchSemanticsNode().boundsInRoot))
    }

    @Test
    fun aSwitchStaysBesideAWrappingLabel() {
        row(200, "A label far too long to share its line", switch = true)
        val parts = rule.onNode(
            SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Switch),
            useUnmergedTree = true
        ).fetchSemanticsNode().children
        val label = parts.first { it.config.getOrNull(SemanticsProperties.Text) != null }.boundsInRoot
        val knob = parts.first { it.config.getOrNull(SemanticsProperties.Text) == null }.boundsInRoot
        assertTrue(label.beside(knob))
    }

    private fun tilesOnTheFirstLine(): Int {
        rule.setContent {
            DopeTheme(ThemeId.Light) {
                AppearanceSection(
                    com.todopia.model.settings.preferences(null, java.util.Locale.US),
                    SettingsStore().runner,
                    AppIconArt.None,
                    true
                )
            }
        }
        val light = ThemeId.entries.filter { it.scheme == com.todopia.ui.theme.ThemeScheme.Light }
        fun tileTop(title: String) =
            rule.onNode(hasText(title) and hasClickAction()).fetchSemanticsNode().boundsInRoot.top
        val top = tileTop(light.first().title)
        return light.count { tileTop(it.title) == top }
    }

    @Test
    fun aPhoneShowsThreeThemesALine() {
        assertTrue(tilesOnTheFirstLine() == 3, "tiles on the first line")
    }

    @Test
    @Config(qualifiers = "w700dp-h900dp")
    fun aWiderScreenShowsMore() {
        assertTrue(tilesOnTheFirstLine() > 3, "tiles on the first line")
    }
}

package com.todopia.feature.calendar

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.model.view.CalendarViewKind
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.ThemeId
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/**
 * The calendar's cards and bars are filled with the list's card fill (`--pop-<hue>-card`), not its chip surface: Neon
 * lights them with the signal colours, every other theme's card fill is its surface. Native graphics, so pixels draw.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CalendarCardInksTest {
    @get:Rule
    val rule = createComposeRule()

    private fun show(theme: ThemeId, kind: CalendarViewKind) {
        val planner = mutableStateOf(CalendarPreviewData.snapshot())
        val initial = CalendarState.initial()
        val state = CalendarState(initial.view.copy(view = kind), null, 8 * 60)
        rule.setContent {
            DopeTheme(theme) { CalendarScreen(planner, state, RecordingActions(), Modifier.fillMaxSize()) }
        }
        rule.waitForIdle()
    }

    /** A pixel of [title]'s card or bar toward its bottom right, clear of its edge, text, box and corners. */
    private fun fillOf(title: String): Color {
        val image = rule.onNodeWithContentDescription("$title, ", substring = true).captureToImage().toPixelMap()
        return image[(image.width * AT_X).toInt(), (image.height * AT_Y).toInt()]
    }

    private fun assertNear(expected: Color, actual: Color, what: String) {
        val close = abs(expected.red - actual.red) < TOLERANCE && abs(expected.green - actual.green) < TOLERANCE &&
            abs(expected.blue - actual.blue) < TOLERANCE
        assertTrue(close, "$what: expected $expected, drawn $actual")
    }

    @Test
    fun neonsCardsAreLitWithTheListsCardFill() {
        show(ThemeId.Neon, CalendarViewKind.DAY)
        val green = ThemeId.Neon.tokens.colors.hue(ListHue.Green)
        // "Lunch with Ana" is in Personal (green), an open hour-long card.
        assertNear(green.card, fillOf("Lunch with Ana"), "Neon's card")
    }

    @Test
    fun neonsHeaderBarsAreLitWithTheListsCardFill() {
        show(ThemeId.Neon, CalendarViewKind.WEEK)
        // "Team offsite" is in Work (blue), an open two-day bar.
        assertNear(ThemeId.Neon.tokens.colors.hue(ListHue.Blue).card, fillOf("Team offsite"), "Neon's bar")
    }

    @Test
    fun anotherThemesCardsKeepTheirSurface() {
        show(ThemeId.Light, CalendarViewKind.DAY)
        assertNear(ThemeId.Light.tokens.colors.hue(ListHue.Green).surface, fillOf("Lunch with Ana"), "Light's card")
    }

    private companion object {
        const val AT_X = 0.85f
        const val AT_Y = 0.85f
        const val TOLERANCE = 0.02f
    }
}

package com.todopia.feature.appwidget

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.Text
import com.todopia.ui.theme.ThemeId
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
internal class WidgetConfigScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private var saved: WidgetConfig? = null
    private var cancelled = false
    private val previews = mutableListOf<WidgetConfig>()

    private fun show(initial: WidgetConfig) {
        rule.setContent {
            WidgetConfigScreen(
                initial = initial,
                theme = ThemeId.Light,
                preview = { config ->
                    previews += config
                    Text("preview")
                },
                onSave = { saved = it },
                onCancel = { cancelled = true }
            )
        }
    }

    private fun click(text: String) = rule.onNodeWithText(text).performScrollTo().performClick()

    /** The buttons below the scrolling options. */
    private fun press(text: String) = rule.onNodeWithText(text).performClick()

    @Test
    fun theScreenStartsFromTheWidgetsCurrentSettingsAndShowsAPreview() {
        show(WidgetConfig(WidgetKind.DAY, opacity = 40))
        rule.onNodeWithText("preview").assertExists()
        assertEquals(40, previews.first().opacity)
    }

    @Test
    fun doneSavesTheChangesAndNothingElse() {
        val initial = WidgetConfig(WidgetKind.DAY, textSize = WidgetTextSize.SMALL)
        show(initial)

        click("Tomorrow")
        press("Done")

        assertEquals(initial.copy(dayOffset = DayOffset.TOMORROW), saved)
    }

    @Test
    fun cancelSavesNothing() {
        show(WidgetConfig(WidgetKind.DAY))

        click("Tomorrow")
        press("Cancel")

        assertTrue(cancelled)
        assertEquals(null, saved)
    }

    @Test
    fun theDayWidgetOffersTodayAndTomorrowAndNoDayCount() {
        show(WidgetConfig(WidgetKind.DAY))
        rule.onNodeWithText("Tomorrow").assertExists()
        rule.onNodeWithText("Number of days").assertDoesNotExist()
    }

    @Test
    fun theDaysWidgetOffersTwoToSevenDays() {
        show(WidgetConfig(WidgetKind.DAYS))
        rule.onNodeWithText("Tomorrow").assertDoesNotExist()
        for (n in 2..7) rule.onNodeWithText(n.toString()).assertExists()

        click("5")
        press("Done")

        assertEquals(5, saved?.days)
    }

    @Test
    fun theWeekWidgetOffersThreeFiveOrSevenColumns() {
        show(WidgetConfig(WidgetKind.WEEK))
        for (n in listOf(3, 5, 7)) rule.onNodeWithText(n.toString()).assertExists()
        rule.onNodeWithText("4").assertDoesNotExist()

        click("7")
        press("Done")

        assertEquals(7, saved?.days)
    }

    @Test
    fun theCalendarWidgetOffersAutoOrOneToSevenDaysAndAnHourHeight() {
        show(WidgetConfig(WidgetKind.CALENDAR))
        rule.onNodeWithText("Auto").assertExists()
        for (n in 1..7) rule.onNodeWithText(n.toString()).assertExists()

        click("2")
        click("Spacious")
        press("Done")

        assertEquals(2, saved?.days)
        assertEquals(HourHeight.LARGE, saved?.hourHeight)
    }

    @Test
    fun onlyTheCalendarWidgetHasAnHourHeight() {
        show(WidgetConfig(WidgetKind.DAYS))
        rule.onNodeWithText("Hour height").assertDoesNotExist()
        rule.onNodeWithText("Auto").assertDoesNotExist()
    }

    @Test
    fun completedTasksCanBeHiddenAndShownAgain() {
        show(WidgetConfig(WidgetKind.DAY))
        click("Hide")
        press("Done")
        assertEquals(false, saved?.showCompleted)
    }

    @Test
    fun theTextSizeIsSmallMediumOrLarge() {
        show(WidgetConfig(WidgetKind.DAY))
        click("Large")
        press("Done")
        assertEquals(WidgetTextSize.LARGE, saved?.textSize)
    }

    @Test
    fun theThemeIsTheAppsByDefaultOrAnyOfTheCatalog() {
        show(WidgetConfig(WidgetKind.DAY))
        click(ThemeId.Forest.title)
        press("Done")
        assertEquals(ThemeId.Forest.id, saved?.theme)
    }

    @Test
    fun followingTheAppIsChosenAgainByItsOwnChoice() {
        show(WidgetConfig(WidgetKind.DAY, theme = "forest"))
        click("Follow the app")
        press("Done")
        assertEquals(WidgetConfig.FOLLOW_APP, saved?.theme)
    }

    @Test
    fun everyThemeOfTheCatalogIsOffered() {
        show(WidgetConfig(WidgetKind.DAY))
        for (theme in ThemeId.entries) rule.onNodeWithText(theme.title).assertExists()
    }

    @Test
    fun theOpacitySliderSetsAPercentAndIsReachableByAccessibility() {
        show(WidgetConfig(WidgetKind.DAY))
        val slider = rule.onNode(hasContentDescription("Background opacity"))

        slider.performSemanticsAction(SemanticsActions.SetProgress) { it(0.3f) }
        rule.waitForIdle()
        assertEquals(30, previews.last().opacity)
        rule.onNodeWithText("30%").assertExists()
        assertEquals(0.3f, slider.fetchSemanticsNode().config[SemanticsProperties.ProgressBarRangeInfo].current)

        press("Done")
        assertEquals(30, saved?.opacity)
    }

    @Test
    fun theOpacityStaysBetweenZeroAndOneHundred() {
        show(WidgetConfig(WidgetKind.DAY))
        val slider = rule.onNode(hasContentDescription("Background opacity"))

        slider.performSemanticsAction(SemanticsActions.SetProgress) { it(7f) }
        rule.waitForIdle()
        assertEquals(100, previews.last().opacity)
        slider.performSemanticsAction(SemanticsActions.SetProgress) { it(-1f) }
        rule.waitForIdle()
        assertEquals(0, previews.last().opacity)
    }

    @Test
    fun theLivePreviewFollowsEveryChange() {
        show(WidgetConfig(WidgetKind.DAY))
        click("Medium")
        click("Large")
        rule.waitForIdle()
        assertEquals(WidgetTextSize.LARGE, previews.last().textSize)
        click("Small")
        rule.waitForIdle()
        assertEquals(WidgetTextSize.SMALL, previews.last().textSize)
    }
}

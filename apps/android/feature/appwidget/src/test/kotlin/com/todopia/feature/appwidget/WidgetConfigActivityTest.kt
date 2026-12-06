package com.todopia.feature.appwidget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf

@RunWith(AndroidJUnit4::class)
internal class WidgetConfigActivityTest : WidgetTestBase() {
    @get:Rule
    val rule = createEmptyComposeRule()

    private fun launch(id: Int?): ActivityScenario<WidgetConfigActivity> {
        val intent = Intent(app, WidgetConfigActivity::class.java)
        if (id != null) intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
        return ActivityScenario.launchActivityForResult(intent)
    }

    @Test
    fun doneSavesTheSettingsForThatWidgetAndReturnsOkWithItsId() {
        val id = place(DayWidgetProvider::class.java)
        val scenario = launch(id)

        rule.onNodeWithText("Tomorrow").performClick()
        rule.onNodeWithText("Done").performClick()

        assertEquals(Activity.RESULT_OK, scenario.result.resultCode)
        assertEquals(id, scenario.result.resultData.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1))
        assertEquals(DayOffset.TOMORROW, WidgetConfigStore(app).load(id, WidgetKind.DAY).dayOffset)
    }

    @Test
    fun doneRendersThatWidgetAgainAtOnce() {
        val id = place(DayWidgetProvider::class.java)
        val scenario = launch(id)

        rule.onNodeWithText("Tomorrow").performClick()
        rule.onNodeWithText("Done").performClick()
        shadowOf(android.os.Looper.getMainLooper()).idle()

        val title = shadowOf(manager).getViewFor(id).findViewById<android.widget.TextView>(R.id.header_title)
        assertEquals("Tomorrow", title.text.toString())
        scenario.close()
    }

    @Test
    fun cancelReturnsCanceledWithTheIdAndSavesNothing() {
        val id = place(DayWidgetProvider::class.java)
        val scenario = launch(id)

        rule.onNodeWithText("Tomorrow").performClick()
        rule.onNodeWithText("Cancel").performClick()

        assertEquals(Activity.RESULT_CANCELED, scenario.result.resultCode)
        assertEquals(id, scenario.result.resultData.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1))
        assertEquals(DayOffset.TODAY, WidgetConfigStore(app).load(id, WidgetKind.DAY).dayOffset)
    }

    @Test
    fun withoutAWidgetIdItFinishesCanceled() {
        val scenario = launch(null)

        assertEquals(Activity.RESULT_CANCELED, scenario.result.resultCode)
    }

    @Test
    fun anIdThatIsNotAPlacedWidgetOfOursFinishesCanceledAndSavesNothing() {
        val scenario = launch(4242)

        assertEquals(Activity.RESULT_CANCELED, scenario.result.resultCode)
        assertEquals(WidgetConfig.default(WidgetKind.DAY), WidgetConfigStore(app).load(4242, WidgetKind.DAY))
    }

    @Test
    fun theEditsSurviveARecreate() {
        val id = place(DayWidgetProvider::class.java)
        val scenario = launch(id)

        rule.onNodeWithText("Tomorrow").performClick()
        scenario.recreate()
        rule.onNodeWithText("Done").performClick()

        assertEquals(DayOffset.TOMORROW, WidgetConfigStore(app).load(id, WidgetKind.DAY).dayOffset)
    }

    @Test
    fun theOptionsAreThoseOfTheWidgetsKind() {
        val id = place(DaysWidgetProvider::class.java)
        val scenario = launch(id)

        rule.onNodeWithText("Number of days").assertExists()
        rule.onNodeWithText("Day").assertDoesNotExist()
        scenario.close()
    }

    @Test
    fun aWidgetAlreadyConfiguredOpensWithItsOwnSettings() {
        val id = place(DaysWidgetProvider::class.java)
        WidgetConfigStore(app).save(id, WidgetConfig(WidgetKind.DAYS, days = 6))
        val scenario = launch(id)

        rule.onNodeWithText("Done").performClick()

        assertEquals(6, WidgetConfigStore(app).load(id, WidgetKind.DAYS).days)
        assertTrue(scenario.result.resultCode == Activity.RESULT_OK)
    }

    @Test
    fun thePreviewShowsThePlanFromTheRealStore() {
        reader = reader(listOf(allDay("a", "2026-11-23").copy(title = "Pay the rent")))
        val id = place(DayWidgetProvider::class.java)
        val scenario = launch(id)

        rule.waitForIdle()
        rule.onNodeWithText("Pay the rent").assertExists()
        scenario.close()
    }
}

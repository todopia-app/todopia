package com.todopia.feature.appwidget

import android.content.Context
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
internal class WidgetConfigStoreTest {
    private val store get() = WidgetConfigStore(RuntimeEnvironment.getApplication())

    @Test
    fun aWidgetNeverConfiguredWearsItsKindsDefaults() {
        for (kind in WidgetKind.entries) assertEquals(WidgetConfig.default(kind), store.load(41, kind))
    }

    @Test
    fun aSavedConfigComesBackWhole() {
        val config = WidgetConfig(
            kind = WidgetKind.DAY,
            dayOffset = DayOffset.TOMORROW,
            showCompleted = false,
            textSize = WidgetTextSize.LARGE,
            opacity = 35,
            theme = "forest"
        )
        store.save(7, config)
        assertEquals(config, store.load(7, WidgetKind.DAY))
    }

    @Test
    fun aCalendarWidgetKeepsItsDaysAndHourHeight() {
        val config = WidgetConfig(WidgetKind.CALENDAR, days = 5, hourHeight = HourHeight.LARGE)
        store.save(8, config)
        assertEquals(config, store.load(8, WidgetKind.CALENDAR))
        store.save(9, WidgetConfig(WidgetKind.CALENDAR))
        assertEquals(AUTO_DAYS, store.load(9, WidgetKind.CALENDAR).days)
    }

    @Test
    fun theSettingsSurviveANewProcess() {
        store.save(7, WidgetConfig(WidgetKind.DAYS, days = 5, opacity = 20))
        // A new store object over the same file: what a cold process sees.
        assertEquals(5, WidgetConfigStore(RuntimeEnvironment.getApplication()).load(7, WidgetKind.DAYS).days)
    }

    @Test
    fun everyWidgetKeepsItsOwnSettings() {
        store.save(1, WidgetConfig(WidgetKind.DAYS, days = 4))
        store.save(2, WidgetConfig(WidgetKind.DAYS, days = 6, opacity = 10))
        assertEquals(4, store.load(1, WidgetKind.DAYS).days)
        assertEquals(100, store.load(1, WidgetKind.DAYS).opacity)
        assertEquals(6, store.load(2, WidgetKind.DAYS).days)
        assertEquals(10, store.load(2, WidgetKind.DAYS).opacity)
    }

    @Test
    fun aStoredValueThatIsNoLongerValidIsBroughtBackInside() {
        val prefs = RuntimeEnvironment.getApplication().getSharedPreferences(
            "todopia_widgets",
            Context.MODE_PRIVATE
        )
        prefs.edit().putInt(
            "9.days",
            99
        ).putInt("9.opacity", 400).putString("9.text", "HUGE").putString("9.offset", "NEXT_WEEK").commit()
        val config = store.load(9, WidgetKind.DAYS)
        assertEquals(3, config.days)
        assertEquals(100, config.opacity)
        assertEquals(WidgetTextSize.MEDIUM, config.textSize)
        assertEquals(DayOffset.TODAY, config.dayOffset)
    }

    @Test
    fun theKindComesFromTheProviderNotFromTheStore() {
        store.save(3, WidgetConfig(WidgetKind.WEEK, days = 7))
        // The same id read as another kind: its day count is not one of that kind's, so the default applies.
        assertEquals(WidgetKind.DAYS, store.load(3, WidgetKind.DAYS).kind)
        assertEquals(7, store.load(3, WidgetKind.DAYS).days)
    }

    @Test
    fun removingWidgetsForgetsTheirSettings() {
        store.save(1, WidgetConfig(WidgetKind.DAY, opacity = 10))
        store.save(2, WidgetConfig(WidgetKind.DAY, opacity = 20))
        store.delete(intArrayOf(1))
        assertEquals(100, store.load(1, WidgetKind.DAY).opacity)
        assertEquals(20, store.load(2, WidgetKind.DAY).opacity)
    }

    @Test
    fun aRestoredWidgetTakesItsSettingsToItsNewId() {
        store.save(
            10,
            WidgetConfig(WidgetKind.DAY, dayOffset = DayOffset.TOMORROW, showCompleted = false, opacity = 55)
        )
        store.remap(intArrayOf(10), intArrayOf(77))
        val moved = store.load(77, WidgetKind.DAY)
        assertEquals(DayOffset.TOMORROW, moved.dayOffset)
        assertFalse(moved.showCompleted)
        assertEquals(55, moved.opacity)
        assertEquals(WidgetConfig.default(WidgetKind.DAY), store.load(10, WidgetKind.DAY))
    }
}

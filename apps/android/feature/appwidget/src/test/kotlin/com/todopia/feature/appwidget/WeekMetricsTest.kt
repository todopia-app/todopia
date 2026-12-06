package com.todopia.feature.appwidget

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class WeekMetricsTest {
    private val size = WidgetTextSize.MEDIUM

    @Test
    fun everyChipFitsWhenThereIsRoomForAll() {
        assertEquals(3, WeekMetrics.fit(listOf(1, 1, 1), 1000f, size, 1f))
        assertEquals(0, WeekMetrics.fit(emptyList(), 0f, size, 1f))
    }

    @Test
    fun whenNotAllFitALineIsLeftForTheCount() {
        val one = WeekMetrics.chipDp(1, size, 1f)
        val line = WeekMetrics.chipDp(1, size, 1f) - WeekMetrics.CHIP_PADDING_DP
        // Room for exactly two chips: both would fit, a third would not, so one chip and the "+N" are drawn.
        val budget = one * 2 + 0.5f
        assertEquals(1, WeekMetrics.fit(listOf(1, 1, 1), budget, size, 1f))
        assertTrue(line > 0)
    }

    @Test
    fun noRoomAtAllDrawsNoChips() {
        assertEquals(0, WeekMetrics.fit(listOf(1, 2), 5f, size, 1f))
    }

    @Test
    fun aTimedChipTakesMoreRoomThanAnAllDayOne() {
        assertTrue(WeekMetrics.chipDp(2, size, 1f) > WeekMetrics.chipDp(1, size, 1f))
    }

    @Test
    fun aLargerFontScaleTakesMoreRoom() {
        assertTrue(WeekMetrics.chipDp(2, size, 1.3f) > WeekMetrics.chipDp(2, size, 1f))
    }

    @Test
    fun theBudgetIsTheHeightLessThePaddingAndTheColumnHeader() {
        assertEquals(
            (200 - 2 * WeekMetrics.PADDING_DP - WeekMetrics.HEADER_DP).toFloat(),
            WeekMetrics.budgetDp(200)
        )
    }
}

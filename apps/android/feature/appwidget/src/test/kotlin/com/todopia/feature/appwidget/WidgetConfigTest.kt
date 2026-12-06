package com.todopia.feature.appwidget

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class WidgetConfigTest {
    @Test
    fun theDefaultsAreTodayThreeDaysFiveColumnsCompletedShownMediumFullOpacityFollowingTheApp() {
        val day = WidgetConfig.default(WidgetKind.DAY)
        assertEquals(DayOffset.TODAY, day.dayOffset)
        assertTrue(day.showCompleted)
        assertEquals(WidgetTextSize.MEDIUM, day.textSize)
        assertEquals(100, day.opacity)
        assertEquals(WidgetConfig.FOLLOW_APP, day.theme)
        assertEquals(3, WidgetConfig.default(WidgetKind.DAYS).days)
        assertEquals(5, WidgetConfig.default(WidgetKind.WEEK).days)
    }

    @Test
    fun theDayWidgetShowsOneDayStartingTodayOrTomorrow() {
        assertEquals(0, WidgetConfig.default(WidgetKind.DAY).firstOffset)
        assertEquals(1, WidgetConfig(WidgetKind.DAY, dayOffset = DayOffset.TOMORROW).firstOffset)
        assertEquals(1, WidgetConfig(WidgetKind.DAY, days = 5).dayCount)
        assertEquals(0, WidgetConfig(WidgetKind.DAYS, dayOffset = DayOffset.TOMORROW).firstOffset)
    }

    @Test
    fun normalisingKeepsEveryValueInsideWhatItsKindAllows() {
        assertEquals(3, WidgetConfig(WidgetKind.DAYS, days = 9).normalized().days)
        assertEquals(7, WidgetConfig(WidgetKind.DAYS, days = 7).normalized().days)
        assertEquals(5, WidgetConfig(WidgetKind.WEEK, days = 4).normalized().days)
        assertEquals(7, WidgetConfig(WidgetKind.WEEK, days = 7).normalized().days)
        assertEquals(0, WidgetConfig(WidgetKind.DAY, opacity = -1).normalized().opacity)
        assertEquals(100, WidgetConfig(WidgetKind.DAY, opacity = 101).normalized().opacity)
    }

    @Test
    fun eachKindOffersItsDayCountsWithTheDefaultFirst() {
        assertEquals(listOf(1), WidgetKind.DAY.dayOptions)
        assertEquals((2..7).toSet(), WidgetKind.DAYS.dayOptions.toSet())
        assertEquals(setOf(3, 5, 7), WidgetKind.WEEK.dayOptions.toSet())
        for (kind in WidgetKind.entries) assertEquals(kind.dayOptions.first(), kind.defaultDays)
    }

    @Test
    fun theCalendarWidgetFitsItsDaysToItsWidthAndAnHourIsNormalByDefault() {
        val calendar = WidgetConfig.default(WidgetKind.CALENDAR)
        assertEquals(AUTO_DAYS, calendar.days)
        assertEquals(AUTO_DAYS, calendar.dayCount)
        assertEquals(HourHeight.NORMAL, calendar.hourHeight)
        assertEquals((0..7).toSet(), WidgetKind.CALENDAR.dayOptions.toSet())
    }

    @Test
    fun autoIsTheCalendarsAloneAndOtherKindsNormaliseIt() {
        assertEquals(AUTO_DAYS, WidgetConfig(WidgetKind.CALENDAR, days = AUTO_DAYS).normalized().days)
        assertEquals(7, WidgetConfig(WidgetKind.CALENDAR, days = 7).normalized().days)
        assertEquals(AUTO_DAYS, WidgetConfig(WidgetKind.CALENDAR, days = 8).normalized().days)
        assertEquals(3, WidgetConfig(WidgetKind.DAYS, days = AUTO_DAYS).normalized().days)
        assertEquals(5, WidgetConfig(WidgetKind.WEEK, days = AUTO_DAYS).normalized().days)
    }

    @Test
    fun cornersRoundToThePreMadeShapes() {
        assertEquals(ShapeBuckets.PILL, ShapeBuckets.rect(9999f))
        assertEquals(28, ShapeBuckets.rect(32f))
        assertEquals(12, ShapeBuckets.rect(12f))
        assertEquals(12, ShapeBuckets.rect(14f))
        assertEquals(2, ShapeBuckets.rect(0f))
        assertEquals(ShapeBuckets.Check.ROUND, ShapeBuckets.check(9999f))
        assertEquals(ShapeBuckets.Check.SIX, ShapeBuckets.check(6f))
        assertEquals(ShapeBuckets.Check.FOUR, ShapeBuckets.check(4f))
        assertEquals(ShapeBuckets.Check.TWO, ShapeBuckets.check(2f))
    }

    @Test
    fun aFadeScalesTheAlphaAndKeepsTheColour() {
        val faded = withAlpha(0xFF112233.toInt(), 0.5f)
        assertEquals(128, faded ushr 24)
        assertEquals(0x112233, faded and 0xFFFFFF)
        assertEquals(0xFF112233.toInt(), withAlpha(0xFF112233.toInt(), 1f))
        assertEquals(0, withAlpha(0xFF112233.toInt(), 0f) ushr 24)
    }

    @Test
    fun aFadeOfAnAlreadyTranslucentColourMultiplies() {
        assertEquals(64, withAlpha(0x80112233.toInt(), 0.5f) ushr 24)
    }
}

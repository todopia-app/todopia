package com.todopia.core

import java.time.LocalDate
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// Port of web/src/lib/core/time.test.ts (parseTime, formatHour, formatTimeRange, formatTime, locale, formatDay,
// formatMonth, formatWeekday, formatMonthSpan). The web names days and months in English; en-US reads as it does.
class TimeFormatTest {
    private val us = Locale.US
    private val d = LocalDate.of(2026, 11, 16)

    @Test
    fun parseTimeReadsTypedTimes() {
        val ok =
            mapOf(
                "9" to 540, "930" to 570, "0930" to 570, "9:30" to 570, "09:30" to 570, "9:30pm" to 1290,
                "9:30 PM" to 1290,
                "12am" to 0, "12:15am" to 15, "12pm" to 720, "1pm" to 780,
                "21:30" to 1290, "0:00" to 0, "23:59" to 1439,
                "  9:30  " to 570
            )
        for ((s, minute) in ok) assertEquals(minute, parseTime(s), s)
    }

    @Test
    fun parseTimeRefusesWhatIsNotATime() {
        for (s in listOf("24:00", "abc", "", "9:60", "25", "13pm", "0am", "9:3", "9:30:00", "-1", "9.5")) {
            assertNull(
                parseTime(s),
                s
            )
        }
    }

    @Test
    fun formatHourTwelveHourIsTheHourAndMeridiemWithoutMinutes() {
        assertEquals("1 AM", formatHour(1, true))
        assertEquals("12 AM", formatHour(0, true))
        assertEquals("12 PM", formatHour(12, true))
        assertEquals("11 PM", formatHour(23, true))
    }

    @Test
    fun formatHourTwentyFourHour() {
        assertEquals("01:00", formatHour(1, false))
        assertEquals("13:00", formatHour(13, false))
    }

    @Test
    fun gutterHourKeepsThePeriodForNoonAndMidnightOnly() {
        assertEquals(GutterHour("1", null), gutterHour(1, true))
        assertEquals(GutterHour("11", null), gutterHour(11, true))
        assertEquals(GutterHour("12", "PM"), gutterHour(12, true))
        assertEquals(GutterHour("12", "AM"), gutterHour(0, true))
        assertEquals(GutterHour("11", null), gutterHour(23, true))
        assertEquals(GutterHour("13:00", null), gutterHour(13, false))
    }

    @Test
    fun formatHourRejectsWhatIsNotAnHourOfTheDay() {
        assertFailsWith<IllegalArgumentException> { formatHour(25, true) }
        assertFailsWith<IllegalArgumentException> { formatHour(-1, false) }
    }

    @Test
    fun timeRangeDropsTheStartsMeridiemWhenTheEndHasTheSameOne() {
        assertEquals(TimeRange("2:00", "10:15 AM"), formatTimeRange(120, 615, true))
        assertEquals(TimeRange("1:45", "6:15 PM"), formatTimeRange(825, 1095, true))
    }

    @Test
    fun timeRangeKeepsBothAcrossNoonOrMidnight() {
        assertEquals(TimeRange("11:00 AM", "1:00 PM"), formatTimeRange(660, 780, true))
        assertEquals(TimeRange("11:00 PM", "12:00 AM"), formatTimeRange(1380, 1440, true))
    }

    @Test
    fun timeRangeOfATwentyFourHourClockKeepsBothEnds() {
        assertEquals(TimeRange("02:00", "10:15"), formatTimeRange(120, 615, false))
    }

    @Test
    fun formatTimeTwelveHour() {
        assertEquals("9:30 AM", formatTime(570, true))
        assertEquals("12:00 AM", formatTime(0, true))
        assertEquals("12:00 PM", formatTime(720, true))
        assertEquals("9:30 PM", formatTime(1290, true))
    }

    @Test
    fun formatTimeTwentyFourHour() {
        assertEquals("09:30", formatTime(570, false))
        assertEquals("00:00", formatTime(0, false))
        assertEquals("23:59", formatTime(1439, false))
    }

    @Test
    fun minute1440IsTheEndOfTheDay() {
        assertEquals("24:00", formatTime(1440, false))
        assertEquals("12:00 AM", formatTime(1440, true))
    }

    @Test
    fun formatTimeRejectsOutOfRangeMinutes() {
        for (m in listOf(-1, 1441)) {
            assertFailsWith<IllegalArgumentException> { formatTime(m, false) }
            assertFailsWith<IllegalArgumentException> { formatTime(m, true) }
        }
    }

    @Test
    fun formatTimeRoundTripsThroughParseTime() {
        for (m in listOf(0, 5, 570, 720, 1290, 1439)) {
            assertEquals(m, parseTime(formatTime(m, true)))
            assertEquals(m, parseTime(formatTime(m, false)))
        }
    }

    @Test
    fun hourCycleFollowsThePreferenceOrTheLocale() {
        assertTrue(HourCycle.H12.is12(Locale.GERMANY))
        assertFalse(HourCycle.H24.is12(us))
        assertTrue(HourCycle.LOCALE.is12(us))
        assertFalse(HourCycle.LOCALE.is12(Locale.GERMANY))
        assertFalse(HourCycle.LOCALE.is12(Locale.forLanguageTag("ru-RU")))
        assertTrue(localeHour12(us))
        assertFalse(localeHour12(Locale.GERMANY))
    }

    @Test
    fun weekStartOfTheLocale() {
        assertEquals(7, localeWeekStart(us))
        assertEquals(1, localeWeekStart(Locale.GERMANY))
    }

    @Test
    fun formatDayShortIsTheDayOfTheMonth() {
        assertEquals("16", formatDay(d, DayStyle.SHORT, us))
    }

    @Test
    fun formatDayChipIsWeekdayDayAndMonth() {
        assertEquals("Mon 16 Nov", formatDay(d, DayStyle.CHIP, us))
    }

    @Test
    fun formatDayDateIsDayAndMonth() {
        assertEquals("16 Nov", formatDay(d, DayStyle.DATE, us))
        assertEquals("1 Jan", formatDay(LocalDate.of(2026, 1, 1), DayStyle.DATE, us))
    }

    @Test
    fun formatDayHeaderIsWeekdayAndDay() {
        assertEquals("Mon 16", formatDay(d, DayStyle.HEADER, us))
    }

    @Test
    fun formatDayNamesEveryWeekdayAndMonth() {
        assertEquals("Sun 22 Nov", formatDay(LocalDate.of(2026, 11, 22), DayStyle.CHIP, us))
        assertEquals("Thu 1 Jan", formatDay(LocalDate.of(2026, 1, 1), DayStyle.CHIP, us))
        assertEquals("Thu 31 Dec", formatDay(LocalDate.of(2026, 12, 31), DayStyle.CHIP, us))
        assertEquals("Tue 9", formatDay(LocalDate.of(2026, 6, 9), DayStyle.HEADER, us))
        val months = (1..12).map { formatDay(LocalDate.of(2026, it, 1), DayStyle.DATE, us) }
        assertEquals(
            "1 Jan 1 Feb 1 Mar 1 Apr 1 May 1 Jun 1 Jul 1 Aug 1 Sep 1 Oct 1 Nov 1 Dec",
            months.joinToString(" ")
        )
        assertEquals("Mon Tue Wed Thu Fri Sat Sun", (1..7).joinToString(" ") { formatWeekday(it, us) })
    }

    @Test
    fun otherLocalesNameDaysAndMonthsInTheirLanguage() {
        val de = Locale.GERMANY
        assertTrue(formatDay(d, DayStyle.CHIP, de).startsWith("Mo"), formatDay(d, DayStyle.CHIP, de))
        assertEquals("November 2026", formatMonth(2026, 11, de))
        assertEquals("Januar 2027", formatMonth(2027, 1, de))
    }

    @Test
    fun formatMonthNamesAMonthWithItsYear() {
        assertEquals("November 2026", formatMonth(2026, 11, us))
        assertEquals("January 2027", formatMonth(2027, 1, us))
    }

    @Test
    fun formatMonthSpanNamesTheMonthsOfASpanOfEpochDays() {
        fun day(s: String) = requireEpochDayOfIso(s)
        assertEquals("November 2026", formatMonthSpan(day("2026-11-16"), day("2026-11-22"), us))
        assertEquals("November 2026", formatMonthSpan(day("2026-11-30"), day("2026-11-30"), us))
        assertEquals("November – December 2026", formatMonthSpan(day("2026-11-30"), day("2026-12-06"), us))
        assertEquals("December 2026 – January 2027", formatMonthSpan(day("2026-12-28"), day("2027-01-03"), us))
        // Fourteen days cannot span three months, but a span names only its first and last month.
        assertEquals("January – March 2027", formatMonthSpan(day("2027-01-31"), day("2027-03-01"), us))
    }

    @Test
    fun formatWeekdayAndMonthRejectOutOfRangeValues() {
        assertFailsWith<IllegalArgumentException> { formatWeekday(0, us) }
        assertFailsWith<IllegalArgumentException> { formatWeekday(8, us) }
        assertFailsWith<IllegalArgumentException> { formatMonth(2026, 13, us) }
    }
}

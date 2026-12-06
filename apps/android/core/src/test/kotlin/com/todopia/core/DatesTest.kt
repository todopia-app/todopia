package com.todopia.core

import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

// Port of the date cases of web/src/lib/core/time.test.ts
class DatesTest {
    @Test
    fun epochDayRoundTrip() {
        for (s in listOf("1970-01-01", "1969-12-31", "2026-11-16", "2024-02-29", "2100-03-01")) {
            assertEquals(s, isoOfEpochDay(requireEpochDayOfIso(s)))
        }
        assertEquals(0, requireEpochDayOfIso("1970-01-01"))
        assertEquals(1, requireEpochDayOfIso("1970-01-02"))
        assertEquals(-1, requireEpochDayOfIso("1969-12-31"))
        assertEquals(20_773, requireEpochDayOfIso("2026-11-16"))
    }

    @Test
    fun epochDayAgreesWithJavaTimeAndRoundTripsOverLeapYearsAndBefore1970() {
        for (n in -800_000..800_000 step 37) {
            val d = LocalDate.ofEpochDay(n.toLong())
            assertEquals(n, epochDayOfCivil(d.year, d.monthValue, d.dayOfMonth))
            assertEquals(Civil(d.year, d.monthValue, d.dayOfMonth), civilOfEpochDay(n))
        }
        for (year in listOf(1600, 1700, 1900, 1969, 1970, 2000, 2024, 2100, 2400)) {
            val first = LocalDate.of(year, 2, 27).toEpochDay().toInt()
            val last = LocalDate.of(year, 3, 2).toEpochDay().toInt()
            for (n in first..last) {
                val d = LocalDate.ofEpochDay(n.toLong())
                assertEquals(n, epochDayOfCivil(d.year, d.monthValue, d.dayOfMonth))
                assertEquals(Civil(d.year, d.monthValue, d.dayOfMonth), civilOfEpochDay(n))
            }
        }
        assertEquals("2024-03-01", isoOfEpochDay(requireEpochDayOfIso("2024-02-29") + 1))
        assertEquals("1900-03-01", isoOfEpochDay(requireEpochDayOfIso("1900-02-28") + 1))
        assertEquals("2000-02-29", isoOfEpochDay(requireEpochDayOfIso("2000-02-28") + 1))
        assertEquals("1969-12-31", isoOfEpochDay(-1))
    }

    @Test
    fun epochDayOfIsoRejectsWhatIsNotARealDate() {
        val bad =
            listOf(
                "2026-02-31", "2026-13-01", "2026-00-10", "2023-02-29", "nope",
                "", "2026-1-1", "2026-11-1x", "+026-01-01"
            )
        for (s in bad) {
            assertNull(epochDayOfIso(s), s)
        }
        for (s in listOf("1970-01-01", "1969-12-31", "2026-11-16", "2024-02-29", "2100-03-01", "0099-12-31")) {
            assertEquals(LocalDate.parse(s).toEpochDay().toInt(), epochDayOfIso(s))
        }
    }

    @Test
    fun theCivilHelpersAgreeWithJavaTimeWithin10000DaysOf2026() {
        val first = LocalDate.of(2026, 1, 1).toEpochDay().toInt() - 10_000
        for (n in first..first + 20_000) {
            val d = LocalDate.ofEpochDay(n.toLong())
            assertEquals(Civil(d.year, d.monthValue, d.dayOfMonth), civilOfEpochDay(n))
            assertEquals(n, epochDayOfCivil(d.year, d.monthValue, d.dayOfMonth))
            assertEquals(d.dayOfWeek.value, weekdayOfEpochDay(n))
            assertEquals(d.toString(), isoOfEpochDay(n))
            assertEquals(d.lengthOfMonth(), daysInMonth(d.year, d.monthValue))
        }
    }

    @Test
    fun theCivilHelpersFixedPoints() {
        assertEquals(4, weekdayOfEpochDay(0)) // 1970-01-01, a Thursday
        assertEquals(3, weekdayOfEpochDay(-1))
        assertEquals("1970-01-01", isoOfEpochDay(0))
        assertEquals(Civil(2026, 11, 16), civilOfEpochDay(20_773))
        assertEquals(20_773, epochDayOfCivil(2026, 11, 16))
        // No validation: day 0 is the last day of the previous month.
        assertEquals(epochDayOfCivil(2026, 2, 28), epochDayOfCivil(2026, 3, 0))
        assertEquals(epochDayOfCivil(2024, 2, 29), epochDayOfCivil(2024, 3, 0))
        assertEquals(epochDayOfCivil(2026, 12, 31), epochDayOfCivil(2027, 1, 0))
        assertEquals(listOf(28, 29, 29, 28), listOf(1900, 2000, 2024, 2026).map { daysInMonth(it, 2) })
        assertEquals(
            listOf(31, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31),
            listOf(1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12).map { daysInMonth(2026, it) }
        )
    }

    @Test
    fun localDateConversions() {
        val d = LocalDate.of(2026, 11, 16)
        assertEquals("2026-11-16", d.toIso())
        assertEquals(d, parseIsoDate("2026-11-16"))
        assertNull(parseIsoDate("2026-02-30"))
        assertEquals(20_773, d.epochDayInt)
        assertEquals(d, localDateOfEpochDay(20_773))
    }

    @Test
    fun requireEpochDayOfIsoThrowsOnMalformedDates() {
        assertFailsWith<IllegalArgumentException> { requireEpochDayOfIso("2026-13-01") }
        assertFailsWith<IllegalArgumentException> { requireEpochDayOfIso("nope") }
    }
}

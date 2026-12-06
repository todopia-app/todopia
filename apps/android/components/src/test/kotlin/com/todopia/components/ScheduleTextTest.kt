package com.todopia.appponents

import com.todopia.model.schedule.DayName
import com.todopia.model.schedule.LabelDay
import com.todopia.model.schedule.LabelTimes
import com.todopia.model.schedule.ScheduleLabel
import java.time.LocalDate
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals

class ScheduleTextTest {
    private val words = ScheduleWords("No date", "Yesterday", "Today", "Tomorrow")
    private val en = Locale.US

    private fun day(iso: String, name: DayName = DayName.DATE) = LabelDay(LocalDate.parse(iso), name)

    private fun text(label: ScheduleLabel?, hour12: Boolean = false) = formatSchedule(label, words, hour12, en)

    @Test
    fun noScheduleSaysNoDate() {
        assertEquals("No date", text(null))
    }

    @Test
    fun aSingleDayNearTodayIsNamed() {
        assertEquals(
            "Today",
            text(ScheduleLabel(day("2026-11-16", DayName.TODAY), day("2026-11-16", DayName.TODAY), null))
        )
        assertEquals(
            "Tomorrow",
            text(ScheduleLabel(day("2026-11-17", DayName.TOMORROW), day("2026-11-17", DayName.TOMORROW), null))
        )
        assertEquals(
            "Yesterday",
            text(ScheduleLabel(day("2026-11-15", DayName.YESTERDAY), day("2026-11-15", DayName.YESTERDAY), null))
        )
    }

    @Test
    fun aSingleFarDayKeepsItsDate() {
        assertEquals("Mon 16 Nov", text(ScheduleLabel(day("2026-11-16"), day("2026-11-16"), null)))
    }

    @Test
    fun aRangeWithinAMonthSharesTheMonth() {
        assertEquals("16–18 Nov", text(ScheduleLabel(day("2026-11-16"), day("2026-11-18"), null)))
    }

    @Test
    fun aRangeAcrossMonthsNamesBoth() {
        assertEquals("30 Nov–2 Dec", text(ScheduleLabel(day("2026-11-30"), day("2026-12-02"), null)))
    }

    @Test
    fun aTimedDayPutsItsTimesAfterTheDay() {
        val label =
            ScheduleLabel(day("2026-11-16", DayName.TODAY), day("2026-11-16", DayName.TODAY), LabelTimes(600, 660))
        assertEquals("Today · 10:00–11:00", text(label))
        assertEquals("Today · 10:00 AM–11:00 AM", text(label, hour12 = true))
    }

    @Test
    fun aTimedRangeNamesEachEndWithItsTime() {
        val label = ScheduleLabel(day("2026-11-16"), day("2026-11-18"), LabelTimes(600, 660))
        assertEquals("Mon 16 Nov 10:00 – Wed 18 Nov 11:00", text(label))
    }
}

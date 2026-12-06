package com.todopia.feature.editor.schedule

import com.todopia.feature.editor.ZONE
import com.todopia.feature.editor.timed
import com.todopia.model.schedule.Schedule
import java.time.LocalDate
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals

class ScheduleTextTest {
    private val names = DayNames("Yesterday", "Today", "Tomorrow", "No date")
    private val today = LocalDate.of(2026, 11, 23)

    private fun text(s: Schedule, hour12: Boolean = false, locale: Locale = Locale.UK) =
        scheduleText(s, ZONE, today, hour12, locale, names)

    @Test
    fun noDate() = assertEquals("No date", text(Schedule.None))

    @Test
    fun aSingleDayNearTodayIsNamed() {
        assertEquals("Today", text(Schedule.AllDay("2026-11-23", "2026-11-23")))
        assertEquals("Tomorrow", text(Schedule.AllDay("2026-11-24", "2026-11-24")))
        assertEquals("Yesterday", text(Schedule.AllDay("2026-11-22", "2026-11-22")))
        assertEquals("Fri 27 Nov", text(Schedule.AllDay("2026-11-27", "2026-11-27")))
    }

    @Test
    fun aRangeKeepsItsDatesAndNamesBothMonthsAcrossOne() {
        assertEquals("23–25 Nov", text(Schedule.AllDay("2026-11-23", "2026-11-25")))
        assertEquals("30 Nov–2 Dec", text(Schedule.AllDay("2026-11-30", "2026-12-02")))
    }

    @Test
    fun aTimedSchedulePutsItsTimesAfterTheDay() {
        assertEquals("Today · 10:00–11:00", text(timed("2026-11-23", 600, 660)))
        assertEquals("Tomorrow · 9:30 AM–10:15 AM", text(timed("2026-11-24", 570, 615), hour12 = true))
    }

    @Test
    fun acrossDaysEachEndNamesItsOwnDay() {
        val start = timed("2026-11-23", 600, 660)
        val end = timed("2026-11-25", 600, 660)
        val s = Schedule.Timed(start.startAt, end.endAt, ZONE.id)
        assertEquals("Today 10:00 – Wed 25 Nov 11:00", text(s))
    }

    @Test
    fun monthAndWeekdayNamesFollowTheLocale() {
        val ru = text(Schedule.AllDay("2026-11-27", "2026-11-27"), locale = Locale.forLanguageTag("ru"))
        assertEquals(true, ru.contains("27") && ru != text(Schedule.AllDay("2026-11-27", "2026-11-27")))
    }
}

package com.todopia.feature.calendar

import com.todopia.model.view.CalendarViewKind
import com.todopia.model.view.CalendarViewState
import kotlin.test.Test
import kotlin.test.assertEquals

/** The day counts a window has room for (landscape spec §3): 1–3 narrow, 1–7 wide, mapped onto Day / N days / Week. */
class ViewRulesTest {
    @Test
    fun aNarrowWindowOffersOneToThreeDaysAndAWideOneOneToSeven() {
        assertEquals(1..3, dayCounts(compact = true))
        assertEquals(1..7, dayCounts(compact = false))
    }

    @Test
    fun aCountMapsOntoTheModelsViews() {
        assertEquals(CalendarViewKind.DAY, kindOfCount(1))
        for (n in 2..6) assertEquals(CalendarViewKind.DAYS, kindOfCount(n))
        assertEquals(CalendarViewKind.WEEK, kindOfCount(7))
        val base = CalendarViewState(CalendarViewKind.DAY, days = 3)
        assertEquals(CalendarViewState(CalendarViewKind.DAYS, days = 5), base.withCount(5))
        // Day and Week keep the stored N.
        assertEquals(CalendarViewState(CalendarViewKind.WEEK, days = 3), base.withCount(7))
        assertEquals(CalendarViewState(CalendarViewKind.DAY, days = 3), base.withCount(1))
        for (n in 1..7) assertEquals(n, base.withCount(n).span)
    }

    @Test
    fun aStoredCountAboveTheWindowsMostShowsAsTheMost() {
        val week = CalendarViewState(CalendarViewKind.WEEK)
        assertEquals(3, week.shownSpan(compact = true))
        assertEquals(CalendarViewKind.DAYS, week.shownKind(compact = true))
        assertEquals(7, week.shownSpan(compact = false))
        assertEquals(CalendarViewKind.WEEK, week.shownKind(compact = false))
        val five = CalendarViewState(CalendarViewKind.DAYS, days = 5)
        assertEquals(3, five.shownSpan(compact = true))
        assertEquals(5, five.shownSpan(compact = false))
        // A count the web may store beyond the phone's most (N days up to 14) shows as the wide window's Week.
        val ten = CalendarViewState(CalendarViewKind.DAYS, days = 10)
        assertEquals(CalendarViewKind.WEEK, ten.shownKind(compact = false))
        for (n in 1..3) {
            val v = CalendarViewState(CalendarViewKind.DAY).withCount(n)
            assertEquals(n, v.shownSpan(compact = true))
            assertEquals(n, v.shownSpan(compact = false))
        }
    }

    private fun stored(view: CalendarViewState): CalendarController {
        val initial = CalendarState.initial()
        return CalendarController(initial.copy(view = view), 20_000, 2f)
    }

    @Test
    fun theControllerShowsThreeDaysForAStoredWeekWhileCompactAndKeepsTheWeek() {
        val c = stored(CalendarViewState(CalendarViewKind.WEEK))
        c.compact = true
        assertEquals(CalendarViewKind.DAYS, c.shownKind)
        assertEquals(3, c.span)
        // Choosing the count shown changes nothing: the stored Week stays for the wide window.
        c.chooseDays(3, weekStart = 1)
        assertEquals(CalendarViewKind.WEEK, c.view.view)
        assertEquals(CalendarViewKind.WEEK, c.state().view.view)
        c.compact = false
        assertEquals(CalendarViewKind.WEEK, c.shownKind)
        assertEquals(7, c.span)
    }

    @Test
    fun aStoredFiveDaysComesBackOnAWideWindow() {
        val c = stored(CalendarViewState(CalendarViewKind.DAYS, days = 5))
        c.compact = true
        assertEquals(3, c.span)
        c.compact = false
        assertEquals(5, c.span)
        assertEquals(CalendarViewKind.DAYS, c.shownKind)
    }

    @Test
    fun anotherChoiceWhileCompactReplacesTheStoredView() {
        val c = stored(CalendarViewState(CalendarViewKind.WEEK))
        c.compact = true
        c.chooseDays(2, weekStart = 1)
        assertEquals(CalendarViewState(CalendarViewKind.DAYS, days = 2), c.view)
        c.compact = false
        assertEquals(2, c.span)
    }
}

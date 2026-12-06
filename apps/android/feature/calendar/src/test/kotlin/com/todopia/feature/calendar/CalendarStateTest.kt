package com.todopia.feature.calendar

import com.todopia.model.view.CalendarViewKind
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class CalendarStateTest {
    @Test
    fun theStateRoundTripsThroughItsMap() {
        val initial = CalendarState.initial()
        val state = CalendarState(
            initial.view.copy(view = CalendarViewKind.WEEK, pxPerMin = 1.5, headerLanes = 3, headerExpanded = true),
            LocalDate.of(2026, 11, 23),
            8 * 60
        )
        assertEquals(state, CalendarState.fromMap(state.toMap()))
    }

    @Test
    fun aPhoneStartsOnTodaysDayAtNow() {
        val first = CalendarState.fromMap(null)
        assertEquals(CalendarViewKind.DAY, first.view.view)
        assertNull(first.firstDay)
        assertNull(first.scrollMinute)
        assertEquals(CalendarViewKind.WEEK, CalendarState.fromMap(null, narrow = false).view.view)
    }

    @Test
    fun garbageFallsBackFieldByField() {
        val s = CalendarState.fromMap(
            mapOf(
                "view" to "days",
                "firstDay" to "2026-13-40",
                "scrollMinute" to 9000,
                "pxPerMin" to 9
            )
        )
        assertEquals(CalendarViewKind.DAYS, s.view.view)
        assertNull(s.firstDay)
        assertNull(s.scrollMinute)
        assertEquals(1.0, s.view.pxPerMin)
        assertEquals(600, CalendarState.fromMap(mapOf("scrollMinute" to 600L)).scrollMinute)
    }
}

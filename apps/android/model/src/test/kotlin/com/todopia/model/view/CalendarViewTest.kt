package com.todopia.model.view

import kotlin.test.Test
import kotlin.test.assertEquals

// Ports web/src/lib/model/calendar-view.test.ts.

private val DEFAULTS = CalendarViewState(CalendarViewKind.WEEK)

private fun parse(raw: String?, narrow: Boolean = false) = parseCalendarView(jsonObject(raw), narrow)

class CalendarViewTest {
    @Test
    fun `uses the defaults for no value, Day when narrow`() {
        assertEquals(DEFAULTS, parse(null))
        assertEquals(DEFAULTS.copy(view = CalendarViewKind.DAY), parse(null, narrow = true))
    }

    @Test
    fun `falls back to the defaults for broken or wrongly shaped JSON`() {
        for (raw in listOf("{garbage", "", "null", "42", "[]", "\"week\"")) {
            assertEquals(DEFAULTS, parse(raw))
            assertEquals(DEFAULTS.copy(view = CalendarViewKind.DAY), parse(raw, narrow = true))
        }
    }

    @Test
    fun `reads a valid value, whatever the width`() {
        val v =
            CalendarViewState(
                CalendarViewKind.DAYS,
                5,
                2.5,
                headerExpanded = true,
                headerLanes = 4,
                dayProgress = false
            )
        val raw = """
            {"view":"days","days":5,"pxPerMin":2.5,"headerExpanded":true,"headerLanes":4,"dayProgress":false}
        """.trimIndent()
        assertEquals(v, parse(raw))
        assertEquals(v, parse(raw, narrow = true))
        assertEquals(CalendarViewKind.DAY, parse("""{"view":"day"}""").view)
    }

    @Test
    fun `falls back per field`() {
        assertEquals(DEFAULTS.copy(days = 5), parse("""{"view":"month","days":5}"""))
        assertEquals(CalendarViewKind.DAY, parse("""{"view":"month"}""", narrow = true).view)
        assertEquals(false, parse("""{"headerExpanded":"yes"}""").headerExpanded)
    }

    @Test
    fun `rejects an out-of-range or non-integer days`() {
        for (days in listOf("1", "0", "-3", "15", "100", "2.5", "\"3\"", "null")) {
            assertEquals(3, parse("""{"days":$days}""").days, days)
        }
        assertEquals(MIN_DAYS, parse("""{"days":$MIN_DAYS}""").days)
        assertEquals(MAX_DAYS, parse("""{"days":$MAX_DAYS}""").days)
        assertEquals(4, parse("""{"days":4.0}""").days)
    }

    @Test
    fun `rejects an out-of-range or non-finite pxPerMin`() {
        for (px in listOf("0", "0.1", "-1", "4.01", "100", "\"2\"", "null")) {
            assertEquals(1.0, parse("""{"pxPerMin":$px}""").pxPerMin, px)
        }
        assertEquals(MIN_PX_PER_MIN, parse("""{"pxPerMin":$MIN_PX_PER_MIN}""").pxPerMin)
        assertEquals(MAX_PX_PER_MIN, parse("""{"pxPerMin":$MAX_PX_PER_MIN}""").pxPerMin)
    }

    @Test
    fun `headerLanes defaults to 2 when missing, broken or out of range, and an old stored value parses`() {
        assertEquals(2, DEFAULT_HEADER_LANES)
        assertEquals(1 to 8, MIN_HEADER_LANES to MAX_HEADER_LANES)
        val old = parse("""{"view":"days","days":5,"pxPerMin":2,"headerExpanded":true}""")
        assertEquals(
            CalendarViewState(
                CalendarViewKind.DAYS,
                5,
                2.0,
                headerExpanded = true,
                headerLanes = 2,
                dayProgress = true
            ),
            old
        )
        for (lanes in listOf("0", "9", "100", "-1", "2.5", "\"4\"", "null")) {
            assertEquals(2, parse("""{"headerLanes":$lanes}""").headerLanes, lanes)
        }
        assertEquals(4, parse("""{"headerLanes":4}""").headerLanes)
        assertEquals(1, parse("""{"headerLanes":1}""").headerLanes)
        assertEquals(8, parse("""{"headerLanes":8}""").headerLanes)
    }

    @Test
    fun `clampHeaderLanes rounds and limits to 1-8, clampPxPerMin to the zoom range`() {
        assertEquals(listOf(1, 8, 3, 5), listOf(0.0, 99.0, 3.4, 5.0).map(::clampHeaderLanes))
        assertEquals(listOf(0.25, 4.0, 2.0), listOf(0.0, 9.0, 2.0).map(::clampPxPerMin))
    }

    @Test
    fun `round-trips through its persisted form`() {
        val v =
            CalendarViewState(
                CalendarViewKind.DAYS,
                9,
                0.5,
                headerExpanded = true,
                headerLanes = 6,
                dayProgress = false
            )
        assertEquals(v, parseCalendarView(v.toMap(), narrow = false))
        assertEquals(9, v.span)
        assertEquals(1, DEFAULTS.copy(view = CalendarViewKind.DAY).span)
        assertEquals(7, DEFAULTS.span)
    }

    @Test
    fun `day progress is on unless stored off, a stored value that is not a boolean is ignored`() {
        assertEquals(true, parse("""{"view":"week"}""").dayProgress)
        assertEquals(false, parse("""{"dayProgress":false}""").dayProgress)
        assertEquals(true, parse("""{"dayProgress":"no"}""").dayProgress)
    }
}

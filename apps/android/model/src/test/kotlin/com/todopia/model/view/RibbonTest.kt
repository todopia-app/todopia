package com.todopia.model.view

import com.todopia.core.localeWeekStart
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals

// Ports web/src/lib/model/ribbon.test.ts: a week of 200 px columns around 2026-11-16 (epoch day 20773, a Monday).

private const val ORIGIN = 20773
private val G = Geometry(origin = ORIGIN, colW = 200.0, viewportW = 1400.0, days = 7)
private const val R = CANVAS_RADIUS

class RibbonTest {
    @Test
    fun `the canvas is 2R + 1 columns wide and the origin is its middle column`() {
        assertEquals((2 * R + 1) * 200.0, G.canvasWidth)
        assertEquals(R * 200.0, G.xOfDay(ORIGIN))
        assertEquals(0.0, G.xOfDay(ORIGIN - R))
        assertEquals(G.canvasWidth - 200, G.xOfDay(ORIGIN + R))
    }

    @Test
    fun `xOfDay and dayAtX round-trip on every day of the canvas`() {
        for (d in ORIGIN - R..ORIGIN + R) assertEquals(d, G.dayAtX(G.xOfDay(d)))
    }

    @Test
    fun `dayAtX floors inside a column`() {
        assertEquals(ORIGIN, G.dayAtX(G.xOfDay(ORIGIN) + 199.5))
        assertEquals(ORIGIN - 1, G.dayAtX(G.xOfDay(ORIGIN) - 0.5))
    }

    @Test
    fun `visibleRange on a day edge shows exactly 7 days, between two edges the partial day at each end`() {
        assertEquals(VisibleDays(ORIGIN, ORIGIN + 6), G.visibleRange(G.xOfDay(ORIGIN)))
        assertEquals(VisibleDays(ORIGIN, ORIGIN + 7), G.visibleRange(G.xOfDay(ORIGIN) + 50))
        val day = Geometry(ORIGIN, 1300.0, 1300.0, 1)
        assertEquals(VisibleDays(ORIGIN + 3, ORIGIN + 3), day.visibleRange(day.xOfDay(ORIGIN + 3)))
    }

    @Test
    fun `renderWindow is the visible range plus one viewport of days on each side, clamped to the canvas`() {
        assertEquals(VisibleDays(ORIGIN - 7, ORIGIN + 13), G.renderWindow(G.xOfDay(ORIGIN)))
        assertEquals(VisibleDays(ORIGIN - 7, ORIGIN + 14), G.renderWindow(G.xOfDay(ORIGIN) + 50))
        assertEquals(VisibleDays(ORIGIN - R, ORIGIN - R + 13), G.renderWindow(0.0))
        val end = G.canvasWidth - G.viewportW
        assertEquals(VisibleDays(ORIGIN + R - 13, ORIGIN + R), G.renderWindow(end))
    }

    @Test
    fun `snapLeft rounds to the nearest day edge`() {
        val x = G.xOfDay(ORIGIN)
        assertEquals(x, G.snapLeft(x))
        assertEquals(x, G.snapLeft(x + 99))
        assertEquals(x + 200, G.snapLeft(x + 100))
        assertEquals(x - 200, G.snapLeft(x - 101))
    }

    @Test
    fun `reanchorShift is 0 while the left day is within R over 2 of the origin`() {
        val half = R / 2
        assertEquals(0, G.reanchorShift(G.xOfDay(ORIGIN)))
        assertEquals(0, G.reanchorShift(G.xOfDay(ORIGIN + half)))
        assertEquals(0, G.reanchorShift(G.xOfDay(ORIGIN - half)))
        assertEquals(0, G.reanchorShift(G.xOfDay(ORIGIN + half) + 150))
    }

    @Test
    fun `reanchorShift beyond R over 2 moves the origin onto the left day`() {
        val half = R / 2
        assertEquals(half + 1, G.reanchorShift(G.xOfDay(ORIGIN + half + 1)))
        assertEquals(-half - 1, G.reanchorShift(G.xOfDay(ORIGIN - half - 1)))
        assertEquals(250, G.reanchorShift(G.xOfDay(ORIGIN + 250) + 30))
    }

    @Test
    fun `reanchorShift keeps the left day and its offset when applied`() {
        val s = G.xOfDay(ORIGIN + 250) + 30
        val k = G.reanchorShift(s)
        val moved = G.copy(origin = G.origin + k)
        val s2 = s - k * G.colW
        assertEquals(G.dayAtX(s), moved.dayAtX(s2))
        assertEquals(30.0, s2 - moved.xOfDay(moved.dayAtX(s2)))
        assertEquals(R * G.colW + 30, s2) // back at the canvas centre
    }

    @Test
    fun `isoWeekday 1970-01-01 was a Thursday and the week walks, before the epoch too`() {
        assertEquals(4, isoWeekday(0))
        assertEquals(listOf(4, 5, 6, 7, 1, 2, 3), (0..6).map(::isoWeekday))
        assertEquals(3, isoWeekday(-1))
        assertEquals(7, isoWeekday(-4))
        assertEquals(1, isoWeekday(ORIGIN)) // 2026-11-16 is a Monday
    }

    @Test
    fun `weekStartDay for a Monday start is the Monday on or before the day`() {
        assertEquals(ORIGIN, weekStartDay(ORIGIN, 1))
        assertEquals(ORIGIN, weekStartDay(ORIGIN + 6, 1)) // Sunday 22
        assertEquals(ORIGIN + 7, weekStartDay(ORIGIN + 7, 1))
    }

    @Test
    fun `weekStartDay for a Sunday start is the Sunday on or before the day`() {
        assertEquals(ORIGIN - 1, weekStartDay(ORIGIN, 7)) // Monday 16 -> Sunday 15
        assertEquals(ORIGIN - 1, weekStartDay(ORIGIN - 1, 7))
        assertEquals(ORIGIN - 1, weekStartDay(ORIGIN + 5, 7)) // Saturday 21
        assertEquals(ORIGIN + 6, weekStartDay(ORIGIN + 6, 7))
    }

    @Test
    fun `weekStartDay works before the epoch`() {
        assertEquals(-3, weekStartDay(0, 1)) // Thursday 1970-01-01 -> Monday 1969-12-29
        assertEquals(6, isoWeekday(weekStartDay(-100, 6)))
    }

    @Test
    fun `the effective week start is the setting, else the locale's`() {
        assertEquals(7, effectiveWeekStart(7, Locale.GERMANY))
        assertEquals(localeWeekStart(Locale.GERMANY), effectiveWeekStart(0, Locale.GERMANY))
        assertEquals(1, effectiveWeekStart(0, Locale.GERMANY))
        assertEquals(7, effectiveWeekStart(0, Locale.US))
        assertEquals(7, effectiveWeekStart(9, Locale.US))
    }

    @Test
    fun `columns are whole units and the gutter takes the rest`() {
        assertEquals(Columns(colW = 188, gutterW = 84), measureColumns(1400, 7))
        assertEquals(Columns(colW = 132, gutterW = 90), measureColumns(1014, 7)) // 930 / 7 = 132, 6 left over
        val narrow = measureColumns(300, 14)
        assertEquals(15, narrow.colW)
        assertEquals(300 - 15 * 14, narrow.gutterW)
        assertEquals(1, measureColumns(80, 7).colW)
        // A pane measured narrower than its days (0 wide while a rotation lays it out) has no gutter, not a negative one.
        assertEquals(Columns(colW = 1, gutterW = 0), measureColumns(0, 7))
        assertEquals(Columns(colW = 1, gutterW = 0), measureColumns(5, 7))
        assertEquals(60, headerHeight(2))
    }
}

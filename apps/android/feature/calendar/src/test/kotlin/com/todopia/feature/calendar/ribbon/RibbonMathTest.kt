package com.todopia.feature.calendar.ribbon

import com.todopia.model.view.Geometry
import com.todopia.model.view.IDENTITY
import com.todopia.model.view.Night
import com.todopia.model.view.axisOf
import com.todopia.model.view.minuteOf
import com.todopia.model.view.xOfDay
import com.todopia.model.view.yAt
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class RibbonMathTest {
    private val origin = 20_000
    private val day = Geometry(origin, colW = 300.0, viewportW = 300.0, days = 1)
    private val week = Geometry(origin, colW = 40.0, viewportW = 280.0, days = 7)

    @Test
    fun aFlingInNDaysTurnsTheDaysShownFromWhereTheRibbonRested() {
        val three = Geometry(origin, colW = 100.0, viewportW = 300.0, days = 3)
        val rest = origin + 2
        val start = three.xOfDay(rest)
        // However fast the flick, the next three days (owner 2026-11-24: a flick in 3 days ran on uncontrolled).
        assertEquals(three.xOfDay(rest + 3), three.restingScroll(start + 40.0, 9000f, rest, 3, slowToDay = true))
        assertEquals(three.xOfDay(rest - 3), three.restingScroll(start - 40.0, -9000f, rest, 3, slowToDay = true))
        // Dragged past a day and flicked on: still the page after the rest, not three days past the finger.
        assertEquals(three.xOfDay(rest + 3), three.restingScroll(start + 150.0, 3000f, rest, 3, slowToDay = true))
        // A slow release rests on the nearest day edge: a drag moves the ribbon by single days.
        assertEquals(three.xOfDay(rest + 1), three.restingScroll(start + 60.0, 50f, rest, 3, slowToDay = true))
        assertEquals(three.xOfDay(rest), three.restingScroll(start - 40.0, 0f, rest, 3, slowToDay = true))
    }

    @Test
    fun aFlingInDayViewTurnsExactlyOneDayItsWay() {
        val start = day.xOfDay(origin)
        // However fast the flick, the next day (owner 2026-11-24: it jumped one or two days past it).
        assertEquals(day.xOfDay(origin + 1), day.restingScroll(start, 3000f, 0, 1))
        assertEquals(day.xOfDay(origin - 1), day.restingScroll(start, -3000f, 0, 1))
        // A drag past the middle and a flick on: still the next day only.
        val mid = start + 200.0
        assertEquals(day.xOfDay(origin + 1), day.restingScroll(mid, 5000f, 0, 1))
        // A slow release settles on the nearest edge.
        assertEquals(day.xOfDay(origin), day.restingScroll(start + 100.0, 50f, 0, 1))
        assertEquals(day.xOfDay(origin + 1), day.restingScroll(mid, 0f, 0, 1))
    }

    @Test
    fun aFlingInWeekViewTurnsOnePageItsWayOrSettlesOnTheNearest() {
        val monday = origin - 3
        val start = week.xOfDay(monday) + 60.0
        assertEquals(week.xOfDay(monday + 7), week.restingScroll(start, 2000f, monday, 7))
        assertEquals(week.xOfDay(monday), week.restingScroll(start, -2000f, monday, 7))
        assertEquals(week.xOfDay(monday), week.restingScroll(start, 50f, monday, 7))
        val past = week.xOfDay(monday) + 200.0
        assertEquals(week.xOfDay(monday + 7), week.restingScroll(past, 0f, monday, 7))
        // A fling from a page edge turns exactly one page, whatever the anchor's week.
        val edge = week.xOfDay(monday)
        assertEquals(week.xOfDay(monday + 7), week.restingScroll(edge, 9000f, monday - 14, 7))
    }

    @Test
    fun theLeftAndRightDaysForgiveAFractionShortOfAnEdge() {
        val x = day.xOfDay(origin + 2)
        assertEquals(origin + 2, day.leftDay(x))
        assertEquals(origin + 2, day.leftDay(x - 0.2))
        assertEquals(origin + 1, day.leftDay(x - 10))
        assertEquals(origin + 2, day.rightDay(x))
        assertEquals(origin + 3, day.rightDay(x + 10))
        assertEquals(origin + 6, week.rightDay(week.xOfDay(origin)))
    }

    @Test
    fun zoomKeepsTheFocalMinuteStill() {
        val scroll = 600f
        val focal = 150f
        val minute = (scroll + focal) / 1f
        val zoomed = zoomedScroll(scroll, focal, 1f, 2f)
        assertEquals(minute, (zoomed + focal) / 2f)
    }

    @Test
    fun theVerticalScrollStaysWithinTheDay() {
        assertEquals(0f, clampScrollY(-20f, 1440f, 600f))
        assertEquals(840f, clampScrollY(5000f, 1440f, 600f))
        assertEquals(0f, clampScrollY(30f, 300f, 600f))
    }

    @Test
    fun theComposedMinutesCoverOneViewportAroundTheVisibleOnesInBuckets() {
        val packed = composedMinutes(scrollY = 600f, viewportH = 300f, pxPerMin = 1f, bucketMin = 120)
        assertEquals(240, packedFrom(packed))
        assertEquals(1200, packedTo(packed))
        assertTrue(meets(packed, 1000, 1100))
        assertTrue(!meets(packed, 0, 200))
        assertEquals(packed, composedMinutes(scrollY = 590f, viewportH = 300f, pxPerMin = 1f, bucketMin = 120))
    }

    @Test
    fun theNowLineOpensAtAThirdOfTheHeight() {
        assertEquals(10 * 60 - 200f, scrollForNow(10 * 60, 1f, 600f))
    }

    // ---- On the time axis (hide the night, ADR 0056 §3) ----

    private val night = axisOf(Night(true, 60, 420), false)
    private val strip = 72f

    @Test
    fun theAxisFormsAreTodaysOnTheIdentity() {
        assertEquals(zoomedScroll(300f, 120f, 2f, 3f), zoomedScroll(IDENTITY, 300f, 120f, 2f, 3f, strip))
        assertEquals(scrollForNow(600, 2f, 900f), scrollForNow(IDENTITY, 600, 2f, 900f, strip))
        assertEquals(composedMinutes(800f, 900f, 2f), composedMinutes(IDENTITY, 800f, 900f, 2f, strip))
        assertEquals(composedMinutes(0f, 900f, 0.5f), composedMinutes(IDENTITY, 0f, 900f, 0.5f, strip))
    }

    @Test
    fun aZoomKeepsTheMinuteUnderTheFingersAlsoOnTheStrip() {
        for (focalMinute in listOf(30.0, 240.0, 600.0)) {
            val scroll = 50f
            val focal = (yAt(night, focalMinute, 2.0, strip.toDouble()) - scroll).toFloat()
            val next = zoomedScroll(night, scroll, focal, 2f, 3f, strip)
            val under = minuteOf(night, (next + focal).toDouble(), 3.0, strip.toDouble())
            assertTrue(
                kotlin.math.abs(under - focalMinute) < 1e-3,
                "minute $focalMinute stays under the fingers: $under"
            )
        }
    }

    @Test
    fun nowIsAtAThirdOfTheViewportOnTheAxis() {
        // 08:00 with the night 01:00–07:00 collapsed: 2 h visible before it and the strip.
        assertEquals(120 * 2f + strip - 300f, scrollForNow(night, 480, 2f, 900f, strip))
    }

    @Test
    fun theComposedMinutesCoverWhatTheAxisShows() {
        // At the top of a collapsed day, the viewport (900 px at 2 px a minute) shows 01:00–07:00 as one strip, so it
        // reaches past 07:00 by the 72 px the strip takes less than its six hours would.
        val packed = composedMinutes(night, 0f, 900f, 2f, strip)
        assertEquals(0, packedFrom(packed))
        val bottom = minuteOf(night, 2 * 900.0, 2.0, strip.toDouble())
        assertTrue(packedTo(packed) >= bottom, "to ${packedTo(packed)} covers $bottom")
    }
}

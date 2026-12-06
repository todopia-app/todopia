package com.todopia.feature.calendar

import com.todopia.core.localDateOfEpochDay
import com.todopia.feature.calendar.ribbon.composedMinutes
import com.todopia.feature.calendar.ribbon.packedFrom
import com.todopia.feature.calendar.ribbon.packedTo
import com.todopia.model.view.CalendarViewKind
import com.todopia.model.view.Geometry
import com.todopia.model.view.IDENTITY
import com.todopia.model.view.Night
import com.todopia.model.view.axisOf
import com.todopia.model.view.sameAxis
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking

class CalendarControllerTest {
    private fun controller() = CalendarController(CalendarState.initial(), homeDay = 20_000, density = 2f)

    @Test
    fun placingEarlyComposesTheMinutesAroundNowBeforeAnyMeasure() {
        val c = controller()
        assertFalse(c.placed)
        val viewport = 1200f
        val now = 14 * 60
        c.placeGridEarly(viewport, now)
        assertTrue(c.placed)
        assertEquals(composedMinutes(c.scrollY.floatValue, viewport, c.pxPerMin), c.minutes.intValue)
        val from = packedFrom(c.minutes.intValue)
        val to = packedTo(c.minutes.intValue)
        assertTrue(now in from..to, "now ($now) is composed: $from..$to")
    }

    @Test
    fun theMeasureOfTheSameHeightKeepsTheEarlyPlace() {
        val c = controller()
        c.placeGridEarly(1200f, 14 * 60)
        val y = c.scrollY.floatValue
        val minutes = c.minutes.intValue
        // The first measure (TimeGrid's layout) of the height the screen derived places nothing anew.
        c.placeGrid(1200f, 15 * 60)
        assertEquals(y, c.scrollY.floatValue)
        assertEquals(minutes, c.minutes.intValue)
    }

    @Test
    fun zoomingOutStopsWhereTheDayFillsTheGrid() {
        val c = controller()
        val viewport = 1200f
        c.placeGrid(viewport, 9 * 60)
        repeat(40) { c.zoom(0.5f, 0f) }
        // The whole day fits the visible grid exactly: no empty band below midnight (the web's floor).
        assertEquals(viewport, c.contentHeight, 0.5f)
        assertEquals(0f, c.scrollY.floatValue)
    }

    @Test
    fun aStoredZoomBelowTheFloorIsRaisedAtTheFirstMeasure() {
        val c = CalendarController(
            CalendarState.initial().let { it.copy(view = it.view.copy(pxPerMin = 0.25)) },
            homeDay = 20_000,
            density = 2f
        )
        c.placeGrid(1200f, 9 * 60)
        assertEquals(c.floorDpPerMin(), c.dpPerMin.floatValue)
        assertTrue(c.contentHeight >= 1200f - 0.5f)
    }

    private fun dayController(): CalendarController {
        val initial = CalendarState.initial()
        val c = CalendarController(
            initial.copy(view = initial.view.copy(view = CalendarViewKind.DAY), firstDay = localDateOfEpochDay(20_000)),
            homeDay = 20_000,
            density = 2f
        )
        c.layOut(Geometry(c.origin, colW = 300.0, viewportW = 300.0, days = 1))
        return c
    }

    @Test
    fun theStartComposesTheVisibleDaysAndOneEachSideOnly() {
        val c = dayController()
        assertEquals(19_999 to 20_001, c.windowFrom.intValue to c.windowTo.intValue)
    }

    @Test
    fun atRestTheNextSwipesDaysAreComposedAndASwipeOfADayChangesNothing() {
        val c = dayController()
        c.warmUp()
        assertEquals(19_998 to 20_002, c.windowFrom.intValue to c.windowTo.intValue)
        runBlocking {
            c.ribbonScroll.scroll {
                // Across the next day's edge, mid-swipe: the window stays (no recomposition), the left day moves.
                scrollBy(300f)
                c.syncWindow()
                assertEquals(20_001, c.leftDay.intValue)
                assertEquals(19_998 to 20_002, c.windowFrom.intValue to c.windowTo.intValue)
            }
        }
        c.rest()
        assertEquals(19_999 to 20_003, c.windowFrom.intValue to c.windowTo.intValue)
    }

    @Test
    fun aSwipeFarBeyondTheWindowComposesTheVisibleDaysAndOneEachSide() {
        val c = dayController()
        c.warmUp()
        runBlocking {
            c.ribbonScroll.scroll {
                scrollBy(300f * 5)
                c.syncWindow()
                assertEquals(20_004 to 20_006, c.windowFrom.intValue to c.windowTo.intValue)
            }
        }
    }

    // ---- Hide the night (spec 2026-11-30 §2, §3.2, ADR 0056 §3–4) ----

    private val night = Night(true, 60, 420)

    private fun nightController() =
        CalendarController(CalendarState.initial(), homeDay = 20_000, density = 2f, night = night)

    @Test
    fun aCollapsedNightIsAStripAndTheFloorFillsTheGridWithIt() {
        val c = nightController()
        assertTrue(sameAxis(axisOf(night, false), c.axis))
        val viewport = 1200f
        c.placeGrid(viewport, 9 * 60)
        repeat(40) { c.zoom(0.5f, 0f) }
        assertEquals(viewport, c.contentHeight, 0.5f)
        // 18 visible hours and one strip of 24 dp at density 2.
        assertEquals(1080 * c.pxPerMin + 48f, c.contentHeight, 0.5f)
    }

    @Test
    fun offIsTodaysLinearDay() {
        val c = controller()
        assertTrue(sameAxis(IDENTITY, c.axis))
        c.placeGrid(1200f, 9 * 60)
        assertEquals(1440 * c.pxPerMin, c.contentHeight, 0.01f)
        assertEquals(600 * c.pxPerMin, c.yOf(600), 0.01f)
    }

    @Test
    fun openingAndCollapsingKeepTheStripsTopWhereItIs() {
        val c = nightController()
        c.placeGrid(1200f, 0)
        c.scrollY.floatValue = 20f
        val before = c.yOf(60) - c.scrollY.floatValue
        c.setNightOpen(true)
        assertTrue(sameAxis(axisOf(night, true), c.axis))
        assertEquals(before, c.yOf(60) - c.scrollY.floatValue, 0.5f)
        c.setNightOpen(false)
        assertTrue(sameAxis(axisOf(night, false), c.axis))
        assertEquals(before, c.yOf(60) - c.scrollY.floatValue, 0.5f)
    }

    @Test
    fun withTheStripAboveTheViewportTheMinuteAtTheTopStays() {
        val c = nightController()
        c.placeGrid(1200f, 0)
        c.scrollY.floatValue = c.yOf(12 * 60)
        c.setNightOpen(true)
        assertEquals(c.yOf(12 * 60), c.scrollY.floatValue, 0.5f)
    }

    @Test
    fun aHeldRibbonDefersARequestedAxisUntilItsRelease() {
        val c = controller()
        c.placeGrid(1200f, 9 * 60)
        c.hold()
        c.requestNight(night)
        assertTrue(sameAxis(IDENTITY, c.axis), "a gesture keeps its axis")
        c.release(null)
        assertTrue(sameAxis(axisOf(night, false), c.axis))
    }

    @Test
    fun showAxisAppliesWhileHeldAndTheReleaseCollapsesAnAutoOpenedNight() {
        val c = nightController()
        c.placeGrid(1200f, 9 * 60)
        c.hold()
        c.showAxis(axisOf(night, true), 60.0)
        assertTrue(sameAxis(axisOf(night, true), c.axis))
        c.release(60.0)
        assertTrue(sameAxis(axisOf(night, false), c.axis), "the requested axis is the collapsed one")
    }

    @Test
    fun theStoredMinuteIsReadAndRestoredOnTheAxis() {
        val c = nightController()
        c.placeGrid(1200f, 9 * 60)
        c.scrollY.floatValue = c.yOf(8 * 60)
        assertEquals(8 * 60, c.state().scrollMinute)
        c.restore(CalendarState(c.view, null, 10 * 60), 20_000)
        assertEquals(c.yOf(10 * 60), c.scrollY.floatValue, 0.5f)
    }

    @Test
    fun turningTheNightOffWhileOpenLeavesItForgottenOpen() {
        val c = nightController()
        c.placeGrid(1200f, 9 * 60)
        c.setNightOpen(true)
        c.requestNight(night.copy(hidden = false))
        assertTrue(sameAxis(IDENTITY, c.axis))
        // Hidden again from another device: an open night stays open (spec §8.13).
        c.requestNight(night)
        assertTrue(sameAxis(axisOf(night, true), c.axis))
    }

    // Review fix: the minute at the grid's top hidden on the next axis anchors the piece's end (the web's shownAxis).

    @Test
    fun collapsingWithTheTopInsideTheNightKeepsThePiecesEndWhereItIs() {
        val n = Night(true, 300, 720) // 05:00–12:00
        val c = CalendarController(CalendarState.initial(), homeDay = 20_000, density = 2f, night = n)
        c.placeGrid(1200f, 0)
        c.setNightOpen(true)
        c.dpPerMin.floatValue = 1f
        c.scrollY.floatValue = c.yOf(9 * 60) // 09:00 at the top: inside the open night
        val before = c.yOf(720) - c.scrollY.floatValue
        c.setNightOpen(false)
        assertEquals(before, c.yOf(720) - c.scrollY.floatValue, 0.5f)
    }

    @Test
    fun switchingTheNightOnWithTheTopInsideItKeepsThePiecesEndWhereItIs() {
        val c = controller()
        c.placeGrid(1200f, 0)
        c.dpPerMin.floatValue = 1f
        c.scrollY.floatValue = c.yOf(7 * 60) // 07:00 at the top
        val before = c.yOf(720) - c.scrollY.floatValue
        c.requestNight(Night(true, 300, 720))
        assertEquals(before, c.yOf(720) - c.scrollY.floatValue, 0.5f)
    }

    @Test
    fun nearTheDaysTopThePiecesEndGoesAsHighAsTheDayAllows() {
        // 01:00–08:00 open at 1 dp a minute, 05:00 at the top: 08:00 cannot keep its 3 h below the top (the collapsed
        // day has 1 h and the strip above it), so the grid stops at the day's top with 08:00 under the strip.
        val c = CalendarController(CalendarState.initial(), 20_000, 2f, Night(true, 60, 480)).also {
            it.placeGrid(1200f, 0)
        }
        c.setNightOpen(true)
        c.dpPerMin.floatValue = 1f
        c.scrollY.floatValue = c.yOf(5 * 60)
        c.setNightOpen(false)
        assertEquals(0f, c.scrollY.floatValue)
        assertEquals(60 * c.pxPerMin + c.stripPx, c.yOf(480), 0.5f)
    }

    @Test
    fun aRangeArrivingWhileAHandleDragsKeepsTheDragsPreview() {
        val c = nightController()
        c.placeGrid(1200f, 0)
        c.setNightOpen(true)
        c.handleDragging = true
        c.preview = Night(true, 120, 420)
        c.requestNight(Night(true, 60, 540))
        assertEquals(Night(true, 120, 420), c.preview)
        c.handleDragging = false
        c.requestNight(Night(true, 120, 420))
        assertEquals(null, c.preview)
    }

    @Test
    fun theRevealsMaskIsSetInTheSameStepAsTheAxis() {
        val c = nightController()
        c.placeGrid(1200f, 0)
        c.revealScope =
            kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined + kotlinx.coroutines.Job())
                .also { it.coroutineContext[kotlinx.coroutines.Job]!!.cancel() }
        c.motion = true
        c.setNightOpen(true)
        assertEquals(NightReveal.OPEN, c.revealKind)
        assertEquals(0f, c.reveal.floatValue)
    }
}

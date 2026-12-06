package com.todopia.feature.appwidget

import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.ScheduleCtx
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class SheetEditsTest {
    private val berlin = ZoneId.of("Europe/Berlin")
    private val slot = Slot(10 * 60, 11 * 60)

    @Test
    fun aBodyDragMovesBothEndsOnTheQuarterHourGrid() {
        assertEquals(Slot(11 * 60, 12 * 60), SheetEdits.dragged(slot, Grip.BODY, 60f))
        assertEquals(Slot(10 * 60 + 15, 11 * 60 + 15), SheetEdits.dragged(slot, Grip.BODY, 9f))
        assertEquals(slot, SheetEdits.dragged(slot, Grip.BODY, 7f))
        assertEquals(Slot(9 * 60 + 45, 10 * 60 + 45), SheetEdits.dragged(slot, Grip.BODY, -10f))
    }

    @Test
    fun aBodyDragStopsAtTheDaysEnds() {
        assertEquals(Slot(0, 60), SheetEdits.dragged(slot, Grip.BODY, -2000f))
        assertEquals(Slot(23 * 60, 24 * 60), SheetEdits.dragged(slot, Grip.BODY, 2000f))
    }

    @Test
    fun theGripsStretchOneEndAndKeepAQuarterHour() {
        assertEquals(Slot(9 * 60, 11 * 60), SheetEdits.dragged(slot, Grip.START, -60f))
        assertEquals(Slot(10 * 60 + 45, 11 * 60), SheetEdits.dragged(slot, Grip.START, 120f))
        assertEquals(Slot(10 * 60, 12 * 60 + 30), SheetEdits.dragged(slot, Grip.END, 90f))
        assertEquals(Slot(10 * 60, 10 * 60 + 15), SheetEdits.dragged(slot, Grip.END, -300f))
        assertEquals(Slot(10 * 60, 24 * 60), SheetEdits.dragged(slot, Grip.END, 5000f))
        assertEquals(Slot(0, 11 * 60), SheetEdits.dragged(slot, Grip.START, -5000f))
    }

    @Test
    fun anOffGridSlotSnapsTheEdgeItMoves() {
        val odd = Slot(10 * 60 + 7, 10 * 60 + 52)
        assertEquals(Slot(10 * 60 + 15, 11 * 60), SheetEdits.dragged(odd, Grip.BODY, 5f))
        assertEquals(Slot(10 * 60 + 7, 11 * 60), SheetEdits.dragged(odd, Grip.END, 6f))
    }

    @Test
    fun aQuarterShiftGoesToTheNextLineAndAnHourShiftIsExact() {
        assertEquals(Slot(10 * 60 + 15, 11 * 60 + 15), SheetEdits.shifted(slot, 15))
        assertEquals(Slot(9 * 60 + 45, 10 * 60 + 45), SheetEdits.shifted(slot, -15))
        val odd = Slot(10 * 60 + 7, 10 * 60 + 37)
        assertEquals(Slot(10 * 60 + 15, 10 * 60 + 45), SheetEdits.shifted(odd, 15))
        assertEquals(Slot(10 * 60, 10 * 60 + 30), SheetEdits.shifted(odd, -15))
        assertEquals(Slot(11 * 60 + 7, 11 * 60 + 37), SheetEdits.shifted(odd, 60))
    }

    @Test
    fun aShiftOffTheDayIsRefused() {
        assertNull(SheetEdits.shifted(Slot(23 * 60, 24 * 60), 15))
        assertNull(SheetEdits.shifted(Slot(0, 60), -60))
    }

    @Test
    fun stretchingKeepsAQuarterHourAndTheDay() {
        assertEquals(Slot(600, 675), SheetEdits.stretched(slot, 15))
        assertEquals(Slot(600, 645), SheetEdits.stretched(slot, -15))
        assertNull(SheetEdits.stretched(Slot(600, 615), -15))
        assertNull(SheetEdits.stretched(Slot(1380, 1440), 15))
    }

    @Test
    fun aSlotIsWrittenInTheDeviceZoneUpToMidnight() {
        val s = SheetEdits.scheduleOf(LocalDate.of(2026, 11, 23), Slot(23 * 60, 24 * 60), berlin)
        assertEquals(Instant.parse("2026-11-23T22:00:00Z"), s.startAt)
        assertEquals(Instant.parse("2026-11-23T23:00:00Z"), s.endAt)
        assertEquals("Europe/Berlin", s.tz)
    }

    @Test
    fun aDayStepKeepsTheTimesAndMovesAnAllDayTask() {
        val timed = SheetEdits.scheduleOf(LocalDate.of(2026, 11, 23), slot, berlin)
        val next = SheetEdits.dayStep(timed, berlin, 1) as Schedule.Timed
        assertEquals(Instant.parse("2026-11-24T09:00:00Z"), next.startAt)
        assertEquals(
            Schedule.AllDay("2026-11-22", "2026-11-23"),
            SheetEdits.dayStep(Schedule.AllDay("2026-11-23", "2026-11-24"), berlin, -1)
        )
    }

    @Test
    fun aTaskOverMidnightShiftsByQuarterSteps() {
        val overnight = Schedule.Timed(
            Instant.parse("2026-11-23T22:00:00Z"),
            Instant.parse("2026-11-24T01:00:00Z"),
            "Europe/Berlin"
        )
        val later = SheetEdits.shiftedSchedule(overnight, berlin, 60) as Schedule.Timed
        assertEquals(Instant.parse("2026-11-23T23:00:00Z"), later.startAt)
        assertEquals(Instant.parse("2026-11-24T02:00:00Z"), later.endAt)
        assertNull(SheetEdits.shiftedSchedule(Schedule.AllDay("2026-11-23", "2026-11-23"), berlin, 15))
    }

    @Test
    fun allDayOnAndOffFollowTheSchedulePanel() {
        val ctx = ScheduleCtx(berlin, Instant.parse("2026-11-23T10:00:00Z"), 30, 1)
        val timed = SheetEdits.scheduleOf(LocalDate.of(2026, 11, 23), slot, berlin)
        assertEquals(Schedule.AllDay("2026-11-23", "2026-11-23"), SheetEdits.allDay(timed, true, ctx))
        val back = SheetEdits.allDay(Schedule.AllDay("2026-11-25", "2026-11-25"), false, ctx) as Schedule.Timed
        // Another day than today: 9:00 for the default 30 minutes.
        assertEquals(Instant.parse("2026-11-25T08:00:00Z"), back.startAt)
        assertEquals(Instant.parse("2026-11-25T08:30:00Z"), back.endAt)
    }
}

/** Where a touch lands on the sheet's timeline: 1 px a minute, the card from 50 to 290 px, grips 24 px tall and 60 wide. */
class TimelineGeometryTest {
    private val g = TimelineGeometry(
        pxPerMin = 1f,
        left = 50f,
        endInset = 10f,
        gripHeight = 24f,
        gripWidth = 60f,
        minBody = 16f
    ).apply { width = 300f }
    private val tall = Slot(600, 660)
    private val mid = 170f

    @Test
    fun aTallCardHasItsGripsAstrideItsEdgesAndItsBodyBetween() {
        assertEquals(Grip.START, g.gripAt(tall, mid, 595f))
        assertEquals(Grip.START, g.gripAt(tall, mid, 611f))
        assertEquals(Grip.BODY, g.gripAt(tall, mid, 630f))
        assertEquals(Grip.END, g.gripAt(tall, mid, 650f))
        assertEquals(Grip.END, g.gripAt(tall, mid, 671f))
        assertNull(g.gripAt(tall, mid, 690f))
    }

    @Test
    fun theGripsAreOnlyInTheMiddleTheSidesAreBody() {
        assertEquals(Grip.BODY, g.gripAt(tall, 60f, 605f))
        assertNull(g.gripAt(tall, 40f, 630f))
        assertNull(g.gripAt(tall, 295f, 630f))
    }

    @Test
    fun aShortCardKeepsItsBodyAndPutsItsGripsOutside() {
        val short = Slot(600, 615)
        assertEquals(0f, g.inset(short))
        assertEquals(Grip.BODY, g.gripAt(short, mid, 601f))
        assertEquals(Grip.BODY, g.gripAt(short, mid, 614f))
        assertEquals(Grip.START, g.gripAt(short, mid, 590f))
        assertEquals(Grip.END, g.gripAt(short, mid, 625f))
    }

    @Test
    fun aGripOfATaskShorterThanAQuarterAtTheDaysEdgesNeverThrows() {
        // 00:05-00:12: no 15-minute start fits before its end; 23:50-23:58: no end fits after its start.
        assertEquals(Slot(0, 12), SheetEdits.dragged(Slot(5, 12), Grip.START, -30f))
        assertEquals(Slot(0, 12), SheetEdits.dragged(Slot(5, 12), Grip.START, 30f))
        assertEquals(Slot(1430, DAY_MIN), SheetEdits.dragged(Slot(1430, 1438), Grip.END, 30f))
        assertEquals(Slot(1430, DAY_MIN), SheetEdits.dragged(Slot(1430, 1438), Grip.END, -30f))
    }
}

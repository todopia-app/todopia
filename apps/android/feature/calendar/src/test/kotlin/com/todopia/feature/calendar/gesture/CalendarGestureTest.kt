// The cases of web/src/lib/model/calendar-gesture.test.ts (snapMinute, create, move, resize) for the ported part;
// the web's snap-off cases (a 1-minute step) are the 5-minute fine step here.
package com.todopia.feature.calendar.gesture

import com.todopia.core.atWallTime
import com.todopia.core.epochDayInt
import com.todopia.core.isoOfEpochDay
import com.todopia.core.localDay
import com.todopia.core.minuteOfDay
import com.todopia.core.requireEpochDayOfIso
import com.todopia.model.schedule.Schedule
import com.todopia.model.view.IDENTITY
import com.todopia.model.view.Night
import com.todopia.model.view.TimeAxis
import com.todopia.model.view.axisOf
import java.time.Instant
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

class CalendarGestureTest {
    private val berlin = ZoneId.of("Europe/Berlin")
    private val ny = ZoneId.of("America/New_York")
    private val d16 = requireEpochDayOfIso("2026-11-16")
    private val d17 = d16 + 1
    private val d18 = d16 + 2

    private fun h(hh: Int, mm: Int = 0) = hh * 60 + mm

    private fun at(day: Int, minute: Int, zone: ZoneId = berlin): Instant = atWallTime(day, minute, zone)

    private fun grid(day: Int, minute: Number) = GridPoint(day, minute.toDouble())

    private fun head(day: Int) = HeaderPoint(day)

    private fun ctx(snap: Snap = Snap.GRID, zone: ZoneId = berlin, duration: Int = 60, click: Boolean = false) =
        GestureCtx(snap, zone, duration, click)

    private fun timed(day: Int, from: Int, to: Int, endDay: Int = day, zone: ZoneId = berlin): Schedule =
        Schedule.Timed(at(day, from, zone), at(endDay, to, zone), zone.id)

    private fun allDay(from: Int, to: Int = from): Schedule = Schedule.AllDay(isoOfEpochDay(from), isoOfEpochDay(to))

    /** A timed proposal as `[startDay, startMin, endDay, endMin]` on Berlin's wall clock (24:00 is the next day's 0). */
    private fun timedOf(p: Proposal): List<Int> {
        val s = when (p) {
            is Proposal.Draft -> p.schedule
            is Proposal.Change -> p.schedule
            Proposal.None -> error("none")
        }
        assertIs<Schedule.Timed>(s)
        fun w(i: Instant) = listOf(localDay(i, berlin).epochDayInt, minuteOfDay(i, berlin))
        return w(s.startAt) + w(s.endAt)
    }

    private fun allDayOf(p: Proposal): String {
        val s = when (p) {
            is Proposal.Draft -> p.schedule
            is Proposal.Change -> p.schedule
            Proposal.None -> error("none")
        }
        assertIs<Schedule.AllDay>(s)
        return "${s.start}..${s.end}"
    }

    private fun range(a: Int, b: Int) = "${isoOfEpochDay(a)}..${isoOfEpochDay(b)}"

    @Test
    fun snapMinuteFloorsCeilsAndRoundsToTheStep() {
        assertEquals(h(10), snapMinute(h(10, 7).toDouble(), 15, Rounding.FLOOR))
        assertEquals(h(10, 15), snapMinute(h(10, 7).toDouble(), 15, Rounding.CEIL))
        assertEquals(h(10), snapMinute(h(10, 7).toDouble(), 15, Rounding.ROUND))
        assertEquals(h(10, 15), snapMinute(h(10, 8).toDouble(), 15, Rounding.ROUND))
        assertEquals(h(10, 15), snapMinute(h(10, 15).toDouble(), 15, Rounding.CEIL))
        assertEquals(h(10, 5), snapMinute(h(10, 7).toDouble(), 5, Rounding.FLOOR))
        assertEquals(h(10, 10), snapMinute(h(10, 7) + 0.6, 5, Rounding.CEIL))
        assertEquals(h(10, 10), snapMinute(h(10, 8).toDouble(), 5, Rounding.ROUND))
    }

    // ---- Create in the grid ----

    private fun drag(from: Number, to: Number, c: GestureCtx = ctx(), toDay: Int = d16) =
        propose(Press.Slot(grid(d16, from)), null, grid(toDay, to), c)

    @Test
    fun aCreateSnapsTheEarlierEdgeDownAndTheLaterUpEitherWay() {
        assertEquals(listOf(d16, h(10), d16, h(11, 30)), timedOf(drag(h(10, 7), h(11, 20))))
        assertEquals(listOf(d16, h(10), d16, h(11, 30)), timedOf(drag(h(11, 20), h(10, 7))))
    }

    @Test
    fun aCreateWithTheFineStepSnapsToFiveMinutes() {
        assertEquals(listOf(d16, h(10, 5), d16, h(11, 20)), timedOf(drag(h(10, 7), h(11, 20), ctx(Snap.FINE))))
    }

    @Test
    fun aCreateIsAtLeastOneStepLong() {
        assertEquals(listOf(d16, h(10), d16, h(10, 15)), timedOf(drag(h(10), h(10, 3))))
        assertEquals(listOf(d16, h(10), d16, h(10, 5)), timedOf(drag(h(10), h(10, 3), ctx(Snap.FINE))))
    }

    @Test
    fun aCreateKeepsThePressDayAndEndsAtMidnight() {
        assertEquals(listOf(d16, h(10), d16, h(11)), timedOf(drag(h(10), h(11), toDay = d18)))
        assertEquals(listOf(d16, h(23), d17, 0), timedOf(drag(h(23), h(30))))
        assertEquals(listOf(d16, h(23, 45), d17, 0), timedOf(drag(h(23, 55), h(23, 59))))
        assertEquals(listOf(d16, 0, d16, h(1)), timedOf(drag(h(1), -120)))
    }

    @Test
    fun aCreateWritesTheDeviceZone() {
        val p = drag(h(10), h(11), ctx(zone = ny))
        assertEquals("America/New_York", ((p as Proposal.Draft).schedule as Schedule.Timed).tz)
    }

    @Test
    fun aCreateUsesThePressMinuteWhenThePointerIsInTheHeader() {
        assertEquals(
            listOf(d16, h(10), d16, h(10, 15)),
            timedOf(propose(Press.Slot(grid(d16, h(10, 7))), null, head(d17), ctx()))
        )
    }

    @Test
    fun aClickIsTheDefaultDurationAtTheSlot() {
        val click = { m: Int, c: GestureCtx -> propose(Press.Slot(grid(d16, m)), null, grid(d16, m), c) }
        assertEquals(listOf(d16, h(10), d16, h(11)), timedOf(click(h(10, 7), ctx(click = true))))
        assertEquals(listOf(d16, h(23), d17, 0), timedOf(click(h(23, 40), ctx(click = true))))
        assertEquals(listOf(d16, h(10), d16, h(10, 30)), timedOf(click(h(10), ctx(click = true, duration = 30))))
    }

    // ---- The long-press draft (an Android rule) ----

    @Test
    fun aHeldDraftIsTheDefaultDurationThatTheDragExtends() {
        val c = ctx()
        assertEquals(
            listOf(d16, h(14), d16, h(15)),
            timedOf(draftOn(d16, draftRange(h(14, 7).toDouble(), h(14, 7).toDouble(), 60, Snap.GRID), c))
        )
        assertEquals(
            listOf(d16, h(14), d16, h(16)),
            timedOf(draftOn(d16, draftRange(h(14, 7).toDouble(), h(15, 47).toDouble(), 60, Snap.GRID), c))
        )
        assertEquals(
            listOf(d16, h(12, 45), d16, h(15)),
            timedOf(draftOn(d16, draftRange(h(14, 7).toDouble(), h(12, 50).toDouble(), 60, Snap.GRID), c))
        )
        assertEquals(
            listOf(d16, h(23), d17, 0),
            timedOf(draftOn(d16, draftRange(h(23, 40).toDouble(), h(25).toDouble(), 60, Snap.GRID), c))
        )
    }

    // ---- Create in the header ----

    @Test
    fun aHeaderCreateCoversTheDaysEitherWayUpTo366() {
        val press = Press.HeaderCell(head(d16))
        assertEquals(range(d16, d16), allDayOf(propose(press, null, head(d16), ctx(click = true))))
        assertEquals(range(d16, d18), allDayOf(propose(press, null, head(d18), ctx())))
        assertEquals(range(d16, d18), allDayOf(propose(Press.HeaderCell(head(d18)), null, head(d16), ctx())))
        assertEquals(range(d16, d18), allDayOf(propose(press, null, grid(d18, h(10)), ctx())))
        assertEquals(range(d16, d16 + 366), allDayOf(propose(press, null, head(d16 + 366), ctx())))
        assertEquals(Proposal.None, propose(press, null, head(d16 + 367), ctx()))
    }

    // ---- Move a card ----

    private val card = timed(d16, h(10), h(11))

    private fun cardPress(minute: Int = h(10, 20)) = Press.Card("c", CardPart.BODY, grid(d16, minute))

    @Test
    fun aMoveKeepsTheGrabOffsetTheDurationAndThePointersDay() {
        val p = propose(cardPress(), card, grid(d17, h(14, 50)), ctx())
        assertEquals(listOf(d17, h(14, 30), d17, h(15, 30)), timedOf(p))
        assertEquals("c", (p as Proposal.Change).id)
    }

    @Test
    fun aMoveIsHeldWithinTheDay() {
        assertEquals(listOf(d16, h(23), d17, 0), timedOf(propose(cardPress(), card, grid(d16, h(23, 50)), ctx())))
        assertEquals(listOf(d16, 0, d16, h(1)), timedOf(propose(cardPress(), card, grid(d16, 5), ctx())))
    }

    @Test
    fun aMoveToWhereItWasIsNone() {
        assertEquals(Proposal.None, propose(cardPress(), card, grid(d16, h(10, 20)), ctx()))
        assertEquals(Proposal.None, propose(cardPress(), card, grid(d16, h(10, 25)), ctx()))
    }

    @Test
    fun aCardTakenIntoTheHeaderIsAllDayOnThePointersDay() {
        assertEquals(range(d18, d18), allDayOf(propose(cardPress(), card, head(d18), ctx())))
    }

    @Test
    fun aMoveOfAGoneTaskOrOneAcrossMidnightIsNone() {
        assertEquals(Proposal.None, propose(cardPress(), null, grid(d17, h(14)), ctx()))
        assertEquals(Proposal.None, propose(cardPress(), timed(d16, h(22), h(2), d17), grid(d17, h(14)), ctx()))
    }

    @Test
    fun aMoveWritesTheDeviceZoneOverTheTasksOwn() {
        val nyCard = timed(d16, h(10), h(11), zone = ny)
        val wall = minuteOfDay(at(d16, h(10), ny), berlin)
        val p = propose(Press.Card("c", CardPart.BODY, grid(d16, wall + 10)), nyCard, grid(d17, wall + 10), ctx())
        assertEquals("Europe/Berlin", ((p as Proposal.Change).schedule as Schedule.Timed).tz)
        assertEquals(listOf(d17, wall, d17, wall + 60), timedOf(p))
        val dayOfNy = localDay(at(d16, h(10), ny), berlin).epochDayInt
        assertEquals(
            Proposal.None,
            propose(Press.Card("c", CardPart.BODY, grid(dayOfNy, wall)), nyCard, grid(dayOfNy, wall), ctx())
        )
    }

    @Test
    fun aMoveOnADstDayKeepsTheWallTimes() {
        val fall = requireEpochDayOfIso("2026-10-25")
        val p = propose(Press.Card("c", CardPart.BODY, grid(d16, h(10))), card, grid(fall, h(2, 15)), ctx())
        assertEquals(listOf(fall, h(2, 15), fall, h(3, 15)), timedOf(p))
        val spring = requireEpochDayOfIso("2026-03-29")
        val q = propose(
            Press.Card("c", CardPart.BODY, grid(d16, h(10))),
            card,
            grid(spring, h(1, 30)),
            ctx()
        ) as Proposal.Change
        val s = q.schedule as Schedule.Timed
        assertEquals(at(spring, h(1, 30)), s.startAt)
        assertEquals(at(spring, h(2, 30)), s.endAt)
    }

    // ---- Move a bar ----

    @Test
    fun aBarShiftsByWholeDaysItsSpanAndWallTimesKept() {
        val bar = allDay(d16, d18)
        assertEquals(
            range(d16 + 3, d16 + 5),
            allDayOf(propose(Press.Bar("b", BarPart.BODY, head(d17)), bar, head(d16 + 4), ctx()))
        )
        val night = timed(d16, h(22), h(2), d18)
        assertEquals(
            listOf(d17, h(22), d16 + 3, h(2)),
            timedOf(propose(Press.Bar("b", BarPart.BODY, head(d17)), night, head(d18), ctx()))
        )
        val toMidnight = timed(d16, h(22), 1440, d17)
        assertEquals(
            listOf(d18, h(22), d18 + 2, 0),
            timedOf(propose(Press.Bar("b", BarPart.BODY, head(d16)), toMidnight, head(d18), ctx()))
        )
    }

    @Test
    fun aBarTakenIntoTheGridIsTheDefaultDurationAtTheSlot() {
        val p = propose(Press.Bar("b", BarPart.BODY, head(d17)), allDay(d16, d18), grid(d17, h(10, 10)), ctx())
        assertEquals(listOf(d17, h(10), d17, h(11)), timedOf(p))
    }

    @Test
    fun aBarDroppedWhereItWasOrGoneIsNone() {
        val bar = allDay(d16, d18)
        assertEquals(Proposal.None, propose(Press.Bar("b", BarPart.BODY, head(d17)), bar, head(d17), ctx()))
        assertEquals(Proposal.None, propose(Press.Bar("b", BarPart.BODY, head(d17)), null, head(d18), ctx()))
    }

    // ---- Resize a card ----

    private fun top(to: Number, c: GestureCtx = ctx()) =
        propose(Press.Card("c", CardPart.TOP, grid(d16, h(10))), card, grid(d16, to), c)

    private fun bottom(to: Number, toDay: Int = d16, c: GestureCtx = ctx()) =
        propose(Press.Card("c", CardPart.BOTTOM, grid(d16, h(11))), card, grid(toDay, to), c)

    @Test
    fun theTopEdgeMovesTheBottomFixedAtLeastAStep() {
        assertEquals(listOf(d16, h(9, 45), d16, h(11)), timedOf(top(h(9, 40))))
        assertEquals(listOf(d16, h(10, 45), d16, h(11)), timedOf(top(h(10, 55))))
        assertEquals(listOf(d16, h(10, 45), d16, h(11)), timedOf(top(h(12))))
        assertEquals(listOf(d16, h(9, 40), d16, h(11)), timedOf(top(h(9, 41), ctx(Snap.FINE))))
    }

    @Test
    fun theBottomEdgeMovesUpTo24InTheCardsOwnDay() {
        assertEquals(listOf(d16, h(10), d16, h(12, 15)), timedOf(bottom(h(12, 20))))
        assertEquals(listOf(d16, h(10), d17, 0), timedOf(bottom(h(24, 30))))
        assertEquals(listOf(d16, h(10), d16, h(10, 15)), timedOf(bottom(h(10, 5))))
        assertEquals(listOf(d16, h(10), d16, h(10, 5)), timedOf(bottom(h(10, 2), c = ctx(Snap.FINE))))
        assertEquals(listOf(d16, h(10), d16, h(12)), timedOf(bottom(h(12), d18)))
    }

    @Test
    fun aResizeThatKeepsTheEdgeOrLeavesTheGridIsNone() {
        assertEquals(Proposal.None, bottom(h(11, 4)))
        assertEquals(Proposal.None, propose(Press.Card("c", CardPart.BOTTOM, grid(d16, h(11))), card, head(d16), ctx()))
    }

    @Test
    fun aResizeKeepsTheFixedEdgesInstantExactly() {
        val odd = Schedule.Timed(at(d16, h(10)).plusSeconds(20), at(d16, h(11)), berlin.id)
        val p = propose(
            Press.Card("c", CardPart.BOTTOM, grid(d16, h(11))),
            odd,
            grid(d16, h(12)),
            ctx()
        ) as Proposal.Change
        assertEquals(at(d16, h(10)).plusSeconds(20), (p.schedule as Schedule.Timed).startAt)
    }

    // ---- Resize a bar ----

    @Test
    fun anAllDayBarsEndsMoveKeepingStartBeforeEndWithin366Days() {
        val bar = allDay(d16, d18)
        val end = { to: Int -> propose(Press.Bar("b", BarPart.END, head(d18)), bar, head(to), ctx()) }
        val start = { to: Int -> propose(Press.Bar("b", BarPart.START, head(d16)), bar, head(to), ctx()) }
        assertEquals(range(d16, d18 + 2), allDayOf(end(d18 + 2)))
        assertEquals(range(d16, d17), allDayOf(end(d17)))
        assertEquals(range(d16 - 3, d18), allDayOf(start(d16 - 3)))
        assertEquals(range(d16, d16), allDayOf(end(d16 - 1)))
        assertEquals(range(d18, d18), allDayOf(start(d18 + 4)))
        assertEquals(range(d16, d16 + 366), allDayOf(end(d16 + 366)))
        assertEquals(Proposal.None, end(d16 + 367))
        assertEquals(Proposal.None, end(d18))
        assertEquals(
            range(d16, d18 + 1),
            allDayOf(propose(Press.Bar("b", BarPart.END, head(d18)), bar, grid(d18 + 1, h(10)), ctx()))
        )
    }

    @Test
    fun aTimedBarKeepsCrossingMidnightWithin14Days() {
        val bar = timed(d16, h(22), h(2), d18)
        val end = { to: Int -> propose(Press.Bar("b", BarPart.END, head(d18)), bar, head(to), ctx()) }
        val start = { to: Int -> propose(Press.Bar("b", BarPart.START, head(d16)), bar, head(to), ctx()) }
        assertEquals(listOf(d16, h(22), d18 + 3, h(2)), timedOf(end(d18 + 3)))
        assertEquals(listOf(d16, h(22), d17, h(2)), timedOf(end(d16)))
        assertEquals(listOf(d16, h(22), d17, h(2)), timedOf(end(d16 - 5)))
        assertEquals(listOf(d17, h(22), d18, h(2)), timedOf(start(d17)))
        assertEquals(listOf(d17, h(22), d18, h(2)), timedOf(start(d18 + 4)))
        assertEquals(listOf(d16 - 2, h(22), d18, h(2)), timedOf(start(d16 - 2)))
        assertEquals(Proposal.None, end(d16 + 15))
        assertEquals(listOf(d16, h(22), d16 + 14, h(2)), timedOf(end(d16 + 14)))
    }

    // ---- directed ----

    @Test
    fun aHandleDraggedAcrossItsAxisIsAMove() {
        val cardTop = Press.Card("c", CardPart.TOP, grid(d16, h(10)))
        assertEquals(CardPart.BODY, (directed(cardTop, 10f, 2f) as Press.Card).part)
        assertEquals(CardPart.TOP, (directed(cardTop, 2f, 10f) as Press.Card).part)
        assertEquals(CardPart.TOP, (directed(cardTop, 5f, 5f) as Press.Card).part)
        val barEnd = Press.Bar("b", BarPart.END, head(d16))
        assertEquals(BarPart.BODY, (directed(barEnd, 2f, 10f) as Press.Bar).part)
        assertEquals(BarPart.END, (directed(barEnd, 10f, 2f) as Press.Bar).part)
    }

    // ---- Nothing lands hidden: keepOutOfNight (hide the night, spec 2026-11-30 §5, §8 cases 16–21) ----
    // The web's block of the same name, for what Android has (no copy, group, draft move or Space move yet).

    private val night = axisOf(Night(true, h(1), h(7)), false)
    private val wrapped = axisOf(Night(true, h(23), h(7)), false)
    private val opened = axisOf(Night(true, h(1), h(7)), true)

    private fun on(axis: TimeAxis = night, from: Int? = null) =
        GestureCtx(Snap.GRID, berlin, 60, click = false, axis = axis, nightFrom = from?.toDouble())

    private fun keep(axis: TimeAxis, s: Int, e: Int, from: NightSide, fixed: Fixed? = null) =
        keepOutOfNight(axis, s, e, from, fixed)?.let { listOf(it[0], it[1]) }

    @Test
    fun keepOutOfNightLeavesEverySlotAloneOnTheIdentityOrAnOpenNight() {
        assertEquals(listOf(h(2), h(3)), keep(IDENTITY, h(2), h(3), NightSide.ABOVE))
        assertEquals(listOf(h(2), h(3)), keep(opened, h(2), h(3), NightSide.BELOW, Fixed.START))
    }

    @Test
    fun keepOutOfNightPushesASlotWhollyInsideAPieceToTheSideItCameFromKeepingItsLength() {
        assertEquals(listOf(0, h(1)), keep(night, h(2), h(3), NightSide.ABOVE))
        assertEquals(listOf(h(7), h(8)), keep(night, h(2), h(3), NightSide.BELOW))
        // No room above 00:00: the other side.
        assertEquals(listOf(h(7), h(9)), keep(night, h(2), h(4), NightSide.ABOVE))
        assertEquals(listOf(h(22, 30), h(23)), keep(wrapped, h(23, 15), h(23, 45), NightSide.BELOW))
    }

    @Test
    fun aSlotTooLongToLeaveTheNightOnEitherSideLandsNextToItOneGridStepOutOfIt() {
        assertEquals(listOf(h(7), h(13)), keep(wrapped, h(0, 30), h(6, 30), NightSide.ABOVE))
        assertEquals(listOf(h(7), h(13)), keep(wrapped, h(0, 30), h(6, 30), NightSide.BELOW))
        val long = axisOf(Night(true, 0, h(18)), false)
        assertEquals(listOf(h(11, 15), h(18, 15)), keep(long, h(5), h(12), NightSide.BELOW))
        assertEquals(listOf(h(11, 15), h(18, 15)), keep(long, h(5), h(12), NightSide.ABOVE))
        val late = axisOf(Night(true, h(6), 0), false)
        assertEquals(listOf(h(5, 45), h(12, 45)), keep(late, h(10), h(17), NightSide.BELOW))
        // In a proposal: a 6 h card dropped in a 01:00–19:00 night is drawn across its end, not refused.
        val night18 = axisOf(Night(true, h(1), h(19)), false)
        val p = propose(
            Press.Card("c", CardPart.BODY, grid(d16, h(19))),
            timed(d16, h(17), h(23)),
            grid(d16, h(5)),
            on(night18, h(20))
        )
        assertEquals(listOf(d16, h(13, 15), d16, h(19, 15)), timedOf(p))
    }

    @Test
    fun keepOutOfNightKeepsASlotThatOnlyCrossesAnEdgeOrSpansThePiece() {
        assertEquals(listOf(h(0, 30), h(1, 30)), keep(night, h(0, 30), h(1, 30), NightSide.ABOVE))
        assertEquals(listOf(h(0, 30), h(8)), keep(night, h(0, 30), h(8), NightSide.BELOW))
    }

    @Test
    fun aResizeKeepsItsFixedEdgeAndStopsTheMovingOneAtTheStrip() {
        assertEquals(listOf(0, h(1)), keep(night, 0, h(3), NightSide.ABOVE, Fixed.START))
        assertEquals(listOf(0, h(7)), keep(night, 0, h(3), NightSide.BELOW, Fixed.START))
        assertEquals(listOf(h(7), h(9)), keep(night, h(5), h(9), NightSide.BELOW, Fixed.END))
        // Its fixed edge inside the night: stopping at the strip would hide it, so nothing is proposed.
        assertNull(keep(night, h(6), h(6, 30), NightSide.BELOW, Fixed.START))
    }

    @Test
    fun aThirtyMinuteCardGrabbedAtItsBottomThePointerAt0700FromBelowLands0700To0730() {
        val p = propose(
            Press.Card("c", CardPart.BODY, grid(d16, h(9, 28))),
            timed(d16, h(9), h(9, 30)),
            grid(d16, h(7)),
            on(from = h(7, 20))
        )
        assertEquals(listOf(d16, h(7), d16, h(7, 30)), timedOf(p))
    }

    @Test
    fun aSixtyMinuteCardDraggedDownOntoTheStripFromAboveLandsAtMidnight() {
        val p = propose(
            Press.Card("c", CardPart.BODY, grid(d17, h(10))),
            timed(d17, h(10), h(11)),
            grid(d16, h(3)),
            on(from = h(0, 40))
        )
        assertEquals(listOf(d16, 0, d16, h(1)), timedOf(p))
    }

    @Test
    fun theSideComesFromTheSlotWhenThePointersLastMinuteIsUnknown() {
        val press = Press.Card("c", CardPart.BODY, grid(d17, h(10)))
        val card = timed(d17, h(10), h(11))
        assertEquals(listOf(d16, 0, d16, h(1)), timedOf(propose(press, card, grid(d16, h(2)), on())))
        assertEquals(listOf(d16, h(7), d16, h(8)), timedOf(propose(press, card, grid(d16, h(5)), on())))
    }

    @Test
    fun aCardCrossingTheEdgeIsKeptAsProposed() {
        val p = propose(
            Press.Card("c", CardPart.BODY, grid(d16, h(10))),
            timed(d16, h(10), h(11)),
            grid(d16, h(0, 30)),
            on(from = h(0, 30))
        )
        assertEquals(listOf(d16, h(0, 30), d16, h(1, 30)), timedOf(p))
    }

    @Test
    fun aResizeOfTheEndIntoTheStripStopsAt0100AndOfTheTopFromBelowAt0700() {
        val end = propose(
            Press.Card("c", CardPart.BOTTOM, grid(d16, h(0, 30))),
            timed(d16, 0, h(0, 30)),
            grid(d16, h(3)),
            on(from = h(0, 50))
        )
        assertEquals(listOf(d16, 0, d16, h(1)), timedOf(end))
        val top = propose(
            Press.Card("c", CardPart.TOP, grid(d16, h(8))),
            timed(d16, h(8), h(9)),
            grid(d16, h(4)),
            on(from = h(7, 30))
        )
        assertEquals(listOf(d16, h(7), d16, h(9)), timedOf(top))
    }

    @Test
    fun aDrawIntoTheStripEndsAtItsEdge() {
        assertEquals(
            listOf(d16, 0, d16, h(1)),
            timedOf(propose(Press.Slot(grid(d16, 0)), null, grid(d16, h(3)), on(from = h(0, 40))))
        )
        assertEquals(
            listOf(d16, h(7), d16, h(23)),
            timedOf(propose(Press.Slot(grid(d16, h(23))), null, grid(d16, h(3)), on(from = h(8))))
        )
        assertEquals(
            listOf(d16, h(22), d16, h(23)),
            timedOf(propose(Press.Slot(grid(d16, h(22))), null, grid(d16, h(23, 30)), on(wrapped, h(22, 50))))
        )
    }

    @Test
    fun androidsHeldDraftNeverEndsInsideTheNight() {
        // The phone's draw is the default duration from the hold, extended by the drag (`draftOn`): a hold below the
        // strip dragged up onto it stops at its bottom edge, one from above at its top edge.
        val up =
            draftOn(d16, draftRange(h(8).toDouble(), h(3).toDouble(), 60, Snap.GRID), on(from = h(7, 30)), Fixed.END)
        assertEquals(listOf(d16, h(7), d16, h(9)), timedOf(up))
        val down =
            draftOn(d16, draftRange(h(0).toDouble(), h(3).toDouble(), 60, Snap.GRID), on(from = h(0, 40)), Fixed.START)
        assertEquals(listOf(d16, 0, d16, h(1)), timedOf(down))
    }

    @Test
    fun aSidebarDropAndABarDroppedInTheGridLandJustOutsideTheStrip() {
        val t: Schedule = Schedule.None
        assertEquals(
            listOf(d16, 0, d16, h(1)),
            timedOf(propose(Press.Sidebar("s"), t, grid(d16, h(3)), on(from = h(0, 30))))
        )
        assertEquals(
            listOf(d16, h(7), d16, h(8)),
            timedOf(propose(Press.Sidebar("s"), t, grid(d16, h(3)), on(from = h(8))))
        )
        val bar = allDay(d16)
        assertEquals(
            listOf(d16, h(7), d16, h(8)),
            timedOf(propose(Press.Bar("b", BarPart.BODY, head(d16)), bar, grid(d16, h(6)), on()))
        )
    }

    @Test
    fun anOpenNightChangesNothing() {
        val p = propose(
            Press.Card("c", CardPart.BODY, grid(d16, h(10))),
            timed(d16, h(10), h(11)),
            grid(d16, h(3)),
            on(opened, h(2))
        )
        assertEquals(listOf(d16, h(3), d16, h(4)), timedOf(p))
    }
}

// Port of web/src/lib/model/calendar-gesture.ts (snapMinute, propose for a slot, a header cell, a card, a bar and a
// sidebar row dropped from the Tasks panel, directed, and hide the night's `keepOutOfNight`), without the web's ⌥-copy,
// group drag and the draft's own move (not in the Android calendar yet). The web's `snap` flag is a step here: 15 minutes, or 5 while a second finger is held (spec §8.2; the web's
// snap-off step is 1 minute under ⌘), the shortest duration being the step. The header place of a drop is
// HeaderPlace.kt. Grid arithmetic is in wall minutes of the device zone; instants are made at the end with
// `atWallTime`, so a DST day keeps the wall times dropped on.
package com.todopia.feature.calendar.gesture

import com.todopia.core.atWallTime
import com.todopia.core.epochDayInt
import com.todopia.core.epochDayOfIso
import com.todopia.core.isoOfEpochDay
import com.todopia.model.schedule.END_OF_DAY
import com.todopia.model.schedule.GRID_MIN
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.sameSchedule
import com.todopia.model.schedule.validSchedule
import com.todopia.model.schedule.wallOf
import com.todopia.model.view.IDENTITY
import com.todopia.model.view.TimeAxis
import com.todopia.model.view.hiddenWhole
import com.todopia.model.view.isIdentity
import com.todopia.model.view.pieceOf
import java.time.Instant
import java.time.ZoneId
import kotlin.math.ceil
import kotlin.math.floor

/** The step of a gesture: the 15-minute grid, or 5 minutes with a second finger held. Also the shortest duration. */
internal enum class Snap(val step: Int) {
    GRID(GRID_MIN),
    FINE(FINE_MIN)
}

internal const val FINE_MIN = 5

internal enum class Rounding { FLOOR, CEIL, ROUND }

/** A point of the calendar: a [day] (epoch day of the device zone) and, in the grid, a fractional wall [minute]. */
internal sealed interface Point {
    val day: Int
}

internal data class GridPoint(override val day: Int, val minute: Double) : Point

internal data class HeaderPoint(override val day: Int) : Point

internal enum class CardPart { BODY, TOP, BOTTOM }

internal enum class BarPart { BODY, START, END }

/** What a gesture started on. [id] of a card or bar is its item key. */
internal sealed interface Press {
    data class Slot(val at: GridPoint) : Press

    data class HeaderCell(val at: HeaderPoint) : Press

    data class Card(val id: String, val part: CardPart, val at: GridPoint) : Press

    data class Bar(val id: String, val part: BarPart, val at: HeaderPoint) : Press

    /** A task row of the Tasks panel dragged over the calendar (a drop zone, M3b §6); [id] is the task's id. */
    data class Sidebar(val id: String) : Press
}

internal sealed interface Proposal {
    /** A create: the draft ghost. */
    data class Draft(val schedule: Schedule) : Proposal

    /** A move or resize of item [id] to [schedule]. */
    data class Change(val id: String, val schedule: Schedule) : Proposal

    /** Nothing would change, or it is not allowed. */
    data object None : Proposal
}

internal class GestureCtx(
    val snap: Snap,
    /** The device zone: the wall clock the grid shows and the `tz` a timed proposal is written with. */
    val zone: ZoneId,
    val defaultDurationMin: Int,
    /** The press ended without a drag. */
    val click: Boolean,
    /**
     * The time axis the grid shows ("Hide the night", spec 2026-11-30 §5). While it is collapsed no proposed slot lies
     * wholly inside a hidden piece ([keepOutOfNight]); the identity: every proposal as before.
     */
    val axis: TimeAxis = IDENTITY,
    /**
     * The pointer's last minute outside the collapsed strips: the side of a piece it came from ([keepOutOfNight]'s
     * `from`, the nearer side to it). Null: the side nearer the slot (a resize's or draw's moving edge).
     */
    val nightFrom: Double? = null
)

/** The side of a collapsed piece a gesture came from. */
internal enum class NightSide { ABOVE, BELOW }

/** The edge of a slot that stays (a resize, a draw); null for a move or a drop. */
internal enum class Fixed { START, END }

/** What a slot too long to leave a night keeps out of it, beside the strip ([keepOutOfNight]): one grid step. */
private const val MIN_SHOWN = GRID_MIN

/**
 * A slot kept out of a collapsed night (spec 2026-11-30 §5: no guessed minutes, no vanishing drops), applied after
 * the gesture's own proposal. Without [fixed] (a move, a drop): a slot wholly inside a piece is pushed to the side it
 * came [from] — below: its start to the piece's end; above: its end to the piece's start — keeping its length (the
 * other side when the day has no room there; a slot too long for either, next to the piece with `MIN_SHOWN` of it out
 * of the night, on the side it came from when the day has room there); one that only crosses an edge, or spans the
 * piece, is kept. With [fixed] (a resize, a draw: that edge stays): the moving edge, strictly inside a piece, stops at
 * the strip's edge it came from. Null when no slot fits (the result would still be wholly hidden): nothing is
 * proposed. The identity and an open night change nothing. `[start, end]` minutes of the day.
 */
internal fun keepOutOfNight(axis: TimeAxis, startMin: Int, endMin: Int, from: NightSide, fixed: Fixed?): IntArray? {
    if (isIdentity(axis)) return intArrayOf(startMin, endMin)
    fun visible(s: Int, e: Int) = s >= 0 && e <= END_OF_DAY && e > s && hiddenWhole(axis, s, e) == null
    if (fixed == null) {
        val i = hiddenWhole(axis, startMin, endMin) ?: return intArrayOf(startMin, endMin)
        val p = axis.pieces[i]
        val length = endMin - startMin
        val below = intArrayOf(p.to, p.to + length)
        val above = intArrayOf(p.from - length, p.from)
        // Too long for the day on either side (a long card, a long night): across the edge, `MIN_SHOWN` of it out.
        val belowEdge = intArrayOf(p.to + MIN_SHOWN - length, p.to + MIN_SHOWN)
        val aboveEdge = intArrayOf(p.from - MIN_SHOWN, p.from - MIN_SHOWN + length)
        val order = if (from == NightSide.BELOW) {
            listOf(below, above, belowEdge, aboveEdge)
        } else {
            listOf(above, below, aboveEdge, belowEdge)
        }
        return order.firstOrNull { visible(it[0], it[1]) }
    }
    val moving = if (fixed == Fixed.START) endMin else startMin
    val p = pieceOf(axis, moving)?.let { axis.pieces[it] }
    var next = intArrayOf(startMin, endMin)
    if (p != null && moving > p.from) {
        val edge = if (from == NightSide.ABOVE) p.from else p.to
        next = if (fixed == Fixed.START) intArrayOf(startMin, edge) else intArrayOf(edge, endMin)
    }
    return if (visible(next[0], next[1])) next else null
}

/** [keep]'s "the slot as it is" (an identity or open axis allocates nothing). */
private val AS_IS = IntArray(0)

/**
 * [keepOutOfNight] on the context's axis, its `from` the side of the piece concerned (the one the slot lies wholly in,
 * or the moving edge's) the pointer came from (`c.nightFrom`), else the slot's (the moving edge's) nearer side.
 * [AS_IS]: the slot as it is; null: no slot; else `[start, end]`.
 */
private fun keep(c: GestureCtx, startMin: Int, endMin: Int, fixed: Fixed? = null): IntArray? {
    val axis = c.axis
    if (isIdentity(axis)) return AS_IS
    val moving = when (fixed) {
        null -> null
        Fixed.START -> endMin
        Fixed.END -> startMin
    }
    val i = if (moving == null) hiddenWhole(axis, startMin, endMin) else pieceOf(axis, moving)
    if (i == null) return if (fixed == null) AS_IS else keepOutOfNight(axis, startMin, endMin, NightSide.ABOVE, fixed)
    val p = axis.pieces[i]
    val ref = c.nightFrom ?: moving?.toDouble() ?: ((startMin + endMin) / 2.0)
    val side = if (ref * 2 < p.from + p.to) NightSide.ABOVE else NightSide.BELOW
    return keepOutOfNight(axis, startMin, endMin, side, fixed)
}

/** The slot [keep] leaves: `[from, to]` as it was, or as kept. */
private fun IntArray.or(from: Int, to: Int): IntArray = if (this === AS_IS) intArrayOf(from, to) else this

/** The nearest multiple of the step in the given direction (JavaScript's `Math.round` for [Rounding.ROUND]). */
internal fun snapMinute(m: Double, step: Int, dir: Rounding): Int {
    val q = m / step
    val n = when (dir) {
        Rounding.FLOOR -> floor(q)
        Rounding.CEIL -> ceil(q)
        Rounding.ROUND -> floor(q + 0.5)
    }
    return n.toInt() * step
}

private fun GestureCtx.minDuration(): Int = snap.step

private fun at(day: Int, minute: Int, zone: ZoneId): Instant = atWallTime(day, minute, zone)

private fun allDayOn(from: Int, to: Int): Schedule = Schedule.AllDay(isoOfEpochDay(from), isoOfEpochDay(to))

private enum class Keep { START, END, NONE }

/**
 * A timed span inside local [day] from its two ends, [keep] naming the end that must not move. A wall time in a
 * spring-forward gap resolves forward and can swallow the span, so the minimum duration applies after the resolution:
 * the end moves (or the start, when the end is kept), then everything is held within the day.
 */
private fun fitSpan(startAt0: Instant, endAt0: Instant, day: Int, c: GestureCtx, keep: Keep): Schedule.Timed {
    var startAt = startAt0
    var endAt = endAt0
    val minutes = c.minDuration().toLong()
    val dayStart = at(day, 0, c.zone)
    val dayEnd = at(day, END_OF_DAY, c.zone)
    if (keep == Keep.END) {
        val latest = endAt.minusSeconds(minutes * 60)
        if (startAt.isAfter(latest)) startAt = if (latest.isBefore(dayStart)) dayStart else latest
    } else {
        val earliest = startAt.plusSeconds(minutes * 60)
        if (endAt.isBefore(earliest)) endAt = earliest
        if (endAt.isAfter(dayEnd)) {
            endAt = dayEnd
            val latest = dayEnd.minusSeconds(minutes * 60)
            if (keep == Keep.NONE &&
                startAt.isAfter(latest)
            ) {
                startAt = if (latest.isBefore(dayStart)) dayStart else latest
            }
        }
    }
    return Schedule.Timed(startAt, endAt, c.zone.id)
}

private fun timedOn(day: Int, from: Int, to: Int, c: GestureCtx): Schedule =
    fitSpan(at(day, from, c.zone), at(day, to, c.zone), day, c, Keep.NONE)

/** `[from, from + duration]` clamped to the day: shifted earlier when it would pass 24:00. */
internal fun slotAt(minute: Double, durationMin: Int, snap: Snap): IntArray {
    val duration = durationMin.coerceAtLeast(snap.step).coerceAtMost(END_OF_DAY)
    val from = snapMinute(minute, snap.step, Rounding.FLOOR).coerceIn(0, END_OF_DAY - duration)
    return intArrayOf(from, from + duration)
}

/** The same schedule apart from the zone it is written in: nothing for the gesture to write. */
internal fun unchanged(current: Schedule, next: Schedule): Boolean =
    if (current is Schedule.Timed && next is Schedule.Timed) {
        sameSchedule(current, next.copy(tz = current.tz))
    } else {
        sameSchedule(current, next)
    }

private fun draft(s: Schedule): Proposal = if (validSchedule(s)) Proposal.Draft(s) else Proposal.None

private fun change(id: String, current: Schedule, next: Schedule): Proposal =
    if (validSchedule(next) && !unchanged(current, next)) Proposal.Change(id, next) else Proposal.None

/** A timed schedule inside one local day: its day and wall minutes. */
internal class CardShape(val s: Schedule.Timed, val day: Int, val startMinute: Int, val endMinute: Int)

/** The day and wall minutes of a timed schedule that stays inside one local day, else null (that is a bar). */
internal fun cardOf(s: Schedule, zone: ZoneId): CardShape? {
    if (s !is Schedule.Timed) return null
    val w = wallOf(s, zone)
    val day = w.startDay.epochDayInt
    return if (w.endDay.epochDayInt == day) CardShape(s, day, w.startMinute, w.endMinute) else null
}

private fun createInGrid(press: Press.Slot, pointer: Point, c: GestureCtx): Proposal {
    val day = press.at.day
    if (c.click) {
        val (from, to) = slotAt(press.at.minute, c.defaultDurationMin, c.snap)
        val k = keep(c, from, to)?.or(from, to) ?: return Proposal.None
        return draft(timedOn(day, k[0], k[1], c))
    }
    val other = if (pointer is GridPoint) pointer.minute else press.at.minute
    val a = minOf(press.at.minute, other).coerceIn(0.0, END_OF_DAY.toDouble())
    val b = maxOf(press.at.minute, other).coerceIn(0.0, END_OF_DAY.toDouble())
    var from = snapMinute(a, c.snap.step, Rounding.FLOOR)
    var to = snapMinute(b, c.snap.step, Rounding.CEIL)
    if (to - from < c.minDuration()) {
        to = from + c.minDuration()
        if (to > END_OF_DAY) {
            to = END_OF_DAY
            from = to - c.minDuration()
        }
    }
    // The press is the fixed edge; the pointer's the moving one.
    val k = keep(c, from, to, if (other >= press.at.minute) Fixed.START else Fixed.END)?.or(from, to)
    if (k == null || k[1] - k[0] < c.minDuration()) return Proposal.None
    return draft(timedOn(day, k[0], k[1], c))
}

private fun createInHeader(press: Press.HeaderCell, pointer: Point): Proposal {
    val from = minOf(press.at.day, pointer.day)
    val to = maxOf(press.at.day, pointer.day)
    return draft(allDayOn(from, to))
}

/** Where a point puts a task that has no grab offset (a bar or a sidebar row): the header's day, or the slot under the pointer. */
private fun dropAt(id: String, current: Schedule, pointer: Point, c: GestureCtx): Proposal {
    if (pointer is HeaderPoint) return change(id, current, allDayOn(pointer.day, pointer.day))
    pointer as GridPoint
    val (from, to) = slotAt(pointer.minute, c.defaultDurationMin, c.snap)
    val k = keep(c, from, to)?.or(from, to) ?: return Proposal.None
    return change(id, current, timedOn(pointer.day, k[0], k[1], c))
}

/**
 * A card grabbed at minute [grab] moved to the grid point [pointer]: the same duration, held within the day (and out of
 * a collapsed night: null when it cannot be).
 */
private fun cardMoved(card: CardShape, grab: Double, pointer: GridPoint, c: GestureCtx): Schedule? {
    val duration = card.endMinute - card.startMinute
    val offset = grab - card.startMinute
    val from = snapMinute(pointer.minute - offset, c.snap.step, Rounding.ROUND).coerceIn(0, END_OF_DAY - duration)
    val k = keep(c, from, from + duration)?.or(from, from + duration) ?: return null
    return timedOn(pointer.day, k[0], k[1], c)
}

private fun moveCard(press: Press.Card, current: Schedule, pointer: Point, c: GestureCtx): Proposal {
    val card = cardOf(current, c.zone) ?: return Proposal.None
    if (pointer is HeaderPoint) return change(press.id, current, allDayOn(pointer.day, pointer.day))
    val next = cardMoved(card, press.at.minute, pointer as GridPoint, c) ?: return Proposal.None
    return change(press.id, current, next)
}

private fun resizeCard(press: Press.Card, current: Schedule, pointer: Point, c: GestureCtx): Proposal {
    val card = cardOf(current, c.zone) ?: return Proposal.None
    if (pointer !is GridPoint) return Proposal.None
    val min = c.minDuration()
    val edge = snapMinute(pointer.minute, c.snap.step, Rounding.ROUND)
    // The edge that stays keeps its instant; only the moved one is made from a wall time.
    if (press.part == CardPart.TOP) {
        // A card already shorter than the minimum can still lose its top down to 00:00.
        val start = edge.coerceIn(0, maxOf(0, card.endMinute - min))
        val k = keep(c, start, card.endMinute, Fixed.END)?.or(start, card.endMinute) ?: return Proposal.None
        val startAt = at(card.day, k[0], c.zone)
        return change(press.id, current, fitSpan(startAt, card.s.endAt, card.day, c, Keep.END))
    }
    val end = edge.coerceIn(card.startMinute + min, END_OF_DAY)
    val k = keep(c, card.startMinute, end, Fixed.START)?.or(card.startMinute, end) ?: return Proposal.None
    val endAt = at(card.day, k[1], c.zone)
    return change(press.id, current, fitSpan(card.s.startAt, endAt, card.day, c, Keep.START))
}

/** A timed schedule from the days and wall minutes of its two ends (an end minute of 1440 is the next midnight). */
private fun timedWall(startDay: Int, startMinute: Int, endDay: Int, endMinute: Int, zone: ZoneId): Schedule.Timed =
    Schedule.Timed(at(startDay, startMinute, zone), at(endDay, endMinute, zone), zone.id)

/** The epoch days of an all-day schedule's two ends; null when a stored date is not a real one. */
private fun allDayRange(s: Schedule.AllDay): IntArray? {
    val start = epochDayOfIso(s.start) ?: return null
    val end = epochDayOfIso(s.end) ?: return null
    return intArrayOf(start, end)
}

/** A bar's schedule shifted by [shift] days (all-day by its dates, timed by its wall clock); null for a bad date. */
private fun barMoved(current: Schedule, shift: Int, c: GestureCtx): Schedule? = when (current) {
    Schedule.None -> null

    is Schedule.AllDay -> allDayRange(current)?.let { allDayOn(it[0] + shift, it[1] + shift) }

    is Schedule.Timed -> {
        val w = wallOf(current, c.zone)
        timedWall(w.startDay.epochDayInt + shift, w.startMinute, w.endDay.epochDayInt + shift, w.endMinute, c.zone)
    }
}

private fun moveBar(press: Press.Bar, current: Schedule, pointer: Point, c: GestureCtx): Proposal {
    if (current == Schedule.None) return Proposal.None
    if (pointer is GridPoint) return dropAt(press.id, current, pointer, c)
    val next = barMoved(current, pointer.day - press.at.day, c) ?: return Proposal.None
    return change(press.id, current, next)
}

private fun resizeBar(press: Press.Bar, current: Schedule, pointer: Point, c: GestureCtx): Proposal {
    when (current) {
        Schedule.None -> return Proposal.None

        is Schedule.AllDay -> {
            val days = allDayRange(current) ?: return Proposal.None
            val start = days[0]
            val end = days[1]
            val next = if (press.part == BarPart.START) {
                allDayOn(minOf(pointer.day, end), end)
            } else {
                allDayOn(start, maxOf(pointer.day, start))
            }
            return change(press.id, current, next)
        }

        is Schedule.Timed -> {
            val w = wallOf(current, c.zone)
            val startDay = w.startDay.epochDayInt
            val endDay = w.endDay.epochDayInt
            // A timed bar keeps crossing midnight: its end day stays at least a day after its start day.
            val next = if (press.part == BarPart.START) {
                timedWall(minOf(pointer.day, endDay - 1), w.startMinute, endDay, w.endMinute, c.zone)
            } else {
                timedWall(startDay, w.startMinute, maxOf(pointer.day, startDay + 1), w.endMinute, c.zone)
            }
            return change(press.id, current, next)
        }
    }
}

/**
 * The press as its drag's first movement ([dx], [dy] from the press) makes it: a card's top or bottom handle dragged
 * sideways, or a bar's start or end handle dragged up or down, is a move (that resize could change nothing). A tie
 * stays a resize.
 */
internal fun directed(press: Press, dx: Float, dy: Float): Press = when {
    press is Press.Card && press.part != CardPart.BODY && kotlin.math.abs(dx) > kotlin.math.abs(dy) ->
        press.copy(part = CardPart.BODY)

    press is Press.Bar && press.part != BarPart.BODY && kotlin.math.abs(dy) > kotlin.math.abs(dx) ->
        press.copy(part = BarPart.BODY)

    else -> press
}

/**
 * What the press would do with the pointer where it is: a create (`Draft`), a move or resize of an item (`Change`),
 * or `None` (the same schedule, an invalid one, an item that is gone: [current] null). [current] is the item's
 * schedule (an occurrence's own for a repeating task's occurrence); a slot or a header cell ignores it.
 */
internal fun propose(press: Press, current: Schedule?, pointer: Point, c: GestureCtx): Proposal = when (press) {
    is Press.Slot -> createInGrid(press, pointer, c)

    is Press.HeaderCell -> createInHeader(press, pointer)

    is Press.Card -> when {
        current == null -> Proposal.None
        press.part == CardPart.BODY -> moveCard(press, current, pointer, c)
        else -> resizeCard(press, current, pointer, c)
    }

    is Press.Bar -> when {
        current == null -> Proposal.None
        press.part == BarPart.BODY -> moveBar(press, current, pointer, c)
        else -> resizeBar(press, current, pointer, c)
    }

    // A task already scheduled is rescheduled the same way (M3b §5); [current] is `Schedule.None` for one without a date.
    is Press.Sidebar -> if (current == null) Proposal.None else dropAt(press.id, current, pointer, c)
}

/**
 * The draft a long press on an empty slot grows into (spec §8.2, an Android rule: the web makes the draft on the hold
 * and leaves the range to its handles): the default duration at the slot under the press, extended by the same drag
 * to the pointer, either way, never shorter than the default; held within the press day.
 */
internal fun draftRange(pressMinute: Double, pointerMinute: Double, defaultDurationMin: Int, snap: Snap): IntArray {
    val slot = slotAt(pressMinute, defaultDurationMin, snap)
    val p = pointerMinute.coerceIn(0.0, END_OF_DAY.toDouble())
    val from = minOf(slot[0], snapMinute(p, snap.step, Rounding.FLOOR))
    val to = maxOf(slot[1], snapMinute(p, snap.step, Rounding.CEIL)).coerceAtMost(END_OF_DAY)
    return intArrayOf(from, to)
}

/**
 * [draftRange] as a timed draft on [day] (fitted to the day as every grid proposal), kept out of a collapsed night with
 * [fixed] the edge the hold made (the press's side: [Fixed.START] while the pointer is below the press).
 */
internal fun draftOn(day: Int, range: IntArray, c: GestureCtx, fixed: Fixed = Fixed.START): Proposal {
    val k = keep(c, range[0], range[1], fixed)?.or(range[0], range[1]) ?: return Proposal.None
    if (k[1] - k[0] < c.minDuration()) return Proposal.None
    return draft(timedOn(day, k[0], k[1], c))
}

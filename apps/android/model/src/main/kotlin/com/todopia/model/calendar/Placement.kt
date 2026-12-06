// Port of web/src/lib/model/calendar.ts (boundsOf, placeTimed, startMsOf, endMsOf)
package com.todopia.model.calendar

import com.todopia.core.atWallTime
import com.todopia.core.wallClock
import java.time.Instant
import java.time.ZoneId

// Timed placement works in epoch milliseconds and the minutes of the shown zone's wall clock. A day is 24 h unless a
// DST change falls in it (`flat`): then the wall clock is not the elapsed time since local midnight and java.time
// answers.

internal const val MS_PER_MINUTE = 60_000L

/** The card's minimum height in minutes: layout packs a shorter task as this long (and the card is drawn so). */
const val MIN_PACK_MIN = 15

/** One local day of a zone: its first and its end millisecond, and whether it is 24 h long (no DST change). */
internal class DayBounds(val start: Long, val end: Long, val flat: Boolean)

/** [DayBounds] of the days of one zone, made once per day of a window. */
internal class BoundsCache(private val zone: ZoneId) {
    private val days = HashMap<Int, DayBounds>()

    fun of(day: Int): DayBounds = days.getOrPut(day) {
        val start = atWallTime(day, 0, zone).toEpochMilli()
        val end = atWallTime(day + 1, 0, zone).toEpochMilli()
        DayBounds(start, end, end - start == 24 * 60 * MS_PER_MINUTE)
    }
}

/** Where a timed `[start, end)` sits on a day. */
internal sealed interface Placed {
    /** A card inside the day, in wall minutes. */
    data class Card(val startMin: Int, val endMin: Int) : Placed

    /** A bar: the task crosses a local midnight (the wall days of its first and last millisecond). */
    data class Bar(val from: Int, val to: Int, val startMin: Int) : Placed
}

/** Whole milliseconds, rounded down; the instants of a task are minute-aligned in practice. */
internal fun startMsOf(i: Instant): Long = i.epochSecond * 1000 + i.nano / 1_000_000

/** Whole milliseconds, rounded up, so an end 1 µs past midnight is not an end at midnight; never before [startMs]. */
internal fun endMsOf(i: Instant?, startMs: Long): Long {
    if (i == null) return startMs
    val ms = i.epochSecond * 1000 + (i.nano + 999_999) / 1_000_000
    return maxOf(startMs, ms)
}

private fun wall(ms: Long, zone: ZoneId) = wallClock(Instant.ofEpochMilli(ms), zone)

/**
 * Where a timed `[start, end)` (ms) sits on the day [b] of [zone]: a card inside the day (wall minutes), a bar when
 * it crosses a local midnight, or null when it does not meet the day (a zero-length one counts as one millisecond
 * long).
 */
internal fun placeTimed(start: Long, end: Long, b: DayBounds, zone: ZoneId): Placed? {
    if (start >= b.end || maxOf(end, start + 1) <= b.start) return null
    if (start >= b.start && end <= b.end) {
        val startMin = if (b.flat) {
            Math.floorDiv(start - b.start, MS_PER_MINUTE).toInt()
        } else {
            wall(start, zone).minute
        }
        val endMin = if (end <= start) {
            startMin
        } else {
            val raw = if (b.flat) {
                -Math.floorDiv(-(end - b.start), MS_PER_MINUTE).toInt()
            } else {
                wall(end - 1, zone).minute + 1
            }
            maxOf(startMin, raw)
        }
        return Placed.Card(startMin, endMin)
    }
    val first = wall(start, zone)
    val last = if (end > start) wall(end - 1, zone) else first
    return Placed.Bar(first.day, maxOf(first.day, last.day), first.minute)
}

/**
 * Places `[startMs, endMs)` on the days [from]..[to] of [zone] it meets, handing each placement to [out]: one card
 * on the one day it sits in, or one bar (the same on every day it covers) on the first day of the window it meets.
 */
internal fun placeAcross(
    startMs: Long,
    endMs: Long,
    from: Int,
    to: Int,
    zone: ZoneId,
    bounds: BoundsCache,
    out: (day: Int, placed: Placed) -> Unit
) {
    val firstDay = wall(startMs, zone).day
    val lastDay = wall(maxOf(endMs, startMs + 1) - 1, zone).day
    var d = maxOf(firstDay, from)
    val last = minOf(lastDay, to)
    while (d <= last) {
        val p = placeTimed(startMs, endMs, bounds.of(d), zone)
        if (p != null) {
            out(d, p)
            if (p is Placed.Bar) return
        }
        d++
    }
}

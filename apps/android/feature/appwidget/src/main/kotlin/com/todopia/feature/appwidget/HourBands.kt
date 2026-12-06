// No web twin: the Calendar widget's time grid as a list of hour bands (spec 2026-11-25 §4.2, §4.3). A collection can only
// scroll an item into view at its nearest edge, so the widget never scrolls: the list starts at the hour it should show, and
// a card never straddles two items, so it is never cut — except at the list's start, where a card that began earlier is
// cut (the calendar's own viewport cuts it the same way).
package com.todopia.feature.appwidget

import com.todopia.model.calendar.MIN_PACK_MIN

/** The minutes of a day. */
internal const val DAY_MIN = 1440

/** The hours of a day. */
internal const val DAY_HOURS = 24

/** A card's span on its day for the grid: [startMin] to its packed end (at least [MIN_PACK_MIN], at most midnight). */
internal data class TimeSpan(val startMin: Int, val endMin: Int) {
    val packedEnd: Int get() = minOf(DAY_MIN, maxOf(endMin, startMin + MIN_PACK_MIN))
}

/**
 * The bands of a day's hours: whole hours, cut at every hour boundary that no card in [spans] (of every shown day) crosses.
 * A card that starts exactly at a boundary or ends there does not cross it.
 */
internal fun hourBands(spans: Collection<TimeSpan>): List<IntRange> {
    val crossed = BooleanArray(DAY_HOURS + 1)
    for (s in spans) {
        val start = s.startMin.coerceIn(0, DAY_MIN)
        val end = s.packedEnd
        // Every boundary strictly inside (start, end) is crossed.
        var h = start / MINUTES_PER_HOUR + 1
        while (h * MINUTES_PER_HOUR < end && h < DAY_HOURS) {
            crossed[h] = true
            h++
        }
    }
    val bands = ArrayList<IntRange>()
    var from = 0
    for (h in 1..DAY_HOURS) {
        if (h == DAY_HOURS || !crossed[h]) {
            bands += from until h
            from = h
        }
    }
    return bands
}

/**
 * The hour the list starts at: 0 with the earlier hours shown; the hour before now when today is shown ([nowMin] not
 * null); otherwise the first card's hour, but no later than [DEFAULT_START_HOUR]. Never moved to the start of a band: on a
 * busy day one band can run from the morning to the evening, and the list would open hours before now.
 */
internal fun startHour(spans: Collection<TimeSpan>, nowMin: Int?, earlier: Boolean): Int = when {
    earlier -> 0
    nowMin != null -> (nowMin / MINUTES_PER_HOUR - 1).coerceAtLeast(0)
    else -> minOf(DEFAULT_START_HOUR, spans.minOfOrNull { it.startMin / MINUTES_PER_HOUR } ?: DEFAULT_START_HOUR)
}

internal const val MINUTES_PER_HOUR = 60

/** Where a day that is not today starts when its first card is later. */
internal const val DEFAULT_START_HOUR = 8

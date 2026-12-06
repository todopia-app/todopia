// Port of web/src/lib/model/ribbon.ts
package com.todopia.model.view

import com.todopia.core.localeWeekStart
import com.todopia.core.weekdayOfEpochDay
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor

// Ribbon geometry (spec M3a §5.4, §6.2), pure. The calendar's days sit on a finite horizontal canvas of 2R + 1
// columns centred on an origin day; days are epoch days. x is canvas px from the canvas' left edge, which is also
// the scroller's offset of a day at the left edge of the days area (the sticky gutter is outside the canvas). When
// the scroll comes to rest far from the origin, the origin moves (re-anchoring), so the canvas never runs out.

/** Days on each side of the origin day. */
const val CANVAS_RADIUS = 366

/**
 * The ribbon's measures. [origin] is the canvas' middle day, [colW] one day column's width in px, [viewportW] the
 * days area's width (the scroller's width without the gutter) and [days] the days that fill the viewport (the view:
 * 1, 7 or N).
 */
data class Geometry(val origin: Int, val colW: Double, val viewportW: Double, val days: Int) {
    val firstDay: Int get() = origin - CANVAS_RADIUS
    val lastDay: Int get() = origin + CANVAS_RADIUS
    val canvasWidth: Double get() = (2 * CANVAS_RADIUS + 1) * colW
}

/** Inclusive epoch days. */
data class VisibleDays(val from: Int, val to: Int)

/** Canvas px of the day's left edge. */
fun Geometry.xOfDay(day: Int): Double = (day - firstDay) * colW

/** The day whose column contains canvas px [x]. */
fun Geometry.dayAtX(x: Double): Int = firstDay + floor(x / colW).toInt()

/** The days the viewport shows at [scrollLeft], partially visible ones included. */
fun Geometry.visibleRange(scrollLeft: Double): VisibleDays =
    VisibleDays(dayAtX(scrollLeft), firstDay + ceil((scrollLeft + viewportW) / colW).toInt() - 1)

/** The days to compose: the visible ones plus one viewport of days on each side, within the canvas. */
fun Geometry.renderWindow(scrollLeft: Double): VisibleDays {
    val v = visibleRange(scrollLeft)
    return VisibleDays(maxOf(firstDay, v.from - days), minOf(lastDay, v.to + days))
}

/** The nearest day edge to [scrollLeft] (ties round up, as JavaScript's `Math.round`). */
fun Geometry.snapLeft(scrollLeft: Double): Double = floor(scrollLeft / colW + 0.5) * colW

/**
 * Whole days to move the origin by at rest: 0 while the left visible day is within R/2 of the origin, else the
 * distance to it (the origin moves onto the left day and the scroll offset by -shift * colW, which keeps the left
 * day and its offset).
 */
fun Geometry.reanchorShift(scrollLeft: Double): Int {
    val k = dayAtX(scrollLeft) - origin
    return if (abs(k) > CANVAS_RADIUS / 2.0) k else 0
}

/** ISO weekday of an epoch day: 1 = Monday ... 7 = Sunday (epoch day 0 was a Thursday). */
fun isoWeekday(day: Int): Int = weekdayOfEpochDay(day)

/** The first day of the week containing [day], for a week starting on ISO weekday [weekStart] (1-7). */
fun weekStartDay(day: Int, weekStart: Int): Int = day - Math.floorMod(isoWeekday(day) - weekStart, 7)

/**
 * The week start in effect: the user's `week_start` setting (1-7), else the locale's (0 follows the locale, as does
 * any other value).
 */
fun effectiveWeekStart(setting: Int, locale: Locale): Int = if (setting in 1..7) setting else localeWeekStart(locale)

/** The gutter's minimum width (room for "10 AM" or the "All day" toggle); it also takes the px left over by whole-pixel columns. */
const val GUTTER_PX = 84

/** One day column's width and the gutter's, both whole numbers of the unit of the measured width. */
data class Columns(val colW: Int, val gutterW: Int)

/**
 * Sizes the columns to the scroller's [width] (web `Ribbon.svelte` `measure`): whole-unit columns, the gutter the rest.
 * A width narrower than the days (a pane being laid out at 0 during a rotation) gives 1-unit columns and no gutter, never
 * a negative one (the hour labels' layout threw on it: the device smoke suite, 2026-11-23).
 */
fun measureColumns(width: Int, days: Int, gutterMin: Int = GUTTER_PX): Columns {
    val colW = maxOf(1, Math.floorDiv(width - gutterMin, days))
    return Columns(colW, maxOf(0, width - colW * days))
}

/** One header lane's pitch (a bar is 24 tall with a 2 inset). */
const val LANE_PX = 28

/** The header's vertical padding around its lanes. */
const val HEADER_PAD = 4

/** The header is `lanes * LANE_PX + HEADER_PAD` tall (`calendar-state.svelte.ts`). */
fun headerHeight(lanes: Int): Int = lanes * LANE_PX + HEADER_PAD

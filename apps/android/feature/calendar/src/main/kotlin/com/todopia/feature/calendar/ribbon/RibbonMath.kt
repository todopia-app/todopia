// The ribbon's touch arithmetic, pure: where a fling comes to rest (a page of the days shown: a day in Day, the N days
// in N days, a week from its start in Week; spec §8.2's snap to a span), the time axis zoomed around a focal
// point (web zoom.svelte.ts: the focal minute stays under the fingers), the vertical scroll's limits and the days a
// scroll offset shows. Every function returns a primitive: they run per frame.
package com.todopia.feature.calendar.ribbon

import com.todopia.model.view.Geometry
import com.todopia.model.view.TimeAxis
import com.todopia.model.view.dayAtX
import com.todopia.model.view.isIdentity
import com.todopia.model.view.minuteOf
import com.todopia.model.view.xOfDay
import com.todopia.model.view.yAt
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor

/** A release slower than this (px/s) settles on the nearest edge instead of turning a page. */
internal const val PAGE_FLING_VELOCITY = 400f

/**
 * Where a horizontal scroll at [current] (canvas px) comes to rest after a release with [velocity] (px/s, positive
 * scrolls forward), on the page edges `anchorDay + k * pageDays`: a flick turns to the next page edge in its direction,
 * however fast; a slow release rests on the nearest page edge, or, with [slowToDay], on the nearest day edge. Day turns
 * a day, Week a week (anchored on its start), N days the days shown (anchored on the day the ribbon last rested on,
 * [slowToDay]: a drag still moves it by single days). Spec §8.2's fling that snaps to a span; owner 2026-11-24: a flick
 * in Day jumped one or two days past the next, one in 3 days ran on uncontrolled.
 */
internal fun Geometry.restingScroll(
    current: Double,
    velocity: Float,
    anchorDay: Int,
    pageDays: Int,
    slowToDay: Boolean = false
): Double {
    val anchor = xOfDay(anchorDay)
    val step = pageDays * colW
    val page = (current - anchor) / step
    val k = when {
        velocity > PAGE_FLING_VELOCITY -> floor(page + EPSILON) + 1
        velocity < -PAGE_FLING_VELOCITY -> ceil(page - EPSILON) - 1
        slowToDay -> return anchor + floor((current - anchor) / colW + 0.5) * colW
        else -> floor(page + 0.5)
    }
    return anchor + k * step
}

private const val EPSILON = 1e-6

/** Less than this past a day edge (px) is still that edge: an animation's float steps stop a fraction short. */
private const val EDGE_PX = 0.5

/** The left visible day at [scrollLeft]. */
internal fun Geometry.leftDay(scrollLeft: Double): Int = dayAtX(scrollLeft + EDGE_PX)

/** The last day the viewport shows at [scrollLeft], partially visible ones included (`visibleRange().to`). */
internal fun Geometry.rightDay(scrollLeft: Double): Int =
    firstDay + ceil((scrollLeft + viewportW - EDGE_PX) / colW).toInt() - 1

/** The scroll offset that shows [day] at the left edge, held within the canvas. */
internal fun Geometry.scrollOf(day: Int): Double = clampScrollLeft(xOfDay(day))

/** [x] held within the canvas. */
internal fun Geometry.clampScrollLeft(x: Double): Double = x.coerceIn(0.0, maxOf(0.0, canvasWidth - viewportW))

/**
 * The vertical scroll that keeps the minute under [focalY] (px from the grid's visible top) still when the scale goes
 * from [oldPxPerMin] to [newPxPerMin] (px per minute).
 */
internal fun zoomedScroll(scrollY: Float, focalY: Float, oldPxPerMin: Float, newPxPerMin: Float): Float =
    (scrollY + focalY) / oldPxPerMin * newPxPerMin - focalY

/**
 * [zoomedScroll] on a time axis with collapsed strips [stripPx] tall (hide the night, ADR 0056 §3): the minute under
 * [focalY] stays (on a strip, its share of the strip: strips do not scale). The identity is today's formula.
 */
internal fun zoomedScroll(
    axis: TimeAxis,
    scrollY: Float,
    focalY: Float,
    oldPxPerMin: Float,
    newPxPerMin: Float,
    stripPx: Float
): Float {
    if (isIdentity(axis)) return zoomedScroll(scrollY, focalY, oldPxPerMin, newPxPerMin)
    val m = minuteOf(axis, (scrollY + focalY).toDouble(), oldPxPerMin.toDouble(), stripPx.toDouble())
    return (yAt(axis, m, newPxPerMin.toDouble(), stripPx.toDouble()) - focalY).toFloat()
}

/** [y] held within a content of [contentH] px in a viewport of [viewportH] px. */
internal fun clampScrollY(y: Float, contentH: Float, viewportH: Float): Float = y.coerceIn(
    0f,
    maxOf(
        0f,
        contentH - viewportH
    )
)

/** The scroll that puts wall [minute] at a third of the viewport's height (the web's first show of now). */
internal fun scrollForNow(minute: Int, pxPerMin: Float, viewportH: Float): Float = minute * pxPerMin - viewportH / 3f

/** [scrollForNow] on a time axis (now inside a collapsed piece puts its share of the strip at a third). */
internal fun scrollForNow(axis: TimeAxis, minute: Int, pxPerMin: Float, viewportH: Float, stripPx: Float): Float =
    if (isIdentity(axis)) {
        scrollForNow(minute, pxPerMin, viewportH)
    } else {
        (yAt(axis, minute.toDouble(), pxPerMin.toDouble(), stripPx.toDouble()) - viewportH / 3f).toFloat()
    }

/**
 * The minutes worth composing for a viewport at [scrollY] of [viewportH] px: the visible minutes and one viewport
 * above and below, widened to whole [bucketMin] buckets so the set changes only when a bucket is crossed. Packed as
 * `from shl 16 or to` (both 0..1440+bucket).
 */
internal fun composedMinutes(scrollY: Float, viewportH: Float, pxPerMin: Float, bucketMin: Int = BUCKET_MIN): Int {
    val top = (scrollY - viewportH) / pxPerMin
    val bottom = (scrollY + 2 * viewportH) / pxPerMin
    val from = (floor(top / bucketMin).toInt() * bucketMin).coerceIn(0, MAX_MIN)
    val to = (ceil(bottom / bucketMin).toInt() * bucketMin).coerceIn(0, MAX_MIN)
    return (from shl 16) or to
}

/** [composedMinutes] on a time axis: the minutes at the composed band's two ends read through it. */
internal fun composedMinutes(
    axis: TimeAxis,
    scrollY: Float,
    viewportH: Float,
    pxPerMin: Float,
    stripPx: Float,
    bucketMin: Int = BUCKET_MIN
): Int {
    if (isIdentity(axis)) return composedMinutes(scrollY, viewportH, pxPerMin, bucketMin)
    val px = pxPerMin.toDouble()
    val strip = stripPx.toDouble()
    val top = minuteOf(axis, (scrollY - viewportH).toDouble(), px, strip)
    val bottom = minuteOf(axis, (scrollY + 2 * viewportH).toDouble(), px, strip)
    val from = (floor(top / bucketMin).toInt() * bucketMin).coerceIn(0, MAX_MIN)
    val to = (ceil(bottom / bucketMin).toInt() * bucketMin).coerceIn(0, MAX_MIN)
    return (from shl 16) or to
}

internal fun packedFrom(packed: Int): Int = packed ushr 16

internal fun packedTo(packed: Int): Int = packed and 0xFFFF

private const val BUCKET_MIN = 120
private const val MAX_MIN = 1440 + BUCKET_MIN

/** Whether `[start, end)` minutes meet the packed range of [composedMinutes]. */
internal fun meets(packed: Int, start: Int, end: Int): Boolean = end >= packedFrom(packed) && start <= packedTo(packed)

/** The absolute distance in px between two offsets (for "did the pointer move"). */
internal fun distance(dx: Float, dy: Float): Float = abs(dx) + abs(dy)

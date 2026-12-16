// Where cards and bars sit and what a touch is on (web Card.svelte's `.card` placement, `.check`, `.handle`;
// HeaderLanes.svelte's bar placement), pure and in px: the gesture layer asks it instead of letting each card take its
// own touches (the web's one delegated pointerdown, M3b §5.2). Every function returns a primitive or an existing
// object: they run on every touch event.
package com.todopia.feature.calendar.gesture

import com.todopia.feature.calendar.data.BarModel
import com.todopia.feature.calendar.data.CardModel
import com.todopia.model.calendar.MIN_PACK_MIN
import com.todopia.model.view.TimeAxis
import com.todopia.model.view.hiddenWhole
import com.todopia.model.view.yAt

/** The calendar's fixed sizes in px for one density (web px are dp here). */
internal class Metrics(density: Float) {
    /** A card's inset from the column's left and right edge (the right one leaves an empty slot to press). */
    val insetL = 2f * density
    val insetR = 6f * density

    /** The checkbox's corner of a card: the 16 dp box at 4 / 5 dp, a touch on it is the checkbox's. */
    val checkZone = 26f * density

    /** A card this short hides its checkbox. */
    val checkMinHeight = 18f * density

    /** A lifted card shows its top handle from this height. */
    val topHandleMinHeight = 24f * density

    /** A handle's touch target (44 dp, centred on the edge). */
    val handle = 44f * density

    /** One header lane's pitch, a bar's inset in it and its height. */
    val lane = 28f * density
    val barInset = 2f * density
    val barHeight = 24f * density

    /** A bar's horizontal inset in its columns. */
    val barSide = 2f * density

    /** One px, the gap below a card. */
    val gap = 1f

    /** A collapsed night's strip (hide the night: 24 dp at every zoom, the model's `STRIP_PX`). */
    val strip = 24f * density
}

/** The y of wall minute [m] on [axis] at [pxPerMin] (every grid y goes through the axis, ADR 0056). */
internal fun Metrics.yOn(axis: TimeAxis, m: Int, pxPerMin: Float): Float =
    yAt(axis, m.toDouble(), pxPerMin.toDouble(), strip.toDouble()).toFloat()

/** A card's left edge in its column of [colW] px. */
internal fun Metrics.cardLeft(c: CardModel, colW: Float): Float {
    val avail = colW - insetL - insetR
    return c.column.toFloat() / c.columns * avail + insetL
}

/** A card's width in its column (it runs to the right inset: the cascade). */
internal fun Metrics.cardWidth(c: CardModel, colW: Float): Float {
    val avail = colW - insetL - insetR
    return avail * (c.columns - c.column) / c.columns
}

internal fun Metrics.cardTop(c: CardModel, axis: TimeAxis, pxPerMin: Float): Float = yOn(axis, c.startMin, pxPerMin)

/**
 * A card's height: its duration, at least [MIN_PACK_MIN] minutes, 1 px short of its slot; on a collapsed night a card
 * crossing a strip's edge is one continuous box, its strip part proportional (spec §3.2).
 */
internal fun Metrics.cardHeight(c: CardModel, axis: TimeAxis, pxPerMin: Float): Float =
    yOn(axis, maxOf(c.endMin, c.startMin + MIN_PACK_MIN), pxPerMin) - yOn(axis, c.startMin, pxPerMin) - gap

internal enum class CardSpot { BODY, CHECK }

/**
 * The topmost card of a day ([cards] in drawing order) under ([x], [y]) px from the column's left and the grid's
 * top, or -1; a card wholly inside a collapsed piece of [axis] is never hit.
 */
internal fun Metrics.cardAt(
    cards: List<CardModel>,
    colW: Float,
    axis: TimeAxis,
    pxPerMin: Float,
    x: Float,
    y: Float
): Int {
    for (i in cards.indices.reversed()) {
        val c = cards[i]
        // A card the collapsed night hides is not there to touch (hide the night: the strip is).
        if (hiddenWhole(axis, c.startMin, c.endMin) != null) continue
        val left = cardLeft(c, colW)
        val top = cardTop(c, axis, pxPerMin)
        if (x >= left && x < left + cardWidth(c, colW) && y >= top && y < top + cardHeight(c, axis, pxPerMin)) return i
    }
    return -1
}

/** Whether a touch at ([x], [y]) on [c] is on its checkbox (a card too short for one has none). */
internal fun Metrics.spotOf(c: CardModel, colW: Float, axis: TimeAxis, pxPerMin: Float, x: Float, y: Float): CardSpot {
    if (cardHeight(c, axis, pxPerMin) <= checkMinHeight) return CardSpot.BODY
    val dx = x - cardLeft(c, colW)
    val dy = y - cardTop(c, axis, pxPerMin)
    return if (dx < checkZone && dy < checkZone) CardSpot.CHECK else CardSpot.BODY
}

/**
 * The handle of the lifted card [c] under ([x], [y]) (column and grid px): `TOP`, `BOTTOM` or null. A handle is a 44 dp
 * target centred on the edge's middle; the top one from 24 dp of height.
 */
internal fun Metrics.handleAt(
    c: CardModel,
    colW: Float,
    axis: TimeAxis,
    pxPerMin: Float,
    x: Float,
    y: Float
): CardPart? {
    val cx = cardLeft(c, colW) + cardWidth(c, colW) / 2
    if (x < cx - handle / 2 || x >= cx + handle / 2) return null
    val top = cardTop(c, axis, pxPerMin)
    val height = cardHeight(c, axis, pxPerMin)
    val bottom = top + height
    // The bottom one wins where the two overlap on a short card: it is the one that always shows.
    if (y >= bottom - handle / 2 && y < bottom + handle / 2) return CardPart.BOTTOM
    if (height >= topHandleMinHeight && y >= top - handle / 2 && y < top + handle / 2) return CardPart.TOP
    return null
}

/** A bar's left edge in px from the window's first column. */
internal fun Metrics.barLeft(b: BarModel, colW: Float): Float = b.startCol * colW + barSide

internal fun Metrics.barWidth(b: BarModel, colW: Float): Float = b.span * colW - 2 * barSide

/** A bar's top in px from the lanes' top (unscrolled). */
internal fun Metrics.barTop(b: BarModel): Float = b.lane * lane + barInset

/** The bar of [bars] under ([x], [y]) px from the window's first column and the lanes' (scrolled) top, or -1. */
internal fun Metrics.barAt(bars: List<BarModel>, colW: Float, x: Float, y: Float): Int {
    for (i in bars.indices.reversed()) {
        val b = bars[i]
        val left = barLeft(b, colW)
        val top = barTop(b)
        if (x >= left && x < left + barWidth(b, colW) && y >= top && y < top + barHeight) return i
    }
    return -1
}

/** The handle of the lifted bar [b] under ([x], [y]): `START`, `END` or null (44 dp targets on its two ends). */
internal fun Metrics.barHandleAt(b: BarModel, colW: Float, x: Float, y: Float): BarPart? {
    val cy = barTop(b) + barHeight / 2
    if (y < cy - handle / 2 || y >= cy + handle / 2) return null
    val left = barLeft(b, colW)
    val right = left + barWidth(b, colW)
    if (!b.clippedEnd && x >= right - handle / 2 && x < right + handle / 2) return BarPart.END
    if (!b.clippedStart && x >= left - handle / 2 && x < left + handle / 2) return BarPart.START
    return null
}

/**
 * Whether a touch on bar [b] at [x] is on its checkbox (the 16 dp box at its start, a 26 dp zone). The content sits at
 * the bar's start and scrolls with it (owner 2026-12-16: nothing sticks to the days' edge).
 */
internal fun Metrics.onBarCheck(b: BarModel, colW: Float, x: Float): Boolean {
    val dx = x - barLeft(b, colW)
    return dx >= 0 && dx < checkZone
}

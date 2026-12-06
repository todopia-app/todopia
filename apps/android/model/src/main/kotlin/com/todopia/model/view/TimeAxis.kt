// Port of web/src/lib/model/time-axis.ts ("Hide the night", spec 2026-11-30 §3, ADR 0056): the calendar's vertical
// time axis with a hidden night. Pure. The day is 1440 wall-clock minutes; a collapsed night removes whole ranges
// ("pieces") from the scale and puts a fixed-height strip (STRIP_PX, independent of zoom) in place of each. Every y is
// `vis * px + strips * strip`, where `vis` is the visible minutes before a minute and `strips` the strips before it
// (fractional inside one). The hot functions (yAt, minuteOf, stripAt, pieceOf, hiddenWhole, nextVisible) loop over at
// most two pieces and allocate nothing; `place` and `minuteAt` return a small value (the corpus's shapes).
//
// Android's one addition: `yAt`, `dayHeight`, `minuteAt` (and the allocation-free forms) take the strip's size, by
// default the web's STRIP_PX = 24 (the corpus's): the calendar works in px and passes 24 dp at its density.
package com.todopia.model.view

/** A collapsed strip's height in the web's px (the Android calendar's dp): the same at every zoom. */
const val STRIP_PX = 24.0

private const val DAY = 1440

/** The range rule (`validNight`): both ends whole quarters of an hour, the night 1 to 18 hours long. */
const val NIGHT_STEP = 15
const val NIGHT_MIN = 60
const val NIGHT_MAX = 1080

/**
 * How long a calendar gesture's pointer rests on a collapsed strip before the night opens under it (spec §5, hold to
 * open; the only way a gesture opens it, owner 2026-11-30): long enough that passing over a strip never opens it.
 */
const val NIGHT_HOLD_MS = 600L

/** The server's default night (`planner/settings.Defaults`): 23:00-07:00, also what an invalid stored range shows. */
const val DEFAULT_NIGHT_START = 1380
const val DEFAULT_NIGHT_END = 420

/** The synced "Hide night hours" preference: the switch and the range in minutes of the day (wrapping allowed). */
data class Night(val hidden: Boolean, val start: Int, val end: Int) {
    companion object {
        val DEFAULT = Night(false, DEFAULT_NIGHT_START, DEFAULT_NIGHT_END)
    }
}

/** A hidden minute range `[from, to)` of a day. */
data class Piece(val from: Int, val to: Int)

/** The axis: the night's pieces and whether they are collapsed (an open night lays the day out linearly). */
data class TimeAxis(val pieces: List<Piece>, val collapsed: Boolean)

/** No pieces: today's linear day. */
val IDENTITY = TimeAxis(emptyList(), false)

/** Visible minutes and strips before a minute ([place]). */
data class AxisPlace(val vis: Double, val strips: Double)

/** The minute at a y ([minuteAt]); [piece] is the collapsed strip's index when the y falls on one. */
data class AxisPoint(val minute: Double, val piece: Int?)

/** A night is 1-18 hours, both ends whole quarters of an hour; it may wrap midnight. */
fun validNight(start: Int, end: Int): Boolean {
    if (start < 0 || start >= DAY || end < 0 || end >= DAY) return false
    if (start % NIGHT_STEP != 0 || end % NIGHT_STEP != 0) return false
    val len = (end - start + DAY) % DAY
    return len in NIGHT_MIN..NIGHT_MAX
}

/** The hidden minute ranges of a day, sorted; a wrapped night is two, never a zero-length one. */
fun nightPieces(start: Int, end: Int): List<Piece> = when {
    start < end -> listOf(Piece(start, end))
    end == 0 -> listOf(Piece(start, DAY))
    else -> listOf(Piece(0, end), Piece(start, DAY))
}

/** The axis of [night]: the identity while it is off or its range is invalid, else its pieces, collapsed unless [open]. */
fun axisOf(night: Night, open: Boolean): TimeAxis {
    if (!night.hidden || !validNight(night.start, night.end)) return IDENTITY
    return TimeAxis(nightPieces(night.start, night.end), !open)
}

/** The same pieces and collapsed state (so a caller can keep the object it has). */
fun sameAxis(a: TimeAxis, b: TimeAxis): Boolean {
    if (a === b) return true
    if (a.collapsed != b.collapsed || a.pieces.size != b.pieces.size) return false
    for (i in a.pieces.indices) if (a.pieces[i] != b.pieces[i]) return false
    return true
}

/** Linear: no pieces, or an open night. */
fun isIdentity(a: TimeAxis): Boolean = a.pieces.isEmpty() || !a.collapsed

fun visibleMin(a: TimeAxis): Int {
    if (isIdentity(a)) return DAY
    var hidden = 0
    for (p in a.pieces) hidden += p.to - p.from
    return DAY - hidden
}

fun stripCount(a: TimeAxis): Int = if (isIdentity(a)) 0 else a.pieces.size

/** Visible minutes and strips before minute [m]; a strip counts fractionally while [m] is inside it. */
fun place(a: TimeAxis, m: Double): AxisPlace {
    if (isIdentity(a)) return AxisPlace(m, 0.0)
    var hidden = 0.0
    var strips = 0.0
    for (p in a.pieces) {
        if (m >= p.to) {
            hidden += p.to - p.from
            strips += 1
        } else if (m > p.from) {
            hidden += m - p.from
            strips += (m - p.from) / (p.to - p.from)
        }
    }
    return AxisPlace(m - hidden, strips)
}

/** The y of minute [m] at [px] per minute, each strip [strip] tall. */
fun yAt(a: TimeAxis, m: Double, px: Double, strip: Double = STRIP_PX): Double {
    if (isIdentity(a)) return m * px
    var hidden = 0.0
    var strips = 0.0
    val pieces = a.pieces
    for (i in pieces.indices) {
        val p = pieces[i]
        if (m >= p.to) {
            hidden += p.to - p.from
            strips += 1
        } else if (m > p.from) {
            hidden += m - p.from
            strips += (m - p.from) / (p.to - p.from)
        }
    }
    return (m - hidden) * px + strips * strip
}

fun dayHeight(a: TimeAxis, px: Double, strip: Double = STRIP_PX): Double = visibleMin(a) * px + stripCount(a) * strip

/**
 * The minute at pixel [y] (clamped to the day). On a collapsed strip it is the proportional minute and `piece` is the
 * strip's index; at a strip's bottom edge it is the piece's end with no `piece`.
 */
fun minuteAt(a: TimeAxis, y: Double, px: Double, strip: Double = STRIP_PX): AxisPoint {
    val piece = stripAt(a, y, px, strip)
    return AxisPoint(minuteOf(a, y, px, strip), if (piece < 0) null else piece)
}

/** [minuteAt]'s minute, allocating nothing (per pointer move, per frame). */
fun minuteOf(a: TimeAxis, y: Double, px: Double, strip: Double = STRIP_PX): Double {
    val top = y.coerceIn(0.0, dayHeight(a, px, strip))
    if (isIdentity(a)) return top / px
    var y0 = 0.0
    var cursor = 0
    val pieces = a.pieces
    for (i in pieces.indices) {
        val p = pieces[i]
        val h = (p.from - cursor) * px
        if (top < y0 + h) return cursor + (top - y0) / px
        y0 += h
        if (top < y0 + strip) return p.from + (top - y0) / strip * (p.to - p.from)
        y0 += strip
        cursor = p.to
    }
    return minOf(cursor + (top - y0) / px, DAY.toDouble())
}

/** [minuteAt]'s piece: the collapsed strip under pixel [y], else -1 (allocating nothing). */
fun stripAt(a: TimeAxis, y: Double, px: Double, strip: Double = STRIP_PX): Int {
    if (isIdentity(a)) return -1
    val top = y.coerceIn(0.0, dayHeight(a, px, strip))
    var y0 = 0.0
    var cursor = 0
    val pieces = a.pieces
    for (i in pieces.indices) {
        val p = pieces[i]
        y0 += (p.from - cursor) * px
        if (top < y0) return -1
        if (top < y0 + strip) return i
        y0 += strip
        cursor = p.to
    }
    return -1
}

/** The collapsed piece containing minute [m] (`from <= m < to`), else null. */
fun pieceOf(a: TimeAxis, m: Int): Int? {
    if (isIdentity(a)) return null
    for (i in a.pieces.indices) {
        val p = a.pieces[i]
        if (m >= p.from && m < p.to) return i
    }
    return null
}

/** The piece an item `[start, end)` lies wholly inside (counted, not drawn), else null. */
fun hiddenWhole(a: TimeAxis, start: Int, end: Int): Int? {
    if (isIdentity(a)) return null
    for (i in a.pieces.indices) {
        val p = a.pieces[i]
        if (p.from <= start && start < p.to && end <= p.to) return i
    }
    return null
}

/** [m], or the end of the collapsed piece containing it (a wrapped night continues into the piece at 00:00). */
fun nextVisible(a: TimeAxis, m: Int): Int {
    val i = pieceOf(a, m) ?: return m
    val p = a.pieces[i]
    val first = a.pieces[0]
    if (p.to == DAY && first.from == 0 && i != 0) return first.to
    return p.to
}

private fun clock(min: Int, hour12: Boolean): String {
    val h = min / 60
    val m = min % 60
    if (hour12) {
        val h12 = if (h % 12 == 0) 12 else h % 12
        return if (m == 0) h12.toString() else "$h12:${m.toString().padStart(2, '0')}"
    }
    return "${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}"
}

/** The range in the gutter's label style: `1–7` and `12:30–7` on a 12-hour clock, `23:00–07:00` on a 24-hour one. */
fun nightLabel(start: Int, end: Int, hour12: Boolean): String = "${clock(start, hour12)}–${clock(end, hour12)}"

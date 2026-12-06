// Port of web/src/lib/features/calendar/night/ ("Hide the night", spec 2026-11-30 §2, §5 Handles, §6, §9):
// NightStrip.svelte (the strip, the hold's fill, the open wash, the unfold and the settle), NightChips.svelte (a day's
// counts on its strips), night-counts.ts (the counts) and NightGutter.svelte (the gutter's label, the two handles and
// the collapse button). Everything places by the axis the grid shows (`CalendarController.yOf`), in layout and draw
// only, so a scroll or a zoom frame recomposes nothing here.
package com.todopia.feature.calendar.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitVerticalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.verticalDrag
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.todopia.core.formatTime
import com.todopia.feature.calendar.CalendarController
import com.todopia.feature.calendar.NIGHT_COLLAPSE
import com.todopia.feature.calendar.NIGHT_START
import com.todopia.feature.calendar.NIGHT_WAKE
import com.todopia.feature.calendar.NightReveal
import com.todopia.feature.calendar.R
import com.todopia.feature.calendar.Ref
import com.todopia.feature.calendar.data.CardModel
import com.todopia.model.view.NIGHT_MAX
import com.todopia.model.view.NIGHT_MIN
import com.todopia.model.view.NIGHT_STEP
import com.todopia.model.view.Night
import com.todopia.model.view.Piece
import com.todopia.model.view.TimeAxis
import com.todopia.model.view.hiddenWhole
import com.todopia.model.view.isIdentity
import com.todopia.model.view.nightLabel
import com.todopia.model.view.validNight
import com.todopia.ui.Icon
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

/** The test tag of a day's count chip on a strip (the chips are hidden from assistive tech: the label names the count). */
const val NIGHT_CHIP_TAG = "calendar-night-chip"

/** The open night's hour labels and lines (owner 2026-11-30, web `--night-hour-opacity`). */
internal const val NIGHT_HOUR_ALPHA = 0.45f

private const val DAY = 1440
private const val STRIP_ALPHA = 0.7f
private const val WASH_ALPHA = 0.45f
private const val HOLD_FILL_ALPHA = 0.22f
private const val HOLD_LINE_ALPHA = 0.45f
private val HATCH_TILE = 17.dp
private val HANDLE_H = 24.dp
private val HANDLE_TOUCH = 48.dp
private val COLLAPSE = 28.dp
private val COLLAPSE_TOUCH = 48.dp
private const val PREVIEW_HOLD_MS = 1_000L

/**
 * The night's inks (the web's `--night-*` defaults, derived from the theme's `muted`, `border`, `foreground` and
 * `brand`, so every theme reads right): the strip's ground and hatch, the open wash, the chips, the hold's fill and line.
 * The hatch is one path of diagonal lines (the web's 17 px tile: lines `x + y = k * 8.5 dp`), built for a band's size
 * once and kept (a scroll or a zoom frame only translates it, spec §10); nothing is built while the night is off.
 */
@Stable
internal class NightInks(
    val strip: Color,
    val line: Color,
    val wash: Color,
    val chip: Color,
    val chipText: Color,
    val holdFill: Color,
    val holdLine: Color,
    private val step: Float
) {
    // Two bands are drawn (the grid's across the days, the gutter's under its label): one path per size, kept.
    private val hatchW = floatArrayOf(-1f, -1f)
    private val hatchH = floatArrayOf(-1f, -1f)
    private val hatches = arrayOfNulls<Path>(2)
    private var nextSlot = 0

    /** The hatch of a band [w] x [h] px from its top-left corner (built once per size, kept for the next frames). */
    fun hatch(w: Float, h: Float): Path {
        for (i in 0..1) {
            val cached = hatches[i]
            if (cached != null && hatchW[i] == w && hatchH[i] == h) return cached
        }
        val path = Path()
        var c = step
        while (c < w + h) {
            path.moveTo(if (c <= w) c else w, if (c <= w) 0f else c - w)
            path.lineTo(if (c <= h) 0f else c - h, if (c <= h) c else h)
            c += step
        }
        hatchBuilds++
        val slot = nextSlot
        nextSlot = 1 - slot
        hatches[slot] = path
        hatchW[slot] = w
        hatchH[slot] = h
        return path
    }
}

/** How many hatch paths were built (tests: a scroll, a zoom or the settle builds none). */
internal var hatchBuilds = 0

@Composable
internal fun nightInks(): NightInks {
    val colors = Dope.colors
    val density = LocalDensity.current
    return remember(colors, density) {
        NightInks(
            strip = colors.muted.copy(alpha = colors.muted.alpha * STRIP_ALPHA),
            line = colors.border,
            wash = colors.muted.copy(alpha = colors.muted.alpha * WASH_ALPHA),
            chip = colors.border,
            chipText = colors.foreground,
            holdFill = colors.brand.copy(alpha = colors.brand.alpha * HOLD_FILL_ALPHA),
            holdLine = colors.brand.copy(alpha = colors.brand.alpha * HOLD_LINE_ALPHA),
            step = with(density) { HATCH_TILE.toPx() } / 2f
        )
    }
}

/**
 * A band of the strip [w] x [h] at its top-left: the ground and the hatch (draw only); [shown] of its height drawn
 * (the settle), the hatch kept at the band's full size and clipped.
 */
internal fun DrawScope.drawStripBand(inks: NightInks, w: Float, h: Float, shown: Float = h) {
    if (w <= 0f || h <= 0f || shown <= 0f) return
    drawRect(inks.strip, size = Size(w, shown))
    clipRect(0f, 0f, w, shown) { drawPath(inks.hatch(w, h), inks.line, style = Stroke(density)) }
}

/** Whether an hour line at [m] shows: a collapsed piece hides its inside and its start (the strip's top edge). */
internal fun lineShown(axis: TimeAxis, m: Int): Boolean {
    if (isIdentity(axis)) return true
    for (p in axis.pieces) if (m >= p.from && m < p.to) return false
    return true
}

/** Whether an hour label at [m] shows: a collapsed piece hides its inside and both edges (the strip's label is there). */
internal fun labelShown(axis: TimeAxis, night: Night, m: Int): Boolean {
    if (axis.pieces.isEmpty()) return true
    if (axis.collapsed) {
        for (p in axis.pieces) if (m >= p.from && m <= p.to) return false
        return true
    }
    // Open: the handles stand on the range's two lines and show their times.
    return m != night.start && m != wakeOf(night)
}

/** Whether minute [m] lies inside the open night's [pieces] (`CalendarController.openNightPieces`): dimmed. */
internal fun inOpenNight(pieces: List<Piece>, m: Int): Boolean {
    for (i in pieces.indices) if (m > pieces[i].from && m < pieces[i].to) return true
    return false
}

/**
 * The wake handle's line: a night ending at 00:00 wakes at the day's bottom line (24:00), not its top (its one piece
 * runs to 1440: `nightPieces`).
 */
internal fun wakeOf(n: Night): Int = if (n.end == 0) DAY else n.end

/** A day's hidden cards per collapsed piece (web `dayHidden`), or null when none is hidden or nothing is collapsed. */
internal fun dayHidden(cards: List<CardModel>, axis: TimeAxis): IntArray? {
    if (isIdentity(axis)) return null
    var counts: IntArray? = null
    for (c in cards) {
        val piece = hiddenWhole(axis, c.startMin, c.endMin) ?: continue
        val out = counts ?: IntArray(axis.pieces.size).also { counts = it }
        out[piece]++
    }
    return counts
}

/**
 * The strips of a collapsed night across the days ([left] is the gutter's edge), the hold's mark and fill on the strip
 * a drag rests on, the settle just after a collapse; open, the wash over the night (a handle's preview included).
 */
internal fun DrawScope.drawNight(
    controller: CalendarController,
    inks: NightInks,
    left: Float,
    hold: Int,
    holdFill: Float
) {
    val axis = controller.axis
    if (axis.pieces.isEmpty()) return
    val y0 = controller.scrollY.floatValue
    val w = size.width - left
    if (w <= 0f) return
    if (axis.collapsed) {
        val strip = controller.stripPx
        val settle = if (controller.revealKind == NightReveal.COLLAPSE) controller.reveal.floatValue else 1f
        for (i in axis.pieces.indices) {
            val top = controller.yOf(axis.pieces[i].from) - y0
            if (top > size.height || top + strip < 0f) continue
            translate(left, top) { drawStripBand(inks, w, strip, strip * settle) }
            drawLine(inks.line, Offset(left, top), Offset(size.width, top), 1f)
            if (hold == i) {
                drawRect(inks.holdFill, Offset(left, top), Size(w * holdFill.coerceIn(0f, 1f), strip))
                drawRect(inks.holdLine, Offset(left, top), Size(w, strip), style = Stroke(density))
            }
        }
        return
    }
    val ppm = controller.pxPerMin
    for (p in controller.openNightPieces()) {
        val top = p.from * ppm - y0
        val bottom = p.to * ppm - y0
        if (bottom < 0f || top > size.height) continue
        drawRect(inks.wash, Offset(left, top), Size(w, bottom - top))
    }
}

/**
 * Just opened (the same pieces), a mask per piece in the ground's colour over the day columns folds away towards the
 * piece's foot, so the night appears to unfold (draw only; none without motion).
 */
internal fun DrawScope.drawUnfold(controller: CalendarController, ground: Color, left: Float) {
    if (controller.revealKind != NightReveal.OPEN) return
    val t = controller.reveal.floatValue
    if (t >= 1f) return
    val axis = controller.axis
    if (axis.collapsed) return
    val y0 = controller.scrollY.floatValue
    val ppm = controller.pxPerMin
    for (p in axis.pieces) {
        val top = p.from * ppm - y0
        val bottom = p.to * ppm - y0
        val h = (bottom - top) * (1f - t)
        if (h <= 0f) continue
        drawRect(ground, Offset(left, bottom - h), Size(size.width - left, h))
    }
}

/** One day's count chip on a strip (not focusable, hidden from assistive tech; tagged for tests). */
@Composable
internal fun NightChip(count: Int, inks: NightInks, modifier: Modifier = Modifier) {
    val shape = Dope.shapes.control
    Box(
        modifier
            .clearAndSetSemantics { testTag = NIGHT_CHIP_TAG }
            .background(inks.chip, shape)
            .padding(horizontal = 5.dp),
        contentAlignment = Alignment.Center
    ) {
        BasicText(
            count.toString(),
            style = Dope.type.small.copy(color = inks.chipText, textAlign = TextAlign.Center),
            maxLines = 1
        )
    }
}

/**
 * The night's controls in the gutter (web NightGutter.svelte). Collapsed: on each strip the band goes on through the
 * gutter; the strip holding the night's start (the last piece) carries the label `☾ 1–7`, a button named "Show night
 * hours, 01:00–07:00, N items hidden" ([hidden]: the days on screen) that opens the night; the other strip of a wrapped
 * night shows the moon alone (a tap opens too). Open: the two handles on the range's lines (`☾ 1 AM`, `☀ 7 AM`), each
 * dragged in 15-minute steps along the open (linear) axis while the range keeps the rule (`validNight`), previewed live,
 * one [onCommit] on release (none on a cancel); the collapse button (⌃, "Collapse night hours") right of the wake
 * handle. A phone has no hover: the controls show whenever the night is open (the web's coarse-pointer rule). A handle
 * hangs inside the day where centring it on its line would cross the day's top or bottom. Every control is anchored at
 * the gutter's left edge, so one wider than the gutter runs right, over the first column; their rects go to the
 * controller (`addNightHit`), so a touch there is the control's, not a calendar gesture's.
 */
@Composable
internal fun NightGutter(
    controller: CalendarController,
    gutterW: Int,
    hour12: Boolean,
    inks: NightInks,
    hidden: () -> Int,
    onCommit: (start: Int, end: Int) -> Unit
) {
    val axis = controller.axis
    if (axis.pieces.isEmpty()) {
        controller.clearNightHits()
        return
    }
    val colors = Dope.colors
    val style = Dope.type.hourLabel.copy(color = colors.mutedForeground)
    val night = controller.night
    if (axis.collapsed) {
        val range = "${formatTime(night.start, hour12)}–${formatTime(night.end, hour12)}"
        val count = hidden()
        val name =
            stringResource(
                R.string.cal_night_show,
                range,
                pluralStringResource(R.plurals.cal_night_hidden, count, count)
            )
        val label = nightLabel(night.start, night.end, hour12)
        val open = { controller.setNightOpen(true) }
        val labelled = axis.pieces.size - 1
        Layout(
            content = {
                for (i in axis.pieces.indices) {
                    val tagged = if (i == labelled) {
                        Modifier.semantics(mergeDescendants = true) {
                            role = Role.Button
                            contentDescription = name
                            onClick {
                                open()
                                true
                            }
                        }
                    } else {
                        Modifier.clearAndSetSemantics { }
                    }
                    // A touch on the label is the calendar's (its one delegated handler: `Target.OnStrip`), like one
                    // on the strip across the days; the label's own click is its semantics', for assistive tech.
                    Row(
                        tagged
                            .drawBehind {
                                val w = gutterW.toFloat().coerceAtMost(size.width)
                                drawStripBand(inks, w, size.height)
                                drawLine(inks.line, Offset.Zero, Offset(w, 0f), 1f)
                            }
                            .padding(horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(2.dp)
                    ) {
                        Icon(DopeIcons.Moon, size = 12.dp, tint = colors.mutedForeground)
                        if (i == labelled) BasicText(label, style = style, maxLines = 1)
                    }
                }
            }
        ) { measurables, constraints ->
            val strip = controller.stripPx.roundToInt()
            val placeables = measurables.map {
                it.measure(
                    Constraints(
                        minWidth = gutterW,
                        maxWidth = constraints.maxWidth,
                        minHeight = strip,
                        maxHeight = strip
                    )
                )
            }
            layout(constraints.maxWidth, constraints.maxHeight) {
                val y0 = controller.scrollY.floatValue
                controller.clearNightHits()
                for (i in placeables.indices) {
                    val p = placeables[i]
                    val top = (controller.yOf(axis.pieces[i].from) - y0).roundToInt()
                    p.place(0, top)
                }
            }
        }
        return
    }
    OpenHandles(controller, gutterW, hour12, style, onCommit)
}

private enum class End { START, WAKE }

@Composable
private fun OpenHandles(
    controller: CalendarController,
    gutterW: Int,
    hour12: Boolean,
    style: androidx.compose.ui.text.TextStyle,
    onCommit: (start: Int, end: Int) -> Unit
) {
    val colors = Dope.colors
    val shown = controller.preview ?: controller.night
    // A committed range shows until the store's arrives (`requestNight` drops the preview); one the store never sends
    // (a refused command) goes back after a moment. A drag's preview (the gesture layer's) stays while it drags.
    LaunchedEffect(controller.preview) {
        if (controller.preview == null) return@LaunchedEffect
        delay(PREVIEW_HOLD_MS)
        if (!controller.handleDragging) controller.preview = null
    }
    val collapseName = stringResource(R.string.cal_night_collapse)
    val earlier = stringResource(R.string.cal_night_earlier)
    val later = stringResource(R.string.cal_night_later)
    val startName = stringResource(R.string.cal_night_start, short(shown.start, hour12))
    val wakeName = stringResource(R.string.cal_night_end, short(shown.end, hour12))

    fun commit(next: Night) {
        val n = controller.night
        if (next.start == n.start && next.end == n.end) {
            controller.preview = null
            return
        }
        controller.preview = next
        onCommit(next.start, next.end)
    }

    /**
     * One step of a handle (TalkBack's custom actions, the web's ↑ / ↓): its end [by] minutes later (negative:
     * earlier), the length clamped to the rule; false at a clamp.
     */
    fun step(which: End, by: Int): Boolean {
        val n = controller.night
        val len = ((n.end - n.start + DAY) % DAY + if (which == End.WAKE) by else -by).coerceIn(NIGHT_MIN, NIGHT_MAX)
        val next = when (which) {
            End.WAKE -> n.copy(end = (n.start + len) % DAY)
            End.START -> n.copy(start = (n.end - len + DAY) % DAY)
        }
        if (next == n) return false
        commit(next)
        return true
    }

    /** A handle set to [target] minutes (a slider's value from assistive tech), snapped; false when the rule refuses. */
    fun setTo(which: End, target: Float): Boolean {
        val n = controller.night
        val m = ((target / NIGHT_STEP).roundToInt() * NIGHT_STEP).coerceIn(0, DAY) % DAY
        val next = if (which == End.START) n.copy(start = m) else n.copy(end = m)
        if (!validNight(next.start, next.end)) return false
        commit(next)
        return true
    }

    @Composable
    fun Handle(which: End, name: String, modifier: Modifier = Modifier) {
        val minute = if (which == End.START) shown.start else shown.end
        val time = short(minute, hour12)
        Box(
            modifier
                .height(HANDLE_TOUCH)
                // An adjustable control (a slider of the day's quarter hours): TalkBack's volume keys, Switch Access and
                // Voice Access set it; the two custom actions move it a step.
                .semantics(mergeDescendants = true) {
                    contentDescription = name
                    stateDescription = time
                    progressBarRangeInfo = ProgressBarRangeInfo(
                        minute.toFloat(),
                        0f..(DAY - NIGHT_STEP).toFloat(),
                        steps = DAY / NIGHT_STEP - 2
                    )
                    setProgress { target -> setTo(which, target) }
                    customActions = listOf(
                        CustomAccessibilityAction(earlier) { step(which, -NIGHT_STEP) },
                        CustomAccessibilityAction(later) { step(which, NIGHT_STEP) }
                    )
                },
            contentAlignment = Alignment.CenterStart
        ) {
            Row(
                Modifier
                    .height(HANDLE_H)
                    .widthIn(min = with(LocalDensity.current) { gutterW.toDp() })
                    .background(colors.popover, Dope.shapes.control)
                    .border(1.dp, colors.border, Dope.shapes.control)
                    .padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                Icon(
                    if (which == End.START) DopeIcons.Moon else DopeIcons.Sun,
                    size = 12.dp,
                    tint = colors.mutedForeground
                )
                BasicText(time, style = style.copy(color = colors.foreground), maxLines = 1)
            }
        }
    }

    // Touches on these are the gesture layer's (their rects and kinds go to the controller below): it drags a handle and
    // taps the collapse button; their semantics actions serve assistive tech.
    Layout(
        content = {
            Handle(End.START, startName)
            Handle(End.WAKE, wakeName)
            // A 48 dp target around the 28 dp button; a semantics click, so TalkBack, Switch Access and Voice Access
            // activate it without an injected touch.
            Box(
                Modifier
                    .size(COLLAPSE_TOUCH)
                    .semantics {
                        role = Role.Button
                        contentDescription = collapseName
                        onClick {
                            controller.setNightOpen(false)
                            true
                        }
                    },
                contentAlignment = Alignment.Center
            ) {
                Box(
                    Modifier
                        .size(COLLAPSE)
                        .background(colors.popover, Dope.shapes.control)
                        .border(1.dp, colors.border, Dope.shapes.control),
                    contentAlignment = Alignment.Center
                ) { Icon(DopeIcons.ChevronUp, size = 16.dp, tint = colors.foreground) }
            }
        }
    ) { measurables, constraints ->
        val loose = Constraints(maxWidth = constraints.maxWidth, maxHeight = constraints.maxHeight)
        val start = measurables[0].measure(loose)
        val wake = measurables[1].measure(loose)
        val collapse = measurables[2].measure(loose)
        layout(constraints.maxWidth, constraints.maxHeight) {
            val y0 = controller.scrollY.floatValue
            val ppm = controller.pxPerMin
            val day = DAY * ppm
            val pill = HANDLE_H.toPx()
            controller.clearNightHits()
            fun topOf(p: Placeable, m: Int): Int {
                // Centred on its line, or hanging inside the day where that would cross its top or bottom.
                val pillTop = (m * ppm - pill / 2).coerceIn(0f, maxOf(0f, day - pill))
                return (pillTop - (p.height - pill) / 2 - y0).roundToInt()
            }
            val startTop = topOf(start, shown.start)
            start.place(0, startTop)
            controller.addNightHit(
                NIGHT_START,
                0f,
                startTop.toFloat(),
                start.width.toFloat(),
                (startTop + start.height).toFloat()
            )
            val wakeTop = topOf(wake, wakeOf(shown))
            wake.place(0, wakeTop)
            controller.addNightHit(
                NIGHT_WAKE,
                0f,
                wakeTop.toFloat(),
                wake.width.toFloat(),
                (wakeTop + wake.height).toFloat()
            )
            val cx = wake.width
            val cy = wakeTop + (wake.height - collapse.height) / 2
            collapse.place(cx, cy)
            controller.addNightHit(
                NIGHT_COLLAPSE,
                cx.toFloat(),
                cy.toFloat(),
                (cx + collapse.width).toFloat(),
                (cy + collapse.height).toFloat()
            )
        }
    }
}

/** A handle's time: `1 AM`, `12:30 AM` on a 12-hour clock, `01:00` on a 24-hour one. */
internal fun short(m: Int, hour12: Boolean): String =
    if (hour12) formatTime(m, true).replace(":00 ", " ") else formatTime(m, false)

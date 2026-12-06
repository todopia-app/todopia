// Port of web/src/lib/features/calendar/DayColumn.svelte, NowLine.svelte and the grid of Ribbon.svelte / Calendar.svelte
// (the gutter's hour labels, the hour lines, the day separators, the weekend wash), on the time axis of hide the night
// (ADR 0056: every y through `CalendarController.yOf`; the strip, chips and gutter controls in Night.kt).
package com.todopia.feature.calendar.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.todopia.core.gutterHour
import com.todopia.feature.calendar.CalendarController
import com.todopia.feature.calendar.R
import com.todopia.feature.calendar.data.CardModel
import com.todopia.feature.calendar.data.DayModel
import com.todopia.feature.calendar.gesture.GestureState
import com.todopia.feature.calendar.gesture.Metrics
import com.todopia.feature.calendar.gesture.cardHeight
import com.todopia.feature.calendar.gesture.cardLeft
import com.todopia.feature.calendar.gesture.cardTop
import com.todopia.feature.calendar.gesture.cardWidth
import com.todopia.feature.calendar.ribbon.leftDay
import com.todopia.feature.calendar.ribbon.meets
import com.todopia.feature.calendar.ribbon.rightDay
import com.todopia.model.calendar.MIN_PACK_MIN
import com.todopia.model.view.hiddenWhole
import com.todopia.model.view.isoWeekday
import com.todopia.model.view.xOfDay
import com.todopia.ui.theme.Dope
import kotlin.math.roundToInt

/** The test tag of the now line (on today's column only). */
const val NOW_LINE_TAG = "calendar-now-line"

private const val HOURS = 24
private const val GRID_LINE_ALPHA = 0.7f
private const val NOW_LINE_ALPHA = 0.5f
private val LABEL_PAD = 8.dp
private val NOW_DOT = 8.dp
private val GUTTER_DOT = 6.dp
private val NOW_STROKE = 2.dp

/** The period at noon (web `.period`, owner 2026-11-30): smaller and fainter than the figure. */
private val PERIOD_SIZE = 11.sp
private const val PERIOD_ALPHA = 0.6f

/** An hour line's label (web Calendar.svelte): the figure, and the small faint period at noon only (core `gutterHour`). */
internal fun hourLabel(hour: Int, hour12: Boolean, ink: Color): AnnotatedString {
    val label = gutterHour(hour, hour12)
    return buildAnnotatedString {
        append(label.figure)
        label.period?.let {
            withStyle(SpanStyle(fontSize = PERIOD_SIZE, color = ink.copy(alpha = PERIOD_ALPHA))) { append(" $it") }
        }
    }
}

/**
 * The gutter's width in px: [min], or the widest hour label with its padding at the user's font size, whichever is
 * wider (a label is one line in a fixed width: a larger font must widen the gutter, not cut "13:00").
 */
@Composable
internal fun gutterWidthPx(hour12: Boolean, min: Dp): Int {
    val measurer = rememberTextMeasurer(cacheSize = 0)
    val style = Dope.type.hourLabel
    val density = LocalDensity.current
    return remember(hour12, style, density, min) {
        val widest = (1 until HOURS).maxOf { h ->
            measurer.measure(hourLabel(h, hour12, Color.Black), style, maxLines = 1, density = density).size.width
        }
        with(density) { maxOf(min.roundToPx(), widest + LABEL_PAD.roundToPx()) }
    }
}

/** The weekend wash: the foreground at 4 % in a light theme, black at 22 % in a dark one (Ribbon.svelte). */
@Composable
internal fun weekendWash(): Color = Dope.colors.let {
    if (it.isDark) Color.Black.copy(alpha = 0.22f) else it.foreground.copy(alpha = 0.04f)
}

/**
 * The time grid: one vertical scroll ([CalendarController.gridScroll]) for the gutter and the day columns, the hour
 * lines, day separators and weekend wash drawn in one `drawBehind`, the columns placed on the ribbon. The grid's
 * height is measured here and its first offset placed (now at a third of the height, or the stored minute).
 */
@Composable
internal fun TimeGrid(
    controller: CalendarController,
    from: Int,
    to: Int,
    gutterW: Int,
    colW: Int,
    day: (Int) -> DayModel,
    today: Int,
    nowMinute: State<Int>,
    highlightWeekends: Boolean,
    hour12: Boolean,
    metrics: Metrics,
    gestures: GestureState,
    onToggle: (CardModel) -> Unit,
    onOpen: (CardModel) -> Unit,
    modifier: Modifier = Modifier,
    hiddenOnScreen: () -> Int = { 0 },
    onNightHours: (start: Int, end: Int) -> Unit = { _, _ -> }
) {
    val colors = Dope.colors
    val line = colors.border.copy(alpha = colors.border.alpha * GRID_LINE_ALPHA)
    val wash = if (highlightWeekends) weekendWash() else Color.Transparent
    val inks = nightInks()
    val ground = colors.background
    Box(
        modifier
            .clipToBounds()
            .scrollable(controller.gridScroll, Orientation.Vertical, reverseDirection = true)
            .layout { measurable, constraints ->
                val h = constraints.maxHeight.toFloat()
                if (h != controller.viewportH) controller.placeGrid(h, nowMinute.value)
                val p = measurable.measure(constraints)
                layout(p.width, p.height) {
                    controller.syncMinutes()
                    p.place(0, 0)
                }
            }
            .drawBehind {
                val geo = controller.geometry ?: return@drawBehind
                val s = controller.scrollLeft.doubleValue
                val y0 = controller.scrollY.floatValue
                val axis = controller.axis
                val openNight = controller.openNightPieces()
                val left = gutterW.toFloat()
                if (wash.alpha > 0f) {
                    for (d in geo.leftDay(s)..geo.rightDay(s)) {
                        if (isoWeekday(d) < 6) continue
                        val x = left + (geo.xOfDay(d) - s).toFloat()
                        drawRect(wash, Offset(x, 0f), Size(colW.toFloat(), size.height))
                    }
                }
                for (hour in 1 until HOURS) {
                    val m = hour * 60
                    if (!lineShown(axis, m)) continue
                    val y = controller.yOf(m) - y0
                    if (y < 0f || y > size.height) continue
                    val ink = if (inOpenNight(openNight, m)) {
                        line.copy(alpha = line.alpha * NIGHT_HOUR_ALPHA)
                    } else {
                        line
                    }
                    drawLine(ink, Offset(left, y), Offset(size.width, y), 1f)
                }
                for (d in geo.leftDay(s)..geo.rightDay(s) + 1) {
                    val x = left + (geo.xOfDay(d) - s).toFloat()
                    drawLine(line, Offset(x, 0f), Offset(x, size.height), 1f)
                }
                // Above the lines and under the cards (spec §2): the strips, or the open night's wash.
                drawNight(controller, inks, left, gestures.nightHold, gestures.holdFill.value)
            }
    ) {
        RibbonDays(
            controller,
            from,
            to,
            gutterW,
            colW,
            Modifier.fillMaxSize(),
            height = { controller.contentHeight.roundToInt() },
            offsetY = { -controller.scrollY.floatValue.roundToInt() },
            syncs = true
        ) { d ->
            DayColumn(
                model = day(d),
                controller = controller,
                gestures = gestures,
                metrics = metrics,
                nowMinute = if (d == today) nowMinute else null,
                onToggle = onToggle,
                onOpen = onOpen,
                inks = inks
            )
        }
        // Just opened: the night unfolds under a mask above the columns and under the gutter's controls (draw only).
        Spacer(Modifier.fillMaxSize().drawBehind { drawUnfold(controller, ground, gutterW.toFloat()) })
        HourLabels(controller, gutterW, hour12, nowMinute, today)
        NightGutter(controller, gutterW, hour12, inks, hiddenOnScreen, onNightHours)
    }
}

/**
 * The gutter (over the columns that scroll under it): the hour labels 1-23, right-aligned and centred on their line,
 * placed by the offset and zoom in layout; the now dot at its right edge on every day, except while [today]'s column
 * starts at that edge: its now line's own dot is there (two dots side by side read as a glitch, owner 2026-11-23).
 */
@Composable
private fun HourLabels(
    controller: CalendarController,
    gutterW: Int,
    hour12: Boolean,
    nowMinute: State<Int>,
    today: Int
) {
    val colors = Dope.colors
    val dot = colors.brandLine
    val placeables = remember { ArrayList<Placeable>() }
    val style = Dope.type.hourLabel.copy(color = colors.mutedForeground, textAlign = TextAlign.End)
    Layout(
        content = {
            for (h in 1 until HOURS) {
                BasicText(hourLabel(h, hour12, colors.mutedForeground), style = style, maxLines = 1)
            }
        },
        modifier = Modifier
            .background(colors.background)
            .drawBehind {
                val geo = controller.geometry
                val todayX = geo?.let { (it.xOfDay(today) - controller.scrollLeft.doubleValue).toFloat() }
                if (todayX != null && todayX >= 0f && todayX <= NOW_DOT.toPx()) return@drawBehind
                val r = GUTTER_DOT.toPx() / 2
                val y = controller.yOf(nowMinute.value) - controller.scrollY.floatValue
                drawCircle(dot, r, Offset(size.width - r, y))
            }
    ) { measurables, constraints ->
        val pad = LABEL_PAD.roundToPx()
        val labelW = (gutterW - pad).coerceAtLeast(0)
        placeables.clear()
        for (m in measurables) placeables += m.measure(Constraints(minWidth = labelW, maxWidth = labelW))
        layout(gutterW, constraints.maxHeight) {
            val y0 = controller.scrollY.floatValue
            val axis = controller.axis
            val night = controller.preview ?: controller.night
            val openNight = controller.openNightPieces()
            for (i in placeables.indices) {
                val p = placeables[i]
                val m = (i + 1) * 60
                // A collapsed piece's labels and its edges' give way to the strip's; the open night's handles stand on
                // its two lines; its other labels are dimmed (owner 2026-11-30).
                if (!labelShown(axis, night, m)) continue
                val y = controller.yOf(m) - y0 - p.height / 2f
                if (inOpenNight(openNight, m)) {
                    p.placeWithLayer(0, y.roundToInt()) { alpha = NIGHT_HOUR_ALPHA }
                } else {
                    p.place(0, y.roundToInt())
                }
            }
        }
    }
}

/**
 * One day's column (web DayColumn.svelte): its cards placed by start, duration and cascade column, in px of the zoom
 * (layout only); only the cards within the composed minutes (the viewport and one viewport above and below, in
 * buckets) are composed. Today's column also holds the now line, above the cards.
 */
@Composable
internal fun DayColumn(
    model: DayModel,
    controller: CalendarController,
    gestures: GestureState,
    metrics: Metrics,
    nowMinute: State<Int>?,
    onToggle: (CardModel) -> Unit,
    onOpen: (CardModel) -> Unit,
    inks: NightInks? = null
) {
    val window = controller.minutes.intValue
    val axis = controller.axis
    val pending = gestures.pending
    val pulse = remember(gestures) { { gestures.pulse.value } }
    val placeables = remember { ArrayList<Placeable>() }
    // A card wholly inside a collapsed piece is not drawn: the strip's chip counts it (hide the night, spec §2).
    val hidden = remember(model, axis) { dayHidden(model.cards, axis) }
    Layout(
        content = {
            // The chips first: a card crossing into the strip lies above them (web NightChips before DayColumn).
            if (hidden != null && inks != null) {
                for (i in hidden.indices) {
                    if (hidden[i] > 0) NightChip(hidden[i], inks, Modifier.layoutId(ChipId(i)))
                }
            }
            for (card in model.cards) {
                if (!meets(window, card.startMin, maxOf(card.endMin, card.startMin + MIN_PACK_MIN))) continue
                if (hidden != null && hiddenWhole(axis, card.startMin, card.endMin) != null) continue
                key(card.key) {
                    val checked = pending[card.key] ?: (card.state.done || card.state.wontDo)
                    CardView(
                        card,
                        checked,
                        gestures.source,
                        onToggle,
                        onOpen,
                        Modifier.layoutId(card),
                        if (gestures.lit(card.task, card.occ)) pulse else NO_PULSE
                    )
                }
            }
            if (nowMinute != null) NowLine(Modifier.layoutId(NOW_ID))
        }
    ) { measurables, constraints ->
        val colW = constraints.maxWidth
        val ppm = controller.pxPerMin
        val shown = controller.axis
        placeables.clear()
        for (m in measurables) {
            val id = m.layoutId
            placeables += when (id) {
                is CardModel -> {
                    val w = metrics.cardWidth(id, colW.toFloat()).roundToInt().coerceAtLeast(0)
                    val h = metrics.cardHeight(id, shown, ppm).roundToInt().coerceAtLeast(0)
                    m.measure(Constraints.fixed(w, h))
                }

                is ChipId -> m.measure(Constraints(maxWidth = colW, maxHeight = controller.stripPx.roundToInt()))

                else -> m.measure(Constraints.fixed(colW + (NOW_DOT / 2).roundToPx(), NOW_DOT.roundToPx()))
            }
        }
        layout(colW, constraints.maxHeight) {
            for (i in placeables.indices) {
                val p = placeables[i]
                when (val id = measurables[i].layoutId) {
                    is CardModel -> p.place(
                        metrics.cardLeft(id, colW.toFloat()).roundToInt(),
                        metrics.cardTop(id, shown, ppm).roundToInt()
                    )

                    is ChipId -> {
                        val piece = shown.pieces.getOrNull(id.piece) ?: continue
                        val top = controller.yOf(piece.from) + (controller.stripPx - p.height) / 2f
                        p.place((colW - p.width) / 2, top.roundToInt())
                    }

                    else -> {
                        val minute = nowMinute?.value ?: 0
                        p.place(-(NOW_DOT / 2).roundToPx(), (controller.yOf(minute) - p.height / 2f).roundToInt())
                    }
                }
            }
        }
    }
}

private const val NOW_ID = "now"

/** A count chip's layout id: the collapsed piece it sits on. */
private data class ChipId(val piece: Int)

/** The now line (NowLine.svelte): a 2 dp line in the brand line at half strength and an 8 dp dot at its left. */
@Composable
private fun NowLine(modifier: Modifier) {
    val nowLabel = stringResource(R.string.cal_now)
    val ink = Dope.colors.brandLine
    val faint = ink.copy(alpha = ink.alpha * NOW_LINE_ALPHA)
    Box(
        modifier
            .testTag(NOW_LINE_TAG)
            .semantics { contentDescription = nowLabel }
            .drawBehind {
                val r = NOW_DOT.toPx() / 2
                val cy = size.height / 2
                drawLine(faint, Offset(r, cy), Offset(size.width, cy), NOW_STROKE.toPx())
                drawCircle(ink, r, Offset(r, cy))
            }
    )
}

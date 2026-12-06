// Port of web/src/lib/features/calendar/Ghost.svelte (the gesture's ghost: a dashed card or bar in the list's colours,
// its time or dates as text) and the lifted card's look and handles of Card.svelte / HeaderLanes.svelte (touch, M3b
// §5.3). Both overlays sit above the header and the grid; they are placed by the ribbon's and the grid's offsets in
// the layout phase.
package com.todopia.feature.calendar.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.todopia.feature.calendar.CalendarController
import com.todopia.feature.calendar.R
import com.todopia.feature.calendar.data.BarModel
import com.todopia.feature.calendar.data.CardModel
import com.todopia.feature.calendar.gesture.Ghost
import com.todopia.feature.calendar.gesture.Metrics
import com.todopia.feature.calendar.gesture.barLeft
import com.todopia.feature.calendar.gesture.barTop
import com.todopia.feature.calendar.gesture.barWidth
import com.todopia.feature.calendar.gesture.cardHeight
import com.todopia.feature.calendar.gesture.cardLeft
import com.todopia.feature.calendar.gesture.cardTop
import com.todopia.feature.calendar.gesture.cardWidth
import com.todopia.model.calendar.MIN_PACK_MIN
import com.todopia.model.view.xOfDay
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.ListHue
import kotlin.math.roundToInt

/** The test tag of the gesture's ghost. */
const val GHOST_TAG = "calendar-ghost"

private const val GHOST_SURFACE_ALPHA = 0.85f
private const val REFUSED_ALPHA = 0.45f
private val DASH = floatArrayOf(6f, 4f)
private val HANDLE_DOT = 10.dp
private val HANDLE_RING = 2.dp

/** Where the overlays measure from: the header's live height (px) and the columns' geometry. */
internal class OverlayFrame(val gutterW: Int, val colW: Int, val headerH: () -> Float, val windowFrom: Int)

/**
 * The ghost of the drag under way, in the grid on its day and minutes or in the lanes on its days. Its position and
 * size are read from the offsets in layout; a new [ghost] (a step of the proposal) recomposes it alone.
 */
@Composable
internal fun GhostOverlay(ghost: Ghost, controller: CalendarController, metrics: Metrics, frame: OverlayFrame) {
    val colors = Dope.colors
    val hue = colors.hue(ghost.look?.hue ?: ListHue.Neutral)
    val surface = hue.card.copy(alpha = hue.card.alpha * GHOST_SURFACE_ALPHA)
    val ink = if (ghost.look == null) colors.ring else hue.ink
    val radius = Dope.shapes.radiusCalendarCard
    val density = controller.density
    val dash = PathEffect.dashPathEffect(floatArrayOf(DASH[0] * density, DASH[1] * density))
    Box(
        Modifier
            .layout { measurable, _ ->
                val geo = controller.geometry
                val s = controller.scrollLeft.doubleValue
                val colW = frame.colW.toFloat()
                val w: Float
                val h: Float
                val x: Float
                val y: Float
                if (ghost.header) {
                    w = (ghost.toDay - ghost.day + 1) * colW - 2 * metrics.barSide
                    h = metrics.barHeight
                    x = frame.gutterW + ((geo?.xOfDay(ghost.day) ?: 0.0) - s).toFloat() + metrics.barSide
                    y = ghost.lane * metrics.lane + metrics.barInset - controller.headerScroll.floatValue
                } else {
                    // On the axis shown: a slot crossing a collapsed strip is drawn compressed on it (spec §5, the
                    // accepted trade-off); its text says the true times.
                    val top = controller.yOf(ghost.startMin)
                    w = colW - metrics.insetL - metrics.insetR
                    h = controller.yOf(maxOf(ghost.endMin, ghost.startMin + MIN_PACK_MIN)) - top - metrics.gap
                    x = frame.gutterW + ((geo?.xOfDay(ghost.day) ?: 0.0) - s).toFloat() + metrics.insetL
                    y = frame.headerH() + top - controller.scrollY.floatValue
                }
                val p = measurable.measure(
                    Constraints.fixed(w.roundToInt().coerceAtLeast(0), h.roundToInt().coerceAtLeast(0))
                )
                layout(0, 0) { p.place(x.roundToInt(), y.roundToInt()) }
            }
            .testTag(GHOST_TAG)
            .semantics {
                contentDescription = ghost.text
                liveRegion = LiveRegionMode.Polite
            }
            .graphicsLayer { alpha = if (ghost.allowed) 1f else REFUSED_ALPHA }
            .drawBehind {
                val r = radius.toPx()
                drawRoundRect(surface, cornerRadius = CornerRadius(r, r))
                drawRoundRect(ink, cornerRadius = CornerRadius(r, r), style = Stroke(1.5f * density, pathEffect = dash))
            }
    ) {
        Column(Modifier.padding(horizontal = 6.dp, vertical = 2.dp)) {
            ghost.look?.let { CardTitle(it, Modifier, colors.cardText) }
            Text(ghost.text, style = Dope.type.small, color = colors.cardTextMuted, maxLines = 1)
        }
    }
}

/**
 * The lifted card (touch): an outline in the list's ink over it and its two round handles, centred on its top and
 * bottom edge (the top one from 24 dp of height). Placed from the card's own place, so a refused drop leaves it where
 * the card stays.
 */
@Composable
internal fun LiftedCard(card: CardModel, controller: CalendarController, metrics: Metrics, frame: OverlayFrame) {
    val liftedLabel = stringResource(R.string.cal_lifted_card)
    val colors = Dope.colors
    val ink = colors.hue(card.look.hue).ink
    val background = colors.background
    val radius = Dope.shapes.radiusCalendarCard
    Box(
        Modifier
            .layout { measurable, _ ->
                val geo = controller.geometry
                val ppm = controller.pxPerMin
                val axis = controller.axis
                val colW = frame.colW.toFloat()
                val w = metrics.cardWidth(card, colW)
                val h = metrics.cardHeight(card, axis, ppm)
                val x = frame.gutterW + ((geo?.xOfDay(card.day) ?: 0.0) - controller.scrollLeft.doubleValue).toFloat() +
                    metrics.cardLeft(card, colW)
                val y = frame.headerH() + metrics.cardTop(card, axis, ppm) - controller.scrollY.floatValue
                val p = measurable.measure(
                    Constraints.fixed(w.roundToInt().coerceAtLeast(0), h.roundToInt().coerceAtLeast(0))
                )
                layout(0, 0) { p.place(x.roundToInt(), y.roundToInt()) }
            }
            .semantics { contentDescription = liftedLabel }
            .drawBehind {
                val r = radius.toPx()
                drawRoundRect(ink, cornerRadius = CornerRadius(r, r), style = Stroke(HANDLE_RING.toPx()))
                val dot = HANDLE_DOT.toPx() / 2
                val cx = size.width / 2
                if (size.height >= metrics.topHandleMinHeight) handle(Offset(cx, 0f), dot, ink, background)
                handle(Offset(cx, size.height), dot, ink, background)
            }
    )
}

/** The lifted bar (touch): its outline and its two round handles on its left and right ends. */
@Composable
internal fun LiftedBar(bar: BarModel, controller: CalendarController, metrics: Metrics, frame: OverlayFrame) {
    val liftedLabel = stringResource(R.string.cal_lifted_bar)
    val colors = Dope.colors
    val ink = colors.hue(bar.look.hue).ink
    val background = colors.background
    val radius = Dope.shapes.radiusCalendarCard
    Box(
        Modifier
            .layout { measurable, _ ->
                val geo = controller.geometry
                val colW = frame.colW.toFloat()
                val w = metrics.barWidth(bar, colW)
                val x =
                    frame.gutterW +
                        ((geo?.xOfDay(frame.windowFrom) ?: 0.0) - controller.scrollLeft.doubleValue).toFloat() +
                        metrics.barLeft(bar, colW)
                val y = metrics.barTop(bar) - controller.headerScroll.floatValue
                val p = measurable.measure(
                    Constraints.fixed(w.roundToInt().coerceAtLeast(0), metrics.barHeight.roundToInt())
                )
                layout(0, 0) { p.place(x.roundToInt(), y.roundToInt()) }
            }
            .semantics { contentDescription = liftedLabel }
            .drawBehind {
                val r = radius.toPx()
                drawRoundRect(ink, cornerRadius = CornerRadius(r, r), style = Stroke(HANDLE_RING.toPx()))
                val dot = HANDLE_DOT.toPx() / 2
                val cy = size.height / 2
                if (!bar.clippedStart) handle(Offset(0f, cy), dot, ink, background)
                if (!bar.clippedEnd) handle(Offset(size.width, cy), dot, ink, background)
            }
    )
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.handle(
    at: Offset,
    r: Float,
    ink: androidx.compose.ui.graphics.Color,
    fill: androidx.compose.ui.graphics.Color
) {
    drawCircle(fill, r, at)
    drawCircle(ink, r - HANDLE_RING.toPx() / 2, at, style = Stroke(HANDLE_RING.toPx()))
}

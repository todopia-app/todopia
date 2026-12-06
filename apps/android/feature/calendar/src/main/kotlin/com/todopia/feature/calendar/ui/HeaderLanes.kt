// Port of web/src/lib/features/calendar/HeaderLanes.svelte (the all-day lanes, the bars, the corner's "All day"
// toggle) and the header's height of calendar-state.svelte.ts (`lanes * LANE_PX + HEADER_PAD`).
package com.todopia.feature.calendar.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.todopia.appponents.cover.CoverScrims
import com.todopia.appponents.cover.coverRef
import com.todopia.appponents.cover.drawCoverDim
import com.todopia.appponents.cover.drawCoverPhoto
import com.todopia.appponents.cover.drawCoverVignette
import com.todopia.appponents.cover.rememberCoverBitmap
import com.todopia.feature.calendar.CalendarController
import com.todopia.feature.calendar.R
import com.todopia.feature.calendar.data.BarModel
import com.todopia.feature.calendar.data.HeaderModel
import com.todopia.feature.calendar.gesture.GestureState
import com.todopia.feature.calendar.gesture.Metrics
import com.todopia.feature.calendar.gesture.barLeft
import com.todopia.feature.calendar.gesture.barTop
import com.todopia.feature.calendar.gesture.barWidth
import com.todopia.feature.calendar.gesture.stickyShift
import com.todopia.feature.calendar.ribbon.leftDay
import com.todopia.feature.calendar.ribbon.rightDay
import com.todopia.model.view.HEADER_PAD
import com.todopia.model.view.isoWeekday
import com.todopia.model.view.xOfDay
import com.todopia.ui.CheckMark
import com.todopia.ui.Checkbox
import com.todopia.ui.Icon
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.theme.Dope
import kotlin.math.roundToInt

private val CHECK_BOX = 16.dp
private val BAR_PAD = 4.dp
private val CORNER_PAD = 8.dp

/** The header's height in px for [lanes] shown (fractional while its border is dragged). */
internal fun headerPx(lanes: Float, metrics: Metrics, density: Float): Float =
    lanes * metrics.lane + HEADER_PAD * density

/**
 * The all-day lanes: 28 dp lanes of bars from `layoutHeader` over the composed window, the height in lanes from the
 * view (the dragged height while its border moves: read in layout), the bars scrolled when they need more lanes than
 * shown, the corner's "All day" label, a toggle when bars overflow. Bars, separators and the wash follow the ribbon.
 */
@Composable
internal fun HeaderLanes(
    controller: CalendarController,
    header: HeaderModel,
    gutterW: Int,
    colW: Int,
    metrics: Metrics,
    gestures: GestureState,
    highlightWeekends: Boolean,
    onToggle: (BarModel) -> Unit,
    onOpen: (BarModel) -> Unit,
    onExpand: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = Dope.colors
    val line = colors.border
    val wash = if (highlightWeekends) weekendWash() else Color.Transparent
    val density = controller.density
    val laneCount = header.laneCount
    val overflows by remember(laneCount) { derivedStateOf { laneCount > controller.shownLanes(laneCount).toInt() } }
    val scroll = remember(controller) {
        ScrollableState { delta ->
            val shown = headerPx(controller.shownLanes(controller.headerLaneCount), metrics, density)
            val content = headerPx(controller.headerLaneCount.toFloat(), metrics, density)
            val old = controller.headerScroll.floatValue
            val next = (old + delta).coerceIn(0f, maxOf(0f, content - shown))
            controller.headerScroll.floatValue = next
            next - old
        }
    }
    controller.headerLaneCount = laneCount
    Box(
        modifier
            .fillMaxWidth()
            .layout { measurable, constraints ->
                val h = headerPx(controller.shownLanes(laneCount), metrics, density).roundToInt()
                val p = measurable.measure(Constraints.fixed(constraints.maxWidth, h))
                layout(p.width, p.height) { p.place(0, 0) }
            }
            .clipToBounds()
            .scrollable(scroll, Orientation.Vertical, reverseDirection = true, enabled = overflows)
            .drawBehind {
                val geo = controller.geometry ?: return@drawBehind
                val s = controller.scrollLeft.doubleValue
                val left = gutterW.toFloat()
                for (d in geo.leftDay(s)..geo.rightDay(s) + 1) {
                    val x = left + (geo.xOfDay(d) - s).toFloat()
                    if (wash.alpha > 0f &&
                        isoWeekday(d) >= 6
                    ) {
                        drawRect(wash, Offset(x, 0f), Size(colW.toFloat(), size.height))
                    }
                    drawLine(line.copy(alpha = line.alpha * 0.5f), Offset(x, 0f), Offset(x, size.height), 1f)
                }
                drawLine(line, Offset(0f, size.height - 0.5f), Offset(size.width, size.height - 0.5f), 1f)
            }
    ) {
        HeaderBars(controller, header, gutterW, colW, metrics, gestures, onToggle, onOpen)
        Corner(gutterW, overflows, controller.view.headerExpanded, onExpand)
    }
}

/** The corner over the gutter: "All day", and the expand / collapse toggle when the bars need more lanes. */
@Composable
private fun Corner(gutterW: Int, overflows: Boolean, expanded: Boolean, onExpand: () -> Unit) {
    val colors = Dope.colors
    val allDay = stringResource(R.string.cal_all_day)
    val collapse = stringResource(R.string.cal_collapse_all_day)
    val expand = stringResource(R.string.cal_expand_all_day)
    val widthDp = with(androidx.compose.ui.platform.LocalDensity.current) { gutterW.toDp() }
    Box(
        Modifier.width(widthDp).fillMaxHeight().background(colors.background),
        contentAlignment = Alignment.TopEnd
    ) {
        if (overflows || expanded) {
            Row(
                Modifier
                    .pressable(onExpand, minTouch = false)
                    .semantics {
                        contentDescription = if (expanded) collapse else expand
                    }
                    .heightIn(min = 28.dp)
                    .padding(end = CORNER_PAD),
                verticalAlignment = Alignment.CenterVertically
            ) {
                // The chevron keeps its size in the narrow gutter: "All day" wraps to two lines first, and the
                // toggle grows past the lane for them (a 28 dp row cut it to "All…").
                Text(
                    allDay,
                    Modifier.weight(1f, fill = false),
                    color = colors.mutedForeground,
                    style = Dope.type.small,
                    textAlign = TextAlign.End,
                    maxLines = 2
                )
                Icon(
                    if (expanded) DopeIcons.ChevronUp else DopeIcons.ChevronDown,
                    tint = colors.mutedForeground,
                    size = 14.dp
                )
            }
        } else {
            Box(Modifier.height(28.dp).padding(end = CORNER_PAD), contentAlignment = Alignment.CenterEnd) {
                Text(allDay, color = colors.mutedForeground, style = Dope.type.small, maxLines = 2)
            }
        }
    }
}

@Composable
private fun HeaderBars(
    controller: CalendarController,
    header: HeaderModel,
    gutterW: Int,
    colW: Int,
    metrics: Metrics,
    gestures: GestureState,
    onToggle: (BarModel) -> Unit,
    onOpen: (BarModel) -> Unit
) {
    val placeables = remember { ArrayList<Placeable>() }
    val pending = gestures.pending
    val pulse = remember(gestures) { { gestures.pulse.value } }
    Layout(
        content = {
            for (bar in header.bars) {
                key(bar.key) {
                    val checked = pending[bar.key] ?: (bar.state.done || bar.state.wontDo)
                    BarView(
                        bar,
                        checked,
                        colW,
                        metrics,
                        controller,
                        header.from,
                        gestures.source,
                        onToggle,
                        onOpen,
                        if (gestures.lit(bar.task, bar.occ)) pulse else NO_PULSE
                    )
                }
            }
        },
        modifier = Modifier.fillMaxSize()
    ) { measurables, constraints ->
        placeables.clear()
        val h = metrics.barHeight.roundToInt()
        for (i in measurables.indices) {
            val w = metrics.barWidth(header.bars[i], colW.toFloat()).roundToInt().coerceAtLeast(0)
            placeables += measurables[i].measure(Constraints.fixed(w, h))
        }
        layout(constraints.maxWidth, constraints.maxHeight) {
            val geo = controller.geometry ?: return@layout
            val base = gutterW + (geo.xOfDay(header.from) - controller.scrollLeft.doubleValue)
            val dy = controller.headerScroll.floatValue
            for (i in placeables.indices) {
                val b = header.bars[i]
                placeables[i].place(
                    (base + metrics.barLeft(b, colW.toFloat())).roundToInt(),
                    (metrics.barTop(b) - dy).roundToInt()
                )
            }
        }
    }
}

/**
 * A header bar (HeaderLanes.svelte): the card's fill (`--pop-<hue>-card`), inks, edge and corners (a side the window clips has no edge and a
 * square corner), the checkbox, a timed bar's start time in the edge's ink, the 600 title; the content stays at the
 * days' left edge while the bar starts off screen (read in layout). A covered bar paints the colour, the photo, a
 * uniform scrim (none on a theme's clear cover), the theme's vignette and the dim under white ink (or the theme's), in the same corners, and carries [CoverRef].
 */
@Composable
private fun BarView(
    bar: BarModel,
    checked: Boolean,
    colW: Int,
    metrics: Metrics,
    controller: CalendarController,
    windowFrom: Int,
    source: State<String?>,
    onToggle: (BarModel) -> Unit,
    onOpen: (BarModel) -> Unit,
    pulse: () -> Float = NO_PULSE
) {
    val res = LocalResources.current
    LocalRecompositionProbe.current?.let { it.cards++ }
    val colors = Dope.colors
    val shapes = Dope.shapes
    val look = bar.look
    val state = bar.state
    val hue = colors.hue(look.hue)
    val surface = if (state.wontDo) colors.wontDoTint else hue.card
    val edgeInk = hue.ink
    val opacity = opacityOf(state, shapes.wontDoOpacity)
    val radius = shapes.radiusCalendarCard
    val edge = shapes.cardEdge
    val cover = look.cover
    // A set's outline and the reveal in the card's own colours (Neon's lit cards take dark ones); a cover keeps the theme's.
    val ring = if (cover == null) colors.cardSelection else colors.selectionRing
    val photo = if (cover == null) null else rememberCoverBitmap(cover.url)
    val dim = shapes.coverDim
    val lit = shapes.coverLit
    val vignette = shapes.coverVignette
    // A covered bar is clipped to its corners (a side the window cuts stays square), the photo filling the box.
    val coverShape = if (cover == null) {
        null
    } else {
        remember(radius, bar.clippedStart, bar.clippedEnd) {
            val start = if (bar.clippedStart) 0.dp else radius
            val end = if (bar.clippedEnd) 0.dp else radius
            RoundedCornerShape(topStart = start, bottomStart = start, topEnd = end, bottomEnd = end)
        }
    }
    Layout(
        content = {
            CardInk(cover != null) {
                Checkbox(
                    modifier = Modifier.size(CHECK_HIT),
                    checked = checked,
                    onCheckedChange = { onToggle(bar) },
                    label = checkLabel(state.copy(done = checked && !state.wontDo), look.title),
                    priority = look.priority,
                    mark = if (state.wontDo) CheckMark.Cross else CheckMark.Check,
                    boxSize = CHECK_BOX
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (bar.time != null) {
                    if (cover == null) {
                        Text(bar.time, style = Dope.type.small, color = colors.cardAccent ?: edgeInk, maxLines = 1)
                    } else {
                        val ink = colors.coverInks.timeInk
                        Text(bar.time, style = photoStyle(Dope.type.small), color = ink, maxLines = 1)
                    }
                    Box(Modifier.width(4.dp))
                }
                if (cover == null) {
                    CardTitle(look, Modifier, colors.cardText)
                } else {
                    CardTitle(look, Modifier, colors.coverInks.title, photoStyle(Dope.type.cardTitle))
                }
            }
        },
        modifier = Modifier
            .graphicsLayer {
                alpha = if (source.value == bar.key) SOURCE_OPACITY else opacity
                clip = true
                if (coverShape != null) shape = coverShape
                val s = pulseScale(pulse())
                scaleX = s
                scaleY = s
            }
            .revealPulse(pulse, ring, radius)
            .drawBehind {
                if (cover != null && photo != null) {
                    drawCoverPhoto(cover, photo.image)
                    if (!lit) drawRect(Color.Black, alpha = CoverScrims.BAR_ALPHA)
                    drawCoverVignette(vignette)
                    drawCoverDim(dim)
                } else {
                    val r = radius.toPx()
                    drawRoundRect(surface, cornerRadius = CornerRadius(r, r))
                    // A side the window clips is square (the bar goes on past it).
                    if (bar.clippedStart) drawRect(surface, Offset.Zero, Size(r, size.height))
                    if (bar.clippedEnd) drawRect(surface, Offset(size.width - r, 0f), Size(r, size.height))
                }
                val w = edge.toPx()
                if (w > 0f && !bar.clippedStart) drawRect(edgeInk, Offset.Zero, Size(w, size.height))
            }
            .semantics {
                itemSemantics(res, bar.label, state, checked, { onToggle(bar) }, { onOpen(bar) })
                if (cover != null) coverRef = cover.ref
            }
    ) { measurables, constraints ->
        val w = constraints.maxWidth
        val h = constraints.maxHeight
        val check = measurables[0].measure(Constraints())
        val box = CHECK_BOX.roundToPx()
        val pad = BAR_PAD.roundToPx()
        // The checkbox keeps a card's gap from the colour edge (owner 2026-11-30: it touched the edge); a bar the window
        // clips at its start has no edge there.
        val checkLeft = (if (bar.clippedStart) 0 else edge.roundToPx()) + EDGE_GAP.roundToPx()
        val textLeft = checkLeft + box + pad
        val text = measurables[1].measure(Constraints(maxWidth = (w - textLeft - pad).coerceAtLeast(0)))
        layout(w, h) {
            val geo = controller.geometry
            val shift = if (geo == null) {
                0f
            } else {
                val visible = (controller.scrollLeft.doubleValue - geo.xOfDay(windowFrom)).toFloat()
                stickyShift(metrics, bar, colW.toFloat(), visible)
            }.roundToInt()
            check.place(shift + checkLeft + (box - check.width) / 2, (h - check.height) / 2)
            text.place(shift + textLeft, (h - text.height) / 2)
        }
    }
}

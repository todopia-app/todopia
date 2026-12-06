// The Tasks panel's edge on a wide window (landscape spec §2.1): web/src/app/SidebarResizer.svelte on a touch screen. A
// grip on the hairline between the calendar and the panel resizes the panel; dragged far enough right it hides it; a grip
// at the screen's edge pulls a hidden panel out again (or shows it on a tap).
package com.todopia.app.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.systemGestureExclusion
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.todopia.app.R
import com.todopia.model.sidebar.CALENDAR_MIN_WIDTH
import com.todopia.model.sidebar.SIDEBAR_MAX_WIDTH
import com.todopia.model.sidebar.SIDEBAR_MIN_WIDTH
import com.todopia.ui.Haptics
import com.todopia.ui.theme.Dope
import kotlin.math.roundToInt

/** Dragged this far narrower than its minimum, the panel hides on the release. */
internal const val PANEL_HIDE_DP = 96

/** A hidden panel pulled out this far from the screen's edge shows on the release. */
internal const val PANEL_REVEAL_DP = 48

/**
 * The panel's widest width in a window [windowDp] wide: the web's rule (at most `SIDEBAR_MAX_WIDTH`, and the calendar
 * keeps `CALENDAR_MIN_WIDTH`), never below its minimum.
 */
internal fun panelMaxDp(windowDp: Int): Int =
    maxOf(SIDEBAR_MIN_WIDTH, minOf(SIDEBAR_MAX_WIDTH, windowDp - CALENDAR_MIN_WIDTH))

/** The panel's width: the stored one ([storedDp], the web's `SidebarView.width`) kept between its bounds. */
internal fun panelWidth(storedDp: Int, windowDp: Int): Dp =
    storedDp.coerceIn(SIDEBAR_MIN_WIDTH, panelMaxDp(windowDp)).dp

/** What a drag of the panel's edge ends in. */
internal sealed interface PanelDrop {
    /** The panel shows [widthDp] wide (within its bounds). */
    data class Shown(val widthDp: Int) : PanelDrop

    /** The panel hides (its stored width is kept for the next time it shows). */
    data object Hidden : PanelDrop
}

/**
 * Where a drag of the panel's edge by [dxDp] (positive to the right) ends: from a panel [fromDp] wide, or from a hidden
 * one (null: pulled out from the screen's edge), in a window [windowDp] wide. Pure: the release and the live preview
 * both ask it.
 */
internal fun panelDrop(fromDp: Float?, dxDp: Float, windowDp: Int): PanelDrop {
    val proposed = (fromDp ?: 0f) - dxDp
    val hidden = if (fromDp == null) proposed < PANEL_REVEAL_DP else proposed < SIDEBAR_MIN_WIDTH - PANEL_HIDE_DP
    if (hidden) return PanelDrop.Hidden
    return PanelDrop.Shown(proposed.roundToInt().coerceIn(SIDEBAR_MIN_WIDTH, panelMaxDp(windowDp)))
}

/**
 * A drag of the panel's edge under way. The calendar keeps its width until the release (a live resize re-measures its
 * columns every frame): only the preview line and the grip move, read in the draw and layer phases, so a frame of the
 * drag recomposes nothing.
 */
@Stable
internal class PanelEdgeDrag {
    /** The drag's offset in px (right positive), read in draw / layer only. */
    val dx = mutableFloatStateOf(0f)

    /** Whether a drag is under way (composes the preview, once per drag). */
    var active: Boolean by mutableStateOf(false)
        private set

    /** The width the drag started from in dp (null: a hidden panel pulled out). */
    var fromDp: Float? = null
        private set

    private var hides = false

    fun start(from: Float?) {
        fromDp = from
        dx.floatValue = 0f
        hides = from == null
        active = true
    }

    /** The finger is [px] right of where it went down; a tick when the release would now hide or show the panel instead. */
    fun moveTo(px: Float, density: Float, windowDp: Int, haptics: Haptics) {
        dx.floatValue = px
        val now = panelDrop(fromDp, dx.floatValue / density, windowDp) == PanelDrop.Hidden
        if (now != hides) {
            hides = now
            haptics.tick()
        }
    }

    /** The release: what the panel becomes. */
    fun end(density: Float, windowDp: Int): PanelDrop {
        val drop = panelDrop(fromDp, dx.floatValue / density, windowDp)
        cancel()
        return drop
    }

    fun cancel() {
        active = false
        dx.floatValue = 0f
    }
}

/** The grip's touch box and its face. */
private val GripTouchW = 28.dp
private val GripTouchH = 96.dp
private val GripFaceW = 12.dp
private val GripFaceH = 48.dp
private val GripLineW = 4.dp
private val GripLineH = 24.dp
private val PreviewLine = 2.dp

/**
 * The grip on the panel's edge ([widthDp] wide in a window [windowDp] wide): a horizontal drag resizes the panel, past
 * [PANEL_HIDE_DP] narrower than its minimum it hides; [onDrop] gets the release's result. Place it centred on the
 * hairline (its own centre on the panel's left edge).
 */
@Composable
internal fun PanelGrip(
    drag: PanelEdgeDrag,
    widthDp: Float,
    windowDp: Int,
    haptics: Haptics,
    onDrop: (PanelDrop) -> Unit,
    modifier: Modifier = Modifier
) {
    val from by rememberUpdatedState(widthDp)
    val window by rememberUpdatedState(windowDp)
    val drop by rememberUpdatedState(onDrop)
    val resize = stringResource(R.string.tasks_panel_resize)
    val hide = stringResource(R.string.tasks_panel_hide)
    Box(
        modifier
            .size(GripTouchW, GripTouchH)
            .pointerInput(drag) { edgeDrags(drag, { from }, { window }, haptics) { drop(it) } }
            .semantics {
                contentDescription = resize
                customActions = listOf(
                    CustomAccessibilityAction(hide) {
                        drop(PanelDrop.Hidden)
                        true
                    }
                )
            }
            .testTag(TAG_PANEL_GRIP)
            // The face follows the drag; the touch box stays (the gesture's points are its own).
            .graphicsLayer { translationX = drag.visibleDx(window, density) },
        contentAlignment = Alignment.Center
    ) { GripFace(drag) }
}

/**
 * The grip at the screen's edge while the panel is hidden: pulled left past [PANEL_REVEAL_DP] it shows the panel at the
 * width pulled out, a tap shows it at its stored width ([onShow]). The system's back gesture is kept off it.
 */
@Composable
internal fun PanelPull(
    drag: PanelEdgeDrag,
    windowDp: Int,
    haptics: Haptics,
    onDrop: (PanelDrop) -> Unit,
    onShow: () -> Unit,
    modifier: Modifier = Modifier
) {
    val window by rememberUpdatedState(windowDp)
    val drop by rememberUpdatedState(onDrop)
    val show by rememberUpdatedState(onShow)
    val label = stringResource(R.string.tasks_panel_show)
    Box(
        modifier
            .size(GripTouchW, GripTouchH)
            .systemGestureExclusion()
            .pointerInput(drag) { detectTapGestures { show() } }
            .pointerInput(drag) { edgeDrags(drag, { null }, { window }, haptics) { drop(it) } }
            .semantics {
                contentDescription = label
                onClick(label) {
                    show()
                    true
                }
            }
            .testTag(TAG_PANEL_PULL)
            .graphicsLayer { translationX = drag.visibleDx(window, density) },
        contentAlignment = Alignment.CenterEnd
    ) { GripFace(drag) }
}

/**
 * The grips' horizontal drags, measured from where the finger went down (the edge follows the finger exactly, the touch
 * slop included): [from] the panel's width when the drag starts (null: hidden); a system cancel drops nothing.
 */
private suspend fun PointerInputScope.edgeDrags(
    drag: PanelEdgeDrag,
    from: () -> Float?,
    window: () -> Int,
    haptics: Haptics,
    onDrop: (PanelDrop) -> Unit
) = awaitEachGesture {
    val down = awaitFirstDown()
    val slopped = awaitHorizontalTouchSlopOrCancellation(down.id) { change, _ -> change.consume() }
        ?: return@awaitEachGesture
    drag.start(from())
    drag.moveTo(slopped.position.x - down.position.x, density, window(), haptics)
    val released = horizontalDrag(slopped.id) { change ->
        change.consume()
        drag.moveTo(change.position.x - down.position.x, density, window(), haptics)
    }
    if (released) onDrop(drag.end(density, window())) else drag.cancel()
}

/** The grip's face: a capsule on the screen's ground with a line, lit while dragged. */
@Composable
private fun GripFace(drag: PanelEdgeDrag) {
    val colors = Dope.colors
    val capsule = RoundedCornerShape(50)
    Box(
        Modifier
            .size(GripFaceW, GripFaceH)
            .background(colors.background, capsule)
            .border(1.dp, if (drag.active) colors.ring else colors.border, capsule),
        contentAlignment = Alignment.Center
    ) {
        Spacer(
            Modifier.size(GripLineW, GripLineH)
                .background(if (drag.active) colors.ring else colors.mutedForeground, capsule)
        )
    }
}

/** How far the grip shows itself moved: to the edge the release would give (the screen's side when it hides). */
private fun PanelEdgeDrag.visibleDx(windowDp: Int, density: Float): Float {
    if (!active) return 0f
    val from = fromDp
    val start = (from ?: 0f) * density
    return when (val d = panelDrop(from, dx.floatValue / density, windowDp)) {
        is PanelDrop.Shown -> start - d.widthDp * density
        PanelDrop.Hidden -> if (from == null) dx.floatValue.coerceAtMost(0f) else start
    }
}

/**
 * The drag's preview over both panes ([startDp]: the panel's width as laid out, 0 when hidden): a line where the edge
 * will be, or the panel washed out when the release hides it. Drawn from the drag's state in the draw phase only.
 */
@Composable
internal fun PanelPreview(drag: PanelEdgeDrag, startDp: Float, windowDp: Int, modifier: Modifier = Modifier) {
    val colors = Dope.colors
    val line = colors.ring
    val wash = colors.background.copy(alpha = 0.7f)
    Spacer(
        modifier.fillMaxSize().drawBehind {
            val d = panelDrop(drag.fromDp, drag.dx.floatValue / density, windowDp)
            when (d) {
                is PanelDrop.Shown -> {
                    val x = size.width - d.widthDp.dp.toPx()
                    drawRect(line, Offset(x - PreviewLine.toPx() / 2, 0f), Size(PreviewLine.toPx(), size.height))
                }

                PanelDrop.Hidden -> if (startDp > 0f) {
                    val x = size.width - startDp.dp.toPx()
                    drawRect(wash, Offset(x, 0f), Size(size.width - x, size.height))
                }
            }
        }
    )
}

/** Places the grip (aligned to its parent's end) centred on the hairline of a panel [panelWidth] wide. */
internal fun Modifier.atPanelEdge(panelWidth: Dp): Modifier =
    offset { IntOffset(-(panelWidth.roundToPx() - GripTouchW.roundToPx() / 2), 0) }

/** The grips' handles for tests. */
internal const val TAG_PANEL_GRIP = "panel-grip"
internal const val TAG_PANEL_PULL = "panel-pull"

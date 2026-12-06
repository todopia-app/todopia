// The long-press drag of the Tasks screen (spec §8.3; the web's widgets/drag.ts on a touch screen): lift a row (haptic),
// drag it, the target is resolved on every move and once on the release, one command on the drop (invariant 12: the ghost
// moves by graphicsLayer only, nothing is written until the drop).
package com.todopia.feature.tasks

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.referentialEqualityPolicy
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.todopia.appponents.listIndent
import com.todopia.appponents.taskIndent
import com.todopia.model.sidebar.Row
import com.todopia.ui.Text
import com.todopia.ui.rememberLatest
import com.todopia.ui.theme.Dope
import kotlin.math.abs
import kotlinx.coroutines.withTimeoutOrNull

/**
 * One visible item of the lazy list: its row [key], its [index] in the list's last layout, its [top] and [height] in the
 * list's pixels. Map it to a row of the current row list with [rowIndexOf]: the layout can be one composition behind.
 */
internal class RowHit(val key: Any, val index: Int, val top: Float, val height: Float)

/**
 * The index in [rows] of the row keyed [key], or -1 when it is gone. [hint] is the lazy list's index for it, right
 * unless the rows changed after the last layout (a store change composed before the next measure: the long press's
 * timer can fire in between); the key is what the finger is on, so a hint that names another row is not trusted.
 */
internal fun rowIndexOf(rows: List<Row>, key: Any, hint: Int): Int {
    if (rows.getOrNull(hint)?.key == key) return hint
    return rows.indexOfFirst { it.key == key }
}

/** Where the rows are on screen, read from the lazy list's layout. */
internal class LazyGeometry(private val state: LazyListState) {
    val viewportHeight: Float get() = state.layoutInfo.viewportSize.height.toFloat()
    val viewportWidth: Float get() = state.layoutInfo.viewportSize.width.toFloat()

    fun hit(y: Float): RowHit? {
        for (info in state.layoutInfo.visibleItemsInfo) {
            val top = info.offset.toFloat()
            if (y >= top && y < top + info.size) return RowHit(info.key, info.index, top, info.size.toFloat())
        }
        return null
    }

    /** The y of the line above row [beforeRow] of [rows] (`rows.size` = below the last), or null when it is off screen. */
    fun lineY(rows: List<Row>, beforeRow: Int): Float? {
        val items = state.layoutInfo.visibleItemsInfo
        val above = rows.getOrNull(beforeRow)?.key
        if (above != null) return items.firstOrNull { it.key == above }?.offset?.toFloat()
        val last = rows.lastOrNull()?.key ?: return null
        return items.firstOrNull { it.key == last }?.let { (it.offset + it.size).toFloat() }
    }
}

/**
 * The state of one drag; everything a frame reads is a state read in the draw or layout phase. Rows are named by their
 * keys, never by their index: the row list can change under a drag (a store change, a completion moving its row), and an
 * index would then fade or tint another row.
 */
@Stable
internal class DragController {
    var item: DragItem? by mutableStateOf(null)
        private set
    var title: String by mutableStateOf("")
        private set

    /** The pointer's y in the list's coordinates, and its offset from the lifted row's top. */
    var pointerY by mutableFloatStateOf(0f)
        private set

    /** The pointer's x in the list's coordinates (not drawn: where the release lands). */
    var pointerX = 0f
        private set

    /** The task came from another surface (the calendar): no row of this list is lifted, the drop removes its date. */
    var external: Boolean by mutableStateOf(false)
        private set

    /** Another surface's zone is under the pointer and draws the item: this list's ghost hides. */
    var ghostHidden: Boolean by mutableStateOf(false)
    var grab by mutableFloatStateOf(0f)
        private set
    var rowHeight by mutableFloatStateOf(0f)
        private set

    /** The key of the row the drop lands inside (tinted), null for none. */
    var insideKey: String? by mutableStateOf(null)
        private set
    var lineY by mutableFloatStateOf(-1f)
        private set
    var lineDepth by mutableIntStateOf(1)
        private set
    var blocked by mutableStateOf(false)
        private set

    /** The keys of the rows lifted out (the dragged row and its visible subtree), faded while the drag lasts. */
    var lifted: Set<String> by mutableStateOf(emptySet())
        private set

    /** The row list [lifted] was read from (identity): a new one is read again. */
    var liftedFrom: List<Row>? = null
        private set
    var result: DropResult = DropResult.NONE
        private set

    // The edge auto-scroll. An edge whose band the lift happened in is not armed: a finger that rests where it pressed
    // does not scroll the list away from the row it lifted. It arms when the finger leaves the band, or goes [slop]
    // further towards that edge than where it lifted.
    private var liftY = 0f
    private var edge = 0f
    private var slop = 0f
    private var topArmed by mutableStateOf(true)
    private var bottomArmed by mutableStateOf(true)

    val active: Boolean get() = item != null
    val forList: Boolean get() = item is DragItem.ListItem

    /**
     * Lifts [item] from the row [hit] at [pointerY], in a viewport [viewportHeight] high whose edge bands are [edge]
     * deep; [slop] is the touch slop.
     */
    fun lift(
        item: DragItem,
        title: String,
        hit: RowHit,
        pointerY: Float,
        viewportHeight: Float,
        edge: Float,
        slop: Float
    ) {
        this.item = item
        this.title = title
        this.pointerY = pointerY
        grab = pointerY - hit.top
        rowHeight = hit.height
        liftY = pointerY
        this.edge = edge
        this.slop = slop
        topArmed = pointerY >= edge
        bottomArmed = pointerY <= viewportHeight - edge
        result = DropResult.NONE
        show(DropResult.NONE, null, null)
    }

    /**
     * A task dragged in from another surface at [pointerY], drawn as a row [rowHeight] high under the finger. Both edges
     * are armed: the finger came in from the side, not from a rest in a band.
     */
    fun enter(item: DragItem, title: String, rowHeight: Float, pointerY: Float, edge: Float, slop: Float) {
        this.item = item
        this.title = title
        this.pointerY = pointerY
        grab = rowHeight / 2f
        this.rowHeight = rowHeight
        liftY = pointerY
        this.edge = edge
        this.slop = slop
        topArmed = true
        bottomArmed = true
        external = true
        result = DropResult.NONE
        show(DropResult.NONE, null, null)
    }

    /** The rows lifted out, as keys of [rows]. */
    fun liftOut(keys: Set<String>, rows: List<Row>) {
        lifted = keys
        liftedFrom = rows
    }

    /** The pointer moved to ([x], [y]) in a viewport [viewportHeight] high. */
    fun moveTo(y: Float, viewportHeight: Float, x: Float = pointerX) {
        pointerX = x
        pointerY = y
        if (!active) return
        if (!topArmed && (y >= edge || y < liftY - slop)) topArmed = true
        if (!bottomArmed && (y <= viewportHeight - edge || y > liftY + slop)) bottomArmed = true
    }

    /** Shows [next]: the line's y is null when it is off screen; [inside] is the key of the row it lands in. */
    fun show(next: DropResult, lineY: Float?, inside: String?) {
        result = next
        val indicator = next.indicator
        insideKey = inside
        this.lineY = lineY ?: -1f
        lineDepth = (indicator as? DropIndicator.Line)?.depth ?: 1
        blocked = indicator is DropIndicator.Blocked
    }

    fun end() {
        item = null
        external = false
        ghostHidden = false
        lifted = emptySet()
        liftedFrom = null
        show(DropResult.NONE, null, null)
    }

    /** Whether the row keyed [key] is lifted out (read in a draw or graphicsLayer lambda). */
    fun dimmed(key: String): Boolean = key in lifted

    /**
     * The speed to scroll at, in px per second: negative in the top edge band, positive in the bottom one (faster the
     * deeper, [maxSpeed] at the edge), zero elsewhere and at an edge not armed yet.
     */
    fun edgeSpeed(viewportHeight: Float, maxSpeed: Float): Float = when {
        !active || edge <= 0f -> 0f

        topArmed && pointerY < edge -> -maxSpeed * ((edge - pointerY) / edge).coerceIn(0f, 1f)

        bottomArmed && pointerY > viewportHeight - edge ->
            maxSpeed * ((pointerY - (viewportHeight - edge)) / edge).coerceIn(0f, 1f)

        else -> 0f
    }
}

/**
 * The long-press drag over the whole list. It watches the pointer in the initial pass without consuming anything, so a tap,
 * a swipe on a row and a scroll work as usual; when the finger rests for the long-press time within the touch slop,
 * [lift] is asked to pick up the row under it where it rests now (false: nothing there to lift; not where it went down:
 * a list stopped from a fling follows the finger at once, so the row moved with it) and from then on every event of the pointer
 * is consumed, so the rows below never see the release as a tap. [move] gets the pointer's position in the list on every
 * move (beyond its bounds too: the pointer stays this list's until it lifts), [drop] the release; [cancel] is a pointer the
 * system cancelled (or a gesture torn down): the lift ends with no drop.
 */
@Composable
internal fun Modifier.reorderGesture(
    lift: (Offset) -> Boolean,
    move: (Offset) -> Unit,
    drop: () -> Unit,
    cancel: () -> Unit
): Modifier {
    val liftNow by rememberLatest(lift)
    val moveNow by rememberLatest(move)
    val dropNow by rememberLatest(drop)
    val cancelNow by rememberLatest(cancel)
    return pointerInput(Unit) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            var at = down.position
            val early = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val change = event.changes.firstOrNull { it.id == down.id } ?: return@withTimeoutOrNull
                    if (!change.pressed) return@withTimeoutOrNull
                    at = change.position
                    val delta = change.position - down.position
                    if (abs(delta.x) > viewConfiguration.touchSlop || abs(delta.y) > viewConfiguration.touchSlop) {
                        return@withTimeoutOrNull
                    }
                }
            }
            if (early != null) return@awaitEachGesture // moved or lifted early: the rows' own gestures
            if (!liftNow(at)) return@awaitEachGesture
            var finished = false
            try {
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val change = event.changes.firstOrNull { it.id == down.id } ?: break
                    // The system's cancel (gesture navigation, a call) comes as an up that is already consumed: no drop.
                    val cancelled = !change.pressed && change.isConsumed
                    change.consume()
                    if (!change.pressed) {
                        finished = true
                        if (cancelled) cancelNow() else dropNow()
                        break
                    }
                    moveNow(change.position)
                }
            } finally {
                // A cancelled coroutine (the list left composition) must not leave a lifted row or the ghost behind.
                if (!finished) cancelNow()
            }
        }
    }
}

/** Fades the lifted rows and tints the row the drop lands inside; both are read in the draw phase. */
@Composable
internal fun Modifier.dragDecor(drag: DragController, key: String): Modifier {
    val tint = Dope.colors.accent
    val shape = Dope.shapes.radiusControl
    return this
        .graphicsLayer { alpha = if (drag.dimmed(key)) LIFTED_ALPHA else 1f }
        .drawBehind {
            if (drag.insideKey == key) {
                drawRoundRect(tint, cornerRadius = CornerRadius(shape.toPx()))
            }
        }
}

private const val LIFTED_ALPHA = 0.35f

/** The drop line and the ghost of the lifted row, over the list. */
@Composable
internal fun DragOverlay(drag: DragController, modifier: Modifier = Modifier) {
    val colors = Dope.colors
    val density = LocalDensity.current
    Box(modifier.fillMaxSize()) {
        Canvas(Modifier.fillMaxSize()) {
            val y = drag.lineY
            if (y >= 0f) {
                val depth = drag.lineDepth
                val left = (if (drag.forList) listIndent(depth) else taskIndent(depth + 1)).toPx()
                drawRoundRect(
                    colors.brand,
                    topLeft = Offset(left, y - 1.dp.toPx()),
                    size = Size(size.width - left - 8.dp.toPx(), 2.dp.toPx()),
                    cornerRadius = CornerRadius(1.dp.toPx())
                )
            }
        }
        if (drag.active && !drag.ghostHidden) {
            val height: Dp = with(density) { drag.rowHeight.toDp() }
            Box(
                Modifier
                    .testTag(DRAG_GHOST)
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp)
                    .height(height)
                    .graphicsLayer { translationY = drag.pointerY - drag.grab }
                    .shadow(8.dp, Dope.shapes.control)
                    .background(colors.popover, Dope.shapes.control)
                    .alpha(if (drag.blocked) BLOCKED_ALPHA else 0.96f)
                    .padding(horizontal = 16.dp),
                contentAlignment = Alignment.CenterStart
            ) {
                Text(drag.title, maxLines = 1)
            }
        }
    }
}

private const val BLOCKED_ALPHA = 0.55f

/** The test tag of the lifted row's ghost (its text is the dragged item's title). */
internal const val DRAG_GHOST = "drag-ghost"

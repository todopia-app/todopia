package com.todopia.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animate
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.dismiss
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Where a sheet rests: half of the container, or full height (below the status bar). */
enum class SheetDetent { Half, Full }

/** A sheet's resting detent; drag, fling and the keyboard change it, and a caller may [expand] or [collapse] it. */
@Stable
class SheetState(initial: SheetDetent = SheetDetent.Half) {
    var detent: SheetDetent by mutableStateOf(initial)

    fun expand() {
        detent = SheetDetent.Full
    }

    fun collapse() {
        detent = SheetDetent.Half
    }
}

@Composable
fun rememberSheetState(initial: SheetDetent = SheetDetent.Half): SheetState = remember { SheetState(initial) }

private const val HALF_SHARE = 0.5f
private val FlingVelocity = 700.dp

/** The sheet's handle row at its top (content may draw under it, e.g. the editor's cover photo). */
val SheetHandleArea = 24.dp
private val HandleArea = SheetHandleArea

/**
 * A draggable bottom sheet over a scrim, to be placed at the root of a screen (it fills its parent). It opens at
 * [SheetState.detent] (half or full), can be dragged between half, full and closed, flings to the next detent, takes
 * scrolling content's overscroll as a drag, grows to full when the keyboard opens, and keeps its content above the keyboard
 * and the navigation bar. A tap on the scrim, a drag down from half, the system's back (the platform's predictive back
 * runs on it) or a screen reader's dismiss action call [onDismiss]; the sheet then closes when the caller sets [visible]
 * to false (it also closes by that alone). [label] names the sheet for screen readers.
 */
@Composable
fun Sheet(
    visible: Boolean,
    onDismiss: () -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    state: SheetState = rememberSheetState(),
    content: @Composable ColumnScope.() -> Unit
) {
    var present by remember { mutableStateOf(visible) }
    LaunchedEffect(visible) { if (visible) present = true }
    if (!visible && !present) return
    val density = LocalDensity.current
    val colors = Dope.colors
    val shapes = Dope.shapes
    val motion = Dope.motion
    val scope = rememberCoroutineScope()
    val dismissLabel = stringResource(R.string.ui_dismiss)
    val dismissNow by rememberUpdatedState(onDismiss)
    val imeOpen = WindowInsets.ime.getBottom(density) > 0
    val statusTop = WindowInsets.statusBars.getTop(density).toFloat()
    val handleHeight = with(density) { HandleArea.toPx() }
    val flingThreshold = with(density) { FlingVelocity.toPx() }

    BoxWithConstraints(modifier.fillMaxSize()) {
        val height = constraints.maxHeight.toFloat()
        val full = statusTop.coerceAtMost(height)
        val half = (height * HALF_SHARE).coerceAtLeast(full)
        // The sheet's top edge from the container's top; below zero until the first layout puts it at the bottom.
        var top by remember { mutableFloatStateOf(-1f) }
        fun edge() = if (top < 0f) height else top
        var job by remember { mutableStateOf<Job?>(null) }

        fun animateTo(target: Float, then: () -> Unit = {}) {
            job?.cancel()
            job =
                scope.launch {
                    animate(edge(), target, animationSpec = motion.slow()) { value, _ -> top = value }
                    top = target
                    then()
                }
        }

        fun anchorOf(detent: SheetDetent) = if (detent == SheetDetent.Full) full else half

        fun requestDismiss() = animateTo(height) { dismissNow() }

        fun moveBy(delta: Float): Float {
            val next = (edge() + delta).coerceIn(full, height)
            val used = next - edge()
            top = next
            return used
        }

        fun settle(velocity: Float) {
            val anchors = floatArrayOf(full, half, height)
            val target =
                when {
                    velocity > flingThreshold -> anchors.firstOrNull { it > edge() + 1f } ?: height
                    velocity < -flingThreshold -> anchors.lastOrNull { it < edge() - 1f } ?: full
                    else -> anchors.minBy { abs(it - edge()) }
                }
            when (target) {
                height -> requestDismiss()

                else -> {
                    val detent = if (target == full) SheetDetent.Full else SheetDetent.Half
                    val changed = state.detent != detent
                    state.detent = detent
                    if (!changed) animateTo(target)
                }
            }
        }

        LaunchedEffect(visible, state.detent, height, full) {
            if (height <= 0f) return@LaunchedEffect
            if (top < 0f) top = height
            if (visible) {
                animateTo(anchorOf(state.detent))
            } else {
                animateTo(height) { present = false }
            }
        }
        LaunchedEffect(imeOpen) { if (imeOpen && state.detent == SheetDetent.Half) state.expand() }
        BackHandler(enabled = visible) { requestDismiss() }

        val connection =
            remember(height, full, half, flingThreshold) {
                object : NestedScrollConnection {
                    // A fling the sheet took before the content (it was between detents) is settled: the post-fling that
                    // follows reports what is left (nothing) and must not settle the same gesture again by distance.
                    var settledOnPreFling = false

                    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                        // Dragging up with the sheet below full: the sheet rises before the content scrolls.
                        val used = if (available.y < 0f) moveBy(available.y) else 0f
                        return Offset(0f, used)
                    }

                    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                        // The content is at its top and the finger still pulls down: the sheet follows.
                        val used = if (available.y > 0f) moveBy(available.y) else 0f
                        return Offset(0f, used)
                    }

                    override suspend fun onPreFling(available: Velocity): Velocity {
                        if (edge() <= full + 1f) return Velocity.Zero
                        settle(available.y)
                        settledOnPreFling = true
                        return available
                    }

                    override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
                        if (settledOnPreFling) {
                            settledOnPreFling = false
                            return Velocity.Zero
                        }
                        settle(available.y)
                        return available
                    }
                }
            }
        val dragState = rememberDraggableState { delta -> moveBy(delta) }
        val shape = RoundedCornerShape(topStart = shapes.radiusXl, topEnd = shapes.radiusXl)

        Box(
            Modifier
                .fillMaxSize()
                .drawBehind {
                    val shown = ((height - edge()) / (height - half).coerceAtLeast(1f)).coerceIn(0f, 1f)
                    drawRect(colors.scrim.copy(alpha = colors.scrim.alpha * shown))
                }
                .semantics {
                    role = Role.Button
                    contentDescription = dismissLabel
                }
                .clickable(
                    interactionSource = remember {
                        MutableInteractionSource()
                    },
                    indication = null
                ) { requestDismiss() }
        )
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .layout { measurable, c ->
                    val h = (height - edge()).roundToInt().coerceIn(0, c.maxHeight)
                    val placeable = measurable.measure(c.copy(minHeight = h, maxHeight = h))
                    layout(placeable.width, h) { placeable.place(0, 0) }
                }
                .clip(shape)
                .background(colors.popover, shape)
                .border(1.dp, colors.border, shape)
                .nestedScroll(connection)
                .draggable(dragState, Orientation.Vertical, onDragStopped = { velocity -> settle(velocity) })
                .semantics {
                    paneTitle = label
                    dismiss {
                        requestDismiss()
                        true
                    }
                }
        ) {
            Box(
                Modifier.fillMaxWidth().height(
                    with(density) {
                        handleHeight.toDp()
                    }
                ),
                contentAlignment = Alignment.Center
            ) {
                Box(Modifier.width(36.dp).height(4.dp).background(colors.border, shapes.md))
            }
            Column(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    // The camera's side in landscape is the cutout's (the sheet spans the window's width).
                    .windowInsetsPadding(
                        WindowInsets.ime.union(WindowInsets.navigationBars)
                            .union(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))
                    ),
                content = content
            )
        }
    }
}

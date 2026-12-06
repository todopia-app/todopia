package com.todopia.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** How long the thumb stays after the list stopped. */
private const val SCROLLBAR_LINGER_MS = 1_200L

private const val THUMB_ALPHA = 0.55f
private const val THUMB_ALPHA_DRAGGED = 0.9f
private val THUMB_W = 4.dp
private val THUMB_W_DRAGGED = 6.dp
private val THUMB_MIN_H = 40.dp
private val THUMB_INSET = 3.dp

/** The strip a finger grabs the thumb in (from the end), and the slack above and below the thumb. */
private val GRAB_W = 28.dp
private val GRAB_SLACK = 12.dp

/**
 * A fast-scroll thumb over the list of [state] that this element holds (owner 2026-11-24: "no scrollbar, hard to
 * scroll many tasks"): a thin pill at the end edge, shown while the list moves and a moment after, at the share of the
 * rows scrolled (the rows counted alike: a list's rows are of one height or near it). A finger on the shown thumb drags
 * it and the list follows; the touch is taken before the rows see it ([PointerEventPass.Initial]) only there, so
 * elsewhere, or while the thumb is hidden, the rows and their buttons at the edge get every touch.
 */
@Composable
fun Modifier.lazyListScrollbar(state: LazyListState): Modifier {
    val ink = Dope.colors.mutedForeground
    var dragging by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(state) {
        snapshotFlow { state.isScrollInProgress || dragging }.collect { moving ->
            if (moving) {
                shown = true
            } else {
                delay(SCROLLBAR_LINGER_MS)
                shown = false
            }
        }
    }
    val alpha by animateFloatAsState(if (shown) 1f else 0f, Dope.motion.fast(), label = "scrollbar")
    return this
        .pointerInput(state) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                if (!shown || down.position.x < size.width - GRAB_W.toPx()) return@awaitEachGesture
                val thumb = thumbOf(state, size.height.toFloat(), THUMB_MIN_H.toPx()) ?: return@awaitEachGesture
                val slack = GRAB_SLACK.toPx()
                if (down.position.y !in (thumb.top - slack)..(thumb.top + thumb.height + slack)) {
                    return@awaitEachGesture
                }
                down.consume()
                dragging = true
                val grab = down.position.y - thumb.top
                try {
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        change.consume()
                        if (!change.pressed) break
                        val track = size.height - thumb.height
                        val share = if (track > 0f) ((change.position.y - grab) / track).coerceIn(0f, 1f) else 0f
                        val info = state.layoutInfo
                        val target = (share * (info.totalItemsCount - info.visibleItemsInfo.size).coerceAtLeast(0))
                        scope.launch { state.scrollToItem(target.toInt()) }
                    }
                } finally {
                    dragging = false
                }
            }
        }
        .drawWithContent {
            drawContent()
            if (alpha == 0f) return@drawWithContent
            val thumb = thumbOf(state, size.height, THUMB_MIN_H.toPx()) ?: return@drawWithContent
            val w = (if (dragging) THUMB_W_DRAGGED else THUMB_W).toPx()
            val a = if (dragging) THUMB_ALPHA_DRAGGED else THUMB_ALPHA
            drawRoundRect(
                ink.copy(alpha = ink.alpha * alpha * a),
                Offset(size.width - w - THUMB_INSET.toPx(), thumb.top),
                Size(w, thumb.height),
                CornerRadius(w / 2)
            )
        }
}

/** The thumb's place in a track [trackH] px tall. */
internal class Thumb(val top: Float, val height: Float)

/** Where the thumb of [state] stands in a [trackH] px track, at least [minH] tall; null when every row fits. */
internal fun thumbOf(state: LazyListState, trackH: Float, minH: Float): Thumb? {
    val info = state.layoutInfo
    val items = info.visibleItemsInfo
    if (items.isEmpty()) return null
    val rowH = items.sumOf { it.size }.toFloat() / items.size
    return thumbAt(
        info.totalItemsCount,
        items.first().index,
        -items.first().offset.toFloat(),
        rowH,
        (info.viewportEndOffset - info.viewportStartOffset).toFloat(),
        trackH,
        minH
    )
}

/**
 * The thumb of a list of [total] rows of about [rowH] px whose row [first] starts [firstPast] px above a [viewportH]
 * px viewport, in a [trackH] px track: its height the share of rows seen (at least [minH]), its top the share scrolled.
 * Null when every row fits.
 */
internal fun thumbAt(
    total: Int,
    first: Int,
    firstPast: Float,
    rowH: Float,
    viewportH: Float,
    trackH: Float,
    minH: Float
): Thumb? {
    if (total == 0 || rowH <= 0f || trackH <= 0f) return null
    val seen = viewportH / rowH
    if (seen >= total) return null
    val passed = first + firstPast.coerceAtLeast(0f) / rowH
    val height = (trackH * seen / total).coerceIn(minOf(minH, trackH), trackH)
    val share = (passed / (total - seen)).coerceIn(0f, 1f)
    return Thumb(share * (trackH - height), height)
}

package com.todopia.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.keyframes
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope
import kotlin.math.min

private const val RING_UNITS = 14f
private const val RING_INSET = 1.5f
private const val RING_SIDE = 11f
private const val RING_STROKE = 1.75f
private const val RING_CHECK_STROKE = 1.6f
private const val RING_FILL_MS = 400
private const val RING_POP_MS = 280
private const val POP_SCALE = 1.35f
private val TRACK_STROKE = Stroke(RING_STROKE)
private val FILL_STROKE = Stroke(RING_STROKE, cap = StrokeCap.Round)

/**
 * A 14 dp progress ring (port of web/src/lib/ui/ProgressRing.svelte): the share [done] / [total], clockwise from 12 o'clock.
 * All done is closed: filled with the highlight and a check. A rounded square whose corner is half the theme's control
 * corner: a circle under a pill theme, a small square under a square one. Closing it while mounted pops it once and calls
 * [onClose]; a ring that mounts closed shows it still. [label] is its accessible name; the progress is its range info.
 */
@Composable
fun ProgressRing(
    done: Int,
    total: Int,
    label: String,
    modifier: Modifier = Modifier,
    size: Dp = 14.dp,
    onClose: (() -> Unit)? = null
) {
    val colors = Dope.colors
    val motion = Dope.motion
    val closed = total > 0 && done == total
    val share = if (total <= 0) 0f else (done.toFloat() / total).coerceIn(0f, 1f)
    val progress by animateFloatAsState(share, motion.spec(RING_FILL_MS), label = "ring progress")
    val filled by animateFloatAsState(if (closed) 1f else 0f, motion.base(), label = "ring fill")
    val pop = remember { Animatable(1f) }
    val wasClosed = remember { booleanArrayOf(closed) }
    val onCloseNow by rememberUpdatedState(onClose)
    LaunchedEffect(closed) {
        if (closed && !wasClosed[0]) {
            onCloseNow?.invoke()
            if (motion.enabled) {
                pop.animateTo(
                    1f,
                    keyframes {
                        durationMillis = RING_POP_MS
                        POP_SCALE at RING_POP_MS * 45 / 100
                    }
                )
            }
        }
        wasClosed[0] = closed
    }
    val track = colors.border
    val brand = colors.brand
    val onBrand = colors.brandForeground
    // Half the theme's control corner, in the 14-unit box (at most half the ring's side: a circle).
    val radius = min(Dope.shapes.radiusControl.value / size.value * RING_UNITS / 2f, RING_SIDE / 2f)
    val ring = remember(radius) { Path().also { buildRing(it, radius) } }
    val measure = remember(ring) { PathMeasure().also { it.setPath(ring, false) } }
    val segment = remember { Path() }
    Canvas(
        modifier
            .size(size)
            .graphicsLayer {
                scaleX = pop.value
                scaleY = pop.value
            }
            .semantics {
                contentDescription = label
                progressBarRangeInfo = ProgressBarRangeInfo(share, 0f..1f)
            }
    ) {
        val unit = this.size.minDimension / RING_UNITS
        scale(unit, pivot = Offset.Zero) {
            if (filled > 0f) drawPath(ring, brand.copy(alpha = brand.alpha * filled))
            drawPath(ring, track, style = TRACK_STROKE)
            if (progress > 0f) {
                segment.rewind()
                measure.getSegment(0f, measure.length * progress, segment, true)
                drawPath(segment, brand, style = FILL_STROKE)
            }
            if (filled > 0f) {
                val ink = onBrand.copy(alpha = onBrand.alpha * filled)
                drawLine(ink, Offset(4.4f, 7.2f), Offset(6.3f, 9f), RING_CHECK_STROKE, StrokeCap.Round)
                drawLine(ink, Offset(6.3f, 9f), Offset(9.7f, 5.3f), RING_CHECK_STROKE, StrokeCap.Round)
            }
        }
    }
}

/** The ring's outline from 12 o'clock (the top edge after the top-left corner), clockwise, in the 14-unit box. */
private fun buildRing(path: Path, radius: Float) {
    val left = RING_INSET
    val top = RING_INSET
    val right = RING_INSET + RING_SIDE
    val bottom = RING_INSET + RING_SIDE
    val d = radius * 2f
    path.rewind()
    path.moveTo(left + radius, top)
    path.lineTo(right - radius, top)
    path.arcTo(Rect(right - d, top, right, top + d), -90f, 90f, false)
    path.lineTo(right, bottom - radius)
    path.arcTo(Rect(right - d, bottom - d, right, bottom), 0f, 90f, false)
    path.lineTo(left + radius, bottom)
    path.arcTo(Rect(left, bottom - d, left + d, bottom), 90f, 90f, false)
    path.lineTo(left, top + radius)
    path.arcTo(Rect(left, top, left + d, top + d), 180f, 90f, false)
    path.close()
}

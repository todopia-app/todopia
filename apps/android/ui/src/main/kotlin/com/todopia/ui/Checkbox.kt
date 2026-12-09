package com.todopia.ui

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.inset
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.todopia.ui.moment.LocalMomentSink
import com.todopia.ui.moment.MOMENT_MS
import com.todopia.ui.moment.MomentRun
import com.todopia.ui.moment.MomentSink
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.DopeColors
import com.todopia.ui.theme.DopeMotion
import com.todopia.ui.theme.Priority
import com.todopia.ui.theme.ThemeMoment
import com.todopia.ui.theme.moment
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.sin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What a checked box shows: the check (done) or the cross (won't do, which never plays the completion moment). */
enum class CheckMark { Check, Cross }

/**
 * The checkbox's own moment's length: the burst's last ray ends within it, and a series' occurrence shows checked for it
 * (spec §8.4: at most 360 ms). A theme's moment over the page lives [MOMENT_MS], the web's.
 */
const val COMPLETE_MS = 340

private const val CHECK_DRAW_MS = 150
private const val BURST_MS = 300
private const val BURST_DELAY_MS = 40
private const val RAY_COUNT = 8
private const val RAY_FIRST_ANGLE = 22.5f
private const val RAY_STEP = 45f

// The check's polyline and the cross, in Feather's 24 x 24 box.
private const val UNITS = 24f
private val CHECK_POINTS = floatArrayOf(20f, 6f, 9f, 17f, 4f, 12f)
private val CROSS_POINTS = floatArrayOf(17f, 7f, 7f, 17f, 7f, 7f, 17f, 17f)
private val BURST_EASING = CubicBezierEasing(0.15f, 0.75f, 0.35f, 1f)

/**
 * A task's checkbox (port of web/src/lib/ui/Checkbox.svelte). Controlled: it always shows [checked], so a refused change
 * snaps back. [priority] colours the unchecked border (High red, Medium amber, Low blue, None muted) and nothing else:
 * semantics are the same for every priority. A checked box is the primary fill with a check; with [mark] = [CheckMark.Cross]
 * (won't do) it keeps its resting surface and shows a muted cross, described as "Won't do" (`R.string.ui_wont_do`).
 *
 * The completion moment plays on the rising edge of [checked] of a mounted box (never on one that mounts checked) and on
 * the rising edge of [celebrate] (a repeating series' occurrence: the box shows checked for the moment, then unchecked):
 * the check draws in 150 ms, the box springs, eight rays tinted with the priority and the brand burst; at most
 * [COMPLETE_MS]. A theme with a moment of its own (`ThemeId.moment`, the web's `--moment`: Christmas's snow, Paper's blot
 * ...) draws the check only and hands its moment to the [LocalMomentSink] (the app's `MomentLayer`, over the page), or
 * draws it in its own node when there is none. All of it is skipped when the system's animator scale is 0. [label] is the
 * accessible name; the touch target is 44 dp around the [boxSize] box.
 */
@Composable
fun Checkbox(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    priority: Priority = Priority.None,
    mark: CheckMark = CheckMark.Check,
    celebrate: Boolean = false,
    enabled: Boolean = true,
    boxSize: Dp = 18.dp
) {
    val colors = Dope.colors
    val shapes = Dope.shapes
    val motion = Dope.motion
    val resources = LocalResources.current
    val cross = mark == CheckMark.Cross
    val box = remember { CheckboxMotion() }
    val scope = rememberCoroutineScope()
    val moment = Dope.theme.moment
    val sink = LocalMomentSink.current
    val density = LocalDensity.current
    val shown = checked || box.flashing
    val tone = colors.priorityTone(priority)
    val fill = if (shown && !cross) colors.primary else colors.input
    val border = when {
        shown && cross -> colors.mutedForeground
        shown -> colors.primary
        else -> tone
    }
    // After the commit, never during a composition that may be dropped: the colours and the moment follow the inputs.
    SideEffect {
        box.theme(moment, sink, colors, with(density) { boxSize.toPx() }, with(density) { shapes.radiusCheck.toPx() })
        box.update(checked, celebrate, cross, fill, border, motion, scope)
    }
    val checkInk = colors.primaryForeground
    val crossInk = colors.mutedForeground
    val rayEven = if (priority == Priority.None) colors.primary else tone
    val rayOdd = colors.brand
    val corner = shapes.radiusCheck
    val target = if (boxSize > TouchTarget) boxSize else TouchTarget

    // One node: the box is drawn centred in the touch target (no child to lay out per checkbox).
    Box(
        modifier
            .size(target)
            .toggleable(
                value = checked,
                interactionSource = null,
                indication = null,
                enabled = enabled,
                role = Role.Checkbox,
                onValueChange = onCheckedChange
            )
            .semantics {
                contentDescription = label
                if (cross && checked) stateDescription = resources.getString(R.string.ui_wont_do)
            }
            .onPlaced(box.onPlaced)
            .drawBehind {
                val side = boxSize.toPx()
                inset((size.width - side) / 2f, (size.height - side) / 2f) {
                    // The spring scales the drawing (no layer of its own per checkbox).
                    scale(box.spring) {
                        drawBox(box.fill, box.border, corner.toPx())
                        if (shown && cross) drawMark(CROSS_POINTS, crossInk, 1f, continuous = false)
                        if (shown && !cross) drawMark(CHECK_POINTS, checkInk, box.draw, continuous = true)
                        val t = box.burst
                        if (t > 0f && t < 1f) drawRays(t, rayEven, rayOdd)
                    }
                }
                // A theme's moment drawn here only without a moment layer above (previews, a screen without one).
                val local = box.local
                val ms = box.localMs
                if (local != null && ms >= 0f) translate(size.width / 2f, size.height / 2f) { with(local) { draw(ms) } }
            }
    )
}

/**
 * A checkbox's motion, one object per box: the fill and border colours (animated on a change of either, as
 * `animateColorAsState` would, interpolated in Oklab) and the completion moment (the check's draw, the spring, the
 * burst). Values that move per frame are float states read in the draw phase only; animations run in the box's
 * composition scope and only when an input changes, so a box that mounts and rests launches nothing.
 */
@Stable
private class CheckboxMotion {
    /** A series' occurrence completing: the box shows checked for the moment while `checked` stays false. */
    var flashing by mutableStateOf(false)
        private set

    private val drawState = mutableFloatStateOf(1f)
    private val springState = mutableFloatStateOf(1f)
    private val burstState = mutableFloatStateOf(0f)
    private val colorState = mutableFloatStateOf(1f)
    private val localState = mutableFloatStateOf(-1f)

    /** The theme's moment drawn in the box's own node (no moment layer), and its time (ms; -1: none). */
    var local: MomentRun? = null
        private set
    val localMs: Float get() = localState.floatValue

    private var moment = ThemeMoment.Rays
    private var sink: MomentSink? = null
    private var colors: DopeColors? = null
    private var sidePx = 0f
    private var cornerPx = 0f
    private var coordinates: LayoutCoordinates? = null
    private var localJob: Job? = null

    /** Where the box is (its touch target, centred on it): a theme's moment starts at its centre. */
    val onPlaced: (LayoutCoordinates) -> Unit = { coordinates = it }

    val draw: Float get() = drawState.floatValue
    val spring: Float get() = springState.floatValue
    val burst: Float get() = burstState.floatValue

    private var fillFrom = Color.Unspecified
    private var fillTo = Color.Unspecified
    private var borderFrom = Color.Unspecified
    private var borderTo = Color.Unspecified

    val fill: Color get() = colorState.floatValue.let { if (it >= 1f) fillTo else lerp(fillFrom, fillTo, it) }
    val border: Color get() = colorState.floatValue.let { if (it >= 1f) borderTo else lerp(borderFrom, borderTo, it) }

    private var wasChecked: Boolean? = null
    private var wasCelebrating = false
    private var wasCross = false
    private var colorJob: Job? = null
    private var momentJob: Job? = null

    /** The theme's moment and what it is drawn with, current at each commit. */
    fun theme(moment: ThemeMoment, sink: MomentSink?, colors: DopeColors, sidePx: Float, cornerPx: Float) {
        this.moment = moment
        this.sink = sink
        this.colors = colors
        this.sidePx = sidePx
        this.cornerPx = cornerPx
    }

    fun update(
        checked: Boolean,
        celebrate: Boolean,
        cross: Boolean,
        fill: Color,
        border: Color,
        motion: DopeMotion,
        scope: CoroutineScope
    ) {
        updateColors(fill, border, motion, scope)
        if (checked == wasChecked && celebrate == wasCelebrating && cross == wasCross) return
        val rose = !cross && ((checked && wasChecked == false) || (celebrate && !wasCelebrating))
        val unchecked = !checked && wasChecked == true
        wasChecked = checked
        wasCelebrating = celebrate
        wasCross = cross
        // A new input ends a moment under way (it never finishes: no step of it runs after its cancellation).
        momentJob?.cancel()
        momentJob = null
        localJob?.cancel()
        localJob = null
        localState.floatValue = -1f
        rest()
        if (rose && !unchecked) {
            flashing = !checked
            val themed = moment != ThemeMoment.Rays
            if (themed && motion.enabled) startThemed(scope)
            momentJob = scope.launch {
                when {
                    !motion.enabled -> delay(COMPLETE_MS.toLong())
                    themed -> playCheck()
                    else -> playMoment()
                }
                rest()
            }
        }
    }

    /** Hands the theme's moment to the layer over the page, or plays it in the box's own node without one. */
    private fun startThemed(scope: CoroutineScope) {
        val palette = colors ?: return
        val at = coordinates?.takeIf { it.isAttached }
        val layer = sink
        if (layer != null && at != null) {
            val centre = at.localToWindow(Offset(at.size.width / 2f, at.size.height / 2f))
            layer.play(moment, centre, sidePx, cornerPx, palette)
            return
        }
        val run = (local ?: MomentRun().also { local = it })
        run.set(moment, sidePx, cornerPx, palette)
        localJob = scope.launch {
            animate(0f, MOMENT_MS.toFloat(), animationSpec = tween(MOMENT_MS, easing = LinearEasing)) { value, _ ->
                localState.floatValue = value
            }
            localState.floatValue = -1f
        }
    }

    /** A theme's moment replaces the rays and the spring: the check draws, the box shows checked for the moment.
     * Christmas's snowball delays the check draw until impact (175 ms) and presses the box inward at 185 ms. */
    private suspend fun playCheck() {
        coroutineScope {
            if (moment == ThemeMoment.Snowball) {
                launch {
                    drawState.floatValue = 0f
                    animate(
                        0f,
                        1f,
                        animationSpec = tween(
                            SNOWBALL_DRAW_MS,
                            delayMillis = SNOWBALL_DRAW_DELAY_MS,
                            easing = FastOutSlowInEasing
                        )
                    ) { value, _ -> drawState.floatValue = value }
                }
                launch {
                    delay(SNOWBALL_HIT_MS)
                    animate(
                        1f,
                        1f,
                        animationSpec = keyframes {
                            durationMillis = SNOWBALL_PRESS_MS
                            0.8f at 70 using SNOWBALL_PRESS_EASING
                            1.11f at 180 using SNOWBALL_PRESS_EASING
                            0.97f at 255 using SNOWBALL_PRESS_EASING
                            1f at SNOWBALL_PRESS_MS
                        }
                    ) { value, _ -> springState.floatValue = value }
                }
                delay(MOMENT_MS.toLong())
            } else {
                launch {
                    drawState.floatValue = 0f
                    animate(
                        0f,
                        1f,
                        animationSpec = tween(CHECK_DRAW_MS, delayMillis = BURST_DELAY_MS, easing = FastOutSlowInEasing)
                    ) { value, _ -> drawState.floatValue = value }
                }
                delay(COMPLETE_MS.toLong())
            }
        }
    }

    /** The first colours are taken as they are; a later change animates from the colours on screen. */
    private fun updateColors(fill: Color, border: Color, motion: DopeMotion, scope: CoroutineScope) {
        if (fillTo == Color.Unspecified) {
            fillTo = fill
            borderTo = border
            return
        }
        if (fill == fillTo && border == borderTo) return
        fillFrom = this.fill
        borderFrom = this.border
        fillTo = fill
        borderTo = border
        colorJob?.cancel()
        colorState.floatValue = 0f
        colorJob = scope.launch {
            animate(0f, 1f, animationSpec = motion.fast()) { value, _ -> colorState.floatValue = value }
        }
    }

    private fun rest() {
        flashing = false
        drawState.floatValue = 1f
        springState.floatValue = 1f
        burstState.floatValue = 0f
    }

    /** Runs the moment's three motions together; returns when the last has ended. */
    private suspend fun playMoment() {
        coroutineScope {
            launch {
                drawState.floatValue = 0f
                animate(
                    0f,
                    1f,
                    animationSpec = tween(CHECK_DRAW_MS, delayMillis = BURST_DELAY_MS, easing = FastOutSlowInEasing)
                ) { value, _ -> drawState.floatValue = value }
            }
            launch {
                animate(
                    1f,
                    1f,
                    animationSpec = keyframes {
                        durationMillis = COMPLETE_MS
                        0.8f at 60 using FastOutSlowInEasing
                        1.2f at 170 using FastOutSlowInEasing
                        0.95f at 245 using FastOutSlowInEasing
                        1.03f at 300 using FastOutSlowInEasing
                        1f at COMPLETE_MS
                    }
                ) { value, _ -> springState.floatValue = value }
            }
            launch {
                burstState.floatValue = BURST_START
                animate(
                    BURST_START,
                    1f,
                    animationSpec = tween(BURST_MS, delayMillis = BURST_DELAY_MS, easing = BURST_EASING)
                ) { value, _ -> burstState.floatValue = value }
            }
        }
    }

    private companion object {
        /** Just above 0: the rays draw from the first frame of the burst's delay on (`0 < t`). */
        const val BURST_START = 0.0001f
        const val SNOWBALL_HIT_MS = 185L
        const val SNOWBALL_DRAW_DELAY_MS = 175
        const val SNOWBALL_DRAW_MS = 165
        const val SNOWBALL_PRESS_MS = 320
        val SNOWBALL_PRESS_EASING = CubicBezierEasing(0.2f, 0.8f, 0.3f, 1f)
    }
}

private fun DrawScope.drawBox(fill: Color, border: Color, corner: Float) {
    val stroke = size.minDimension / 12f
    val radius = min(corner, size.minDimension / 2f)
    drawRoundRect(fill, cornerRadius = CornerRadius(radius))
    val inset = stroke / 2f
    drawRoundRect(
        border,
        topLeft = Offset(inset, inset),
        size = Size(size.width - stroke, size.height - stroke),
        cornerRadius = CornerRadius((radius - inset).coerceAtLeast(0f)),
        style = Stroke(stroke)
    )
}

/**
 * A polyline of [points] (24-unit coordinates, inset a sixth of the box like the web's mark), drawn up to [progress] of its
 * length; the stroke is 3 units, the web's.
 */
private fun DrawScope.drawMark(points: FloatArray, ink: Color, progress: Float, continuous: Boolean) {
    val side = size.minDimension
    val unit = side * 2f / 3f / UNITS
    val origin = side / 6f
    val width = 3f * unit
    if (continuous) {
        // One polyline: each segment drawn up to its share of [progress] of the whole length.
        for (segment in 0 until points.size / 2 - 1) {
            val share = segmentShare(points, progress, segment)
            if (share <= 0f) break
            val i = segment * 2
            val a = Offset(origin + points[i] * unit, origin + points[i + 1] * unit)
            val b = Offset(origin + points[i + 2] * unit, origin + points[i + 3] * unit)
            drawLine(ink, a, a + (b - a) * share, width, StrokeCap.Round)
        }
    } else {
        var i = 0
        while (i < points.size) {
            val a = Offset(origin + points[i] * unit, origin + points[i + 1] * unit)
            val b = Offset(origin + points[i + 2] * unit, origin + points[i + 3] * unit)
            drawLine(ink, a, b, width, StrokeCap.Round)
            i += 4
        }
    }
}

/**
 * How much of [segment] (0-based) of the polyline [points] is drawn when [progress] of its whole length is (0..1). Lengths
 * are in the points' own units, so the share does not depend on the box's size or the screen's density.
 */
internal fun segmentShare(points: FloatArray, progress: Float, segment: Int): Float {
    var before = 0f
    for (s in 0 until segment) before += segmentLength(points, s)
    val length = segmentLength(points, segment)
    val drawn = polylineLength(points) * progress - before
    return if (length <= 0f) 1f else (drawn / length).coerceIn(0f, 1f)
}

private fun segmentLength(points: FloatArray, segment: Int): Float {
    val i = segment * 2
    return hypot(points[i + 2] - points[i], points[i + 3] - points[i + 1])
}

private fun polylineLength(points: FloatArray): Float {
    var total = 0f
    for (s in 0 until points.size / 2 - 1) total += segmentLength(points, s)
    return total
}

/** The check's polyline (Feather's, 24 units), for tests of its drawing. */
internal val CHECK_POLYLINE: FloatArray get() = CHECK_POINTS

/** Eight rays around the box, alternating two inks; [t] runs 0..1 and each ray travels out, shortens and fades. */
private fun DrawScope.drawRays(t: Float, even: Color, odd: Color) {
    val k = size.minDimension / 18f
    val distance = (10f + 11f * t) * k
    val length = 6f * (1f - 0.8f * t) * k
    val centre = Offset(size.width / 2f, size.height / 2f)
    for (i in 0 until RAY_COUNT) {
        val angle = Math.toRadians((RAY_FIRST_ANGLE + RAY_STEP * i).toDouble())
        val direction = Offset(sin(angle).toFloat(), -cos(angle).toFloat())
        val middle = centre + direction * distance
        val half = direction * (length / 2f)
        drawLine(
            color = (if (i % 2 == 0) even else odd).copy(alpha = 1f - t),
            start = middle - half,
            end = middle + half,
            strokeWidth = 2f * k,
            cap = StrokeCap.Round
        )
    }
}

// Port of web/src/lib/ui/moments.ts and moments.css: each theme's completion moment, its shapes, keyframes and timings.
@file:Suppress("MagicNumber")

package com.todopia.ui.moment

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.PathParser
import com.todopia.ui.theme.DopeColors
import com.todopia.ui.theme.ThemeMoment
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/** How long a theme's moment lives (ms): the web's layer is removed after `COMPLETE_MS`, whatever is still moving. */
const val MOMENT_MS = 540

/** The web's box (px) the moments are drawn for: a box of another size scales them (`scale = side / 18`). */
private const val BOX = 18f

/**
 * One playing moment: what it is, where, at what size and in which colours. Set once when it starts (paths that depend on
 * the box's corner and brushes are made then), then drawn every frame with no allocation. Main thread only.
 */
internal class MomentRun {
    var moment = ThemeMoment.Rays
        private set

    /** The box's centre in the drawing layer's coordinates (px). */
    var x = 0f
    var y = 0f

    /** Pixels per web pixel: the box's side over 18. */
    var unit = 1f
        private set

    /** The first frame's time (ns), or -1 before it. */
    var startNanos = -1L

    private var brand = Color.Unspecified
    private var foreground = Color.Unspecified
    private var background = Color.Unspecified
    private var muted = Color.Unspecified
    private var input = Color.Unspecified
    private var red = Color.Unspecified
    private var tint80 = Color.Unspecified
    private var tint45 = Color.Unspecified
    private var tint75 = Color.Unspecified

    /** The box's corner in web pixels (Christmas's snowball, Olive's jar and OLED's hole take it). */
    private var corner = 0f
    private var boxPath: Path? = null
    private var brush: Brush? = null
    private var glowBrush: Brush? = null
    private var snowballStartX = -24f

    fun set(moment: ThemeMoment, sidePx: Float, cornerPx: Float, colors: DopeColors) {
        this.moment = moment
        unit = sidePx / BOX
        startNanos = -1L
        brand = colors.brand
        foreground = colors.foreground
        background = colors.background
        muted = colors.mutedForeground
        input = colors.input
        red = colors.hues.red.ink
        // `color-mix(in oklch, var(--brand) N%, white)`: with white's missing hue, OKLCH and Oklab mixes agree.
        tint80 = lerp(Color.White, brand, 0.8f)
        tint45 = lerp(Color.White, brand, 0.45f)
        tint75 = lerp(Color.White, brand, 0.75f)
        corner = min(cornerPx / unit, BOX / 2)
        boxPath = null
        brush = null
        glowBrush = null
        when (moment) {
            ThemeMoment.Snowball -> {
                snowballStartX = if (snowballParity) -24f else 22f
                snowballParity = !snowballParity
                boxPath = roundRectPath(-9f, -9f, BOX, corner)
                brush = Brush.radialGradient(
                    0f to Color.White,
                    0.68f to SNOWBALL_MID,
                    1f to SNOWBALL_EDGE,
                    center = Offset(-2.1f, -2.5f),
                    radius = 9.5f
                )
            }

            ThemeMoment.Glow -> brush = Brush.radialGradient(
                0f to brand.copy(alpha = 0.8f),
                0.5f to brand.copy(alpha = 0.35f),
                1f to brand.copy(alpha = 0f),
                center = Offset.Zero,
                radius = 26f
            )

            ThemeMoment.Meteor -> {
                brush = Brush.linearGradient(
                    0f to brand.copy(alpha = 0f),
                    0.6f to brand,
                    1f to Color.White,
                    start = Offset(-29f, 0f),
                    end = Offset(-3f, 0f)
                )
                glowBrush = Brush.radialGradient(
                    0f to brand,
                    0.4f to brand,
                    1f to brand.copy(alpha = 0f),
                    center = Offset(-4f, -26f),
                    radius = 8f
                )
            }

            ThemeMoment.Fill -> {
                brush = Brush.linearGradient(
                    0f to OIL_TOP,
                    1f to OIL_BOTTOM,
                    start = Offset(0f, 7.8f),
                    end = Offset(0f, 30f)
                )
                boxPath = roundRectPath(0.75f, 0.75f, 16.5f, corner)
            }

            ThemeMoment.Fireflies -> glowBrush = Brush.radialGradient(
                0f to FIREFLY_GLOW,
                0.35f to FIREFLY_GLOW,
                1f to FIREFLY_GLOW.copy(alpha = 0f),
                center = Offset.Zero,
                radius = 8f
            )

            ThemeMoment.Glitch -> boxPath = roundRectPath(-9f, -9f, BOX, corner)

            else -> Unit
        }
    }

    /** Draws the moment [ms] after its start, centred on the current origin (the box's centre), in pixels. */
    fun DrawScope.draw(ms: Float) {
        if (ms < 0f || ms > MOMENT_MS) return
        scale(unit, unit, Offset.Zero) {
            when (moment) {
                ThemeMoment.Snowball -> snowball(ms)
                ThemeMoment.Blot -> blot(ms)
                ThemeMoment.Sparkle -> sparkle(ms)
                ThemeMoment.Petals -> petals(ms)
                ThemeMoment.Leaves -> leaves(ms)
                ThemeMoment.Glow -> glow(ms)
                ThemeMoment.Compass -> compass(ms)
                ThemeMoment.Latte -> latte(ms)
                ThemeMoment.Fill -> fill(ms)
                ThemeMoment.Meteor -> meteor(ms)
                ThemeMoment.Ghost -> ghost(ms)
                ThemeMoment.Fireflies -> fireflies(ms)
                ThemeMoment.Glitch -> glitch(ms)
                ThemeMoment.Rays -> Unit
            }
        }
    }

    // A hand-packed snowball arcs away from the viewer into the box over 185 ms (an unchecked cover hides the check
    // until impact), then bursts into a powdery ring, twelve organic snow chunks and a brief frost rim (Christmas).
    private fun DrawScope.snowball(ms: Float) {
        val box = boxPath ?: return
        if (ms < SNOWBALL_HIT_MS) {
            val t = (ms / SNOWBALL_HIT_MS).coerceIn(0f, 1f)
            val coverAlpha = if (t < 0.96f) 1f else (1f - t) / 0.04f
            drawPath(box, input, coverAlpha)
            drawPath(box, muted, coverAlpha, RIM_STROKE)
            val ballAlpha = if (t < 0.99f) min(1f, t * 4.5f) else 0f
            val ballBrush = brush ?: return
            val x = snowballStartX * (1f - t).pow(1.2f)
            val y = 26f * (1f - t) - 34f * sin(t * PI).toFloat()
            val s = 2.05f - 1.38f * t.pow(0.85f)
            withTransform({
                translate(x, y)
                rotate(220f * t, Offset.Zero)
                scale(s, s, Offset.Zero)
            }) {
                drawPath(Paths.snowball, ballBrush, ballAlpha)
                drawCircle(Color.White, 1.4f, Offset(-1.8f, -2.1f), ballAlpha * 0.9f)
                drawCircle(SNOWBALL_DIMPLE, 0.9f, Offset(2.2f, 1.8f), ballAlpha * 0.45f)
            }
            return
        }
        val ringP = progress(ms, SNOWBALL_HIT_MS, 260f)
        if (ringP != null) {
            val e = EASE_OUT.transform(ringP)
            val r = 11f * (0.45f + 1.2f * e)
            val alpha = 0.92f * (1f - e)
            drawCircle(SNOWBALL_GLOW, r, Offset.Zero, alpha * 0.5f, RING_HALO_STROKE)
            drawCircle(Color.White, r, Offset.Zero, alpha * 0.85f, RING_STROKE)
        }
        for (i in 0 until SNOWBALL_CHUNK_COUNT) {
            val base = i * 6
            val life = SNOWBALL_CHUNKS[base + 3]
            val p = progress(ms, SNOWBALL_HIT_MS, life) ?: continue
            val drag = 1f - (1f - p).pow(2.2f)
            val tx = SNOWBALL_CHUNKS[base] * drag
            val ty = SNOWBALL_CHUNKS[base + 1] * drag + 16f * p * p
            val s = (SNOWBALL_CHUNKS[base + 2] / 7f) * (1f - 0.5f * p)
            val alpha = 1f - p * p
            val path = when (SNOWBALL_CHUNKS[base + 4].toInt()) {
                0 -> Paths.chunk0
                1 -> Paths.chunk1
                else -> Paths.chunk2
            }
            val fill = if (SNOWBALL_CHUNKS[base + 5] > 0.5f) SNOWBALL_ICE else Color.White
            withTransform({
                translate(tx, ty)
                rotate(160f * p, Offset.Zero)
                scale(s, s, Offset.Zero)
            }) {
                drawPath(path, fill, alpha)
            }
        }
        val frostP = progress(ms, SNOWBALL_HIT_MS, 355f)
        if (frostP != null) {
            val s = kf(frostP, AT_FROST, FROST_SCALE, EASE_OUT)
            val alpha = kf(frostP, AT_FROST, FROST_OPACITY, EASE_OUT)
            scale(s, s, Offset.Zero) {
                drawPath(box, SNOWBALL_GLOW, alpha * 0.5f, RING_HALO_STROKE)
                drawPath(box, Color.White, alpha, RIM_STROKE)
            }
        }
    }

    // An ink blot spreads from under the box, breathes and fades; drops fly out (Paper). Its hole keeps the box crisp.
    private fun DrawScope.blot(ms: Float) {
        val p = progress(ms, 0f, 520f)
        if (p != null) {
            val s = kf(p, AT_BLOT, BLOT_SCALE, EASE_INK)
            withTransform({
                rotate(kf(p, AT_BLOT, BLOT_TURN, EASE_INK), Offset.Zero)
                scale(s, s, Offset.Zero)
            }) {
                clipPath(Paths.hole3, ClipOp.Difference) {
                    translate(-20f, -20f) {
                        drawPath(Paths.blob, brand, kf(p, AT_BLOT_OPACITY, BLOT_OPACITY, EASE_INK))
                    }
                }
            }
        }
        for (i in DROPS.indices step 4) {
            val q = progress(ms, DROPS[i + 3], 480f) ?: continue
            val k = kf(q, AT_DROP, DROP_MOVE, EASE_INK)
            val s = 0.3f + (DROPS[i + 2] - 0.3f) * k
            drawCircle(brand, 2f * s, Offset(DROPS[i] * k, DROPS[i + 1] * k), kf(q, AT_DROP, DROP_OPACITY, EASE_INK))
        }
    }

    // Stars twinkle around the box, one after another, in a light tint of the brand (Ann).
    private fun DrawScope.sparkle(ms: Float) {
        for (i in STARS.indices step 4) {
            val p = progress(ms, STARS[i + 3], 420f) ?: continue
            val s = STARS[i + 2] * kf(p, AT_TWINKLE, TWINKLE_SCALE, EASE_IN_OUT) * 1.1f
            withTransform({
                translate(STARS[i], STARS[i + 1])
                rotate(kf(p, AT_TWINKLE, TWINKLE_TURN, EASE_IN_OUT), Offset.Zero)
                scale(s, s, Offset.Zero)
            }) {
                drawPath(Paths.star, tint80, kf(p, AT_TWINKLE, TWINKLE_OPACITY, EASE_IN_OUT))
            }
        }
    }

    // A gust carries sakura petals past the box, left to right, turning (Sakura).
    private fun DrawScope.petals(ms: Float) {
        for (i in PETALS.indices step 4) {
            val p = progress(ms, PETALS[i + 3], 480f) ?: continue
            val e = EASE_WIND.transform(p)
            val alpha = kf(p, AT_PETAL_OPACITY, PETAL_OPACITY, EASE_WIND)
            withTransform({
                translate(-30f + 64f * e, PETALS[i] + (PETALS[i + 1] - PETALS[i]) * e)
                rotate(PETALS[i + 2] * e, Offset.Zero)
            }) {
                drawPath(Paths.petal, tint45, alpha)
                drawPath(Paths.petalVein, tint75, alpha, VEIN_STROKE)
            }
        }
    }

    // Mint leaves spin out from the box and drift (Mint).
    private fun DrawScope.leaves(ms: Float) {
        for (i in LEAVES.indices step 4) {
            val p = progress(ms, LEAVES[i + 3], 450f) ?: continue
            val x = LEAVES[i]
            val y = LEAVES[i + 1]
            val alpha = kf(p, AT_LEAF_OPACITY, LEAF_OPACITY, EASE_PUFF)
            withTransform({
                translate(
                    x * kf(p, AT_LEAF, LEAF_X, EASE_PUFF),
                    y * kf(p, AT_LEAF, LEAF_Y, EASE_PUFF) + kf(p, AT_LEAF, LEAF_DROP, EASE_PUFF)
                )
                rotate(LEAVES[i + 2] * kf(p, AT_LEAF, LEAF_TURN, EASE_PUFF), Offset.Zero)
                val s = kf(p, AT_LEAF, LEAF_SCALE, EASE_PUFF) * 1.3f
                scale(s, s, Offset.Zero)
            }) {
                drawPath(Paths.leaf, tint80, alpha)
                drawPath(Paths.leafVein, brand, alpha, VEIN_STROKE)
            }
        }
    }

    // A calm glow of the brand wells up around the box and fades in place (Lavender); its hole keeps the box crisp.
    private fun DrawScope.glow(ms: Float) {
        val p = progress(ms, 0f, 520f) ?: return
        val b = brush ?: return
        clipPath(Paths.hole5, ClipOp.Difference) {
            drawRoundRect(
                b,
                Offset(-26f, -26f),
                Size(52f, 52f),
                CornerRadius(16f),
                kf(p, AT_GLOW, GLOW_OPACITY, EASE_OUT)
            )
        }
    }

    // A compass dial turns around the box and settles north up with a damped swing (Nordic).
    private fun DrawScope.compass(ms: Float) {
        val p = progress(ms, 0f, 540f) ?: return
        val alpha = kf(p, AT_DIAL_OPACITY, DIAL_OPACITY, EASE_INK)
        val s = kf(p, AT_DIAL, DIAL_SCALE, EASE_INK)
        withTransform({
            rotate(kf(p, AT_DIAL, DIAL_TURN, EASE_INK), Offset.Zero)
            scale(s, s, Offset.Zero)
            translate(-20f, -20f)
        }) {
            drawCircle(muted, 17.6f, Offset(20f, 20f), alpha, DIAL_RING)
            for (i in DIAL_TICKS.indices step 4) {
                val cardinal = i / 4 % 3 == 0
                drawLine(
                    if (i == 0) red else muted,
                    Offset(DIAL_TICKS[i], DIAL_TICKS[i + 1]),
                    Offset(DIAL_TICKS[i + 2], DIAL_TICKS[i + 3]),
                    if (cardinal) 1.4f else 0.7f,
                    alpha = alpha
                )
            }
            drawPath(Paths.north, red, alpha, NORTH_STROKE)
        }
    }

    // A milk-foam heart is poured under the box, swells and fades (Espresso); its hole keeps the box crisp.
    private fun DrawScope.latte(ms: Float) {
        val p = progress(ms, 0f, 540f) ?: return
        val s = kf(p, AT_LATTE, LATTE_SCALE, EASE_INK)
        val alpha = kf(p, AT_LATTE_OPACITY, LATTE_OPACITY, EASE_INK)
        scale(s, s, Offset.Zero) {
            clipPath(Paths.hole3, ClipOp.Difference) {
                translate(-20f, -20f) {
                    drawPath(Paths.heart, foreground, alpha)
                    drawPath(Paths.heart, brand, alpha, LATTE_EDGE)
                }
            }
        }
    }

    // The box fills with golden oil behind a moving wave, sloshes once and settles; then the oil leaves (Olive).
    private fun DrawScope.fill(ms: Float) {
        if (ms > 460f) return
        val jar = boxPath ?: return
        val oil = brush ?: return
        val alpha = kf(ms / 460f, AT_FILL_OUT, FILL_OUT, EASE)
        val rise = 12f - 24f * EASE_RISE.transform(min(1f, ms / 200f))
        val tilt = if (ms < 160f) 0f else kf(min(1f, (ms - 160f) / 300f), AT_TILT, TILT, EASE_IN_OUT)
        val wave = 18f * (ms % 250f) / 250f
        translate(-9f, -9f) {
            clipPath(jar) {
                drawRect(input, Offset.Zero, Size(BOX, BOX), alpha)
                rotate(tilt, Offset(9f, 9f)) {
                    translate(wave, rise) {
                        drawPath(Paths.oil, oil, alpha)
                        drawPath(Paths.wave, OIL_SHINE, alpha * 0.8f, SHINE_STROKE)
                    }
                }
            }
            drawPath(jar, muted, alpha, RIM_STROKE)
        }
    }

    // A shooting star streaks past above the box with a glowing tail (Midnight).
    private fun DrawScope.meteor(ms: Float) {
        val p = progress(ms, 0f, 420f) ?: return
        val tail = brush ?: return
        val glow = glowBrush ?: return
        val e = EASE_STREAK.transform(p)
        val alpha = kf(p, AT_METEOR_OPACITY, METEOR_OPACITY, EASE_STREAK)
        translate(52f * e, 30f * e) {
            rotate(30f, Offset(-3f, -26f)) {
                drawRoundRect(tail, Offset(-29f, -27f), Size(26f, 2f), CornerRadius(1f), alpha)
                drawCircle(glow, 8f, Offset(-4f, -26f), alpha)
                drawCircle(Color.White, 3f, Offset(-4f, -26f), alpha)
            }
        }
    }

    // A little ghost rises out of the box, sways and fades (Halloween).
    private fun DrawScope.ghost(ms: Float) {
        val p = progress(ms, 0f, 540f) ?: return
        val alpha = kf(p, AT_GHOST_OPACITY, GHOST_OPACITY, EASE_OUT)
        withTransform({
            translate(0f, kf(p, AT_GHOST, GHOST_RISE, EASE_OUT))
            rotate(kf(p, AT_GHOST, GHOST_SWAY, EASE_OUT), Offset(0f, -2f))
            val s = kf(p, AT_GHOST, GHOST_SCALE, EASE_OUT)
            scale(s, s, Offset(0f, -2f))
            translate(-7f, -10.75f)
            scale(0.875f, 0.875f, Offset.Zero)
        }) {
            drawPath(Paths.ghost, foreground, alpha)
            drawPath(Paths.ghost, background, alpha, GHOST_EDGE)
            drawOval(background, Offset(4.5f, 6.4f), Size(2.2f, 3.2f), alpha)
            drawOval(background, Offset(9.3f, 6.4f), Size(2.2f, 3.2f), alpha)
            drawOval(background, Offset(6.8f, 10.4f), Size(2.4f, 3.2f), alpha)
        }
    }

    // Fireflies rise from the box, blinking their soft light (Forest): a firefly's own yellow-green, not a theme's.
    private fun DrawScope.fireflies(ms: Float) {
        val glow = glowBrush ?: return
        for (i in FIREFLIES.indices step 3) {
            val p = progress(ms, FIREFLIES[i + 2], 440f) ?: continue
            val k = kf(p, AT_FIREFLY, FIREFLY_MOVE, EASE_OUT)
            val alpha = kf(p, AT_FIREFLY_OPACITY, FIREFLY_OPACITY, EASE_OUT)
            translate(FIREFLIES[i] * k, FIREFLIES[i + 1] * k) {
                drawCircle(glow, 8f, Offset.Zero, alpha)
                drawCircle(FIREFLY, 2f, Offset.Zero, alpha)
            }
        }
    }

    // The box glitches: cyan and magenta copies jump out to its sides in hard steps and snap back (OLED).
    private fun DrawScope.glitch(ms: Float) {
        val p = progress(ms, 0f, 320f) ?: return
        val hole = boxPath ?: return
        val r = CornerRadius(corner)
        clipPath(hole, ClipOp.Difference) {
            val cx = kf(p, AT_GLITCH, GLITCH_X, STEPS)
            val cy = kf(p, AT_GLITCH, GLITCH_Y, STEPS)
            val alpha = kf(p, AT_GLITCH, GLITCH_OPACITY, STEPS)
            drawRoundRect(GLITCH_CYAN, Offset(-9f + cx, -9f + cy), Size(BOX, BOX), r, alpha = alpha)
            drawRoundRect(GLITCH_MAGENTA, Offset(-9f - cx, -9f - cy), Size(BOX, BOX), r, alpha = alpha)
        }
    }
}

/**
 * A CSS animation's progress at [ms] with its [delay] and [duration] (ms): during the delay its first keyframe shows
 * (`backwards`, 0), after its end it is gone (null), as every moment ends transparent.
 */
private fun progress(ms: Float, delay: Float, duration: Float): Float? {
    val t = ms - delay
    if (t > duration) return null
    return if (t <= 0f) 0f else t / duration
}

/**
 * A property's value at progress [p] over its keyframes ([at], 0..1) and [values], each interval eased by [e] as CSS
 * eases between keyframes.
 */
private fun kf(p: Float, at: FloatArray, values: FloatArray, e: Easing): Float {
    if (p <= at[0]) return values[0]
    for (i in 1 until at.size) {
        if (p <= at[i]) {
            val f = e.transform((p - at[i - 1]) / (at[i] - at[i - 1]))
            return values[i - 1] + (values[i] - values[i - 1]) * f
        }
    }
    return values[values.size - 1]
}

private fun roundRectPath(left: Float, top: Float, side: Float, radius: Float) = Path().apply {
    addRoundRect(RoundRect(left, top, left + side, top + side, CornerRadius(radius)))
}

private fun svg(d: String): Path = PathParser().parsePathString(d).toPath()

/** The moments' shapes, in the web's SVG units, parsed once (on the main thread, at a moment's first draw). */
private object Paths {
    /** Christmas's hand-packed snowball (14-unit frame) and three organic snow chunks (7-unit frame). */
    val snowball by lazy {
        svg("M-5.4,-1.2C-5.8,-4.2-3.1,-6-.2,-5.7 2.9,-5.9 5.5,-3.8 5.7,-.7 6,2.4 4.1,5.3 1,5.6-2.2,6-5.6,3.8-5.4,-1.2Z")
    }
    val chunk0 by lazy {
        svg("M-3,-1.2C-3.2,-3.1-.8,-3.5 1.4,-2.8 3.3,-2.1 3.4,1.1 1.6,2.7-.5,3.5-3.1,2-3,-1.2Z")
    }
    val chunk1 by lazy {
        svg("M-2.6,-2C-.6,-3.4 2.4,-2.6 3,-.2 3.2,2.1 1.1,3.3-1.2,2.6-3.2,1.8-3.5,-.5-2.6,-2Z")
    }
    val chunk2 by lazy {
        svg("M-2.2,-2.4C.2,-3.2 2.8,-1.8 2.6,.8 2.3,2.8-.6,3.1-2.4,1.7-3.3,.5-3.2,-1.6-2.2,-2.4Z")
    }

    /** Paper's blot, in its 40-unit frame. */
    val blob by lazy {
        svg(
            "M20 5.5c3.6-.2 4.6 3.4 7.6 3.6 3.2.2 6.4 2.2 5.6 6-.6 2.6 2.4 4.6 1 8.2-1.2 3-4.6 3.2-6.4 6" +
                "-1.8 3-5.4 2.4-8.2 1.4-2.8-1-5.6 1-7.8-2-1.8-2.4-5.2-3.4-4.6-7.4.4-2.8-2-5.2.2-8.4" +
                " 1.6-2.4 4.8-2.2 6.8-4.4 1.6-1.8 3.4-3 5.8-3z"
        )
    }

    /** The hole a blot or a latte heart leaves for the box (19 units, a 3-unit corner), and the glow's (5). */
    val hole3 by lazy { roundRectPath(-9.5f, -9.5f, 19f, 3f) }
    val hole5 by lazy { roundRectPath(-9.5f, -9.5f, 19f, 5f) }

    val star by lazy { svg("M0-4.6C.5-1 1-.5 4.6 0 1 .5.5 1 0 4.6-.5 1-1 .5-4.6 0-1-.5-.5-1 0-4.6z") }
    val petal by lazy {
        svg("M0 4.6C-3.4 2.6-3.6-1.6-1.6-4.2-.8-3.4-.4-3.4 0-4.2c.4.8.8.8 1.6 0 2 2.6 1.8 6.8-1.6 8.8z")
    }
    val petalVein by lazy { svg("M0 4C-1.6 2.4-1.8.4-1.2-1.6") }
    val leaf by lazy { svg("M0-4.6C2.6-2.8 3.2.6 1.6 3 1 3.8.4 4.2 0 4.4-.4 4.2-1 3.8-1.6 3-3.2.6-2.6-2.8 0-4.6z") }
    val leafVein by lazy { svg("M0-3.6V4") }

    /** Nordic's "N" over the dial's north tick (the web's bold 5 px letter, as strokes). */
    val north by lazy { svg("M18.6 1.2V-2.4L21.4 1.2V-2.4") }

    /** Espresso's foam heart, in its 40-unit frame. */
    val heart by lazy { svg("M20 33C6 24 6 11 13.4 9.6 16.6 9 19 11 20 13.4 21 11 23.4 9 26.6 9.6 34 11 34 24 20 33z") }

    /** Olive's oil (its wave closed down below the box) and the wave's shine, in the 18-unit box. */
    val oil by lazy { svg("M-18 9q4.5-2.4 9 0t9 0 9 0 9 0 9 0V30H-18z") }
    val wave by lazy { svg("M-18 9q4.5-2.4 9 0t9 0 9 0 9 0 9 0") }

    /** Halloween's ghost: a sheet with a wavy hem, in its 16 x 20 frame. */
    val ghost by lazy {
        svg("M8 1C3.8 1 1.4 4.4 1.4 8.4V19l2.2-1.8 2.2 1.8 2.2-1.8 2.2 1.8 2.2-1.8 2.2 1.8V8.4C14.6 4.4 12.2 1 8 1z")
    }
}

// Easings: the CSS curves of moments.css.
private val EASE = CubicBezierEasing(0.25f, 0.1f, 0.25f, 1f)
private val EASE_OUT = CubicBezierEasing(0f, 0f, 0.58f, 1f)
private val EASE_IN_OUT = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)
private val EASE_PUFF = CubicBezierEasing(0.2f, 0.7f, 0.3f, 1f)
private val EASE_INK = CubicBezierEasing(0.2f, 0.8f, 0.3f, 1f)
private val EASE_WIND = CubicBezierEasing(0.3f, 0.4f, 0.5f, 1f)
private val EASE_RISE = CubicBezierEasing(0.3f, 0.6f, 0.4f, 1f)
private val EASE_STREAK = CubicBezierEasing(0.3f, 0.5f, 0.5f, 1f)

/** `steps(4)` (jump-end) in each keyframe interval. */
private val STEPS = Easing { if (it >= 1f) 1f else floor(it * 4f) / 4f }

private fun f(vararg v: Float) = v

// Snowball (Christmas): 185 ms looming flight, powdery radial ring, twelve chunks and a frost rim.
private const val SNOWBALL_HIT_MS = 185f
private const val SNOWBALL_CHUNK_COUNT = 12
private var snowballParity = true
private val SNOWBALL_MID = Color(0xFFF2F7FC)
private val SNOWBALL_EDGE = Color(0xFFC9DCEB)
private val SNOWBALL_DIMPLE = Color(0xFFB7D0E6)
private val SNOWBALL_ICE = Color(0xFFDCEEFF)
private val SNOWBALL_GLOW = Color(0xFFD2EBFF)
private val RING_STROKE = Stroke(width = 2.5f)
private val RING_HALO_STROKE = Stroke(width = 5f)
private val AT_FROST = f(0f, 0.5f, 1f)
private val FROST_SCALE = f(1.04f, 1f, 1f)
private val FROST_OPACITY = f(0.9f, 0.45f, 0f)
private val SNOWBALL_CHUNKS = FloatArray(SNOWBALL_CHUNK_COUNT * 6).apply {
    for (i in 0 until SNOWBALL_CHUNK_COUNT) {
        val a = (2.0 * PI * i) / SNOWBALL_CHUNK_COUNT + ((i % 3) - 1) * 0.14
        val dist = 17f + ((i * 5) % 4) * 4.5f
        val base = i * 6
        this[base] = (cos(a) * dist).toFloat()
        this[base + 1] = (sin(a) * dist).toFloat()
        this[base + 2] = 3.8f + (i % 3) * 1.3f
        this[base + 3] = 300f + (i % 4) * 18f
        this[base + 4] = (i % 3).toFloat()
        this[base + 5] = if (i % 4 == 0) 1f else 0f
    }
}

// Blot: `tp-blot`, and four drops, each its offset (px), size and delay (ms); `tp-drop`.
private val AT_BLOT = f(0f, 0.22f, 0.4f, 1f)
private val BLOT_SCALE = f(0.15f, 1.04f, 0.97f, 1.08f)
private val BLOT_TURN = f(-20f, 0f, 4f, 6f)
private val AT_BLOT_OPACITY = f(0f, 0.22f, 1f)
private val BLOT_OPACITY = f(0.6f, 0.45f, 0f)
private val DROPS = f(17f, -14f, 1f, 0f, -16f, 12f, 0.8f, 30f, 19f, 13f, 0.7f, 15f, -13f, -16f, 0.6f, 45f)
private val AT_DROP = f(0f, 0.3f, 1f)
private val DROP_MOVE = f(0f, 1f, 1f)
private val DROP_OPACITY = f(0.75f, 0.65f, 0f)

// Sparkle: six stars, each its place (px from the centre), size and delay (ms); `tp-twinkle`.
private val STARS = f(
    -12f, -12f, 1f, 0f, 20f, -10f, 0.8f, 36f, 24f, 16f, 1.1f, 18f,
    -8f, 22f, 0.7f, 66f, -18f, 6f, 0.9f, 90f, 8f, -20f, 0.6f, 54f
)
private val AT_TWINKLE = f(0f, 0.4f, 1f)
private val TWINKLE_SCALE = f(0f, 1f, 0f)
private val TWINKLE_TURN = f(0f, 45f, 90f)
private val TWINKLE_OPACITY = f(0f, 1f, 0f)

// Petals: five, each its start and end height (px), turn (deg) and delay (ms); `tp-petal-wind`.
private val PETALS =
    f(-6f, -14f, 200f, 0f, 2f, -4f, -160f, 40f, -2f, 8f, 240f, 80f, 6f, 2f, -200f, 30f, -10f, -2f, 180f, 110f)
private val AT_PETAL_OPACITY = f(0f, 0.2f, 0.8f, 1f)
private val PETAL_OPACITY = f(0f, 1f, 1f, 0f)
private val VEIN_STROKE = Stroke(width = 0.5f)

// Leaves: four, each its offset (px), turn (deg) and delay (ms); `tp-leaf`.
private val LEAVES = f(-20f, -14f, -120f, 0f, 18f, -16f, 130f, 30f, 20f, 14f, 220f, 60f, -16f, 16f, -200f, 90f)
private val AT_LEAF = f(0f, 0.5f, 1f)
private val LEAF_X = f(0f, 1f, 1.25f)
private val LEAF_Y = f(0f, 1f, 1f)
private val LEAF_DROP = f(0f, 0f, 8f)
private val LEAF_TURN = f(0f, 1f, 1.6f)
private val LEAF_SCALE = f(0.3f, 1f, 0.9f)
private val AT_LEAF_OPACITY = f(0f, 0.15f, 1f)
private val LEAF_OPACITY = f(0f, 1f, 0f)

// Glow: `tp-glow`.
private val AT_GLOW = f(0f, 0.3f, 1f)
private val GLOW_OPACITY = f(0f, 1f, 0f)

// Compass: `tp-dial`; the twelve ticks of the 40-unit dial (north first, every third cardinal).
private val AT_DIAL = f(0f, 0.3f, 0.45f, 0.6f, 1f)
private val DIAL_TURN = f(-120f, 8f, -3f, 0f, 0f)
private val DIAL_SCALE = f(0.7f, 1f, 1f, 1f, 1.05f)
private val AT_DIAL_OPACITY = f(0f, 0.3f, 0.8f, 1f)
private val DIAL_OPACITY = f(0f, 1f, 1f, 0f)
private val DIAL_TICKS = f(
    20f, 3f, 20f, 6.4f, 28.5f, 5.28f, 27.5f, 7.01f, 34.72f, 11.5f, 32.99f, 12.5f,
    37f, 20f, 33.6f, 20f, 34.72f, 28.5f, 32.99f, 27.5f, 28.5f, 34.72f, 27.5f, 32.99f,
    20f, 37f, 20f, 33.6f, 11.5f, 34.72f, 12.5f, 32.99f, 5.28f, 28.5f, 7.01f, 27.5f,
    3f, 20f, 6.4f, 20f, 5.28f, 11.5f, 7.01f, 12.5f, 11.5f, 5.28f, 12.5f, 7.01f
)
private val DIAL_RING = Stroke(width = 1f)
private val NORTH_STROKE = Stroke(width = 0.75f, join = StrokeJoin.Miter)

// Latte: `tp-latte`.
private val AT_LATTE = f(0f, 0.35f, 0.55f, 1f)
private val LATTE_SCALE = f(0.2f, 1.05f, 0.98f, 1.08f)
private val AT_LATTE_OPACITY = f(0f, 0.35f, 1f)
private val LATTE_OPACITY = f(0.95f, 0.95f, 0f)
private val LATTE_EDGE = Stroke(width = 1f)

// Fill: the oil's own gold (not a theme's colour) and `tp-fill-out`, `tp-fill-tilt`.
private val OIL_TOP = Color(0xFFF6DD90)
private val OIL_BOTTOM = Color(0xFFBA9232)
private val OIL_SHINE = Color(0xFFFEF2C5)
private val AT_FILL_OUT = f(0f, 0.72f, 1f)
private val FILL_OUT = f(1f, 1f, 0f)
private val AT_TILT = f(0f, 0.3f, 0.65f, 1f)
private val TILT = f(0f, 8f, -5f, 0f)
private val SHINE_STROKE = Stroke(width = 0.7f)
private val RIM_STROKE = Stroke(width = 1.5f)

// Meteor: `tp-meteor`.
private val AT_METEOR_OPACITY = f(0f, 0.15f, 0.75f, 1f)
private val METEOR_OPACITY = f(0f, 1f, 1f, 0f)

// Ghost: `tp-ghost`.
private val AT_GHOST = f(0f, 0.25f, 0.5f, 0.75f, 1f)
private val GHOST_RISE = f(6f, -10f, -16f, -20f, -26f)
private val GHOST_SWAY = f(0f, -6f, 6f, -4f, 0f)
private val GHOST_SCALE = f(0.5f, 1f, 1f, 1f, 1f)
private val AT_GHOST_OPACITY = f(0f, 0.25f, 0.75f, 1f)
private val GHOST_OPACITY = f(0f, 0.95f, 0.85f, 0f)
private val GHOST_EDGE = Stroke(width = 0.8f)

// Fireflies: six, each where it drifts to (px) and its delay (ms); `tp-firefly`; a firefly's own light.
private val FIREFLIES =
    f(-12f, -24f, 0f, 6f, -30f, 50f, 14f, -18f, 90f, -4f, -34f, 130f, -16f, -12f, 70f, 10f, -8f, 110f)
private val AT_FIREFLY = f(0f, 0.7f, 1f)
private val FIREFLY_MOVE = f(0f, 0.8f, 1f)
private val AT_FIREFLY_OPACITY = f(0f, 0.25f, 0.5f, 0.7f, 1f)
private val FIREFLY_OPACITY = f(0f, 1f, 0.4f, 1f, 0f)
private val FIREFLY = Color(0xFFE8FF71)
private val FIREFLY_GLOW = Color(0xCCC3F260)

// Glitch: `tp-glitch-c` (the magenta copy mirrors it), a glitch's own cyan and magenta.
private val AT_GLITCH = f(0f, 0.5f, 1f)
private val GLITCH_X = f(-3f, 2f, 0f)
private val GLITCH_Y = f(1f, -1f, 0f)
private val GLITCH_OPACITY = f(0.9f, 0.8f, 0f)
private val GLITCH_CYAN = Color(0xFF48D7FE)
private val GLITCH_MAGENTA = Color(0xFFFB48CE)

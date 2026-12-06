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
import androidx.compose.ui.graphics.StrokeCap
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
import kotlin.math.floor
import kotlin.math.min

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

    /** The box's corner in web pixels (Olive's jar and OLED's hole take it). */
    private var corner = 0f
    private var boxPath: Path? = null
    private var brush: Brush? = null
    private var glowBrush: Brush? = null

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
                ThemeMoment.Snow -> snow(ms)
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

    // Snowflakes puff out, turn and settle (Christmas): out to their offset, then further out and 12 px down, fading.
    private fun DrawScope.snow(ms: Float) {
        for (i in FLAKES.indices step 3) {
            val p = progress(ms, FLAKES[i + 2], 520f) ?: continue
            val x = FLAKES[i]
            val y = FLAKES[i + 1]
            val tx = x * kf(p, AT_SNOW, SNOW_X, EASE_PUFF)
            val ty = y * kf(p, AT_SNOW, SNOW_Y, EASE_PUFF) + kf(p, AT_SNOW, SNOW_DROP, EASE_PUFF)
            val alpha = kf(p, AT_SNOW_OPACITY, SNOW_OPACITY, EASE_PUFF)
            withTransform({
                translate(tx, ty)
                rotate(kf(p, AT_SNOW, SNOW_TURN, EASE_PUFF), Offset.Zero)
                val s = kf(p, AT_SNOW, SNOW_SCALE, EASE_PUFF)
                scale(s, s, Offset.Zero)
            }) {
                drawPath(Paths.flake, FLAKE_INK, alpha, FLAKE_STROKE)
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
    /** Christmas's flake (`--spark-flake`): three strokes, 6.8 units across. */
    val flake by lazy { svg("M0-3.4V3.4M-2.9-1.7 2.9 1.7M-2.9 1.7 2.9-1.7") }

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

// Snow: seven flakes, each its offset (px) and delay (ms); `tp-flake`.
private val FLAKES = f(
    6.8f, -22f, 0f, 25.1f, -9.8f, 18f, 26.8f, 15.5f, 36f, 3.4f, 22.7f, 54f,
    -18.4f, 19.8f, 72f, -30.9f, -2.3f, 90f, -12.9f, -19f, 108f
)
private val AT_SNOW = f(0f, 0.45f, 1f)
private val SNOW_X = f(0f, 1f, 1.3f)
private val SNOW_Y = f(0f, 1f, 1f)
private val SNOW_DROP = f(0f, 0f, 12f)
private val SNOW_TURN = f(0f, 90f, 200f)
private val SNOW_SCALE = f(0.4f, 1f, 0.8f)
private val AT_SNOW_OPACITY = f(0f, 0.18f, 0.45f, 1f)
private val SNOW_OPACITY = f(0f, 1f, 1f, 0f)
private val FLAKE_INK = Color.White
private val FLAKE_STROKE = Stroke(width = 0.9f, cap = StrokeCap.Round)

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

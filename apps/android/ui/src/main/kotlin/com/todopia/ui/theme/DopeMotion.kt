package com.todopia.ui.theme

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Immutable

/** The emphasis easing: the web's `cubic-bezier(.165, .84, .44, 1)` (`--ease-out`). */
val DopeEasing = CubicBezierEasing(0.165f, 0.84f, 0.44f, 1f)

const val FAST_MS = 150
const val BASE_MS = 200
const val SLOW_MS = 280

/**
 * Motion tokens (150 / 200 / 280 ms on [DopeEasing]). [enabled] is false when the system's animator duration scale is 0
 * ("remove animations"): every spec is then a snap and a component draws its end state.
 */
@Immutable
class DopeMotion(val enabled: Boolean = true) {
    val fastMs: Int get() = FAST_MS
    val baseMs: Int get() = BASE_MS
    val slowMs: Int get() = SLOW_MS

    fun <T> fast(): FiniteAnimationSpec<T> = spec(FAST_MS)

    fun <T> base(): FiniteAnimationSpec<T> = spec(BASE_MS)

    fun <T> slow(): FiniteAnimationSpec<T> = spec(SLOW_MS)

    /** A tween of [millis] on the emphasis easing, or a snap when animations are off. */
    fun <T> spec(millis: Int): FiniteAnimationSpec<T> = if (enabled) tween(millis, easing = DopeEasing) else snap()
}

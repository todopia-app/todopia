// No web twin: the Calendar sheet's height under the finger (spec 2026-11-25 §5). Its handle and header pull it up, which
// grows the timeline until the sheet fills the screen, and down, which shrinks it back and then pulls the sheet off the
// screen. On release it settles: expanded, half (its resting height) or closed.
package com.todopia.feature.appwidget

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** Where a released sheet goes. */
internal enum class SheetStop { HALF, FULL, CLOSED }

/**
 * The sheet's drag in px: [grow] is how much taller than at rest the timeline is (0 to [maxGrow], the whole screen), and
 * [pulled] how far below its resting place the sheet is (only when not grown). One finger moves one of them at a time:
 * pulling down first shrinks a grown sheet, then pulls it off.
 */
@Stable
internal class SheetDrag {
    var grow: Float by mutableFloatStateOf(0f)
        private set
    var pulled: Float by mutableFloatStateOf(0f)
        private set

    /**
     * How much the timeline may grow before the sheet reaches the top of the screen. A resting full sheet follows it (a
     * new screen height, the keyboard); one under the finger only stays inside it.
     */
    var maxGrow: Float = 0f
        set(value) {
            if (value == field) return
            field = value.coerceAtLeast(0f)
            grow = if (full && !held) field else grow.coerceAtMost(field)
        }

    /** A finger holds the sheet (from its first move to the end of its settle). */
    private var held = false

    /** Whether the sheet rests full screen (it keeps its height when the screen changes). */
    var full: Boolean by mutableStateOf(false)
        private set

    /** The finger moved by [delta] px (negative up). */
    fun drag(delta: Float) {
        held = true
        if (delta < 0f) {
            val up = -delta
            val back = minOf(pulled, up)
            pulled -= back
            grow = (grow + up - back).coerceAtMost(maxGrow)
        } else {
            val shrink = minOf(grow, delta)
            grow -= shrink
            pulled += delta - shrink
        }
    }

    /**
     * Where the sheet goes when the finger lifts at [velocity] px/s (positive down): off the screen past [dismissPx] or
     * flung down while not grown; full screen when flung up or grown past [expandPx] from half (a full sheet goes back to
     * half once pulled [expandPx] down); otherwise back where it was.
     */
    fun release(velocity: Float, dismissPx: Float, expandPx: Float, flingPx: Float): SheetStop {
        val stop = when {
            pulled > 0f -> if (pulled > dismissPx || velocity > flingPx) SheetStop.CLOSED else SheetStop.HALF
            velocity < -flingPx -> SheetStop.FULL
            velocity > flingPx -> SheetStop.HALF
            full -> if (maxGrow - grow > expandPx) SheetStop.HALF else SheetStop.FULL
            else -> if (grow > expandPx) SheetStop.FULL else SheetStop.HALF
        }
        full = stop == SheetStop.FULL
        return stop
    }

    /** The settle animation's frame: [grow] and [pulled] at their animated values. */
    fun settle(grow: Float, pulled: Float) {
        this.grow = grow.coerceIn(0f, maxGrow)
        this.pulled = pulled.coerceAtLeast(0f)
    }

    /** The settle ended: a full sheet follows the screen again. */
    fun settled() {
        held = false
        if (full) grow = maxGrow
    }

    /** Expands or collapses at once (TalkBack's actions). */
    fun snap(full: Boolean) {
        held = false
        this.full = full
        grow = if (full) maxGrow else 0f
        pulled = 0f
    }
}

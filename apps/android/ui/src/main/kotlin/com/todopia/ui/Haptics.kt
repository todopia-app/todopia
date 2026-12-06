package com.todopia.ui

import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalView

/**
 * Haptic feedback through the window's view, which honours the system's "touch feedback" setting. One name per moment of
 * the gestures (spec §8.2): a [lift] when a long press picks a card up, a [tick] for each step of a drag, a [confirm] when
 * a drop commits, a [reject] when it is refused.
 */
class Haptics(private val view: View) {
    /** A long press lifted something. */
    fun lift() {
        view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
    }

    /** One step of a drag (a 15-minute step, a day boundary). */
    fun tick() {
        val kind =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                HapticFeedbackConstants.SEGMENT_FREQUENT_TICK
            } else {
                HapticFeedbackConstants.CLOCK_TICK
            }
        view.performHapticFeedback(kind)
    }

    /** A change committed (a drop, a completion). */
    fun confirm() {
        val kind =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.CONFIRM
            } else {
                HapticFeedbackConstants.VIRTUAL_KEY
            }
        view.performHapticFeedback(kind)
    }

    /** A change refused. */
    fun reject() {
        val kind =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.REJECT
            } else {
                HapticFeedbackConstants.LONG_PRESS
            }
        view.performHapticFeedback(kind)
    }
}

/** The [Haptics] of the current window. */
@Composable
fun rememberHaptics(): Haptics {
    val view = LocalView.current
    return remember(view) { Haptics(view) }
}

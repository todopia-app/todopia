package com.todopia.ui.sound

/**
 * A run of completions that climbs a pentatonic ladder (port of web/src/lib/ui/streak.ts): a completion within
 * [WINDOW_MS] of the previous one is one step higher, up to the octave; a pause starts again at the sound as designed.
 */
class CompletionStreak {
    private var lastAt = 0L
    private var step = -1

    /** The step of a completion at [nowMs] (a monotonic clock) and the pitch ratio of that step: advances the streak. */
    fun next(nowMs: Long): Int {
        step = if (step >= 0 && nowMs - lastAt < WINDOW_MS) minOf(step + 1, RATIOS.size - 1) else 0
        lastAt = nowMs
        return step
    }

    companion object {
        /** A completion within this many ms of the previous one continues the streak (exclusive). */
        const val WINDOW_MS = 3500L

        /** The pitch ratios of a streak, a major pentatonic climb to the octave. */
        val RATIOS: List<Double> = listOf(1.0, 9.0 / 8, 5.0 / 4, 3.0 / 2, 5.0 / 3, 2.0)

        fun ratio(step: Int): Double = RATIOS[step.coerceIn(0, RATIOS.size - 1)]
    }
}

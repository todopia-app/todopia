package com.todopia.ui.sound

import kotlin.test.Test
import kotlin.test.assertEquals

class CompletionStreakTest {
    @Test
    fun aFirstCompletionIsStepZero() {
        assertEquals(0, CompletionStreak().next(1_000))
    }

    @Test
    fun completionsInsideTheWindowClimbAndCapAtTheOctave() {
        val streak = CompletionStreak()
        val steps = (0 until 8).map { streak.next(it * 1_000L) }
        assertEquals(listOf(0, 1, 2, 3, 4, 5, 5, 5), steps)
        assertEquals(2.0, CompletionStreak.ratio(steps.last()))
    }

    @Test
    fun aPauseStartsAgain() {
        val streak = CompletionStreak()
        streak.next(0)
        assertEquals(1, streak.next(CompletionStreak.WINDOW_MS - 1))
        // Exactly the window after the previous completion is outside it (exclusive).
        assertEquals(0, streak.next(CompletionStreak.WINDOW_MS - 1 + CompletionStreak.WINDOW_MS))
    }
}

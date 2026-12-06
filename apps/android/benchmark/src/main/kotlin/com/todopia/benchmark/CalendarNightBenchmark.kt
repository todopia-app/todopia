package com.todopia.benchmark

import androidx.benchmark.macro.BaselineProfileMode
import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.FrameTimingMetric
import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.benchmark.macro.StartupMode
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import org.junit.Rule
import org.junit.Test

/**
 * The calendar's frames with the night collapsed ("Hide the night", spec 2026-11-30 §10; the account's night switched
 * on by `SeedNight` first): the same scrolling and paging as `CalendarScrollBenchmark`, and the hold to open (a card
 * held on the evening strip until the night opens under it, then a system cancel: nothing is written). The hold's open
 * frame restyles the window on the open axis, the web's accepted first-paint-class frame (ADR 0056 §5).
 */
class CalendarNightBenchmark {
    @get:Rule
    val rule = MacrobenchmarkRule()

    @Test
    fun scrollVertically() = measure { scrollCalendarVertically(ROUNDS) }

    @Test
    fun pageDays() = measure { pageCalendarSideways(ROUNDS) }

    @Test
    fun holdToOpen() = measure(setup = { scrollCalendarToEnd() }) { holdCardOnTheNightStrip() }

    private fun measure(setup: MacrobenchmarkScope.() -> Unit = {}, block: MacrobenchmarkScope.() -> Unit) =
        rule.measureRepeated(
            packageName = Targets.PACKAGE,
            metrics = listOf(FrameTimingMetric()),
            compilationMode = CompilationMode.Partial(BaselineProfileMode.Require),
            startupMode = StartupMode.WARM,
            iterations = ITERATIONS,
            setupBlock = {
                startApp()
                signInIfNeeded()
                setup()
            },
            measureBlock = block
        )

    private companion object {
        const val ITERATIONS = 10
        const val ROUNDS = 3
    }
}

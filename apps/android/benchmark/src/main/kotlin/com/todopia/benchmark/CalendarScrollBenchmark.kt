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
 * Frame time while scrolling the calendar (spec §12.1: p95 ≤ 16 ms, no frame > 32 ms with 500 tasks), with the
 * profile installed (the shipped state): vertical scrolling, paging the days, and switching the view.
 */
class CalendarScrollBenchmark {
    @get:Rule
    val rule = MacrobenchmarkRule()

    @Test
    fun scrollVertically() = measure { scrollCalendarVertically(ROUNDS) }

    @Test
    fun pageDays() = measure { pageCalendarSideways(ROUNDS) }

    @Test
    fun switchViews() = measure { switchCalendarViews() }

    private fun measure(block: MacrobenchmarkScope.() -> Unit) = rule.measureRepeated(
        packageName = Targets.PACKAGE,
        metrics = listOf(FrameTimingMetric()),
        compilationMode = CompilationMode.Partial(BaselineProfileMode.Require),
        startupMode = StartupMode.WARM,
        iterations = ITERATIONS,
        setupBlock = {
            startApp()
            signInIfNeeded()
        },
        measureBlock = block
    )

    private companion object {
        const val ITERATIONS = 10
        const val ROUNDS = 3
    }
}

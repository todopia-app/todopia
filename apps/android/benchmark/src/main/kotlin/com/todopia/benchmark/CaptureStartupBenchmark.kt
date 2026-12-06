package com.todopia.benchmark

import androidx.benchmark.macro.BaselineProfileMode
import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.ExperimentalMetricApi
import androidx.benchmark.macro.StartupMode
import androidx.benchmark.macro.StartupTimingMetric
import androidx.benchmark.macro.TraceSectionMetric
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import org.junit.Rule
import org.junit.Test

/**
 * The capture window's cold and warm start (spec §12.1: tile → keyboard ≤ 250 ms warm, ≤ 600 ms cold). The window is
 * plain Views: `timeToInitialDisplayMs` is its first frame, and `capture.startSumMs` the window's own start path
 * (`CaptureActivity.onCreate`, the `capture.start` trace section).
 */
@OptIn(ExperimentalMetricApi::class)
class CaptureStartupBenchmark {
    @get:Rule
    val rule = MacrobenchmarkRule()

    @Test
    fun cold() = start(StartupMode.COLD)

    @Test
    fun warm() = start(StartupMode.WARM)

    private fun start(mode: StartupMode) = rule.measureRepeated(
        packageName = Targets.PACKAGE,
        metrics = listOf(StartupTimingMetric(), TraceSectionMetric("capture.start")),
        compilationMode = CompilationMode.Partial(BaselineProfileMode.Require),
        startupMode = mode,
        iterations = ITERATIONS,
        setupBlock = { pressHome() }
    ) {
        startCapture()
        // The keyboard's Done saves the entry and closes the window, so each iteration starts from nothing.
        typeAndFinishCapture("Benchmark capture")
    }

    private companion object {
        const val ITERATIONS = 10
    }
}

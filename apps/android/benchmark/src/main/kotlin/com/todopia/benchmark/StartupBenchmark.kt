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
 * Cold and warm start to the calendar with data (spec §12.1: cold ≤ 700 ms low-end, warm ≤ 200 ms), with the baseline
 * profile installed, without any compilation, and (cold) fully compiled as the ceiling. `timeToFullDisplayMs` is `reportFullyDrawn` (MainShell: the store
 * hydrated and the frame that draws it); `timeToInitialDisplayMs` is the first frame. The `tp.*` trace sections (`:app`
 * `Sections`) split the start path: the session's construction, the work once the store is hydrated, the reminders'
 * fires and the snapshots published (a cold start has the first three; a warm start only snapshots, if any).
 */
@OptIn(ExperimentalMetricApi::class)
class StartupBenchmark {
    @get:Rule
    val rule = MacrobenchmarkRule()

    @Test
    fun coldWithProfile() = start(StartupMode.COLD, CompilationMode.Partial(BaselineProfileMode.Require))

    @Test
    fun coldWithoutProfile() = start(StartupMode.COLD, CompilationMode.None())

    /** The ceiling: everything compiled ahead of time. What the profile can at best approach. */
    @Test
    fun coldFullyCompiled() = start(StartupMode.COLD, CompilationMode.Full())

    @Test
    fun warmWithProfile() = start(StartupMode.WARM, CompilationMode.Partial(BaselineProfileMode.Require))

    @Test
    fun warmWithoutProfile() = start(StartupMode.WARM, CompilationMode.None())

    private fun start(mode: StartupMode, compilation: CompilationMode) = rule.measureRepeated(
        packageName = Targets.PACKAGE,
        metrics = listOf(StartupTimingMetric()) + SECTIONS.map { TraceSectionMetric(it, TraceSectionMetric.Mode.Sum) },
        compilationMode = compilation,
        startupMode = mode,
        iterations = ITERATIONS,
        setupBlock = {
            pressHome()
            if (!signedIn) {
                startActivityAndWait()
                signInIfNeeded()
                signedIn = true
                pressHome()
            }
        }
    ) {
        startActivityAndWait()
        waitForCalendar()
    }

    private companion object {
        const val ITERATIONS = 15

        /** `:app`'s `Sections` (app/src/main/kotlin/com/todopia/app/wiring/Tracing.kt). */
        val SECTIONS =
            listOf("tp.session.open", "tp.session.ready", "tp.session.start", "tp.reminders.fires", "tp.snapshot")

        /** The first run signs in (the session survives the process); the rest only start. */
        var signedIn = false
    }
}

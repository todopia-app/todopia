package com.todopia.benchmark

import androidx.test.platform.app.InstrumentationRegistry

/** What the benchmarks measure and the account they sign in with. */
internal object Targets {
    const val PACKAGE = "app.todopia"

    /** The capture window (spec §10): not exported in the shipped manifest, exported in the benchmark build's. */
    const val CAPTURE_ACTIVITY = "com.todopia.feature.capture.CaptureActivity"
    const val CAPTURE_ACTION = "com.todopia.action.CAPTURE"

    /** The calendar's and the task list's resource ids (`testTagsAsResourceId` in :app). */
    const val CALENDAR = "calendar"
    const val TASKS = "tasks"

    /** Instrumentation arguments `tp.email` / `tp.password` (the script passes the dev server's demo account). */
    val email: String get() = argument("tp.email")
    val password: String get() = argument("tp.password")

    private fun argument(name: String): String = InstrumentationRegistry.getArguments().getString(name)
        ?: error("Pass -Pandroid.testInstrumentationRunnerArguments.$name=… (scripts/android-bench.sh does)")
}

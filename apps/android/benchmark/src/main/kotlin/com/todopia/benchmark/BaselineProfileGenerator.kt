package com.todopia.benchmark

import androidx.benchmark.macro.junit4.BaselineProfileRule
import org.junit.Rule
import org.junit.Test

/**
 * Generates the baseline profile (spec §4.2) by walking the journeys on the `nonMinifiedRelease` build. Run by
 * `:app:generateBaselineProfile` (`make bench-android`), which writes `app/src/main/baseline-prof.txt`.
 */
class BaselineProfileGenerator {
    @get:Rule
    val rule = BaselineProfileRule()

    @Test
    fun generate() = rule.collect(
        packageName = Targets.PACKAGE,
        includeInStartupProfile = true
    ) {
        startApp()
        signInIfNeeded()
        scrollCalendarVertically()
        pageCalendarSideways()
        switchCalendarViews()
        browseTasks()
        captureATask()
    }
}

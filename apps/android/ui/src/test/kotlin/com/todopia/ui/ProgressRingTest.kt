package com.todopia.ui

import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import org.junit.Rule
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ProgressRingTest {
    @get:Rule
    val rule = createComposeRule()

    private fun rangeOf(label: String): ProgressBarRangeInfo {
        val config = rule.onNodeWithContentDescription(label).fetchSemanticsNode().config
        return assertNotNull(config.getOrNull(SemanticsProperties.ProgressBarRangeInfo))
    }

    @Test
    fun itReportsTheShareDoneAsProgressInZeroToOne() {
        rule.setContent { DopeTheme(ThemeChoice()) { ProgressRing(done = 1, total = 4, label = "1 of 4 done") } }
        val info = rangeOf("1 of 4 done")
        assertEquals(0.25f, info.current)
        assertEquals(0f..1f, info.range)
    }

    @Test
    fun aClosedRingIsFull() {
        rule.setContent { DopeTheme(ThemeChoice()) { ProgressRing(done = 3, total = 3, label = "all done") } }
        assertEquals(1f, rangeOf("all done").current)
    }

    @Test
    fun aRingWithNoTasksIsEmpty() {
        rule.setContent { DopeTheme(ThemeChoice()) { ProgressRing(done = 0, total = 0, label = "none") } }
        assertEquals(0f, rangeOf("none").current)
    }

    @Test
    fun closingItWhileMountedCallsOnCloseOnceAndMountingClosedDoesNot() {
        val done = mutableIntStateOf(2)
        var closes = 0
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                ProgressRing(done = done.intValue, total = 3, label = "ring", onClose = { closes++ })
            }
        }
        assertEquals(0, closes)
        done.intValue = 3
        rule.waitForIdle()
        assertEquals(1, closes)
        assertEquals(1f, rangeOf("ring").current)
    }
}

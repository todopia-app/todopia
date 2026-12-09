package com.todopia.ui.moment

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.CheckMark
import com.todopia.ui.Checkbox
import com.todopia.ui.theme.DopeMotion
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.LocalMotion
import com.todopia.ui.theme.ThemeId
import com.todopia.ui.theme.ThemeMoment
import com.todopia.ui.theme.moment
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith

/** A checkbox's completion hands its theme's moment to the layer over the page; the layer plays it, then lets it go. */
@RunWith(AndroidJUnit4::class)
class MomentTest {
    @get:Rule
    val rule = createComposeRule()

    private class Played(val moment: ThemeMoment, val centre: Offset, val side: Float)

    private val played = ArrayList<Played>()
    private val sink = MomentSink { moment, centre, side, _, _ -> played += Played(moment, centre, side) }
    private var checked by mutableStateOf(false)

    /** A controlled box that a tap checks, in [theme], its moments going to the fake layer. */
    private fun box(
        theme: ThemeId,
        motion: Boolean = true,
        mark: CheckMark = CheckMark.Check,
        startChecked: Boolean = false
    ) {
        checked = startChecked
        rule.setContent {
            DopeTheme(theme) {
                CompositionLocalProvider(LocalMomentSink provides sink, LocalMotion provides DopeMotion(motion)) {
                    Box(Modifier.padding(start = 40.dp, top = 60.dp)) {
                        Checkbox(checked, { checked = it }, "Task", mark = mark, boxSize = 16.dp)
                    }
                }
            }
        }
    }

    @Test
    fun completingABoxUnderAThemeWithItsOwnMomentPlaysItOnceAtTheBox() {
        box(ThemeId.Christmas)
        rule.onNodeWithContentDescription("Task").performClick()
        rule.waitForIdle()
        assertEquals(listOf(ThemeMoment.Snowball), played.map { it.moment })
        val node = rule.onNodeWithContentDescription("Task").fetchSemanticsNode()
        val centre = node.boundsInWindow.center
        assertTrue(abs(played[0].centre.x - centre.x) < 1f && abs(played[0].centre.y - centre.y) < 1f, "at the box")
        val side = with(rule.density) { 16.dp.toPx() }
        assertEquals(side, played[0].side, 0.01f)
    }

    @Test
    fun everyThemedMomentReachesTheLayer() {
        val themed = ThemeId.entries.filter { it.moment != ThemeMoment.Rays }
        var theme by mutableStateOf(themed.first())
        rule.setContent {
            DopeTheme(theme) {
                CompositionLocalProvider(LocalMomentSink provides sink) { Checkbox(checked, {}, "Task") }
            }
        }
        for (t in themed) {
            rule.runOnIdle {
                theme = t
                checked = false
            }
            rule.waitForIdle()
            rule.runOnIdle { checked = true }
            rule.waitForIdle()
        }
        assertEquals(themed.map { it.moment }, played.map { it.moment })
    }

    @Test
    fun theDefaultThemesKeepTheirRaysInTheBox() {
        box(ThemeId.Light)
        rule.onNodeWithContentDescription("Task").performClick()
        rule.waitForIdle()
        assertTrue(played.isEmpty())
    }

    @Test
    fun noMomentForWontDo() {
        box(ThemeId.Paper, mark = CheckMark.Cross)
        rule.onNodeWithContentDescription("Task").performClick()
        rule.waitForIdle()
        assertTrue(played.isEmpty(), "won't do")
    }

    @Test
    fun noMomentWhenAnimationsAreRemoved() {
        box(ThemeId.Paper, motion = false)
        rule.onNodeWithContentDescription("Task").performClick()
        rule.waitForIdle()
        assertTrue(played.isEmpty())
    }

    @Test
    fun noMomentForABoxThatMountsChecked() {
        box(ThemeId.Paper, startChecked = true)
        rule.waitForIdle()
        assertTrue(played.isEmpty())
    }

    @Test
    fun theLayerPlaysAMomentForItsLengthThenLetsItGo() {
        lateinit var host: MomentHost
        rule.setContent {
            DopeTheme(ThemeId.Midnight) {
                MomentLayer(Modifier.fillMaxSize()) {
                    host = LocalMomentSink.current as MomentHost
                    Checkbox(checked, {}, "Task")
                }
            }
        }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread {
            checked = true
            Snapshot.sendApplyNotifications()
        }
        rule.mainClock.advanceTimeBy(100)
        assertEquals(1, host.playing)
        rule.mainClock.advanceTimeBy(MOMENT_MS.toLong() + 100)
        assertEquals(0, host.playing)
    }

    @Test
    fun aBurstOfCompletionsNeverGrowsThePool() {
        val host = MomentHost()
        val colors = ThemeId.Christmas.tokens.colors
        repeat(20) { host.play(ThemeMoment.Snowball, Offset(it.toFloat(), 0f), 48f, 6f, colors) }
        assertEquals(8, host.playing)
        host.tick(1_000_000_000L)
        assertEquals(8, host.playing)
        host.tick(1_000_000_000L + (MOMENT_MS + 1) * 1_000_000L)
        assertEquals(0, host.playing)
    }
}

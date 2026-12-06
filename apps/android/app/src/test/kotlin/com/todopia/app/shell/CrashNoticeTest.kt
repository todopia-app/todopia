package com.todopia.app.shell

import android.app.Application
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.SnackbarHost
import com.todopia.ui.SnackbarState
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

private const val NOTICE = "The app closed after an error — the report is saved"

/** Reliability spec §C: the next start after a crash says so once, quietly. */
@RunWith(AndroidJUnit4::class)
@Config(application = Application::class)
class CrashNoticeTest {
    @get:Rule
    val rule = createComposeRule()

    private fun shown() = rule.onAllNodesWithText(NOTICE).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun aPendingNoticeShowsOnceAndIsMarkedShown() {
        val snackbar = SnackbarState()
        var pending by mutableStateOf(true)
        var told by mutableIntStateOf(0)
        var composition by mutableIntStateOf(0)
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) {
                    // A new shell (another composition key) must not say it again once it was told.
                    androidx.compose.runtime.key(composition) {
                        CrashNotice(pending, snackbar) {
                            told++
                            pending = false
                        }
                    }
                    SnackbarHost(snackbar)
                }
            }
        }
        rule.waitUntil(5_000) { shown() }
        assertEquals(1, told)
        rule.runOnIdle {
            snackbar.dismiss()
            composition++
        }
        rule.waitForIdle()
        assertEquals(1, told)
        rule.mainClock.advanceTimeBy(1_000)
        assertTrue(!shown())
    }

    @Test
    fun withoutACrashNothingIsSaid() {
        val snackbar = SnackbarState()
        var told = 0
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) {
                    CrashNotice(false, snackbar) { told++ }
                    SnackbarHost(snackbar)
                }
            }
        }
        rule.waitForIdle()
        assertEquals(0, told)
        assertTrue(!shown())
    }
}

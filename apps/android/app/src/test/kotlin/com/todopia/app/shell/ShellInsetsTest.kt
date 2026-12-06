package com.todopia.app.shell

import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * The shell's surfaces keep clear of the system bars and the display cutout (owner 2026-11-23: in landscape the
 * calendar ran under the camera on the left), each side by its own inset only.
 */
@RunWith(AndroidJUnit4::class)
class ShellInsetsTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    @Config(qualifiers = "w870dp-h411dp-land")
    fun inLandscapeTheContentStartsAfterTheCutoutAndKeepsTheOtherSide() {
        rule.setContent {
            Box(Modifier.fillMaxSize().shellInsetsPadding()) { Box(Modifier.fillMaxSize().testTag(CONTENT)) }
        }
        rule.waitForIdle()
        val cutout = 90
        val status = 60
        val nav = 40
        val insets = WindowInsetsCompat.Builder()
            .setInsets(WindowInsetsCompat.Type.displayCutout(), Insets.of(cutout, 0, 0, 0))
            .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, status, 0, 0))
            .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, nav))
            .build()
        rule.runOnUiThread {
            val content = rule.activity.findViewById<ViewGroup>(android.R.id.content)
            ViewCompat.dispatchApplyWindowInsets(content.getChildAt(0), insets)
        }
        rule.waitForIdle()
        val root = rule.onRoot().fetchSemanticsNode().boundsInRoot
        val box = rule.onNodeWithTag(CONTENT).fetchSemanticsNode().boundsInRoot
        assertEquals(cutout.toFloat(), box.left - root.left, 1f)
        assertEquals(status.toFloat(), box.top - root.top, 1f)
        assertEquals(root.right, box.right, 1f)
        assertEquals(nav.toFloat(), root.bottom - box.bottom, 1f)
    }

    private companion object {
        const val CONTENT = "content"
    }
}

package com.todopia.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.core.graphics.drawable.toDrawable
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.todopia.app.shell.MainShell
import com.todopia.app.wiring.ViewPrefs
import com.todopia.core.Faults
import com.todopia.feature.account.AccountFlow
import com.todopia.feature.account.AccountState
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.preloadThemeFont
import kotlin.concurrent.thread

class MainActivity : ComponentActivity() {
    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        graph.deepLinks.offer(intent)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val graph = graph
        if (savedInstanceState == null) graph.deepLinks.offer(intent)
        val dark = resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK ==
            android.content.res.Configuration.UI_MODE_NIGHT_YES
        val theme = graph.themeState.resolved(dark)
        // The theme's font, fetched while the store hydrates: the first composition then measures text in it, never
        // in the fallback first (which re-measures and redraws every text once the font arrives).
        thread(name = "tp-font", isDaemon = true) {
            // A font that cannot be fetched leaves the system's (reliability spec §B); it never ends the app.
            Faults.guard("theme.font", {}) { preloadThemeFont(applicationContext, theme) }
        }
        ViewPrefs.preload(this)
        // The boot background is the last theme's ground, so the first frame never flashes another colour.
        window.setBackgroundDrawable(theme.tokens.colors.background.toArgb().toDrawable())
        setContent {
            val choice by graph.themeState.choice
            val systemDark = isSystemInDarkTheme()
            DopeTheme(choice, systemDark) {
                val state by graph.account.state.collectAsStateWithLifecycle()
                val session by graph.session.collectAsStateWithLifecycle()
                // Test tags are resource ids for UiAutomator: the macrobenchmarks (:benchmark) find the calendar by one.
                Box(
                    Modifier.fillMaxSize().background(Dope.colors.background)
                        .semantics { testTagsAsResourceId = true }
                ) {
                    when (state) {
                        AccountState.Loading -> Unit

                        AccountState.SignedOut, is AccountState.SessionLost -> AccountFlow(graph.account)

                        is AccountState.SignedIn -> session?.let {
                            if (it.ready.value) MainShell(graph, it, systemDark)
                        }
                    }
                }
            }
        }
    }
}

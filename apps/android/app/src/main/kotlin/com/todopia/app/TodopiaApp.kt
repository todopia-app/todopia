package com.todopia.app

import android.app.Application
import android.content.Context
import com.todopia.app.journal.Journal
import com.todopia.app.journal.JournalCrashHandler
import com.todopia.app.journal.JournalReporter
import com.todopia.app.journal.appJournal
import com.todopia.app.wiring.AppGraph
import com.todopia.core.Faults
import com.todopia.feature.capture.CapturePalette
import com.todopia.feature.capture.CaptureShortcuts
import kotlin.concurrent.thread

class TodopiaApp : Application() {
    /** The crash journal (reliability spec §C): made in `onCreate` before anything else, without touching the disk. */
    val journal: Journal by lazy { appJournal(this) }

    /** Created on first use: a cold start for a widget or the capture tile pays only for what it touches. */
    val graph: AppGraph by lazy { AppGraph(this, journal) }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        graph.session.value?.flushSoon()
    }

    override fun onCreate() {
        super.onCreate()
        // First: whatever crashes from here on (the graph's start included) is journaled, and every feature's isolated
        // failure (`Faults`) goes to the same journal.
        JournalCrashHandler.install(journal)
        Faults.install(JournalReporter(journal))
        graph.start()
        thread(name = "tp-prewarm", isDaemon = true) {
            Faults.guard("app.prewarm", {}) {
                CapturePalette.prewarm(this)
                CaptureShortcuts.publish(this)
            }
        }
    }
}

val Context.graph: AppGraph get() = (applicationContext as TodopiaApp).graph

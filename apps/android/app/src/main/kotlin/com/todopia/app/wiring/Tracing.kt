package com.todopia.app.wiring

import android.os.Trace

/**
 * A named section of the start path in system traces (`StartupBenchmark`'s `TraceSectionMetric`s, Perfetto): free
 * when nothing traces. The names are the benchmarks' handles: change both together.
 */
internal inline fun <T> traced(section: String, block: () -> T): T {
    Trace.beginSection(section)
    try {
        return block()
    } finally {
        Trace.endSection()
    }
}

/** The section names (`tp.` + what runs). */
internal object Sections {
    /** A signed-in account's session is built (the engine, its database handle, the store's reader). */
    const val SESSION_OPEN = "tp.session.open"

    /** The store is hydrated: the shell is let in and the first snapshot published. */
    const val SESSION_READY = "tp.session.ready"

    /** After the shell's first frame: the link, the widgets, the reminders' alarms and the capture drain start. */
    const val SESSION_START = "tp.session.start"

    /** The local reminders' fires are computed from the store (main thread: the store is main-confined). */
    const val REMINDER_FIRES = "tp.reminders.fires"

    /** A snapshot of the store is published for the screens. */
    const val SNAPSHOT = "tp.snapshot"
}

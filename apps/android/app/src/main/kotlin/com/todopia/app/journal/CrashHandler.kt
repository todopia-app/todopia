// No web twin: how crashes and isolated failures reach the journal (reliability spec §C).
package com.todopia.app.journal

import com.todopia.core.FaultReporter
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import kotlin.system.exitProcess

/**
 * The process's last handler: writes the crash to [journal], then hands it to [previous] (the platform's, which shows
 * nothing on a release build and ends the process). Installed first in `Application.onCreate` ([install]).
 */
class JournalCrashHandler(private val journal: Journal, private val previous: Thread.UncaughtExceptionHandler?) :
    Thread.UncaughtExceptionHandler {
    override fun uncaughtException(thread: Thread, error: Throwable) {
        try {
            journal.recordCrash(thread, error)
        } catch (_: Throwable) {
            // The one place that catches everything: a journal that cannot write (a full disk, the heap the crash
            // left) must never keep the platform's handler from ending the process.
        }
        if (previous != null) previous.uncaughtException(thread, error) else exitProcess(CRASH_STATUS)
    }

    companion object {
        private const val CRASH_STATUS = 10

        /** Puts the journal in front of the current default handler. */
        fun install(journal: Journal): JournalCrashHandler =
            JournalCrashHandler(journal, Thread.getDefaultUncaughtExceptionHandler()).also {
                Thread.setDefaultUncaughtExceptionHandler(it)
            }
    }
}

/**
 * The fault seam's reporter (`Faults.install`): an isolated failure is written on [executor] (one background thread:
 * the main thread never waits on the disk), once per [QUIET_MS] for the same failure (a menu that recomposes over a
 * failing command, a link that retries the same bad frame), so a storm cannot rotate the crashes out of the journal.
 */
class JournalReporter(
    private val journal: Journal,
    private val now: () -> Long = System::currentTimeMillis,
    private val executor: Executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "tp-journal").apply { isDaemon = true }
    }
) : FaultReporter {
    private val lastSeen = LinkedHashMap<String, Long>()

    override fun report(area: String, error: Throwable) {
        val thread = Thread.currentThread()
        if (!firstInAWhile(signature(area, error))) return
        executor.execute {
            try {
                journal.recordFailure(area, thread, error)
            } catch (_: java.io.IOException) {
                // the disk refused: the failure is still isolated
            }
        }
    }

    private fun firstInAWhile(key: String): Boolean = synchronized(lastSeen) {
        val t = now()
        val last = lastSeen[key]
        if (last != null && t - last < QUIET_MS) return false
        lastSeen.remove(key)
        lastSeen[key] = t
        if (lastSeen.size > MAX_KEYS) lastSeen.remove(lastSeen.keys.first())
        true
    }

    private fun signature(area: String, error: Throwable): String =
        "$area|${error.javaClass.name}|${error.message}|${error.stackTrace.firstOrNull()}"

    companion object {
        const val QUIET_MS = 60_000L
        private const val MAX_KEYS = 64
    }
}

// No web twin: the fault seam (docs/specs/2026-11-23-android-reliability-design.md §B). A feature's background work that
// fails is reported here and the feature degrades; the app installs the reporter (the crash journal, §C).
package com.todopia.core

import kotlin.coroutines.cancellation.CancellationException

/** Where an isolated failure goes: the app's crash journal. Called on any thread; must not throw. */
fun interface FaultReporter {
    /** [area] names the feature and the work that failed (`search.index`, `cover.load`, `command:task.move`). */
    fun report(area: String, error: Throwable)
}

/**
 * The process's fault reporter and the rule of what may be isolated. Pure: no `android.*`, no coroutines (a feature
 * builds its `CoroutineExceptionHandler` from [isolate] in one line). Until the app installs a reporter, a report goes
 * nowhere (pure modules' tests, previews).
 *
 * Only these seams catch: a feature's background job, a command's computation, a loader. Elsewhere an exception is a
 * crash, and the crash journal records it.
 */
object Faults {
    @Volatile
    private var reporter: FaultReporter = FaultReporter { _, _ -> }

    /** The app's reporter (installed first in `Application.onCreate`). */
    fun install(reporter: FaultReporter) {
        this.reporter = reporter
    }

    /** Forgets the reporter (tests). */
    fun reset() {
        reporter = FaultReporter { _, _ -> }
    }

    /**
     * Records [error] as an isolated failure of [area]. A reporter that throws is ignored: a failing journal must not
     * turn a degraded feature into a crash.
     */
    fun report(area: String, error: Throwable) {
        try {
            reporter.report(area, error)
        } catch (_: Exception) {
            // the journal could not write; the feature still degrades
        }
    }

    /**
     * Whether [error] means the VM itself is broken (`OutOfMemoryError`, `StackOverflowError`, `InternalError`): never
     * isolated. Any other throwable — an `Error` such as `NoClassDefFoundError` from a stripped class included — is one
     * feature's failure.
     */
    fun isFatal(error: Throwable): Boolean = error is VirtualMachineError

    /**
     * The one handler of every seam: rethrows a cancellation (the coroutine is being cancelled, not failing) and a fatal
     * error (it goes on to the thread's uncaught-exception handler: the crash journal, then the platform ends the
     * process, which records it once, as a crash); reports anything else. A `CoroutineExceptionHandler` that calls it
     * and then degrades its feature is the background seam.
     */
    fun isolate(area: String, error: Throwable) {
        if (error is CancellationException || isFatal(error)) throw error
        report(area, error)
    }

    /**
     * Runs [block]; a failure that may be isolated ([isolate]) is reported and answered by [fallback] (the feature's
     * degraded value). Inline, so [block] may suspend.
     */
    inline fun <T> guard(area: String, fallback: (Throwable) -> T, block: () -> T): T = try {
        block()
    } catch (e: Throwable) {
        isolate(area, e)
        fallback(e)
    }
}

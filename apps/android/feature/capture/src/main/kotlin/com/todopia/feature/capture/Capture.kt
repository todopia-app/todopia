package com.todopia.feature.capture

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.todopia.core.Faults
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask

/**
 * The app's entry point to capture. The capture window only appends to the queue ([CaptureQueue]); the app installs
 * a [CaptureSink] once its store is loaded and drains: on start, and after every save made while it runs.
 *
 * ```
 * Capture.install { entries -> store.createInboxTasks(entries) }   // true once the entries are in the store
 * Capture.drain(context)                                            // the leftovers of while the app was dead
 * ```
 */
object Capture {
    @Volatile
    private var sink: CaptureSink? = null
    private val main = Handler(Looper.getMainLooper())

    /** Where a save's drain reads and deletes its files: a background thread, the sink alone runs on the main one. */
    internal var executor: Executor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "capture-drain").apply { isDaemon = true }
    }

    /** Installs the sink (replacing any earlier one). It must refuse (return false) while the store is not ready. */
    fun install(sink: CaptureSink) {
        this.sink = sink
    }

    /** Removes the sink: later saves wait in the queue until the next [install] and [drain]. */
    fun uninstall() {
        sink = null
    }

    /** The fault seam's name for a drain that failed (reliability spec §B). */
    const val AREA = "capture.drain"

    /**
     * Offers everything queued to the installed sink. Without a sink nothing is read or removed. A drain that throws (the
     * sink, the files) is reported and leaves the entries queued for the next drain: a capture is never lost to it.
     */
    fun drain(context: Context): DrainResult {
        val sink =
            sink ?: return DrainResult(delivered = 0, skipped = 0, pending = CaptureQueue.of(context).hasPending())
        return Faults.guard(AREA, { DrainResult(delivered = 0, skipped = 0, pending = true) }) {
            CaptureQueue.of(context).drain(sink)
        }
    }

    /**
     * How many captures wait in the queue (a refused drain's leftovers included): the app's "N captures are saved on this
     * phone" and the sign-out question. Reads the files: call it off the main thread. Null when they could not be read
     * (reported, as a drain's failure is): unknown, so Sign out asks rather than wipe them unasked.
     */
    fun queued(context: Context): Int? = Faults.guard(AREA, { null }) { CaptureQueue.of(context).peek().size }

    /**
     * Deletes everything queued, drained or not: the app calls it when the local data is wiped on sign-out, so one
     * account's undrained captures never land in another account's Inbox.
     */
    fun clear(context: Context) {
        CaptureQueue.of(context).clear()
    }

    /**
     * Called by the capture window after each save: when the app is here to take it, drains. The queue's file I/O runs on
     * a background thread; the sink is called on the main thread (the store lives there), the drain waiting for its answer.
     */
    internal fun saved(context: Context) {
        if (sink == null) return
        val queue = CaptureQueue.of(context)
        executor.execute {
            Faults.guard(AREA, {}) { queue.drain { entries -> onMain { sink?.accept(entries) ?: false } } }
        }
    }

    /**
     * Runs [block] on the main thread and returns its result; inline when already there. What [block] throws is thrown
     * here, as itself (not wrapped in the future's `ExecutionException`).
     */
    private fun onMain(block: () -> Boolean): Boolean {
        if (Looper.myLooper() == Looper.getMainLooper()) return block()
        val task = FutureTask(block)
        main.post(task)
        return try {
            task.get()
        } catch (e: ExecutionException) {
            throw e.cause ?: e
        }
    }
}

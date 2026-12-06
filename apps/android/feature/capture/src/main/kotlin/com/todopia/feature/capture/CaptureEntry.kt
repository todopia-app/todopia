package com.todopia.feature.capture

/** One captured task: the id the app must use for the task, the cleaned title and when it was written down. */
data class CaptureEntry(val id: String, val capturedAtMillis: Long, val title: String)

/** The app's side of the queue: turns entries into `task.create` commands into Inbox (spec §10). */
fun interface CaptureSink {
    /**
     * Takes [entries] (oldest first) and returns true when every one is now safe in the store; false leaves them all
     * in the queue for the next drain. Called on the thread that drains: the main thread for [Capture.saved]. The
     * entries may have been offered before (a crash between accept and delete), so skip ids already in the store.
     */
    fun accept(entries: List<CaptureEntry>): Boolean
}

/**
 * What one drain did: [delivered] entries the sink took, [skipped] lines that were corrupt, and whether entries
 * [pending] are still queued (a refusing sink, or another drain already running).
 */
data class DrainResult(val delivered: Int, val skipped: Int, val pending: Boolean)

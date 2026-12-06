package com.todopia.app.wiring

import com.todopia.feature.capture.CaptureEntry
import com.todopia.feature.capture.CaptureSink

/**
 * The session's side of the capture queue (spec §10): lock-screen captures become Inbox tasks with the id they were given
 * at capture (idempotent: an id already in the store is skipped). It refuses — the captures stay queued, nothing typed is
 * lost — while the store is not [ready] and while the account cannot edit ([canEdit], billing spec §5.4); the session
 * drains again once editing resumes. A [create] the runner did not run (refused, failed) keeps the whole batch queued:
 * the next drain offers it again and skips the ones already created. Main thread (the sink is called there).
 */
internal class CaptureIntake(
    private val ready: () -> Boolean,
    private val canEdit: () -> Boolean,
    private val has: (String) -> Boolean,
    /** Runs `task.create` for the entry; true when it ran. */
    private val create: (CaptureEntry) -> Boolean
) : CaptureSink {
    override fun accept(entries: List<CaptureEntry>): Boolean {
        if (!ready() || !canEdit()) return false
        var all = true
        for (e in entries) if (!has(e.id) && !create(e)) all = false
        return all
    }
}

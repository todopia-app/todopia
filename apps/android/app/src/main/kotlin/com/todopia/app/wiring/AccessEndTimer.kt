package com.todopia.app.wiring

import com.todopia.sync.Access
import java.time.Instant

/**
 * One exact re-check of access at its end (billing spec §5.4; the web engine's timer at `access_until`): while the
 * account can edit and its access ends, [onEnd] runs at that instant, so the shell's copy (the strip, the editor's
 * read-only fields) flips with the runner, which reads the clock on every run, instead of up to a minute later. Re-armed
 * by every [arm] with a new end (a renewal, a new row); none without an end or once editing is paused. Main thread.
 */
internal class AccessEndTimer(
    private val clock: () -> Instant,
    /** Runs the block after the delay (ms); returns what cancels it. */
    private val schedule: (delayMs: Long, block: () -> Unit) -> () -> Unit,
    private val onEnd: () -> Unit
) {
    private var armedFor: Instant? = null
    private var cancel: (() -> Unit)? = null

    /** The end it waits for now, if any. */
    val armed: Instant? get() = armedFor

    fun arm(access: Access) {
        val until = access.accessUntil?.takeIf { access.canEdit }
        if (until == armedFor) return
        stop()
        if (until == null) return
        armedFor = until
        // A millisecond past the end: the check then reads the access as ended.
        val delay = (until.toEpochMilli() - clock().toEpochMilli() + 1).coerceAtLeast(0)
        cancel = schedule(delay) {
            armedFor = null
            cancel = null
            onEnd()
        }
    }

    fun stop() {
        cancel?.invoke()
        cancel = null
        armedFor = null
    }
}

// No web twin: what the alarm, a boot and the notification's buttons do (spec §11). The web's service worker shows a push
// and the server's queue decides what is next; here the stored fires deliver and the app's hook recomputes.
package com.todopia.feature.reminders

import com.todopia.core.Clock
import com.todopia.core.Faults
import com.todopia.model.reminders.ReminderFires
import java.time.Duration
import java.time.LocalDate
import java.time.format.DateTimeParseException
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The reminders' behaviour, free of receivers. Delivery needs no store: it reads the stored fires and the app's
 * [hook] only to freshen their words and clock style; the re-arm asks the hook, and when the hook is absent, slow or
 * fails it re-arms from what was stored. Main thread.
 */
internal class ReminderEngine(
    private val store: ReminderStore,
    private val scheduler: ReminderScheduler,
    private val notifier: ReminderNotifier,
    private val clock: Clock,
    private val hook: ReminderHook?,
    private val budgetMs: Long = BUDGET_MS
) {
    /** The alarm, a boot, a time or zone change, an app update: deliver what is due, then re-arm. */
    suspend fun onWake() {
        deliverDue()
        recompute()
    }

    /** Posts the stored fires that are due and not more than an hour late, and forgets every due one. */
    fun deliverDue() {
        val now = clock.now()
        val stored = store.read()
        val due = stored.filter { !it.fire.fireAt.isAfter(now) }
        if (due.isEmpty()) return
        val posted = HashSet<String>()
        for (s in due.sortedBy { it.fire.fireAt }) {
            if (ReminderFires.isTooLate(s.fire, now)) continue
            val content = notifier.contentOf(s, hook?.taskInfo(s.fire.taskId), hook?.hour12(), now)
            if (posted.add(content.tag)) notifier.post(content)
        }
        store.write(stored - due.toSet())
    }

    /**
     * Asks the app for the fires and re-arms; from the stored fires when the app does not answer in time. What is due is
     * delivered first: the app's fires are all after now, so a stored fire whose alarm has not run yet (an inexact alarm,
     * Doze, a receiver queued behind the app) would be overwritten and lost.
     */
    suspend fun recompute() {
        deliverDue()
        val h = hook
        val fires = if (h == null) null else guarded { h.computeFires(clock.now()) }
        if (h == null || fires == null) {
            scheduler.rearm()
            return
        }
        val infos = fires.map { it.taskId }.distinct().take(ReminderScheduler.MAX_STORED)
            .mapNotNull { id -> h.taskInfo(id)?.let { id to it } }.toMap()
        scheduler.reschedule(fires, infos, h.hour12())
    }

    /**
     * The notification's Complete: the hook's toggle-done, then the notification goes (and its snooze). One the app
     * refused (editing paused) or could not run leaves the notification in place.
     */
    suspend fun complete(content: ReminderContent) {
        val h = hook ?: return
        val occurrence = content.occurrence?.let {
            try {
                LocalDate.parse(it)
            } catch (_: DateTimeParseException) {
                null
            }
        }
        if (guarded { h.complete(content.taskId, occurrence) } != true) return
        notifier.cancel(content.tag)
        scheduler.cancelSnooze(content.tag)
        recompute()
    }

    /** The notification's Snooze 10 min: it goes, and its own alarm re-posts it. */
    fun snooze(content: ReminderContent) {
        notifier.cancel(content.tag)
        scheduler.scheduleSnooze(content, clock.now().plus(SNOOZE))
    }

    /** A snooze's alarm: the same notification again (the snooze is spent). */
    fun onSnoozeDue(content: ReminderContent) {
        scheduler.forgetSnooze(content.tag)
        notifier.post(content)
    }

    /**
     * Null on a timeout or a failure (reported: the crash journal): the caller keeps what it had. A cancellation and a
     * VM error are passed on (`Faults.guard`).
     */
    private suspend fun <T : Any> guarded(block: suspend () -> T): T? =
        Faults.guard("${Reminders.AREA}.hook", { null }) { withTimeoutOrNull(budgetMs) { block() } }

    companion object {
        /** What the hook may take: a receiver has about ten seconds in all. */
        const val BUDGET_MS = 6_000L

        val SNOOZE: Duration = Duration.ofMinutes(10)
    }
}

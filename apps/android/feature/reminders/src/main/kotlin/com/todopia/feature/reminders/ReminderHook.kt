// No web twin: the seam through which the app lends this module its store (spec §11). The web's server computes the
// queue; here the app computes it with `ReminderFires` over its store and this module only arms alarms and posts.
package com.todopia.feature.reminders

import com.todopia.model.reminders.Fire
import java.time.Instant
import java.time.LocalDate

/** What a notification shows of a task: its [title] and the name of its list (the body), null for none. */
data class TaskInfo(val title: String, val listName: String?)

/**
 * The app's side of the reminders. Every call is made on the main thread (the store is main-thread confined, root
 * invariant 1 of `apps/android/AGENTS.md`), from a receiver that has about ten seconds: a suspending function that waits
 * for the store to hydrate is cut off after a few, and the reminders then run from what was stored last.
 */
interface ReminderHook {
    /**
     * The next fire after [now] of every reminder of every task, from `ReminderFires.next(task, deviceZone, now)` over the
     * store. Suspends until the store is hydrated; returns an empty list when nothing is due to fire (also when signed
     * out), which cancels the alarm.
     */
    suspend fun computeFires(now: Instant): List<Fire>

    /**
     * Completes the task, or one occurrence of a repeating task ([occurrenceDate] is the occurrence's date, null for the
     * task itself): the toggle-done command. Suspends until the store is hydrated. False when the app refused it (editing
     * is paused on the account, billing spec): the notification then stays as it is, not dismissed as if done.
     */
    suspend fun complete(taskId: String, occurrenceDate: LocalDate?): Boolean

    /** The task's title and list name now, or null while the store is not loaded or the task is gone. Never suspends. */
    fun taskInfo(taskId: String): TaskInfo?

    /**
     * The user's clock style now (`Preferences.hour12`: 12-hour only when `user_settings.time_format` says so,
     * 24-hour by default), or null while the store or its settings row is not loaded. Never suspends.
     */
    fun hour12(): Boolean?
}

// No web twin: the seams between the widgets and the app (spec §9 "Wiring").
package com.todopia.feature.appwidget

import com.todopia.core.Clock
import com.todopia.core.Faults
import com.todopia.model.repeat.DeleteScope
import com.todopia.model.schedule.Schedule
import com.todopia.model.settings.Preferences
import com.todopia.model.store.PlannerReader
import java.time.ZoneId
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/**
 * What a widget update reads: the visible store, the synced preferences and the device zone. The [reader] is the app's
 * main-thread-confined snapshot: it is valid only for the synchronous code that runs right after [WidgetDataSource.load]
 * returns, on the main thread.
 */
class WidgetData(val reader: PlannerReader, val preferences: Preferences, val zone: ZoneId)

/** The app's side of the widgets' reads. */
fun interface WidgetDataSource {
    /**
     * The current data, called on the main thread. In a cold process the app hydrates its store first and the call
     * suspends until it has: a widget update never reads a half-loaded store. Must not throw for "not signed in":
     * return the empty store (the widgets then show their empty state).
     */
    suspend fun load(): WidgetData
}

/**
 * The app's side of the widgets' writes: the command layer (apps/android/AGENTS.md invariant 3). Each call is one command,
 * one undo step, run on the main thread.
 */
interface WidgetActions {
    /**
     * Completes ([done] true) or reopens a task, from a checkbox tap. [occurrenceDate] (`YYYY-MM-DD`) names the occurrence
     * of a repeating task the row stood for (the current one of a due-mode series, or a future one), null for a plain task.
     * Runs on the main thread. A task that is already in the asked state is left alone (a stale widget taps twice).
     * Returns the task that now shows the asked state — an occurrence's closed copy, else [taskId] — or null when nothing
     * ran: the Calendar sheet follows it.
     */
    suspend fun toggleDone(taskId: String, occurrenceDate: String?, done: Boolean): String?

    /**
     * Gives a task (or the occurrence [occurrenceDate] of a repeating one) a new [schedule]: the Calendar sheet's drop, shift,
     * day step or all-day switch. The app runs the calendar's own drop command (`task.setSchedule`), which detaches an
     * occurrence as a calendar drag does. Returns the task that now holds [schedule] (an occurrence's detached copy, else
     * [taskId]), or null when nothing changed: the sheet follows the returned task.
     */
    suspend fun reschedule(taskId: String, occurrenceDate: String?, schedule: Schedule): String?

    /** Creates a task titled [title] with [schedule] in the Inbox: the Calendar sheet's new task (`task.create`). */
    suspend fun create(title: String, schedule: Schedule)

    /**
     * Deletes a task from the Calendar sheet: to the trash with its subtree (`task.delete`), or — [scope] given, for the
     * occurrence [occurrenceDate] of a repeating task — by the delete question's answer (`task.deleteRepeat`). One undo
     * step. True when it ran.
     */
    suspend fun delete(taskId: String, occurrenceDate: String?, scope: DeleteScope?): Boolean

    /**
     * Whether the account may edit now: false while editing is paused (a lapsed account reads only, billing spec). The
     * Calendar sheet asks before each write and shows the paused notice instead. Suspends until the store is hydrated.
     */
    suspend fun canEdit(): Boolean = true
}

/** The wiring the app installs once in `Application.onCreate`, before any widget receiver can run. */
object WidgetHost {
    internal class Wiring(
        val dataSource: WidgetDataSource,
        val actions: WidgetActions,
        val clock: Clock,
        val scope: CoroutineScope,
        val renderDispatcher: CoroutineDispatcher
    )

    /** The fault seam's name for a widget update or action that failed. */
    const val AREA = "widget"

    @Volatile
    private var wiring: Wiring? = null

    /**
     * Installs the app's data and actions. [clock] is "now" (the system clock in the app); [dispatcher] runs the updates:
     * the main thread, where the store lives. [renderDispatcher] runs the RemoteViews rendering and the launcher hand-off
     * (bitmaps, a binder call per widget), which touch no store: a background pool.
     */
    fun install(
        dataSource: WidgetDataSource,
        actions: WidgetActions,
        clock: Clock = Clock.System,
        dispatcher: CoroutineDispatcher = Dispatchers.Main.immediate,
        renderDispatcher: CoroutineDispatcher = Dispatchers.Default
    ) {
        // A widget job that throws past its own catches (an Error such as a stripped class) is reported and ends alone:
        // the launcher keeps the widget's last views (reliability spec §B).
        val faults = CoroutineExceptionHandler { _, e -> Faults.isolate(AREA, e) }
        // A new wiring is a new process as far as the launcher's views go: nothing has been handed over yet.
        WidgetUpdater.forgetAll()
        wiring =
            Wiring(dataSource, actions, clock, CoroutineScope(SupervisorJob() + dispatcher + faults), renderDispatcher)
    }

    /** The installed wiring, or null while the app has not installed it (a widget then keeps what it shows). */
    internal fun current(): Wiring? = wiring

    /** Forgets the wiring (tests). */
    internal fun reset() {
        wiring = null
    }
}

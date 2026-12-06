// No web twin: the module's entry point for the app (spec §11).
package com.todopia.feature.reminders

import android.content.Context
import android.text.format.DateFormat
import com.todopia.core.Clock
import com.todopia.core.Faults
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * What the app does with the reminders:
 * - `Application.onCreate`: [install] (before any receiver can run in a cold process).
 * - after every store change (debounced), when the store has hydrated and when the user changes a reminder or the device
 *   zone: [reschedule].
 * - on sign-out (the store is wiped): [clear].
 * - when the first reminder is set: ask [ReminderPermissions.needsNotificationPermission] and
 *   [ReminderPermissions.canScheduleExact] (its settings intent).
 */
object Reminders {
    /** Everything the receivers need, built once per install. */
    internal class Wiring(
        val scope: CoroutineScope,
        val store: ReminderStore,
        val scheduler: ReminderScheduler,
        val notifier: ReminderNotifier,
        val engine: ReminderEngine
    )

    private class Config(
        val hook: ReminderHook?,
        val clock: Clock,
        val zone: () -> ZoneId,
        val hour12: ((Context) -> Boolean)?,
        val locale: ((Context) -> Locale)?,
        val scope: CoroutineScope
    )

    /** The fault seam's name for reminder work that failed (reliability spec §B). */
    const val AREA = "reminders"

    // A job that throws past the engine's guards is reported and ends alone: the alarm stays armed from the stored fires.
    private val mainScope: CoroutineScope by lazy {
        CoroutineScope(
            SupervisorJob() + Dispatchers.Main.immediate + CoroutineExceptionHandler { _, e -> Faults.isolate(AREA, e) }
        )
    }

    @Volatile
    private var config: Config? = null

    @Volatile
    private var wiring: Wiring? = null

    /** Wires the app's [hook] in. Call it once, in `Application.onCreate`. */
    fun install(hook: ReminderHook) = install(hook, Clock.System, ZoneId::systemDefault, null, null, mainScope)

    internal fun install(
        hook: ReminderHook?,
        clock: Clock,
        zone: () -> ZoneId,
        hour12: ((Context) -> Boolean)?,
        locale: ((Context) -> Locale)?,
        scope: CoroutineScope
    ) {
        config = Config(hook, clock, zone, hour12, locale, scope)
        wiring = null
    }

    /** Forgets the wiring (tests). */
    internal fun reset() {
        config = null
        wiring = null
    }

    /**
     * Asks the app for the fires and re-arms the alarm; delivers nothing. Cheap to call often: it is one hook call and one
     * alarm. Does nothing without a hook installed.
     */
    fun reschedule(context: Context) {
        val w = wiring(context)
        w.scope.launch { w.engine.recompute() }
    }

    /** Cancels the alarm, forgets the stored fires and takes the showing reminders away (sign-out). */
    fun clear(context: Context) {
        val w = wiring(context)
        w.scheduler.clear()
        w.notifier.cancelAll()
    }

    internal fun wiring(context: Context): Wiring = wiring ?: build(context.applicationContext).also { wiring = it }

    private fun build(context: Context): Wiring {
        val c = config ?: Config(null, Clock.System, ZoneId::systemDefault, null, null, mainScope)
        val store = ReminderStore(context)
        val scheduler = ReminderScheduler(context, c.clock, store)
        val notifier = ReminderNotifier(
            context,
            c.clock,
            c.zone,
            hour12 = { c.hour12?.invoke(context) ?: !DateFormat.is24HourFormat(context) },
            locale = { c.locale?.invoke(context) ?: context.resources.configuration.locales[0] }
        )
        return Wiring(c.scope, store, scheduler, notifier, ReminderEngine(store, scheduler, notifier, c.clock, c.hook))
    }
}

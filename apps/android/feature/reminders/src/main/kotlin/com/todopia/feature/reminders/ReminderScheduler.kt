// No web twin: the device's one alarm (spec §11). The web's server holds a queue and pushes; the device arms
// AlarmManager for the earliest fire and keeps the next few in a file.
package com.todopia.feature.reminders

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.PendingIntentCompat
import com.todopia.core.Clock
import com.todopia.model.reminders.Fire
import java.time.Instant

/**
 * Arms ONE alarm for the earliest fire strictly after now: `setExactAndAllowWhileIdle` when exact alarms are allowed,
 * otherwise `setAndAllowWhileIdle` (inexact, but it runs in Doze: `setWindow` would wait for a maintenance window and
 * come later than the hour a fire may be late). The pending fires (the earliest [MAX_STORED], with their tasks' words)
 * are kept in the [store]. Also owns the snoozes' own alarms. Main thread.
 */
internal class ReminderScheduler(
    private val context: Context,
    private val clock: Clock,
    private val store: ReminderStore = ReminderStore(context)
) {
    private val alarms: AlarmManager get() = context.getSystemService(AlarmManager::class.java)

    /**
     * Stores the earliest fires and arms the alarm for the first one after now; cancels it when there is none. [infos] gives
     * the words of the tasks it knows; a task it does not know keeps the words of its previously stored fires.
     */
    fun reschedule(fires: List<Fire>, infos: Map<String, TaskInfo> = emptyMap(), hour12: Boolean? = null) {
        val previous = store.read().associateBy { it.fire.taskId }
        val kept = fires.sortedBy { it.fireAt }.take(MAX_STORED).map { fire ->
            val info = infos[fire.taskId]
            val old = previous[fire.taskId]
            StoredFire(
                fire,
                title = info?.title ?: old?.title.orEmpty(),
                list = if (info !=
                    null
                ) {
                    info.listName
                } else {
                    old?.list
                },
                hour12 = hour12 ?: old?.hour12 ?: false
            )
        }
        store.write(kept)
        armEarliest(kept)
    }

    /** Arms the alarm for the earliest stored fire after now, without the store: boot, a time change. */
    fun rearm() = armEarliest(store.read())

    /** Cancels the alarm and every snooze's, and forgets the stored fires (sign-out). */
    fun clear() {
        store.snoozes().forEach(::cancelSnoozeAlarm)
        store.clearSnoozes()
        store.clear()
        cancelFire()
    }

    /** Re-posts [content] at [at], on its own alarm (the snooze: device-local, nothing synced). */
    fun scheduleSnooze(content: ReminderContent, at: Instant) {
        store.addSnooze(content.tag)
        arm(at, snoozeIntent(content))
    }

    /** Forgets a task's snooze (it was completed). */
    fun cancelSnooze(tag: String) {
        cancelSnoozeAlarm(tag)
        store.removeSnooze(tag)
    }

    /** A snooze that has fired: it is not tracked any more (its alarm is spent). */
    fun forgetSnooze(tag: String) = store.removeSnooze(tag)

    private fun cancelSnoozeAlarm(tag: String) {
        val pending = snoozeIntent(ReminderContent(tag, "", null, "", null))
        alarms.cancel(pending)
        pending.cancel()
    }

    private fun armEarliest(stored: List<StoredFire>) {
        val now = clock.now()
        val next = stored.filter { it.fire.fireAt.isAfter(now) }.minByOrNull { it.fire.fireAt }
        if (next == null) cancelFire() else arm(next.fire.fireAt, fireIntent())
    }

    private fun cancelFire() {
        val pending = fireIntent()
        alarms.cancel(pending)
        pending.cancel()
    }

    private fun arm(at: Instant, pending: PendingIntent) {
        val ms = at.toEpochMilli()
        if (ReminderPermissions.canScheduleExact(context)) {
            try {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, ms, pending)
                return
            } catch (_: SecurityException) {
                // The grant was revoked between the check and the call: the window below is the answer.
            }
        }
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, ms, pending)
    }

    private fun fireIntent(): PendingIntent =
        broadcast(FIRE_REQUEST, ReminderIntents.toReceiver(context, ReminderIntents.ACTION_FIRE))

    private fun snoozeIntent(content: ReminderContent): PendingIntent = broadcast(
        SNOOZE_REQUEST,
        ReminderIntents.toReceiver(context, ReminderIntents.ACTION_SNOOZE_DUE)
            .setData(ReminderIntents.dataOf(content.tag))
            .also { content.putInto(it) }
    )

    private fun broadcast(requestCode: Int, intent: Intent): PendingIntent = requireNotNull(
        PendingIntentCompat.getBroadcast(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT, false)
    )

    companion object {
        /** How many pending fires are kept (the earliest). */
        const val MAX_STORED = 32

        private const val FIRE_REQUEST = 1
        private const val SNOOZE_REQUEST = 2
    }
}

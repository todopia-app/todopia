// No web twin: the one inexact alarm that re-renders the widgets after local midnight (spec §9 "Updates"), and the receiver
// of it and of the time, zone, locale and boot broadcasts.
package com.todopia.feature.appwidget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import com.todopia.core.atWallTime
import com.todopia.core.wallClock
import java.time.Instant
import java.time.ZoneId

internal object WidgetSchedule {
    /** The alarm's own action; the system ones (time, zone, locale, boot, update) are in the manifest
     * (DATE_CHANGED is not delivered to a manifest receiver since API 26: the midnight alarm covers it). */
    internal const val ACTION_MIDNIGHT = "com.todopia.widget.action.MIDNIGHT"

    /** The Calendar widget's quarter-hour redraw (its now line). */
    internal const val ACTION_TICK = "com.todopia.widget.action.TICK"

    /** How often a Calendar widget that shows today is redrawn. */
    internal const val TICK_MS = 15 * 60_000L

    /** The broadcasts that re-render the widgets (the manifest's filter, checked again in the receiver). */
    internal val TRIGGERS: Set<String> = setOf(
        ACTION_MIDNIGHT,
        ACTION_TICK,
        Intent.ACTION_TIME_CHANGED,
        Intent.ACTION_TIMEZONE_CHANGED,
        Intent.ACTION_LOCALE_CHANGED,
        Intent.ACTION_BOOT_COMPLETED,
        Intent.ACTION_MY_PACKAGE_REPLACED
    )

    /** The alarm fires this long after midnight, so a slightly early firing still lands on the new day. */
    private const val SLACK_MS = 1_000L

    /** The first millisecond to render after: local midnight of the day after [now] in [zone]. */
    fun nextMidnightMillis(now: Instant, zone: ZoneId): Long =
        atWallTime(wallClock(now, zone).day + 1, 0, zone).toEpochMilli() + SLACK_MS

    /** Arms the alarm for the next local midnight; arming again replaces it. Inexact and not waking: nothing to show at 00:00. */
    fun armMidnight(context: Context, now: Instant, zone: ZoneId) {
        val manager = context.getSystemService(AlarmManager::class.java) ?: return
        manager.setAndAllowWhileIdle(AlarmManager.RTC, nextMidnightMillis(now, zone), pending(context))
    }

    /** The first millisecond after [now] on a quarter hour (the next tick), plus the slack. */
    fun nextTickMillis(now: Instant): Long = (now.toEpochMilli() / TICK_MS + 1) * TICK_MS + SLACK_MS

    /**
     * Arms (or, without a Calendar widget showing today, cancels) the quarter-hour redraw. Inexact and not waking (`RTC`):
     * a sleeping device shows nothing, and the system delivers it when the device wakes.
     */
    fun armTick(context: Context, now: Instant, on: Boolean) {
        val manager = context.getSystemService(AlarmManager::class.java) ?: return
        if (on) {
            manager.set(
                AlarmManager.RTC,
                nextTickMillis(now),
                tickPending(context)
            )
        } else {
            manager.cancel(tickPending(context))
        }
    }

    fun cancel(context: Context) {
        val manager = context.getSystemService(AlarmManager::class.java) ?: return
        manager.cancel(pending(context))
        manager.cancel(tickPending(context))
    }

    private fun pending(context: Context): PendingIntent = broadcast(context, ACTION_MIDNIGHT, MIDNIGHT_REQUEST)

    private fun tickPending(context: Context): PendingIntent = broadcast(context, ACTION_TICK, TICK_REQUEST)

    private fun broadcast(context: Context, action: String, request: Int): PendingIntent = PendingIntent.getBroadcast(
        context,
        request,
        Intent(action).setComponent(ComponentName(context, WidgetTimeReceiver::class.java)),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    private const val MIDNIGHT_REQUEST = 0
    private const val TICK_REQUEST = 1
}

/** Midnight, a time or zone change, a new locale, a boot or an app update: render every widget again; a tick, the calendars. */
class WidgetTimeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action !in WidgetSchedule.TRIGGERS) return
        // A tick only moves the Calendar widgets' now lines; everything else redraws every widget.
        val only = if (intent.action == WidgetSchedule.ACTION_TICK) {
            val manager = AppWidgetManager.getInstance(context) ?: return
            WidgetProviders.idsOf(context, manager, WidgetKind.CALENDAR).ifEmpty { return }
        } else {
            null
        }
        WidgetUpdater.updateFromReceiver(context, only, goAsync())
    }
}

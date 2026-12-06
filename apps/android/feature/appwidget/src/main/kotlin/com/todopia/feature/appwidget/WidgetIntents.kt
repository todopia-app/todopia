// No web twin: the intents the widgets fire. The app agrees with the widgets through the constants of this object
// (spec §9 "Interaction"): the two open actions below arrive at the app's launcher activity.
package com.todopia.feature.appwidget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.app.PendingIntentCompat

/** What the widgets send, and what the app must handle. */
object WidgetIntents {
    /**
     * Open a task: [EXTRA_TASK_ID] and, for an occurrence of a repeating task, [EXTRA_OCCURRENCE] (`YYYY-MM-DD`). Delivered to
     * the app's launcher activity (explicit component, flags `NEW_TASK | SINGLE_TOP`): handle it in `onCreate` and `onNewIntent`.
     */
    const val ACTION_OPEN_TASK = "com.todopia.action.OPEN_TASK"

    /** Open the calendar on a day: [EXTRA_DAY] (`YYYY-MM-DD`). Delivered like [ACTION_OPEN_TASK]. */
    const val ACTION_OPEN_DAY = "com.todopia.action.OPEN_DAY"

    const val EXTRA_TASK_ID = "com.todopia.extra.TASK_ID"
    const val EXTRA_OCCURRENCE = "com.todopia.extra.OCCURRENCE"
    const val EXTRA_DAY = "com.todopia.extra.DAY"

    /** The capture window, addressed by name: features never depend on features (`:feature:capture` owns both strings). */
    internal const val ACTION_CAPTURE = "com.todopia.action.CAPTURE"
    internal const val CAPTURE_ACTIVITY = "com.todopia.feature.capture.CaptureActivity"

    // What a collection row's fill-in intent says, to the trampoline activity. Short keys and values: every row, card and
    // empty hour carries a fill-in, all of them parceled inside the widget's RemoteViews, whose size is the launcher's
    // work on its main thread (a Calendar widget had 1 KB of long keys per empty hour).
    internal const val EXTRA_OP = "tp.op"
    internal const val FILL_TASK = "tp.t"
    internal const val FILL_OCCURRENCE = "tp.o"
    internal const val FILL_DAY = "tp.d"
    internal const val FILL_DONE = "tp.dn"
    internal const val FILL_WIDGET = "tp.w"
    internal const val OP_OPEN_TASK = "ot"
    internal const val OP_OPEN_DAY = "od"
    internal const val OP_TOGGLE = "tg"

    /** A Calendar card's tap: the sheet on the task ([SheetSeed] in the extras). */
    internal const val OP_EDIT = "ed"

    /** A Calendar widget's empty hour: the sheet adding a task at that hour ([SheetSeed] in the extras). */
    internal const val OP_CREATE = "cr"

    /** A Calendar widget's "Earlier" row: show the whole day ([FILL_WIDGET]). */
    internal const val OP_EARLIER = "ea"
    internal const val EXTRA_DONE = "com.todopia.widget.DONE"
    internal const val EXTRA_WIDGET_ID = "com.todopia.widget.WIDGET_ID"
    internal const val EXTRA_DELTA = "com.todopia.widget.DELTA"

    /** The Calendar widget's header: page by [EXTRA_DELTA] days, back to today, the next day count, the earlier hours. */
    internal const val ACTION_PAGE = "com.todopia.widget.action.PAGE"
    internal const val ACTION_TODAY = "com.todopia.widget.action.TODAY"
    internal const val ACTION_CYCLE_DAYS = "com.todopia.widget.action.CYCLE_DAYS"
    internal const val ACTION_EARLIER = "com.todopia.widget.action.EARLIER"

    /** The broadcasts that change a Calendar widget's view state (the receiver's filter). */
    internal val VIEW_ACTIONS = setOf(ACTION_PAGE, ACTION_TODAY, ACTION_CYCLE_DAYS, ACTION_EARLIER)

    /** The scheme of the data URIs that keep per-item pending intents apart (extras do not make two intents differ). */
    private const val SCHEME = "todopia-widget"

    /** The launcher's check response adds this to the fill-in (`RemoteViews.EXTRA_CHECKED`, API 31). */
    internal const val EXTRA_CHECKED = "android.widget.extra.CHECKED"

    /** The broadcast the trampoline sends to [WidgetActionReceiver]. */
    internal const val ACTION_TOGGLE = "com.todopia.widget.action.TOGGLE"

    private const val CAPTURE_REQUEST = 1
    private const val TEMPLATE_REQUEST = 2
    private const val OPEN_DAY_REQUEST_BASE = 100_000

    @Volatile
    private var launchComponent: ComponentName? = null

    @Volatile
    private var resolved = false

    /**
     * The activity behind the app's launcher entry (one package-manager query per process), null when the package has
     * none. The entry is an alias that changes with the app icon (app icons spec §5), so a pending intent names the
     * alias's target, which stays.
     */
    private fun launcher(context: Context): ComponentName? {
        if (!resolved) {
            val pm = context.packageManager
            launchComponent = pm.getLaunchIntentForPackage(context.packageName)?.component?.let { entry ->
                val target = pm.getActivityInfo(entry, 0).targetActivity
                if (target != null) ComponentName(entry.packageName, target) else entry
            }
            resolved = true
        }
        return launchComponent
    }

    /** Forgets the resolved launcher (tests). */
    internal fun reset() {
        resolved = false
        launchComponent = null
    }

    /** An intent for the app's launcher activity. */
    private fun toApp(context: Context, action: String): Intent {
        val intent = Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val component = launcher(context)
        return if (component != null) intent.setComponent(component) else intent.setPackage(context.packageName)
    }

    internal fun openTask(context: Context, taskId: String, occurrence: String?): Intent =
        toApp(context, ACTION_OPEN_TASK).putExtra(EXTRA_TASK_ID, taskId).apply {
            if (occurrence != null) putExtra(EXTRA_OCCURRENCE, occurrence)
        }

    internal fun openDay(context: Context, dayIso: String): Intent =
        toApp(context, ACTION_OPEN_DAY).putExtra(EXTRA_DAY, dayIso)

    /** The capture window's intent: the same one every capture entry point fires. */
    internal fun capture(context: Context): Intent = Intent(ACTION_CAPTURE)
        .setComponent(ComponentName(context.packageName, CAPTURE_ACTIVITY))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)

    internal fun capturePending(context: Context): PendingIntent = activity(context, CAPTURE_REQUEST, capture(context))

    /** Opens the calendar on a day; one pending intent per day (the request code is the epoch day). */
    internal fun openDayPending(context: Context, epochDay: Int, dayIso: String): PendingIntent =
        activity(context, OPEN_DAY_REQUEST_BASE + epochDay, openDay(context, dayIso))

    /**
     * The collection's pending-intent template: the trampoline activity, mutable so a row's fill-in intent can say what the
     * tap means (a collection takes one template, and rows have two kinds of taps).
     */
    internal fun template(context: Context): PendingIntent {
        val intent = Intent().setComponent(ComponentName(context, WidgetTrampolineActivity::class.java))
        return requireNotNull(
            PendingIntentCompat.getActivity(context, TEMPLATE_REQUEST, intent, PendingIntent.FLAG_UPDATE_CURRENT, true)
        )
    }

    /** A row's tap on its body: open the task. */
    internal fun openTaskFillIn(taskId: String, occurrence: String?): Intent =
        Intent().putExtra(EXTRA_OP, OP_OPEN_TASK).putExtra(FILL_TASK, taskId).apply {
            if (occurrence != null) putExtra(FILL_OCCURRENCE, occurrence)
        }

    /** A day header's (or an empty day's) tap: open the calendar on that day. */
    internal fun openDayFillIn(dayIso: String): Intent =
        Intent().putExtra(EXTRA_OP, OP_OPEN_DAY).putExtra(FILL_DAY, dayIso)

    /** A row's tap on its checkbox: [done] is the state it asks for (an API 31 check response overrides it). */
    internal fun toggleFillIn(taskId: String, occurrence: String?, done: Boolean): Intent =
        Intent().putExtra(EXTRA_OP, OP_TOGGLE).putExtra(FILL_TASK, taskId).putExtra(FILL_DONE, done).apply {
            if (occurrence != null) putExtra(FILL_OCCURRENCE, occurrence)
        }

    /** A Calendar card's tap: the sheet on [seed]'s task. */
    internal fun editFillIn(seed: SheetSeed): Intent = seed.into(Intent().putExtra(EXTRA_OP, OP_EDIT))

    /** An empty hour's tap: the sheet adding a task ([seed] has no task id). */
    internal fun createFillIn(seed: SheetSeed): Intent = seed.into(Intent().putExtra(EXTRA_OP, OP_CREATE))

    /** The "Earlier" row's tap. */
    internal fun earlierFillIn(widgetId: Int): Intent =
        Intent().putExtra(EXTRA_OP, OP_EARLIER).putExtra(FILL_WIDGET, widgetId)

    /** The sheet (an explicit activity of this module, a task of its own over the home screen). */
    internal fun sheet(context: Context, seed: SheetSeed): Intent = seed.into(
        Intent(context, WidgetSheetActivity::class.java)
            // A second tap replaces the open sheet; the sheet animates itself in.
            .addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION
            )
    )

    /**
     * The sheet adding a task on [dayIso] at [hour] in the default Calendar look: what an empty hour of a Calendar widget
     * opens (the device smoke suite opens it so).
     */
    fun newTaskSheet(context: Context, dayIso: String, hour: Int): Intent =
        sheet(context, SheetSeed.create(AppWidgetManager.INVALID_APPWIDGET_ID, dayIso, hour, theme = ""))

    /** A bar's tap (outside the collection): the sheet on its task, one pending intent per widget and item. */
    internal fun sheetPending(context: Context, seed: SheetSeed): PendingIntent {
        val intent = sheet(context, seed).setData(itemUri("edit", seed.widgetId, seed.key()))
        return activity(context, seed.widgetId, intent)
    }

    /**
     * A bar's checkbox (outside the collection): a mutable broadcast so the launcher's API 31 check response can add
     * `EXTRA_CHECKED`; [done] is the state asked for below API 31.
     */
    internal fun togglePending(
        context: Context,
        widgetId: Int,
        taskId: String,
        occurrence: String?,
        done: Boolean
    ): PendingIntent {
        val intent = toggleBroadcast(context, taskId, occurrence, done)
            .setData(itemUri("toggle", widgetId, "$taskId/${occurrence.orEmpty()}"))
        return requireNotNull(
            PendingIntentCompat.getBroadcast(context, widgetId, intent, PendingIntent.FLAG_UPDATE_CURRENT, true)
        )
    }

    /**
     * One of the Calendar header's buttons: [action] for widget [widgetId] with [delta] (the days to page by, or the day
     * count the chip switches to).
     */
    internal fun viewPending(context: Context, widgetId: Int, action: String, delta: Int = 0): PendingIntent {
        val intent = Intent(action)
            .setComponent(ComponentName(context, WidgetActionReceiver::class.java))
            .setData(itemUri(action.substringAfterLast('.').lowercase(), widgetId, delta.toString()))
            .putExtra(EXTRA_WIDGET_ID, widgetId)
            .putExtra(EXTRA_DELTA, delta)
        return requireNotNull(
            PendingIntentCompat.getBroadcast(context, widgetId, intent, PendingIntent.FLAG_UPDATE_CURRENT, false)
        )
    }

    /** The view-state broadcast the trampoline sends for the "Earlier" row (a collection item has only fill-ins). */
    internal fun earlierBroadcast(context: Context, widgetId: Int): Intent = Intent(ACTION_EARLIER)
        .setComponent(ComponentName(context, WidgetActionReceiver::class.java))
        .putExtra(EXTRA_WIDGET_ID, widgetId)

    private fun itemUri(kind: String, widgetId: Int, item: String): Uri =
        Uri.Builder().scheme(SCHEME).authority(kind).appendPath(widgetId.toString()).appendPath(item).build()

    /** The broadcast that runs a toggle: from the trampoline to the receiver. */
    internal fun toggleBroadcast(context: Context, taskId: String, occurrence: String?, done: Boolean): Intent =
        Intent(ACTION_TOGGLE)
            .setComponent(ComponentName(context, WidgetActionReceiver::class.java))
            .putExtra(EXTRA_TASK_ID, taskId)
            .putExtra(EXTRA_DONE, done)
            .apply { if (occurrence != null) putExtra(EXTRA_OCCURRENCE, occurrence) }

    private fun activity(context: Context, requestCode: Int, intent: Intent): PendingIntent = requireNotNull(
        PendingIntentCompat.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT, false)
    )
}

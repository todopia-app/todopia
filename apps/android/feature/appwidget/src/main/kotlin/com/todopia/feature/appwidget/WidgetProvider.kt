// No web twin: the four AppWidgetProviders (spec §9). They only hand over to [WidgetUpdater]: a cold process has already
// run `Application.onCreate`, which installed the [WidgetHost].
package com.todopia.feature.appwidget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.os.Bundle

/** The base of the four providers: updates, resizes, removals and restores. */
abstract class WidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        WidgetLog.i("system update ${javaClass.simpleName} ids=${appWidgetIds.toList()}")
        WidgetUpdater.updateFromReceiver(context, appWidgetIds.toSet(), goAsync())
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle
    ) {
        // A resize: the Week widget fits its chips to the new height, the Calendar its days and lanes to the new size.
        WidgetLog.i("options id=$appWidgetId size=${WidgetProviders.sizeOf(context, appWidgetManager, appWidgetId)}")
        WidgetUpdater.updateFromReceiver(context, setOf(appWidgetId), goAsync())
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        WidgetLog.i("deleted ids=${appWidgetIds.toList()}")
        WidgetUpdater.forget(appWidgetIds)
        WidgetConfigStore(context).delete(appWidgetIds)
        WidgetStateStore(context).delete(appWidgetIds)
    }

    override fun onRestored(context: Context, oldWidgetIds: IntArray, newWidgetIds: IntArray) {
        WidgetLog.i("restored ids=${oldWidgetIds.toList()} -> ${newWidgetIds.toList()}")
        WidgetUpdater.forget(oldWidgetIds + newWidgetIds)
        WidgetConfigStore(context).remap(oldWidgetIds, newWidgetIds)
        WidgetStateStore(context).remap(oldWidgetIds)
    }

    override fun onDisabled(context: Context) {
        // The last widget of this kind went; the midnight alarm stays while any other kind is placed.
        val manager = AppWidgetManager.getInstance(context) ?: return
        if (WidgetProviders.placed(context, manager, null).isEmpty()) WidgetSchedule.cancel(context)
    }
}

/** The Day widget: one day, today or tomorrow. */
class DayWidgetProvider : WidgetProvider()

/** The Days widget: an agenda of 2-7 days. */
class DaysWidgetProvider : WidgetProvider()

/** The Week widget: 3, 5 or 7 day columns. */
class WeekWidgetProvider : WidgetProvider()

/** The Calendar widget: the time grid of 1-7 days (spec 2026-11-25). */
class CalendarWidgetProvider : WidgetProvider()

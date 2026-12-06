// No web twin: the words the widget content carries, behind an interface so the model stays pure.
package com.todopia.feature.appwidget

import android.content.Context

/** The localised words of the widgets' content. */
internal interface WidgetStrings {
    val today: String
    val tomorrow: String
    val nothingPlanned: String
    val allDone: String
    val untitled: String

    /** The overflow count of a week column: "+3". */
    fun more(count: Int): String

    /** The accessible name of a checkbox that completes a task / reopens one. */
    fun complete(title: String): String

    fun reopen(title: String): String

    /** The accessible name of a progress ring. */
    fun progress(done: Int, total: Int): String

    /** The Calendar widget's folded hours above its first band: "Earlier · 2" ([open] open tasks there), "Earlier" for 0. */
    fun earlier(open: Int): String

    /** The Calendar widget's day-count chip: "3d". */
    fun daysChip(days: Int): String
}

internal class AndroidWidgetStrings(private val context: Context) : WidgetStrings {
    override val today: String get() = context.getString(R.string.widget_today)
    override val tomorrow: String get() = context.getString(R.string.widget_tomorrow)
    override val nothingPlanned: String get() = context.getString(R.string.widget_nothing_planned)
    override val allDone: String get() = context.getString(R.string.widget_all_done)
    override val untitled: String get() = context.getString(R.string.widget_untitled)

    override fun more(count: Int): String = context.getString(R.string.widget_more, count)

    override fun complete(title: String): String = context.getString(R.string.widget_complete, title)

    override fun reopen(title: String): String = context.getString(R.string.widget_reopen, title)

    override fun progress(done: Int, total: Int): String = context.getString(R.string.widget_progress, done, total)

    override fun earlier(open: Int): String = if (open == 0) {
        context.getString(R.string.widget_cal_earlier)
    } else {
        context.getString(R.string.widget_cal_earlier_count, open)
    }

    override fun daysChip(days: Int): String = context.getString(R.string.widget_cal_days_chip, days)
}

// No web twin: what the Calendar widget's header buttons change (spec 2026-11-25 §3.1, §4.1, §4.3): the page and whether the
// earlier hours show. It is not a setting (the configuration screen never shows it) and it lasts one day.
package com.todopia.feature.appwidget

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit

/**
 * One Calendar widget's view state: [pageOffset] days after today is the first day shown, [earlier] shows the whole day from
 * 0:00. Both were set on [pagedOn] (an epoch day) and hold until that day is over.
 */
internal data class WidgetState(val pageOffset: Int = 0, val pagedOn: Int = 0, val earlier: Boolean = false) {
    /** The state as it applies [today]: a state set on another day is the default (the widget comes back to today). */
    fun effective(today: Int): WidgetState = if (pagedOn == today) this else NONE

    /** Paged by [delta] days on [today] (from the effective state); the earlier hours fold again. */
    fun paged(delta: Int, today: Int): WidgetState =
        WidgetState(effective(today).pageOffset + delta, today, earlier = false)

    /** Back to today. */
    fun home(): WidgetState = NONE

    /** The earlier hours shown (or folded again) on [today]. */
    fun withEarlier(on: Boolean, today: Int): WidgetState = effective(today).copy(pagedOn = today, earlier = on)

    companion object {
        val NONE = WidgetState()
    }
}

/** Keeps [WidgetState] per placed widget, beside the configuration (its own file: it is not backed up as a setting). */
internal class WidgetStateStore(context: Context) {
    private val prefs: SharedPreferences = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun load(id: Int): WidgetState {
        if (!prefs.contains(key(id, ON))) return WidgetState.NONE
        return WidgetState(
            pageOffset = prefs.getInt(key(id, PAGE), 0),
            pagedOn = prefs.getInt(key(id, ON), 0),
            earlier = prefs.getBoolean(key(id, EARLIER), false)
        )
    }

    fun save(id: Int, state: WidgetState) {
        prefs.edit {
            if (state == WidgetState.NONE) {
                for (field in FIELDS) remove(key(id, field))
            } else {
                putInt(key(id, PAGE), state.pageOffset)
                putInt(key(id, ON), state.pagedOn)
                putBoolean(key(id, EARLIER), state.earlier)
            }
        }
    }

    fun delete(ids: IntArray) {
        prefs.edit { for (id in ids) for (field in FIELDS) remove(key(id, field)) }
    }

    /** A restored widget has a new id; a day-long state is not worth carrying over: it is dropped. */
    fun remap(oldIds: IntArray) = delete(oldIds)

    private fun key(id: Int, field: String) = "$id.$field"

    private companion object {
        const val FILE = "todopia_widget_state"
        const val PAGE = "page"
        const val ON = "on"
        const val EARLIER = "earlier"
        val FIELDS = listOf(PAGE, ON, EARLIER)
    }
}

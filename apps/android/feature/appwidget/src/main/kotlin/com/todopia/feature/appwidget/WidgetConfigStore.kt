// No web twin: the per-widget settings, kept in a small SharedPreferences file keyed by the appWidgetId.
package com.todopia.feature.appwidget

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit

/** Reads and writes [WidgetConfig] per placed widget; a widget never configured wears the kind's defaults. */
internal class WidgetConfigStore(context: Context) {
    private val prefs: SharedPreferences = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    /** The stored config of widget [id] of [kind]; every missing or invalid value falls back to the kind's default. */
    fun load(id: Int, kind: WidgetKind): WidgetConfig {
        val default = WidgetConfig.default(kind)
        if (!prefs.contains(key(id, DAYS))) return default
        return WidgetConfig(
            kind = kind,
            dayOffset =
                DayOffset.entries.firstOrNull {
                    it.name == prefs.getString(key(id, OFFSET), null)
                } ?: default.dayOffset,
            days = prefs.getInt(key(id, DAYS), default.days),
            showCompleted = prefs.getBoolean(key(id, COMPLETED), default.showCompleted),
            textSize =
                WidgetTextSize.entries.firstOrNull { it.name == prefs.getString(key(id, TEXT), null) }
                    ?: default.textSize,
            opacity = prefs.getInt(key(id, OPACITY), default.opacity),
            theme = prefs.getString(key(id, THEME), null) ?: default.theme,
            hourHeight =
                HourHeight.entries.firstOrNull { it.name == prefs.getString(key(id, HOURS), null) }
                    ?: default.hourHeight
        ).normalized()
    }

    fun save(id: Int, config: WidgetConfig) {
        val c = config.normalized()
        prefs.edit {
            putString(key(id, OFFSET), c.dayOffset.name)
            putInt(key(id, DAYS), c.days)
            putBoolean(key(id, COMPLETED), c.showCompleted)
            putString(key(id, TEXT), c.textSize.name)
            putInt(key(id, OPACITY), c.opacity)
            putString(key(id, THEME), c.theme)
            putString(key(id, HOURS), c.hourHeight.name)
        }
    }

    /** Forgets the widgets that were removed. */
    fun delete(ids: IntArray) {
        prefs.edit {
            for (id in ids) for (field in FIELDS) remove(key(id, field))
        }
    }

    /** A restored widget (a backup, a new device) has a new id: its settings move with it. */
    fun remap(oldIds: IntArray, newIds: IntArray) {
        prefs.edit {
            for ((i, old) in oldIds.withIndex()) {
                val new = newIds.getOrNull(i) ?: continue
                for (field in FIELDS) {
                    val value = prefs.all[key(old, field)] ?: continue
                    when (value) {
                        is String -> putString(key(new, field), value)
                        is Int -> putInt(key(new, field), value)
                        is Boolean -> putBoolean(key(new, field), value)
                    }
                    remove(key(old, field))
                }
            }
        }
    }

    private fun key(id: Int, field: String) = "$id.$field"

    private companion object {
        const val FILE = "todopia_widgets"
        const val OFFSET = "offset"
        const val DAYS = "days"
        const val COMPLETED = "completed"
        const val TEXT = "text"
        const val OPACITY = "opacity"
        const val THEME = "theme"
        const val HOURS = "hours"
        val FIELDS = listOf(OFFSET, DAYS, COMPLETED, TEXT, OPACITY, THEME, HOURS)
    }
}

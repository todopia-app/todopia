package com.todopia.app.wiring

import android.content.Context
import androidx.core.content.edit
import com.todopia.model.sidebar.SidebarView
import com.todopia.model.sidebar.parseSidebarView
import org.json.JSONArray
import org.json.JSONObject

/**
 * Per-device view state (ADR 0011: not synced): the Tasks screen's grouping and collapsed rows, the calendar's view.
 * Stored as JSON maps the model's parsers read (`parseSidebarView`), so a stored value from an older build still parses.
 */
class ViewPrefs(context: Context) {
    private val prefs = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun sidebarView(): SidebarView = parseSidebarView(readMap(KEY_SIDEBAR))

    fun saveSidebarView(view: SidebarView) = writeMap(KEY_SIDEBAR, view.toMap())

    fun readMap(key: String): Map<String, Any?>? {
        val raw = prefs.getString(key, null) ?: return null
        return runCatching { JSONObject(raw).toMap() }.getOrNull()
    }

    fun writeMap(key: String, map: Map<String, Any?>) {
        prefs.edit { putString(key, JSONObject(map.mapValues { (_, v) -> v.toJson() }).toString()) }
    }

    private fun Any?.toJson(): Any? = when (this) {
        is Collection<*> -> JSONArray(map { it.toJson() })
        is Map<*, *> -> JSONObject(entries.associate { (k, v) -> k.toString() to v.toJson() })
        else -> this
    }

    private fun JSONObject.toMap(): Map<String, Any?> = keys().asSequence().associateWith { k -> get(k).fromJson() }

    private fun Any?.fromJson(): Any? = when (this) {
        is JSONArray -> (0 until length()).map { get(it).fromJson() }
        is JSONObject -> toMap()
        JSONObject.NULL -> null
        else -> this
    }

    companion object {
        /**
         * Starts reading the file in the background (SharedPreferences loads on its own thread): the shell's first
         * read then finds it in memory instead of waiting for the disk on the main thread.
         */
        fun preload(context: Context) {
            context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        }

        private const val FILE = "view_state"
        private const val KEY_SIDEBAR = "sidebar"
        const val KEY_CALENDAR = "calendar"
    }
}

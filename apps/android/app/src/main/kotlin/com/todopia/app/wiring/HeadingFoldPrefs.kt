package com.todopia.app.wiring

import android.content.Context
import androidx.core.content.edit
import com.todopia.feature.editor.HeadingFolds
import com.todopia.feature.editor.withHeadingFolds
import org.json.JSONArray

/**
 * The folded headings of descriptions on this device (owner 2026-11-24; web app/heading-folds.ts): a view, never synced.
 * One JSON value, `[[taskId, [key, …]], …]`, least recently changed first and capped by `withHeadingFolds`; read at the
 * first use, written on every change. A malformed value reads as no folds.
 */
class HeadingFoldPrefs(context: Context) : HeadingFolds {
    private val prefs = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
    private var folds: Map<String, List<String>>? = null

    private fun all(): Map<String, List<String>> = folds ?: parse(prefs.getString(KEY, null)).also { folds = it }

    override fun get(taskId: String): List<String> = all()[taskId].orEmpty()

    override fun set(taskId: String, keys: List<String>) {
        if (get(taskId) == keys) return
        val next = withHeadingFolds(all(), taskId, keys)
        folds = next
        prefs.edit { putString(KEY, serialize(next)) }
    }

    companion object {
        private const val FILE = "heading_folds"
        private const val KEY = "folds"

        internal fun parse(raw: String?): Map<String, List<String>> {
            if (raw == null) return emptyMap()
            val array = runCatching { JSONArray(raw) }.getOrNull() ?: return emptyMap()
            val out = LinkedHashMap<String, List<String>>()
            for (i in 0 until array.length()) {
                val e = array.optJSONArray(i) ?: continue
                val id = e.opt(0) as? String ?: continue
                val keys = e.optJSONArray(1) ?: continue
                val list = (0 until keys.length()).mapNotNull { keys.opt(it) as? String }
                if (list.isNotEmpty()) out[id] = list
            }
            return out
        }

        internal fun serialize(m: Map<String, List<String>>): String =
            JSONArray(m.map { (id, keys) -> JSONArray().put(id).put(JSONArray(keys)) }).toString()
    }
}

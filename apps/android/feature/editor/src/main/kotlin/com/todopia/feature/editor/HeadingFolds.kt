// Folded headings of task descriptions (owner 2026-11-24; port of web model/heading-folds.ts and
// model/heading-fold-store.ts): a heading of level 1–3 folds the blocks under it, up to the next heading of its level or
// higher. A fold is this device's view of a description, never part of it: the Markdown does not change and nothing
// syncs. The host keeps the folds per task (the app: SharedPreferences, at most [MAX_FOLDED_TASKS] tasks).
package com.todopia.feature.editor

/** This device's folded headings of descriptions, per task: the fold keys of the folded headings (`foldKeys`). */
interface HeadingFolds {
    fun get(taskId: String): List<String>

    fun set(taskId: String, keys: List<String>)
}

/** Folds kept in memory, for as long as this object lives (previews, tests, a host without storage). */
class MemoryHeadingFolds(initial: Map<String, List<String>> = emptyMap()) : HeadingFolds {
    var all: Map<String, List<String>> = LinkedHashMap(initial)
        private set

    override fun get(taskId: String): List<String> = all[taskId].orEmpty()

    override fun set(taskId: String, keys: List<String>) {
        all = withHeadingFolds(all, taskId, keys)
    }
}

/** How many tasks keep folds on the device; the least recently folded go first. */
const val MAX_FOLDED_TASKS = 200

/** [m] (least recently changed first) with [taskId]'s folds set to [keys] (none removes it), at most [MAX_FOLDED_TASKS]. */
fun withHeadingFolds(m: Map<String, List<String>>, taskId: String, keys: List<String>): Map<String, List<String>> {
    val out = LinkedHashMap(m)
    out.remove(taskId)
    if (keys.isNotEmpty()) out[taskId] = keys.toList()
    val it = out.keys.iterator()
    while (out.size > MAX_FOLDED_TASKS && it.hasNext()) {
        it.next()
        it.remove()
    }
    return out
}

package com.todopia.model.view

/**
 * Recomputes a view only when the store's revision (`PlannerReader.revision`) or the key moved: the one-slot memo
 * for a value the UI reads on every frame (the header layout of the window, the sidebar rows). Main-thread only,
 * like the store it reads.
 */
class Memo<K, V>(private val compute: (K) -> V) {
    private var revision = Long.MIN_VALUE
    private var key: K? = null
    private var value: V? = null
    private var filled = false

    /** The value for [key] at [revision]: the last one when neither changed, else [compute]d anew. */
    fun get(revision: Long, key: K): V {
        if (!filled || revision != this.revision || key != this.key) {
            value = compute(key)
            this.revision = revision
            this.key = key
            filled = true
        }
        @Suppress("UNCHECKED_CAST")
        return value as V
    }
}

/**
 * A per-key memo that forgets everything when the revision moves: the day items of the rendered days, each computed
 * once per revision however often the UI reads them. Holds at most [capacity] keys (the oldest is dropped).
 */
class RevisionCache<K, V>(private val capacity: Int = 64, private val compute: (K) -> V) {
    private var revision = Long.MIN_VALUE
    private val values = object : LinkedHashMap<K, V>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<K, V>?): Boolean = size > capacity
    }

    fun get(revision: Long, key: K): V {
        if (revision != this.revision) {
            values.clear()
            this.revision = revision
        }
        return values.getOrPut(key) { compute(key) }
    }
}

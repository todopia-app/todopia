// Port of web/src/lib/model/calendar.ts (GridItem, HeaderItem, itemKey, parseItemKey, mergeHeader, headerOrder,
// keepUnchanged)
package com.todopia.model.calendar

/** What the calendar draws for a task or one of its occurrences. */
sealed interface CalendarItem {
    /** The item key ([itemKey]): the task id, or `<task id>/<YYYY-MM-DD>` for a virtual occurrence. */
    val id: String

    /** The task (the series for an occurrence). */
    val task: String

    /** A due-mode series' item (the current occurrence and virtual ones): the occurrence's date on its wall clock. */
    val occ: String?

    /** A virtual occurrence (drawn faded). */
    val virtual: Boolean

    /** Done (a won't-do task is not). */
    val done: Boolean

    /** Won't do (closed without being done); [done] is false then. */
    val wontDo: Boolean
}

/**
 * A timed card of one [day] (epoch day of the shown zone); [startMin] and [endMin] are minutes of that day's wall
 * clock, [endMin] 1440 for a task that ends at local midnight.
 */
data class GridItem(
    override val id: String,
    override val task: String,
    override val occ: String? = null,
    override val virtual: Boolean = false,
    val day: Int,
    val startMin: Int,
    val endMin: Int,
    override val done: Boolean = false,
    override val wontDo: Boolean = false
) : CalendarItem

/**
 * A header bar: [from] and [to] are epoch days, inclusive and not clipped; [startMin] only for a timed bar; [key]
 * the task's (a virtual occurrence's series') `header_sort_key`, null when empty (ADR 0021).
 */
data class HeaderItem(
    override val id: String,
    override val task: String,
    override val occ: String? = null,
    override val virtual: Boolean = false,
    val from: Int,
    val to: Int,
    val startMin: Int? = null,
    val key: String? = null,
    override val done: Boolean = false,
    override val wontDo: Boolean = false
) : CalendarItem

/** A task and, for a virtual occurrence, its date: what an item key names. */
data class ItemKey(val task: String, val occ: String?)

/** The key of an item: only a [virtual] item gets the occurrence date suffix (ADR 0017). */
fun itemKey(task: String, occ: String? = null, virtual: Boolean = false): String =
    if (virtual && occ != null) "$task/$occ" else task

/** [itemKey]'s inverse (task ids hold no `/`). */
fun parseItemKey(key: String): ItemKey {
    val at = key.indexOf('/')
    return if (at < 0) ItemKey(key, null) else ItemKey(key.substring(0, at), key.substring(at + 1))
}

/**
 * The order of header bars (spec 2026-11-18 §5.2, ADR 0021): start day; within a start day the bars with a header
 * key by key (byte order, as `sort_key`), then the bars without one, longer first, then id.
 */
val headerOrder: Comparator<HeaderItem> = Comparator { a, b ->
    if (a.from != b.from) return@Comparator a.from.compareTo(b.from)
    val ka = a.key
    val kb = b.key
    if (ka != null || kb != null) {
        if (ka == null) return@Comparator 1
        if (kb == null) return@Comparator -1
        if (ka != kb) return@Comparator if (ka < kb) -1 else 1
    }
    val byLength = (b.to - b.from).compareTo(a.to - a.from)
    if (byLength != 0) byLength else a.id.compareTo(b.id)
}

/**
 * The header of a window: per-day header lists merged into one list, each id once (the first wins; a bar's span is
 * whole, so every day gives the same item; two occurrences of one series are two ids), sorted by [headerOrder].
 */
fun mergeHeader(perDay: Iterable<List<HeaderItem>>): List<HeaderItem> {
    val seen = LinkedHashMap<String, HeaderItem>()
    for (day in perDay) for (item in day) seen.putIfAbsent(item.id, item)
    return seen.values.sortedWith(headerOrder)
}

/**
 * A fresh item list ([next]) made to keep what did not change since [prev]: an item equal to [prev]'s item of that
 * id is [prev]'s object, and when every item is kept in the same order the result is [prev] itself, so a reader that
 * compares by identity (a lazy list, a memo) does not run again.
 */
fun <T : CalendarItem> keepUnchanged(prev: List<T>, next: List<T>): List<T> {
    if (prev.isEmpty()) return if (next.isEmpty()) prev else next
    val before = HashMap<String, T>(prev.size * 2)
    for (item in prev) before[item.id] = item
    var same = prev.size == next.size
    val out = ArrayList<T>(next.size)
    for ((i, item) in next.withIndex()) {
        val was = before[item.id]
        val kept = if (was != null && was == item) was else item
        if (same && kept !== prev[i]) same = false
        out += kept
    }
    return if (same) prev else out
}
